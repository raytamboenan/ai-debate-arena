import { randomUUID } from 'node:crypto';
import type { Pool } from 'pg';
import type { Queue } from 'bullmq';
import { AppError } from '../errors.js';
import { sha256Json } from '../hash.js';
import type { MatchSnapshotInput } from '../schemas.js';
import type { JudgeProfile, JudgeProvider, JudgeScores, EvaluationContext } from '../providers/judge/types.js';
import type { VideoQueueJobPayload } from '../queue.js';

type EvaluationLimits = { maxBatchCostUsd: number; dailyBudgetUsd: number };
type BatchRow = {
  batch_id: string; owner_id: string; match_id: string; turn_id: string;
  response_hash: string; rubric_version: string; judge_set_hash: string;
  mode: 'automated' | 'manual'; status: string; estimated_cost_usd: string;
  actual_cost_usd: string | null; created_at: Date; updated_at: Date;
};
type EvaluationRow = {
  evaluation_id: string; judge_id: string; provider: string; model: string;
  model_version: string; source: 'ai' | 'manual'; status: string;
  scores: JudgeScores | null; total: number | null; rationale: string | null;
  error_message: string | null; request_id: string | null; attempt_count: number;
  estimated_cost_usd: string | null; actual_cost_usd: string | null; completed_at: Date | null;
};

const RUBRIC_VERSION = 'arena-rubric-v1';

export function buildEvaluationContext(snapshot: MatchSnapshotInput, matchId: string, turnId: string): EvaluationContext {
  if (snapshot.id !== matchId) {
    throw new AppError(422, 'MATCH_ID_MISMATCH', 'The selected match snapshot does not match the requested match ID.');
  }
  const turnIndex = snapshot.turns.findIndex((turn) => turn.id === turnId);
  if (turnIndex < 0) throw new AppError(404, 'TURN_NOT_FOUND', 'The selected turn was not found in this match snapshot.');
  const turn = snapshot.turns[turnIndex];
  if (!turn || !String(turn.response || '').trim()) {
    throw new AppError(409, 'TURN_RESPONSE_INCOMPLETE', 'Only a completed response can be evaluated.');
  }

  const speaker = turn.team === 'A' ? snapshot.teamA : snapshot.teamB;
  const speakerRecord = speaker as unknown as Record<string, unknown>;
  const snapshotRecord = snapshot as unknown as Record<string, unknown>;
  const previousTurns = snapshot.turns.slice(0, turnIndex)
    .filter((item) => String(item.response || '').trim())
    .map((item) => {
      const team = item.team === 'A' ? snapshot.teamA : snapshot.teamB;
      const teamRecord = team as unknown as Record<string, unknown>;
      return {
        turnId: String(item.id || ''),
        round: item.round,
        stage: item.stage,
        team: item.team,
        teamName: String(team.name || ('Team ' + item.team)),
        side: String(teamRecord.side || 'unspecified'),
        response: String(item.response).trim()
      };
    });

  return {
    matchId,
    topic: snapshot.topic,
    additionalContext: String(snapshotRecord.context || ''),
    turnId,
    round: turn.round,
    stage: turn.stage,
    speakerTeam: turn.team,
    speakerName: String(speaker.name || ('Team ' + turn.team)),
    speakerSide: String(speakerRecord.side || 'unspecified'),
    responseVersion: Number((turn as unknown as Record<string, unknown>).responseVersion || 1),
    response: String(turn.response).trim(),
    previousTurns
  };
}

function sumScores(scores: JudgeScores): number {
  return scores.logic + scores.evidence + scores.rebuttal + scores.depth + scores.clarity;
}

function manualProfiles(): JudgeProfile[] {
  return Array.from({ length: 5 }, (_value, index) => ({
    judgeId: 'manual-judge-' + (index + 1), provider: 'manual', model: 'manual-entry',
    modelVersion: 'manual-v1', baseUrl: '', apiKey: '', estimatedCostUsd: 0
  }));
}

export class ResponseEvaluationService {
  constructor(
    private readonly pool: Pool,
    private readonly queue: Queue<VideoQueueJobPayload> | null,
    private readonly profiles: JudgeProfile[],
    private readonly provider: JudgeProvider,
    private readonly limits: EvaluationLimits
  ) {}

  getConfiguration() {
    const profiles = this.profiles.map((profile) => ({
      judgeId: profile.judgeId, provider: profile.provider, model: profile.model,
      modelVersion: profile.modelVersion, estimatedCostUsd: profile.estimatedCostUsd
    }));
    const uniqueIds = new Set(profiles.map((profile) => profile.judgeId));
    const estimatedBatchCostUsd = profiles.reduce((sum, profile) => sum + profile.estimatedCostUsd, 0);
    return {
      automatedEnabled: profiles.length === 5 && uniqueIds.size === 5 &&
        profiles.every((profile) => profile.provider === 'openai-compatible') &&
        this.limits.maxBatchCostUsd > 0 && this.limits.dailyBudgetUsd > 0 &&
        estimatedBatchCostUsd <= this.limits.maxBatchCostUsd,
      configuredCount: profiles.length,
      requiredCount: 5,
      estimatedBatchCostUsd,
      maxBatchCostUsd: this.limits.maxBatchCostUsd,
      dailyBudgetUsd: this.limits.dailyBudgetUsd,
      profiles
    };
  }

  async requestEvaluations(ownerId: string, matchId: string, turnId: string, snapshot: MatchSnapshotInput, idempotencyKey: string) {
    if (this.profiles.length !== 5 || new Set(this.profiles.map((item) => item.judgeId)).size !== 5) {
      throw new AppError(503, 'JUDGE_PROVIDERS_NOT_CONFIGURED', 'Configure five independent judge profiles before enabling automated evaluations.');
    }
    if (this.profiles.some((profile) => profile.provider !== 'openai-compatible')) {
      throw new AppError(503, 'JUDGE_PROVIDER_UNSUPPORTED', 'One or more configured judge profiles use an unsupported provider adapter.');
    }
    if (!this.queue) throw new AppError(503, 'JUDGE_QUEUE_UNAVAILABLE', 'The judge evaluation queue is unavailable.');

    const estimatedCost = this.profiles.reduce((sum, profile) => sum + profile.estimatedCostUsd, 0);
    if (this.limits.maxBatchCostUsd <= 0 || this.limits.dailyBudgetUsd <= 0) {
      throw new AppError(409, 'JUDGE_SPENDING_CAP_NOT_CONFIGURED', 'Set both per-batch and daily spending caps before making paid judge calls.');
    }
    if (estimatedCost > this.limits.maxBatchCostUsd) {
      throw new AppError(409, 'JUDGE_BATCH_COST_LIMIT_EXCEEDED', 'The five-judge estimate exceeds the configured per-batch spending cap.');
    }

    const result = await this.createBatch(ownerId, matchId, turnId, snapshot, idempotencyKey, 'automated', this.profiles, estimatedCost);
    if (result.created) {
      try {
        await this.queue.add('evaluate-response-batch', { batchId: result.batchId, ownerId }, { jobId: 'judge-batch-' + result.batchId });
      } catch {
        await this.markQueueFailure(result.batchId, null, new Error('The judge evaluation could not be queued.'));
        throw new AppError(503, 'JUDGE_QUEUE_UNAVAILABLE', 'The judge evaluation could not be queued. No provider call was made.');
      }
    }
    return this.getBatch(ownerId, result.batchId);
  }

  async createManualBatch(ownerId: string, matchId: string, turnId: string, snapshot: MatchSnapshotInput, idempotencyKey: string) {
    const result = await this.createBatch(ownerId, matchId, turnId, snapshot, idempotencyKey, 'manual', manualProfiles(), 0);
    return this.getBatch(ownerId, result.batchId);
  }

  private async createBatch(
    ownerId: string, matchId: string, turnId: string, snapshot: MatchSnapshotInput,
    idempotencyKey: string, mode: 'automated' | 'manual', profiles: JudgeProfile[], estimatedCost: number
  ): Promise<{ batchId: string; created: boolean }> {
    const context = buildEvaluationContext(snapshot, matchId, turnId);
    const responseHash = sha256Json(context);
    const judgeSetHash = sha256Json(profiles.map((profile) => ({
      judgeId: profile.judgeId, provider: profile.provider, model: profile.model, modelVersion: profile.modelVersion
    })));

    const client = await this.pool.connect();
    let batchId = '';
    let created = false;
    try {
      await client.query('BEGIN');
      await client.query('INSERT INTO app_users (user_id) VALUES ($1) ON CONFLICT (user_id) DO NOTHING', [ownerId]);

      const byKey = await client.query<BatchRow>(
        'SELECT * FROM judge_evaluation_batches WHERE owner_id = $1 AND idempotency_key = $2 FOR UPDATE',
        [ownerId, idempotencyKey]
      );
      if (byKey.rowCount) {
        const existing = byKey.rows[0];
        if (!existing || existing.match_id !== matchId || existing.turn_id !== turnId ||
            existing.response_hash.trim() !== responseHash || existing.judge_set_hash.trim() !== judgeSetHash ||
            existing.mode !== mode) {
          throw new AppError(409, 'IDEMPOTENCY_KEY_REUSED', 'Use a new idempotency key for a different response, judge set, or evaluation mode.');
        }
        batchId = existing.batch_id;
      } else {
        const byContent = await client.query<BatchRow>(
          'SELECT * FROM judge_evaluation_batches WHERE owner_id = $1 AND match_id = $2 AND turn_id = $3 AND response_hash = $4 AND rubric_version = $5 AND judge_set_hash = $6 AND mode = $7 FOR UPDATE',
          [ownerId, matchId, turnId, responseHash, RUBRIC_VERSION, judgeSetHash, mode]
        );
        if (byContent.rowCount) {
          const existing = byContent.rows[0];
          if (!existing) throw new AppError(500, 'EVALUATION_BATCH_LOOKUP_FAILED', 'The existing evaluation batch could not be loaded.');
          batchId = existing.batch_id;
        } else {
          if (mode === 'automated') {
            await client.query('SELECT user_id FROM app_users WHERE user_id = $1 FOR UPDATE', [ownerId]);
            const usage = await client.query<{ spent: string }>(
              "SELECT COALESCE(SUM(CASE WHEN status = 'recorded' THEN COALESCE(actual_cost, estimated_cost, 0) WHEN status = 'estimated' THEN COALESCE(estimated_cost, 0) ELSE 0 END), 0)::text AS spent FROM provider_usage WHERE owner_id = $1 AND operation = 'judge_response' AND created_at >= date_trunc('day', NOW())",
              [ownerId]
            );
            if (Number(usage.rows[0]?.spent || 0) + estimatedCost > this.limits.dailyBudgetUsd) {
              throw new AppError(429, 'JUDGE_DAILY_BUDGET_EXCEEDED', 'The estimated judge calls would exceed the configured daily spending budget.');
            }
          }

          const inserted = await client.query<{ batch_id: string }>(
            "INSERT INTO judge_evaluation_batches (owner_id, match_id, turn_id, response_hash, rubric_version, judge_set_hash, mode, status, idempotency_key, evaluation_context, estimated_cost_usd) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10::jsonb, $11) ON CONFLICT DO NOTHING RETURNING batch_id",
            [ownerId, matchId, turnId, responseHash, RUBRIC_VERSION, judgeSetHash, mode,
              mode === 'manual' ? 'needs_manual' : 'queued', idempotencyKey, JSON.stringify(context), estimatedCost]
          );

          if (!inserted.rowCount) {
            const conflict = await client.query<BatchRow>(
              'SELECT * FROM judge_evaluation_batches WHERE owner_id = $1 AND (idempotency_key = $2 OR (match_id = $3 AND turn_id = $4 AND response_hash = $5 AND rubric_version = $6 AND judge_set_hash = $7 AND mode = $8)) FOR UPDATE',
              [ownerId, idempotencyKey, matchId, turnId, responseHash, RUBRIC_VERSION, judgeSetHash, mode]
            );
            const existing = conflict.rows[0];
            if (!existing || existing.response_hash.trim() !== responseHash || existing.judge_set_hash.trim() !== judgeSetHash || existing.mode !== mode) {
              throw new AppError(409, 'EVALUATION_BATCH_CONFLICT', 'A matching evaluation batch is already being created.');
            }
            batchId = existing.batch_id;
          } else {
            batchId = inserted.rows[0]?.batch_id || '';
            if (!batchId) throw new AppError(500, 'EVALUATION_BATCH_CREATE_FAILED', 'The evaluation batch did not return an ID.');
            created = true;

            for (const profile of profiles) {
              const evaluation = await client.query<{ evaluation_id: string }>(
                "INSERT INTO judge_evaluations (owner_id, match_id, turn_id, response_hash, rubric_version, judge_id, provider, model, model_version, source, status, estimated_cost_usd, batch_id) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, 'pending', $11, $12) RETURNING evaluation_id",
                [ownerId, matchId, turnId, responseHash, RUBRIC_VERSION, profile.judgeId, profile.provider,
                  profile.model, profile.modelVersion, mode === 'manual' ? 'manual' : 'ai', profile.estimatedCostUsd, batchId]
              );
              const evaluationId = evaluation.rows[0]?.evaluation_id;
              if (!evaluationId) throw new AppError(500, 'JUDGE_EVALUATION_CREATE_FAILED', 'A judge evaluation row could not be created.');

              if (mode === 'automated') {
                await client.query(
                  "INSERT INTO provider_usage (owner_id, evaluation_batch_id, evaluation_id, provider, model, operation, asset_hash, estimated_cost, currency, status, metadata) VALUES ($1, $2, $3, $4, $5, 'judge_response', $6, $7, 'USD', 'estimated', $8::jsonb)",
                  [ownerId, batchId, evaluationId, profile.provider, profile.model, responseHash,
                    profile.estimatedCostUsd, JSON.stringify({ judgeId: profile.judgeId, modelVersion: profile.modelVersion })]
                );
              }
            }
          }
        }
      }
      await client.query('COMMIT');
    } catch (error) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw error;
    } finally {
      client.release();
    }
    return { batchId, created };
  }

  async getBatch(ownerId: string, batchId: string) {
    const batchResult = await this.pool.query<BatchRow>(
      'SELECT * FROM judge_evaluation_batches WHERE batch_id = $1 AND owner_id = $2', [batchId, ownerId]
    );
    const batch = batchResult.rows[0];
    if (!batch) throw new AppError(404, 'EVALUATION_BATCH_NOT_FOUND', 'Response evaluation batch not found.');

    const evaluations = await this.pool.query<EvaluationRow>(
      'SELECT evaluation_id, judge_id, provider, model, model_version, source, status, scores, total, rationale, error_message, request_id, attempt_count, estimated_cost_usd, actual_cost_usd, completed_at FROM judge_evaluations WHERE batch_id = $1 AND owner_id = $2 ORDER BY judge_id',
      [batchId, ownerId]
    );
    return {
      batchId: batch.batch_id, matchId: batch.match_id, turnId: batch.turn_id,
      responseHash: batch.response_hash.trim(), rubricVersion: batch.rubric_version,
      mode: batch.mode, status: batch.status,
      estimatedCostUsd: Number(batch.estimated_cost_usd),
      actualCostUsd: batch.actual_cost_usd === null ? null : Number(batch.actual_cost_usd),
      createdAt: batch.created_at, updatedAt: batch.updated_at,
      judges: evaluations.rows.map((item) => ({
        evaluationId: item.evaluation_id, judgeId: item.judge_id, provider: item.provider,
        model: item.model, modelVersion: item.model_version, source: item.source,
        status: item.status, scores: item.scores, total: item.total, rationale: item.rationale,
        error: item.error_message, requestId: item.request_id, attemptCount: item.attempt_count,
        estimatedCostUsd: item.estimated_cost_usd === null ? null : Number(item.estimated_cost_usd),
        actualCostUsd: item.actual_cost_usd === null ? null : Number(item.actual_cost_usd),
        completedAt: item.completed_at
      }))
    };
  }

  async getLatestForTurn(ownerId: string, matchId: string, turnId: string, responseHash?: string) {
    const result = await this.pool.query<{ batch_id: string }>(
      'SELECT batch_id FROM judge_evaluation_batches WHERE owner_id = $1 AND match_id = $2 AND turn_id = $3 AND ($4::text IS NULL OR response_hash = $4::char(64)) ORDER BY created_at DESC LIMIT 1',
      [ownerId, matchId, turnId, responseHash || null]
    );
    const batchId = result.rows[0]?.batch_id;
    return batchId ? this.getBatch(ownerId, batchId) : null;
  }

  async retryJudge(ownerId: string, batchId: string, judgeId: string) {
    if (!this.queue) throw new AppError(503, 'JUDGE_QUEUE_UNAVAILABLE', 'The judge evaluation queue is unavailable.');
    const batchResult = await this.pool.query<BatchRow>(
      'SELECT * FROM judge_evaluation_batches WHERE batch_id = $1 AND owner_id = $2', [batchId, ownerId]
    );
    const batch = batchResult.rows[0];
    if (!batch) throw new AppError(404, 'EVALUATION_BATCH_NOT_FOUND', 'Response evaluation batch not found.');
    if (batch.mode !== 'automated') throw new AppError(409, 'MANUAL_EVALUATION_NOT_RETRYABLE', 'Manual entries are edited directly and cannot be retried as AI calls.');

    const evaluationResult = await this.pool.query<{ evaluation_id: string; status: string; model_version: string }>(
      'SELECT evaluation_id, status, model_version FROM judge_evaluations WHERE batch_id = $1 AND owner_id = $2 AND judge_id = $3',
      [batchId, ownerId, judgeId]
    );
    const evaluation = evaluationResult.rows[0];
    if (!evaluation) throw new AppError(404, 'JUDGE_NOT_FOUND', 'The requested judge does not belong to this evaluation batch.');
    if (evaluation.status === 'completed') return this.getBatch(ownerId, batchId);
    if (evaluation.status !== 'failed' && evaluation.status !== 'unavailable') {
      throw new AppError(409, 'JUDGE_NOT_RETRYABLE', 'Only a failed or unavailable judge can be retried.');
    }

    const profile = this.profiles.find((item) => item.judgeId === judgeId && item.modelVersion === evaluation.model_version);
    if (!profile || profile.provider !== 'openai-compatible') throw new AppError(409, 'JUDGE_PROFILE_CHANGED', 'The original judge provider or model version is no longer available. Review the provider configuration before retrying.');

    const nextBatchCost = Number(batch.estimated_cost_usd) + profile.estimatedCostUsd;
    if (this.limits.maxBatchCostUsd <= 0 || nextBatchCost > this.limits.maxBatchCostUsd) {
      throw new AppError(409, 'JUDGE_BATCH_COST_LIMIT_EXCEEDED', 'Retrying this judge would exceed the configured per-batch spending cap.');
    }
    if (this.limits.dailyBudgetUsd <= 0) {
      throw new AppError(409, 'JUDGE_SPENDING_CAP_NOT_CONFIGURED', 'Set a daily spending budget before retrying paid judge calls.');
    }

    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      await client.query('SELECT user_id FROM app_users WHERE user_id = $1 FOR UPDATE', [ownerId]);
      const usage = await client.query<{ spent: string }>(
        "SELECT COALESCE(SUM(CASE WHEN status = 'recorded' THEN COALESCE(actual_cost, estimated_cost, 0) WHEN status = 'estimated' THEN COALESCE(estimated_cost, 0) ELSE 0 END), 0)::text AS spent FROM provider_usage WHERE owner_id = $1 AND operation = 'judge_response' AND created_at >= date_trunc('day', NOW())",
        [ownerId]
      );
      if (Number(usage.rows[0]?.spent || 0) + profile.estimatedCostUsd > this.limits.dailyBudgetUsd) {
        throw new AppError(429, 'JUDGE_DAILY_BUDGET_EXCEEDED', 'Retrying this judge would exceed the configured daily spending budget.');
      }
      const claimed = await client.query<{ evaluation_id: string }>(
        "UPDATE judge_evaluations SET status = 'pending', error_message = NULL, updated_at = NOW() WHERE evaluation_id = $1 AND owner_id = $2 AND status IN ('failed', 'unavailable') RETURNING evaluation_id",
        [evaluation.evaluation_id, ownerId]
      );
      if (!claimed.rowCount) {
        throw new AppError(409, 'JUDGE_NOT_RETRYABLE', 'This judge was already retried or its state changed.');
      }
      await client.query(
        "INSERT INTO provider_usage (owner_id, evaluation_batch_id, evaluation_id, provider, model, operation, asset_hash, estimated_cost, currency, status, metadata) VALUES ($1, $2, $3, $4, $5, 'judge_response', $6, $7, 'USD', 'estimated', $8::jsonb)",
        [ownerId, batchId, evaluation.evaluation_id, profile.provider, profile.model, batch.response_hash.trim(),
          profile.estimatedCostUsd, JSON.stringify({ judgeId: profile.judgeId, modelVersion: profile.modelVersion, retry: true })]
      );
      await client.query(
        "UPDATE judge_evaluation_batches SET status = 'queued', estimated_cost_usd = estimated_cost_usd + $2, updated_at = NOW() WHERE batch_id = $1 AND owner_id = $3",
        [batchId, profile.estimatedCostUsd, ownerId]
      );
      await client.query('COMMIT');
    } catch (error) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw error;
    } finally {
      client.release();
    }

    const queueJobId = 'judge-retry-' + batchId + '-' + judgeId + '-' + randomUUID();
    try {
      await this.queue.add('retry-response-judge', { batchId, ownerId, judgeId }, { jobId: queueJobId });
    } catch {
      await this.markQueueFailure(batchId, judgeId, new Error('The judge retry could not be queued.'));
      throw new AppError(503, 'JUDGE_QUEUE_UNAVAILABLE', 'The failed judge could not be queued for retry.');
    }
    return this.getBatch(ownerId, batchId);
  }

  async saveManualEvaluation(ownerId: string, batchId: string, judgeId: string, scores: JudgeScores, rationale: string) {
    const batchResult = await this.pool.query<{ mode: string }>(
      'SELECT mode FROM judge_evaluation_batches WHERE batch_id = $1 AND owner_id = $2', [batchId, ownerId]
    );
    const batch = batchResult.rows[0];
    if (!batch) throw new AppError(404, 'EVALUATION_BATCH_NOT_FOUND', 'Response evaluation batch not found.');
    if (batch.mode !== 'manual') throw new AppError(409, 'NOT_A_MANUAL_BATCH', 'This evaluation batch does not accept manual score entries.');

    const result = await this.pool.query(
      "UPDATE judge_evaluations SET scores = $4::jsonb, total = $5, rationale = $6, status = 'completed', error_message = NULL, completed_at = NOW(), updated_at = NOW() WHERE batch_id = $1 AND owner_id = $2 AND judge_id = $3 AND source = 'manual' RETURNING evaluation_id",
      [batchId, ownerId, judgeId, JSON.stringify(scores), sumScores(scores), rationale]
    );
    if (!result.rowCount) throw new AppError(404, 'JUDGE_NOT_FOUND', 'The requested manual judge does not belong to this batch.');
    await this.updateBatchStatus(batchId);
    return this.getBatch(ownerId, batchId);
  }

  async processBatch(batchId: string, ownerId: string) {
    const batch = await this.pool.query<{ mode: string; status: string }>(
      'SELECT mode, status FROM judge_evaluation_batches WHERE batch_id = $1 AND owner_id = $2', [batchId, ownerId]
    );
    const row = batch.rows[0];
    if (!row) throw new Error('Judge evaluation batch not found.');
    if (row.mode !== 'automated' || row.status === 'completed') return;
    await this.pool.query(
      "UPDATE judge_evaluation_batches SET status = 'running', updated_at = NOW() WHERE batch_id = $1 AND owner_id = $2",
      [batchId, ownerId]
    );
    const pending = await this.pool.query<{ judge_id: string }>(
      "SELECT judge_id FROM judge_evaluations WHERE batch_id = $1 AND owner_id = $2 AND status IN ('pending', 'running') ORDER BY judge_id",
      [batchId, ownerId]
    );
    await Promise.all(pending.rows.map((item) => this.processJudge(batchId, ownerId, item.judge_id)));
    await this.updateBatchStatus(batchId);
  }

  async processRetry(batchId: string, ownerId: string, judgeId: string) {
    await this.processJudge(batchId, ownerId, judgeId);
    await this.updateBatchStatus(batchId);
  }

  private async processJudge(batchId: string, ownerId: string, judgeId: string) {
    const result = await this.pool.query<{
      evaluation_id: string; provider: string; model_version: string; status: string;
      evaluation_context: EvaluationContext;
    }>(
      'SELECT e.evaluation_id, e.provider, e.model_version, e.status, b.evaluation_context FROM judge_evaluations e JOIN judge_evaluation_batches b ON b.batch_id = e.batch_id WHERE e.batch_id = $1 AND e.owner_id = $2 AND e.judge_id = $3',
      [batchId, ownerId, judgeId]
    );
    const evaluation = result.rows[0];
    if (!evaluation || evaluation.status === 'completed') return;

    const profile = this.profiles.find((item) =>
      item.judgeId === judgeId && item.provider === evaluation.provider && item.modelVersion === evaluation.model_version
    );
    if (!profile || profile.provider !== 'openai-compatible') {
      await this.pool.query(
        "UPDATE judge_evaluations SET status = 'unavailable', error_message = $4, updated_at = NOW() WHERE evaluation_id = $1 AND batch_id = $2 AND owner_id = $3",
        [evaluation.evaluation_id, batchId, ownerId, 'The configured judge provider or model version is unavailable.']
      );
      await this.pool.query(
        "UPDATE provider_usage SET status = 'failed', error_message = $2 WHERE evaluation_id = $1 AND status = 'estimated'",
        [evaluation.evaluation_id, 'Judge provider configuration is unavailable.']
      );
      return;
    }

    await this.pool.query(
      "UPDATE judge_evaluations SET status = 'running', attempt_count = attempt_count + 1, updated_at = NOW() WHERE evaluation_id = $1 AND owner_id = $2",
      [evaluation.evaluation_id, ownerId]
    );
    try {
      const output = await this.provider.evaluateResponse(profile, evaluation.evaluation_context);
      await this.pool.query(
        "UPDATE judge_evaluations SET status = 'completed', scores = $2::jsonb, total = $3, rationale = $4, request_id = $5, error_message = NULL, completed_at = NOW(), updated_at = NOW() WHERE evaluation_id = $1 AND owner_id = $6",
        [evaluation.evaluation_id, JSON.stringify(output.scores), output.total, output.rationale, output.requestId, ownerId]
      );
      await this.pool.query(
        "UPDATE provider_usage SET status = 'recorded', actual_cost = $2, error_message = NULL WHERE usage_id = (SELECT usage_id FROM provider_usage WHERE evaluation_id = $1 AND status = 'estimated' ORDER BY created_at DESC LIMIT 1)",
        [evaluation.evaluation_id, output.actualCostUsd]
      );
    } catch (error) {
      const message = error instanceof Error ? error.message.slice(0, 1000) : 'Judge provider request failed.';
      await this.pool.query(
        "UPDATE judge_evaluations SET status = 'failed', error_message = $2, updated_at = NOW() WHERE evaluation_id = $1 AND owner_id = $3",
        [evaluation.evaluation_id, message, ownerId]
      );
      await this.pool.query(
        "UPDATE provider_usage SET status = 'failed', error_message = $2 WHERE usage_id = (SELECT usage_id FROM provider_usage WHERE evaluation_id = $1 AND status = 'estimated' ORDER BY created_at DESC LIMIT 1)",
        [evaluation.evaluation_id, message]
      );
    }
  }

  private async updateBatchStatus(batchId: string) {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const batchResult = await client.query<{ mode: string }>(
        'SELECT mode FROM judge_evaluation_batches WHERE batch_id = $1 FOR UPDATE', [batchId]
      );
      const mode = batchResult.rows[0]?.mode;
      if (!mode) {
        await client.query('COMMIT');
        return;
      }
      const counts = await client.query<{
        total: string; completed: string; failed: string; unavailable: string; pending: string; running: string;
      }>(
        "SELECT COUNT(*)::text AS total, COUNT(*) FILTER (WHERE status = 'completed')::text AS completed, COUNT(*) FILTER (WHERE status = 'failed')::text AS failed, COUNT(*) FILTER (WHERE status = 'unavailable')::text AS unavailable, COUNT(*) FILTER (WHERE status = 'pending')::text AS pending, COUNT(*) FILTER (WHERE status = 'running')::text AS running FROM judge_evaluations WHERE batch_id = $1",
        [batchId]
      );
      const count = counts.rows[0];
      if (!count) {
        await client.query('COMMIT');
        return;
      }
      const total = Number(count.total);
      const completed = Number(count.completed);
      const failed = Number(count.failed) + Number(count.unavailable);
      const remaining = Number(count.pending) + Number(count.running);
      let status = 'failed';
      if (mode === 'manual') status = completed === 5 ? 'completed' : 'needs_manual';
      else if (remaining > 0) status = Number(count.running) > 0 ? 'running' : 'queued';
      else if (completed === total && total === 5) status = 'completed';
      else if (completed > 0 || failed > 0) status = completed > 0 ? 'partial' : 'failed';
      await client.query('UPDATE judge_evaluation_batches SET status = $2, updated_at = NOW() WHERE batch_id = $1', [batchId, status]);
      await client.query('COMMIT');
    } catch (error) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw error;
    } finally {
      client.release();
    }
  }
  async markQueueFailure(batchId: string, judgeId: string | null, error: Error) {
    const message = error.message.slice(0, 1000);
    if (judgeId) {
      await this.pool.query(
        "UPDATE judge_evaluations SET status = 'failed', error_message = $3, updated_at = NOW() WHERE batch_id = $1 AND judge_id = $2 AND status IN ('pending', 'running')",
        [batchId, judgeId, message]
      );
      await this.pool.query(
        "UPDATE provider_usage SET status = 'failed', error_message = $2 WHERE evaluation_id = (SELECT evaluation_id FROM judge_evaluations WHERE batch_id = $1 AND judge_id = $3) AND status = 'estimated'",
        [batchId, message, judgeId]
      );
    } else {
      await this.pool.query(
        "UPDATE judge_evaluations SET status = 'failed', error_message = $2, updated_at = NOW() WHERE batch_id = $1 AND status IN ('pending', 'running')",
        [batchId, message]
      );
      await this.pool.query(
        "UPDATE provider_usage SET status = 'failed', error_message = $2 WHERE evaluation_batch_id = $1 AND status = 'estimated'",
        [batchId, message]
      );
    }
    await this.updateBatchStatus(batchId);
  }
}

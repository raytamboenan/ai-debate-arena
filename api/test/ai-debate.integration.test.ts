import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import pg from 'pg';
const { Pool } = pg;
import type { Queue } from 'bullmq';
import { AIDebateService } from '../src/services/ai-debate.js';
import type { JudgeProfile } from '../src/providers/judge/types.js';
import type { DebateGenerationProvider } from '../src/providers/debate/types.js';
import type { VideoQueueJobPayload } from '../src/queue.js';

test('PostgreSQL-backed AI debate completes five rounds and publishes only a five-judge verdict', {
  skip: !process.env.DATABASE_URL
}, async () => {
  const pool = new Pool({ connectionString: process.env.DATABASE_URL });
  const ownerId = 'ai-debate-integration-' + randomUUID();
  const secondOwnerId = 'ai-debate-integration-budget-' + randomUUID();
  const profile = (judgeId: string): JudgeProfile => ({
    judgeId,
    provider: 'openai-compatible',
    model: 'test-model-' + judgeId,
    modelVersion: 'test-model-2026-12',
    baseUrl: 'https://provider.example/v1/chat/completions',
    apiKey: 'integration-secret',
    estimatedCostUsd: 0.01
  });
  const teamA = profile('debate-team-a');
  const teamB = profile('debate-team-b');
  const moderator = profile('debate-moderator');
  const judges = Array.from({ length: 5 }, (_, index) => profile('judge-' + (index + 1)));
  const queue = {
    async add() { return { id: 'integration-job-' + randomUUID() }; }
  } as unknown as Queue<VideoQueueJobPayload>;
  const provider: DebateGenerationProvider = {
    async generate(_selectedProfile, request) {
      if (request.systemPrompt.includes('neutral chair')) {
        return {
          content: JSON.stringify({
            decision: 'CLOSE',
            rationale: 'The main arguments have been exchanged and further rounds would repeat the established clash.',
            unresolvedArguments: [],
            nextRoundFocus: '',
            repetitionNotes: 'The core positions have been sufficiently tested.'
          }),
          requestId: randomUUID(),
          promptTokens: 100,
          completionTokens: 40,
          actualCostUsd: 0.001
        };
      }
      if (request.systemPrompt.includes('independent final judges')) {
        return {
          content: JSON.stringify({
            scores: {
              logic: { a: 18, b: 14 },
              evidence: { a: 18, b: 14 },
              rebuttal: { a: 18, b: 14 },
              depth: { a: 18, b: 14 },
              clarity: { a: 18, b: 14 }
            },
            rationale: 'Team A consistently supports its claims, answers material objections, and weighs the decisive impacts more persuasively.',
            keyReasons: ['Consistent logical framework', 'Better supported central claims', 'More direct comparative rebuttal']
          }),
          requestId: randomUUID(),
          promptTokens: 1200,
          completionTokens: 160,
          actualCostUsd: 0.001
        };
      }
      return {
        content: JSON.stringify({
          response: 'This is a sufficiently detailed test debate response. It develops a clear claim, explains the reasoning, considers the opposing position, and identifies why the argument matters in the context of the motion.',
          keyClaims: ['The central policy claim has a stated mechanism.'],
          claimsRequiringVerification: ['The comparative outcome should be checked against current data.']
        }),
        requestId: randomUUID(),
        promptTokens: 900,
        completionTokens: 220,
        actualCostUsd: 0.001
      };
    }
  };
  const service = new AIDebateService(
    pool,
    queue,
    { teamA, teamB, moderator },
    judges,
    provider,
    { maxMatchCostUsd: 1, dailyBudgetUsd: 0.35, maxRounds: 5 }
  );

  try {
    const created = await service.createMatch(ownerId, {
      topic: 'Should governments regulate generative AI?',
      context: 'Test context for a five-round debate.',
      language: 'en',
      teamASide: 'PRO'
    }, 'integration-' + randomUUID());
    const matchId = created.match.matchId;
    assert.equal(created.match.status, 'queued');

    await assert.rejects(
      service.createMatch(secondOwnerId, {
        topic: 'Should public AI models be audited?',
        context: '',
        language: 'en',
        teamASide: 'PRO'
      }, 'integration-budget-' + randomUUID()),
      (error: unknown) => error instanceof Error && error.message.includes('global daily AI debate budget')
    );

    await service.processMatch(matchId, ownerId);
    const result = await service.getMatch(ownerId, matchId);
    const match = result.match;

    assert.equal(match.status, 'completed');
    assert.equal(match.currentRound, 5);
    assert.equal(match.turns.length, 12);
    assert.equal(match.roundReviews.length, 5);
    assert.equal(match.judges.length, 5);
    assert.ok(match.judges.every((judge) => judge.status === 'completed'));
    assert.equal(match.finalVerdict.status, 'completed');
    assert.equal(match.finalVerdict.judgeCount, 5);
    assert.equal(match.finalVerdict.winner, 'A');
    assert.equal(match.finalVerdict.teamA.score, 90);
    assert.ok(match.actualCostUsd > 0);
    assert.ok(match.estimatedCostUsd >= match.actualCostUsd);

    const audit = await pool.query(
      'SELECT COUNT(*)::int AS total, COUNT(*) FILTER (WHERE status = $2)::int AS completed FROM ai_debate_provider_calls WHERE match_id = $1',
      [matchId, 'completed']
    );
    assert.equal(audit.rows[0].total, 22);
    assert.equal(audit.rows[0].completed, 22);

    const usage = await pool.query(
      'SELECT status, estimated_cost, actual_cost FROM provider_usage WHERE ai_debate_match_id = $1',
      [matchId]
    );
    assert.equal(usage.rows[0].status, 'recorded');
    assert.ok(Number(usage.rows[0].actual_cost) > 0);
  } finally {
    await pool.query('DELETE FROM provider_usage WHERE owner_id = ANY($1::text[])', [[ownerId, secondOwnerId]]);
    await pool.query('DELETE FROM app_users WHERE user_id = ANY($1::text[])', [[ownerId, secondOwnerId]]);
    await pool.end();
  }
});

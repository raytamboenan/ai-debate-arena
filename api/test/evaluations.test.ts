import test from 'node:test';
import assert from 'node:assert/strict';
import { buildApp } from '../src/app.js';
import { AppError } from '../src/errors.js';
import { buildEvaluationContext } from '../src/services/evaluations.js';
import type { AppConfig } from '../src/config.js';
import type { ResponseEvaluationService } from '../src/services/evaluations.js';
import type { MatchSnapshotInput } from '../src/schemas.js';

const testConfig: AppConfig = {
  nodeEnv: 'test',
  isProduction: false,
  host: '127.0.0.1',
  port: 8080,
  logLevel: 'silent',
  trustProxy: false,
  databaseUrl: 'postgres://unused',
  databaseSsl: false,
  redisUrl: 'redis://unused',
  jwtSecret: 'unit-test-secret-that-is-at-least-thirty-two-characters',
  jwtIssuer: 'ada-test-issuer',
  jwtAudience: 'ada-test-audience',
  authMode: 'local-hs256',
  authJwksUrl: undefined,
  authIssuer: undefined,
  authAudience: undefined,
  authAllowedAlgorithms: ['RS256', 'ES256'],
  debateWorkerConcurrency: 1,
  corsOrigins: ['http://localhost:5500'],
  s3Endpoint: 'http://localhost:9000',
  s3Region: 'us-east-1',
  s3Bucket: 'ada-test',
  s3AccessKeyId: 'test-access',
  s3SecretAccessKey: 'test-secret',
  s3ForcePathStyle: true,
  signedUrlTtlSeconds: 300,
  maxUploadBytes: 262144000,
  debateProfiles: { teamA: null, teamB: null, moderator: null },
  debateMaxMatchCostUsd: 0,
  debateDailyBudgetUsd: 0,
  debateTimeoutMs: 60000,
  debateMaxRounds: 10,
  judgeProfiles: [],
  judgeMaxBatchCostUsd: 0,
  judgeDailyBudgetUsd: 0,
  judgeTimeoutMs: 45000,
  mediaTts: null,
  mediaAvatar: null,
  mediaVoiceProfiles: [],
  mediaAvatarProfiles: [],
  mediaMaxJobCostUsd: 0,
  mediaDailyBudgetUsd: 0,
  mediaTimeoutMs: 60000,
  mediaMaxTextChars: 12000
};

const snapshot: MatchSnapshotInput = {
  id: 'match-phase3-01',
  topic: 'Should AI be regulated?',
  context: 'A neutral debate context.',
  teamA: { name: 'Team A', side: 'PRO' },
  teamB: { name: 'Team B', side: 'CONTRA' },
  turns: [
    { id: 'turn-01', round: 1, stage: 'Opening statement', team: 'A', response: 'Opening response', responseVersion: 1 },
    { id: 'turn-02', round: 1, stage: 'Argument exchange', team: 'B', response: 'A response that addresses the opening', responseVersion: 1 },
    { id: 'turn-03', round: 2, stage: 'Argument exchange', team: 'A', response: 'Current response to score', responseVersion: 1 },
    { id: 'turn-04', round: 2, stage: 'Argument exchange', team: 'B', response: 'Future response must not be sent to this judge', responseVersion: 1 }
  ],
  judges: [],
  status: 'debate'
};

function createEvaluationFake() {
  const calls: Array<{ name: string; args: unknown[] }> = [];
  const fake = {
    getConfiguration() {
      return { automatedEnabled: false, configuredCount: 0, requiredCount: 5, profiles: [] };
    },
    async requestEvaluations(...args: unknown[]) {
      calls.push({ name: 'requestEvaluations', args });
      return { batchId: 'c0a80101-0000-4000-8000-000000000010', status: 'queued', judges: [] };
    },
    async createManualBatch(...args: unknown[]) {
      calls.push({ name: 'createManualBatch', args });
      return { batchId: 'c0a80101-0000-4000-8000-000000000011', status: 'needs_manual', judges: [] };
    },
    async getLatestForTurn(...args: unknown[]) {
      calls.push({ name: 'getLatestForTurn', args });
      return null;
    },
    async getBatch(...args: unknown[]) {
      calls.push({ name: 'getBatch', args });
      return { batchId: args[1], status: 'partial', judges: [] };
    },
    async retryJudge(...args: unknown[]) {
      calls.push({ name: 'retryJudge', args });
      return { batchId: args[1], status: 'queued', judges: [] };
    },
    async saveManualEvaluation(...args: unknown[]) {
      calls.push({ name: 'saveManualEvaluation', args });
      return { batchId: args[1], status: 'needs_manual', judges: [] };
    }
  };
  return { service: fake as unknown as ResponseEvaluationService, calls };
}

async function makeApp() {
  const evaluation = createEvaluationFake();
  const app = await buildApp({
    config: testConfig,
    service: {} as never,
    evaluationService: evaluation.service
  });
  const token = app.jwt.sign({ sub: 'phase3-user' });
  return { app, authorization: 'Bearer ' + token, calls: evaluation.calls };
}

test('evaluation context includes only prior completed turns and current response', () => {
  const context = buildEvaluationContext(snapshot, snapshot.id, 'turn-03');
  assert.equal(context.speakerTeam, 'A');
  assert.equal(context.speakerSide, 'PRO');
  assert.equal(context.previousTurns.length, 2);
  assert.equal(context.previousTurns[0]?.turnId, 'turn-01');
  assert.equal(context.previousTurns[1]?.turnId, 'turn-02');
  assert.equal(context.response, 'Current response to score');
  assert.equal(JSON.stringify(context).includes('Future response must not be sent'), false);
});

test('opening response context has no prior arguments and is not forced to rebut', () => {
  const context = buildEvaluationContext(snapshot, snapshot.id, 'turn-01');
  assert.equal(context.previousTurns.length, 0);
});

test('evaluation context rejects mismatched match IDs and unanswered turns', () => {
  assert.throws(() => buildEvaluationContext(snapshot, 'another-match', 'turn-01'), (error: unknown) =>
    error instanceof AppError && error.code === 'MATCH_ID_MISMATCH'
  );
  const incomplete: MatchSnapshotInput = {
    ...snapshot,
    turns: [{ id: 'pending-turn', round: 1, stage: 'Opening statement', team: 'A', response: '' }]
  };
  assert.throws(() => buildEvaluationContext(incomplete, snapshot.id, 'pending-turn'), (error: unknown) =>
    error instanceof AppError && error.code === 'TURN_RESPONSE_INCOMPLETE'
  );
});

test('automated evaluation route is authenticated and requires idempotency', async () => {
  const { app, authorization, calls } = await makeApp();
  try {
    const unauthenticated = await app.inject({
      method: 'POST',
      url: '/api/v1/matches/match-phase3-01/turns/turn-03/evaluations',
      payload: { matchSnapshot: snapshot }
    });
    assert.equal(unauthenticated.statusCode, 401);

    const missingKey = await app.inject({
      method: 'POST',
      url: '/api/v1/matches/match-phase3-01/turns/turn-03/evaluations',
      headers: { authorization },
      payload: { matchSnapshot: snapshot }
    });
    assert.equal(missingKey.statusCode, 400);
    assert.equal(missingKey.json().error.code, 'IDEMPOTENCY_KEY_REQUIRED');

    const response = await app.inject({
      method: 'POST',
      url: '/api/v1/matches/match-phase3-01/turns/turn-03/evaluations',
      headers: { authorization, 'idempotency-key': 'phase3-turn-03-run1' },
      payload: { matchSnapshot: snapshot }
    });
    assert.equal(response.statusCode, 202);
    assert.equal(response.json().batch.batchId, 'c0a80101-0000-4000-8000-000000000010');
    assert.equal(calls[0]?.name, 'requestEvaluations');
    assert.equal(calls[0]?.args[0], 'phase3-user');
    assert.equal(calls[0]?.args[1], 'match-phase3-01');
    assert.equal(calls[0]?.args[2], 'turn-03');
  } finally {
    await app.close();
  }
});

test('manual evaluation route creates an explicit manual batch', async () => {
  const { app, authorization, calls } = await makeApp();
  try {
    const response = await app.inject({
      method: 'POST',
      url: '/api/v1/matches/match-phase3-01/turns/turn-03/evaluations/manual',
      headers: { authorization, 'idempotency-key': 'phase3-manual-03' },
      payload: { matchSnapshot: snapshot }
    });
    assert.equal(response.statusCode, 201);
    assert.equal(response.json().batch.status, 'needs_manual');
    assert.equal(calls[0]?.name, 'createManualBatch');
  } finally {
    await app.close();
  }
});

test('manual scores enforce five integer criteria between zero and twenty', async () => {
  const { app, authorization, calls } = await makeApp();
  try {
    const invalid = await app.inject({
      method: 'PUT',
      url: '/api/v1/evaluation-batches/c0a80101-0000-4000-8000-000000000011/judges/manual-judge-1/manual',
      headers: { authorization },
      payload: {
        scores: { logic: 21, evidence: 10, rebuttal: 10, depth: 10, clarity: 10 },
        rationale: 'A sufficiently detailed rationale.'
      }
    });
    assert.equal(invalid.statusCode, 400);
    assert.equal(invalid.json().error.code, 'VALIDATION_ERROR');

    const valid = await app.inject({
      method: 'PUT',
      url: '/api/v1/evaluation-batches/c0a80101-0000-4000-8000-000000000011/judges/manual-judge-1/manual',
      headers: { authorization },
      payload: {
        scores: { logic: 18, evidence: 17, rebuttal: 16, depth: 18, clarity: 17 },
        rationale: 'A sufficiently detailed rationale.'
      }
    });
    assert.equal(valid.statusCode, 200);
    assert.equal(calls[0]?.name, 'saveManualEvaluation');
    assert.equal(typeof calls[0]?.args[3], 'object');
  } finally {
    await app.close();
  }
});

test('batch reads and retry route are owner-authenticated', async () => {
  const { app, authorization, calls } = await makeApp();
  try {
    const read = await app.inject({
      method: 'GET',
      url: '/api/v1/evaluation-batches/c0a80101-0000-4000-8000-000000000010',
      headers: { authorization }
    });
    assert.equal(read.statusCode, 200);
    const retry = await app.inject({
      method: 'POST',
      url: '/api/v1/evaluation-batches/c0a80101-0000-4000-8000-000000000010/judges/judge-4/retry',
      headers: { authorization }
    });
    assert.equal(retry.statusCode, 202);
    assert.equal(calls.some((call) => call.name === 'retryJudge' && call.args[2] === 'judge-4'), true);
  } finally {
    await app.close();
  }
});

import test from 'node:test';
import assert from 'node:assert/strict';
import { buildApp } from '../src/app.js';
import type { AppConfig } from '../src/config.js';
import type { StudioService } from '../src/services.js';
import type { AIDebateService } from '../src/services/ai-debate.js';

const config = {
  logLevel: 'silent',
  trustProxy: false,
  corsOrigins: ['http://localhost:5500'],
  jwtSecret: 'unit-test-secret-that-is-at-least-thirty-two-characters',
  jwtIssuer: 'ada-test-issuer',
  jwtAudience: 'ada-test-audience',
  opsMetricsToken: undefined
} as unknown as AppConfig;

test('AI debate provider status is authenticated and does not expose provider secrets', async () => {
  const fakeDebate = {
    getConfiguration() {
      return {
        enabled: false,
        reasons: ['providers are not configured'],
        minRounds: 5,
        maxRounds: 10,
        estimatedMaxCostUsd: 0,
        agents: { teamA: null, teamB: null, moderator: null },
        finalJudges: [],
        finalJudgeCount: 0
      };
    }
  } as unknown as AIDebateService;
  const app = await buildApp({
    config,
    service: { checkDependencies: async () => ({ status: 'ready' }) } as unknown as StudioService,
    aiDebateService: fakeDebate
  });
  try {
    const denied = await app.inject({ method: 'GET', url: '/api/v1/ai-debate-providers/status' });
    assert.equal(denied.statusCode, 401);
    const token = app.jwt.sign({ sub: 'ai-debate-test-user' });
    const response = await app.inject({
      method: 'GET',
      url: '/api/v1/ai-debate-providers/status',
      headers: { authorization: 'Bearer ' + token }
    });
    assert.equal(response.statusCode, 200);
    assert.equal(response.json().configuration.minRounds, 5);
    assert.equal(JSON.stringify(response.json()).includes('apiKey'), false);
  } finally {
    await app.close();
  }
});

test('AI debate creation requires idempotency and returns an asynchronous match', async () => {
  const calls: unknown[] = [];
  const fakeDebate = {
    getConfiguration() { return { enabled: true }; },
    async createMatch(ownerId: string, input: unknown, idempotencyKey: string) {
      calls.push({ ownerId, input, idempotencyKey });
      return { match: { matchId: '00000000-0000-4000-8000-000000000001', status: 'queued' } };
    }
  } as unknown as AIDebateService;
  const app = await buildApp({
    config,
    service: { checkDependencies: async () => ({ status: 'ready' }) } as unknown as StudioService,
    aiDebateService: fakeDebate
  });
  try {
    const token = app.jwt.sign({ sub: 'ai-debate-test-user' });
    const headers = { authorization: 'Bearer ' + token };
    const missingKey = await app.inject({
      method: 'POST',
      url: '/api/v1/ai-debates',
      headers,
      payload: { topic: 'Should AI be regulated?' }
    });
    assert.equal(missingKey.statusCode, 400);
    assert.equal(missingKey.json().error.code, 'IDEMPOTENCY_KEY_REQUIRED');

    const created = await app.inject({
      method: 'POST',
      url: '/api/v1/ai-debates',
      headers: { ...headers, 'idempotency-key': 'ai-debate-create-test-01' },
      payload: { topic: 'Should AI be regulated?', language: 'id', teamASide: 'PRO' }
    });
    assert.equal(created.statusCode, 202);
    assert.equal(created.json().match.status, 'queued');
    assert.equal(calls.length, 1);
  } finally {
    await app.close();
  }
});

test('AI debate routes reject malformed UUIDs before calling the service', async () => {
  const fakeDebate = {
    async getMatch() { throw new Error('This method must not be called.'); }
  } as unknown as AIDebateService;
  const app = await buildApp({
    config,
    service: { checkDependencies: async () => ({ status: 'ready' }) } as unknown as StudioService,
    aiDebateService: fakeDebate
  });
  try {
    const token = app.jwt.sign({ sub: 'ai-debate-test-user' });
    const response = await app.inject({
      method: 'GET',
      url: '/api/v1/ai-debates/not-a-uuid',
      headers: { authorization: 'Bearer ' + token }
    });
    assert.equal(response.statusCode, 400);
    assert.equal(response.json().error.code, 'VALIDATION_ERROR');
  } finally {
    await app.close();
  }
});

import test from 'node:test';
import assert from 'node:assert/strict';
import { buildApp } from '../src/app.js';
import { AppError } from '../src/errors.js';
import type { AppConfig } from '../src/config.js';
import type { StudioService } from '../src/services.js';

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
  opsMetricsToken: undefined,
  s3Endpoint: 'http://localhost:9000',
  s3Region: 'us-east-1',
  s3Bucket: 'ada-test',
  s3AccessKeyId: 'test-access',
  s3SecretAccessKey: 'test-secret',
  s3ForcePathStyle: true,
  signedUrlTtlSeconds: 300,
  maxUploadBytes: 262144000,
  videoWorkerConcurrency: 2,
  videoRenderSegmentFrames: 900,
  videoRenderConcurrency: 2,
  videoRenderOffthreadVideoThreads: 2,
  videoRenderOffthreadVideoCacheBytes: 268435456,
  videoRenderTimeoutMs: 30000,
  videoRenderMaxDurationSeconds: 3600,
  videoRenderCacheDir: '/tmp/ada-render-cache',
  videoRenderCacheMaxBytes: 2147483648,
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

function createFakeService() {
  const projects = new Map<string, { ownerId: string; project: Record<string, unknown> }>();
  const service = {
    async checkDependencies() {
      return { status: 'ready', checks: { database: true, queue: true, storage: true } };
    },
    async createProject(ownerId: string, input: { matchSnapshot: { id: string; topic: string } }, key: string) {
      const project = {
        projectId: 'c0a80101-0000-4000-8000-000000000001',
        matchId: input.matchSnapshot.id,
        matchSnapshotHash: 'a'.repeat(64),
        schemaVersion: 1,
        status: 'draft',
        idempotencyKey: key
      };
      projects.set(project.projectId, { ownerId, project });
      return project;
    },
    async getProject(ownerId: string, projectId: string) {
      const item = projects.get(projectId);
      if (!item || item.ownerId !== ownerId) throw new AppError(404, 'PROJECT_NOT_FOUND', 'Video project not found.');
      return item.project;
    },
    async patchProject(ownerId: string, projectId: string) {
      const item = projects.get(projectId);
      if (!item || item.ownerId !== ownerId) throw new AppError(404, 'PROJECT_NOT_FOUND', 'Video project not found.');
      return item.project;
    },
    async deleteProject(ownerId: string, projectId: string) {
      await this.getProject(ownerId, projectId);
      return { jobId: 'c0a80101-0000-4000-8000-000000000002', status: 'queued' };
    },
    async createUploadUrl() {
      return { assetId: 'c0a80101-0000-4000-8000-000000000003', uploadUrl: 'https://storage.invalid/signed', expiresIn: 300 };
    },
    async completeUpload(_ownerId: string, _projectId: string, assetId: string) {
      return { assetId, status: 'uploaded' };
    },
    async createDownloadUrl() {
      return { assetId: 'c0a80101-0000-4000-8000-000000000003', downloadUrl: 'https://storage.invalid/read', expiresIn: 300 };
    },
    async requestRender() {
      throw new AppError(409, 'RENDER_ENGINE_UNAVAILABLE', 'The render engine is not part of Phase 2.');
    },
    async getJob() {
      return { jobId: 'c0a80101-0000-4000-8000-000000000002', status: 'queued' };
    },
    async getJobEvents(_ownerId: string, jobId: string) {
      return { events: [{ eventId: 'event-1', jobId, type: 'segment_completed', severity: 'info' }] };
    },
    async getOperationalMetrics() {
      return {
        service: 'ada-video-studio',
        sampledAt: '2026-12-08T00:00:00.000Z',
        queue: { waiting: 1, active: 2, failed: 0 },
        renderJobs: [],
        renderSegments: [],
        staleRunningRenderJobs: 0,
        eventsLast24Hours: 3,
        renderAssetCache: null
      };
    },
    async cancelJob() {
      return { jobId: 'c0a80101-0000-4000-8000-000000000002', status: 'cancelled' };
    }
  };
  return service as unknown as StudioService;
}

async function makeApp() {
  const app = await buildApp({ config: testConfig, service: createFakeService() });
  const token = app.jwt.sign({ sub: 'user-ada-01' });
  return { app, authorization: 'Bearer ' + token };
}

const snapshot = {
  id: 'match-fixture-01',
  topic: 'Should AI be regulated?',
  teamA: { name: 'Team A' },
  teamB: { name: 'Team B' },
  turns: [
    { id: 'turn-01', round: 1, stage: 'Opening statement', team: 'A', response: 'Opening response' }
  ],
  judges: [],
  status: 'completed'
};

test('liveness and readiness endpoints are available without user authentication', async () => {
  const { app } = await makeApp();
  try {
    const live = await app.inject({ method: 'GET', url: '/health/live' });
    const ready = await app.inject({ method: 'GET', url: '/health/ready' });
    assert.equal(live.statusCode, 200);
    assert.equal(ready.statusCode, 200);
    assert.equal(ready.json().status, 'ready');
  } finally {
    await app.close();
  }
});

test('project routes reject requests without a bearer token', async () => {
  const { app } = await makeApp();
  try {
    const response = await app.inject({ method: 'GET', url: '/api/v1/video-projects/c0a80101-0000-4000-8000-000000000001' });
    assert.equal(response.statusCode, 401);
    assert.equal(response.json().error.code, 'UNAUTHENTICATED');
  } finally {
    await app.close();
  }
});

test('project creation requires an idempotency key and validates the selected match snapshot', async () => {
  const { app, authorization } = await makeApp();
  try {
    const missingKey = await app.inject({
      method: 'POST',
      url: '/api/v1/video-projects',
      headers: { authorization },
      payload: { schemaVersion: 1, matchSnapshot: snapshot, config: {}, scenePlan: [], sceneOverrides: {} }
    });
    assert.equal(missingKey.statusCode, 400);
    assert.equal(missingKey.json().error.code, 'IDEMPOTENCY_KEY_REQUIRED');

    const created = await app.inject({
      method: 'POST',
      url: '/api/v1/video-projects',
      headers: { authorization, 'idempotency-key': 'ada-project-fixture-01' },
      payload: { schemaVersion: 1, matchSnapshot: snapshot, config: {}, scenePlan: [], sceneOverrides: {} }
    });
    assert.equal(created.statusCode, 201);
    assert.equal(created.json().project.matchId, snapshot.id);
  } finally {
    await app.close();
  }
});

test('project ownership is enforced by the service boundary', async () => {
  const { app, authorization } = await makeApp();
  try {
    const response = await app.inject({
      method: 'GET',
      url: '/api/v1/video-projects/c0a80101-0000-4000-8000-000000000001',
      headers: { authorization }
    });
    assert.equal(response.statusCode, 404);
    assert.equal(response.json().error.code, 'PROJECT_NOT_FOUND');
  } finally {
    await app.close();
  }
});

test('preview endpoint requires an explicitly configured render worker', async () => {
  const { app, authorization } = await makeApp();
  try {
    const response = await app.inject({
      method: 'POST',
      url: '/api/v1/video-projects/c0a80101-0000-4000-8000-000000000001/preview',
      headers: { authorization }
    });
    assert.equal(response.statusCode, 503);
    assert.equal(response.json().error.code, 'RENDER_ENGINE_UNAVAILABLE');
  } finally {
    await app.close();
  }
});

test('render job event route is authenticated and returns owner-scoped event history', async () => {
  const { app, authorization } = await makeApp();
  try {
    const denied = await app.inject({
      method: 'GET',
      url: '/api/v1/render-jobs/c0a80101-0000-4000-8000-000000000002/events'
    });
    assert.equal(denied.statusCode, 401);
    const response = await app.inject({
      method: 'GET',
      url: '/api/v1/render-jobs/c0a80101-0000-4000-8000-000000000002/events',
      headers: { authorization }
    });
    assert.equal(response.statusCode, 200);
    assert.equal(response.json().events[0].type, 'segment_completed');
  } finally {
    await app.close();
  }
});

test('internal metrics stay hidden unless a valid operations token is configured', async () => {
  const disabled = await makeApp();
  try {
    const response = await disabled.app.inject({ method: 'GET', url: '/internal/metrics' });
    assert.equal(response.statusCode, 404);
    assert.equal(response.json().error.code, 'METRICS_NOT_ENABLED');
  } finally {
    await disabled.app.close();
  }

  const token = 'ops-test-token-that-is-longer-than-thirty-two-characters';
  const app = await buildApp({
    config: { ...testConfig, opsMetricsToken: token },
    service: createFakeService()
  });
  try {
    const denied = await app.inject({
      method: 'GET',
      url: '/internal/metrics',
      headers: { 'x-ops-token': 'incorrect-token' }
    });
    assert.equal(denied.statusCode, 401);
    assert.equal(denied.json().error.code, 'METRICS_UNAUTHORIZED');
    const allowed = await app.inject({
      method: 'GET',
      url: '/internal/metrics',
      headers: { 'x-ops-token': token }
    });
    assert.equal(allowed.statusCode, 200);
    assert.equal(allowed.json().queue.active, 2);
    assert.equal(allowed.json().eventsLast24Hours, 3);
  } finally {
    await app.close();
  }
});

test('asset upload requests validate content type and size fields', async () => {
  const { app, authorization } = await makeApp();
  try {
    const response = await app.inject({
      method: 'POST',
      url: '/api/v1/video-projects/c0a80101-0000-4000-8000-000000000001/assets/upload-url',
      headers: { authorization },
      payload: { kind: 'voice_audio', filename: 'voice.mp3', contentType: 'application/octet-stream', sizeBytes: 1024 }
    });
    assert.equal(response.statusCode, 400);
    assert.equal(response.json().error.code, 'VALIDATION_ERROR');
  } finally {
    await app.close();
  }
});

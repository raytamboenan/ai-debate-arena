import test from 'node:test';
import assert from 'node:assert/strict';
import { buildApp } from '../src/app.js';
import type { AppConfig } from '../src/config.js';
import type { MediaGenerationService } from '../src/services/media-generation.js';

const config: AppConfig = {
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
  corsOrigins: ['http://localhost:5500'],
  s3Endpoint: 'http://localhost:9000',
  s3Region: 'us-east-1',
  s3Bucket: 'ada-test',
  s3AccessKeyId: 'test-access',
  s3SecretAccessKey: 'test-secret',
  s3ForcePathStyle: true,
  signedUrlTtlSeconds: 300,
  maxUploadBytes: 262144000,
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

function createMediaFake() {
  const calls: Array<{ name: string; args: unknown[] }> = [];
  const fake = {
    getConfiguration() {
      return {
        ttsConfigured: false,
        avatarConfigured: false,
        voiceCatalogCount: 0,
        avatarCatalogCount: 0,
        voicePreviewEnabled: false,
        speakerGenerationEnabled: false,
        moderatorGenerationEnabled: false,
        maxJobCostUsd: 0,
        dailyBudgetUsd: 0,
        maxTextChars: 12000
      };
    },
    getLibrary() {
      return { voices: [], avatars: [] };
    },
    async previewVoice(...args: unknown[]) {
      calls.push({ name: 'previewVoice', args });
      return { voiceId: args[1], audioBase64: 'YXVkaW8=', contentType: 'audio/mpeg', durationMs: 1000, alignment: [] };
    },
    async estimateGeneration(...args: unknown[]) {
      calls.push({ name: 'estimateGeneration', args });
      return { estimatedCostUsd: 0.02, currency: 'USD', cache: { voiceAudio: false, avatarVideo: false } };
    },
    async requestGeneration(...args: unknown[]) {
      calls.push({ name: 'requestGeneration', args });
      return { jobId: 'c0a80101-0000-4000-8000-000000000021', status: 'queued', estimatedCostUsd: args[4] };
    }
  };
  return { service: fake as unknown as MediaGenerationService, calls };
}

async function makeApp() {
  const media = createMediaFake();
  const app = await buildApp({
    config,
    service: { checkDependencies: async () => ({ status: 'ready', checks: { database: true, queue: true, storage: true } }) } as never,
    mediaService: media.service
  });
  const token = app.jwt.sign({ sub: 'media-test-user' });
  return { app, authorization: 'Bearer ' + token, calls: media.calls };
}

test('media provider status and catalog routes require authentication and never return secrets', async () => {
  const { app, authorization } = await makeApp();
  try {
    const denied = await app.inject({ method: 'GET', url: '/api/v1/media-providers/status' });
    assert.equal(denied.statusCode, 401);

    const status = await app.inject({
      method: 'GET',
      url: '/api/v1/media-providers/status',
      headers: { authorization }
    });
    assert.equal(status.statusCode, 200);
    assert.equal(status.json().configuration.speakerGenerationEnabled, false);
    assert.equal(JSON.stringify(status.json()).includes('apiKey'), false);

    const library = await app.inject({
      method: 'GET',
      url: '/api/v1/media-library',
      headers: { authorization }
    });
    assert.equal(library.statusCode, 200);
    assert.deepEqual(library.json().library, { voices: [], avatars: [] });
  } finally {
    await app.close();
  }
});

test('voice preview validates the selected profile and returns generated audio metadata', async () => {
  const { app, authorization, calls } = await makeApp();
  try {
    const invalid = await app.inject({
      method: 'POST',
      url: '/api/v1/media/voice-preview',
      headers: { authorization },
      payload: { voiceId: '' }
    });
    assert.equal(invalid.statusCode, 400);

    const valid = await app.inject({
      method: 'POST',
      url: '/api/v1/media/voice-preview',
      headers: { authorization },
      payload: { voiceId: 'voice-id' }
    });
    assert.equal(valid.statusCode, 200);
    assert.equal(valid.json().preview.contentType, 'audio/mpeg');
    assert.equal(calls[0]?.name, 'previewVoice');
    assert.equal(calls[0]?.args[0], 'media-test-user');
  } finally {
    await app.close();
  }
});

test('media estimate and generation routes validate team/moderator roles and explicit cost confirmation', async () => {
  const { app, authorization, calls } = await makeApp();
  try {
    const invalidEstimate = await app.inject({
      method: 'POST',
      url: '/api/v1/video-projects/c0a80101-0000-4000-8000-000000000001/media-estimate',
      headers: { authorization },
      payload: { role: 'moderator', turnId: 'turn-01' }
    });
    assert.equal(invalidEstimate.statusCode, 400);

    const estimate = await app.inject({
      method: 'POST',
      url: '/api/v1/video-projects/c0a80101-0000-4000-8000-000000000001/media-estimate',
      headers: { authorization },
      payload: { role: 'A', turnId: 'turn-01', speakingRate: 1 }
    });
    assert.equal(estimate.statusCode, 200);
    assert.equal(estimate.json().estimate.estimatedCostUsd, 0.02);

    const missingKey = await app.inject({
      method: 'POST',
      url: '/api/v1/video-projects/c0a80101-0000-4000-8000-000000000001/media-generation',
      headers: { authorization },
      payload: { role: 'A', turnId: 'turn-01', confirmedEstimatedCostUsd: 0.02 }
    });
    assert.equal(missingKey.statusCode, 400);
    assert.equal(missingKey.json().error.code, 'IDEMPOTENCY_KEY_REQUIRED');

    const created = await app.inject({
      method: 'POST',
      url: '/api/v1/video-projects/c0a80101-0000-4000-8000-000000000001/media-generation',
      headers: { authorization, 'idempotency-key': 'media-generation-01' },
      payload: { role: 'A', turnId: 'turn-01', confirmedEstimatedCostUsd: 0.02 }
    });
    assert.equal(created.statusCode, 202);
    assert.equal(created.json().job.status, 'queued');
    assert.equal(calls.some((call) => call.name === 'requestGeneration'), true);
  } finally {
    await app.close();
  }
});

import test from 'node:test';
import assert from 'node:assert/strict';
import { HttpJsonTTSProvider, HttpJsonAvatarProvider } from '../src/providers/media/http-json.js';
import type { AvatarProviderConfig, TTSProviderConfig } from '../src/providers/media/types.js';

const ttsConfig: TTSProviderConfig = {
  provider: 'configured-tts',
  model: 'tts-model',
  modelVersion: 'tts-model-2026-12',
  baseUrl: 'https://provider.example/v1/tts',
  apiKey: 'tts-secret-never-return-this',
  costPer1000CharsUsd: 0.01
};

const avatarConfig: AvatarProviderConfig = {
  provider: 'configured-avatar',
  model: 'avatar-model',
  modelVersion: 'avatar-model-2026-12',
  baseUrl: 'https://provider.example/v1/avatar',
  apiKey: 'avatar-secret-never-return-this',
  costPerMinuteUsd: 0.5
};

test('HTTP JSON TTS adapter sends a stable request and returns verified word timing', async () => {
  const audio = Buffer.alloc(32, 7);
  const provider = new HttpJsonTTSProvider(ttsConfig, 1000, async (_url, _key, _timeout, body) => {
    assert.equal(body.model, ttsConfig.model);
    assert.equal(body.voiceId, 'provider-voice-id');
    assert.equal(body.locale, 'id-ID');
    assert.equal(body.includeWordAlignment, true);
    assert.equal(body.outputFormat, 'mp3');
    return {
      audioBase64: audio.toString('base64'),
      contentType: 'audio/mpeg',
      durationMs: 1000,
      alignment: [
        { text: 'Selamat', startMs: 0, endMs: 420 },
        { text: 'datang.', startMs: 430, endMs: 900 }
      ],
      requestId: 'tts-request-01',
      actualCostUsd: 0.002
    };
  });
  const result = await provider.synthesize({
    model: ttsConfig.model,
    voiceId: 'provider-voice-id',
    locale: 'id-ID',
    text: 'Selamat datang.',
    speakingRate: 1
  });
  assert.equal(result.audio.length, 32);
  assert.equal(result.durationMs, 1000);
  assert.equal(result.alignment.length, 2);
  assert.equal(result.requestId, 'tts-request-01');
  assert.equal(result.actualCostUsd, 0.002);
});

test('HTTP JSON TTS adapter rejects missing or overlapping word alignment', async () => {
  const audio = Buffer.alloc(32, 8);
  const provider = new HttpJsonTTSProvider(ttsConfig, 1000, async () => ({
    audioBase64: audio.toString('base64'),
    contentType: 'audio/mpeg',
    durationMs: 1000,
    alignment: [
      { text: 'first', startMs: 0, endMs: 700 },
      { text: 'second', startMs: 650, endMs: 900 }
    ]
  }));
  await assert.rejects(provider.synthesize({
    model: ttsConfig.model,
    voiceId: 'voice',
    locale: 'en-US',
    text: 'first second',
    speakingRate: 1
  }), /invalid or overlapping word-alignment timing/);
});

test('HTTP JSON avatar adapter requires MP4 output with matching audio duration', async () => {
  const video = Buffer.alloc(64, 9);
  const provider = new HttpJsonAvatarProvider(avatarConfig, 1000, async (_url, _key, _timeout, body) => {
    assert.equal(body.avatarId, 'provider-avatar-id');
    assert.equal(body.requireLipSync, true);
    assert.equal(body.audioDurationMs, 1500);
    assert.equal(body.aspectRatio, '16:9');
    return {
      videoBase64: video.toString('base64'),
      contentType: 'video/mp4',
      durationMs: 1500,
      lipSyncStatus: 'verified',
      requestId: 'avatar-request-01',
      actualCostUsd: 0.0125
    };
  });
  const result = await provider.renderSpeechClip({
    model: avatarConfig.model,
    avatarId: 'provider-avatar-id',
    locale: 'id-ID',
    audio: Buffer.alloc(20, 1),
    audioContentType: 'audio/mpeg',
    durationMs: 1500,
    aspectRatio: '16:9'
  });
  assert.equal(result.video.length, 64);
  assert.equal(result.lipSyncStatus, 'verified');
  assert.equal(result.requestId, 'avatar-request-01');
});

test('provider HTTP errors do not expose API credentials', async () => {
  const provider = new HttpJsonTTSProvider(ttsConfig, 1000, async () => {
    throw new Error('TTS provider request failed or timed out.');
  });
  await assert.rejects(provider.synthesize({
    model: ttsConfig.model,
    voiceId: 'voice',
    locale: 'id-ID',
    text: 'Sample text.',
    speakingRate: 1
  }), (error: unknown) => error instanceof Error &&
    !error.message.includes(ttsConfig.apiKey) &&
    error.message === 'TTS provider request failed or timed out.'
  );
});

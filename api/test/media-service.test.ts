import test from 'node:test';
import assert from 'node:assert/strict';
import { estimateAvatarCostUsd, MediaGenerationService } from '../src/services/media-generation.js';
import type { AvatarProviderConfig, MediaAvatarProfile, MediaVoiceProfile, TTSProviderConfig } from '../src/providers/media/types.js';
import type { Pool } from 'pg';
import type { PrivateObjectStorage } from '../src/storage.js';

const ttsConfig: TTSProviderConfig = {
  provider: 'tts-provider',
  model: 'tts-model',
  modelVersion: 'tts-model-v1',
  baseUrl: 'https://provider.example/tts',
  apiKey: 'server-side-secret',
  costPer1000CharsUsd: 0.01
};
const avatarConfig: AvatarProviderConfig = {
  provider: 'avatar-provider',
  model: 'avatar-model',
  modelVersion: 'avatar-model-v1',
  baseUrl: 'https://provider.example/avatar',
  apiKey: 'avatar-server-side-secret',
  costPerMinuteUsd: 0.5
};

const approvedVoice: MediaVoiceProfile = {
  id: 'voice-approved',
  providerVoiceId: 'provider-voice-01',
  name: 'Indonesian Clear',
  locale: 'id-ID',
  language: 'Indonesian',
  style: 'Clear and measured',
  roles: ['team', 'moderator'],
  commercialUseApproved: true,
  status: 'available',
  previewText: 'Selamat datang di AI Debate Arena.',
  defaultSpeakingRate: 1
};
const approvedAvatar: MediaAvatarProfile = {
  id: 'avatar-approved',
  providerAvatarId: 'provider-avatar-01',
  name: 'Studio Presenter',
  style: 'Professional presenter',
  languages: ['id-ID'],
  previewImageUrl: 'https://cdn.example/avatar.webp',
  supportedAspectRatios: ['16:9'],
  maxClipDurationSeconds: 120,
  commercialUseApproved: true,
  status: 'available'
};

const approvedVoiceB: MediaVoiceProfile = {
  ...approvedVoice,
  id: 'voice-approved-b',
  providerVoiceId: 'provider-voice-02',
  name: 'Indonesian Analytical',
  roles: ['team']
};

const approvedAvatarB: MediaAvatarProfile = {
  ...approvedAvatar,
  id: 'avatar-approved-b',
  providerAvatarId: 'provider-avatar-02',
  name: 'Studio Presenter B'
};

function service(options: {
  tts?: TTSProviderConfig | null;
  avatar?: AvatarProviderConfig | null;
  voices?: MediaVoiceProfile[];
  avatars?: MediaAvatarProfile[];
  maxJobCostUsd?: number;
  dailyBudgetUsd?: number;
}) {
  return new MediaGenerationService(
    {} as Pool,
    null,
    {} as PrivateObjectStorage,
    options.tts ?? null,
    options.avatar ?? null,
    options.voices || [],
    options.avatars || [],
    { maxJobCostUsd: options.maxJobCostUsd || 0, dailyBudgetUsd: options.dailyBudgetUsd || 0, maxTextChars: 12000 },
    options.tts ? { async synthesize() { throw new Error('not used in configuration test'); } } : null,
    options.avatar ? { async renderSpeechClip() { throw new Error('not used in configuration test'); } } : null
  );
}

test('media generation remains disabled without providers, approved profiles, and explicit budgets', () => {
  const config = service({}).getConfiguration();
  assert.equal(config.ttsConfigured, false);
  assert.equal(config.avatarConfigured, false);
  assert.equal(config.voicePreviewEnabled, false);
  assert.equal(config.speakerGenerationEnabled, false);
  assert.equal(config.moderatorGenerationEnabled, false);
});

test('sample profiles cannot unlock provider generation even when provider endpoints are present', () => {
  const sampleVoice = { ...approvedVoice, commercialUseApproved: false, status: 'preview-only' as const };
  const sampleAvatar = { ...approvedAvatar, commercialUseApproved: false, status: 'preview-only' as const };
  const config = service({
    tts: ttsConfig,
    avatar: avatarConfig,
    voices: [sampleVoice],
    avatars: [sampleAvatar],
    maxJobCostUsd: 2,
    dailyBudgetUsd: 20
  }).getConfiguration();
  assert.equal(config.voiceCatalogCount, 0);
  assert.equal(config.avatarCatalogCount, 0);
  assert.equal(config.voicePreviewEnabled, false);
  assert.equal(config.speakerGenerationEnabled, false);
  assert.equal(config.moderatorGenerationEnabled, false);
});

test('one approved speaker profile is insufficient to enable a two-team avatar debate', () => {
  const config = service({
    tts: ttsConfig,
    avatar: avatarConfig,
    voices: [approvedVoice],
    avatars: [approvedAvatar],
    maxJobCostUsd: 2,
    dailyBudgetUsd: 20
  }).getConfiguration();
  assert.equal(config.voicePreviewEnabled, true);
  assert.equal(config.speakerGenerationEnabled, false);
  assert.equal(config.moderatorGenerationEnabled, true);
  assert.equal(config.teamVoiceProfileCount, 1);
  assert.equal(config.avatarCatalogCount, 1);
});

test('two distinct approved team voices and avatars unlock speaker generation', () => {
  const config = service({
    tts: ttsConfig,
    avatar: avatarConfig,
    voices: [approvedVoice, approvedVoiceB],
    avatars: [approvedAvatar, approvedAvatarB],
    maxJobCostUsd: 2,
    dailyBudgetUsd: 20
  }).getConfiguration();
  assert.equal(config.voicePreviewEnabled, true);
  assert.equal(config.speakerGenerationEnabled, true);
  assert.equal(config.moderatorGenerationEnabled, true);
  assert.equal(config.voiceCatalogCount, 2);
  assert.equal(config.teamVoiceProfileCount, 2);
  assert.equal(config.moderatorVoiceProfileCount, 1);
  assert.equal(config.avatarCatalogCount, 2);
});

test('public media catalog omits provider-side identifiers and credentials', () => {
  const library = service({
    tts: ttsConfig,
    avatar: avatarConfig,
    voices: [approvedVoice],
    avatars: [approvedAvatar],
    maxJobCostUsd: 2,
    dailyBudgetUsd: 20
  }).getLibrary();
  const serialized = JSON.stringify(library);
  assert.match(serialized, /Indonesian Clear/);
  assert.match(serialized, /Studio Presenter/);
  assert.doesNotMatch(serialized, /provider-voice-01/);
  assert.doesNotMatch(serialized, /provider-avatar-01/);
  assert.doesNotMatch(serialized, /server-side-secret/);
});


test('avatar cost estimate follows speech duration with a bounded safety margin, not the provider maximum clip length', () => {
  const cost = estimateAvatarCostUsd({
    estimatedDurationSeconds: 20,
    maxClipDurationSeconds: 600,
    costPerMinuteUsd: 3.75
  });
  assert.equal(cost, 1.5);
});

test('avatar cost estimate uses cached speech duration and never exceeds the approved clip maximum', () => {
  const cachedCost = estimateAvatarCostUsd({
    estimatedDurationSeconds: 20,
    cachedAudioDurationMs: 30000,
    maxClipDurationSeconds: 600,
    costPerMinuteUsd: 3.75
  });
  assert.equal(cachedCost, 2.25);

  const cappedCost = estimateAvatarCostUsd({
    estimatedDurationSeconds: 20,
    maxClipDurationSeconds: 20,
    costPerMinuteUsd: 3.75
  });
  assert.equal(cappedCost, 1.25);
});

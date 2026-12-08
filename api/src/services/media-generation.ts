import { createHash, randomUUID } from 'node:crypto';
import type { Pool, PoolClient } from 'pg';
import type { Queue } from 'bullmq';
import { AppError } from '../errors.js';
import type { MediaGenerationInput } from '../schemas.js';
import { matchSnapshotSchema, type MatchSnapshotInput } from '../schemas.js';
import type { PrivateObjectStorage } from '../storage.js';
import type { VideoQueueJobPayload } from '../queue.js';
import type {
  AvatarProvider,
  AvatarProviderConfig,
  MediaAvatarProfile,
  MediaGenerationJobPayload,
  MediaVoiceProfile,
  TTSProvider,
  TTSProviderConfig,
  TTSResult
} from '../providers/media/types.js';

type MediaLimits = { maxJobCostUsd: number; dailyBudgetUsd: number; maxTextChars: number };
type ProjectMediaRow = { config: Record<string, unknown>; status: string; snapshot: unknown };
type CachedAsset = { assetId: string; objectKey: string; contentType: string; metadata: Record<string, unknown> };
type PreparedGeneration = {
  projectId: string;
  role: 'A' | 'B' | 'moderator';
  turnId: string | null;
  moderatorScript: 'opening' | 'transition' | 'closing' | null;
  voice: MediaVoiceProfile;
  avatar: MediaAvatarProfile | null;
  text: string;
  speakingRate: number;
  durationEstimateSeconds: number;
  sourceTextHash: string;
  audioCacheKey: string;
  avatarCacheKey: string | null;
  estimatedTtsCostUsd: number;
  estimatedAvatarCostUsd: number;
  estimatedCostUsd: number;
  cachedAudio: CachedAsset | null;
  cachedAvatar: CachedAsset | null;
};

function hash(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

function localeMatches(languages: string[], locale: string): boolean {
  const normalized = locale.toLowerCase();
  const language = normalized.split('-')[0];
  return languages.some((item) => {
    const candidate = item.toLowerCase();
    return candidate === normalized || candidate === language || normalized.startsWith(candidate + '-');
  });
}

export function estimateAvatarCostUsd(input: {
  estimatedDurationSeconds: number;
  maxClipDurationSeconds: number;
  costPerMinuteUsd: number;
  cachedAudioDurationMs?: number | null;
}): number {
  const sourceDurationSeconds = input.cachedAudioDurationMs && input.cachedAudioDurationMs > 0
    ? Math.ceil(input.cachedAudioDurationMs / 1000)
    : input.estimatedDurationSeconds;
  const bufferedDurationSeconds = Math.min(
    input.maxClipDurationSeconds,
    Math.max(1, Math.ceil(sourceDurationSeconds * 1.2))
  );
  return bufferedDurationSeconds / 60 * input.costPerMinuteUsd;
}

function moderatorText(snapshot: MatchSnapshotInput, script: 'opening' | 'transition' | 'closing'): string {
  const teamA = snapshot.teamA as Record<string, unknown>;
  const teamB = snapshot.teamB as Record<string, unknown>;
  const nameA = String(teamA.name || 'Team A');
  const nameB = String(teamB.name || 'Team B');
  const sideA = String(teamA.side || 'assigned');
  const sideB = String(teamB.side || 'assigned');
  if (script === 'opening') {
    return 'Welcome to AI Debate Arena. Today’s motion is: ' + snapshot.topic +
      '. Team A, ' + nameA + ', represents the ' + sideA + ' position. Team B, ' + nameB +
      ', represents the ' + sideB + ' position. Let the debate begin.';
  }
  if (script === 'transition') {
    return 'We now move to the next exchange. Each team should address the arguments already presented and explain the reasoning behind its position.';
  }
  return 'That concludes the debate on: ' + snapshot.topic +
    '. Thank you to ' + nameA + ', ' + nameB + ', and the independent judges. This is AI Debate Arena.';
}

export class MediaGenerationService {
  constructor(
    private readonly pool: Pool,
    private readonly queue: Queue<VideoQueueJobPayload> | null,
    private readonly storage: PrivateObjectStorage,
    private readonly ttsConfig: TTSProviderConfig | null,
    private readonly avatarConfig: AvatarProviderConfig | null,
    private readonly voices: MediaVoiceProfile[],
    private readonly avatars: MediaAvatarProfile[],
    private readonly limits: MediaLimits,
    private readonly ttsProvider: TTSProvider | null,
    private readonly avatarProvider: AvatarProvider | null
  ) {}

  getConfiguration() {
    const approvedVoices = this.voices.filter((voice) => voice.status === 'available' && voice.commercialUseApproved);
    const approvedAvatars = this.avatars.filter((avatar) => avatar.status === 'available' && avatar.commercialUseApproved);
    const spendEnabled = this.limits.maxJobCostUsd > 0 && this.limits.dailyBudgetUsd > 0;
    const teamVoiceProfiles = approvedVoices.filter((voice) => voice.roles.includes('team'));
    const moderatorVoiceProfiles = approvedVoices.filter((voice) => voice.roles.includes('moderator'));
    const distinctTeamAvatarProfiles = approvedAvatars.length;
    const speakerProfilesReady = teamVoiceProfiles.length >= 2 && distinctTeamAvatarProfiles >= 2;
    return {
      ttsConfigured: Boolean(this.ttsConfig && this.ttsProvider),
      avatarConfigured: Boolean(this.avatarConfig && this.avatarProvider),
      voiceCatalogCount: approvedVoices.length,
      teamVoiceProfileCount: teamVoiceProfiles.length,
      moderatorVoiceProfileCount: moderatorVoiceProfiles.length,
      avatarCatalogCount: approvedAvatars.length,
      voicePreviewEnabled: Boolean(this.ttsConfig && this.ttsProvider && approvedVoices.length && spendEnabled),
      speakerGenerationEnabled: Boolean(this.ttsConfig && this.ttsProvider && this.avatarConfig && this.avatarProvider &&
        speakerProfilesReady && spendEnabled),
      moderatorGenerationEnabled: Boolean(this.ttsConfig && this.ttsProvider && moderatorVoiceProfiles.length && spendEnabled),
      maxJobCostUsd: this.limits.maxJobCostUsd,
      dailyBudgetUsd: this.limits.dailyBudgetUsd,
      maxTextChars: this.limits.maxTextChars
    };
  }

  getLibrary() {
    return {
      voices: this.voices.map((voice) => ({
        id: voice.id, name: voice.name, locale: voice.locale, language: voice.language,
        style: voice.style, roles: voice.roles, status: voice.status,
        commercialUseApproved: voice.commercialUseApproved,
        defaultSpeakingRate: voice.defaultSpeakingRate
      })),
      avatars: this.avatars.map((avatar) => ({
        id: avatar.id, name: avatar.name, style: avatar.style, languages: avatar.languages,
        previewImageUrl: avatar.previewImageUrl || null,
        supportedAspectRatios: avatar.supportedAspectRatios,
        maxClipDurationSeconds: avatar.maxClipDurationSeconds,
        status: avatar.status, commercialUseApproved: avatar.commercialUseApproved
      }))
    };
  }

  private requireSpendConfiguration(estimatedCostUsd: number): void {
    if (estimatedCostUsd <= 0) return;
    if (this.limits.maxJobCostUsd <= 0 || this.limits.dailyBudgetUsd <= 0) {
      throw new AppError(409, 'MEDIA_SPENDING_DISABLED', 'Media generation is disabled until positive per-job and daily spending limits are configured.');
    }
    if (estimatedCostUsd > this.limits.maxJobCostUsd) {
      throw new AppError(409, 'MEDIA_JOB_COST_LIMIT', 'The estimated media generation cost exceeds the configured per-job limit.', {
        estimatedCostUsd, maxJobCostUsd: this.limits.maxJobCostUsd
      });
    }
  }

  private async dailySpend(ownerId: string, client: Pool | PoolClient = this.pool): Promise<number> {
    const result = await client.query<{ spent: string }>(
      "SELECT COALESCE(SUM(COALESCE(actual_cost, estimated_cost, 0)), 0)::text AS spent FROM provider_usage WHERE owner_id = $1 AND created_at > NOW() - INTERVAL '24 hours' AND status IN ('estimated', 'recorded', 'failed') AND operation IN ('tts_preview', 'tts_synthesis', 'avatar_speech_clip')",
      [ownerId]
    );
    return Number(result.rows[0]?.spent || 0);
  }

  private async loadProject(ownerId: string, projectId: string): Promise<{ row: ProjectMediaRow; snapshot: MatchSnapshotInput }> {
    const result = await this.pool.query<ProjectMediaRow>(
      'SELECT p.config, p.status, s.snapshot FROM video_projects p INNER JOIN match_snapshots s ON s.project_id = p.project_id WHERE p.project_id = $1 AND p.owner_id = $2',
      [projectId, ownerId]
    );
    const row = result.rows[0];
    if (!row) throw new AppError(404, 'PROJECT_NOT_FOUND', 'Video project not found.');
    if (row.status !== 'draft') throw new AppError(409, 'PROJECT_NOT_EDITABLE', 'Media assets can only be generated for a draft project.');
    const parsed = matchSnapshotSchema.safeParse(row.snapshot);
    if (!parsed.success) throw new AppError(409, 'MATCH_SNAPSHOT_INVALID', 'The stored match snapshot is invalid.');
    return { row, snapshot: parsed.data };
  }

  private async findCached(ownerId: string, projectId: string, audioCacheKey: string, avatarCacheKey: string | null) {
    const audio = await this.pool.query<{ asset_id: string; object_key: string; content_type: string; metadata: Record<string, unknown> }>(
      "SELECT asset_id, object_key, content_type, metadata FROM media_assets WHERE owner_id = $1 AND project_id = $2 AND kind = 'voice_audio' AND status = 'uploaded' AND metadata->>'audioCacheKey' = $3 ORDER BY created_at DESC LIMIT 1",
      [ownerId, projectId, audioCacheKey]
    );
    let avatar: { asset_id: string; object_key: string; content_type: string; metadata: Record<string, unknown> } | undefined;
    if (avatarCacheKey) {
      const result = await this.pool.query<{ asset_id: string; object_key: string; content_type: string; metadata: Record<string, unknown> }>(
        "SELECT asset_id, object_key, content_type, metadata FROM media_assets WHERE owner_id = $1 AND project_id = $2 AND kind = 'avatar_video' AND status = 'uploaded' AND metadata->>'avatarCacheKey' = $3 ORDER BY created_at DESC LIMIT 1",
        [ownerId, projectId, avatarCacheKey]
      );
      avatar = result.rows[0];
    }
    const toCached = (item: { asset_id: string; object_key: string; content_type: string; metadata: Record<string, unknown> } | undefined): CachedAsset | null =>
      item ? { assetId: item.asset_id, objectKey: item.object_key, contentType: item.content_type, metadata: item.metadata || {} } : null;
    return { audio: toCached(audio.rows[0]), avatar: toCached(avatar) };
  }

  private async prepare(ownerId: string, projectId: string, input: MediaGenerationInput): Promise<PreparedGeneration> {
    const { row, snapshot } = await this.loadProject(ownerId, projectId);
    if (!this.ttsConfig || !this.ttsProvider) throw new AppError(503, 'TTS_PROVIDER_NOT_CONFIGURED', 'No text-to-speech provider is configured.');
    const assignments = asRecord(row.config.voiceAssignments);
    if (input.role !== 'moderator' && assignments.A && assignments.A === assignments.B) {
      throw new AppError(409, 'VOICE_ASSIGNMENT_COLLISION', 'Team A and Team B must use distinct voice profiles.');
    }
    const voiceId = String(assignments[input.role] || '');
    const voice = this.voices.find((item) => item.id === voiceId);
    if (!voice || voice.status !== 'available' || !voice.commercialUseApproved) {
      throw new AppError(409, 'VOICE_PROFILE_UNAVAILABLE', 'Choose a configured voice profile with approved commercial-use rights.');
    }
    const requiredRole = input.role === 'moderator' ? 'moderator' : 'team';
    if (!voice.roles.includes(requiredRole)) throw new AppError(422, 'VOICE_ROLE_UNSUPPORTED', 'The selected voice profile does not support this role.');

    let text: string;
    let avatar: MediaAvatarProfile | null = null;
    let turnId: string | null = null;
    let moderatorScript: 'opening' | 'transition' | 'closing' | null = null;
    if (input.role === 'moderator') {
      moderatorScript = input.moderatorScript || null;
      if (!moderatorScript) throw new AppError(400, 'MODERATOR_SCRIPT_REQUIRED', 'Choose a moderator script.');
      text = moderatorText(snapshot, moderatorScript);
    } else {
      turnId = input.turnId || null;
      const turn = snapshot.turns.find((item) => item.id === turnId);
      if (!turn || turn.team !== input.role || !String(turn.response || '').trim()) {
        throw new AppError(422, 'TURN_ROLE_MISMATCH', 'The selected completed response does not belong to the requested team.');
      }
      text = String(turn.response).trim();
      if (!this.avatarConfig || !this.avatarProvider) throw new AppError(503, 'AVATAR_PROVIDER_NOT_CONFIGURED', 'No avatar generation provider is configured.');
      const avatarAssignments = asRecord(row.config.avatarAssignments);
      if (avatarAssignments.A && avatarAssignments.A === avatarAssignments.B) {
        throw new AppError(409, 'AVATAR_ASSIGNMENT_COLLISION', 'Team A and Team B must use distinct avatar profiles.');
      }
      const avatarId = String(avatarAssignments[input.role] || '');
      avatar = this.avatars.find((item) => item.id === avatarId) || null;
      if (!avatar || avatar.status !== 'available' || !avatar.commercialUseApproved) {
        throw new AppError(409, 'AVATAR_PROFILE_UNAVAILABLE', 'Choose a configured avatar with approved commercial-use rights.');
      }
      if (!localeMatches(avatar.languages, voice.locale)) {
        throw new AppError(422, 'AVATAR_LANGUAGE_UNSUPPORTED', 'The selected avatar does not support the selected voice locale.');
      }
      if (!avatar.supportedAspectRatios.includes('16:9')) {
        throw new AppError(422, 'AVATAR_ASPECT_RATIO_UNSUPPORTED', 'The selected avatar does not support the current 16:9 production profile.');
      }
    }

    if (text.length > this.limits.maxTextChars) throw new AppError(413, 'MEDIA_TEXT_TOO_LONG', 'The selected text exceeds the configured media-generation character limit.');
    const speakingRate = input.speakingRate ?? voice.defaultSpeakingRate;
    const durationEstimateSeconds = Math.max(1, Math.ceil(text.length / (15 * speakingRate)));
    if (avatar && durationEstimateSeconds > avatar.maxClipDurationSeconds) {
      throw new AppError(422, 'AVATAR_CLIP_TOO_LONG', 'The response is longer than the selected avatar profile supports.', {
        estimatedDurationSeconds: durationEstimateSeconds, maxClipDurationSeconds: avatar.maxClipDurationSeconds
      });
    }

    const sourceTextHash = hash(text);
    const audioCacheKey = hash(JSON.stringify({
      provider: this.ttsConfig.provider, model: this.ttsConfig.model, modelVersion: this.ttsConfig.modelVersion,
      voiceId: voice.id, providerVoiceId: voice.providerVoiceId, locale: voice.locale, sourceTextHash, speakingRate
    }));
    const avatarCacheKey = avatar && this.avatarConfig ? hash(JSON.stringify({
      provider: this.avatarConfig.provider, model: this.avatarConfig.model, modelVersion: this.avatarConfig.modelVersion,
      avatarId: avatar.id, providerAvatarId: avatar.providerAvatarId, audioCacheKey, locale: voice.locale
    })) : null;
    const cached = await this.findCached(ownerId, projectId, audioCacheKey, avatarCacheKey);
    if (!cached.audio) cached.avatar = null;
    if (avatar && cached.audio && Number(cached.audio.metadata.durationMs || 0) > avatar.maxClipDurationSeconds * 1000) {
      throw new AppError(422, 'AVATAR_CLIP_TOO_LONG', 'The cached speech duration exceeds the selected avatar profile limit.');
    }
    const estimatedTtsCostUsd = cached.audio ? 0 : text.length / 1000 * this.ttsConfig.costPer1000CharsUsd;
    const estimatedAvatarCostUsd = avatar && !cached.avatar && this.avatarConfig
      ? estimateAvatarCostUsd({
          estimatedDurationSeconds: durationEstimateSeconds,
          maxClipDurationSeconds: avatar.maxClipDurationSeconds,
          costPerMinuteUsd: this.avatarConfig.costPerMinuteUsd,
          cachedAudioDurationMs: cached.audio ? Number(cached.audio.metadata.durationMs || 0) : null
        })
      : 0;
    const estimatedCostUsd = estimatedTtsCostUsd + estimatedAvatarCostUsd;
    this.requireSpendConfiguration(estimatedCostUsd);
    return {
      projectId, role: input.role, turnId, moderatorScript, voice, avatar, text, speakingRate,
      durationEstimateSeconds, sourceTextHash, audioCacheKey, avatarCacheKey,
      estimatedTtsCostUsd, estimatedAvatarCostUsd, estimatedCostUsd,
      cachedAudio: cached.audio, cachedAvatar: cached.avatar
    };
  }

  async estimateGeneration(ownerId: string, projectId: string, input: MediaGenerationInput) {
    const prepared = await this.prepare(ownerId, projectId, input);
    if (prepared.estimatedCostUsd > 0) {
      const spent = await this.dailySpend(ownerId);
      if (spent + prepared.estimatedCostUsd > this.limits.dailyBudgetUsd) {
        throw new AppError(429, 'MEDIA_DAILY_BUDGET_EXCEEDED', 'The media generation would exceed the configured rolling 24-hour budget.', {
          spentUsd: spent, estimatedCostUsd: prepared.estimatedCostUsd, dailyBudgetUsd: this.limits.dailyBudgetUsd
        });
      }
    }
    return {
      role: prepared.role, voiceId: prepared.voice.id, avatarId: prepared.avatar?.id || null,
      estimatedDurationSeconds: prepared.durationEstimateSeconds,
      estimatedTtsCostUsd: prepared.estimatedTtsCostUsd,
      estimatedAvatarCostUsd: prepared.estimatedAvatarCostUsd,
      estimatedCostUsd: prepared.estimatedCostUsd,
      cache: { voiceAudio: Boolean(prepared.cachedAudio), avatarVideo: Boolean(prepared.cachedAvatar) },
      currency: 'USD'
    };
  }

  async previewVoice(ownerId: string, voiceId: string) {
    if (!this.ttsConfig || !this.ttsProvider) throw new AppError(503, 'TTS_PROVIDER_NOT_CONFIGURED', 'No text-to-speech provider is configured.');
    const voice = this.voices.find((item) => item.id === voiceId);
    if (!voice || voice.status !== 'available' || !voice.commercialUseApproved) {
      throw new AppError(409, 'VOICE_PROFILE_UNAVAILABLE', 'This voice is not configured for generation.');
    }
    const estimatedCostUsd = voice.previewText.length / 1000 * this.ttsConfig.costPer1000CharsUsd;
    this.requireSpendConfiguration(estimatedCostUsd);
    const client = await this.pool.connect();
    let usageId: string | null = null;
    try {
      await client.query('BEGIN');
      await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [ownerId]);
      await client.query('INSERT INTO app_users (user_id) VALUES ($1) ON CONFLICT (user_id) DO NOTHING', [ownerId]);
      const spent = await this.dailySpend(ownerId, client);
      if (spent + estimatedCostUsd > this.limits.dailyBudgetUsd) throw new AppError(429, 'MEDIA_DAILY_BUDGET_EXCEEDED', 'The voice preview would exceed the configured rolling 24-hour budget.');
      const usage = await client.query<{ usage_id: string }>(
        "INSERT INTO provider_usage (owner_id, provider, model, operation, asset_hash, estimated_cost, currency, status, metadata) VALUES ($1, $2, $3, 'tts_preview', $4, $5, 'USD', 'estimated', $6::jsonb) RETURNING usage_id",
        [ownerId, this.ttsConfig.provider, this.ttsConfig.model, hash(voice.previewText), estimatedCostUsd,
          JSON.stringify({ voiceId: voice.id, modelVersion: this.ttsConfig.modelVersion, locale: voice.locale })]
      );
      usageId = usage.rows[0]?.usage_id || null;
      await client.query('COMMIT');
    } catch (error) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw error;
    } finally {
      client.release();
    }

    try {
      const result = await this.ttsProvider.synthesize({
        model: this.ttsConfig.model, voiceId: voice.providerVoiceId, locale: voice.locale,
        text: voice.previewText, speakingRate: voice.defaultSpeakingRate
      });
      if (usageId) await this.pool.query("UPDATE provider_usage SET actual_cost = $2, request_id = $3, status = 'recorded' WHERE usage_id = $1", [usageId, result.actualCostUsd, result.requestId]);
      return {
        voiceId: voice.id, audioBase64: result.audio.toString('base64'),
        contentType: result.contentType, durationMs: result.durationMs, alignment: result.alignment
      };
    } catch (error) {
      if (usageId) await this.pool.query("UPDATE provider_usage SET status = 'failed', error_message = $2 WHERE usage_id = $1", [usageId, error instanceof Error ? error.message.slice(0, 500) : 'TTS preview failed']);
      throw error;
    }
  }

  async requestGeneration(ownerId: string, projectId: string, input: MediaGenerationInput, idempotencyKey: string, confirmedEstimatedCostUsd: number) {
    if (!this.queue) throw new AppError(503, 'MEDIA_QUEUE_UNAVAILABLE', 'Media generation queue is not configured.');
    const prepared = await this.prepare(ownerId, projectId, input);
    if (Math.abs(prepared.estimatedCostUsd - confirmedEstimatedCostUsd) > 0.000001) {
      throw new AppError(409, 'MEDIA_COST_CONFIRMATION_MISMATCH', 'The estimate changed. Request a new estimate and confirm the updated cost.', {
        currentEstimatedCostUsd: prepared.estimatedCostUsd
      });
    }
    const client = await this.pool.connect();
    let jobId: string | null = null;
    let isNew = false;
    try {
      await client.query('BEGIN');
      await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [ownerId]);
      const existing = await client.query<{
        job_id: string; project_id: string | null; job_type: string; role: string | null;
        turn_id: string | null; moderator_script: string | null; voice_id: string | null;
        avatar_id: string | null; source_text_hash: string | null;
      }>(
        'SELECT r.job_id, r.project_id, r.job_type, g.role, g.turn_id, g.moderator_script, g.voice_id, g.avatar_id, g.source_text_hash FROM render_jobs r LEFT JOIN media_generation_requests g ON g.job_id = r.job_id WHERE r.owner_id = $1 AND r.idempotency_key = $2',
        [ownerId, idempotencyKey]
      );
      if (existing.rows[0]) {
        const prior = existing.rows[0];
        if (prior.job_type !== 'media_generation' || prior.project_id !== projectId ||
            prior.role !== prepared.role || prior.turn_id !== prepared.turnId ||
            prior.moderator_script !== prepared.moderatorScript || prior.voice_id !== prepared.voice.id ||
            prior.avatar_id !== (prepared.avatar?.id || null) || prior.source_text_hash?.trim() !== prepared.sourceTextHash) {
          throw new AppError(409, 'IDEMPOTENCY_KEY_REUSED', 'This idempotency key was already used for a different media generation request.');
        }
        jobId = prior.job_id;
      } else {
        await client.query('INSERT INTO app_users (user_id) VALUES ($1) ON CONFLICT (user_id) DO NOTHING', [ownerId]);
        const spent = await this.dailySpend(ownerId, client);
        if (prepared.estimatedCostUsd > 0 && spent + prepared.estimatedCostUsd > this.limits.dailyBudgetUsd) {
          throw new AppError(429, 'MEDIA_DAILY_BUDGET_EXCEEDED', 'The media generation would exceed the configured rolling 24-hour budget.', {
            spentUsd: spent, estimatedCostUsd: prepared.estimatedCostUsd, dailyBudgetUsd: this.limits.dailyBudgetUsd
          });
        }
        const job = await client.query<{ job_id: string }>(
          "INSERT INTO render_jobs (project_id, owner_id, job_type, status, stage, progress, idempotency_key) VALUES ($1, $2, 'media_generation', 'queued', 'queued', 0, $3) RETURNING job_id",
          [projectId, ownerId, idempotencyKey]
        );
        jobId = job.rows[0]?.job_id || null;
        if (!jobId) throw new Error('Unable to create media generation job.');
        await client.query(
          'INSERT INTO media_generation_requests (job_id, owner_id, role, turn_id, moderator_script, voice_id, avatar_id, speaking_rate, source_text_hash, audio_cache_key, avatar_cache_key, estimated_tts_cost_usd, estimated_avatar_cost_usd) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)',
          [jobId, ownerId, prepared.role, prepared.turnId, prepared.moderatorScript, prepared.voice.id,
            prepared.avatar?.id || null, prepared.speakingRate, prepared.sourceTextHash, prepared.audioCacheKey,
            prepared.avatarCacheKey, prepared.estimatedTtsCostUsd, prepared.estimatedAvatarCostUsd]
        );
        if (prepared.estimatedTtsCostUsd > 0 && this.ttsConfig) {
          await client.query(
            "INSERT INTO provider_usage (owner_id, project_id, job_id, provider, model, operation, asset_hash, estimated_cost, currency, status, metadata) VALUES ($1, $2, $3, $4, $5, 'tts_synthesis', $6, $7, 'USD', 'estimated', $8::jsonb)",
            [ownerId, projectId, jobId, this.ttsConfig.provider, this.ttsConfig.model, prepared.sourceTextHash,
              prepared.estimatedTtsCostUsd, JSON.stringify({ voiceId: prepared.voice.id, modelVersion: this.ttsConfig.modelVersion })]
          );
        }
        if (prepared.estimatedAvatarCostUsd > 0 && this.avatarConfig && prepared.avatar) {
          await client.query(
            "INSERT INTO provider_usage (owner_id, project_id, job_id, provider, model, operation, asset_hash, estimated_cost, currency, status, metadata) VALUES ($1, $2, $3, $4, $5, 'avatar_speech_clip', $6, $7, 'USD', 'estimated', $8::jsonb)",
            [ownerId, projectId, jobId, this.avatarConfig.provider, this.avatarConfig.model, prepared.sourceTextHash,
              prepared.estimatedAvatarCostUsd, JSON.stringify({ avatarId: prepared.avatar.id, modelVersion: this.avatarConfig.modelVersion })]
          );
        }
        isNew = true;
      }
      await client.query('COMMIT');
    } catch (error) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw error;
    } finally {
      client.release();
    }

    if (isNew && jobId) {
      try {
        await this.queue.add('generate-media-assets', { jobId, ownerId } satisfies MediaGenerationJobPayload, { jobId });
      } catch {
        await this.markJobFailure(jobId, new Error('The media generation job could not be added to the queue.'));
        throw new AppError(503, 'MEDIA_QUEUE_UNAVAILABLE', 'The media generation job could not be queued.');
      }
    }
    const status = await this.pool.query<{ status: string }>('SELECT status FROM render_jobs WHERE job_id = $1 AND owner_id = $2', [jobId, ownerId]);
    return {
      jobId, status: status.rows[0]?.status || 'queued',
      estimatedCostUsd: prepared.estimatedCostUsd, currency: 'USD',
      cache: { voiceAudio: Boolean(prepared.cachedAudio), avatarVideo: Boolean(prepared.cachedAvatar) }
    };
  }

  private async insertAsset(ownerId: string, projectId: string, kind: 'voice_audio' | 'avatar_video', filename: string, contentType: string, body: Buffer, metadata: Record<string, unknown>): Promise<string> {
    const assetId = randomUUID();
    const ownerPrefix = hash(ownerId).slice(0, 24);
    const objectKey = ownerPrefix + '/' + projectId + '/' + assetId + '/' + filename;
    const checksum = createHash('sha256').update(body).digest('hex');
    await this.storage.putObject(objectKey, body, contentType, { assetid: assetId, sha256: checksum, kind });
    await this.pool.query(
      "INSERT INTO media_assets (asset_id, project_id, owner_id, kind, status, object_key, original_filename, content_type, size_bytes, sha256, metadata) VALUES ($1, $2, $3, $4, 'uploaded', $5, $6, $7, $8, $9, $10::jsonb)",
      [assetId, projectId, ownerId, kind, objectKey, filename, contentType, body.length, checksum, JSON.stringify(metadata)]
    );
    return assetId;
  }

  private async updateUsage(jobId: string, operation: string, actualCostUsd: number | null, requestId: string | null) {
    await this.pool.query(
      "UPDATE provider_usage SET actual_cost = $3, request_id = $4, status = 'recorded' WHERE job_id = $1 AND operation = $2",
      [jobId, operation, actualCostUsd, requestId]
    );
  }

  async processGeneration(jobId: string, ownerId: string) {
    const result = await this.pool.query<{
      project_id: string; role: 'A' | 'B' | 'moderator'; turn_id: string | null;
      moderator_script: 'opening' | 'transition' | 'closing' | null; voice_id: string; avatar_id: string | null;
      speaking_rate: string; source_text_hash: string; audio_cache_key: string; avatar_cache_key: string | null; snapshot: unknown;
    }>(
      "SELECT r.project_id, g.role, g.turn_id, g.moderator_script, g.voice_id, g.avatar_id, g.speaking_rate::text, g.source_text_hash, g.audio_cache_key, g.avatar_cache_key, s.snapshot FROM render_jobs r INNER JOIN media_generation_requests g ON g.job_id = r.job_id INNER JOIN match_snapshots s ON s.project_id = r.project_id WHERE r.job_id = $1 AND r.owner_id = $2 AND r.job_type = 'media_generation'",
      [jobId, ownerId]
    );
    const request = result.rows[0];
    if (!request || !request.project_id) throw new AppError(404, 'MEDIA_JOB_NOT_FOUND', 'Media generation job not found.');
    const parsedSnapshot = matchSnapshotSchema.safeParse(request.snapshot);
    if (!parsedSnapshot.success) throw new AppError(409, 'MATCH_SNAPSHOT_INVALID', 'The stored match snapshot is invalid.');
    const snapshot = parsedSnapshot.data;
    const voice = this.voices.find((item) => item.id === request.voice_id);
    const avatar = request.avatar_id ? this.avatars.find((item) => item.id === request.avatar_id) || null : null;
    if (!voice || voice.status !== 'available' || !voice.commercialUseApproved) throw new AppError(409, 'VOICE_PROFILE_UNAVAILABLE', 'The configured voice profile is no longer available.');
    if (request.role !== 'moderator' && (!avatar || avatar.status !== 'available' || !avatar.commercialUseApproved)) throw new AppError(409, 'AVATAR_PROFILE_UNAVAILABLE', 'The configured avatar profile is no longer available.');
    if (!this.ttsConfig || !this.ttsProvider || (request.role !== 'moderator' && (!this.avatarConfig || !this.avatarProvider))) {
      throw new AppError(503, 'MEDIA_PROVIDER_UNAVAILABLE', 'Required media provider configuration is unavailable.');
    }

    let text: string;
    if (request.role === 'moderator') {
      if (!request.moderator_script) throw new AppError(409, 'MODERATOR_SCRIPT_REQUIRED', 'The moderator script is missing.');
      text = moderatorText(snapshot, request.moderator_script);
    } else {
      const turn = snapshot.turns.find((item) => item.id === request.turn_id);
      if (!turn || turn.team !== request.role || !String(turn.response || '').trim()) throw new AppError(409, 'TURN_SNAPSHOT_CHANGED', 'The source response no longer matches this media request.');
      text = String(turn.response).trim();
    }
    if (hash(text) !== request.source_text_hash.trim()) throw new AppError(409, 'MEDIA_SOURCE_HASH_MISMATCH', 'The source text changed after this generation was requested.');

    await this.pool.query(
      "UPDATE render_jobs SET status = 'running', stage = 'generating_voice', progress = 10, started_at = COALESCE(started_at, NOW()), attempt_count = attempt_count + 1, updated_at = NOW() WHERE job_id = $1 AND owner_id = $2",
      [jobId, ownerId]
    );
    const cached = await this.findCached(ownerId, request.project_id, request.audio_cache_key.trim(), request.avatar_cache_key?.trim() || null);
    let audioAssetId: string;
    let audio: Buffer;
    let audioContentType: string;
    let durationMs: number;
    let alignment: unknown[];
    let ttsRequestId: string | null = null;
    let ttsActualCost: number | null = null;

    if (cached.audio) {
      audioAssetId = cached.audio.assetId;
      audio = await this.storage.getObject(cached.audio.objectKey);
      audioContentType = cached.audio.contentType;
      durationMs = Number(cached.audio.metadata.durationMs || 0);
      alignment = Array.isArray(cached.audio.metadata.alignment) ? cached.audio.metadata.alignment : [];
    } else {
      const ttsResult: TTSResult = await this.ttsProvider.synthesize({
        model: this.ttsConfig.model, voiceId: voice.providerVoiceId, locale: voice.locale,
        text, speakingRate: Number(request.speaking_rate)
      });
      audio = ttsResult.audio;
      audioContentType = ttsResult.contentType;
      durationMs = ttsResult.durationMs;
      alignment = ttsResult.alignment;
      ttsRequestId = ttsResult.requestId;
      ttsActualCost = ttsResult.actualCostUsd;
      const audioExtension = audioContentType === 'audio/wav' ? 'wav' : 'mp3';
      audioAssetId = await this.insertAsset(ownerId, request.project_id, 'voice_audio', 'voice-' + request.voice_id + '.' + audioExtension, audioContentType, audio, {
        audioCacheKey: request.audio_cache_key.trim(), sourceTextHash: request.source_text_hash.trim(),
        provider: this.ttsConfig.provider, model: this.ttsConfig.model, modelVersion: this.ttsConfig.modelVersion,
        voiceId: voice.id, locale: voice.locale, durationMs, alignment,
        role: request.role, turnId: request.turn_id, moderatorScript: request.moderator_script
      });
      await this.updateUsage(jobId, 'tts_synthesis', ttsActualCost, ttsRequestId);
    }

    if (avatar && durationMs > avatar.maxClipDurationSeconds * 1000) {
      throw new AppError(422, 'AVATAR_CLIP_TOO_LONG', 'The generated speech duration exceeds the selected avatar profile limit.');
    }

    let avatarAssetId: string | null = null;
    let lipSyncStatus: 'verified' | 'unverified' | null = null;
    if (request.role !== 'moderator' && avatar && this.avatarConfig && this.avatarProvider) {
      await this.pool.query("UPDATE render_jobs SET stage = 'generating_avatar', progress = 65, updated_at = NOW() WHERE job_id = $1 AND owner_id = $2", [jobId, ownerId]);
      if (cached.avatar) {
        avatarAssetId = cached.avatar.assetId;
        lipSyncStatus = cached.avatar.metadata.lipSyncStatus === 'verified' ? 'verified' : 'unverified';
      } else {
        const avatarResult = await this.avatarProvider.renderSpeechClip({
          model: this.avatarConfig.model, avatarId: avatar.providerAvatarId, locale: voice.locale,
          audio, audioContentType, durationMs, aspectRatio: '16:9'
        });
        avatarAssetId = await this.insertAsset(ownerId, request.project_id, 'avatar_video', 'avatar-' + avatar.id + '.mp4', avatarResult.contentType, avatarResult.video, {
          avatarCacheKey: request.avatar_cache_key?.trim(), audioCacheKey: request.audio_cache_key.trim(),
          sourceTextHash: request.source_text_hash.trim(), provider: this.avatarConfig.provider,
          model: this.avatarConfig.model, modelVersion: this.avatarConfig.modelVersion,
          avatarId: avatar.id, voiceId: voice.id, locale: voice.locale,
          durationMs: avatarResult.durationMs, lipSyncStatus: avatarResult.lipSyncStatus,
          role: request.role, turnId: request.turn_id, moderatorScript: request.moderator_script
        });
        lipSyncStatus = avatarResult.lipSyncStatus;
        await this.updateUsage(jobId, 'avatar_speech_clip', avatarResult.actualCostUsd, avatarResult.requestId);
      }
    }

    const jobResult = {
      role: request.role, turnId: request.turn_id, voiceAssetId: audioAssetId, avatarAssetId,
      durationMs, alignment, lipSyncStatus,
      cache: { voiceAudio: Boolean(cached.audio), avatarVideo: Boolean(cached.avatar) }
    };
    await this.pool.query(
      "UPDATE render_jobs SET status = 'completed', stage = 'completed', progress = 100, result = $3::jsonb, completed_at = NOW(), updated_at = NOW() WHERE job_id = $1 AND owner_id = $2",
      [jobId, ownerId, JSON.stringify(jobResult)]
    );
    return jobResult;
  }

  async markJobFailure(jobId: string, error: Error) {
    await this.pool.query(
      "UPDATE render_jobs SET status = 'failed', stage = 'failed', error_code = 'MEDIA_GENERATION_FAILED', error_message = $2, updated_at = NOW() WHERE job_id = $1 AND job_type = 'media_generation' AND status <> 'completed'",
      [jobId, error.message.slice(0, 500)]
    );
    await this.pool.query(
      "UPDATE provider_usage SET status = 'failed', error_message = $2 WHERE job_id = $1 AND status = 'estimated'",
      [jobId, error.message.slice(0, 500)]
    );
  }
}

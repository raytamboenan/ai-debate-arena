import 'dotenv/config';
import { z } from 'zod';
import type { JudgeProfile } from './providers/judge/types.js';
import type { AvatarProviderConfig, MediaAvatarProfile, MediaVoiceProfile, TTSProviderConfig } from './providers/media/types.js';


const mediaVoiceCatalogSchema = z.array(z.object({
  id: z.string().trim().min(1).max(100),
  providerVoiceId: z.string().trim().min(1).max(200),
  name: z.string().trim().min(1).max(120),
  locale: z.string().trim().min(2).max(24),
  language: z.string().trim().min(2).max(80),
  style: z.string().trim().min(2).max(160),
  roles: z.array(z.enum(['team', 'moderator'])).min(1),
  commercialUseApproved: z.boolean(),
  status: z.enum(['available', 'preview-only']),
  previewText: z.string().min(8).max(400),
  defaultSpeakingRate: z.number().min(0.7).max(1.3)
}).strict()).max(100);

const mediaAvatarCatalogSchema = z.array(z.object({
  id: z.string().trim().min(1).max(100),
  providerAvatarId: z.string().trim().min(1).max(200),
  name: z.string().trim().min(1).max(120),
  style: z.string().trim().min(2).max(160),
  languages: z.array(z.string().trim().min(2).max(24)).min(1),
  previewImageUrl: z.string().url().optional(),
  supportedAspectRatios: z.array(z.enum(['16:9', '9:16', '1:1'])).min(1),
  maxClipDurationSeconds: z.number().int().min(1).max(3600),
  commercialUseApproved: z.boolean(),
  status: z.enum(['available', 'preview-only'])
}).strict()).max(100);

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  HOST: z.string().default('0.0.0.0'),
  PORT: z.coerce.number().int().min(1).max(65535).default(8080),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
  TRUST_PROXY: z.enum(['true', 'false']).default('false').transform((value) => value === 'true'),
  DATABASE_URL: z.string().min(1),
  DATABASE_SSL: z.enum(['true', 'false']).default('false').transform((value) => value === 'true'),
  DATABASE_SSL_REJECT_UNAUTHORIZED: z.enum(['true', 'false']).default('true').transform((value) => value === 'true'),
  REDIS_URL: z.string().min(1),
  JWT_SECRET: z.string().min(32),
  JWT_ISSUER: z.string().min(1),
  JWT_AUDIENCE: z.string().min(1),
  AUTH_MODE: z.enum(['local-hs256', 'oidc']).default('local-hs256'),
  AUTH_JWKS_URL: z.string().url().optional(),
  AUTH_ISSUER: z.string().min(1).optional(),
  AUTH_AUDIENCE: z.string().min(1).optional(),
  AUTH_ALLOWED_ALGORITHMS: z.string().default('RS256,ES256').refine((value) => { const algorithms = value.split(',').map((item) => item.trim()).filter(Boolean); return algorithms.length > 0 && algorithms.every((algorithm) => ['RS256', 'ES256'].includes(algorithm)); }, 'Only asymmetric RS256 and ES256 OIDC algorithms are allowed.'),
  CORS_ORIGINS: z.string().min(1),
  OPS_METRICS_TOKEN: z.string().min(32).optional(),
  S3_ENDPOINT: z.string().url().optional(),
  S3_REGION: z.string().default('us-east-1'),
  S3_BUCKET: z.string().min(1),
  S3_ACCESS_KEY_ID: z.string().min(1).optional(),
  S3_SECRET_ACCESS_KEY: z.string().min(1).optional(),
  S3_FORCE_PATH_STYLE: z.enum(['true', 'false']).default('false').transform((value) => value === 'true'),
  S3_SIGNED_URL_TTL_SECONDS: z.coerce.number().int().min(60).max(900).default(300),
  MAX_UPLOAD_BYTES: z.coerce.number().int().min(1024).max(1073741824).default(262144000),
  VIDEO_WORKER_CONCURRENCY: z.coerce.number().int().min(1).max(16).default(2),
  VIDEO_RENDER_SEGMENT_FRAMES: z.coerce.number().int().min(30).max(1800).default(900),
  VIDEO_RENDER_CONCURRENCY: z.coerce.number().int().min(1).max(8).default(2),
  VIDEO_RENDER_OFFTHREAD_VIDEO_THREADS: z.coerce.number().int().min(1).max(8).default(2),
  VIDEO_RENDER_OFFTHREAD_VIDEO_CACHE_MB: z.coerce.number().int().min(64).max(2048).default(256),
  VIDEO_RENDER_TIMEOUT_MS: z.coerce.number().int().min(5000).max(180000).default(30000),
  VIDEO_RENDER_MAX_DURATION_SECONDS: z.coerce.number().int().min(60).max(7200).default(3600),
  VIDEO_RENDER_CACHE_DIR: z.string().trim().min(1).default('/tmp/ada-render-cache'),
  VIDEO_RENDER_CACHE_MAX_BYTES: z.coerce.number().int().min(67108864).max(21474836480).default(2147483648),
  JUDGE_1_PROVIDER: z.string().trim().min(1).optional(),
  JUDGE_1_MODEL: z.string().trim().min(1).optional(),
  JUDGE_1_MODEL_VERSION: z.string().trim().min(1).optional(),
  JUDGE_1_BASE_URL: z.string().url().optional(),
  JUDGE_1_API_KEY: z.string().min(1).optional(),
  JUDGE_1_ESTIMATED_COST_USD: z.coerce.number().positive().optional(),
  JUDGE_2_PROVIDER: z.string().trim().min(1).optional(),
  JUDGE_2_MODEL: z.string().trim().min(1).optional(),
  JUDGE_2_MODEL_VERSION: z.string().trim().min(1).optional(),
  JUDGE_2_BASE_URL: z.string().url().optional(),
  JUDGE_2_API_KEY: z.string().min(1).optional(),
  JUDGE_2_ESTIMATED_COST_USD: z.coerce.number().positive().optional(),
  JUDGE_3_PROVIDER: z.string().trim().min(1).optional(),
  JUDGE_3_MODEL: z.string().trim().min(1).optional(),
  JUDGE_3_MODEL_VERSION: z.string().trim().min(1).optional(),
  JUDGE_3_BASE_URL: z.string().url().optional(),
  JUDGE_3_API_KEY: z.string().min(1).optional(),
  JUDGE_3_ESTIMATED_COST_USD: z.coerce.number().positive().optional(),
  JUDGE_4_PROVIDER: z.string().trim().min(1).optional(),
  JUDGE_4_MODEL: z.string().trim().min(1).optional(),
  JUDGE_4_MODEL_VERSION: z.string().trim().min(1).optional(),
  JUDGE_4_BASE_URL: z.string().url().optional(),
  JUDGE_4_API_KEY: z.string().min(1).optional(),
  JUDGE_4_ESTIMATED_COST_USD: z.coerce.number().positive().optional(),
  JUDGE_5_PROVIDER: z.string().trim().min(1).optional(),
  JUDGE_5_MODEL: z.string().trim().min(1).optional(),
  JUDGE_5_MODEL_VERSION: z.string().trim().min(1).optional(),
  JUDGE_5_BASE_URL: z.string().url().optional(),
  JUDGE_5_API_KEY: z.string().min(1).optional(),
  JUDGE_5_ESTIMATED_COST_USD: z.coerce.number().positive().optional(),
  DEBATE_TEAM_A_PROVIDER: z.string().trim().min(1).optional(),
  DEBATE_TEAM_A_MODEL: z.string().trim().min(1).optional(),
  DEBATE_TEAM_A_MODEL_VERSION: z.string().trim().min(1).optional(),
  DEBATE_TEAM_A_BASE_URL: z.string().url().optional(),
  DEBATE_TEAM_A_API_KEY: z.string().min(1).optional(),
  DEBATE_TEAM_A_ESTIMATED_COST_USD: z.coerce.number().positive().optional(),
  DEBATE_TEAM_B_PROVIDER: z.string().trim().min(1).optional(),
  DEBATE_TEAM_B_MODEL: z.string().trim().min(1).optional(),
  DEBATE_TEAM_B_MODEL_VERSION: z.string().trim().min(1).optional(),
  DEBATE_TEAM_B_BASE_URL: z.string().url().optional(),
  DEBATE_TEAM_B_API_KEY: z.string().min(1).optional(),
  DEBATE_TEAM_B_ESTIMATED_COST_USD: z.coerce.number().positive().optional(),
  DEBATE_MODERATOR_PROVIDER: z.string().trim().min(1).optional(),
  DEBATE_MODERATOR_MODEL: z.string().trim().min(1).optional(),
  DEBATE_MODERATOR_MODEL_VERSION: z.string().trim().min(1).optional(),
  DEBATE_MODERATOR_BASE_URL: z.string().url().optional(),
  DEBATE_MODERATOR_API_KEY: z.string().min(1).optional(),
  DEBATE_MODERATOR_ESTIMATED_COST_USD: z.coerce.number().positive().optional(),
  DEBATE_MAX_MATCH_COST_USD: z.coerce.number().nonnegative().default(0),
  DEBATE_DAILY_BUDGET_USD: z.coerce.number().nonnegative().default(0),
  DEBATE_TIMEOUT_MS: z.coerce.number().int().min(1000).max(180000).default(60000),
  DEBATE_MAX_ROUNDS: z.coerce.number().int().min(5).max(10).default(10),
  DEBATE_WORKER_CONCURRENCY: z.coerce.number().int().min(1).max(10).default(1),
  JUDGE_MAX_BATCH_COST_USD: z.coerce.number().nonnegative().default(0),
  JUDGE_DAILY_BUDGET_USD: z.coerce.number().nonnegative().default(0),
  JUDGE_TIMEOUT_MS: z.coerce.number().int().min(1000).max(120000).default(45000),
  MEDIA_TTS_PROVIDER: z.string().trim().min(1).optional(),
  MEDIA_TTS_MODEL: z.string().trim().min(1).optional(),
  MEDIA_TTS_MODEL_VERSION: z.string().trim().min(1).optional(),
  MEDIA_TTS_BASE_URL: z.string().url().optional(),
  MEDIA_TTS_API_KEY: z.string().min(1).optional(),
  MEDIA_TTS_COST_PER_1000_CHARS_USD: z.coerce.number().positive().optional(),
  MEDIA_AVATAR_PROVIDER: z.string().trim().min(1).optional(),
  MEDIA_AVATAR_MODEL: z.string().trim().min(1).optional(),
  MEDIA_AVATAR_MODEL_VERSION: z.string().trim().min(1).optional(),
  MEDIA_AVATAR_BASE_URL: z.string().url().optional(),
  MEDIA_AVATAR_API_KEY: z.string().min(1).optional(),
  MEDIA_AVATAR_COST_PER_MINUTE_USD: z.coerce.number().positive().optional(),
  MEDIA_VOICE_CATALOG_JSON: z.string().default('[]'),
  MEDIA_AVATAR_CATALOG_JSON: z.string().default('[]'),
  MEDIA_MAX_JOB_COST_USD: z.coerce.number().nonnegative().default(0),
  MEDIA_DAILY_BUDGET_USD: z.coerce.number().nonnegative().default(0),
  MEDIA_TIMEOUT_MS: z.coerce.number().int().min(1000).max(180000).default(60000),
  MEDIA_MAX_TEXT_CHARS: z.coerce.number().int().min(100).max(30000).default(12000)
});

const parsed = envSchema.safeParse(process.env);
if (!parsed.success) {
  const details = parsed.error.issues.map((issue) => issue.path.join('.') + ': ' + issue.message).join('; ');
  throw new Error('Invalid API environment: ' + details);
}

const env = parsed.data;

function parseCatalog<T>(raw: string, schema: z.ZodType<T>, label: string): T {
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    throw new Error(label + ' must contain valid JSON.');
  }
  const result = schema.safeParse(value);
  if (!result.success) {
    throw new Error(label + ' does not match the required media catalog schema.');
  }
  return result.data;
}

const mediaVoiceProfiles = parseCatalog(env.MEDIA_VOICE_CATALOG_JSON, mediaVoiceCatalogSchema, 'MEDIA_VOICE_CATALOG_JSON') as MediaVoiceProfile[];
const mediaAvatarProfiles = parseCatalog(env.MEDIA_AVATAR_CATALOG_JSON, mediaAvatarCatalogSchema, 'MEDIA_AVATAR_CATALOG_JSON') as MediaAvatarProfile[];

function buildMediaConfig<T>(label: string, fields: Array<string | undefined>, config: T): T | null {
  const configured = fields.filter((value) => value !== undefined && value !== '').length;
  if (configured === 0) return null;
  if (configured !== fields.length) throw new Error(label + ' configuration is incomplete.');
  return config;
}

const mediaTts = buildMediaConfig<TTSProviderConfig>('MEDIA_TTS', [
  env.MEDIA_TTS_PROVIDER, env.MEDIA_TTS_MODEL, env.MEDIA_TTS_MODEL_VERSION,
  env.MEDIA_TTS_BASE_URL, env.MEDIA_TTS_API_KEY, env.MEDIA_TTS_COST_PER_1000_CHARS_USD?.toString()
], {
  provider: env.MEDIA_TTS_PROVIDER || '',
  model: env.MEDIA_TTS_MODEL || '',
  modelVersion: env.MEDIA_TTS_MODEL_VERSION || '',
  baseUrl: env.MEDIA_TTS_BASE_URL || '',
  apiKey: env.MEDIA_TTS_API_KEY || '',
  costPer1000CharsUsd: env.MEDIA_TTS_COST_PER_1000_CHARS_USD || 0
});

const mediaAvatar = buildMediaConfig<AvatarProviderConfig>('MEDIA_AVATAR', [
  env.MEDIA_AVATAR_PROVIDER, env.MEDIA_AVATAR_MODEL, env.MEDIA_AVATAR_MODEL_VERSION,
  env.MEDIA_AVATAR_BASE_URL, env.MEDIA_AVATAR_API_KEY, env.MEDIA_AVATAR_COST_PER_MINUTE_USD?.toString()
], {
  provider: env.MEDIA_AVATAR_PROVIDER || '',
  model: env.MEDIA_AVATAR_MODEL || '',
  modelVersion: env.MEDIA_AVATAR_MODEL_VERSION || '',
  baseUrl: env.MEDIA_AVATAR_BASE_URL || '',
  apiKey: env.MEDIA_AVATAR_API_KEY || '',
  costPerMinuteUsd: env.MEDIA_AVATAR_COST_PER_MINUTE_USD || 0
});

if (mediaVoiceProfiles.some((profile, index) => mediaVoiceProfiles.findIndex((item) => item.id === profile.id) !== index)) {
  throw new Error('MEDIA_VOICE_CATALOG_JSON contains duplicate voice profile IDs.');
}
if (mediaAvatarProfiles.some((profile, index) => mediaAvatarProfiles.findIndex((item) => item.id === profile.id) !== index)) {
  throw new Error('MEDIA_AVATAR_CATALOG_JSON contains duplicate avatar profile IDs.');
}
if (env.NODE_ENV === 'production' && (
  (mediaTts && !mediaTts.baseUrl.startsWith('https://')) ||
  (mediaAvatar && !mediaAvatar.baseUrl.startsWith('https://')) ||
  mediaAvatarProfiles.some((profile) => profile.previewImageUrl && !profile.previewImageUrl.startsWith('https://'))
)) {
  throw new Error('Production media provider and preview URLs must use HTTPS.');
}

if (Boolean(env.S3_ACCESS_KEY_ID) !== Boolean(env.S3_SECRET_ACCESS_KEY)) {
  throw new Error('S3_ACCESS_KEY_ID and S3_SECRET_ACCESS_KEY must be provided together.');
}

function makeJudgeProfile(
  judgeId: string,
  provider: string | undefined,
  model: string | undefined,
  modelVersion: string | undefined,
  baseUrl: string | undefined,
  apiKey: string | undefined,
  estimatedCostUsd: number | undefined
): JudgeProfile | null {
  if (!provider || !model || !modelVersion || !baseUrl || !apiKey || estimatedCostUsd === undefined) return null;
  return { judgeId, provider, model, modelVersion, baseUrl, apiKey, estimatedCostUsd };
}

function makeDebateProfile(
  role: string,
  provider: string | undefined,
  model: string | undefined,
  modelVersion: string | undefined,
  baseUrl: string | undefined,
  apiKey: string | undefined,
  estimatedCostUsd: number | undefined
): JudgeProfile | null {
  const fields = [provider, model, modelVersion, baseUrl, apiKey, estimatedCostUsd?.toString()];
  const configured = fields.filter((value) => value !== undefined && value !== '').length;
  if (configured === 0) return null;
  if (configured !== fields.length) throw new Error('DEBATE_' + role.toUpperCase() + ' configuration is incomplete.');
  return {
    judgeId: 'debate-' + role,
    provider: provider || '',
    model: model || '',
    modelVersion: modelVersion || '',
    baseUrl: baseUrl || '',
    apiKey: apiKey || '',
    estimatedCostUsd: estimatedCostUsd || 0
  };
}

const debateProfiles = {
  teamA: makeDebateProfile('team-a', env.DEBATE_TEAM_A_PROVIDER, env.DEBATE_TEAM_A_MODEL, env.DEBATE_TEAM_A_MODEL_VERSION, env.DEBATE_TEAM_A_BASE_URL, env.DEBATE_TEAM_A_API_KEY, env.DEBATE_TEAM_A_ESTIMATED_COST_USD),
  teamB: makeDebateProfile('team-b', env.DEBATE_TEAM_B_PROVIDER, env.DEBATE_TEAM_B_MODEL, env.DEBATE_TEAM_B_MODEL_VERSION, env.DEBATE_TEAM_B_BASE_URL, env.DEBATE_TEAM_B_API_KEY, env.DEBATE_TEAM_B_ESTIMATED_COST_USD),
  moderator: makeDebateProfile('moderator', env.DEBATE_MODERATOR_PROVIDER, env.DEBATE_MODERATOR_MODEL, env.DEBATE_MODERATOR_MODEL_VERSION, env.DEBATE_MODERATOR_BASE_URL, env.DEBATE_MODERATOR_API_KEY, env.DEBATE_MODERATOR_ESTIMATED_COST_USD)
};

const judgeProfiles = [
  makeJudgeProfile('judge-1', env.JUDGE_1_PROVIDER, env.JUDGE_1_MODEL, env.JUDGE_1_MODEL_VERSION, env.JUDGE_1_BASE_URL, env.JUDGE_1_API_KEY, env.JUDGE_1_ESTIMATED_COST_USD),
  makeJudgeProfile('judge-2', env.JUDGE_2_PROVIDER, env.JUDGE_2_MODEL, env.JUDGE_2_MODEL_VERSION, env.JUDGE_2_BASE_URL, env.JUDGE_2_API_KEY, env.JUDGE_2_ESTIMATED_COST_USD),
  makeJudgeProfile('judge-3', env.JUDGE_3_PROVIDER, env.JUDGE_3_MODEL, env.JUDGE_3_MODEL_VERSION, env.JUDGE_3_BASE_URL, env.JUDGE_3_API_KEY, env.JUDGE_3_ESTIMATED_COST_USD),
  makeJudgeProfile('judge-4', env.JUDGE_4_PROVIDER, env.JUDGE_4_MODEL, env.JUDGE_4_MODEL_VERSION, env.JUDGE_4_BASE_URL, env.JUDGE_4_API_KEY, env.JUDGE_4_ESTIMATED_COST_USD),
  makeJudgeProfile('judge-5', env.JUDGE_5_PROVIDER, env.JUDGE_5_MODEL, env.JUDGE_5_MODEL_VERSION, env.JUDGE_5_BASE_URL, env.JUDGE_5_API_KEY, env.JUDGE_5_ESTIMATED_COST_USD)
].filter((profile): profile is JudgeProfile => profile !== null);

if (env.AUTH_MODE === 'oidc' && (!env.AUTH_JWKS_URL || !env.AUTH_ISSUER || !env.AUTH_AUDIENCE)) {
  throw new Error('AUTH_JWKS_URL, AUTH_ISSUER, and AUTH_AUDIENCE are required when AUTH_MODE=oidc.');
}

if (env.NODE_ENV === 'production') {
  if (env.AUTH_MODE !== 'oidc') throw new Error('Production requires AUTH_MODE=oidc; local HS256 authentication is development-only.');
  if (!env.AUTH_JWKS_URL?.startsWith('https://') || !env.AUTH_ISSUER?.startsWith('https://')) throw new Error('Production AUTH_JWKS_URL and AUTH_ISSUER must use HTTPS.');
  if (!env.DATABASE_SSL) throw new Error('DATABASE_SSL=true is required in production.');
  if (env.CORS_ORIGINS.split(',').some((origin) => !origin.trim().startsWith('https://'))) {
    throw new Error('Production CORS_ORIGINS must contain HTTPS origins only.');
  }
  if (env.S3_ENDPOINT && !env.S3_ENDPOINT.startsWith('https://')) {
    throw new Error('S3_ENDPOINT must use HTTPS in production.');
  }
  if (env.JWT_SECRET.toLowerCase().includes('change-before-deploy') || env.JWT_SECRET.toLowerCase().includes('local-development')) {
    throw new Error('Replace the development JWT secret before production deployment.');
  }
  if (Object.values(debateProfiles).some((profile) => profile && !profile.baseUrl.startsWith('https://'))) {
    throw new Error('Production debate agent provider endpoints must use HTTPS.');
  }
  if (judgeProfiles.some((profile) => !profile.baseUrl.startsWith('https://'))) {
    throw new Error('Production judge provider endpoints must use HTTPS.');
  }
}

export const config = Object.freeze({
  nodeEnv: env.NODE_ENV,
  isProduction: env.NODE_ENV === 'production',
  host: env.HOST,
  port: env.PORT,
  logLevel: env.LOG_LEVEL,
  trustProxy: env.TRUST_PROXY,
  databaseUrl: env.DATABASE_URL,
  databaseSsl: env.DATABASE_SSL,
  databaseSslRejectUnauthorized: env.DATABASE_SSL_REJECT_UNAUTHORIZED,
  redisUrl: env.REDIS_URL,
  jwtSecret: env.JWT_SECRET,
  jwtIssuer: env.JWT_ISSUER,
  jwtAudience: env.JWT_AUDIENCE,
  authMode: env.AUTH_MODE,
  authJwksUrl: env.AUTH_JWKS_URL,
  authIssuer: env.AUTH_ISSUER,
  authAudience: env.AUTH_AUDIENCE,
  authAllowedAlgorithms: env.AUTH_ALLOWED_ALGORITHMS.split(',').map((algorithm) => algorithm.trim()).filter(Boolean),
  corsOrigins: env.CORS_ORIGINS.split(',').map((origin) => origin.trim()).filter(Boolean),
  opsMetricsToken: env.OPS_METRICS_TOKEN,
  s3Endpoint: env.S3_ENDPOINT,
  s3Region: env.S3_REGION,
  s3Bucket: env.S3_BUCKET,
  s3AccessKeyId: env.S3_ACCESS_KEY_ID,
  s3SecretAccessKey: env.S3_SECRET_ACCESS_KEY,
  s3ForcePathStyle: env.S3_FORCE_PATH_STYLE,
  signedUrlTtlSeconds: env.S3_SIGNED_URL_TTL_SECONDS,
  maxUploadBytes: env.MAX_UPLOAD_BYTES,
  videoWorkerConcurrency: env.VIDEO_WORKER_CONCURRENCY,
  videoRenderSegmentFrames: env.VIDEO_RENDER_SEGMENT_FRAMES,
  videoRenderConcurrency: env.VIDEO_RENDER_CONCURRENCY,
  videoRenderOffthreadVideoThreads: env.VIDEO_RENDER_OFFTHREAD_VIDEO_THREADS,
  videoRenderOffthreadVideoCacheBytes: env.VIDEO_RENDER_OFFTHREAD_VIDEO_CACHE_MB * 1024 * 1024,
  videoRenderTimeoutMs: env.VIDEO_RENDER_TIMEOUT_MS,
  videoRenderMaxDurationSeconds: env.VIDEO_RENDER_MAX_DURATION_SECONDS,
  videoRenderCacheDir: env.VIDEO_RENDER_CACHE_DIR,
  videoRenderCacheMaxBytes: env.VIDEO_RENDER_CACHE_MAX_BYTES,
  debateProfiles,
  debateMaxMatchCostUsd: env.DEBATE_MAX_MATCH_COST_USD,
  debateDailyBudgetUsd: env.DEBATE_DAILY_BUDGET_USD,
  debateTimeoutMs: env.DEBATE_TIMEOUT_MS,
  debateMaxRounds: env.DEBATE_MAX_ROUNDS,
  debateWorkerConcurrency: env.DEBATE_WORKER_CONCURRENCY,
  judgeProfiles,
  judgeMaxBatchCostUsd: env.JUDGE_MAX_BATCH_COST_USD,
  judgeDailyBudgetUsd: env.JUDGE_DAILY_BUDGET_USD,
  judgeTimeoutMs: env.JUDGE_TIMEOUT_MS,
  mediaTts,
  mediaAvatar,
  mediaVoiceProfiles,
  mediaAvatarProfiles,
  mediaMaxJobCostUsd: env.MEDIA_MAX_JOB_COST_USD,
  mediaDailyBudgetUsd: env.MEDIA_DAILY_BUDGET_USD,
  mediaTimeoutMs: env.MEDIA_TIMEOUT_MS,
  mediaMaxTextChars: env.MEDIA_MAX_TEXT_CHARS
});

export type AppConfig = typeof config;

import 'dotenv/config';
import { z } from 'zod';
import type { JudgeProfile } from './providers/judge/types.js';

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  HOST: z.string().default('0.0.0.0'),
  PORT: z.coerce.number().int().min(1).max(65535).default(8080),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
  TRUST_PROXY: z.enum(['true', 'false']).default('false').transform((value) => value === 'true'),
  DATABASE_URL: z.string().min(1),
  DATABASE_SSL: z.enum(['true', 'false']).default('false').transform((value) => value === 'true'),
  REDIS_URL: z.string().min(1),
  JWT_SECRET: z.string().min(32),
  JWT_ISSUER: z.string().min(1),
  JWT_AUDIENCE: z.string().min(1),
  CORS_ORIGINS: z.string().min(1),
  S3_ENDPOINT: z.string().url().optional(),
  S3_REGION: z.string().default('us-east-1'),
  S3_BUCKET: z.string().min(1),
  S3_ACCESS_KEY_ID: z.string().min(1).optional(),
  S3_SECRET_ACCESS_KEY: z.string().min(1).optional(),
  S3_FORCE_PATH_STYLE: z.enum(['true', 'false']).default('false').transform((value) => value === 'true'),
  S3_SIGNED_URL_TTL_SECONDS: z.coerce.number().int().min(60).max(900).default(300),
  MAX_UPLOAD_BYTES: z.coerce.number().int().min(1024).max(1073741824).default(262144000),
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
  JUDGE_MAX_BATCH_COST_USD: z.coerce.number().nonnegative().default(0),
  JUDGE_DAILY_BUDGET_USD: z.coerce.number().nonnegative().default(0),
  JUDGE_TIMEOUT_MS: z.coerce.number().int().min(1000).max(120000).default(45000)
});

const parsed = envSchema.safeParse(process.env);
if (!parsed.success) {
  const details = parsed.error.issues.map((issue) => issue.path.join('.') + ': ' + issue.message).join('; ');
  throw new Error('Invalid API environment: ' + details);
}
const env = parsed.data;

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

const judgeProfiles = [
  makeJudgeProfile('judge-1', env.JUDGE_1_PROVIDER, env.JUDGE_1_MODEL, env.JUDGE_1_MODEL_VERSION, env.JUDGE_1_BASE_URL, env.JUDGE_1_API_KEY, env.JUDGE_1_ESTIMATED_COST_USD),
  makeJudgeProfile('judge-2', env.JUDGE_2_PROVIDER, env.JUDGE_2_MODEL, env.JUDGE_2_MODEL_VERSION, env.JUDGE_2_BASE_URL, env.JUDGE_2_API_KEY, env.JUDGE_2_ESTIMATED_COST_USD),
  makeJudgeProfile('judge-3', env.JUDGE_3_PROVIDER, env.JUDGE_3_MODEL, env.JUDGE_3_MODEL_VERSION, env.JUDGE_3_BASE_URL, env.JUDGE_3_API_KEY, env.JUDGE_3_ESTIMATED_COST_USD),
  makeJudgeProfile('judge-4', env.JUDGE_4_PROVIDER, env.JUDGE_4_MODEL, env.JUDGE_4_MODEL_VERSION, env.JUDGE_4_BASE_URL, env.JUDGE_4_API_KEY, env.JUDGE_4_ESTIMATED_COST_USD),
  makeJudgeProfile('judge-5', env.JUDGE_5_PROVIDER, env.JUDGE_5_MODEL, env.JUDGE_5_MODEL_VERSION, env.JUDGE_5_BASE_URL, env.JUDGE_5_API_KEY, env.JUDGE_5_ESTIMATED_COST_USD)
].filter((profile): profile is JudgeProfile => profile !== null);

if (env.NODE_ENV === 'production') {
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
  redisUrl: env.REDIS_URL,
  jwtSecret: env.JWT_SECRET,
  jwtIssuer: env.JWT_ISSUER,
  jwtAudience: env.JWT_AUDIENCE,
  corsOrigins: env.CORS_ORIGINS.split(',').map((origin) => origin.trim()).filter(Boolean),
  s3Endpoint: env.S3_ENDPOINT,
  s3Region: env.S3_REGION,
  s3Bucket: env.S3_BUCKET,
  s3AccessKeyId: env.S3_ACCESS_KEY_ID,
  s3SecretAccessKey: env.S3_SECRET_ACCESS_KEY,
  s3ForcePathStyle: env.S3_FORCE_PATH_STYLE,
  signedUrlTtlSeconds: env.S3_SIGNED_URL_TTL_SECONDS,
  maxUploadBytes: env.MAX_UPLOAD_BYTES,
  judgeProfiles,
  judgeMaxBatchCostUsd: env.JUDGE_MAX_BATCH_COST_USD,
  judgeDailyBudgetUsd: env.JUDGE_DAILY_BUDGET_USD,
  judgeTimeoutMs: env.JUDGE_TIMEOUT_MS
});

export type AppConfig = typeof config;

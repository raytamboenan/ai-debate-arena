import 'dotenv/config';
import { z } from 'zod';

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
  MAX_UPLOAD_BYTES: z.coerce.number().int().min(1024).max(1073741824).default(262144000)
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
  maxUploadBytes: env.MAX_UPLOAD_BYTES
});

export type AppConfig = typeof config;

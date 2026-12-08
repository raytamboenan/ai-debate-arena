import Fastify, { type FastifyInstance, type FastifyRequest } from 'fastify';
import { timingSafeEqual } from 'node:crypto';
import cors from '@fastify/cors';
import helmet from '@fastify/helmet';
import jwt from '@fastify/jwt';
import { createRemoteJWKSet, jwtVerify } from 'jose';
import rateLimit from '@fastify/rate-limit';
import { z } from 'zod';
import type { AppConfig } from './config.js';
import { AppError } from './errors.js';
import {
  createProjectSchema,
  patchProjectSchema,
  uploadUrlSchema,
  projectIdParamsSchema,
  assetParamsSchema,
  jobIdParamsSchema,
  matchTurnParamsSchema,
  requestEvaluationSchema,
  manualEvaluationSchema,
  evaluationBatchParamsSchema,
  evaluationJudgeParamsSchema,
  evaluationQuerySchema,
  mediaGenerationSchema,
  confirmMediaGenerationSchema,
  voicePreviewSchema,
  createAIDebateSchema,
  aiDebateIdParamsSchema,
  aiDebateListQuerySchema
} from './schemas.js';
import type { StudioService } from './services.js';
import type { ResponseEvaluationService } from './services/evaluations.js';
import type { AIDebateService } from './services/ai-debate.js';
import type { MediaGenerationService } from './services/media-generation.js';
import type { VideoRenderService } from './services/rendering.js';

type AppDependencies = {
  config: AppConfig;
  service: StudioService;
  evaluationService?: ResponseEvaluationService;
  aiDebateService?: AIDebateService;
  mediaService?: MediaGenerationService;
  renderService?: VideoRenderService;
};

function parse<S extends z.ZodTypeAny>(schema: S, value: unknown): z.infer<S> {
  const result = schema.safeParse(value);
  if (!result.success) {
    throw new AppError(400, 'VALIDATION_ERROR', 'Request validation failed.', result.error.flatten());
  }
  return result.data;
}

function ownerId(request: FastifyRequest): string {
  const claims = request.user as { sub?: string } | undefined;
  if (!claims?.sub) throw new AppError(401, 'UNAUTHENTICATED', 'A valid user identity is required.');
  return claims.sub;
}

export async function buildApp(deps: AppDependencies): Promise<FastifyInstance> {
  const app = Fastify({
    logger: { level: deps.config.logLevel },
    trustProxy: deps.config.trustProxy,
    bodyLimit: 5 * 1024 * 1024,
    disableRequestLogging: false
  });

  await app.register(helmet);
  await app.register(cors, {
    credentials: true,
    origin: (origin, callback) => {
      if (!origin || deps.config.corsOrigins.includes(origin)) {
        callback(null, true);
        return;
      }
      callback(new Error('Origin is not allowed by CORS'), false);
    }
  });
  await app.register(rateLimit, {
    max: 120,
    timeWindow: '1 minute',
    keyGenerator: (request) => request.ip
  });
  await app.register(jwt, {
    secret: deps.config.jwtSecret,
    sign: {
      iss: deps.config.jwtIssuer,
      aud: deps.config.jwtAudience,
      expiresIn: '15m'
    }
  });

  const oidcJwks = deps.config.authMode === 'oidc' && deps.config.authJwksUrl
    ? createRemoteJWKSet(new URL(deps.config.authJwksUrl))
    : null;

  app.decorate('authenticate', async (request: FastifyRequest) => {
    try {
      if (oidcJwks) {
        const authorization = request.headers.authorization || '';
        const token = authorization.startsWith('Bearer ') ? authorization.slice(7).trim() : '';
        if (!token) throw new Error('Bearer token missing.');
        const verified = await jwtVerify(token, oidcJwks, {
          issuer: deps.config.authIssuer,
          audience: deps.config.authAudience,
          algorithms: deps.config.authAllowedAlgorithms
        });
        request.user = verified.payload as typeof request.user;
      } else {
        await request.jwtVerify();
      }
    } catch {
      throw new AppError(401, 'UNAUTHENTICATED', 'A valid bearer token is required.');
    }

    const claims = request.user as {
      sub?: string;
      iss?: string;
      aud?: string | string[];
    };
    const audiences = Array.isArray(claims.aud) ? claims.aud : [claims.aud];
    if (
      !claims.sub ||
      claims.sub.length > 256 ||
      (!oidcJwks && (
        claims.iss !== deps.config.jwtIssuer ||
        !audiences.includes(deps.config.jwtAudience)
      ))
    ) {
      throw new AppError(401, 'INVALID_TOKEN_CLAIMS', 'The bearer token has invalid issuer, audience, or subject claims.');
    }
  });

  app.setErrorHandler((error, request, reply) => {
    if (error instanceof AppError) {
      reply.code(error.statusCode).send({
        error: { code: error.code, message: error.message, details: error.details },
        requestId: request.id
      });
      return;
    }
    request.log.error({ err: error }, 'Unhandled API error');
    const statusCode = 'statusCode' in error && typeof error.statusCode === 'number' && error.statusCode >= 400 && error.statusCode < 500
      ? error.statusCode
      : 500;
    reply.code(statusCode).send({
      error: {
        code: statusCode === 500 ? 'INTERNAL_ERROR' : 'REQUEST_ERROR',
        message: statusCode === 500 ? 'An unexpected server error occurred.' : error.message
      },
      requestId: request.id
    });
  });

  app.setNotFoundHandler((request, reply) => {
    reply.code(404).send({
      error: { code: 'ROUTE_NOT_FOUND', message: 'API route not found.' },
      requestId: request.id
    });
  });

  app.get('/health/live', async () => ({ status: 'ok', service: 'ada-video-studio-api' }));

  app.get('/health/ready', async (_request, reply) => {
    const result = await deps.service.checkDependencies();
    if (result.status !== 'ready') reply.code(503);
    return result;
  });

  app.get('/internal/metrics', async (request) => {
    const expectedToken = deps.config.opsMetricsToken;
    if (!expectedToken) throw new AppError(404, 'METRICS_NOT_ENABLED', 'Internal metrics are not enabled.');
    const suppliedToken = request.headers['x-ops-token'];
    const expected = Buffer.from(expectedToken);
    const supplied = typeof suppliedToken === 'string' ? Buffer.from(suppliedToken) : Buffer.alloc(0);
    if (expected.length !== supplied.length || !timingSafeEqual(expected, supplied)) {
      throw new AppError(401, 'METRICS_UNAUTHORIZED', 'A valid internal operations token is required.');
    }
    const metrics = await deps.service.getOperationalMetrics();
    return {
      ...metrics,
      renderAssetCache: metrics.renderAssetCache || deps.renderService?.getCacheStats() || null
    };
  });

  const auth = { preHandler: app.authenticate };

  app.post('/api/v1/video-projects', {
    ...auth,
    config: { rateLimit: { max: 10, timeWindow: '1 minute' } }
  }, async (request, reply) => {
    const input = parse(createProjectSchema, request.body);
    const key = request.headers['idempotency-key'];
    if (typeof key !== 'string' || key.length < 8 || key.length > 128) {
      throw new AppError(400, 'IDEMPOTENCY_KEY_REQUIRED', 'Send an Idempotency-Key header between 8 and 128 characters.');
    }
    const project = await deps.service.createProject(ownerId(request), input, key);
    reply.code(201);
    return { project };
  });

  app.get('/api/v1/video-projects/:projectId', auth, async (request) => {
    const params = parse(projectIdParamsSchema, request.params);
    return { project: await deps.service.getProject(ownerId(request), params.projectId) };
  });

  app.patch('/api/v1/video-projects/:projectId', auth, async (request) => {
    const params = parse(projectIdParamsSchema, request.params);
    const input = parse(patchProjectSchema, request.body);
    return { project: await deps.service.patchProject(ownerId(request), params.projectId, input) };
  });

  app.delete('/api/v1/video-projects/:projectId', auth, async (request, reply) => {
    const params = parse(projectIdParamsSchema, request.params);
    const job = await deps.service.deleteProject(ownerId(request), params.projectId);
    reply.code(202);
    return { deletion: job };
  });

  app.post('/api/v1/video-projects/:projectId/preview', auth, async (request) => {
    const params = parse(projectIdParamsSchema, request.params);
    if (!deps.renderService) throw new AppError(503, 'RENDER_ENGINE_UNAVAILABLE', 'The rendering worker is not configured.');
    return deps.renderService.requestRender(ownerId(request), params.projectId, 'preview');
  });

  app.post('/api/v1/video-projects/:projectId/render', auth, async (request) => {
    const params = parse(projectIdParamsSchema, request.params);
    if (!deps.renderService) throw new AppError(503, 'RENDER_ENGINE_UNAVAILABLE', 'The rendering worker is not configured.');
    return deps.renderService.requestRender(ownerId(request), params.projectId, 'render');
  });

  app.post('/api/v1/video-projects/:projectId/assets/upload-url', auth, async (request, reply) => {
    const params = parse(projectIdParamsSchema, request.params);
    const input = parse(uploadUrlSchema, request.body);
    reply.code(201);
    return deps.service.createUploadUrl(ownerId(request), params.projectId, input);
  });

  app.post('/api/v1/video-projects/:projectId/assets/:assetId/complete', auth, async (request) => {
    const params = parse(assetParamsSchema, request.params);
    return deps.service.completeUpload(ownerId(request), params.projectId, params.assetId);
  });

  app.get('/api/v1/video-projects/:projectId/assets/:assetId/download-url', auth, async (request) => {
    const params = parse(assetParamsSchema, request.params);
    return deps.service.createDownloadUrl(ownerId(request), params.projectId, params.assetId);
  });

  app.get('/api/v1/render-jobs/:jobId', auth, async (request) => {
    const params = parse(jobIdParamsSchema, request.params);
    return { job: await deps.service.getJob(ownerId(request), params.jobId) };
  });

  app.get('/api/v1/render-jobs/:jobId/events', auth, async (request) => {
    const params = parse(jobIdParamsSchema, request.params);
    return deps.service.getJobEvents(ownerId(request), params.jobId);
  });

  app.post('/api/v1/render-jobs/:jobId/cancel', auth, async (request) => {
    const params = parse(jobIdParamsSchema, request.params);
    return { job: await deps.service.cancelJob(ownerId(request), params.jobId) };
  });


  const media = deps.mediaService;
  const requireMedia = () => {
    if (!media) throw new AppError(503, 'MEDIA_GENERATION_UNAVAILABLE', 'Media generation is not configured on this API instance.');
    return media;
  };

  app.get('/api/v1/media-providers/status', auth, async () => ({
    configuration: requireMedia().getConfiguration()
  }));

  app.get('/api/v1/media-library', auth, async () => ({
    library: requireMedia().getLibrary()
  }));

  app.post('/api/v1/media/voice-preview', {
    ...auth,
    config: { rateLimit: { max: 3, timeWindow: '1 minute' } }
  }, async (request) => {
    const input = parse(voicePreviewSchema, request.body);
    return { preview: await requireMedia().previewVoice(ownerId(request), input.voiceId) };
  });

  app.post('/api/v1/video-projects/:projectId/media-estimate', {
    ...auth,
    config: { rateLimit: { max: 10, timeWindow: '1 minute' } }
  }, async (request) => {
    const params = parse(projectIdParamsSchema, request.params);
    const input = parse(mediaGenerationSchema, request.body);
    return { estimate: await requireMedia().estimateGeneration(ownerId(request), params.projectId, input) };
  });

  app.post('/api/v1/video-projects/:projectId/media-generation', {
    ...auth,
    config: { rateLimit: { max: 5, timeWindow: '1 minute' } }
  }, async (request, reply) => {
    const params = parse(projectIdParamsSchema, request.params);
    const input = parse(confirmMediaGenerationSchema, request.body);
    const key = request.headers['idempotency-key'];
    if (typeof key !== 'string' || key.length < 8 || key.length > 128) {
      throw new AppError(400, 'IDEMPOTENCY_KEY_REQUIRED', 'Send an Idempotency-Key header between 8 and 128 characters.');
    }
    const { confirmedEstimatedCostUsd, ...generation } = input;
    const job = await requireMedia().requestGeneration(
      ownerId(request), params.projectId, generation, key, confirmedEstimatedCostUsd
    );
    reply.code(202);
    return { job };
  });

  const evaluations = deps.evaluationService;
  const requireEvaluations = () => {
    if (!evaluations) throw new AppError(503, 'JUDGE_EVALUATIONS_UNAVAILABLE', 'Response-level judge evaluations are not configured on this API instance.');
    return evaluations;
  };

  app.get('/api/v1/judge-providers/status', auth, async () => ({
    configuration: requireEvaluations().getConfiguration()
  }));

  app.post('/api/v1/matches/:matchId/turns/:turnId/evaluations', {
    ...auth,
    config: { rateLimit: { max: 5, timeWindow: '1 minute' } }
  }, async (request, reply) => {
    const params = parse(matchTurnParamsSchema, request.params);
    const input = parse(requestEvaluationSchema, request.body);
    const key = request.headers['idempotency-key'];
    if (typeof key !== 'string' || key.length < 8 || key.length > 128) {
      throw new AppError(400, 'IDEMPOTENCY_KEY_REQUIRED', 'Send an Idempotency-Key header between 8 and 128 characters.');
    }
    const batch = await requireEvaluations().requestEvaluations(
      ownerId(request), params.matchId, params.turnId, input.matchSnapshot, key
    );
    reply.code(202);
    return { batch };
  });

  app.post('/api/v1/matches/:matchId/turns/:turnId/evaluations/manual', auth, async (request, reply) => {
    const params = parse(matchTurnParamsSchema, request.params);
    const input = parse(requestEvaluationSchema, request.body);
    const key = request.headers['idempotency-key'];
    if (typeof key !== 'string' || key.length < 8 || key.length > 128) {
      throw new AppError(400, 'IDEMPOTENCY_KEY_REQUIRED', 'Send an Idempotency-Key header between 8 and 128 characters.');
    }
    const batch = await requireEvaluations().createManualBatch(
      ownerId(request), params.matchId, params.turnId, input.matchSnapshot, key
    );
    reply.code(201);
    return { batch };
  });

  app.get('/api/v1/matches/:matchId/turns/:turnId/evaluations', auth, async (request) => {
    const params = parse(matchTurnParamsSchema, request.params);
    const query = parse(evaluationQuerySchema, request.query);
    const batch = await requireEvaluations().getLatestForTurn(
      ownerId(request), params.matchId, params.turnId, query.responseHash
    );
    return { batch };
  });

  app.get('/api/v1/evaluation-batches/:batchId', auth, async (request) => {
    const params = parse(evaluationBatchParamsSchema, request.params);
    return { batch: await requireEvaluations().getBatch(ownerId(request), params.batchId) };
  });

  app.post('/api/v1/evaluation-batches/:batchId/judges/:judgeId/retry', auth, async (request, reply) => {
    const params = parse(evaluationJudgeParamsSchema, request.params);
    const batch = await requireEvaluations().retryJudge(ownerId(request), params.batchId, params.judgeId);
    reply.code(202);
    return { batch };
  });

  app.put('/api/v1/evaluation-batches/:batchId/judges/:judgeId/manual', auth, async (request) => {
    const params = parse(evaluationJudgeParamsSchema, request.params);
    const input = parse(manualEvaluationSchema, request.body);
    const batch = await requireEvaluations().saveManualEvaluation(
      ownerId(request), params.batchId, params.judgeId, input.scores, input.rationale
    );
    return { batch };
  });

  const aiDebates = deps.aiDebateService;
  const requireAIDebates = () => {
    if (!aiDebates) throw new AppError(503, 'AI_DEBATE_ENGINE_UNAVAILABLE', 'The Fully AI-Driven debate engine is not configured on this API instance.');
    return aiDebates;
  };

  app.get('/api/v1/ai-debate-providers/status', auth, async () => ({
    configuration: requireAIDebates().getConfiguration()
  }));

  app.post('/api/v1/ai-debates', {
    ...auth,
    config: { rateLimit: { max: 3, timeWindow: '1 hour' } }
  }, async (request, reply) => {
    const input = parse(createAIDebateSchema, request.body);
    const key = request.headers['idempotency-key'];
    if (typeof key !== 'string' || key.length < 8 || key.length > 128) {
      throw new AppError(400, 'IDEMPOTENCY_KEY_REQUIRED', 'Send an Idempotency-Key header between 8 and 128 characters.');
    }
    const match = await requireAIDebates().createMatch(ownerId(request), input, key);
    reply.code(202);
    return match;
  });

  app.get('/api/v1/ai-debates', auth, async (request) => {
    const query = parse(aiDebateListQuerySchema, request.query);
    return requireAIDebates().listMatches(ownerId(request), query.limit);
  });

  app.get('/api/v1/ai-debates/:matchId', auth, async (request) => {
    const params = parse(aiDebateIdParamsSchema, request.params);
    return requireAIDebates().getMatch(ownerId(request), params.matchId);
  });

  app.post('/api/v1/ai-debates/:matchId/cancel', auth, async (request) => {
    const params = parse(aiDebateIdParamsSchema, request.params);
    return requireAIDebates().cancelMatch(ownerId(request), params.matchId);
  });

  app.post('/api/v1/ai-debates/:matchId/retry', {
    ...auth,
    config: { rateLimit: { max: 3, timeWindow: '1 hour' } }
  }, async (request) => {
    const params = parse(aiDebateIdParamsSchema, request.params);
    return requireAIDebates().retryMatch(ownerId(request), params.matchId);
  });

  await app.ready();
  return app;
}

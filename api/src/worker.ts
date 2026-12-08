import { Worker, type Job } from 'bullmq';
import os from 'node:os';
import { Redis } from 'ioredis';
import { config } from './config.js';
import { pool } from './db.js';
import type {
  CleanupJobPayload,
  JudgeEvaluationBatchJobPayload,
  JudgeEvaluationRetryJobPayload,
  MediaGenerationJobPayload,
  VideoRenderJobPayload,
  VideoQueueJobPayload
} from './queue.js';
import { videoQueue } from './queue.js';
import { PrivateObjectStorage } from './storage.js';
import { StudioService } from './services.js';
import { ResponseEvaluationService } from './services/evaluations.js';
import { OpenAICompatibleJudgeProvider } from './providers/judge/openai-compatible.js';
import { HttpJsonTTSProvider, HttpJsonAvatarProvider } from './providers/media/http-json.js';
import { MediaGenerationService } from './services/media-generation.js';
import { VideoRenderService } from './services/rendering.js';

const connection = new Redis(config.redisUrl, {
  maxRetriesPerRequest: null,
  enableReadyCheck: true
});
const storage = new PrivateObjectStorage();
const service = new StudioService(pool, null, connection, storage);
const evaluationService = new ResponseEvaluationService(
  pool,
  null,
  config.judgeProfiles,
  new OpenAICompatibleJudgeProvider(config.judgeTimeoutMs),
  { maxBatchCostUsd: config.judgeMaxBatchCostUsd, dailyBudgetUsd: config.judgeDailyBudgetUsd }
);

const mediaService = new MediaGenerationService(
  pool, videoQueue, storage, config.mediaTts, config.mediaAvatar,
  config.mediaVoiceProfiles, config.mediaAvatarProfiles,
  { maxJobCostUsd: config.mediaMaxJobCostUsd, dailyBudgetUsd: config.mediaDailyBudgetUsd, maxTextChars: config.mediaMaxTextChars },
  config.mediaTts ? new HttpJsonTTSProvider(config.mediaTts, config.mediaTimeoutMs) : null,
  config.mediaAvatar ? new HttpJsonAvatarProvider(config.mediaAvatar, config.mediaTimeoutMs) : null
);

const renderService = new VideoRenderService(pool, videoQueue, storage);

const worker = new Worker<VideoQueueJobPayload>(
  'ada-video-studio',
  async (job: Job<VideoQueueJobPayload>) => {
    if (job.name === 'delete-project-assets') {
      await service.processProjectCleanup(job.data as CleanupJobPayload);
      return { deleted: true };
    }
    if (job.name === 'evaluate-response-batch') {
      const payload = job.data as JudgeEvaluationBatchJobPayload;
      await evaluationService.processBatch(payload.batchId, payload.ownerId);
      return { evaluated: true };
    }
    if (job.name === 'retry-response-judge') {
      const payload = job.data as JudgeEvaluationRetryJobPayload;
      await evaluationService.processRetry(payload.batchId, payload.ownerId, payload.judgeId);
      return { retried: payload.judgeId };
    }
    if (job.name === 'render-video') {
      const payload = job.data as VideoRenderJobPayload;
      await renderService.processRender(payload.jobId, payload.ownerId, payload.projectId);
      return { rendered: payload.jobId };
    }
    if (job.name === 'generate-media-assets') {
      const payload = job.data as MediaGenerationJobPayload;
      await mediaService.processGeneration(payload.jobId, payload.ownerId);
      return { generated: payload.jobId };
    }
    throw new Error('Unsupported Video Studio queue job: ' + job.name);
  },
  {
    connection,
    concurrency: Math.max(1, Math.min(config.videoWorkerConcurrency, os.availableParallelism())),
    lockDuration: 300000
  }
);

worker.on('completed', (job) => {
  console.info('Video Studio background job completed', { jobId: job.id, name: job.name });
});

worker.on('failed', async (job, error) => {
  console.error('Video Studio background job failed', { jobId: job?.id, name: job?.name, error: error.message });
  if (!job) return;
  try {
    if (job.name === 'delete-project-assets') {
      const payload = job.data as CleanupJobPayload;
      await service.markCleanupFailure(
        payload.renderJobId,
        error,
        job.attemptsMade,
        Number(job.opts.attempts || 1)
      );
    } else if (job.name === 'evaluate-response-batch') {
      const payload = job.data as JudgeEvaluationBatchJobPayload;
      if (job.attemptsMade >= Number(job.opts.attempts || 1)) {
        await evaluationService.markQueueFailure(payload.batchId, null, error);
      }
    } else if (job.name === 'retry-response-judge') {
      const payload = job.data as JudgeEvaluationRetryJobPayload;
      if (job.attemptsMade >= Number(job.opts.attempts || 1)) {
        await evaluationService.markQueueFailure(payload.batchId, payload.judgeId, error);
      }
    } else if (job.name === 'render-video') {
      const payload = job.data as VideoRenderJobPayload;
      if (job.attemptsMade >= Number(job.opts.attempts || 1)) await renderService.markFailure(payload.jobId, error);
    } else if (job.name === 'generate-media-assets') {
      const payload = job.data as MediaGenerationJobPayload;
      if (job.attemptsMade >= Number(job.opts.attempts || 1)) {
        await mediaService.markJobFailure(payload.jobId, error);
      }
    }
  } catch (markError) {
    console.error('Unable to persist background job failure state', markError);
  }
});

async function shutdown(signal: string) {
  console.info('Shutting down Video Studio worker', { signal });
  await worker.close();
  await videoQueue.close();
  await connection.quit();
  await storage.close();
  await pool.end();
  process.exit(0);
}

process.once('SIGINT', () => void shutdown('SIGINT'));
process.once('SIGTERM', () => void shutdown('SIGTERM'));

worker.waitUntilReady().then(() => {
  console.info('Video Studio worker is ready');
}).catch((error: unknown) => {
  console.error('Video Studio worker failed to start', error);
  process.exit(1);
});

import { Worker, type Job } from 'bullmq';
import os from 'node:os';
import { Redis } from 'ioredis';
import { config } from './config.js';
import { pool } from './db.js';
import type {
  AIDebateJobPayload,
  CleanupJobPayload,
  JudgeEvaluationBatchJobPayload,
  JudgeEvaluationRetryJobPayload,
  MediaGenerationJobPayload,
  VideoRenderJobPayload,
  VideoQueueJobPayload
} from './queue.js';
import { aiDebateQueue, redis, videoQueue } from './queue.js';
import { PrivateObjectStorage } from './storage.js';
import { StudioService } from './services.js';
import { ResponseEvaluationService } from './services/evaluations.js';
import { AIDebateService } from './services/ai-debate.js';
import { OpenAICompatibleJudgeProvider } from './providers/judge/openai-compatible.js';
import { OpenAICompatibleDebateProvider } from './providers/debate/openai-compatible.js';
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

const aiDebateService = new AIDebateService(
  pool,
  null,
  config.debateProfiles,
  config.judgeProfiles,
  new OpenAICompatibleDebateProvider(config.debateTimeoutMs),
  {
    maxMatchCostUsd: config.debateMaxMatchCostUsd,
    dailyBudgetUsd: config.debateDailyBudgetUsd,
    maxRounds: config.debateMaxRounds
  }
);

const mediaService = new MediaGenerationService(
  pool, videoQueue, storage, config.mediaTts, config.mediaAvatar,
  config.mediaVoiceProfiles, config.mediaAvatarProfiles,
  { maxJobCostUsd: config.mediaMaxJobCostUsd, dailyBudgetUsd: config.mediaDailyBudgetUsd, maxTextChars: config.mediaMaxTextChars },
  config.mediaTts ? new HttpJsonTTSProvider(config.mediaTts, config.mediaTimeoutMs) : null,
  config.mediaAvatar ? new HttpJsonAvatarProvider(config.mediaAvatar, config.mediaTimeoutMs) : null
);

const renderService = new VideoRenderService(pool, videoQueue, storage);

function workerLog(level: 'info' | 'warn' | 'error', event: string, fields: Record<string, unknown> = {}, serviceName = 'ada-video-studio-worker') {
  const line = JSON.stringify({
    timestamp: new Date().toISOString(),
    service: serviceName,
    level,
    event,
    ...fields
  });
  if (level === 'error') console.error(line);
  else if (level === 'warn') console.warn(line);
  else console.info(line);
}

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
    if (job.name === 'prune-render-retention') {
      const result = await service.pruneRenderRetention();
      workerLog('info', 'retention.pruned', result);
      return result;
    }
    if (job.name === 'render-video') {
      const payload = job.data as VideoRenderJobPayload;
      try {
        await renderService.processRender(payload.jobId, payload.ownerId, payload.projectId);
        return { rendered: payload.jobId };
      } finally {
        await connection.set('ada:video-studio:render-cache-stats', JSON.stringify(renderService.getCacheStats()), 'EX', 300).catch(() => undefined);
      }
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

const aiDebateWorker = new Worker<AIDebateJobPayload>(
  'ada-ai-debate',
  async (job: Job<AIDebateJobPayload>) => {
    if (job.name !== 'run-ai-debate') throw new Error('Unsupported AI Debate queue job: ' + job.name);
    await aiDebateService.processMatch(job.data.matchId, job.data.ownerId);
    return { debated: job.data.matchId };
  },
  {
    connection,
    concurrency: Math.max(1, Math.min(config.debateWorkerConcurrency, os.availableParallelism())),
    lockDuration: 300000
  }
);

aiDebateWorker.on('active', (job) => {
  workerLog('info', 'match.active', { jobId: job.id, matchId: job.data.matchId, attemptsMade: job.attemptsMade }, 'ada-ai-debate-worker');
});
aiDebateWorker.on('completed', (job) => {
  workerLog('info', 'match.completed', { jobId: job.id, matchId: job.data.matchId }, 'ada-ai-debate-worker');
});
aiDebateWorker.on('stalled', (jobId) => {
  workerLog('warn', 'match.stalled', { jobId }, 'ada-ai-debate-worker');
});
aiDebateWorker.on('error', (error) => {
  workerLog('error', 'worker.error', { error: error.message }, 'ada-ai-debate-worker');
});
aiDebateWorker.on('failed', async (job, error) => {
  workerLog('error', 'match.failed', {
    jobId: job?.id,
    matchId: job?.data.matchId,
    attemptsMade: job?.attemptsMade,
    error: error.message
  }, 'ada-ai-debate-worker');
  if (!job || job.attemptsMade < Number(job.opts.attempts || 1)) return;
  try {
    await aiDebateService.markQueueFailure(job.data.matchId, error);
  } catch (markError) {
    workerLog('error', 'match.failure_state_persist_failed', {
      matchId: job.data.matchId,
      error: markError instanceof Error ? markError.message : String(markError)
    }, 'ada-ai-debate-worker');
  }
});

worker.on('active', (job) => {
  workerLog('info', 'job.active', {
    jobId: job.id, name: job.name, attemptsMade: job.attemptsMade,
    workerConcurrency: Math.max(1, Math.min(config.videoWorkerConcurrency, os.availableParallelism()))
  });
});

worker.on('completed', (job) => {
  workerLog('info', 'job.completed', {
    jobId: job.id, name: job.name,
    durationMs: job.processedOn ? Date.now() - job.processedOn : null
  });
});

worker.on('stalled', (jobId) => {
  workerLog('warn', 'job.stalled', { jobId });
  void renderService.recordStalledQueueJob(String(jobId)).catch((error: unknown) => {
    workerLog('error', 'job.stalled_event_persist_failed', { jobId, error: error instanceof Error ? error.message : String(error) });
  });
});

worker.on('error', (error) => {
  workerLog('error', 'worker.error', { error: error.message });
});

worker.on('failed', async (job, error) => {
  workerLog('error', 'job.failed', { jobId: job?.id, name: job?.name, attemptsMade: job?.attemptsMade, error: error.message });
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
    workerLog('error', 'job.failure_state_persist_failed', { error: markError instanceof Error ? markError.message : String(markError) });
  }
});

async function shutdown(signal: string) {
  workerLog('info', 'worker.shutdown', { signal });
  await Promise.all([worker.close(), aiDebateWorker.close()]);
  await Promise.all([videoQueue.close(), aiDebateQueue.close()]);
  await redis.quit();
  await connection.quit();
  await storage.close();
  await pool.end();
  process.exit(0);
}

process.once('SIGINT', () => void shutdown('SIGINT'));
process.once('SIGTERM', () => void shutdown('SIGTERM'));

Promise.all([worker.waitUntilReady(), aiDebateWorker.waitUntilReady()]).then(async () => {
  await videoQueue.add('prune-render-retention', { retentionJob: true }, {
    jobId: 'ada-render-retention-daily',
    repeat: { every: 24 * 60 * 60 * 1000 },
    removeOnComplete: { age: 86400, count: 5 },
    removeOnFail: { age: 604800, count: 20 }
  });
  workerLog('info', 'retention.schedule_ready', { intervalHours: 24 });
  workerLog('info', 'worker.ready', { concurrency: Math.max(1, Math.min(config.videoWorkerConcurrency, os.availableParallelism())), cpuCount: os.availableParallelism() });
  workerLog('info', 'worker.ready', { concurrency: Math.max(1, Math.min(config.debateWorkerConcurrency, os.availableParallelism())), cpuCount: os.availableParallelism() }, 'ada-ai-debate-worker');
}).catch((error: unknown) => {
  workerLog('error', 'worker.start_failed', { error: error instanceof Error ? error.message : String(error) });
  process.exit(1);
});

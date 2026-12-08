import { Redis } from 'ioredis';
import { Queue } from 'bullmq';
import { config } from './config.js';
import type { MediaGenerationJobPayload } from './providers/media/types.js';
export type VideoRenderJobPayload = { jobId: string; ownerId: string; projectId: string };
export type RenderRetentionJobPayload = { retentionJob: true };

export const redis = new Redis(config.redisUrl, {
  maxRetriesPerRequest: null,
  enableReadyCheck: true
});

export type CleanupJobPayload = {
  projectId: string;
  ownerId: string;
  renderJobId: string;
};

export type AIDebateJobPayload = { matchId: string; ownerId: string };
export type JudgeEvaluationBatchJobPayload = { batchId: string; ownerId: string };
export type JudgeEvaluationRetryJobPayload = { batchId: string; ownerId: string; judgeId: string };
export type { MediaGenerationJobPayload };
export type VideoQueueJobPayload = CleanupJobPayload | JudgeEvaluationBatchJobPayload | JudgeEvaluationRetryJobPayload | MediaGenerationJobPayload | VideoRenderJobPayload | RenderRetentionJobPayload;

export const aiDebateQueue = new Queue<AIDebateJobPayload>('ada-ai-debate', {
  connection: redis,
  defaultJobOptions: {
    attempts: 5,
    backoff: { type: 'exponential', delay: 3000 },
    removeOnComplete: { age: 86400, count: 1000 },
    removeOnFail: { age: 604800, count: 5000 }
  }
});

export const videoQueue = new Queue<VideoQueueJobPayload>('ada-video-studio', {
  connection: redis,
  defaultJobOptions: {
    attempts: 5,
    backoff: { type: 'exponential', delay: 2000 },
    removeOnComplete: { age: 86400, count: 1000 },
    removeOnFail: { age: 604800, count: 5000 }
  }
});

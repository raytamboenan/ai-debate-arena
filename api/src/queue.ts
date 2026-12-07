import IORedis from 'ioredis';
import { Queue } from 'bullmq';
import { config } from './config.js';

export const redis = new IORedis(config.redisUrl, {
  maxRetriesPerRequest: null,
  enableReadyCheck: true
});

export type CleanupJobPayload = {
  projectId: string;
  ownerId: string;
  renderJobId: string;
};

export const videoQueue = new Queue<CleanupJobPayload>('ada-video-studio', {
  connection: redis,
  defaultJobOptions: {
    attempts: 5,
    backoff: { type: 'exponential', delay: 2000 },
    removeOnComplete: { age: 86400, count: 1000 },
    removeOnFail: { age: 604800, count: 5000 }
  }
});

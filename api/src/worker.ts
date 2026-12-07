import { Worker, type Job } from 'bullmq';
import IORedis from 'ioredis';
import { config } from './config.js';
import { pool } from './db.js';
import type { CleanupJobPayload } from './queue.js';
import { PrivateObjectStorage } from './storage.js';
import { StudioService } from './services.js';

const connection = new IORedis(config.redisUrl, {
  maxRetriesPerRequest: null,
  enableReadyCheck: true
});
const storage = new PrivateObjectStorage();
const service = new StudioService(pool, null as never, connection, storage);

const worker = new Worker<CleanupJobPayload>(
  'ada-video-studio',
  async (job: Job<CleanupJobPayload>) => {
    if (job.name !== 'delete-project-assets') {
      throw new Error('Unsupported Phase 2 queue job: ' + job.name);
    }
    await service.processProjectCleanup(job.data);
    return { deleted: true };
  },
  {
    connection,
    concurrency: 2,
    lockDuration: 300000
  }
);

worker.on('completed', (job) => {
  console.info('Video Studio maintenance job completed', { jobId: job.id, name: job.name });
});

worker.on('failed', async (job, error) => {
  console.error('Video Studio maintenance job failed', { jobId: job?.id, error: error.message });
  if (!job) return;
  try {
    await service.markCleanupFailure(
      job.data.renderJobId,
      error,
      job.attemptsMade,
      Number(job.opts.attempts || 1)
    );
  } catch (markError) {
    console.error('Unable to persist queue failure state', markError);
  }
});

async function shutdown(signal: string) {
  console.info('Shutting down Video Studio worker', { signal });
  await worker.close();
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

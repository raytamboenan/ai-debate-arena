import { config } from './config.js';
import { pool } from './db.js';
import { redis, videoQueue } from './queue.js';
import { PrivateObjectStorage } from './storage.js';
import { StudioService } from './services.js';
import { buildApp } from './app.js';

async function main() {
  const storage = new PrivateObjectStorage();
  const service = new StudioService(pool, videoQueue, redis, storage);
  const app = await buildApp({ config, service });

  app.addHook('onClose', async () => {
    await videoQueue.close();
    await redis.quit();
    await storage.close();
    await pool.end();
  });

  const shutdown = async (signal: string) => {
    app.log.info({ signal }, 'Shutting down Video Studio API');
    await app.close();
    process.exit(0);
  };

  process.once('SIGINT', () => void shutdown('SIGINT'));
  process.once('SIGTERM', () => void shutdown('SIGTERM'));

  await app.listen({ host: config.host, port: config.port });
  app.log.info({ host: config.host, port: config.port }, 'Video Studio API is listening');
}

main().catch((error: unknown) => {
  console.error('Video Studio API failed to start', error);
  process.exit(1);
});

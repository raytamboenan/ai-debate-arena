import { config } from './config.js';
import { pool } from './db.js';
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
import { buildApp } from './app.js';

async function main() {
  const storage = new PrivateObjectStorage();
  const service = new StudioService(pool, videoQueue, redis, storage);
  const evaluationService = new ResponseEvaluationService(
    pool,
    videoQueue,
    config.judgeProfiles,
    new OpenAICompatibleJudgeProvider(config.judgeTimeoutMs),
    { maxBatchCostUsd: config.judgeMaxBatchCostUsd, dailyBudgetUsd: config.judgeDailyBudgetUsd }
  );
  const aiDebateService = new AIDebateService(
    pool,
    aiDebateQueue,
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
  const app = await buildApp({ config, service, evaluationService, aiDebateService, mediaService, renderService });

  app.addHook('onClose', async () => {
    await videoQueue.close();
    await aiDebateQueue.close();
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

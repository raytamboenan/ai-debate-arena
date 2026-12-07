ALTER TABLE render_jobs
  DROP CONSTRAINT IF EXISTS render_jobs_job_type_check;

ALTER TABLE render_jobs
  ADD CONSTRAINT render_jobs_job_type_check
  CHECK (job_type IN ('preview', 'render', 'asset_cleanup', 'media_generation'));

CREATE TABLE IF NOT EXISTS media_generation_requests (
  job_id UUID PRIMARY KEY REFERENCES render_jobs(job_id) ON DELETE CASCADE,
  owner_id TEXT NOT NULL REFERENCES app_users(user_id) ON DELETE CASCADE,
  role TEXT NOT NULL CHECK (role IN ('A', 'B', 'moderator')),
  turn_id TEXT,
  moderator_script TEXT CHECK (moderator_script IN ('opening', 'transition', 'closing')),
  voice_id TEXT NOT NULL,
  avatar_id TEXT,
  speaking_rate NUMERIC(4, 2) NOT NULL DEFAULT 1.0 CHECK (speaking_rate BETWEEN 0.7 AND 1.3),
  source_text_hash CHAR(64) NOT NULL,
  audio_cache_key CHAR(64) NOT NULL,
  avatar_cache_key CHAR(64),
  estimated_tts_cost_usd NUMERIC(14, 6) NOT NULL CHECK (estimated_tts_cost_usd >= 0),
  estimated_avatar_cost_usd NUMERIC(14, 6) NOT NULL DEFAULT 0 CHECK (estimated_avatar_cost_usd >= 0),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CHECK (
    (role = 'moderator' AND turn_id IS NULL AND moderator_script IS NOT NULL AND avatar_id IS NULL AND avatar_cache_key IS NULL)
    OR
    (role IN ('A', 'B') AND turn_id IS NOT NULL AND moderator_script IS NULL AND avatar_id IS NOT NULL AND avatar_cache_key IS NOT NULL)
  )
);

CREATE INDEX IF NOT EXISTS idx_media_generation_requests_owner_created
  ON media_generation_requests (owner_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_media_assets_audio_cache
  ON media_assets (owner_id, project_id, (metadata->>'audioCacheKey'))
  WHERE status = 'uploaded' AND kind = 'voice_audio';

CREATE INDEX IF NOT EXISTS idx_media_assets_avatar_cache
  ON media_assets (owner_id, project_id, (metadata->>'avatarCacheKey'))
  WHERE status = 'uploaded' AND kind = 'avatar_video';

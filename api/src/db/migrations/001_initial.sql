CREATE TABLE IF NOT EXISTS app_users (
  user_id TEXT PRIMARY KEY,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS video_projects (
  project_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id TEXT NOT NULL REFERENCES app_users(user_id) ON DELETE CASCADE,
  match_id TEXT NOT NULL,
  match_snapshot_hash CHAR(64) NOT NULL,
  schema_version INTEGER NOT NULL CHECK (schema_version > 0),
  status TEXT NOT NULL DEFAULT 'draft'
    CHECK (status IN ('draft', 'preflight', 'preparing_assets', 'generating_voice', 'generating_avatar', 'composing', 'rendering', 'quality_check', 'completed', 'failed', 'cancelled', 'needs_attention', 'deleting')),
  idempotency_key TEXT NOT NULL,
  config JSONB NOT NULL DEFAULT '{}'::jsonb,
  scene_plan JSONB NOT NULL DEFAULT '[]'::jsonb,
  scene_overrides JSONB NOT NULL DEFAULT '{}'::jsonb,
  preview_state TEXT NOT NULL DEFAULT 'not-generated',
  render_job_id UUID,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (owner_id, idempotency_key)
);

CREATE INDEX IF NOT EXISTS idx_video_projects_owner_updated
  ON video_projects (owner_id, updated_at DESC);

CREATE INDEX IF NOT EXISTS idx_video_projects_match
  ON video_projects (owner_id, match_id);

CREATE TABLE IF NOT EXISTS match_snapshots (
  project_id UUID PRIMARY KEY REFERENCES video_projects(project_id) ON DELETE CASCADE,
  owner_id TEXT NOT NULL REFERENCES app_users(user_id) ON DELETE CASCADE,
  match_id TEXT NOT NULL,
  snapshot_hash CHAR(64) NOT NULL,
  snapshot JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_match_snapshots_owner_match
  ON match_snapshots (owner_id, match_id);

CREATE TABLE IF NOT EXISTS media_assets (
  asset_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id UUID NOT NULL REFERENCES video_projects(project_id) ON DELETE CASCADE,
  owner_id TEXT NOT NULL REFERENCES app_users(user_id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('avatar_video', 'voice_audio', 'caption_file', 'thumbnail', 'render_output', 'other')),
  status TEXT NOT NULL DEFAULT 'pending_upload'
    CHECK (status IN ('pending_upload', 'uploaded', 'failed')),
  object_key TEXT NOT NULL UNIQUE,
  original_filename TEXT NOT NULL,
  content_type TEXT NOT NULL,
  size_bytes BIGINT NOT NULL CHECK (size_bytes > 0),
  sha256 CHAR(64),
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_media_assets_project_owner
  ON media_assets (project_id, owner_id);

CREATE TABLE IF NOT EXISTS render_jobs (
  job_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id UUID REFERENCES video_projects(project_id) ON DELETE SET NULL,
  owner_id TEXT NOT NULL REFERENCES app_users(user_id) ON DELETE CASCADE,
  job_type TEXT NOT NULL CHECK (job_type IN ('preview', 'render', 'asset_cleanup')),
  status TEXT NOT NULL DEFAULT 'queued'
    CHECK (status IN ('queued', 'running', 'completed', 'failed', 'cancelled', 'needs_attention')),
  stage TEXT NOT NULL DEFAULT 'queued',
  progress SMALLINT NOT NULL DEFAULT 0 CHECK (progress BETWEEN 0 AND 100),
  idempotency_key TEXT NOT NULL,
  queue_job_id TEXT,
  attempt_count INTEGER NOT NULL DEFAULT 0,
  error_code TEXT,
  error_message TEXT,
  result JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  started_at TIMESTAMPTZ,
  completed_at TIMESTAMPTZ,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (owner_id, idempotency_key)
);

CREATE INDEX IF NOT EXISTS idx_render_jobs_owner_created
  ON render_jobs (owner_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_render_jobs_project
  ON render_jobs (project_id);

CREATE TABLE IF NOT EXISTS provider_usage (
  usage_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id TEXT NOT NULL REFERENCES app_users(user_id) ON DELETE CASCADE,
  project_id UUID REFERENCES video_projects(project_id) ON DELETE SET NULL,
  job_id UUID REFERENCES render_jobs(job_id) ON DELETE SET NULL,
  provider TEXT NOT NULL,
  model TEXT,
  operation TEXT NOT NULL,
  request_id TEXT,
  asset_hash CHAR(64),
  estimated_cost NUMERIC(14, 6),
  actual_cost NUMERIC(14, 6),
  currency CHAR(3) NOT NULL DEFAULT 'USD',
  status TEXT NOT NULL DEFAULT 'recorded'
    CHECK (status IN ('estimated', 'recorded', 'failed', 'refunded')),
  error_message TEXT,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_provider_usage_owner_created
  ON provider_usage (owner_id, created_at DESC);

CREATE TABLE IF NOT EXISTS judge_evaluations (
  evaluation_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id TEXT NOT NULL REFERENCES app_users(user_id) ON DELETE CASCADE,
  match_id TEXT NOT NULL,
  turn_id TEXT NOT NULL,
  response_hash CHAR(64) NOT NULL,
  rubric_version TEXT NOT NULL,
  judge_id TEXT NOT NULL,
  provider TEXT NOT NULL,
  model TEXT NOT NULL,
  scores JSONB,
  total SMALLINT CHECK (total BETWEEN 0 AND 100),
  rationale TEXT,
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'completed', 'failed', 'unavailable')),
  error_message TEXT,
  completed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (owner_id, match_id, turn_id, response_hash, rubric_version, judge_id)
);

CREATE INDEX IF NOT EXISTS idx_judge_evaluations_turn
  ON judge_evaluations (owner_id, match_id, turn_id, created_at DESC);

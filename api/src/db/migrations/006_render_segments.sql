CREATE TABLE IF NOT EXISTS render_segments (
  segment_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  job_id UUID NOT NULL REFERENCES render_jobs(job_id) ON DELETE CASCADE,
  project_id UUID NOT NULL REFERENCES video_projects(project_id) ON DELETE CASCADE,
  owner_id TEXT NOT NULL REFERENCES app_users(user_id) ON DELETE CASCADE,
  segment_index INTEGER NOT NULL CHECK (segment_index >= 0),
  start_frame INTEGER NOT NULL CHECK (start_frame >= 0),
  end_frame INTEGER NOT NULL CHECK (end_frame >= start_frame),
  input_hash CHAR(64) NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'rendering', 'completed', 'failed')),
  video_object_key TEXT NOT NULL UNIQUE,
  audio_object_key TEXT NOT NULL UNIQUE,
  video_sha256 CHAR(64),
  audio_sha256 CHAR(64),
  video_size_bytes BIGINT,
  audio_size_bytes BIGINT,
  attempt_count INTEGER NOT NULL DEFAULT 0 CHECK (attempt_count >= 0),
  error_code TEXT,
  error_message TEXT,
  started_at TIMESTAMPTZ,
  completed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (job_id, segment_index),
  CHECK (
    (status = 'completed' AND video_sha256 IS NOT NULL AND audio_sha256 IS NOT NULL
      AND video_size_bytes > 0 AND audio_size_bytes > 0 AND completed_at IS NOT NULL)
    OR status <> 'completed'
  )
);

CREATE INDEX IF NOT EXISTS idx_render_segments_job_status
  ON render_segments (job_id, status, segment_index);

CREATE INDEX IF NOT EXISTS idx_render_segments_owner_project
  ON render_segments (owner_id, project_id, created_at DESC);

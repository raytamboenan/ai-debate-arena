CREATE TABLE IF NOT EXISTS render_job_events (
  event_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  job_id UUID NOT NULL REFERENCES render_jobs(job_id) ON DELETE CASCADE,
  owner_id TEXT NOT NULL REFERENCES app_users(user_id) ON DELETE CASCADE,
  event_type TEXT NOT NULL CHECK (event_type IN (
    'render_queued',
    'render_started',
    'segment_started',
    'segment_completed',
    'segment_reused',
    'segment_failed',
    'render_assembled',
    'quality_passed',
    'render_completed',
    'render_failed',
    'render_cancelled',
    'worker_stalled'
  )),
  severity TEXT NOT NULL DEFAULT 'info' CHECK (severity IN ('debug', 'info', 'warn', 'error')),
  message TEXT NOT NULL,
  details JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_render_job_events_job_created
  ON render_job_events (job_id, created_at, event_id);

CREATE INDEX IF NOT EXISTS idx_render_job_events_owner_created
  ON render_job_events (owner_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_render_job_events_type_created
  ON render_job_events (event_type, created_at DESC);

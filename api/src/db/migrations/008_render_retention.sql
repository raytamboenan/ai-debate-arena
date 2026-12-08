ALTER TABLE render_segments
  ADD COLUMN IF NOT EXISTS expires_at TIMESTAMPTZ NOT NULL DEFAULT (NOW() + INTERVAL '7 days');

CREATE INDEX IF NOT EXISTS idx_render_segments_expiry
  ON render_segments (expires_at, segment_id);

ALTER TABLE media_assets
  DROP CONSTRAINT IF EXISTS media_assets_kind_check;

ALTER TABLE media_assets
  ADD CONSTRAINT media_assets_kind_check
  CHECK (kind IN (
    'avatar_video',
    'voice_audio',
    'listener_reaction',
    'caption_file',
    'thumbnail',
    'render_output',
    'other'
  ));

CREATE INDEX IF NOT EXISTS idx_media_assets_listener_reaction
  ON media_assets (project_id, owner_id, (metadata->>'team'), (metadata->>'avatarId'), (metadata->>'expression'))
  WHERE status = 'uploaded' AND kind = 'listener_reaction';

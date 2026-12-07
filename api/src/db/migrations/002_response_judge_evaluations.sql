CREATE TABLE IF NOT EXISTS judge_evaluation_batches (
  batch_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id TEXT NOT NULL REFERENCES app_users(user_id) ON DELETE CASCADE,
  match_id TEXT NOT NULL,
  turn_id TEXT NOT NULL,
  response_hash CHAR(64) NOT NULL,
  rubric_version TEXT NOT NULL,
  judge_set_hash CHAR(64) NOT NULL,
  mode TEXT NOT NULL CHECK (mode IN ('automated', 'manual')),
  status TEXT NOT NULL DEFAULT 'queued'
    CHECK (status IN ('queued', 'running', 'completed', 'partial', 'failed', 'needs_manual')),
  idempotency_key TEXT NOT NULL,
  evaluation_context JSONB NOT NULL,
  estimated_cost_usd NUMERIC(14, 6) NOT NULL DEFAULT 0 CHECK (estimated_cost_usd >= 0),
  actual_cost_usd NUMERIC(14, 6),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (owner_id, idempotency_key),
  UNIQUE (owner_id, match_id, turn_id, response_hash, rubric_version, judge_set_hash, mode)
);

CREATE INDEX IF NOT EXISTS idx_judge_batches_owner_created
  ON judge_evaluation_batches (owner_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_judge_batches_turn
  ON judge_evaluation_batches (owner_id, match_id, turn_id, created_at DESC);

ALTER TABLE judge_evaluations
  ADD COLUMN IF NOT EXISTS batch_id UUID REFERENCES judge_evaluation_batches(batch_id) ON DELETE CASCADE;

ALTER TABLE judge_evaluations
  ADD COLUMN IF NOT EXISTS model_version TEXT NOT NULL DEFAULT 'legacy-v1';

ALTER TABLE judge_evaluations
  ADD COLUMN IF NOT EXISTS source TEXT NOT NULL DEFAULT 'ai';

ALTER TABLE judge_evaluations
  ADD COLUMN IF NOT EXISTS attempt_count INTEGER NOT NULL DEFAULT 0 CHECK (attempt_count >= 0);

ALTER TABLE judge_evaluations
  ADD COLUMN IF NOT EXISTS request_id TEXT;

ALTER TABLE judge_evaluations
  ADD COLUMN IF NOT EXISTS estimated_cost_usd NUMERIC(14, 6);

ALTER TABLE judge_evaluations
  ADD COLUMN IF NOT EXISTS actual_cost_usd NUMERIC(14, 6);

ALTER TABLE judge_evaluations
  DROP CONSTRAINT IF EXISTS judge_evaluations_status_check;

ALTER TABLE judge_evaluations
  ADD CONSTRAINT judge_evaluations_status_check
  CHECK (status IN ('pending', 'running', 'completed', 'failed', 'unavailable'));

ALTER TABLE judge_evaluations
  ADD CONSTRAINT judge_evaluations_source_check
  CHECK (source IN ('ai', 'manual'));

DO $$
DECLARE
  old_constraint TEXT;
BEGIN
  SELECT conname INTO old_constraint
  FROM pg_constraint
  WHERE conrelid = 'judge_evaluations'::regclass
    AND contype = 'u'
    AND pg_get_constraintdef(oid) = 'UNIQUE (owner_id, match_id, turn_id, response_hash, rubric_version, judge_id)'
  LIMIT 1;

  IF old_constraint IS NOT NULL THEN
    EXECUTE format('ALTER TABLE judge_evaluations DROP CONSTRAINT %I', old_constraint);
  END IF;
END $$;

ALTER TABLE judge_evaluations
  ADD CONSTRAINT judge_evaluations_cache_key_unique
  UNIQUE (owner_id, match_id, turn_id, response_hash, rubric_version, judge_id, model_version);

CREATE INDEX IF NOT EXISTS idx_judge_evaluations_batch
  ON judge_evaluations (batch_id, judge_id);

ALTER TABLE provider_usage
  ADD COLUMN IF NOT EXISTS evaluation_batch_id UUID REFERENCES judge_evaluation_batches(batch_id) ON DELETE SET NULL;

ALTER TABLE provider_usage
  ADD COLUMN IF NOT EXISTS evaluation_id UUID REFERENCES judge_evaluations(evaluation_id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_provider_usage_evaluation
  ON provider_usage (evaluation_id, created_at DESC);

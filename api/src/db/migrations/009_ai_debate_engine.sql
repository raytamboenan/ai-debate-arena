CREATE TABLE IF NOT EXISTS ai_debate_budget_guard (
  guard_id SMALLINT PRIMARY KEY CHECK (guard_id = 1)
);

INSERT INTO ai_debate_budget_guard (guard_id) VALUES (1) ON CONFLICT (guard_id) DO NOTHING;

CREATE TABLE IF NOT EXISTS ai_debate_matches (
  match_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id TEXT NOT NULL REFERENCES app_users(user_id) ON DELETE CASCADE,
  idempotency_key TEXT NOT NULL,
  request_hash CHAR(64) NOT NULL,
  topic TEXT NOT NULL CHECK (length(topic) BETWEEN 8 AND 500),
  additional_context TEXT NOT NULL DEFAULT '',
  language TEXT NOT NULL DEFAULT 'id' CHECK (language IN ('id', 'en')),
  team_a_side TEXT NOT NULL DEFAULT 'PRO' CHECK (team_a_side IN ('PRO', 'CONTRA')),
  team_a_profile JSONB NOT NULL,
  team_b_profile JSONB NOT NULL,
  moderator_profile JSONB NOT NULL,
  judge_profiles JSONB NOT NULL,
  min_rounds SMALLINT NOT NULL DEFAULT 5 CHECK (min_rounds = 5),
  max_rounds SMALLINT NOT NULL DEFAULT 10 CHECK (max_rounds BETWEEN 5 AND 10),
  current_round SMALLINT NOT NULL DEFAULT 0 CHECK (current_round BETWEEN 0 AND 10),
  status TEXT NOT NULL DEFAULT 'queued'
    CHECK (status IN ('queued', 'running', 'moderating', 'final_exchange', 'closing', 'judging', 'completed', 'failed', 'needs_attention', 'cancelled')),
  moderator_state JSONB NOT NULL DEFAULT '{}'::jsonb,
  final_verdict JSONB,
  estimated_max_cost_usd NUMERIC(14, 6) NOT NULL CHECK (estimated_max_cost_usd >= 0),
  estimated_cost_usd NUMERIC(14, 6) NOT NULL DEFAULT 0 CHECK (estimated_cost_usd >= 0),
  actual_cost_usd NUMERIC(14, 6),
  queue_job_id TEXT,
  error_code TEXT,
  error_message TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  started_at TIMESTAMPTZ,
  completed_at TIMESTAMPTZ,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (owner_id, idempotency_key)
);

CREATE INDEX IF NOT EXISTS idx_ai_debate_matches_owner_created
  ON ai_debate_matches (owner_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_ai_debate_matches_status
  ON ai_debate_matches (status, updated_at DESC);

ALTER TABLE provider_usage
  ADD COLUMN IF NOT EXISTS ai_debate_match_id UUID REFERENCES ai_debate_matches(match_id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_provider_usage_ai_debate_match
  ON provider_usage (ai_debate_match_id, created_at DESC);

CREATE TABLE IF NOT EXISTS ai_debate_provider_calls (
  call_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  match_id UUID NOT NULL REFERENCES ai_debate_matches(match_id) ON DELETE CASCADE,
  role TEXT NOT NULL CHECK (role IN ('team_a', 'team_b', 'moderator', 'final_judge')),
  role_id TEXT NOT NULL,
  round_number SMALLINT NOT NULL DEFAULT 0 CHECK (round_number BETWEEN 0 AND 11),
  stage TEXT NOT NULL,
  provider TEXT NOT NULL,
  model TEXT NOT NULL,
  model_version TEXT NOT NULL,
  estimated_cost_usd NUMERIC(14, 6) NOT NULL CHECK (estimated_cost_usd >= 0),
  actual_cost_usd NUMERIC(14, 6),
  prompt_tokens INTEGER CHECK (prompt_tokens IS NULL OR prompt_tokens >= 0),
  completion_tokens INTEGER CHECK (completion_tokens IS NULL OR completion_tokens >= 0),
  request_id TEXT,
  status TEXT NOT NULL DEFAULT 'running' CHECK (status IN ('running', 'completed', 'failed')),
  error_message TEXT,
  started_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  completed_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_ai_debate_provider_calls_match
  ON ai_debate_provider_calls (match_id, started_at);

CREATE INDEX IF NOT EXISTS idx_ai_debate_provider_calls_started_at
  ON ai_debate_provider_calls (started_at);

CREATE INDEX IF NOT EXISTS idx_ai_debate_matches_active_status
  ON ai_debate_matches (status) WHERE status IN ('queued', 'running', 'moderating', 'final_exchange', 'closing', 'judging');

CREATE TABLE IF NOT EXISTS ai_debate_turns (
  turn_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  match_id UUID NOT NULL REFERENCES ai_debate_matches(match_id) ON DELETE CASCADE,
  provider_call_id UUID REFERENCES ai_debate_provider_calls(call_id) ON DELETE SET NULL,
  sequence_number INTEGER NOT NULL CHECK (sequence_number > 0),
  round_number SMALLINT NOT NULL CHECK (round_number BETWEEN 1 AND 11),
  stage TEXT NOT NULL CHECK (stage IN ('opening', 'argument_rebuttal', 'final_exchange', 'closing')),
  team TEXT NOT NULL CHECK (team IN ('A', 'B')),
  speaker_name TEXT NOT NULL,
  side TEXT NOT NULL CHECK (side IN ('PRO', 'CONTRA')),
  response TEXT NOT NULL CHECK (length(response) BETWEEN 100 AND 12000),
  key_claims JSONB NOT NULL DEFAULT '[]'::jsonb,
  claims_requiring_verification JSONB NOT NULL DEFAULT '[]'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (match_id, sequence_number),
  UNIQUE (match_id, round_number, team, stage)
);

CREATE INDEX IF NOT EXISTS idx_ai_debate_turns_chronological
  ON ai_debate_turns (match_id, sequence_number);

CREATE TABLE IF NOT EXISTS ai_debate_round_reviews (
  review_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  match_id UUID NOT NULL REFERENCES ai_debate_matches(match_id) ON DELETE CASCADE,
  provider_call_id UUID REFERENCES ai_debate_provider_calls(call_id) ON DELETE SET NULL,
  round_number SMALLINT NOT NULL CHECK (round_number BETWEEN 1 AND 10),
  model_decision TEXT NOT NULL CHECK (model_decision IN ('CONTINUE', 'FINAL_EXCHANGE', 'CLOSE')),
  effective_decision TEXT NOT NULL CHECK (effective_decision IN ('CONTINUE', 'FINAL_EXCHANGE', 'CLOSE')),
  rationale TEXT NOT NULL,
  unresolved_arguments JSONB NOT NULL DEFAULT '[]'::jsonb,
  next_round_focus TEXT NOT NULL DEFAULT '',
  repetition_notes TEXT NOT NULL DEFAULT '',
  decision_overridden BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (match_id, round_number)
);

CREATE TABLE IF NOT EXISTS ai_debate_final_judges (
  evaluation_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  match_id UUID NOT NULL REFERENCES ai_debate_matches(match_id) ON DELETE CASCADE,
  provider_call_id UUID REFERENCES ai_debate_provider_calls(call_id) ON DELETE SET NULL,
  judge_id TEXT NOT NULL,
  provider TEXT NOT NULL,
  model TEXT NOT NULL,
  model_version TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'running', 'completed', 'failed')),
  scores JSONB,
  total_a NUMERIC(6, 2) CHECK (total_a IS NULL OR total_a BETWEEN 0 AND 100),
  total_b NUMERIC(6, 2) CHECK (total_b IS NULL OR total_b BETWEEN 0 AND 100),
  rationale TEXT,
  key_reasons JSONB NOT NULL DEFAULT '[]'::jsonb,
  error_message TEXT,
  attempt_count INTEGER NOT NULL DEFAULT 0 CHECK (attempt_count >= 0),
  completed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (match_id, judge_id)
);

CREATE INDEX IF NOT EXISTS idx_ai_debate_final_judges_match
  ON ai_debate_final_judges (match_id, judge_id);

CREATE TABLE IF NOT EXISTS ai_debate_events (
  event_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  match_id UUID NOT NULL REFERENCES ai_debate_matches(match_id) ON DELETE CASCADE,
  event_type TEXT NOT NULL,
  payload JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_ai_debate_events_match
  ON ai_debate_events (match_id, created_at);

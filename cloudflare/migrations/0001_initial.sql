PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS ai_debate_matches (
  match_id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL,
  idempotency_key TEXT NOT NULL,
  request_hash TEXT NOT NULL,
  topic TEXT NOT NULL CHECK (length(topic) BETWEEN 8 AND 500),
  additional_context TEXT NOT NULL DEFAULT '',
  language TEXT NOT NULL DEFAULT 'id' CHECK (language IN ('id', 'en')),
  team_a_side TEXT NOT NULL DEFAULT 'PRO' CHECK (team_a_side IN ('PRO', 'CONTRA')),
  min_rounds INTEGER NOT NULL DEFAULT 5 CHECK (min_rounds = 5),
  max_rounds INTEGER NOT NULL DEFAULT 10 CHECK (max_rounds BETWEEN 5 AND 10),
  current_round INTEGER NOT NULL DEFAULT 0 CHECK (current_round BETWEEN 0 AND 10),
  status TEXT NOT NULL DEFAULT 'queued'
    CHECK (status IN ('queued', 'running', 'moderating', 'final_exchange', 'closing', 'judging', 'completed', 'failed', 'needs_attention', 'cancelled')),
  final_verdict_json TEXT,
  estimated_max_cost_usd REAL NOT NULL DEFAULT 0 CHECK (estimated_max_cost_usd >= 0),
  actual_cost_usd REAL NOT NULL DEFAULT 0 CHECK (actual_cost_usd >= 0),
  error_code TEXT,
  error_message TEXT,
  retry_count INTEGER NOT NULL DEFAULT 0 CHECK (retry_count BETWEEN 0 AND 2),
  created_at TEXT NOT NULL,
  started_at TEXT,
  completed_at TEXT,
  updated_at TEXT NOT NULL,
  UNIQUE (owner_id, idempotency_key)
);

CREATE INDEX IF NOT EXISTS idx_ai_debate_matches_owner_created
  ON ai_debate_matches (owner_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_ai_debate_matches_status
  ON ai_debate_matches (status, updated_at DESC);

CREATE TABLE IF NOT EXISTS ai_debate_turns (
  turn_id TEXT PRIMARY KEY,
  match_id TEXT NOT NULL REFERENCES ai_debate_matches(match_id) ON DELETE CASCADE,
  sequence_number INTEGER NOT NULL CHECK (sequence_number > 0),
  round_number INTEGER NOT NULL CHECK (round_number BETWEEN 1 AND 11),
  stage TEXT NOT NULL CHECK (stage IN ('opening', 'argument_rebuttal', 'final_exchange', 'closing')),
  team TEXT NOT NULL CHECK (team IN ('A', 'B')),
  speaker_name TEXT NOT NULL,
  side TEXT NOT NULL CHECK (side IN ('PRO', 'CONTRA')),
  response TEXT NOT NULL CHECK (length(response) BETWEEN 80 AND 12000),
  claims_requiring_verification_json TEXT NOT NULL DEFAULT '[]',
  created_at TEXT NOT NULL,
  UNIQUE (match_id, sequence_number),
  UNIQUE (match_id, round_number, team, stage)
);

CREATE INDEX IF NOT EXISTS idx_ai_debate_turns_chronological
  ON ai_debate_turns (match_id, sequence_number);

CREATE TABLE IF NOT EXISTS ai_debate_round_reviews (
  review_id TEXT PRIMARY KEY,
  match_id TEXT NOT NULL REFERENCES ai_debate_matches(match_id) ON DELETE CASCADE,
  round_number INTEGER NOT NULL CHECK (round_number BETWEEN 1 AND 10),
  model_decision TEXT NOT NULL CHECK (model_decision IN ('CONTINUE', 'FINAL_EXCHANGE', 'CLOSE')),
  effective_decision TEXT NOT NULL CHECK (effective_decision IN ('CONTINUE', 'FINAL_EXCHANGE', 'CLOSE')),
  rationale TEXT NOT NULL,
  unresolved_arguments_json TEXT NOT NULL DEFAULT '[]',
  next_round_focus TEXT NOT NULL DEFAULT '',
  repetition_notes TEXT NOT NULL DEFAULT '',
  decision_overridden INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  UNIQUE (match_id, round_number)
);

CREATE TABLE IF NOT EXISTS ai_debate_final_judges (
  evaluation_id TEXT PRIMARY KEY,
  match_id TEXT NOT NULL REFERENCES ai_debate_matches(match_id) ON DELETE CASCADE,
  judge_id TEXT NOT NULL,
  model TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'running', 'completed', 'failed')),
  scores_json TEXT,
  total_a REAL,
  total_b REAL,
  rationale TEXT,
  key_reasons_json TEXT NOT NULL DEFAULT '[]',
  error_message TEXT,
  attempt_count INTEGER NOT NULL DEFAULT 0,
  completed_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (match_id, judge_id)
);

CREATE INDEX IF NOT EXISTS idx_ai_debate_final_judges_match
  ON ai_debate_final_judges (match_id, judge_id);

CREATE TABLE IF NOT EXISTS ai_debate_events (
  event_id TEXT PRIMARY KEY,
  match_id TEXT NOT NULL REFERENCES ai_debate_matches(match_id) ON DELETE CASCADE,
  event_type TEXT NOT NULL,
  payload_json TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_ai_debate_events_match
  ON ai_debate_events (match_id, created_at);

CREATE TABLE IF NOT EXISTS session_rate_limits (
  ip_hash TEXT NOT NULL,
  day_utc TEXT NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (ip_hash, day_utc)
);

CREATE TABLE IF NOT EXISTS owner_daily_usage (
  owner_id TEXT NOT NULL,
  day_utc TEXT NOT NULL,
  matches_started INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (owner_id, day_utc)
);

CREATE TABLE IF NOT EXISTS global_daily_usage (
  day_utc TEXT PRIMARY KEY,
  matches_started INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS r2_archive_usage (
  id TEXT PRIMARY KEY CHECK (id = 'global'),
  reserved_bytes INTEGER NOT NULL DEFAULT 0 CHECK (reserved_bytes >= 0),
  stored_bytes INTEGER NOT NULL DEFAULT 0 CHECK (stored_bytes >= 0),
  object_count INTEGER NOT NULL DEFAULT 0 CHECK (object_count >= 0),
  updated_at TEXT NOT NULL
);

INSERT OR IGNORE INTO r2_archive_usage (id, reserved_bytes, stored_bytes, object_count, updated_at)
VALUES ('global', 0, 0, 0, CURRENT_TIMESTAMP);

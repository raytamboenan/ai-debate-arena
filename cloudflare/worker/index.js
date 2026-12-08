const COOKIE_NAME = "ada_session";
const DEFAULT_MODEL = "@cf/google/gemma-4-26b-a4b-it";
const MIN_ROUNDS = 5;
const DEFAULT_MAX_ROUNDS = 10;
const JUDGE_IDS = [
  "logic-specialist",
  "evidence-specialist",
  "rebuttal-specialist",
  "strategy-specialist",
  "clarity-specialist"
];
const RUBRIC_KEYS = ["logic", "evidence", "rebuttal", "depth", "clarity"];

class HttpError extends Error {
  constructor(status, code, message) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

function nowIso() {
  return new Date().toISOString();
}

function utcDay() {
  return new Date().toISOString().slice(0, 10);
}

function parseJson(value, fallback) {
  if (typeof value !== "string" || !value) return fallback;
  try {
    return JSON.parse(value);
  } catch {
    return fallback;
  }
}

function toBase64Url(bytes) {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function fromBase64Url(value) {
  const base64 = value.replace(/-/g, "+").replace(/_/g, "/");
  const padded = base64 + "=".repeat((4 - (base64.length % 4)) % 4);
  const binary = atob(padded);
  return Uint8Array.from(binary, (char) => char.charCodeAt(0));
}

async function sha256Hex(value) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return Array.from(new Uint8Array(digest)).map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

async function hmacKey(secret) {
  return crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign", "verify"]
  );
}

async function signSession(ownerId, secret, ttlSeconds) {
  const payload = {
    sub: ownerId,
    iat: Math.floor(Date.now() / 1000),
    exp: Math.floor(Date.now() / 1000) + ttlSeconds
  };
  const encoded = toBase64Url(new TextEncoder().encode(JSON.stringify(payload)));
  const key = await hmacKey(secret);
  const signature = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(encoded));
  return encoded + "." + toBase64Url(new Uint8Array(signature));
}

async function verifySessionToken(token, secret) {
  if (!token || !secret) return null;
  const parts = token.split(".");
  if (parts.length !== 2) return null;
  try {
    const key = await hmacKey(secret);
    const valid = await crypto.subtle.verify(
      "HMAC",
      key,
      fromBase64Url(parts[1]),
      new TextEncoder().encode(parts[0])
    );
    if (!valid) return null;
    const payload = JSON.parse(new TextDecoder().decode(fromBase64Url(parts[0])));
    if (!payload.sub || !Number.isFinite(payload.exp) || payload.exp <= Math.floor(Date.now() / 1000)) return null;
    return payload;
  } catch {
    return null;
  }
}

function readCookie(request, name) {
  const header = request.headers.get("Cookie") || "";
  const entry = header.split(";").map((item) => item.trim()).find((item) => item.startsWith(name + "="));
  return entry ? entry.slice(name.length + 1) : "";
}

async function ownerFromRequest(request, env) {
  const token = readCookie(request, COOKIE_NAME);
  const payload = await verifySessionToken(token, env.SESSION_SIGNING_SECRET);
  if (!payload) throw new HttpError(401, "SESSION_REQUIRED", "Sesi tamu tidak tersedia. Silakan aktifkan sesi kembali.");
  return payload.sub;
}

function baseHeaders(request, env) {
  const headers = new Headers({
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff"
  });
  const origin = request.headers.get("Origin");
  if (origin && origin === env.FRONTEND_ORIGIN) {
    headers.set("Access-Control-Allow-Origin", origin);
    headers.set("Access-Control-Allow-Credentials", "true");
    headers.set("Vary", "Origin");
  }
  return headers;
}

function jsonResponse(request, env, body, status = 200, extraHeaders = {}) {
  const headers = baseHeaders(request, env);
  for (const [key, value] of Object.entries(extraHeaders)) headers.set(key, value);
  return new Response(JSON.stringify(body), { status, headers });
}

function assertAllowedOrigin(request, env) {
  const origin = request.headers.get("Origin");
  if (!origin || origin !== env.FRONTEND_ORIGIN) {
    throw new HttpError(403, "ORIGIN_NOT_ALLOWED", "Origin website tidak diizinkan.");
  }
}

function parseBody(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new HttpError(400, "INVALID_BODY", "Body JSON tidak valid.");
  }
  return value;
}

function maxRounds(env) {
  const value = Number(env.MAX_ROUNDS || DEFAULT_MAX_ROUNDS);
  return Number.isInteger(value) ? Math.min(10, Math.max(MIN_ROUNDS, value)) : DEFAULT_MAX_ROUNDS;
}

function engineConfiguration(env) {
  const model = env.AI_MODEL || DEFAULT_MODEL;
  const reasons = [];
  if (env.AI_ENABLED !== "true") reasons.push("AI_ENABLED belum diaktifkan.");
  if (!env.AI || typeof env.AI.run !== "function") reasons.push("Workers AI binding belum tersedia.");
  if (!env.DEBATE_QUEUE || typeof env.DEBATE_QUEUE.send !== "function") reasons.push("Cloudflare Queue belum tersedia.");
  if (!env.SESSION_SIGNING_SECRET) reasons.push("SESSION_SIGNING_SECRET belum dikonfigurasi.");
  const enabled = reasons.length === 0;
  return {
    enabled,
    provider: "cloudflare-workers-ai",
    providerMode: "free-tier-capped",
    model,
    agents: enabled ? {
      teamA: { model, provider: "Cloudflare Workers AI", role: "AI Debater Team A" },
      teamB: { model, provider: "Cloudflare Workers AI", role: "AI Debater Team B" },
      moderator: { model, provider: "Cloudflare Workers AI", role: "AI Moderator" }
    } : {},
    finalJudgeCount: enabled ? 5 : 0,
    minRounds: MIN_ROUNDS,
    maxRounds: maxRounds(env),
    estimatedMaxCostUsd: 0,
    maxMatchCostUsd: 0,
    dailyBudgetUsd: 0,
    dailyMatchLimit: Number(env.AI_DAILY_MATCH_LIMIT || 2),
    reasons
  };
}

async function createGuestSession(request, env) {
  assertAllowedOrigin(request, env);
  if (!env.SESSION_SIGNING_SECRET) {
    throw new HttpError(503, "SESSION_SECRET_MISSING", "Backend belum menyelesaikan konfigurasi sesi.");
  }

  const existing = await verifySessionToken(readCookie(request, COOKIE_NAME), env.SESSION_SIGNING_SECRET);
  if (existing) {
    return jsonResponse(request, env, {
      ok: true,
      mode: "guest",
      expiresAt: new Date(existing.exp * 1000).toISOString()
    });
  }

  const ip = request.headers.get("CF-Connecting-IP") || "unknown";
  const ipHash = await sha256Hex(ip + ":" + env.SESSION_SIGNING_SECRET);
  const day = utcDay();
  const rate = await env.DB.prepare(
    "INSERT INTO session_rate_limits (ip_hash, day_utc, attempts) VALUES (?, ?, 1) " +
    "ON CONFLICT(ip_hash, day_utc) DO UPDATE SET attempts = attempts + 1 WHERE attempts < 10 " +
    "RETURNING attempts"
  ).bind(ipHash, day).first();

  if (!rate) throw new HttpError(429, "SESSION_RATE_LIMIT", "Batas pembuatan sesi harian tercapai. Coba lagi besok.");

  const ttl = Math.min(86400, Math.max(3600, Number(env.SESSION_TTL_SECONDS || 43200)));
  const ownerId = crypto.randomUUID();
  const token = await signSession(ownerId, env.SESSION_SIGNING_SECRET, ttl);
  const cookie = COOKIE_NAME + "=" + token + "; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=" + ttl;

  return jsonResponse(request, env, {
    ok: true,
    mode: "guest",
    expiresAt: new Date((Math.floor(Date.now() / 1000) + ttl) * 1000).toISOString()
  }, 200, { "Set-Cookie": cookie });
}

async function clearGuestSession(request, env) {
  assertAllowedOrigin(request, env);
  return jsonResponse(request, env, { ok: true }, 200, {
    "Set-Cookie": COOKIE_NAME + "=; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=0"
  });
}

async function healthReady(request, env) {
  const checks = {
    database: false,
    schema: false,
    queue: Boolean(env.DEBATE_QUEUE && typeof env.DEBATE_QUEUE.send === "function"),
    ai: Boolean(env.AI && typeof env.AI.run === "function"),
    storage: Boolean(env.ASSETS && typeof env.ASSETS.put === "function"),
    sessionSecret: Boolean(env.SESSION_SIGNING_SECRET)
  };
  try {
    await env.DB.prepare("SELECT 1 AS ok").first();
    checks.database = true;
    const schema = await env.DB.prepare(
      "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'ai_debate_matches'"
    ).first();
    checks.schema = Boolean(schema);
  } catch {
    checks.database = false;
    checks.schema = false;
  }
  const ready = checks.database && checks.schema && checks.queue && checks.ai && checks.storage && checks.sessionSecret;
  return jsonResponse(request, env, {
    status: ready ? "ready" : "not_ready",
    service: "ada-cloudflare-ai-debate",
    checks,
    aiEnabled: engineConfiguration(env).enabled
  }, ready ? 200 : 503);
}

function buildMatchSnapshot(row, turnRows, reviewRows, judgeRows) {
  return {
    matchId: row.match_id,
    topic: row.topic,
    context: row.additional_context,
    language: row.language,
    teamASide: row.team_a_side,
    teamBSide: row.team_a_side === "PRO" ? "CONTRA" : "PRO",
    minRounds: row.min_rounds,
    maxRounds: row.max_rounds,
    currentRound: row.current_round,
    status: row.status,
    estimatedMaxCostUsd: row.estimated_max_cost_usd,
    estimatedCostUsd: 0,
    actualCostUsd: row.actual_cost_usd,
    errorCode: row.error_code,
    errorMessage: row.error_message,
    error: row.error_message,
    createdAt: row.created_at,
    startedAt: row.started_at,
    completedAt: row.completed_at,
    finalVerdict: parseJson(row.final_verdict_json, null),
    turns: turnRows.map((turn) => ({
      turnId: turn.turn_id,
      round: turn.round_number,
      stage: turn.stage,
      team: turn.team,
      speakerName: turn.speaker_name,
      side: turn.side,
      response: turn.response,
      claimsRequiringVerification: parseJson(turn.claims_requiring_verification_json, []),
      createdAt: turn.created_at
    })),
    roundReviews: reviewRows.map((review) => ({
      round: review.round_number,
      modelDecision: review.model_decision,
      effectiveDecision: review.effective_decision,
      rationale: review.rationale,
      unresolvedArguments: parseJson(review.unresolved_arguments_json, []),
      nextRoundFocus: review.next_round_focus,
      repetitionNotes: review.repetition_notes,
      decisionOverridden: Boolean(review.decision_overridden),
      createdAt: review.created_at
    })),
    judges: judgeRows.map((judge) => ({
      judgeId: judge.judge_id,
      model: judge.model,
      status: judge.status,
      scores: parseJson(judge.scores_json, null),
      totalA: judge.total_a,
      totalB: judge.total_b,
      rationale: judge.rationale,
      keyReasons: parseJson(judge.key_reasons_json, []),
      error: judge.error_message,
      completedAt: judge.completed_at
    }))
  };
}

async function getMatchSnapshot(env, ownerId, matchId) {
  const row = await env.DB.prepare(
    "SELECT * FROM ai_debate_matches WHERE match_id = ? AND owner_id = ?"
  ).bind(matchId, ownerId).first();
  if (!row) throw new HttpError(404, "MATCH_NOT_FOUND", "Pertandingan tidak ditemukan.");

  const [turnResult, reviewResult, judgeResult] = await env.DB.batch([
    env.DB.prepare("SELECT * FROM ai_debate_turns WHERE match_id = ? ORDER BY sequence_number ASC").bind(matchId),
    env.DB.prepare("SELECT * FROM ai_debate_round_reviews WHERE match_id = ? ORDER BY round_number ASC").bind(matchId),
    env.DB.prepare("SELECT * FROM ai_debate_final_judges WHERE match_id = ? ORDER BY CASE judge_id WHEN 'logic-specialist' THEN 1 WHEN 'evidence-specialist' THEN 2 WHEN 'rebuttal-specialist' THEN 3 WHEN 'strategy-specialist' THEN 4 WHEN 'clarity-specialist' THEN 5 ELSE 6 END").bind(matchId)
  ]);
  return buildMatchSnapshot(row, turnResult.results || [], reviewResult.results || [], judgeResult.results || []);
}

async function listMatches(env, ownerId, limit) {
  const safeLimit = Math.min(50, Math.max(1, Number(limit) || 20));
  const result = await env.DB.prepare(
    "SELECT match_id, topic, status, current_round, max_rounds, created_at, final_verdict_json " +
    "FROM ai_debate_matches WHERE owner_id = ? ORDER BY created_at DESC LIMIT ?"
  ).bind(ownerId, safeLimit).all();
  return {
    matches: (result.results || []).map((row) => ({
      matchId: row.match_id,
      topic: row.topic,
      status: row.status,
      currentRound: row.current_round,
      maxRounds: row.max_rounds,
      createdAt: row.created_at,
      finalVerdict: parseJson(row.final_verdict_json, null)
    }))
  };
}

async function createMatch(request, env, ownerId) {
  assertAllowedOrigin(request, env);
  const configuration = engineConfiguration(env);
  if (!configuration.enabled) {
    throw new HttpError(503, "AI_ENGINE_NOT_READY", configuration.reasons.join(" "));
  }

  const input = parseBody(await request.json());
  const topic = String(input.topic || "").trim();
  const context = String(input.context || "").trim();
  const language = input.language === "en" ? "en" : "id";
  const teamASide = input.teamASide === "CONTRA" ? "CONTRA" : "PRO";
  if (topic.length < 8 || topic.length > 500) {
    throw new HttpError(400, "INVALID_TOPIC", "Topik debat harus berisi 8 sampai 500 karakter.");
  }
  if (context.length > 3000) {
    throw new HttpError(400, "INVALID_CONTEXT", "Konteks tambahan maksimal 3.000 karakter.");
  }

  const idempotencyKey = request.headers.get("Idempotency-Key") || "";
  if (idempotencyKey.length < 8 || idempotencyKey.length > 128) {
    throw new HttpError(400, "IDEMPOTENCY_KEY_REQUIRED", "Idempotency-Key wajib berisi 8 sampai 128 karakter.");
  }

  const existing = await env.DB.prepare(
    "SELECT match_id FROM ai_debate_matches WHERE owner_id = ? AND idempotency_key = ?"
  ).bind(ownerId, idempotencyKey).first();
  if (existing) return { match: await getMatchSnapshot(env, ownerId, existing.match_id) };

  const day = utcDay();
  const ownerLimit = await env.DB.prepare(
    "INSERT INTO owner_daily_usage (owner_id, day_utc, matches_started) VALUES (?, ?, 1) " +
    "ON CONFLICT(owner_id, day_utc) DO UPDATE SET matches_started = matches_started + 1 " +
    "WHERE matches_started < 2 RETURNING matches_started"
  ).bind(ownerId, day).first();
  if (!ownerLimit) throw new HttpError(429, "OWNER_DAILY_LIMIT", "Sesi ini sudah mencapai batas dua pertandingan per hari.");

  const globalLimit = Math.max(1, Math.min(5, Number(env.AI_DAILY_MATCH_LIMIT || 2)));
  const globalUsage = await env.DB.prepare(
    "INSERT INTO global_daily_usage (day_utc, matches_started) VALUES (?, 1) " +
    "ON CONFLICT(day_utc) DO UPDATE SET matches_started = matches_started + 1 " +
    "WHERE matches_started < ? RETURNING matches_started"
  ).bind(day, globalLimit).first();
  if (!globalUsage) throw new HttpError(429, "GLOBAL_DAILY_LIMIT", "Kuota pertandingan gratis hari ini sudah tercapai.");

  const matchId = crypto.randomUUID();
  const now = nowIso();
  const requestHash = await sha256Hex(JSON.stringify({ topic, context, language, teamASide }));
  await env.DB.prepare(
    "INSERT INTO ai_debate_matches (match_id, owner_id, idempotency_key, request_hash, topic, additional_context, language, team_a_side, min_rounds, max_rounds, current_round, status, estimated_max_cost_usd, actual_cost_usd, created_at, updated_at) " +
    "VALUES (?, ?, ?, ?, ?, ?, ?, ?, 5, ?, 0, 'queued', 0, 0, ?, ?)"
  ).bind(matchId, ownerId, idempotencyKey, requestHash, topic, context, language, teamASide, configuration.maxRounds, now, now).run();

  try {
    await env.DEBATE_QUEUE.send({ matchId });
  } catch (error) {
    await env.DB.prepare(
      "UPDATE ai_debate_matches SET status = 'failed', error_code = 'QUEUE_SEND_FAILED', error_message = ?, updated_at = ? WHERE match_id = ?"
    ).bind(String(error && error.message ? error.message : "Queue unavailable").slice(0, 500), nowIso(), matchId).run();
    throw new HttpError(503, "QUEUE_UNAVAILABLE", "Antrean pertandingan sedang tidak tersedia. Coba lagi nanti.");
  }

  await addEvent(env, matchId, "match.queued", { ownerId });
  return { match: await getMatchSnapshot(env, ownerId, matchId) };
}

async function cancelMatch(request, env, ownerId, matchId) {
  assertAllowedOrigin(request, env);
  const existing = await env.DB.prepare(
    "SELECT status, retry_count FROM ai_debate_matches WHERE match_id = ? AND owner_id = ?"
  ).bind(matchId, ownerId).first();
  if (!existing) throw new HttpError(404, "MATCH_NOT_FOUND", "Pertandingan tidak ditemukan.");
  await env.DB.prepare(
    "UPDATE ai_debate_matches SET status = 'cancelled', updated_at = ? " +
    "WHERE match_id = ? AND owner_id = ? AND status NOT IN ('completed', 'failed', 'needs_attention', 'cancelled')"
  ).bind(nowIso(), matchId, ownerId).run();
  await addEvent(env, matchId, "match.cancelled", {});
  return { match: await getMatchSnapshot(env, ownerId, matchId) };
}

async function retryMatch(request, env, ownerId, matchId) {
  assertAllowedOrigin(request, env);
  const row = await env.DB.prepare(
    "SELECT status FROM ai_debate_matches WHERE match_id = ? AND owner_id = ?"
  ).bind(matchId, ownerId).first();
  if (!row) throw new HttpError(404, "MATCH_NOT_FOUND", "Pertandingan tidak ditemukan.");
  if (!["failed", "needs_attention"].includes(row.status)) {
    throw new HttpError(409, "MATCH_NOT_RETRYABLE", "Pertandingan ini belum berada dalam status yang dapat dilanjutkan.");
  }
  if (Number(row.retry_count || 0) >= 2) {
    throw new HttpError(429, "MATCH_RETRY_LIMIT", "Batas dua percobaan pemulihan untuk pertandingan ini sudah tercapai.");
  }
  await env.DB.prepare(
    "UPDATE ai_debate_matches SET status = 'queued', retry_count = retry_count + 1, error_code = NULL, error_message = NULL, updated_at = ? WHERE match_id = ?"
  ).bind(nowIso(), matchId).run();
  try {
    await env.DEBATE_QUEUE.send({ matchId });
  } catch (error) {
    await env.DB.prepare(
      "UPDATE ai_debate_matches SET status = 'needs_attention', error_code = 'QUEUE_SEND_FAILED', error_message = ?, updated_at = ? WHERE match_id = ?"
    ).bind(String(error && error.message ? error.message : "Queue unavailable").slice(0, 500), nowIso(), matchId).run();
    throw new HttpError(503, "QUEUE_UNAVAILABLE", "Antrean pemulihan sedang tidak tersedia. Coba lagi nanti.");
  }
  await addEvent(env, matchId, "match.requeued", {});
  return { match: await getMatchSnapshot(env, ownerId, matchId) };
}

async function addEvent(env, matchId, eventType, payload) {
  await env.DB.prepare(
    "INSERT INTO ai_debate_events (event_id, match_id, event_type, payload_json, created_at) VALUES (?, ?, ?, ?, ?)"
  ).bind(crypto.randomUUID(), matchId, eventType, JSON.stringify(payload || {}), nowIso()).run();
}

function effectiveDecision(decision, round, maxRounds) {
  const allowed = ["CONTINUE", "FINAL_EXCHANGE", "CLOSE"].includes(decision) ? decision : "CONTINUE";
  if (round < MIN_ROUNDS) return "CONTINUE";
  if (round >= maxRounds) return "CLOSE";
  return allowed;
}

function sideForTeam(match, team) {
  if (team === "A") return match.team_a_side;
  return match.team_a_side === "PRO" ? "CONTRA" : "PRO";
}

function parseModelJson(text) {
  const trimmed = String(text || "").trim();
  const start = trimmed.indexOf("{");
  const end = trimmed.lastIndexOf("}");
  if (start < 0 || end <= start) throw new Error("Model did not return a JSON object.");
  return JSON.parse(trimmed.slice(start, end + 1));
}

function validateJudgeScores(value) {
  if (!value || typeof value !== "object") throw new Error("Judge scores are missing.");
  const output = {};
  for (const key of RUBRIC_KEYS) {
    const score = Number(value[key]);
    if (!Number.isFinite(score) || score < 0 || score > 20) {
      throw new Error("Judge score " + key + " must be between 0 and 20.");
    }
    output[key] = Math.round(score * 100) / 100;
  }
  return output;
}

function totalScore(scores) {
  return Math.round(RUBRIC_KEYS.reduce((sum, key) => sum + scores[key], 0) * 100) / 100;
}

function transcriptText(turns) {
  return turns.map((turn) => {
    return "Babak " + turn.round_number + " | " + turn.stage + " | Team " + turn.team + " (" + turn.side + "):\n" + turn.response;
  }).join("\n\n").slice(-36000);
}

async function runModel(env, systemPrompt, userPrompt, maxTokens, jsonMode = false) {
  if (!env.AI || typeof env.AI.run !== "function") throw new Error("Workers AI binding is unavailable.");
  const model = env.AI_MODEL || DEFAULT_MODEL;
  const options = {
    messages: [
      { role: "system", content: systemPrompt },
      { role: "user", content: userPrompt }
    ],
    max_completion_tokens: maxTokens,
    temperature: 0.55
  };
  if (jsonMode) options.response_format = { type: "json_object" };
  const result = await env.AI.run(model, options, { rejectIfBusy: true });
  const text = typeof result === "string"
    ? result
    : (result && typeof result.response === "string"
      ? result.response
      : (result && result.choices && result.choices[0] && result.choices[0].message
        ? result.choices[0].message.content
        : ""));
  if (!String(text || "").trim()) throw new Error("Workers AI returned an empty response.");
  return String(text).trim();
}

async function loadMatchArtifacts(env, matchId) {
  const [turnResult, reviewResult, judgeResult] = await env.DB.batch([
    env.DB.prepare("SELECT * FROM ai_debate_turns WHERE match_id = ? ORDER BY sequence_number ASC").bind(matchId),
    env.DB.prepare("SELECT * FROM ai_debate_round_reviews WHERE match_id = ? ORDER BY round_number ASC").bind(matchId),
    env.DB.prepare("SELECT * FROM ai_debate_final_judges WHERE match_id = ? ORDER BY CASE judge_id WHEN 'logic-specialist' THEN 1 WHEN 'evidence-specialist' THEN 2 WHEN 'rebuttal-specialist' THEN 3 WHEN 'strategy-specialist' THEN 4 WHEN 'clarity-specialist' THEN 5 ELSE 6 END").bind(matchId)
  ]);
  return {
    turns: turnResult.results || [],
    reviews: reviewResult.results || [],
    judges: judgeResult.results || []
  };
}

async function ensureNotCancelled(env, matchId) {
  const row = await env.DB.prepare("SELECT status FROM ai_debate_matches WHERE match_id = ?").bind(matchId).first();
  return Boolean(row && row.status === "cancelled");
}

async function addTurnPair(env, match, round, stage, turns, instructions, status) {
  const newRows = [];
  const language = match.language === "en" ? "English" : "Bahasa Indonesia";

  for (const team of ["A", "B"]) {
    const existing = turns.find((turn) =>
      turn.round_number === round && turn.team === team && turn.stage === stage
    );
    if (existing) continue;

    const side = sideForTeam(match, team);
    const teamName = team === "A" ? "Team A" : "Team B";
    const previous = transcriptText(turns);
    const systemPrompt = [
      "You are " + teamName + ", an elite competitive debate speaker.",
      "You defend the " + side + " side of the motion. Speak only for your assigned side.",
      "Language: " + language + ".",
      "Be rigorous, persuasive, respectful, and specific. Distinguish evidence from inference.",
      "Never fabricate citations, studies, statistics, quotations, or named sources. State uncertainty when facts cannot be verified.",
      "Address the strongest material arguments from the opposing team. Avoid repeating earlier points.",
      "Return only the spoken debate statement, without JSON or a prefatory explanation."
    ].join(" ");
    const userPrompt = [
      "MOTION: " + match.topic,
      match.additional_context ? "ADDITIONAL CONTEXT: " + match.additional_context : "",
      "STAGE: " + stage,
      "ROUND: " + round,
      "YOUR SIDE: " + side,
      "TASK: " + instructions[team],
      previous ? "TRANSCRIPT SO FAR:\n" + previous : "No previous turns."
    ].filter(Boolean).join("\n\n");
    const response = await runModel(env, systemPrompt, userPrompt, stage === "opening" || stage === "closing" ? 480 : 420, false);
    if (response.length < 80) throw new Error("Generated debate statement was too short to publish.");

    const row = {
      turn_id: crypto.randomUUID(),
      match_id: match.match_id,
      sequence_number: turns.length + 1,
      round_number: round,
      stage,
      team,
      speaker_name: team === "A" ? "AI Debater A" : "AI Debater B",
      side,
      response: response.slice(0, 12000),
      claims_requiring_verification_json: "[]",
      created_at: nowIso()
    };
    turns.push(row);
    newRows.push(row);
  }

  if (newRows.length) {
    const statements = [];
    for (const row of newRows) {
      statements.push(env.DB.prepare(
        "INSERT INTO ai_debate_turns (turn_id, match_id, sequence_number, round_number, stage, team, speaker_name, side, response, claims_requiring_verification_json, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)"
      ).bind(row.turn_id, row.match_id, row.sequence_number, row.round_number, row.stage, row.team, row.speaker_name, row.side, row.response, row.claims_requiring_verification_json, row.created_at));
      statements.push(env.DB.prepare(
        "INSERT INTO ai_debate_events (event_id, match_id, event_type, payload_json, created_at) VALUES (?, ?, 'turn.created', ?, ?)"
      ).bind(crypto.randomUUID(), match.match_id, JSON.stringify({ round, stage, team: row.team }), nowIso()));
    }
    statements.push(env.DB.prepare(
      "UPDATE ai_debate_matches SET current_round = MAX(current_round, ?), status = ?, updated_at = ? WHERE match_id = ?"
    ).bind(Math.min(round, 10), status || "running", nowIso(), match.match_id));
    await env.DB.batch(statements);
    match.current_round = Math.max(Number(match.current_round || 0), Math.min(round, 10));
    match.status = status || "running";
    match.updated_at = nowIso();
  }
  return newRows;
}

async function reviewRound(env, match, round, turns, reviews) {
  const existing = reviews.find((review) => review.round_number === round);
  if (existing) return existing;

  const language = match.language === "en" ? "English" : "Bahasa Indonesia";
  const systemPrompt = [
    "You are the neutral AI debate moderator. You do not advocate for either side.",
    "Assess whether the exchange advanced the motion, whether both sides answered the strongest arguments, and what remains unresolved.",
    "The minimum number of argument rounds is five. Before round five, the effective decision must remain CONTINUE.",
    "After round five choose CONTINUE, FINAL_EXCHANGE, or CLOSE. Use FINAL_EXCHANGE only when one concise final clarification would materially help.",
    "Return strict JSON with keys: decision, rationale, unresolvedArguments (array), nextRoundFocus, repetitionNotes.",
    "Language: " + language + "."
  ].join(" ");
  const userPrompt = [
    "MOTION: " + match.topic,
    "ROUND REVIEW: " + round,
    "TRANSCRIPT:\n" + transcriptText(turns),
    "Return a balanced procedural decision. Do not declare a winner."
  ].join("\n\n");
  const raw = await runModel(env, systemPrompt, userPrompt, 260, true);
  const parsed = parseModelJson(raw);
  const modelDecision = ["CONTINUE", "FINAL_EXCHANGE", "CLOSE"].includes(parsed.decision) ? parsed.decision : "CONTINUE";
  const max = Number(match.max_rounds || DEFAULT_MAX_ROUNDS);
  const effective = effectiveDecision(modelDecision, round, max);
  const row = {
    review_id: crypto.randomUUID(),
    match_id: match.match_id,
    round_number: round,
    model_decision: modelDecision,
    effective_decision: effective,
    rationale: String(parsed.rationale || "Moderator recommends continuing the structured exchange.").slice(0, 3000),
    unresolved_arguments_json: JSON.stringify(Array.isArray(parsed.unresolvedArguments) ? parsed.unresolvedArguments.slice(0, 8) : []),
    next_round_focus: String(parsed.nextRoundFocus || "").slice(0, 1000),
    repetition_notes: String(parsed.repetitionNotes || "").slice(0, 1000),
    decision_overridden: modelDecision !== effective ? 1 : 0,
    created_at: nowIso()
  };
  await env.DB.batch([
    env.DB.prepare(
      "INSERT INTO ai_debate_round_reviews (review_id, match_id, round_number, model_decision, effective_decision, rationale, unresolved_arguments_json, next_round_focus, repetition_notes, decision_overridden, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)"
    ).bind(row.review_id, row.match_id, row.round_number, row.model_decision, row.effective_decision, row.rationale, row.unresolved_arguments_json, row.next_round_focus, row.repetition_notes, row.decision_overridden, row.created_at),
    env.DB.prepare("UPDATE ai_debate_matches SET status = 'moderating', updated_at = ? WHERE match_id = ?").bind(nowIso(), match.match_id),
    env.DB.prepare(
      "INSERT INTO ai_debate_events (event_id, match_id, event_type, payload_json, created_at) VALUES (?, ?, 'moderator.reviewed', ?, ?)"
    ).bind(crypto.randomUUID(), match.match_id, JSON.stringify({ round, modelDecision, effectiveDecision: effective }), nowIso())
  ]);
  reviews.push(row);
  match.status = "moderating";
  match.updated_at = row.created_at;
  return row;
}

async function runFinalJudges(env, match, turns, judges) {
  const transcript = transcriptText(turns);
  const language = match.language === "en" ? "English" : "Bahasa Indonesia";
  const judgeLenses = [
    "You are Judge 1, a specialist in formal logic, definitions, causal reasoning, and internal consistency.",
    "You are Judge 2, a specialist in evidence quality, factual accuracy, source discipline, and uncertainty.",
    "You are Judge 3, a specialist in rebuttal, responsiveness, clash engagement, and burden of proof.",
    "You are Judge 4, a specialist in strategic depth, comparative weighing, impacts, and debate development.",
    "You are Judge 5, a specialist in clarity, structure, communication, and persuasive effectiveness."
  ];

  const createStatements = JUDGE_IDS.map((judgeId) => env.DB.prepare(
    "INSERT OR IGNORE INTO ai_debate_final_judges (evaluation_id, match_id, judge_id, model, status, attempt_count, created_at, updated_at) VALUES (?, ?, ?, ?, 'pending', 0, ?, ?)"
  ).bind(crypto.randomUUID(), match.match_id, judgeId, env.AI_MODEL || DEFAULT_MODEL, nowIso(), nowIso()));
  const judgingAt = nowIso();
  createStatements.push(env.DB.prepare(
    "UPDATE ai_debate_matches SET status = 'judging', updated_at = ? WHERE match_id = ?"
  ).bind(judgingAt, match.match_id));
  createStatements.push(env.DB.prepare(
    "UPDATE ai_debate_final_judges SET status = 'running', attempt_count = attempt_count + 1, error_message = NULL, updated_at = ? WHERE match_id = ? AND status != 'completed'"
  ).bind(judgingAt, match.match_id));
  await env.DB.batch(createStatements);
  match.status = "judging";
  match.updated_at = judgingAt;

  for (const judgeId of JUDGE_IDS) {
    if (!judges.some((item) => item.judge_id === judgeId)) {
      judges.push({
        evaluation_id: crypto.randomUUID(),
        match_id: match.match_id,
        judge_id: judgeId,
        model: env.AI_MODEL || DEFAULT_MODEL,
        status: "pending",
        attempt_count: 0,
        created_at: judgingAt,
        updated_at: judgingAt
      });
    }
  }
  for (const judge of judges) {
    if (judge.status !== "completed") {
      judge.status = "running";
      judge.attempt_count = Number(judge.attempt_count || 0) + 1;
      judge.updated_at = judgingAt;
    }
  }

  for (let index = 0; index < JUDGE_IDS.length; index += 1) {
    const judgeId = JUDGE_IDS[index];
    const judge = judges.find((item) => item.judge_id === judgeId);
    if (judge.status === "completed") continue;

    const systemPrompt = [
      judgeLenses[index],
      "You are one of five independent final judges. Evaluate the complete debate transcript, not just the last speech.",
      "Score BOTH teams on all five criteria from 0 to 20: logic, evidence, rebuttal, depth, clarity.",
      "Use the same standards for both teams. Reward direct engagement, sound reasoning, reliable evidence, and meaningful weighing.",
      "Do not reward confidence alone. Do not invent facts. A score of 10 is competent/average; 20 is exceptional.",
      "Language: " + language + ".",
      "Return strict JSON only: {teamA:{logic,evidence,rebuttal,depth,clarity},teamB:{logic,evidence,rebuttal,depth,clarity},rationale,keyReasons}."
    ].join(" ");
    const userPrompt = [
      "MOTION: " + match.topic,
      "TEAM A SIDE: " + match.team_a_side,
      "TEAM B SIDE: " + (match.team_a_side === "PRO" ? "CONTRA" : "PRO"),
      "COMPLETE TRANSCRIPT:\n" + transcript,
      "Provide independent scores and a concise explanation."
    ].join("\n\n");

    try {
      const raw = await runModel(env, systemPrompt, userPrompt, 420, true);
      const parsed = parseModelJson(raw);
      const scoresA = validateJudgeScores(parsed.teamA);
      const scoresB = validateJudgeScores(parsed.teamB);
      const rationale = String(parsed.rationale || "Independent rubric evaluation completed.").slice(0, 3000);
      const reasons = Array.isArray(parsed.keyReasons) ? parsed.keyReasons.slice(0, 8) : [];
      const completed = nowIso();
      const scoresJson = JSON.stringify({ teamA: scoresA, teamB: scoresB });
      const totalA = totalScore(scoresA);
      const totalB = totalScore(scoresB);
      await env.DB.batch([
        env.DB.prepare(
          "UPDATE ai_debate_final_judges SET status = 'completed', scores_json = ?, total_a = ?, total_b = ?, rationale = ?, key_reasons_json = ?, error_message = NULL, completed_at = ?, updated_at = ? WHERE match_id = ? AND judge_id = ?"
        ).bind(scoresJson, totalA, totalB, rationale, JSON.stringify(reasons), completed, completed, match.match_id, judgeId),
        env.DB.prepare(
          "INSERT INTO ai_debate_events (event_id, match_id, event_type, payload_json, created_at) VALUES (?, ?, 'judge.completed', ?, ?)"
        ).bind(crypto.randomUUID(), match.match_id, JSON.stringify({ judgeId }), completed)
      ]);
      Object.assign(judge, {
        status: "completed",
        scores_json: scoresJson,
        total_a: totalA,
        total_b: totalB,
        rationale,
        key_reasons_json: JSON.stringify(reasons),
        error_message: null,
        completed_at: completed,
        updated_at: completed
      });
    } catch (error) {
      const errorMessage = String(error && error.message ? error.message : "Judge failed").slice(0, 1000);
      const failedAt = nowIso();
      await env.DB.batch([
        env.DB.prepare(
          "UPDATE ai_debate_final_judges SET status = 'failed', error_message = ?, updated_at = ? WHERE match_id = ? AND judge_id = ?"
        ).bind(errorMessage, failedAt, match.match_id, judgeId),
        env.DB.prepare(
          "INSERT INTO ai_debate_events (event_id, match_id, event_type, payload_json, created_at) VALUES (?, ?, 'judge.failed', ?, ?)"
        ).bind(crypto.randomUUID(), match.match_id, JSON.stringify({ judgeId }), failedAt)
      ]);
      judge.status = "failed";
      judge.error_message = errorMessage;
      judge.updated_at = failedAt;
      throw error;
    }
  }
}

async function publishFinalVerdict(env, match, turns, reviews, judges) {
  if (judges.length !== 5 || judges.some((judge) => judge.status !== "completed" || !judge.scores_json)) {
    throw new Error("Final verdict is blocked until all five independent judges complete valid evaluations.");
  }

  const scoresA = Object.fromEntries(RUBRIC_KEYS.map((key) => [key, 0]));
  const scoresB = Object.fromEntries(RUBRIC_KEYS.map((key) => [key, 0]));
  let totalA = 0;
  let totalB = 0;
  for (const judge of judges) {
    const scores = parseJson(judge.scores_json, {});
    const a = validateJudgeScores(scores.teamA);
    const b = validateJudgeScores(scores.teamB);
    for (const key of RUBRIC_KEYS) {
      scoresA[key] += a[key] / 5;
      scoresB[key] += b[key] / 5;
    }
    totalA += Number(judge.total_a) / 5;
    totalB += Number(judge.total_b) / 5;
  }
  for (const key of RUBRIC_KEYS) {
    scoresA[key] = Math.round(scoresA[key] * 100) / 100;
    scoresB[key] = Math.round(scoresB[key] * 100) / 100;
  }
  totalA = Math.round(totalA * 100) / 100;
  totalB = Math.round(totalB * 100) / 100;
  const difference = totalA - totalB;
  const winner = Math.abs(difference) < 1 ? "DRAW" : (difference > 0 ? "A" : "B");
  const verdict = {
    status: "completed",
    judgeCount: 5,
    winner,
    winnerName: winner === "DRAW" ? "Seri" : (winner === "A" ? "Team A" : "Team B"),
    teamA: { side: match.team_a_side, score: totalA },
    teamB: { side: match.team_a_side === "PRO" ? "CONTRA" : "PRO", score: totalB },
    criteria: RUBRIC_KEYS.map((key) => ({ key, scoreA: scoresA[key], scoreB: scoresB[key] })),
    rationale: "Hasil merupakan rata-rata lima penilaian juri independen. Setiap juri menilai logika, bukti, sanggahan, kedalaman, dan kejelasan."
  };
  const completedAt = nowIso();
  await env.DB.batch([
    env.DB.prepare(
      "UPDATE ai_debate_matches SET status = 'completed', final_verdict_json = ?, actual_cost_usd = 0, completed_at = ?, updated_at = ?, error_code = NULL, error_message = NULL WHERE match_id = ?"
    ).bind(JSON.stringify(verdict), completedAt, completedAt, match.match_id),
    env.DB.prepare(
      "INSERT INTO ai_debate_events (event_id, match_id, event_type, payload_json, created_at) VALUES (?, ?, 'match.completed', ?, ?)"
    ).bind(crypto.randomUUID(), match.match_id, JSON.stringify({ winner, judgeCount: 5 }), completedAt)
  ]);
  match.status = "completed";
  match.final_verdict_json = JSON.stringify(verdict);
  match.actual_cost_usd = 0;
  match.completed_at = completedAt;
  match.updated_at = completedAt;
  match.error_code = null;
  match.error_message = null;

  if (env.ASSETS && typeof env.ASSETS.put === "function") {
    const archiveMatch = {
      ...match,
      status: "completed",
      final_verdict_json: JSON.stringify(verdict),
      actual_cost_usd: 0,
      completed_at: completedAt,
      updated_at: completedAt,
      error_code: null,
      error_message: null
    };
    const snapshot = buildMatchSnapshot(archiveMatch, turns, reviews, judges);
    const archive = JSON.stringify(snapshot);
    const archiveBytes = new TextEncoder().encode(archive).byteLength;
    const maxArchiveBytes = 1 * 1024 * 1024 * 1024;
    const reservation = archiveBytes <= maxArchiveBytes
      ? await env.DB.prepare(
        "INSERT INTO r2_archive_usage (id, reserved_bytes, stored_bytes, object_count, updated_at) VALUES ('global', ?, 0, 0, ?) " +
        "ON CONFLICT(id) DO UPDATE SET reserved_bytes = reserved_bytes + excluded.reserved_bytes, updated_at = excluded.updated_at " +
        "WHERE stored_bytes + reserved_bytes + excluded.reserved_bytes <= ? RETURNING reserved_bytes"
      ).bind(archiveBytes, nowIso(), maxArchiveBytes).first()
      : null;

    if (!reservation) {
      await addEvent(env, match.match_id, "archive.skipped_storage_cap", { archiveBytes, maxArchiveBytes });
    } else {
      try {
        await env.ASSETS.put("matches/" + match.match_id + "/transcript.json", archive, {
          httpMetadata: { contentType: "application/json; charset=utf-8" },
          customMetadata: { matchId: match.match_id, createdAt: completedAt }
        });
        await env.DB.prepare(
          "UPDATE r2_archive_usage SET reserved_bytes = MAX(0, reserved_bytes - ?), stored_bytes = stored_bytes + ?, object_count = object_count + 1, updated_at = ? WHERE id = 'global'"
        ).bind(archiveBytes, archiveBytes, nowIso()).run();
      } catch (error) {
        await env.DB.prepare(
          "UPDATE r2_archive_usage SET reserved_bytes = MAX(0, reserved_bytes - ?), updated_at = ? WHERE id = 'global'"
        ).bind(archiveBytes, nowIso()).run();
        await addEvent(env, match.match_id, "archive.failed", {
          message: String(error && error.message ? error.message : "R2 archive failed").slice(0, 500)
        });
      }
    }
  }
}

async function processMatch(env, matchId) {
  const match = await env.DB.prepare("SELECT * FROM ai_debate_matches WHERE match_id = ?").bind(matchId).first();
  if (!match || ["completed", "cancelled"].includes(match.status)) return;

  await env.DB.prepare(
    "UPDATE ai_debate_matches SET status = 'running', started_at = COALESCE(started_at, ?), updated_at = ? WHERE match_id = ?"
  ).bind(nowIso(), nowIso(), matchId).run();
  match.status = "running";
  match.started_at = match.started_at || nowIso();
  match.updated_at = nowIso();

  const artifacts = await loadMatchArtifacts(env, matchId);
  const turns = artifacts.turns;
  const reviews = artifacts.reviews;
  const judges = artifacts.judges;

  if (await ensureNotCancelled(env, matchId)) return;
  await addTurnPair(env, match, 1, "opening", turns, {
    A: "Deliver the opening statement: define the motion, establish your burden, present your strongest case, and explain the impact. Use a clear structure.",
    B: "Deliver the opening statement: define your interpretation, establish your burden, directly identify the key clash, and present your strongest case."
  }, "running");

  const maximum = Math.min(10, Math.max(MIN_ROUNDS, Number(match.max_rounds || DEFAULT_MAX_ROUNDS)));
  let finalExchangeUsed = false;
  for (let round = 1; round <= maximum; round += 1) {
    // Check cancellation every second round to stay below D1 Free per-invocation query limits.
    if (round % 2 === 0 && await ensureNotCancelled(env, matchId)) return;
    await addTurnPair(env, match, round, "argument_rebuttal", turns, {
      A: "Develop a new substantive argument and rebut the strongest points already made by Team B. Explain why your side wins the central clash.",
      B: "Develop a new substantive argument and rebut the strongest points already made by Team A. Explain why your side wins the central clash."
    }, "running");
    const review = await reviewRound(env, match, round, turns, reviews);

    if (round >= MIN_ROUNDS && review.effective_decision === "FINAL_EXCHANGE" && !finalExchangeUsed) {
      finalExchangeUsed = true;
      await addTurnPair(env, match, round + 1, "final_exchange", turns, {
        A: "Make one concise final exchange: answer the most important unresolved point and crystallize the comparative impact.",
        B: "Make one concise final exchange: answer the most important unresolved point and crystallize the comparative impact."
      }, "final_exchange");
      break;
    }
    if (round >= MIN_ROUNDS && review.effective_decision === "CLOSE") break;
  }

  if (await ensureNotCancelled(env, matchId)) return;
  await addTurnPair(env, match, 11, "closing", turns, {
    A: "Deliver your final closing statement. Weigh the central clashes, explain why your side met its burden, and avoid introducing entirely new arguments.",
    B: "Deliver your final closing statement. Weigh the central clashes, explain why your side met its burden, and avoid introducing entirely new arguments."
  }, "closing");

  if (await ensureNotCancelled(env, matchId)) return;
  await runFinalJudges(env, match, turns, judges);
  await publishFinalVerdict(env, match, turns, reviews, judges);
}

async function handleFetch(request, env) {
  const url = new URL(request.url);
  const path = url.pathname;
  const origin = request.headers.get("Origin");

  if (request.method === "OPTIONS") {
    if (origin !== env.FRONTEND_ORIGIN) return new Response(null, { status: 403 });
    const headers = baseHeaders(request, env);
    headers.set("Access-Control-Allow-Methods", "GET, POST, DELETE, OPTIONS");
    headers.set("Access-Control-Allow-Headers", "Content-Type, Idempotency-Key");
    headers.set("Access-Control-Max-Age", "86400");
    return new Response(null, { status: 204, headers });
  }

  if (path === "/health/live" && request.method === "GET") {
    return jsonResponse(request, env, { status: "ok", service: "ada-cloudflare-ai-debate" });
  }
  if (path === "/health/ready" && request.method === "GET") return healthReady(request, env);

  try {
    if (path === "/api/v1/session" && request.method === "POST") return await createGuestSession(request, env);
    if (path === "/api/v1/session" && request.method === "DELETE") return await clearGuestSession(request, env);

    if (path.startsWith("/api/v1/")) {
      const ownerId = await ownerFromRequest(request, env);

      if (path === "/api/v1/ai-debate-providers/status" && request.method === "GET") {
        return jsonResponse(request, env, { configuration: engineConfiguration(env) });
      }
      if (path === "/api/v1/ai-debates" && request.method === "POST") {
        const result = await createMatch(request, env, ownerId);
        return jsonResponse(request, env, result, 202);
      }
      if (path === "/api/v1/ai-debates" && request.method === "GET") {
        return jsonResponse(request, env, await listMatches(env, ownerId, url.searchParams.get("limit")));
      }

      const matchRoute = path.match(/^\/api\/v1\/ai-debates\/([0-9a-f-]{36})(?:\/(cancel|retry))?$/i);
      if (matchRoute) {
        const matchId = matchRoute[1];
        const action = matchRoute[2] || "";
        if (!action && request.method === "GET") {
          return jsonResponse(request, env, { match: await getMatchSnapshot(env, ownerId, matchId) });
        }
        if (action === "cancel" && request.method === "POST") {
          return jsonResponse(request, env, await cancelMatch(request, env, ownerId, matchId));
        }
        if (action === "retry" && request.method === "POST") {
          return jsonResponse(request, env, await retryMatch(request, env, ownerId, matchId));
        }
      }
    }

    return jsonResponse(request, env, {
      error: { code: "ROUTE_NOT_FOUND", message: "API route not found." }
    }, 404);
  } catch (error) {
    const status = error instanceof HttpError ? error.status : 500;
    const code = error instanceof HttpError ? error.code : "INTERNAL_ERROR";
    const message = error instanceof HttpError
      ? error.message
      : "Permintaan gagal diproses. Periksa log Worker untuk detail.";
    return jsonResponse(request, env, { error: { code, message } }, status);
  }
}

async function handleQueue(batch, env) {
  for (const message of batch.messages) {
    const matchId = message.body && message.body.matchId;
    try {
      if (!matchId) throw new Error("Queue message is missing matchId.");
      await processMatch(env, matchId);
      message.ack();
    } catch (error) {
      const messageText = String(error && error.message ? error.message : error);
      const quotaFailure = /3036|daily free allocation|neurons|quota/i.test(messageText);
      const providerBusy = /3040|429|too many requests|capacity/i.test(messageText);
      const paidModelRestriction = /5035|workers paid|paid plan required|upgrade to paid/i.test(messageText);
      const attempts = Number(message.attempts || 1);
      if (quotaFailure || providerBusy || paidModelRestriction || attempts >= 3) {
        const reason = quotaFailure ? "AI_FREE_QUOTA_REACHED" : (providerBusy ? "AI_PROVIDER_BUSY" : (paidModelRestriction ? "AI_MODEL_NOT_AVAILABLE_ON_FREE" : "WORKER_RETRIES_EXHAUSTED"));
        if (matchId) {
          const failedAt = nowIso();
          await env.DB.batch([
            env.DB.prepare(
              "UPDATE ai_debate_matches SET status = 'needs_attention', error_code = ?, error_message = ?, updated_at = ? WHERE match_id = ? AND status NOT IN ('completed', 'cancelled')"
            ).bind(reason, messageText.slice(0, 1000), failedAt, matchId),
            env.DB.prepare(
              "UPDATE ai_debate_final_judges SET status = 'failed', error_message = ?, updated_at = ? WHERE match_id = ? AND status != 'completed'"
            ).bind(messageText.slice(0, 1000), failedAt, matchId),
            env.DB.prepare(
              "INSERT INTO ai_debate_events (event_id, match_id, event_type, payload_json, created_at) VALUES (?, ?, 'match.needs_attention', ?, ?)"
            ).bind(crypto.randomUUID(), matchId, JSON.stringify({ reason }), failedAt)
          ]);
        }
        if (quotaFailure || providerBusy || paidModelRestriction) {
          message.ack();
        } else {
          // The configured retry ceiling moves this final failed delivery to the DLQ.
          message.retry({ delaySeconds: 30 });
        }
      } else {
        message.retry({ delaySeconds: 30 * attempts });
      }
    }
  }
}

export default {
  async fetch(request, env) {
    return handleFetch(request, env);
  },
  async queue(batch, env) {
    await handleQueue(batch, env);
  }
};

export const __test = Object.freeze({
  effectiveDecision,
  sideForTeam,
  parseModelJson,
  validateJudgeScores,
  totalScore,
  engineConfiguration
});

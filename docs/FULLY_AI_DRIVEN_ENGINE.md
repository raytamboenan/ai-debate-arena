# Fully AI-Driven Debate Engine

**Status:** Backend and browser workflow implemented; production activation is configuration-gated.  
**Minimum rounds:** 5 paired rounds.  
**Initial maximum:** 10 paired rounds, configurable up to 10 for the first release.

## 1. Match lifecycle

1. The browser authenticates through OIDC Authorization Code + PKCE.
2. The API verifies the bearer access token against the identity provider's remote JWKS.
3. The API checks the three debate-agent profiles, five final-judge profiles, queue availability, per-match cap, and daily budget.
4. The API reserves the conservative maximum estimated cost and queues the match.
5. The worker generates Team A and Team B opening statements.
6. Each subsequent paired round generates Team A and Team B argument/rebuttal turns.
7. The AI moderator reviews the complete transcript after each paired round.
8. The server enforces a five-round minimum regardless of the moderator's requested decision.
9. The moderator may choose CONTINUE, FINAL_EXCHANGE, or CLOSE. At the configured maximum, CONTINUE is overridden to CLOSE.
10. If requested, both teams deliver one final-exchange response.
11. Both teams deliver closing statements.
12. Five independent final-judge calls score the complete transcript.
13. The server computes the aggregate rubric and winner only when all five judges have valid completed evaluations.

The moderator never declares a winner. A partial jury never produces a verdict.

## 2. Provider configuration

All providers use the OpenAI-compatible Chat Completions request/response contract. Provider credentials are read only by the backend and must be stored in a deployment secret manager or the API service's private environment.

Configure these six fields for each debate agent:

- `DEBATE_TEAM_A_PROVIDER`, `DEBATE_TEAM_A_MODEL`, `DEBATE_TEAM_A_MODEL_VERSION`, `DEBATE_TEAM_A_BASE_URL`, `DEBATE_TEAM_A_API_KEY`, `DEBATE_TEAM_A_ESTIMATED_COST_USD`
- The equivalent `DEBATE_TEAM_B_*` fields.
- The equivalent `DEBATE_MODERATOR_*` fields.

Configure all five existing final-judge profiles using `JUDGE_1_*` through `JUDGE_5_*`. Each profile must include provider, model, immutable model version, HTTPS base URL, API key, and estimated per-call cost.

The engine reports only public provider/model metadata to the browser. API keys and raw provider configuration are never returned.

## 3. Cost controls

Set both values to positive numbers before enabling the engine. The daily budget is global across all users and is reserved under a database lock to prevent concurrent matches from overspending:

- `DEBATE_MAX_MATCH_COST_USD`
- `DEBATE_DAILY_BUDGET_USD`

The maximum estimate reserves the configured maximum number of main rounds, one possible final exchange, both closing statements, all moderator reviews, and all five final judges:

`maxRounds × (TeamA + TeamB + Moderator) + 2 × (TeamA + TeamB) + Judge1 + … + Judge5`

The server reserves this amount before queueing a match. Every provider attempt is separately audited with role, model, request ID, token counts when supplied, estimated cost, and reported actual cost when the provider returns it. The reservation is settled against actual reported usage or conservative estimated usage.

Retries are counted against the per-match cap. A failed match must re-reserve the daily budget before a user can retry it. A zero cap disables paid AI debate.

## 4. API lifecycle

All routes require a verified bearer access token.

| Method | Endpoint | Purpose |
|---|---|---|
| GET | `/api/v1/ai-debate-providers/status` | Provider and spending readiness |
| POST | `/api/v1/ai-debates` | Create and queue a match; requires Idempotency-Key |
| GET | `/api/v1/ai-debates?limit=20` | List the authenticated user's matches |
| GET | `/api/v1/ai-debates/:matchId` | Read status, transcript, moderator reviews, judges, and verdict |
| POST | `/api/v1/ai-debates/:matchId/cancel` | Cancel an active match |
| POST | `/api/v1/ai-debates/:matchId/retry` | Resume a failed match after budget re-reservation |

The worker persists each completed turn and each moderator/judge result. A retry resumes from completed work rather than discarding the transcript. The database ownership check is applied to every user-facing match lookup and mutation.

## 5. Authentication and deployment

### Browser identity client

The browser uses a generic OIDC Authorization Code + PKCE client. Configure these HTML meta values in `index.html` for the chosen identity provider:

- `ada-auth-issuer`
- `ada-auth-client-id`
- `ada-auth-audience` (when the identity provider requires an explicit API audience parameter)
- `ada-auth-authorization-endpoint`
- `ada-auth-token-endpoint`
- `ada-auth-redirect-uri`
- `ada-auth-scope`

Register the exact redirect URI with the identity provider. The authorization and token endpoints must permit the deployed GitHub Pages origin through CORS. The client requests no refresh token. Access tokens stay in memory and are never written to localStorage or sessionStorage. The temporary PKCE state and verifier are stored in sessionStorage only for the authorization redirect round-trip.

### API identity verification

Production must set:

- `AUTH_MODE=oidc`
- `AUTH_JWKS_URL`
- `AUTH_ISSUER`
- `AUTH_AUDIENCE`
- `AUTH_ALLOWED_ALGORITHMS`, normally `RS256,ES256`

The API verifies the access token signature, issuer, audience, expiry, and subject using the identity provider's remote JWKS. Production startup refuses the local HS256 development mode.

### Frontend API origin

Set `ada-ai-api-base` in `index.html` to the HTTPS API origin. The Video Studio may continue using its own `ada-video-api-base` setting. The browser never receives provider keys.

### Backend services

The API and worker both require the same PostgreSQL, Redis, and environment configuration. AI Debate uses a dedicated BullMQ queue and worker pool, separate from Video Studio rendering; configure `DEBATE_WORKER_CONCURRENCY` independently. Apply migrations before starting either service:

`npm run migrate`

Build and start the API and worker using the scripts in `api/package.json`. The worker must remain running for queued matches to progress.

## 6. Match states and recovery

- `queued`: waiting for a worker.
- `running`: debaters are generating paired rounds.
- `moderating`: moderator review is in progress.
- `final_exchange`: the moderator requested one final paired response.
- `closing`: closing statements are being generated.
- `judging`: the five final judges are evaluating the complete transcript.
- `completed`: all five valid judges completed and the server published the verdict.
- `needs_attention`: automatic retries were exhausted; a user can request a budget-checked retry.
- `cancelled`: no new provider call should begin.

A provider failure never fabricates a response or score. If one final judge fails, completed judges are retained and only the incomplete judge is retried.

## 7. Final rubric

Each judge independently scores both teams from 0–20 on:

1. Logic and internal consistency.
2. Evidence quality and factual care.
3. Rebuttal and responsiveness to material arguments.
4. Depth, strategy, and comparative weighing.
5. Clarity and persuasive communication.

The server averages each criterion across five judges and sums the five averages to produce a score out of 100 for each team. The higher aggregate wins; an exact tie is recorded as a draw. Judge rationales and model/version identities remain attached to the result.

## 8. Operational acceptance checklist

- [ ] Configure three debate-agent profiles.
- [ ] Configure five final-judge profiles.
- [ ] Set positive per-match and daily spending caps based on current provider pricing.
- [ ] Configure production OIDC issuer, audience, JWKS URL, and allowed algorithms.
- [ ] Configure browser OIDC endpoints, client ID, exact redirect URI, and API origin.
- [ ] Deploy PostgreSQL and Redis; run migrations.
- [ ] Deploy both API and worker services.
- [ ] Verify provider readiness returns enabled without exposing secrets.
- [ ] Run an Indonesian test topic and an English test topic.
- [ ] Verify five paired rounds are always completed before moderator closure.
- [ ] Verify a final exchange is optional and both closing statements are present.
- [ ] Verify all five judges complete before a winner appears.
- [ ] Test cancellation, provider timeout, worker restart, retry, and budget exhaustion.
- [ ] Review actual provider invoices against recorded estimates and reported usage before raising caps.

Debat Manual remains a separate local workflow and does not call the debate providers. Video Production Studio remains a separate media workflow.

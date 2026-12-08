# Video Production Studio API

Video Production Studio API and worker: backend foundation, five-judge evaluation, provider-neutral TTS/avatar generation, Remotion rendering, resumable segments, performance controls, operational telemetry, and synthetic end-to-end qualification.

## Included in Phase 2

- Node.js 22 + TypeScript + Fastify API.
- JWT bearer-token verification. The API does not issue tokens; connect a trusted identity provider before production use.
- PostgreSQL schema and additive SQL migration runner.
- Redis + BullMQ maintenance queue with retry/backoff and idempotent project deletion.
- Private S3-compatible object storage with short-lived signed upload/download URLs.
- Per-user ownership checks, request validation, exact-origin CORS allowlist, and rate limits.
- Video project create/read/update/delete lifecycle.
- Asset upload intent, upload verification, and private download URL endpoints.
- Render job status/cancellation contract.
- Phase 3 response-level evaluation batches, five independent judge profiles, OpenAI-compatible provider adapter, asynchronous BullMQ processing, individual failed-judge retry, manual score entry, and provider usage/cost guards.

## Deliberate Phase 2 boundaries

- The Phase 3 judge engine is provider-neutral, but automated AI calls remain disabled until all five profiles, per-judge estimates, a per-batch cap, and a daily budget are configured. No provider is selected by default.
- The Remotion worker produces preview/final MP4 exports from real speaker audio/avatar assets and moderator voice-only scripts. The renderer is integrated; real provider assets remain operator-configured.
- Preview and final-render endpoints enqueue Remotion jobs. Preflight blocks renders when required real assets are missing.
- Provider credentials are server-side only. The browser receives short-lived signed object URLs, never storage credentials.
- The API accepts only the explicitly selected match snapshot submitted to project creation. It never reads or uploads browser match history.
- The database stores the selected snapshot privately. Project GET responses return a summary and editing metadata, not the full transcript.
- The API verifies JWTs but does not provide a login or token-issuing endpoint. A trusted identity provider is an integration gate.

## Local development

Requirements: Node.js 22+, npm, and Docker Compose.

1. Copy the environment template:

   ```bash
   cp api/.env.example api/.env
   ```

2. Start PostgreSQL, Redis, and private MinIO storage:

   ```bash
   docker compose -f docker-compose.video-studio.yml up -d postgres redis minio minio-init
   ```

3. Install API dependencies and run the schema migration:

   ```bash
   cd api
   npm install
   npm run migrate
   ```

4. Start the API and worker in separate terminals:

   ```bash
   npm run dev
   ```

   ```bash
   npm run build
   npm run worker
   ```

   Or run the API and worker containers after creating `api/.env`:

   ```bash
   docker compose -f ../docker-compose.video-studio.yml up --build api worker
   ```

The Compose configuration overrides database, Redis, and S3 endpoint values for container-to-container networking. The local MinIO console is available at http://localhost:9001. Its development credentials are intentionally local-only and must never be reused in production.

## Authentication contract

Send a short-lived JWT as `Authorization: Bearer <token>`. The API verifies:

- `sub`: stable user identifier, maximum 256 characters;
- `iss`: exact `JWT_ISSUER`;
- `aud`: contains exact `JWT_AUDIENCE`;
- signature: HS256 using `JWT_SECRET`.
- production requires `DATABASE_SSL=true`, HTTPS CORS origins, an HTTPS S3 endpoint when explicitly configured, and a non-development JWT secret.

The API does not create users or issue tokens. For production, prefer a managed identity provider and a managed secret store. For AWS S3, omit both S3 access-key variables to use the standard workload/instance credential chain; provide both together for S3-compatible services such as R2 or MinIO. Do not place access tokens in localStorage. The frontend API client expects an injected `window.ADA_AUTH.getAccessToken()` function supplied by the chosen authentication integration.

## API endpoints

| Method | Route | Purpose |
|---|---|---|
| GET | `/health/live` | Process liveness |
| GET | `/health/ready` | PostgreSQL, Redis, and storage readiness |
| POST | `/api/v1/video-projects` | Create from one explicit match snapshot; requires Idempotency-Key |
| GET | `/api/v1/video-projects/:projectId` | Read owned project metadata |
| PATCH | `/api/v1/video-projects/:projectId` | Update draft config and scene overrides |
| DELETE | `/api/v1/video-projects/:projectId` | Queue private asset cleanup and project deletion |
| POST | `/api/v1/video-projects/:projectId/assets/upload-url` | Create a short-lived private upload URL |
| POST | `/api/v1/video-projects/:projectId/assets/:assetId/complete` | Verify uploaded size, type, and optional SHA-256 |
| GET | `/api/v1/video-projects/:projectId/assets/:assetId/download-url` | Create a short-lived private download URL |
| GET | `/api/v1/render-jobs/:jobId` | Read owned job progress |
| GET | `/api/v1/judge-providers/status` | Read configured judge readiness without exposing secrets |
| POST | `/api/v1/matches/:matchId/turns/:turnId/evaluations` | Queue five independent evaluations; requires Idempotency-Key and the selected match snapshot |
| GET | `/api/v1/matches/:matchId/turns/:turnId/evaluations` | Read latest evaluation batch for a response |
| POST | `/api/v1/matches/:matchId/turns/:turnId/evaluations/manual` | Create a five-seat manual evaluation batch |
| GET | `/api/v1/evaluation-batches/:batchId` | Read judge results and per-judge state |
| POST | `/api/v1/evaluation-batches/:batchId/judges/:judgeId/retry` | Retry only one failed AI judge |
| PUT | `/api/v1/evaluation-batches/:batchId/judges/:judgeId/manual` | Save one manual judge entry |
| POST | `/api/v1/render-jobs/:jobId/cancel` | Cancel a queued cancellable job |

Preview and final-render endpoints enqueue background Remotion jobs. They require a complete project, approved real media assets, and a complete five-judge final verdict.

## Data and security notes

- Run `npm run migrate` before starting the API.
- Database migrations are serialized with a PostgreSQL advisory lock.
- The object bucket must remain private. Do not enable public bucket access.
- Configure bucket-level S3 CORS separately from API CORS. The local MinIO bootstrap applies `api/config/s3-cors.json`; production storage must allow only the deployed frontend origin and the required `PUT`, `GET`, and `HEAD` methods.
- Signed URLs expire after the configured 60–900 second interval.
- Upload size is capped by `MAX_UPLOAD_BYTES` and MIME types are allowlisted. When a SHA-256 is supplied, S3 checksum validation is required during upload completion.
- Project deletion runs through BullMQ with retry/backoff; job status remains queryable after project metadata is deleted.
- Production CORS must list exact frontend origins, not `*`.
- Configure TLS, database backups, Redis persistence/managed service, storage lifecycle policies, monitoring, and secret rotation before production.
- Automated seven-day render-checkpoint cleanup and 90-day render-event retention are implemented. A trusted production identity-provider integration, backup/restore drill, alerting, and rollback remain deployment tasks.

## Validation

```bash
npm run typecheck
npm test
npm run build
```


## Phase 3: response-level five-judge evaluation

The API evaluates one explicitly selected completed response at a time. The request body contains only the selected match snapshot. The service derives the current response plus prior completed turns; future turns are excluded from the judge prompt.

The response rubric reuses the Arena's five criteria, each scored 0–20: logic, evidence, rebuttal, depth, and clarity. The server calculates the 0–100 total. Each judge receives the same immutable response context in an isolated provider request; no judge receives another judge's score or rationale. Results are persisted independently and the batch reports queued, running, completed, partial, failed, or needs_manual.

### Provider configuration

Automated calls use a configurable OpenAI-compatible Chat Completions adapter. Configure all five profiles in the backend environment:

- `JUDGE_1_PROVIDER=openai-compatible` through `JUDGE_5_PROVIDER`
- A model ID, model version, HTTPS endpoint, server-side API key, and estimated cost in USD for each judge
- Change MODEL_VERSION whenever the provider, endpoint, model ID, or model snapshot changes; the judge-set cache key includes this version.
- `JUDGE_MAX_BATCH_COST_USD`: maximum estimate for one five-judge batch
- `JUDGE_DAILY_BUDGET_USD`: maximum estimated/recorded judge spend per user per day
- `JUDGE_TIMEOUT_MS`: provider request timeout

The template intentionally sets both spending caps to zero and leaves profile examples commented out. Automated calls remain blocked until an operator supplies real provider configuration and explicit positive spending limits. The provider endpoint and API key are never returned to the browser. Actual cost remains null unless the provider integration reports a verified amount; the estimate is recorded before calls.

### Manual fallback and retry

The manual endpoint creates five independent manual-entry seats. Each seat accepts integer scores from 0–20 for all five criteria and a rationale. Entries are labelled `source=manual`, not AI-generated. Failed AI judges can be retried individually; successful judges are not rerun.

### Migration and tests

Run `npm run migrate` to apply `002_response_judge_evaluations.sql`. Run `npm run typecheck`, `npm test`, and `npm run build` before deployment. A trusted identity provider, HTTPS endpoints, provider terms review, real pricing verification, and a configured spending budget remain prerequisites for production use.


## Phase 4: voice and avatar media generation

Phase 4 introduces a provider-neutral JSON contract. It does not select or bundle a commercial vendor. Configure a TTS provider and an avatar provider in the backend environment only; never put API keys in GitHub Pages, the browser, or localStorage.

### Provider environment

- `MEDIA_TTS_PROVIDER`, `MEDIA_TTS_MODEL`, `MEDIA_TTS_MODEL_VERSION`, `MEDIA_TTS_BASE_URL`, `MEDIA_TTS_API_KEY`, `MEDIA_TTS_COST_PER_1000_CHARS_USD`
- `MEDIA_AVATAR_PROVIDER`, `MEDIA_AVATAR_MODEL`, `MEDIA_AVATAR_MODEL_VERSION`, `MEDIA_AVATAR_BASE_URL`, `MEDIA_AVATAR_API_KEY`, `MEDIA_AVATAR_COST_PER_MINUTE_USD`
- `MEDIA_VOICE_CATALOG_JSON` and `MEDIA_AVATAR_CATALOG_JSON`: curated profile catalogs. Set `commercialUseApproved=true` only after the operator has reviewed the provider license, consent requirements, and permitted use.
- `MEDIA_MAX_JOB_COST_USD` and `MEDIA_DAILY_BUDGET_USD`: both default to zero and block paid media generation until deliberately configured.
- `MEDIA_TIMEOUT_MS` and `MEDIA_MAX_TEXT_CHARS`: request timeout and maximum source text length.

### Generic TTS JSON contract

The backend sends a bearer-authenticated JSON POST containing `model`, `voiceId`, `locale`, `text`, `speakingRate`, `outputFormat=mp3`, and `includeWordAlignment=true`.

The provider must return JSON with:
- `audioBase64`: base64-encoded audio bytes;
- `contentType`: `audio/mpeg` or `audio/wav`;
- `durationMs`: actual audio duration;
- `alignment`: ordered word/segment entries with `text`, `startMs`, and `endMs`;
- optional `requestId` and verified `actualCostUsd`.

The API validates timing order and duration boundaries. Captions and avatar lip-sync must use this actual timing metadata, not estimated timestamps.

### Generic avatar JSON contract

The backend sends `model`, `avatarId`, `locale`, base64 source audio, audio content type/duration, `aspectRatio=16:9`, `outputFormat=mp4`, and `requireLipSync=true`.

The provider must return JSON with `videoBase64`, `contentType=video/mp4`, `durationMs`, `lipSyncStatus=verified|unverified`, and optional request/cost metadata. The returned clip duration must match the source audio within the adapter tolerance. An unverified lip-sync result is recorded as unverified and must not be described as verified.

### Media API routes

| Method | Route | Purpose |
|---|---|---|
| GET | `/api/v1/media-providers/status` | Read provider readiness and budget configuration without secrets |
| GET | `/api/v1/media-library` | Read approved and preview-only catalog metadata |
| POST | `/api/v1/media/voice-preview` | Generate a short provider sample for a selected voice |
| POST | `/api/v1/video-projects/:projectId/media-estimate` | Estimate a selected speaker/moderator scene |
| POST | `/api/v1/video-projects/:projectId/media-generation` | Confirm estimate and queue private audio/avatar generation |
| GET | `/api/v1/render-jobs/:jobId` | Read generation progress and resulting asset IDs |

Team A/B generation reads only the matching team's selected completed response from the stored project snapshot, uses that team's assigned voice/avatar, and rejects role mismatches. Moderator scripts are generated from structured match data and produce voice only. Audio/video binaries are stored in private object storage; localStorage contains only project settings, job IDs, and metadata.

Generation is idempotent by request key and caches audio/avatar outputs using provider/model version, voice/avatar identity, source text hash, locale, and speaking rate. Cost estimates are reserved before provider calls and checked against the rolling 24-hour user budget. Actual cost remains null unless the provider returns a verified amount.

The configured catalogs are operator-supplied. The application does not independently verify license terms, consent, or commercial rights. Vendor selection and benchmark evidence for Indonesian and English remain rollout tasks.


## Phase 5: Remotion renderer

The API worker renders preview and final jobs through Remotion, encoding MP4 with H.264 video and AAC audio at 1920×1080 / 30 fps. The composition supports opening, speaker, listener, judge reveal, verdict and closing scene cards. Captions and SRT cues derive from actual word-alignment metadata returned by TTS. A PNG thumbnail is generated with each render.

Authenticated endpoints:
- \`POST /api/v1/video-projects/:projectId/preview\`
- \`POST /api/v1/video-projects/:projectId/render\`

Both return a queued render job. Poll \`GET /api/v1/render-jobs/:jobId\` for progress. Completed jobs expose private asset IDs for MP4, SRT and thumbnail; obtain short-lived download URLs through the existing asset download endpoint.

The render worker refuses to render speaker scenes unless matching Team A/B voice audio and avatar video exist, and refuses moderator scenes without the corresponding moderator voice-only script. Render output and captions are stored in private object storage. The browser never receives storage credentials.

Phase 6 adds regression QA for legacy match migration, backup compatibility, preview scene selection, and lip-sync metadata. Phase 7 adds licensed music-bed mixing, voice gain, automatic ducking, and fades. Phase 8 adds FFprobe/FFmpeg output validation, full decode, audio guardrails, thumbnail/SRT validation, and a fail-closed quality gate. Phase 9 adds private resumable segment checkpoints and SHA-256 verification. Phase 10 adds bounded media caching and CPU-aware render controls. Phase 11 adds structured worker telemetry, protected operations metrics, and scheduled retention. Phase 12 adds synthetic segmented-render and worker-restart end-to-end qualification. Real provider assets, rights approval, and human visual/audio review remain the Real Media Pilot release gate.


## Real Media Pilot

See [REAL_MEDIA_PILOT.md](../docs/REAL_MEDIA_PILOT.md) for the recommended provider pairing, required catalog approvals, spending controls, and first-run acceptance checklist. The generic HTTP JSON adapters are provider-neutral contracts; vendor-specific APIs may require dedicated adapters. Do not commit provider credentials.

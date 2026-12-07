# Video Production Studio API

Phase 2 backend foundation for AI Debate Arena Video Production Studio.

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
- Structured provider usage and per-response judge-evaluation tables prepared for later phases.

## Deliberate Phase 2 boundaries

- No TTS, avatar provider, AI judge calls, or MP4 renderer are connected.
- Preview and final-render endpoints return `RENDER_ENGINE_NOT_CONFIGURED`; they do not create fake jobs or incur provider costs.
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
| POST | `/api/v1/render-jobs/:jobId/cancel` | Cancel a queued cancellable job |

Preview and render route shapes are reserved, but return HTTP 409 until the renderer is implemented in Phase 5.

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
- Automated retention scheduling and a production identity-provider integration remain deployment tasks.

## Validation

```bash
npm run typecheck
npm test
npm run build
```

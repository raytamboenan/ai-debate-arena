# Backend deployment: Render + Cloudflare R2

**Purpose:** deploy the existing Fully AI-Driven Debate API and its background worker without changing the debate engine or enabling paid AI calls by default.

## Chosen deployment layout

- **Render Web Service:** public HTTPS API.
- **Render Background Worker:** consumes BullMQ jobs for AI debates and Video Studio.
- **Render Postgres:** persistent match, transcript, usage, and project data.
- **Render Key Value:** private Redis-compatible queue storage with persistence enabled.
- **Cloudflare R2:** private S3-compatible object storage for Video Studio assets.
- **GitHub Pages:** remains the static frontend host.

All Render services and datastores use the Singapore region. The API and worker use the same Docker image and database migrations. The worker has no public HTTP endpoint.

## Cost profile

The Blueprint deliberately uses small paid Render resources instead of the free tier:

| Resource | Initial plan | Current listed monthly price |
|---|---:|---:|
| API web service | 0.5 CPU / 512 MB | USD 7 |
| Background worker | 0.5 CPU / 512 MB | USD 7 |
| PostgreSQL | 0.1 CPU / 256 MB | USD 6 |
| Key Value | 256 MB | USD 10 |
| **Estimated Render subtotal** | | **USD 30/month** |

This is an estimate from Render's published pricing, before tax, usage outside included allowances, or future price changes. Render's Hobby workspace is listed at USD 0/month. Cloudflare R2 currently includes 10 GB-month of Standard storage, 1 million Class A operations, and 10 million Class B operations per month, with no R2 egress fee. AI-provider usage is separate and is controlled by the debate spending caps.

The free Render tier is intentionally not used for the stable test environment: free web services can sleep after 15 minutes idle, free Postgres expires after 30 days, and free Key Value has persistence disabled. Those limitations are poor fits for a background job queue.

## Before creating the Render Blueprint

### 1. Create a private Cloudflare R2 bucket

1. In Cloudflare Dashboard, open **Storage & databases → R2**.
2. Create a private bucket, for example `ada-video-private`.
3. Create an R2 API token with **Object Read & Write** permission scoped only to this bucket.
4. Save the Access Key ID and Secret Access Key securely. The secret is shown only once.
5. Copy the S3 API endpoint shown by Cloudflare. Its shape is `https://<ACCOUNT_ID>.r2.cloudflarestorage.com`.
6. Configure the bucket CORS rules using the existing `api/config/s3-cors.json`. Keep the bucket private; do not enable public access.

Use these values in Render:
- `S3_ENDPOINT`: the account-specific R2 S3 endpoint.
- `S3_REGION`: `auto`.
- `S3_BUCKET`: the exact bucket name.
- `S3_ACCESS_KEY_ID` and `S3_SECRET_ACCESS_KEY`: the scoped R2 credentials.
- `S3_FORCE_PATH_STYLE`: `false`, matching Cloudflare's AWS SDK example.

### 2. Choose and configure an OIDC identity provider

The API is production-configured to require OIDC. Have these values ready:
- JWKS URL, served over HTTPS.
- Exact issuer URL, served over HTTPS.
- API audience value.

The browser also needs the provider's public client ID, authorization endpoint, token endpoint, and exact redirect URI. Use Authorization Code + PKCE; do not enable implicit flow or store access tokens in browser storage.

The GitHub Pages origin currently allowed by the Blueprint is `https://raytamboenan.github.io`. If the site is moved to another domain, update `CORS_ORIGINS` and the R2 CORS rule to the new exact origin.

## Deploy the Blueprint

1. Push/merge this deployment branch so `render.yaml` is present in the repository branch you want to deploy.
2. Sign in to Render and connect the GitHub repository `raytamboenan/ai-debate-arena`.
3. Create a new **Blueprint** and select the branch containing this file: `deployment/render-backend-blueprint` (or the branch where this file has been merged).
4. Review the resources and estimated charges before applying:
   - `ai-debate-arena-api`
   - `ai-debate-arena-worker`
   - `ada-postgres`
   - `ada-redis`
5. When prompted, enter the OIDC and R2 values. Never put these values in GitHub files or chat.
6. Apply the Blueprint and wait for both services to deploy. The pre-deploy command runs the idempotent PostgreSQL migration runner. The API health check uses `/health/ready`, which verifies PostgreSQL, Redis, and the configured object-storage bucket.
7. Copy the API service's HTTPS URL from Render. Do not append `/api/v1`.

The Render Blueprint keeps AI budgets at zero. This is intentional: deploying the backend must not automatically authorize paid model calls.

## Database TLS note

The Blueprint uses Render's same-region internal Postgres connection. Render documents that internal connections can use TLS with a self-signed certificate. The API therefore sets:
- `DATABASE_SSL=true`
- `DATABASE_SSL_REJECT_UNAUTHORIZED=false`

This still encrypts the database connection, while skipping CA verification for that internal Render certificate. Do not copy this setting to an external database connection. For a different hosting provider, use its documented TLS/CA configuration instead.

## Connect the browser frontend

After the API is deployed, update the frontend's HTML meta values in `index.html`:

- `ada-ai-api-base`: Render API origin, e.g. `https://ai-debate-arena-api.onrender.com`.
- `ada-auth-issuer`: same issuer as the API's `AUTH_ISSUER`.
- `ada-auth-client-id`: public OIDC client ID.
- `ada-auth-audience`: API audience.
- `ada-auth-authorization-endpoint`: OIDC authorization endpoint.
- `ada-auth-token-endpoint`: OIDC token endpoint.
- `ada-auth-redirect-uri`: exact deployed GitHub Pages URL, including the repository path.
- `ada-auth-scope`: `openid profile email`.

Register that exact redirect URI with the identity provider. Make sure the token endpoint allows browser requests from the GitHub Pages origin. Do not place API provider keys in any HTML meta tag.

## Configure the AI agents and judges

Create a Render Environment Group named `ada-ai-providers` and attach it to **both** `ai-debate-arena-api` and `ai-debate-arena-worker`. This ensures the API readiness check and the worker use identical provider profiles.

All eight profiles must use the supported `openai-compatible` adapter and implement the Chat Completions request/response contract.

For each of the following profiles, set all six variables:
- Team A: `DEBATE_TEAM_A_PROVIDER`, `DEBATE_TEAM_A_MODEL`, `DEBATE_TEAM_A_MODEL_VERSION`, `DEBATE_TEAM_A_BASE_URL`, `DEBATE_TEAM_A_API_KEY`, `DEBATE_TEAM_A_ESTIMATED_COST_USD`.
- Team B: `DEBATE_TEAM_B_PROVIDER`, `DEBATE_TEAM_B_MODEL`, `DEBATE_TEAM_B_MODEL_VERSION`, `DEBATE_TEAM_B_BASE_URL`, `DEBATE_TEAM_B_API_KEY`, `DEBATE_TEAM_B_ESTIMATED_COST_USD`.
- Moderator: `DEBATE_MODERATOR_PROVIDER`, `DEBATE_MODERATOR_MODEL`, `DEBATE_MODERATOR_MODEL_VERSION`, `DEBATE_MODERATOR_BASE_URL`, `DEBATE_MODERATOR_API_KEY`, `DEBATE_MODERATOR_ESTIMATED_COST_USD`.
- Judges 1–5: for each `JUDGE_1` through `JUDGE_5`, set `PROVIDER`, `MODEL`, `MODEL_VERSION`, `BASE_URL`, `API_KEY`, and `ESTIMATED_COST_USD` suffixes.

Use `openai-compatible` for every `*_PROVIDER`. Set each `*_BASE_URL` to the provider's HTTPS Chat Completions endpoint, not just its website root. Use an immutable model version/snapshot for auditability. Enter a positive, conservative per-call estimate in USD for each `*_ESTIMATED_COST_USD`.

Only after all eight profiles are complete, set positive values for:
- `DEBATE_MAX_MATCH_COST_USD`
- `DEBATE_DAILY_BUDGET_USD`

The maximum match reservation is calculated by the server using the configured maximum rounds, both debaters, moderator reviews, final exchange allowance, closing statements, and all five judges. Set the per-match cap above that calculated estimate and keep the daily budget no higher than the amount you explicitly authorize for testing. Begin with `DEBATE_MAX_ROUNDS=5` and `DEBATE_WORKER_CONCURRENCY=1`.

Keep `JUDGE_MAX_BATCH_COST_USD`, `JUDGE_DAILY_BUDGET_USD`, `MEDIA_MAX_JOB_COST_USD`, and `MEDIA_DAILY_BUDGET_USD` at zero unless those separate features are intentionally being tested.

## Verification checklist

1. `GET https://<api-host>/health/live` returns HTTP 200.
2. `GET https://<api-host>/health/ready` returns HTTP 200 with `database`, `queue`, and `storage` all true.
3. OIDC login returns to the exact GitHub Pages URL and the browser receives a short-lived access token.
4. The authenticated `GET /api/v1/ai-debate-providers/status` response reports `enabled: true`, three configured agents, and five unique final judges.
5. The readiness response's estimated maximum cost is no greater than `maxMatchCostUsd`.
6. Start one five-round test match. Confirm the worker logs show both debaters, moderator decisions, and five completed judges.
7. Confirm the verdict is published only after all five judges complete.
8. Confirm the Manual mode still works independently and creates no provider API calls.

## Important deployment boundaries

- Do not merge or enable the frontend AI start button merely because the API service is online. It must remain locked until the authenticated provider status reports ready.
- Never commit OIDC secrets, R2 credentials, or model-provider API keys.
- Do not use Render free Postgres for persistent match history.
- Do not expose Redis or the R2 bucket publicly.
- The first deployment is a backend staging/test environment. Increase worker memory before testing Remotion video rendering; the initial 512 MB worker plan is intended for the first AI debate qualification, not heavy video rendering.

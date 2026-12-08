# AI Debate Arena: Cloudflare Zero-Budget Deployment

This deployment target is intentionally limited to the **Fully AI-Driven Debate API**. It does not deploy the existing Node.js/PostgreSQL/Redis Video Studio backend. Manual debate remains browser-only and does not require this API.

## Target architecture

- GitHub Pages serves the existing static frontend at `https://aidebate.filmnest.app`.
- Cloudflare Worker serves the debate API at `https://api.aidebate.filmnest.app`.
- Cloudflare D1 stores sessions, matches, turns, moderator reviews, judge evaluations, and usage counters.
- Cloudflare Queues processes each debate asynchronously. One consumer runs at a time to keep free-tier use predictable.
- Cloudflare Workers AI runs one hosted open-weight model for three debate roles and five separately prompted final judges.
- Cloudflare R2 stores a JSON transcript archive after a match completes.
- GitHub Actions runs tests and deploys the Worker after the branch is merged to `main`, once repository secrets are configured.

## Zero-budget guardrails

The Worker uses the Workers Free plan and the model `@cf/google/gemma-4-26b-a4b-it`. Workers AI provides a free allocation of 10,000 Neurons per day. On the Free plan, requests are rejected after the daily allocation is exhausted; the project must not be upgraded to a paid Workers plan. See the [Workers AI pricing page](https://developers.cloudflare.com/workers-ai/platform/pricing/) and [Workers AI model page](https://developers.cloudflare.com/workers-ai/models/gemma-4-26b-a4b-it/).

The initial application limits are:
- At most 2 new matches per UTC day across the deployment.
- At most 2 matches per guest session per UTC day.
- 5-round minimum, 10-round maximum.
- One queue consumer at a time.
- D1 reads and writes are grouped with `DB.batch()` to stay within the Free-plan ceiling of 50 D1 queries per Worker invocation.
- No external model API keys and no paid-provider fallback.
- The API reports estimated and actual monetary spend as USD 0 only while operating inside the Cloudflare Free allocation. This does not mean unlimited inference. The R2 bucket must be dedicated to this app; do not manually upload unrelated files to it, because the application-side 1 GiB cap tracks only its own transcript archives. R2 free usage is shared across the Cloudflare account, so check existing R2 storage before deployment and leave room for this app's 1 GiB maximum. Workers Free HTTP requests have a 10 ms CPU limit; queue consumers have a 15-minute wall-clock ceiling and a default 30-second CPU ceiling. Daily Free-plan quotas fail closed rather than switching to paid usage.

Cloudflare Free plan reference limits:
- Workers: 100,000 requests/day and 10 ms CPU time per invocation.
- D1: 5 million rows read/day, 100,000 rows written/day, 500 MB maximum per database, 5 GB total account storage, and 50 D1 queries per Worker invocation on Free.
- Queues: 10,000 standard operations/day; Free-plan message retention is 24 hours.
- R2 Standard: 10 GB-month storage, 1 million Class A operations/month, 10 million Class B operations/month, and free egress. The Worker enforces a 1 GiB lifetime archive ceiling in its dedicated bucket and skips new archives at the cap.

Official references:
- [Workers limits](https://developers.cloudflare.com/workers/platform/limits/)
- [D1 pricing](https://developers.cloudflare.com/d1/platform/pricing/)
- [Queues pricing](https://developers.cloudflare.com/queues/platform/pricing/)
- [R2 pricing](https://developers.cloudflare.com/r2/pricing/)
- [Workers AI pricing](https://developers.cloudflare.com/workers-ai/platform/pricing/)

Do not add a payment method or upgrade to Workers Paid for this setup. If a free daily quota is exhausted, the AI job should stop and show `needs_attention`, not switch to a paid provider.

## 1. Confirm the Cloudflare zone

The zone `filmnest.app` must be active in the Cloudflare account that will own the Worker. The hostnames in this project are:
- Frontend: `aidebate.filmnest.app`
- API: `api.aidebate.filmnest.app`

## 2. Connect GitHub Pages to the frontend domain

The repository root now contains a `CNAME` file with `aidebate.filmnest.app`.

1. Open GitHub repository **Settings → Pages**.
2. Under **Custom domain**, enter `aidebate.filmnest.app` and save.
3. In Cloudflare DNS for `filmnest.app`, create:
   - Type: `CNAME`
   - Name: `aidebate`
   - Target: `raytamboenan.github.io`
   - TTL: Auto
   - Proxy: DNS only for the initial GitHub Pages validation.
4. Wait for DNS validation, then enable **Enforce HTTPS** in GitHub Pages when available.

GitHub's official guide requires the subdomain CNAME to point to the account's `github.io` host, without the repository name: [Managing a GitHub Pages custom domain](https://docs.github.com/en/pages/configuring-a-custom-domain-for-your-github-pages-site/managing-a-custom-domain-for-your-github-pages-site).

Do not change the existing Pages publishing source as part of this backend setup.

## 3. Create Cloudflare resources once

First, open **Workers & Pages → AI → Workers AI** in the Cloudflare dashboard and verify that Workers AI is available on the Free plan. Do not upgrade the account. The Worker uses the configured model binding and does not require an external provider API key. If Cloudflare presents a model license acknowledgement on first use, review and accept it there.

The D1 database has already been created in the Cloudflare dashboard. Its ID is configured in `cloudflare/wrangler.jsonc`, so do not create a second D1 database or add the ID as a GitHub secret/variable.

Run these commands from the `cloudflare/` directory after installing Node.js:

```bash
npm install
npx wrangler login
npx wrangler r2 bucket create ada-debate-arena-assets
npx wrangler queues create ada-debate-jobs
```

The configured D1 ID is a resource identifier, not a credential. The dead-letter queue `ada-debate-jobs-dlq` is declared in Wrangler configuration and Cloudflare can create it when the Worker consumer is deployed.

Do not create a DNS record for `api.aidebate.filmnest.app` manually. The Worker custom-domain configuration creates its DNS record and certificate when the Worker is deployed. Remove any pre-existing DNS record for that exact API hostname first. Cloudflare requires an active zone and cannot attach a Worker Custom Domain to a hostname that already has a CNAME record. See [Workers Custom Domains](https://developers.cloudflare.com/workers/configuration/routing/custom-domains/).

## 4. Create a scoped Cloudflare API token

Create a custom API token for GitHub Actions. Grant only the account permissions needed to manage:
- Workers Scripts: Edit
- D1: Edit
- R2 Storage: Edit
- Queues: Edit
- Zone: Read, so Wrangler can attach the Worker Custom Domain
- Account settings: Read, if requested by Wrangler

Use the account that owns the `filmnest.app` zone. Copy the account ID from the Cloudflare dashboard.

Generate a separate session-signing secret locally:

```bash
openssl rand -hex 32
```

Do not commit the API token or session secret. Do not paste them into a chat message.

## 5. Add GitHub Actions secrets

Open repository **Settings → Secrets and variables → Actions**.

Add these repository secrets:
- `CLOUDFLARE_API_TOKEN`: the scoped Cloudflare API token.
- `CLOUDFLARE_ACCOUNT_ID`: the Cloudflare account ID.
- `SESSION_SIGNING_SECRET`: the random 64-character hex secret generated above.

The GitHub Actions workflow deliberately skips deployment if any of these secrets are missing. Pull requests still run the Worker unit tests and Wrangler dry-run.

## 6. Deployment behavior

After the zero-budget branch is merged to `main`:
1. GitHub Actions installs Wrangler.
2. The workflow prepares a temporary deployment config using the D1 ID already committed in `wrangler.jsonc`.
3. D1 migrations are applied remotely.
4. The session signing secret is installed as a Worker secret.
5. Wrangler deploys the Worker, its AI binding, D1 binding, R2 binding, queue producer/consumer, and the API custom domain.

The API custom domain is `https://api.aidebate.filmnest.app`. The frontend meta configuration already points to this address.

## 7. Session and API security

The user activates a guest session from the Fully AI-Driven setup panel. The browser receives a short-lived guest session in an HttpOnly, Secure cookie. The session token is not exposed to JavaScript and is not stored in localStorage or sessionStorage. Session creation is lazy, so Manual mode makes no request to the Cloudflare API. The Worker:
- accepts browser requests only from `https://aidebate.filmnest.app`;
- validates the signed guest cookie;
- rate-limits session creation by hashed client IP;
- limits matches per guest session and globally per UTC day;
- requires an idempotency key for match creation.

This is a guest-session design for the first personal test environment, not a full user-account system. Cloudflare Turnstile or Cloudflare Access can be added later if public abuse becomes a concern.

## 8. First deployment verification

Check these endpoints after deployment:

- `GET https://api.aidebate.filmnest.app/health/live`
- `GET https://api.aidebate.filmnest.app/health/ready`

Then open `https://aidebate.filmnest.app`, enter Fully AI-Driven mode, and check that:
- guest session status is active;
- the provider status reports three role profiles and five judges;
- the engine status changes to `ENGINE SIAP`;
- a new match enters the queue;
- at least five argument rounds complete;
- the moderator cannot close the debate before round five;
- all five independent judge evaluations complete before a winner appears.

The three debate roles and five judges use the same Workers AI model to keep the deployment within the free-tier design. Each role receives a different system prompt, and each final judge makes a separate inference call. This is not eight separately hosted model providers.

## Scope intentionally deferred

The existing Video Studio uses PostgreSQL, Redis/BullMQ, Node.js, and Remotion. It is not migrated by this Worker deployment. R2 is provisioned for future media assets, but no video rendering job is started by this API. Manual debate remains independent and does not require Cloudflare resources.

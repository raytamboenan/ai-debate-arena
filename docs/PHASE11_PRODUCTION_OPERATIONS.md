# Phase 11 · Production Operations and Observability

**Status:** merged to main; typecheck, API tests, migrations, and Docker image CI passed.

## Operational visibility

The worker emits newline-delimited JSON records with timestamp, service name, severity, event name, and job context. Events include worker readiness/shutdown, job activation/completion/failure, stalled jobs, and retention runs.

Render lifecycle events are persisted in PostgreSQL and scoped to the owning user. Event types cover queueing, render start, segment start/completion/reuse/failure, assembly, quality pass, final publication, and terminal failure.

Authenticated project owners can inspect up to 200 events:

- GET /api/v1/render-jobs/{jobId}/events

The endpoint uses the same bearer authentication and owner scoping as render-job status.

## Internal metrics

The optional internal endpoint is disabled unless OPS_METRICS_TOKEN is configured:

- GET /internal/metrics
- Header: x-ops-token: <secret>

The token must be a random secret with at least 32 characters. The comparison uses constant-time byte comparison after checking equal lengths. Do not publish this endpoint through a public metrics proxy without preserving token authentication.

Metrics include:
- BullMQ waiting, active, delayed, failed, completed, and paused counts.
- Render jobs grouped by status and stage.
- Segment checkpoints grouped by status and stored bytes.
- Stale render jobs not updated for 15 minutes.
- Render events in the last 24 hours.
- Expired segment checkpoints awaiting cleanup.
- Local worker asset-cache hit/miss/eviction counters, when the worker has recently published them to Redis.

## Retention and storage control

- Completed or partial segment checkpoints expire seven days after their most recent render/reuse activity.
- A repeatable worker job prunes expired segment objects daily.
- Render lifecycle events older than 90 days are deleted daily.
- Project deletion still removes its segment objects immediately.
- Cache eviction is bounded by VIDEO_RENDER_CACHE_MAX_BYTES and excludes files with active render leases.

## Operations runbook

1. Check /health/ready before accepting new production traffic.
2. Inspect /internal/metrics using the internal token when queue latency or render throughput degrades.
3. Inspect owner-scoped render events to identify the last successful segment or failed quality check.
4. If a job is stalled, inspect worker logs and BullMQ attempts. The segment checkpoints allow retry to reuse verified completed work.
5. If a segment fails integrity verification, it is invalidated and rendered again.
6. If storage usage grows, inspect expired checkpoint backlog and ensure the daily retention job is active.
7. Never delete segment objects manually while a render is active; use project deletion or the retention worker.

## Remaining release controls

Operational telemetry does not replace a production SLO, backup/restore exercise, provider rights review, or human inspection of real avatar/voice output. Those remain release gates in Phase 12.

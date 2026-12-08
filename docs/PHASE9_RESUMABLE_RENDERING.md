# Phase 9 · Resumable Rendering

**Status:** merged to main; typecheck, API tests, frontend regression, migrations, and Docker image CI passed.

## Render algorithm

- The timeline is split into deterministic, contiguous, inclusive frame ranges.
- All segments use the same frame count except the final segment, matching Remotion's distributed-rendering requirements.
- Each segment renders H.264 transport-stream video and a separate AAC audio file.
- The master is assembled in frame order with Remotion combineChunks, then receives the Phase 8 MP4/audio/SRT/thumbnail quality gate.

## Durable checkpoints

The render_segments table stores:
- job/project/owner scope and immutable input fingerprint;
- segment index and inclusive frame range;
- private video/audio object keys;
- SHA-256 checksums and stored byte counts;
- status, attempt count, failure details, timestamps, and expiry.

Before resuming, the worker downloads completed checkpoints and verifies both SHA-256 checksums. Missing, corrupt, or mismatched files are invalidated and rendered again. A worker restart therefore skips only verified completed segments.

## Security and cleanup

- Segment object keys are scoped by owner, project, and render job.
- Resume requires the same input fingerprint and exact frame range.
- Project deletion removes segment objects before deleting project records.
- Phase 11 adds a seven-day checkpoint retention window and daily cleanup.

## Acceptance

- Segment planning covers every frame exactly once.
- A failed segment does not invalidate earlier completed checkpoints.
- The final master remains gated by Phase 8 technical QA.
- Owner-scoped status exposes completed/total segment counts.

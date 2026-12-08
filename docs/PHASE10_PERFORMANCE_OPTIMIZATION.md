# Phase 10 · Performance Optimization

**Status:** merged to main; typecheck, API tests, cache tests, migrations, Compose validation, and Docker image CI passed.

## Resource controls

The worker concurrency and Remotion concurrency are configurable and capped by available CPU threads. Off-thread video threads/cache, segment size, delayRender timeout, and maximum render duration are also configurable.

Defaults:
- Worker concurrency: 2, capped by available CPU threads.
- Remotion concurrency: 2, capped by the worker CPU budget.
- Segment size: 900 frames.
- Off-thread video threads: 2.
- Off-thread video cache: 256 MiB.
- Per-delayRender timeout: 30 seconds.
- Maximum debate duration: 60 minutes.
- Local media cache: 2 GiB.

## Local media cache

A private bounded local cache reuses downloaded voice, avatar, listener-reaction, and music assets across renders on the same worker. Cache keys include the owner and immutable asset key/hash. Cache files are verified with SHA-256, written atomically, protected by active-use leases, and evicted least-recently-used when over budget.

Docker Compose mounts a dedicated worker cache volume. The cache is an optimization only; loss of the cache never prevents rendering because source assets remain in private object storage.

## Configuration

See api/.env.example for VIDEO_WORKER_CONCURRENCY, VIDEO_RENDER_SEGMENT_FRAMES, VIDEO_RENDER_CONCURRENCY, VIDEO_RENDER_OFFTHREAD_VIDEO_THREADS, VIDEO_RENDER_OFFTHREAD_VIDEO_CACHE_MB, VIDEO_RENDER_TIMEOUT_MS, VIDEO_RENDER_MAX_DURATION_SECONDS, VIDEO_RENDER_CACHE_DIR, and VIDEO_RENDER_CACHE_MAX_BYTES.

## Acceptance

- Concurrent render load is bounded by CPU-aware worker/render settings.
- Oversized debate timelines fail before enqueue and are rechecked by the worker.
- Cache corruption causes a fresh private-object download, not reuse of bad bytes.
- Cache eviction never removes an actively leased asset.

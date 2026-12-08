# AI Debate Arena Video Production Studio — Repository Implementation Plan

**Specification:** [VIDEO_PRODUCTION_SPEC_V1.md](./VIDEO_PRODUCTION_SPEC_V1.md)  
**Status:** Phase 1–12 renderer, audio, resumability, performance, operations, and synthetic end-to-end qualification are merged to main with PR CI passed. Real-provider visual/listening approval, rights/consent, and production infrastructure remain release gates. Real Media Pilot preparation is tracked in [REAL_MEDIA_PILOT.md](./REAL_MEDIA_PILOT.md).

**Phase 6 QA log:** [Quality Assurance and Production Rollout Readiness](./PHASE6_QA_READINESS.md).  
**Next execution stage:** [Real Media Pilot](./REAL_MEDIA_PILOT.md).

## 1. Repository strategy

Keep the existing root-level static application deployable through GitHub Pages. Add backend and renderer as separate deployable projects inside the same repository. This avoids moving or breaking the current static frontend while giving media processing a proper server runtime.

Target repository layout:

```text
ai-debate-arena/
├── index.html                 # Existing GitHub Pages frontend
├── styles.css                 # Existing design system
├── app.js                     # Existing debate application
├── logo.svg
├── README.md
├── docs/
│   ├── VIDEO_PRODUCTION_SPEC_V1.md
│   └── VIDEO_PRODUCTION_IMPLEMENTATION_PLAN.md
├── frontend-modules/
│   ├── api-client.js
│   ├── video-studio.js
│   ├── video-studio.css
│   └── avatar-library.js
├── api/
│   ├── package.json
│   ├── tsconfig.json
│   └── src/
│       ├── server.ts
│       ├── routes/
│       ├── auth/
│       ├── database/
│       ├── providers/
│       │   ├── judge/
│       │   ├── tts/
│       │   ├── avatar/
│       │   └── storage/
│       ├── jobs/
│       ├── schemas/
│       └── services/
├── renderer/
│   ├── package.json
│   ├── remotion.config.ts
│   └── src/
│       ├── compositions/
│       ├── scenes/
│       ├── components/
│       ├── timeline/
│       ├── audio/
│       ├── captions/
│       └── render-worker.ts
└── tests/
    ├── fixtures/
    ├── migrations/
    └── render/
```

This is the target structure, not a claim that these directories already exist. Keep frontend changes additive and do not convert the whole app to a new framework as a prerequisite.

## 2. Delivery phases

### Phase 0 — Specification and architecture baseline

**Deliverables**
- Product/technical specification.
- Repository implementation plan.
- Explicit list of unresolved provider and infrastructure gates.

**Acceptance**
- Product decisions are recorded.
- Existing app limitations are documented accurately.
- No production code or paid API integration is implied by documentation alone.

### Phase 1 — Data contracts and frontend Video Studio shell

**Repository paths**
- `frontend-modules/api-client.js`
- `frontend-modules/video-studio.js`
- `frontend-modules/video-studio.css`
- `frontend-modules/avatar-library.js`
- `app.js`, `index.html`, `styles.css` (small integration changes)
- `tests/fixtures/`

**Work**
1. Define and validate match snapshot, Video Project, scene timeline, asset, render-job, and per-turn evaluation schemas.
2. Add stable turn IDs and additive `judgeEvaluations` migration.
3. Preserve the existing `match.judges` final evaluation array.
4. Add a Video Production Studio navigation entry and view, initially behind a feature flag.
5. Build Avatar Library selection using fixture metadata only; clearly mark providers as not connected.
6. Build voice role settings, output settings, automatic scene list, per-scene override controls, preview placeholder, and cost-estimate placeholder.
7. Add a deliberate "Create Video Project" action that snapshots only the selected match.

**Acceptance**
- Existing matches and old backup files load unchanged.
- Video settings never store audio/video blobs in localStorage.
- Studio works in a disconnected/demo state without claiming a render was created.
- No existing debate screen or result calculation is rewritten.

### Phase 2 — Backend foundation and secure project lifecycle (foundation implemented)

**Repository paths**
- `api/src/app.ts`, `config.ts`, `server.ts`, and `worker.ts`
- `api/src/db.ts`, `migrate.ts`, and `db/migrations/001_initial.sql`
- `api/src/queue.ts`, `storage.ts`, `services.ts`, and `schemas.ts`
- `docker-compose.video-studio.yml`
- `.github/workflows/video-studio-api.yml`

**Implemented**
1. Node.js 22 + TypeScript + Fastify API and separate BullMQ worker.
2. JWT bearer-token verification with strict issuer, audience, and subject checks. The API verifies tokens but does not issue them.
3. PostgreSQL schema for users, video projects, immutable match snapshots, media assets, render jobs, provider usage, and response-level judge evaluations.
4. Redis/BullMQ maintenance queue with retries, backoff, idempotent project cleanup, cancellation, and retry-on-repeat-delete behavior.
5. Private S3-compatible object storage with short-lived signed PUT/GET URLs, MIME/size allowlists, and optional SHA-256 checksum verification.
6. Project create/read/update/delete endpoints, owner scoping, request validation, idempotency keys, exact-origin CORS, rate limits, liveness/readiness checks, and job status/cancellation.
7. Local Docker Compose services for PostgreSQL, Redis, MinIO, migration runner, API, and worker.
8. GitHub Actions typecheck, API tests, and build pipeline.
9. An explicit frontend sync action that sends only the selected match snapshot. It requires an API base URL and an injected `window.ADA_AUTH.getAccessToken()` identity adapter.

**Acceptance status**
- Implemented: authenticated project ownership, explicit single-match snapshot submission, private signed asset URLs, duplicate-create protection, queued project/asset deletion, and backend/API CI.
- Not implemented in Phase 2: provider calls, per-response judge execution, TTS, avatar rendering, preview/final MP4 rendering, and automated retention scheduling.
- Production deployment still requires a trusted identity provider, managed infrastructure, TLS, backups, monitoring, quotas, retention policy, and production secrets.

### Phase 3 — Per-response five-judge evaluation (provider-neutral engine implemented)

**Repository paths**
- `api/src/providers/judge/`
- `api/src/services/evaluations.ts`
- `api/src/app.ts`
- `frontend-modules/judge-evaluations.js`
- `frontend-modules/video-studio.js`
- `app.js`
- existing debate turn UI integration

**Work**
1. Define five independent judge profiles and provider adapters.
2. Submit the current response with motion, side, and relevant transcript context.
3. Evaluate with the existing five criteria, 0–20 each, total 0–100.
4. Persist each judge independently; do not expose other judges' scores before submission.
5. Add pending/completed/failed UI states and retry-one-judge behavior.
6. Show the five-judge response score after each completed response.
7. Keep the existing final Team A-vs-Team B jury flow unchanged.

**Implemented foundation**
- Added an OpenAI-compatible provider adapter and five independently configured server-side judge profiles.
- Added response context hashing, prior-turn-only context construction, isolated provider prompts, per-judge persistence, BullMQ execution, failed-judge-only retry, manual-entry batches, and cost/quota guards.
- Added authenticated request/read/retry/manual-entry routes and response-level evaluation cards in the debate transcript.
- Provider/model selection and credentials remain intentionally unconfigured; automated calls stay disabled until five profiles and positive spending caps are supplied.

**Acceptance**
- Each response has five traceable judge records or explicit unavailable states.
- Opening statements are not penalized for failing to rebut future arguments.
- New arguments do not erase unresolved opponent arguments.
- No score is fabricated; failed judges can be retried independently.
- Cost estimate and quota are checked before provider calls.

### Phase 4 — Voice and Avatar Library integration (provider-neutral foundation implemented)

**Repository paths**
- `api/src/providers/media/types.ts`
- `api/src/providers/media/http-json.ts`
- `api/src/services/media-generation.ts`
- `api/src/db/migrations/003_media_generation.sql`
- `frontend-modules/avatar-library.js`
- `frontend-modules/video-studio.js`

**Implemented foundation**
1. Added provider-neutral TTS and avatar interfaces with a documented JSON adapter contract. No vendor is selected by default.
2. Added operator-curated voice and avatar catalogs with language/locale, roles, preview URL, aspect ratio, maximum duration, and an explicit commercial-use approval gate.
3. Added authenticated media-provider status/catalog endpoints and a short TTS voice-preview endpoint using provider sample text rather than debate transcript text.
4. Added per-scene cost estimation and explicit cost confirmation before queueing speaker or moderator media generation.
5. Added BullMQ media-generation jobs. Team A/B jobs synthesize only their own selected response and then request an avatar speech clip; moderator jobs synthesize structured narration only and never request an avatar.
6. Added word-alignment validation, private S3 media storage, cache keys for audio and avatar outputs, provider usage/cost records, and job progress/results.
7. Added UI voice preview controls, provider-backed avatar catalog entries, moderator voice-only handling, and per-scene generation/status controls.

**Configuration and rollout gates**
- Provider endpoints, models, immutable model versions, API keys, and unit prices are configured only in the backend environment/secret manager.
- Catalog records must be reviewed by the operator. `commercialUseApproved=true` is an explicit operator attestation, not an automatic legal determination by the app.
- Both `MEDIA_MAX_JOB_COST_USD` and `MEDIA_DAILY_BUDGET_USD` default to zero. Paid generation and previews remain disabled until both are deliberately configured.
- Sample profiles remain preview-only and cannot be used for provider generation.
- The generic adapter contract requires audio bytes plus word-level alignment and MP4 avatar output with an explicit lip-sync status. Vendor-specific adapters may be added after benchmarking.

**Still outstanding**
- Benchmark and select a real TTS/avatar vendor for Indonesian and English.
- Verify commercial rights, consent, retention, latency, supported clip length, and real provider pricing.
- Populate the production catalogs with verified profiles and preview assets.
- Curate and upload reusable listener reaction clips for each assigned avatar and supported expression; the renderer now consumes these as private MP4 assets.
- Run end-to-end provider tests with approved credentials and private storage.

### Phase 5 — Hybrid timeline editor and cinematic renderer (Remotion renderer foundation implemented)

**Repository paths**
- `renderer/`
- `renderer/src/timeline/`
- `renderer/src/scenes/`
- `renderer/src/compositions/`
- `renderer/src/audio/`
- `renderer/src/captions/`
- `api/src/jobs/`

**Implemented foundation**
- Added a Remotion composition targeting 1920×1080 at 30 fps with opening, speaker, listener, judge reveal, verdict and closing scene treatments.
- Added private reusable listener-reaction MP4 uploads, with team/avatar/expression metadata, commercial-rights attestation, assigned-avatar validation, and final-render preflight.
- Added deterministic scene timing with overlapping cross-dissolves, fade-to-black gaps, and caption offsets that follow the rendered timeline.
- Added camera shot presets, framing, push-in/pull-out/pan motion, two-shot split screens, argument overlays, and listener reaction cutaways.
- Added per-scene overrides for camera motion, framing, reaction expression, transition, and overlay text while keeping the source debate immutable.
- Added render preflight checks that reject speaker scenes without matching audio/avatar assets, moderator scenes without voice-only narration, and final listener scenes without a matching reaction clip.
- Added MP4 rendering with H.264/AAC, thumbnail generation, output validation and progress callbacks.
- Added authenticated preview/final render routes, BullMQ render jobs, private S3 output storage, job status and download-ready asset records.
- Added render worker and Video Studio preview/final-render controls after backend sync.

**Remaining work**
1. Validate the audio mix with real MP3/WAV fixtures, loudness and clipping measurements, and preview/final playback checks.
2. Add output metadata inspection for codec, dimensions, frame rate, duration, audio stream, and file integrity.
3. Segment-level retries and resumable rendering are implemented in Phase 9; real long-debate provider restart qualification remains a manual release check.
4. Run real-provider visual QA for Indonesian and English avatar clips, listener reactions, and camera continuity.
5. Keep the generated plan and user overrides separate.
6. Continue short-preview and long-debate regression coverage.

**Acceptance**
- Default automatic timeline can render without manual edits.
- Scene overrides change only the selected scene.
- Source response text and score data remain immutable.
- A failed segment can resume without regenerating successful unchanged assets.
- Output meets the 1080p/30fps/16:9 master profile.

### Phase 6 — Quality assurance and production rollout (in progress)

**Current QA findings**
- Fixed the legacy localStorage migration initialization bug and added localStorage/backup regression coverage.
- Corrected preview scene selection so the short preview includes opening, speaker, listener reaction, judge reveal, and final verdict.
- Corrected lip-sync metadata propagation and require verified lip-sync for final MP4 exports; preview-only unverified clips are explicitly labelled.
- Integrated per-response five-judge score cards into Remotion using the latest response-hash-matched backend batch, with snapshot fallback for manual/offline evaluations.
- Integrated the existing five-judge match-level scores, rationales, per-judge decisions, criterion averages, and Team A-vs-Team B final verdict. A winner is shown only when exactly five completed and valid final judges are present.
- Expanded preview selection to include opening, one speaker response, listener reaction, response judge reveal, and final verdict.
- Included judging data in render idempotency and added unit coverage for completed, partial, invalid, and draw results.
- Production rollout is not approved yet. Music mixing and automated output verification are integrated. Resumable segments, performance controls, and operational telemetry are integrated; real vendor qualification, rights/consent review, and production infrastructure remain release gates.


**Rollout rule**
- Do not enable general availability until the Phase 6 QA readiness log records all release gates as passed.
- Keep paid providers disabled until credentials, rights, pricing, and spending caps are approved.

**Work**
1. Test short and long debates, Indonesian and English, empty/failed judge states, and missing avatar/audio assets.
2. Test old localStorage data and backup import/export migration.
3. Validate subtitles, speaker assignment, lip-sync, audio mix, camera continuity, and score accuracy.
4. Run provider cost tests and enforce per-project spending limits.
5. Test privacy, signed URLs, deletion, quotas, and secret exposure.
6. Deploy API and renderer separately from GitHub Pages.
7. Enable Video Studio for a limited pilot before general availability.

**Acceptance**
- Existing debate functionality passes regression tests.
- A complete end-to-end video can be produced from a real completed match.
- No secret appears in browser source or network responses.
- Render status and failure messages are understandable.
- User can preview, download, and delete a completed project.

### Phase 7 — Audio Production & Mixing Engine (merged to main; automated CI passed, real-media QA pending)

**Repository paths**
- `api/src/renderer/audio-mix.ts`
- `api/src/renderer/Composition.tsx`
- `api/src/services/rendering.ts`
- `api/src/db/migrations/005_music_bed_assets.sql`
- `frontend-modules/video-studio.js`

**Implemented foundation**
- Added private MP3/WAV music-bed uploads with explicit rights confirmation, license type, optional attribution, and a dedicated database asset kind.
- Added a Studio audio-mix panel for music enable/level, voice level, ducking depth, duck attack, and duck release.
- Added deterministic voice activity ranges derived from the same scene timeline used by the cinematic renderer.
- Added speech-aware music ducking with configurable attack/release, plus automatic music fade-in and fade-out.
- Applied transition-aware fades and independent gain control to moderator and debate voice tracks.
- Kept music optional: projects without an uploaded bed render voice audio without fabricating or substituting a track.
- Reused the latest rights-confirmed music bed in preview and final render; all uploaded assets remain in private project storage.

**Remaining work**
1. Validate real MP3 and WAV playback in rendered preview and final MP4.
2. Measure loudness, clipping, voice intelligibility, and mix consistency across short/long debates.
3. Automated output metadata inspection is implemented in Phase 8; segment-level resumable rendering is implemented in Phase 9.
4. Complete provider, licensing, consent, and production-infrastructure qualification.

**Acceptance**
- Voice remains intelligible above background music during every speaker and moderator scene.
- Music ducks smoothly around speech and recovers using configured attack/release timing.
- Music bed fades at the beginning and end of the master timeline.
- Music is optional, and no third-party track is generated or silently substituted.
- Uploads require a commercial-use rights attestation and remain private to the project.

### Phase 8 — Final Video Quality Assurance (merged to main; automated CI passed, real-media sign-off pending)

**Repository paths**
- api/src/renderer/quality.ts
- api/src/renderer/render.ts
- api/src/services/rendering.ts
- api/test/renderer-quality.test.ts
- docs/PHASE8_FINAL_VIDEO_QA.md

**Implemented foundation**
- Added FFprobe inspection for MP4 container, H.264/AAC codecs, 1920×1080 resolution, 30 fps, yuv420p, audio stream, sample rate, channels, and timeline duration.
- Added full FFmpeg decode verification and audio mean/peak volume checks for silence and clipping.
- Added audio/video duration consistency checks.
- Added PNG thumbnail and SRT structure/timing validation.
- Fixed SRT serialization so subtitle files contain real line breaks.
- Added a dedicated quality_check stage; outputs are not uploaded and jobs are not marked completed until every automated check passes.
- Persisted a structured quality report in the render job result and MP4 asset metadata.
- Added Studio render-stage, QA pass, and failure summaries.

**Remaining work**
1. Review real Indonesian and English provider renders for avatar, camera, lip-sync, voice, music, subtitles, and judge overlays.
2. Complete mobile/desktop playback and human visual/listening sign-off.
3. Keep production pilot blocked until provider, rights/consent, real-media QA, and infrastructure gates are closed.

**Acceptance**
- A malformed, truncated, silent, clipped, out-of-profile, or out-of-sync master is rejected.
- MP4, SRT, and thumbnail all pass before output assets are published.
- A passing report is visible in render job status and attached to the MP4 asset metadata.
- Real provider media receives documented visual and listening approval before pilot use.

### Phase 9 — Resumable Rendering (merged to main; CI passed)

**Repository paths**
- api/src/renderer/segments.ts
- api/src/renderer/render.ts
- api/src/services/rendering.ts
- api/src/db/migrations/006_render_segments.sql
- api/test/renderer-segments.test.ts
- docs/PHASE9_RESUMABLE_RENDERING.md

**Implemented**
- Deterministic frame segmentation with equal-sized chunks except the final segment.
- H.264 transport-stream video and separate AAC audio chunks, assembled with Remotion combineChunks.
- Private S3 checkpoints scoped to owner/project/job, with SHA-256 verification and database status.
- Retry reuses only completed, checksum-valid segments with matching frame ranges and render-input fingerprint.
- Corrupt/missing segments are invalidated and rerendered; project deletion removes checkpoint objects.
- Studio exposes completed/total segment progress.

**Acceptance**
- Every frame is covered exactly once and in order.
- A simulated restart reuses durable completed checkpoints.
- Final output still passes the Phase 8 quality gate.

### Phase 10 — Performance Optimization (merged to main; CI passed)

**Repository paths**
- api/src/renderer/asset-cache.ts
- api/src/renderer/segments.ts
- api/src/config.ts
- api/src/worker.ts
- api/src/services/rendering.ts
- api/test/renderer-asset-cache.test.ts
- docs/PHASE10_PERFORMANCE_OPTIMIZATION.md

**Implemented**
- Tenant-scoped private local asset cache for voice, avatar, listener-reaction, and music files.
- SHA-256 verification, atomic writes, active-use leases, LRU eviction, and bounded cache size.
- Docker worker cache volume for reuse across worker-container restarts.
- CPU-aware worker and Remotion concurrency, off-thread video threads/cache, segment size, and delayRender timeout settings.
- Maximum render duration guardrail enforced before enqueue and again in the worker.

**Acceptance**
- Cache corruption triggers a fresh source download.
- Cache eviction does not remove active assets.
- Worker/render concurrency stays within the configured CPU budget.
- Overlong debates fail before consuming render resources.

### Phase 11 — Production Operations (merged to main; CI passed)

**Repository paths**
- api/src/db/migrations/007_render_job_events.sql
- api/src/db/migrations/008_render_retention.sql
- api/src/services.ts
- api/src/services/rendering.ts
- api/src/worker.ts
- api/src/app.ts
- docs/PHASE11_PRODUCTION_OPERATIONS.md

**Implemented**
- Structured JSON worker lifecycle logs.
- Owner-scoped render lifecycle and segment event history.
- Authenticated GET /api/v1/render-jobs/:jobId/events.
- Optional token-protected GET /internal/metrics, disabled unless OPS_METRICS_TOKEN is configured.
- Queue/job/segment/cache/stale-job metrics.
- Seven-day segment checkpoint retention and daily cleanup; 90-day event retention.
- Immediate private checkpoint object deletion when a project is deleted.

**Acceptance**
- Render events cannot be read across owners.
- Internal metrics remain hidden unless a 32-character-or-longer token is configured.
- Expired checkpoints and old events are pruned by a scheduled worker job.

### Phase 12 — End-to-End Production Qualification (merged to main; synthetic E2E and worker-restart CI passed, manual release sign-off pending)

**Repository paths**
- api/test/renderer-production-qualification.test.ts
- api/test/renderer-segments.test.ts
- docs/PHASE12_PRODUCTION_QUALIFICATION.md

**Automated CI passed**
- Synthetic segmented H.264/AAC assembly and Phase 8 quality gate.
- Worker-restart simulation reuses a durable checkpoint and renders only the missing segment.
- API typecheck, tests, migrations, Docker build, and frontend regression.

**Implemented test scope**
- Create synthetic 1080p30 H.264 transport-stream chunks and separate AAC audio.
- Assemble the chunks with Remotion combineChunks.
- Generate thumbnail and SRT, then run the full Phase 8 quality gate.
- Simulate worker interruption after a durable segment checkpoint and verify retry skips that segment.
- Re-run the complete API/frontend/database/Docker CI suite.

**Still required before production pilot**
- Real Indonesian/English provider media benchmark and documented human visual/listening sign-off.
- Rights, consent, commercial-use, data-retention, and vendor pricing approval.
- Production identity, TLS, secret manager, backups/restore, quotas, alerts, and rollback verification.

**Acceptance**
- Synthetic segmented media passes the same quality gate as production outputs.
- Worker-restart simulation reuses saved checkpoints and renders only missing segments.
- Manual provider and infrastructure release checklist is signed off before pilot.

## 3. Suggested delivery order

| Order | Workstream | Dependency |
|---:|---|---|
| 1 | Phase 1 data contracts and Studio shell | Phase 0 |
| 2 | Phase 2 backend/security/storage | Phase 1 contracts |
| 3 | Phase 3 per-response judges | Phase 2 + judge provider selection |
| 4 | Phase 4 voice/avatar | Phase 2 + vendor benchmark |
| 5 | Phase 5 timeline/rendering | Phases 3 and 4 |
| 6 | Phase 6 QA/pilot | All prior phases |
| 7 | Phase 7 audio production and mixing | Phase 5 renderer + private media storage |
| 8 | Phase 8 final video quality assurance | Phase 5 renderer + Phase 7 audio mix |
| 9 | Phase 9 resumable rendering | Phase 8 quality gate |
| 10 | Phase 10 performance optimization | Phase 9 segment pipeline |
| 11 | Phase 11 production operations | Phases 9–10 |
| 12 | Phase 12 end-to-end qualification | Phases 8–11 |

The UI shell can be developed while vendor benchmarks run, but paid integrations must wait for provider approval and budget controls.

## 4. Required technical decisions before paid integrations

These are intentionally not guessed in code:
- selected avatar provider and library inventory;
- TTS provider and voice IDs;
- five judge provider/model assignments;
- backend hosting and authentication;
- PostgreSQL, queue, and object-storage accounts;
- spending caps and asset-retention period.

## 5. Definition of done

The Video Production Studio is not complete when a Generate button exists. It is complete only when a user can select an existing match, configure two library avatars and three voice roles, see five independent judge evaluations after every response, preview and edit an automatically generated cinematic timeline, render a real MP4, retrieve captions/thumbnail, and do all of this without compromising existing match data or exposing provider credentials.

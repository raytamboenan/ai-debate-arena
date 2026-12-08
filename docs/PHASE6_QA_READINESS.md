# Phase 6 QA and Production Rollout Readiness

**Status:** QA in progress. Production deployment and pilot remain blocked until the release gates below are closed.

## Baseline inspected

- Repository: `raytamboenan/ai-debate-arena`
- Baseline branch: `main`
- Baseline commit after Phase 6 QA PR merge: `bae6a10d5e119d3aa89b8d43727be903abf295ca`
- The existing Phase 1 frontend and Phase 2 API workflows were green on the baseline commit.
- This baseline confirms automated build/test health only. It does not establish that real provider media generation or a complete production MP4 has been validated.

## Phase 6 changes in this branch

1. Fixed a startup migration ordering bug: the migration flag is now initialized before legacy browser data is loaded. Without this, a legacy match could trigger a temporal-dead-zone error that was swallowed by the storage fallback, making the in-memory match list appear empty.
2. Added regression tests for legacy localStorage migration and old JSON backup import/export.
3. Changed preview scene selection to prefer opening, one representative speaker segment, judge reveal, and final verdict instead of accidentally selecting the listener placeholder.
4. Corrected lip-sync metadata propagation to read verification status from the avatar-video asset, where the media-generation service stores it.
5. Final MP4 exports now fail closed unless every required speaker avatar clip has verified lip-sync. Preview renders may show unverified clips, but they carry an explicit on-screen disclosure.
6. Added renderer tests for preview selection and final-render lip-sync gating.
7. Added the Phase 6 branch to both CI workflows.
8. Added a renderer judging-data contract for response-level score cards and the match-level final verdict.
9. Connected Remotion response reveal scenes to the latest five-judge batch whose response hash matches the exact snapshotted response. Stale response evaluations are ignored; snapshot evaluations remain available for manual/offline entries.
10. Connected the final verdict scene to the existing five match-level judges. Team averages and a winner are emitted only when exactly five judges are complete and every Team A/Team B rubric value is valid.
11. Expanded the short preview to include the final verdict and added tests for partial, invalid, complete, and draw outcomes.
12. Included judging data in render idempotency so changed scores do not reuse a render job keyed only by scene layout and visual settings.

## Automated QA coverage

| Area | Coverage | Status |
|---|---|---|
| Existing debate app regression | Existing frontend smoke tests | In CI |
| Legacy localStorage migration | Phase 6 regression test | Frontend CI passed |
| Legacy JSON backup import/export | Phase 6 regression test | Frontend CI passed |
| Per-response judge context and manual fallback | API/UI tests | Existing coverage |
| Missing speaker audio/avatar | Renderer preflight test | Existing coverage |
| Missing moderator narration | Renderer preflight test | Existing coverage |
| Caption timing and SRT output | Renderer unit test | Existing coverage |
| Preview scene selection | Renderer unit test | API CI passed |
| Final-render lip-sync verification | Renderer unit test and preflight | API CI passed |
| Response-level five-judge score card | Judge data normalization, response-hash freshness, and Remotion reveal | API CI passed |
| Final verdict score comparison | Exactly-five-completed gate, per-judge totals, rationale, criterion averages | API CI passed |
| Preview verdict reveal | Opening + speaker + response judge + final verdict scene selection | API CI passed |
| Real Indonesian and English TTS/avatar output | Requires approved vendor credentials | Not yet validated |
| Long-debate end-to-end render | Requires real media assets and render infrastructure | Not yet validated |
| Signed URL, object deletion, and live storage lifecycle | Requires integration environment | Not yet validated |
| Production quotas and provider spend | Requires configured providers and budgets | Not yet validated |\n| API Docker image packaging | Container build in GitHub Actions | Pending |

## Release blockers found during QA

The score-card and final-verdict data binding is implemented in this branch. The remaining production blockers are:

1. **Listener reaction media:** Phase 4 currently generates active-speaker clips and moderator voice-only narration. Listener idle/reaction assets are not yet generated or wired into rendering.
2. **Cinematic camera grammar:** scene `shotId` and `transition` values are normalized, but the current composition does not yet interpret the full establishing, close-up, two-shot, reaction, overlay, and transition grammar.
3. **Music/audio mix:** a music-level setting is passed into the renderer, but a music-bed asset and ducking/mix pipeline are not implemented.
4. **Render-output verification:** the current output check validates that the MP4 exists and is larger than a minimum size. A production gate still needs to inspect actual codec, dimensions, frame rate, duration, audio stream, and file integrity.
5. **Resumability:** segment-level resume and safe reuse of successful unchanged segments remain outstanding.
6. **Real provider qualification:** Indonesian and English voice quality, avatar identity consistency, verified lip-sync, clip-duration limits, latency, real pricing, commercial rights, consent, and retention terms require vendor benchmarks.
7. **Production infrastructure:** a trusted identity provider, managed PostgreSQL/Redis/object storage, TLS, secret management, backups, monitoring, quotas, retention policy, and operational alerts are not configured by repository code alone.

## Go / no-go decision

**No-go for general availability and production pilot at this point.**

The renderer now binds response-level five-judge score cards and the existing match-level final jury result. It does not infer a match winner from per-response scores. A final winner remains unavailable until all five final match judges have valid completed Team A and Team B rubric scores.

A limited pilot may begin only after:
- the remaining cinematic, reaction-media, music, output-verification, and resumability blockers are resolved or explicitly scoped out of the pilot;
- a real Indonesian and English provider benchmark passes;
- all avatar/voice profiles have documented rights and consent approval;
- authentication and production infrastructure are deployed and security-reviewed;
- positive spending caps, per-project limits, daily limits, and retention controls are verified;
- end-to-end tests pass with a real completed match, including preview, final MP4, SRT, thumbnail, download, and deletion.

Until those conditions are met, keep paid provider generation disabled by default and do not enable the Video Studio feature flag for general users.

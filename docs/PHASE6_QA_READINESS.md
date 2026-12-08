# Phase 6 QA and Production Rollout Readiness

**Status:** QA in progress. Production deployment and pilot remain blocked until the release gates below are closed.

## Baseline inspected

- Repository: `raytamboenan/ai-debate-arena`
- Baseline branch: `main`
- Baseline commit after judge scorecard/verdict integration merged to main: `ba818325e77c7cab1ae5e9effa274cb827a6815e`
- The existing Phase 1 frontend and Phase 2 API workflows were green on the baseline commit.
- This baseline confirms automated build/test health only. It does not establish that real provider media generation or a complete production MP4 has been validated.

## Phase 6 changes in this branch

1. Fixed a startup migration ordering bug: the migration flag is now initialized before legacy browser data is loaded. Without this, a legacy match could trigger a temporal-dead-zone error that was swallowed by the storage fallback, making the in-memory match list appear empty.
2. Added regression tests for legacy localStorage migration and old JSON backup import/export.
3. Changed preview scene selection to include opening, one representative speaker segment, listener reaction, judge reveal, and final verdict.
4. Corrected lip-sync metadata propagation to read verification status from the avatar-video asset, where the media-generation service stores it.
5. Final MP4 exports now fail closed unless every required speaker avatar clip has verified lip-sync. Preview renders may show unverified clips, but they carry an explicit on-screen disclosure.
6. Added renderer tests for preview selection and final-render lip-sync gating.
7. Added the Phase 6 branch to both CI workflows.
8. Added a renderer judging-data contract for response-level score cards and the match-level final verdict.
9. Connected Remotion response reveal scenes to the latest five-judge batch whose response hash matches the exact snapshotted response. Stale response evaluations are ignored; snapshot evaluations remain available for manual/offline entries.
10. Connected the final verdict scene to the existing five match-level judges. Team averages and a winner are emitted only when exactly five judges are complete and every Team A/Team B rubric value is valid.
11. Expanded the short preview to include the final verdict and added tests for partial, invalid, complete, and draw outcomes.
12. Included judging data in render idempotency so changed scores do not reuse a render job keyed only by scene layout and visual settings.
13. Added a reusable listener-reaction upload path for MP4 clips. Upload metadata binds each clip to Team A or B, the currently assigned avatar, an expression preset, and an explicit rights attestation. The API rejects mismatched avatar assignments.
14. Extended the media asset kind constraint and added an index for listener-reaction lookup.
15. Final rendering now requires a matching listener reaction clip for every listener scene; preview rendering may use a clearly labeled placeholder so the user can inspect the timeline before uploading clips.
16. Added Remotion listener cutaways and split-screen two-shots, with reusable muted reaction clips keyed by team, avatar, and expression.
17. Added camera presets, deterministic push-in/pull-out/pan motion, framing controls, argument overlays, and real overlapping cross-dissolve/fade-to-black scene timing. Caption offsets now use the same overlap-aware timeline.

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
| Preview verdict reveal | Opening + speaker + listener + response judge + final verdict scene selection | API CI passed |
| Listener reaction upload contract | MP4 allowlist, rights attestation, expression enum, team/avatar metadata | API CI passed |
| Final listener reaction preflight | Every final listener scene resolves to its assigned avatar/expression clip | API CI passed |
| Cinematic timeline and camera | Overlap-aware transitions, scene duration, camera motion, split-screen presets | API CI passed |
| Studio listener controls | Listener expression, upload metadata, rights attestation, camera controls | Frontend CI passed |
| Music bed upload contract | MP3/WAV allowlist, license type, rights attestation, attribution | API CI passed |
| Speech-aware music ducking | Voice scene ranges, attack/release envelope, fade-in/out | API CI passed |
| Voice gain and Studio audio controls | Voice/music level, ducking depth, attack/release settings | Frontend CI passed |
| Synthetic audio playback and loudness QA | FFmpeg H.264/AAC fixture, full decode, silence/clipping guardrails | Phase 8 CI passed |
| Real Indonesian and English TTS/avatar output | Requires approved vendor credentials | Not yet validated |
| Master output metadata | MP4/H.264/AAC, 1080p30, pixel format, duration, audio/video sync | Phase 8 CI passed |
| Full media decode | FFmpeg decode of both video and audio streams | Phase 8 CI passed |
| Thumbnail integrity | PNG structure and 1920×1080 dimensions | Phase 8 CI passed |
| Subtitle integrity | SRT line breaks, cue ordering, timestamps, timeline bounds | Phase 8 CI passed |
| Render quality report | Quality-check stage, persisted pass report, fail-closed publication | Phase 8 CI passed |
| Segment planning and checkpoint integrity | Contiguous frame ranges, SHA-256 checkpoints, verified resume | Phase 9 CI passed |
| Worker-restart resume | Reuse completed segments and render only missing segments | Phase 9 CI passed |
| Local render asset cache | SHA-256, tenant isolation, active leases, LRU eviction | Phase 10 CI passed |
| CPU-aware rendering controls | Worker/render concurrency, off-thread cache, duration cap | Phase 10 CI passed |
| Render event history | Owner-scoped lifecycle and segment events | Phase 11 CI passed |
| Internal operations metrics | Token-protected queue, job, segment, cache metrics | Phase 11 CI passed |
| Segment/event retention | Seven-day checkpoint cleanup and 90-day event retention | Phase 11 CI passed |
| Synthetic segmented MP4 qualification | Remotion chunk assembly, H.264/AAC, full Phase 8 QA | Phase 12 CI pending |
| Worker restart end-to-end simulation | Durable checkpoint reuse after interrupted render | Phase 12 CI pending |
| Real-provider visual/listening sign-off | Indonesian/English avatars, lip-sync, dialogue, music, subtitles, judge overlays | Manual review required |
| Long-debate end-to-end render | Requires real media assets and render infrastructure | Not yet validated |
| Signed URL, object deletion, and live storage lifecycle | Requires integration environment | Not yet validated |
| Production quotas and provider spend | Requires configured providers and budgets | Not yet validated |
| API Docker image packaging | Container build in GitHub Actions | Phase 7 PR CI passed |

## Release blockers found during QA

The response score-card, final verdict, listener reaction, cinematic camera, audio mix, automated output QA, resumable segments, performance controls, and operations telemetry are implemented. The remaining production blockers are:

1. **Real audio/video quality:** Phase 8 technical checks and Phase 9 resumability are integrated. Real provider output still needs visual and listening tests for avatar identity, lip-sync, voice intelligibility, ducking, loudness, subtitles, and judge overlays.
2. **Phase 12 qualification:** synthetic segmented H.264/AAC assembly and worker-restart simulation have been added; their CI run must pass. This does not replace real-provider human review.
4. **Real provider qualification:** Indonesian and English voice quality, avatar identity consistency, verified lip-sync, listener reaction quality, clip-duration limits, latency, real pricing, commercial rights, consent, and retention terms require vendor benchmarks.
5. **Production infrastructure:** a trusted identity provider, managed PostgreSQL/Redis/object storage, TLS, secret management, backups, monitoring, quotas, retention policy, and operational alerts are not configured by repository code alone.

## Go / no-go decision

**No-go for general availability and production pilot at this point.**

The renderer now binds response-level five-judge score cards and the existing match-level final jury result. It does not infer a match winner from per-response scores. A final winner remains unavailable until all five final match judges have valid completed Team A and Team B rubric scores.

A limited pilot may begin only after:
- real-file audio loudness/intelligibility and visual/lip-sync QA passes on approved provider media;
- Phase 12 synthetic chunked-render and worker-restart qualification passes CI;
- a real Indonesian and English provider benchmark passes;
- all avatar/voice profiles have documented rights and consent approval;
- authentication and production infrastructure are deployed and security-reviewed;
- positive spending caps, per-project limits, daily limits, and retention controls are verified;
- end-to-end tests pass with a real completed match, including preview, final MP4, SRT, thumbnail, download, and deletion.

Until those conditions are met, keep paid provider generation disabled by default and do not enable the Video Studio feature flag for general users.

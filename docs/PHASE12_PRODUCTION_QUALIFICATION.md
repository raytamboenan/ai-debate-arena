# Phase 12 · End-to-End Production Qualification

**Status:** merged to main; TypeScript, API tests, synthetic H.264/AAC chunk assembly, full Phase 8 quality gate, worker-restart simulation, migrations, and Docker image CI passed. Real-provider and human sign-off remains a production release gate.

## Automated qualification

The production-qualification test creates two synthetic 1080p30 H.264 transport-stream segments and separate AAC audio segments, assembles them with Remotion combineChunks, creates a PNG thumbnail and SRT captions, then runs the complete Phase 8 quality gate.

A second qualification test simulates a worker interruption after one segment is durably checkpointed. The retry must reuse that checkpoint and render only the missing segment.

The CI workflow also validates:
- TypeScript and API unit/integration tests;
- all PostgreSQL migrations and migration idempotency;
- cache checksum, tenant isolation, lease, and eviction behavior;
- owner-scoped render events and protected operations metrics;
- frontend regression and UI integration;
- Docker Compose and API container image build.

## Manual release qualification

Automated synthetic media is not proof of real avatar, voice, or lip-sync quality. Before a production pilot, reviewers must test approved real Indonesian and English provider assets and sign off:

- avatar identity consistency, facial quality, crop, camera continuity, and scene transitions;
- verified lip-sync for every speaking scene;
- correct speaker attribution, moderator voice-only narration, and five-judge response/final verdict overlays;
- subtitle wording, readability, safe margins, and timing;
- voice intelligibility, music ducking, perceived loudness, clipping, and silence;
- final MP4 playback on desktop and mobile;
- provider rights, consent, commercial-use terms, data retention, pricing, and latency.

## Deployment checklist

- Trusted identity provider, JWT issuer/audience, and owner scoping verified.
- TLS, secret manager, database/Redis/object storage backups and restore drill complete.
- OPS_METRICS_TOKEN set and internal metrics route protected behind internal networking.
- Positive per-project/daily spend caps and provider kill switches verified.
- Cache volume, object retention, checkpoint cleanup, event retention, and project deletion tested.
- Queue alerts, stale-job alert, storage-capacity alert, and provider failure alert configured.
- Rollback plan tested; paid providers remain disabled until manual sign-off.

## Go / no-go

**No-go for general availability until all manual release qualification and infrastructure checks are signed off.** CI proves the synthetic media pipeline and application safeguards; it does not approve a provider, a rights claim, or the perceptual quality of real debate videos.

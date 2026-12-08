# Real Media Pilot · Provider Qualification and First Production Run

**Status:** pilot preparation in progress. The application has provider-neutral media contracts, but no vendor, real catalog, credential, or spend budget is selected by default. Do not submit billable provider jobs until the provider choice, rights, and limits are approved.

## 1. Pilot objective

Produce one complete, topic-agnostic Indonesian debate video using approved real TTS and audio-driven avatar assets:

1. One explicitly selected completed match snapshot.
2. Two distinct speaker voices and two distinct realistic avatars.
3. One moderator voice; no moderator avatar.
4. Real speech audio and word-alignment timing for each selected turn.
5. Audio-driven avatar video for Team A and Team B.
6. Existing cinematic scene planner, five-judge overlays, and final verdict.
7. Final 16:9 1920×1080, 30 fps MP4/H.264 + AAC, SRT captions, and PNG thumbnail.

Use a short completed match for the first run. It must contain a genuine completed five-judge final verdict. If judge-reveal scenes are included, each selected response must also have a completed five-judge evaluation. Do not fabricate judge scores to fill a media fixture.

The first render should omit background music so speech, avatar identity, lip-sync, and subtitle timing can be reviewed independently. Add an owned, licensed, or public-domain music bed only after the voice-only cut passes review.

## 2. Recommended provider pairing (not yet adopted)

### TTS candidate: ElevenLabs

Recommended initial model: Eleven Multilingual v2 for quality consistency, or Flash v2.5 for a lower-cost/faster comparison. The current official documentation lists Indonesian among supported languages. Its timestamped TTS endpoint returns audio plus character-level alignment; the ADA adapter must convert that alignment into the word-level timing contract consumed by the renderer.

Official references:
- https://elevenlabs.io/docs/overview/capabilities/text-to-speech
- https://elevenlabs.io/docs/api-reference/text-to-speech/stream-with-timestamps

Commercial-use rights depend on the applicable paid plan and the rights to the input material. Verify the account plan and voice-library license before marking any catalog voice commercially approved.

### Avatar candidate: Hedra Avatar v3

This is a strong fit for the existing audio-driven avatar interface: it accepts a start-frame image plus audio, supports 16:9 and up to 1080p, and lists an audio duration range up to 600 seconds. The published model page currently lists 1080p at USD 0.0625 per second, 720p at USD 0.05 per second, and 540p at USD 0.025 per second.

Illustrative avatar-only cost:
- Two 20-second speaker clips at 1080p: approximately USD 2.50.
- Two 20-second speaker clips at 720p: approximately USD 2.00.

These figures exclude TTS, retries, storage, taxes, and any changes to provider pricing. Use the provider's estimate endpoint before submitting each billable job.

Official references:
- https://www.hedra.com/develop/models/video/hedra-avatar
- https://www.hedra.com/docs/pages/developer/v3/model-jobs
- https://www.hedra.com/docs/pages/developer/v3/files
- https://www.hedra.com/docs/pages/developer/v3/job-progress

### Integration impact

The existing `HttpJsonTTSProvider` and `HttpJsonAvatarProvider` are generic synchronous JSON adapters. They are not drop-in compatible with these vendor APIs.

A production adapter pair will need to:
- call ElevenLabs timestamped TTS and map character alignment into non-overlapping word timings;
- upload the portrait and audio to Hedra `POST /v3/files`;
- submit the Hedra Avatar model job;
- persist the Hedra job ID before polling, so worker retries inspect the existing job rather than submit a duplicate;
- poll the job status to a terminal state and download the completed MP4 without forwarding provider credentials to the download host;
- validate MP4 duration, codec, dimensions, and audio/video alignment before saving the asset;
- return `lipSyncStatus: 'unverified'` until a human reviewer signs off. Provider completion alone is not proof of perceptual lip-sync quality.

The generic adapter remains available for other vendors that implement its documented JSON contract.

## 3. Provider and catalog requirements

Before enabling the pilot, configure:

- one TTS provider and immutable model/version identifiers;
- one audio-driven avatar provider and immutable model/version identifiers;
- at least two distinct, commercially approved team voice profiles;
- at least two distinct, commercially approved avatar profiles;
- a moderator-capable voice profile;
- Indonesian locale support for the selected voices and avatars;
- 16:9 avatar output support;
- provider rights, consent, retention, commercial-use terms, and data-processing terms.

The API now reports speaker generation as ready only when at least two approved team voices and two approved avatars are present. A single sample profile cannot unlock a two-team debate.

Set `commercialUseApproved=true` only after the operator has checked the exact provider plan, voice/avatar license, likeness rights, and consent requirements. Sample catalog entries must remain `preview-only` and commercially unapproved.

## 4. Spend controls

Provider generation remains disabled while either spend limit is zero. After selecting vendors and checking their current pricing:

1. Set a positive `MEDIA_MAX_JOB_COST_USD` small enough to limit a single clip.
2. Set a positive `MEDIA_DAILY_BUDGET_USD` for the whole pilot day.
3. Keep the first run to two short avatar clips and the minimum required moderator TTS.
4. Request a fresh estimate and explicitly confirm the exact amount for each generation job.
5. Review recorded actual provider usage before submitting the next clip.

Avatar cost estimates now use expected speech duration with a 20% safety margin, use cached audio duration when available, and never estimate beyond the approved profile's maximum clip length. The provider's actual charge remains authoritative.

Never paste API keys into chat or commit them. Put credentials in an untracked local `api/.env` file for local tests or the deployment secret manager for a hosted pilot.

## 5. First-run checklist

### Before generation
- [ ] Provider pairing approved and account billing enabled.
- [ ] Credentials stored server-side only.
- [ ] Two team voices, two avatars, and moderator voice curated and rights-reviewed.
- [ ] Spend caps configured and confirmed.
- [ ] Selected match is completed and contains a real five-judge final verdict.
- [ ] Required response-level judge evaluations are complete for judge-reveal scenes.
- [ ] Match topic, transcript, participant names, and assets are approved for external processing.
- [ ] Avatar assignments are distinct; Team A and Team B cannot share the same avatar accidentally.
- [ ] Voice assignments are distinct for Team A and Team B.
- [ ] Music is disabled for the first pass.

### Generation sequence
1. Create a Video Project from only the selected match snapshot.
2. Assign Team A, Team B, and moderator voice profiles.
3. Assign the two approved avatar profiles.
4. Preview the three voice roles and listen before generating speech clips.
5. Request and review estimates for every turn and moderator script.
6. Generate TTS and avatar clips one at a time for the first pilot; do not batch an unreviewed full match.
7. Inspect each audio file, alignment, avatar clip, and lip-sync manually.
8. Render the final project using the existing segmented renderer and quality gate.
9. Download the MP4, SRT, and thumbnail for desktop/mobile review.
10. Record actual provider cost, latency, failed attempts, and reviewer sign-off.

### Human acceptance gate
- [ ] Team A and Team B retain distinct avatar identity throughout.
- [ ] Mouth movement is convincingly synchronized to the supplied audio.
- [ ] Indonesian pronunciation, names, abbreviations, and numbers are correct.
- [ ] Moderator narration is voice-only and never creates a moderator avatar shot.
- [ ] Speaker attribution, five-judge cards, and final verdict match the selected match data.
- [ ] Camera framing and scene transitions are coherent and do not crop faces.
- [ ] Captions match spoken words and remain within safe margins.
- [ ] Audio is intelligible, without clipping, unexpected silence, or abrupt level changes.
- [ ] MP4 passes automated quality checks and plays on desktop and mobile.
- [ ] Provider rights and consent records are retained with the pilot approval.

## 6. Go / no-go

**Go to a limited pilot only after** the provider configuration, spend caps, selected match, and rights checks pass. **No-go for public launch** until real Indonesian and English provider benchmarks, human visual/audio review, infrastructure backups, alerting, and rollback checks are complete.

# Phase 8 · Final Video Quality Assurance

**Status:** implementation merged to main; automated CI and synthetic FFmpeg fixture validation passed in PR #16. Real-provider visual and listening sign-off remains open.

## Objective

A render job must not be marked completed or expose downloadable output until the MP4, audio, subtitle file, and thumbnail pass technical validation. The QA gate is fail-closed.

## Automated master profile

| Check | Acceptance |
|---|---|
| Container | MP4 |
| Video codec | H.264 |
| Frame size | 1920 × 1080, 16:9 |
| Frame rate | 30 fps |
| Pixel format | yuv420p |
| Audio codec | AAC |
| Audio sample rate | At least 44.1 kHz |
| Audio channels | At least one valid channel |
| Timeline duration | Within two frames of the planned composition |
| Audio/video duration | Difference no greater than 250 ms |
| Decode integrity | FFmpeg fully decodes both video and audio without errors |
| Audio audibility | Mean volume above -60 dBFS |
| Audio clipping | Measured peak below 0 dBFS |
| Thumbnail | Valid PNG header, 1920 × 1080 |
| Subtitles | Valid SRT indices, timestamps, cue text, and timeline bounds; non-empty when captions are enabled |

The volume checks are technical guardrails, not a broadcast loudness certification or a substitute for listening tests.

## Pipeline behavior

1. Remotion finishes the MP4, SRT, and thumbnail.
2. The job moves to the quality_check stage and the project status follows.
3. FFprobe inspects container, codecs, resolution, frame rate, stream presence, sample rate, channels, and duration.
4. FFmpeg performs a full decode and measures audio mean/peak volume.
5. The thumbnail and SRT are inspected.
6. Only after all checks pass are output assets uploaded and the job marked completed.
7. A structured qualityReport is stored in the render job result and the MP4 asset metadata.
8. On failure, the job is marked failed with a specific quality error code and no output assets are published.

## Regression coverage

- Probe metadata: valid master profile and rejection of incorrect resolution, frame rate, codecs, missing audio, and duration drift.
- Audio: silent and clipped output rejection, plus a full decode check.
- Subtitles: actual newline serialization, sequential cue indices, valid timing, and duration bounds.
- Thumbnail: PNG signature and master dimensions.
- Integration: FFmpeg creates a short synthetic 1080p H.264/AAC fixture; the real FFprobe/FFmpeg pipeline validates it in CI.
- Studio: render stage, QA pass summary, and actionable failure details are visible.

## Manual review required before a pilot

Synthetic CI media proves the inspection pipeline, not the visual or perceptual quality of provider-generated debate media. A reviewer must still inspect real Indonesian and English samples for:

- Avatar identity consistency, facial artifacts, framing, crop, and camera continuity.
- Verified lip-sync on every speaking scene.
- Correct speaker attribution, moderator narration, scene order, and five-judge score/verdict overlays.
- Subtitle wording, readability, timing, and safe margins.
- Voice intelligibility, music ducking, clipping, silence, and transitions on headphones and phone speakers.
- Preview and final MP4 playback on desktop and mobile.

## Go / no-go

**No-go for production pilot until** real Indonesian and English provider renders pass the manual visual/listening checklist, rights and consent are approved, and the remaining production infrastructure and resumability gates are closed.

import test from 'node:test';
import assert from 'node:assert/strict';
import { buildCaptionCues, toSrt } from '../src/renderer/captions.js';
import { buildSceneTimeline, compositionDuration, normalizeScenes } from '../src/renderer/timeline.js';
import { cameraPresentation, cameraTransform } from '../src/renderer/camera.js';
import { validateRenderInput } from '../src/renderer/quality.js';
import { buildVoiceActivityRanges, musicVolumeAtFrame, resolveAudioMixSettings, voiceVolumeAtFrame } from '../src/renderer/audio-mix.js';

test('caption cues use actual provider word timing and preserve order', () => {
  const cues = buildCaptionCues([
    { text: 'Halo', startMs: 0, endMs: 300 },
    { text: 'Arena.', startMs: 320, endMs: 760 }
  ]);
  assert.equal(cues.length, 1);
  assert.equal(cues[0]?.startFrame, 0);
  assert.equal(cues[0]?.durationInFrames, 23);
  assert.match(toSrt(cues), /Halo Arena\./);
});

test('timeline duration is derived from scene durations and overrides stay isolated', () => {
  const scenes = [
    { sceneId: 'a', kind: 'opening', title: 'Opening', shotId: 'wide', durationMs: 1000 },
    { sceneId: 'b', kind: 'closing', title: 'Closing', shotId: 'wide', durationMs: 2000 }
  ];
  assert.equal(compositionDuration(scenes), 90);
  const changed = normalizeScenes(scenes, { b: { durationMs: 4000, shotId: 'close' } });
  assert.equal(changed[0]?.durationMs, 1000);
  assert.equal(changed[1]?.durationMs, 4000);
  assert.equal(scenes[1]?.durationMs, 2000);
});

test('audio mix ducks background music around speech with configurable attack and release', () => {
  const settings = resolveAudioMixSettings({
    musicEnabled: true, musicLevel: 0.2, voiceLevel: 1,
    duckingEnabled: true, duckingDepth: 0.75,
    attackMs: 1000, releaseMs: 1000, fadeInMs: 1000, fadeOutMs: 1000
  });
  const ranges = [{ startFrame: 30, endFrame: 60 }];
  assert.equal(musicVolumeAtFrame(0, 120, settings, ranges), 0);
  assert.equal(musicVolumeAtFrame(15, 120, settings, ranges), 0.0625);
  assert.equal(musicVolumeAtFrame(45, 120, settings, ranges), 0.05);
  assert.equal(musicVolumeAtFrame(75, 120, settings, ranges), 0.125);
  assert.ok(musicVolumeAtFrame(119, 120, settings, ranges) < 0.01);
});

test('audio mix builds voice activity from speaker and moderator scenes, excluding listener and judge cards', () => {
  const scenes = [
    { sceneId: 'opening', kind: 'opening', durationMs: 1000 },
    { sceneId: 'speaker', kind: 'speaker', durationMs: 2000 },
    { sceneId: 'listener', kind: 'listener', durationMs: 1000 },
    { sceneId: 'judge', kind: 'judge-reveal', durationMs: 1000 },
    { sceneId: 'closing', kind: 'closing', durationMs: 1000 }
  ];
  const ranges = buildVoiceActivityRanges(scenes, buildSceneTimeline(scenes));
  assert.deepEqual(ranges.map((range) => [range.startFrame, range.endFrame]), [[0, 30], [30, 90], [120, 150]]);
});

test('voice gain respects transition fades and clamps unsafe gain values', () => {
  assert.equal(voiceVolumeAtFrame(0, 60, 6, 6, 0.8), 0);
  assert.equal(voiceVolumeAtFrame(15, 60, 6, 6, 0.8), 0.8);
  assert.equal(voiceVolumeAtFrame(59, 60, 6, 6, 0.8), 0.13333333333333333);
  assert.equal(voiceVolumeAtFrame(15, 60, 0, 0, 9), 1.5);
});

test('renderer preflight rejects missing speaker audio/avatar and moderator narration', () => {
  assert.throws(() => validateRenderInput({
    preview: false,
    scenes: [{ sceneId: 'speaker-1', kind: 'speaker', durationMs: 5000, sourceTurnId: 'turn-1', speakerTeam: 'A' }],
    assets: []
  }), /matching audio or avatar/);
  assert.throws(() => validateRenderInput({
    preview: false,
    scenes: [{ sceneId: 'opening', kind: 'opening', durationMs: 5000 }],
    assets: []
  }), /moderator narration/);
});

test('preview selects opening, a speaker segment, and judge reveal', () => {
  const scenes = [
    { sceneId: 'opening', kind: 'opening', title: 'Opening', shotId: 'wide', durationMs: 1000 },
    { sceneId: 'speaker', kind: 'speaker', title: 'Speaker', shotId: 'medium', durationMs: 2000, sourceTurnId: 'turn-1', speakerTeam: 'A' as const },
    { sceneId: 'listener', kind: 'listener', title: 'Listener', shotId: 'reaction', durationMs: 1000, sourceTurnId: 'turn-1', speakerTeam: 'B' as const },
    { sceneId: 'judge', kind: 'judge-reveal', title: 'Judge reveal', shotId: 'judge', durationMs: 1000 },
    { sceneId: 'verdict', kind: 'verdict', title: 'Final verdict', shotId: 'final-verdict', durationMs: 1000 },
    { sceneId: 'closing', kind: 'closing', title: 'Closing', shotId: 'wide', durationMs: 1000 }
  ];
  const preview = normalizeScenes(scenes, {}, true);
  assert.deepEqual(preview.map((scene) => scene.kind), ['opening', 'speaker', 'listener', 'judge-reveal', 'verdict']);
});

test('cinematic timeline overlaps cross-dissolves and inserts a black gap for fade-black transitions', () => {
  const scenes = [
    { sceneId: 'opening', kind: 'opening', durationMs: 2000, transition: 'cut' },
    { sceneId: 'speaker', kind: 'speaker', durationMs: 2000, transition: 'cross-dissolve' },
    { sceneId: 'listener', kind: 'listener', durationMs: 2000, transition: 'fade-black' }
  ];
  const timeline = buildSceneTimeline(scenes);
  assert.equal(timeline[0]?.fromFrame, 0);
  assert.equal(timeline[0]?.transitionOutFrames, 12);
  assert.equal(timeline[1]?.fromFrame, 48);
  assert.equal(timeline[1]?.transitionOutFrames, 6);
  assert.equal(timeline[2]?.fromFrame, 120);
  assert.equal(compositionDuration(scenes), 180);
});

test('camera presets provide close-up and split-screen framing with deterministic motion', () => {
  const close = cameraPresentation({
    sceneId: 'close', kind: 'speaker', title: 'Close', shotId: 'team-a-close', durationMs: 4000
  });
  assert.equal(close.layout, 'full');
  assert.equal(close.baseScale, 1.14);
  const split = cameraPresentation({
    sceneId: 'split', kind: 'speaker', title: 'Two-shot', shotId: 'two-shot', durationMs: 4000
  });
  assert.equal(split.layout, 'split');
  assert.equal(cameraTransform(0, 30, 'push-in', 1), 'translate3d(0.00px,0,0) scale(1.0000)');
  assert.equal(cameraTransform(29, 30, 'pan-left', 1), 'translate3d(-24.00px,0,0) scale(1.0000)');
});

test('listener scene requires a matching team avatar reaction asset for final export', () => {
  const scenes = [{
    sceneId: 'listener-1', kind: 'listener', durationMs: 3000,
    speakerTeam: 'B' as const, reaction: 'attentive' as const
  }];
  const avatarAssignments = { A: 'avatar-aria', B: 'avatar-marcus' };
  assert.throws(
    () => validateRenderInput({ scenes, assets: [], preview: false, avatarAssignments, listenerReactions: [] }),
    /listener reaction clip/
  );
  assert.doesNotThrow(() => validateRenderInput({
    scenes, assets: [], preview: true, avatarAssignments, listenerReactions: []
  }));
  const matching = [{
    team: 'B' as const,
    avatarId: 'avatar-marcus',
    expression: 'attentive' as const,
    videoPath: 'listener-b.mp4',
    durationMs: 3000
  }];
  assert.doesNotThrow(() => validateRenderInput({
    scenes, assets: [], preview: false, avatarAssignments, listenerReactions: matching
  }));
  assert.throws(() => validateRenderInput({
    scenes, assets: [], preview: false, avatarAssignments,
    listenerReactions: [{ ...matching[0]!, avatarId: 'avatar-wrong' }]
  }), /listener reaction clip/);
});

test('final render requires verified lip-sync while preview can disclose an unverified clip', () => {
  const scenes = [
    { sceneId: 'speaker-1', kind: 'speaker', durationMs: 5000, sourceTurnId: 'turn-1', speakerTeam: 'A' as const }
  ];
  const assets: Array<{
    role: 'A' | 'B' | 'moderator';
    turnId: string | null;
    audioPath: string;
    videoPath?: string;
    lipSyncStatus?: 'verified' | 'unverified' | null;
  }> = [{
    role: 'A', turnId: 'turn-1', audioPath: '/tmp/voice.mp3',
    videoPath: '/tmp/avatar.mp4', lipSyncStatus: 'unverified'
  }];

  assert.throws(
    () => validateRenderInput({ preview: false, scenes, assets }),
    /verified lip-sync/
  );
  assert.doesNotThrow(() => validateRenderInput({ preview: true, scenes, assets }));

  assets[0]!.lipSyncStatus = 'verified';
  assert.doesNotThrow(() => validateRenderInput({ preview: false, scenes, assets }));
});

test('caption pipeline preserves Indonesian and English provider text', () => {
  const cues = buildCaptionCues([
    { text: 'Selamat', startMs: 0, endMs: 240 },
    { text: 'datang', startMs: 250, endMs: 480 },
    { text: 'di', startMs: 490, endMs: 580 },
    { text: 'Arena.', startMs: 590, endMs: 900 },
    { text: 'Welcome', startMs: 1100, endMs: 1400 },
    { text: 'back!', startMs: 1410, endMs: 1700 }
  ]);
  const srt = toSrt(cues);
  assert.match(srt, /Selamat datang di Arena\./);
  assert.match(srt, /Welcome back!/);
});

test('renderer accepts short timelines and rejects timelines beyond the long-debate scene cap', () => {
  const short = [{ sceneId: 'short-1', kind: 'judge-reveal', durationMs: 1000 }];
  assert.doesNotThrow(() => validateRenderInput({ preview: true, scenes: short, assets: [] }));

  const long = Array.from({ length: 1000 }, (_, index) => ({
    sceneId: 'long-' + index, kind: 'judge-reveal', durationMs: 1000
  }));
  assert.doesNotThrow(() => validateRenderInput({ preview: false, scenes: long, assets: [] }));
  assert.throws(() => validateRenderInput({
    preview: false,
    scenes: [...long, { sceneId: 'overflow', kind: 'judge-reveal', durationMs: 1000 }],
    assets: []
  }), /exceeds the allowed scene count/);
});

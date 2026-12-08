import test from 'node:test';
import assert from 'node:assert/strict';
import { buildCaptionCues, toSrt } from '../src/renderer/captions.js';
import { compositionDuration, normalizeScenes } from '../src/renderer/timeline.js';
import { validateRenderInput } from '../src/renderer/quality.js';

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
  assert.deepEqual(preview.map((scene) => scene.kind), ['opening', 'speaker', 'judge-reveal', 'verdict']);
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

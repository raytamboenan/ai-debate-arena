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

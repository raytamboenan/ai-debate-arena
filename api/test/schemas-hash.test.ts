import test from 'node:test';
import assert from 'node:assert/strict';
import { canonicalJson, sha256Json } from '../src/hash.js';
import { createProjectSchema, patchProjectSchema, uploadUrlSchema } from '../src/schemas.js';

const match = {
  id: 'match-hash-01',
  topic: 'A universal debate topic',
  teamA: { name: 'Team A' },
  teamB: { name: 'Team B' },
  turns: [
    { id: 'turn-1', round: 1, stage: 'Opening statement', team: 'A', response: 'A response' }
  ]
};

test('canonical JSON and snapshot hash do not depend on object key order', () => {
  const first = { topic: 'A topic', teams: { a: 'A', b: 'B' } };
  const second = { teams: { b: 'B', a: 'A' }, topic: 'A topic' };
  assert.equal(canonicalJson(first), canonicalJson(second));
  assert.equal(sha256Json(first), sha256Json(second));
});

test('snapshot hash changes when a selected match response changes', () => {
  const first = sha256Json(match);
  const changed = {
    ...match,
    turns: [{ ...match.turns[0], response: 'A revised response' }]
  };
  assert.notEqual(first, sha256Json(changed));
});

test('project creation schema applies safe defaults without discarding snapshot fields', () => {
  const parsed = createProjectSchema.parse({
    schemaVersion: 1,
    matchSnapshot: { ...match, extraSourceField: 'preserved' }
  });
  assert.deepEqual(parsed.config, {});
  assert.deepEqual(parsed.scenePlan, []);
  assert.deepEqual(parsed.sceneOverrides, {});
  assert.equal(parsed.matchSnapshot.extraSourceField, 'preserved');
  assert.deepEqual(parsed.matchSnapshot.judges, []);
});

test('project patch must contain at least one supported field', () => {
  assert.equal(patchProjectSchema.safeParse({}).success, false);
  assert.equal(patchProjectSchema.safeParse({ sceneOverrides: { sceneA: { shotId: 'two-shot' } } }).success, true);
});

test('upload schema accepts only allowlisted media content types', () => {
  const valid = uploadUrlSchema.safeParse({
    kind: 'voice_audio',
    filename: 'team-a.wav',
    contentType: 'audio/wav',
    sizeBytes: 2048
  });
  const invalid = uploadUrlSchema.safeParse({
    kind: 'voice_audio',
    filename: 'payload.bin',
    contentType: 'application/octet-stream',
    sizeBytes: 2048
  });
  assert.equal(valid.success, true);
  assert.equal(invalid.success, false);
});

test('music bed uploads accept only MP3/WAV with explicit commercial-use rights metadata', () => {
  const base = {
    kind: 'music_bed' as const,
    filename: 'arena-theme.mp3',
    contentType: 'audio/mpeg' as const,
    sizeBytes: 8192,
    metadata: {
      rightsConfirmed: true as const,
      licenseType: 'licensed' as const,
      attribution: 'Composer and license reference'
    }
  };
  assert.equal(uploadUrlSchema.safeParse(base).success, true);
  assert.equal(uploadUrlSchema.safeParse({ ...base, contentType: 'audio/wav', filename: 'arena-theme.wav' }).success, true);
  assert.equal(uploadUrlSchema.safeParse({ ...base, metadata: undefined }).success, false);
  assert.equal(uploadUrlSchema.safeParse({
    ...base,
    metadata: { ...base.metadata, rightsConfirmed: false }
  }).success, false);
  assert.equal(uploadUrlSchema.safeParse({ ...base, contentType: 'video/mp4' }).success, false);
  assert.equal(uploadUrlSchema.safeParse({
    ...base,
    metadata: { ...base.metadata, licenseType: 'unknown' }
  }).success, false);
});

test('listener reaction uploads require MP4, assigned-avatar metadata, and an explicit rights attestation', () => {
  const base = {
    kind: 'listener_reaction' as const,
    filename: 'team-b-attentive.mp4',
    contentType: 'video/mp4' as const,
    sizeBytes: 4096,
    metadata: {
      team: 'B' as const,
      avatarId: 'avatar-marcus',
      expression: 'attentive' as const,
      rightsConfirmed: true as const
    }
  };
  assert.equal(uploadUrlSchema.safeParse(base).success, true);
  assert.equal(uploadUrlSchema.safeParse({ ...base, metadata: undefined }).success, false);
  assert.equal(uploadUrlSchema.safeParse({ ...base, contentType: 'audio/mpeg' }).success, false);
  assert.equal(uploadUrlSchema.safeParse({
    ...base,
    metadata: { ...base.metadata, rightsConfirmed: false }
  }).success, false);
  assert.equal(uploadUrlSchema.safeParse({
    ...base,
    metadata: { ...base.metadata, expression: 'angry' }
  }).success, false);
});

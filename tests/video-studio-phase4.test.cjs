const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function loadScript(relativePath) {
  const window = {};
  const document = { readyState: 'complete', addEventListener() {}, getElementById() { return null; } };
  const source = fs.readFileSync(path.join(__dirname, '..', relativePath), 'utf8');
  vm.runInNewContext(source, { window, document, Date, Math, JSON, String, Array, Object, Number, Boolean });
  return window;
}

test('sample avatar and voice catalog entries are clearly preview-only and not rights-approved', () => {
  const window = loadScript('frontend-modules/avatar-library.js');
  const library = window.ADAVideoStudioLibrary;
  assert.equal(library.avatars.length, 6);
  assert.equal(library.voices.length, 6);
  for (const avatar of library.avatars) {
    assert.equal(avatar.status, 'preview-only');
    assert.equal(avatar.commercialUseApproved, false);
    assert.equal(avatar.previewImageUrl, null);
  }
  for (const voice of library.voices) {
    assert.equal(voice.status, 'preview-only');
    assert.equal(voice.commercialUseApproved, false);
    assert.ok(Array.isArray(voice.roles));
    assert.ok(voice.previewText.length >= 8);
  }
});

test('video project keeps distinct team identities and a voice-only moderator role', () => {
  const window = loadScript('frontend-modules/video-studio-schema.js');
  const match = {
    id: 'phase4-match-01',
    topic: 'Should AI be regulated?',
    teamA: { name: 'Team A', side: 'PRO' },
    teamB: { name: 'Team B', side: 'CONTRA' },
    turns: [
      { id: 'turn-01', round: 1, stage: 'Opening statement', team: 'A', response: 'Opening case.' },
      { id: 'turn-02', round: 1, stage: 'Argument exchange', team: 'B', response: 'A response.' }
    ],
    judges: [],
    status: 'completed'
  };
  const project = window.ADAVideoStudioSchema.createProjectDraft(match);
  assert.notEqual(project.config.avatarAssignments.A, project.config.avatarAssignments.B);
  assert.equal(project.config.voiceAssignments.A, 'voice-nadia-id');
  assert.equal(project.config.voiceAssignments.B, 'voice-arya-id');
  assert.equal(project.config.voiceAssignments.moderator, 'voice-moderator-id');
  assert.equal(Object.prototype.hasOwnProperty.call(project.config.avatarAssignments, 'moderator'), false);
  assert.match(project.scenePlan[0].note, /Moderator narration only/);
});

test('Video Studio exposes explicit estimate and confirmation steps instead of auto-generating paid media', () => {
  const source = fs.readFileSync(path.join(__dirname, '..', 'frontend-modules', 'video-studio.js'), 'utf8');
  assert.match(source, /data-studio-action="estimate-media"/);
  assert.match(source, /data-studio-action="confirm-media"/);
  assert.match(source, /Estimate generation cost/);
  assert.match(source, /Confirm cost and generate/);
  assert.match(source, /Moderator narration is voice-only/);
  assert.match(source, /never a debate transcript/);
});

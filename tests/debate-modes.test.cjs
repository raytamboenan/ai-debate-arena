const test = require('node:test');
const assert = require('node:assert/strict');
const modes = require('../frontend-modules/debate-modes.js');

test('automatic round plan never falls below five rounds', () => {
  assert.equal(modes.recommendRoundCount('', ''), 5);
  assert.equal(modes.createRoundPlan('A general proposition', '', 'auto').length, 5);
});

test('topic complexity increases the local recommendation without using an AI provider', () => {
  assert.equal(modes.recommendRoundCount('Artificial intelligence in education', ''), 6);
  assert.ok(modes.recommendRoundCount('Government policy for technology, healthcare, education and economic reform', '') >= 7);
  assert.ok(modes.recommendRoundCount('Global international climate policy', '') >= 8);
  assert.equal(modes.recommendRoundCount('A systemic multidimensional comprehensive policy question', ''), 9);
});

test('manual round-count selection is clamped to the supported five-to-nine range', () => {
  assert.equal(modes.createRoundPlan('Any topic', '', '3').length, 5);
  assert.equal(modes.createRoundPlan('Any topic', '', '7').length, 7);
  assert.equal(modes.createRoundPlan('Any topic', '', '20').length, 9);
});

test('every plan preserves the five core debate stages and ends with closing statements', () => {
  const plan = modes.createRoundPlan('Any topic', '', '8');
  const keys = plan.map((round) => round.key);
  for (const key of ['opening', 'main-arguments', 'evidence-analysis', 'rebuttal', 'closing']) {
    assert.ok(keys.includes(key), 'missing core stage: ' + key);
  }
  assert.equal(plan[0].key, 'opening');
  assert.equal(plan.at(-1).key, 'closing');
  assert.deepEqual(plan.map((round) => round.number), [1, 2, 3, 4, 5, 6, 7, 8]);
});

test('each planned round gives both teams one turn and alternates the opening team', () => {
  const plan = modes.createRoundPlan('Any topic', '', '6');
  const turns = modes.createPlannedTurns(plan, 'B', (round, stage, team) => ({ round, stage, team }));
  assert.equal(turns.length, 12);
  for (let index = 0; index < plan.length; index += 1) {
    const pair = turns.slice(index * 2, index * 2 + 2);
    assert.equal(pair[0].round, plan[index].number);
    assert.equal(pair[1].round, plan[index].number);
    assert.deepEqual(pair.map((turn) => turn.team), index % 2 === 0 ? ['B', 'A'] : ['A', 'B']);
  }
});

test('planned turns reject a plan shorter than five rounds', () => {
  assert.throws(() => modes.createPlannedTurns([], 'A', () => ({})), /at least five rounds/);
});

test('participant types determine whether the manual workflow needs a copy-paste prompt', () => {
  assert.equal(modes.participantTypeLabel('human'), 'Manusia · input langsung');
  assert.equal(modes.participantNeedsPrompt('human'), false);
  assert.equal(modes.participantNeedsPrompt('ai-manual'), true);
  assert.equal(modes.participantNeedsPrompt('custom'), true);
});

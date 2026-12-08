import test from 'node:test';
import assert from 'node:assert/strict';
import { buildFinalVerdict, buildResponseJudgeCard, resolveResponseEvaluation } from '../src/renderer/judging.js';

const pairedScores = (a: number, b: number) => ({
  logic: { a, b },
  evidence: { a, b },
  rebuttal: { a, b },
  depth: { a, b },
  clarity: { a, b }
});

const responseScores = (value: number) => ({
  logic: value,
  evidence: value,
  rebuttal: value,
  depth: value,
  clarity: value
});

test('response score card displays judge identity, model, rationale, and a provisional average', () => {
  const card = buildResponseJudgeCard({
    id: 'turn-01', round: 2, stage: 'Rebuttal', team: 'B'
  }, {
    status: 'partial',
    judges: [
      {
        judgeId: 'judge-1', provider: 'openai-compatible', model: 'model-alpha',
        status: 'completed', scores: responseScores(18), rationale: 'Directly answers the core argument.'
      },
      {
        judgeId: 'manual-judge-2', model: 'manual-entry',
        source: 'manual', status: 'completed', scores: responseScores(16), rationale: 'Good evidence, but limited depth.'
      },
      {
        judgeId: 'judge-3', model: 'model-gamma', status: 'running'
      }
    ]
  }, 'Team B');
  assert.equal(card.turnId, 'turn-01');
  assert.equal(card.speakerName, 'Team B');
  assert.equal(card.speakerTeam, 'B');
  assert.equal(card.status, 'partial');
  assert.equal(card.completedCount, 2);
  assert.equal(card.averageScore, 85);
  assert.equal(card.judges[0]?.name, 'Judge 1');
  assert.equal(card.judges[0]?.model, 'model-alpha');
  assert.equal(card.judges[0]?.total, 90);
  assert.equal(card.judges[0]?.rationale, 'Directly answers the core argument.');
  assert.equal(card.judges[1]?.source, 'manual');
  assert.equal(card.judges[2]?.status, 'running');
});

test('response score card does not promote completed entries with invalid rubric scores', () => {
  const card = buildResponseJudgeCard({
    id: 'turn-invalid', round: 1, stage: 'Opening', team: 'A'
  }, {
    status: 'completed',
    judges: [{
      judgeId: 'judge-1',
      status: 'completed',
      scores: { logic: 20, evidence: 20, rebuttal: 20, depth: 20, clarity: 21 },
      rationale: 'Invalid score fixture.'
    }]
  }, 'Team A');
  assert.equal(card.completedCount, 0);
  assert.equal(card.averageScore, null);
  assert.equal(card.judges[0]?.status, 'invalid');
  assert.equal(card.judges[0]?.total, null);
});

test('final verdict averages exactly five completed match-level judges', () => {
  const verdict = buildFinalVerdict({
    teamA: { name: 'Team A · PRO' },
    teamB: { name: 'Team B · CONTRA' },
    judges: Array.from({ length: 5 }, (_, index) => ({
      name: 'Independent Judge ' + (index + 1),
      model: 'judge-model-' + (index + 1),
      completed: true,
      scores: pairedScores(15, 12),
      notes: 'Team A carried the stronger supported case.'
    }))
  });
  assert.equal(verdict.status, 'completed');
  assert.equal(verdict.judgeCount, 5);
  assert.equal(verdict.winner, 'A');
  assert.equal(verdict.teamA.name, 'Team A · PRO');
  assert.equal(verdict.teamA.score, 75);
  assert.equal(verdict.teamB.score, 60);
  assert.equal(verdict.criteria[0]?.scoreA, 15);
  assert.equal(verdict.criteria[0]?.scoreB, 12);
  assert.equal(verdict.judges[0]?.scoreA, 75);
  assert.equal(verdict.judges[0]?.scoreB, 60);
  assert.equal(verdict.judges[0]?.winner, 'A');
  assert.equal(verdict.judges[0]?.rationale, 'Team A carried the stronger supported case.');
});

test('final verdict remains pending and never declares a winner with fewer than five judges', () => {
  const verdict = buildFinalVerdict({
    teamA: { name: 'Team A' },
    teamB: { name: 'Team B' },
    judges: Array.from({ length: 4 }, (_, index) => ({
      name: 'Judge ' + (index + 1),
      model: 'model-' + (index + 1),
      completed: true,
      scores: pairedScores(18, 15),
      notes: 'Completed individual review.'
    }))
  });
  assert.equal(verdict.status, 'pending');
  assert.equal(verdict.judgeCount, 4);
  assert.equal(verdict.winner, null);
  assert.equal(verdict.teamA.score, null);
  assert.equal(verdict.teamB.score, null);
  assert.equal(verdict.judges[0]?.scoreA, 90);
  assert.equal(verdict.judges[0]?.scoreB, 75);
});

test('final verdict rejects incomplete or invalid rubric entries even when marked completed', () => {
  const judges = Array.from({ length: 5 }, (_, index) => ({
    name: 'Judge ' + (index + 1),
    model: 'model-' + (index + 1),
    completed: true,
    scores: pairedScores(14, 13),
    notes: 'A complete rationale.'
  }));
  judges[4]!.scores.clarity.b = 25;
  const verdict = buildFinalVerdict({
    teamA: { name: 'Team A' },
    teamB: { name: 'Team B' },
    judges
  });
  assert.equal(verdict.status, 'pending');
  assert.equal(verdict.judgeCount, 4);
  assert.equal(verdict.winner, null);
  assert.equal(verdict.judges[4]?.completed, false);
  assert.equal(verdict.judges[4]?.scoreA, null);
});

test('final verdict identifies a genuine draw when all five judges produce equal team totals', () => {
  const verdict = buildFinalVerdict({
    teamA: { name: 'Team A' },
    teamB: { name: 'Team B' },
    judges: Array.from({ length: 5 }, (_, index) => ({
      name: 'Judge ' + (index + 1),
      model: 'model-' + (index + 1),
      completed: true,
      scores: pairedScores(14, 14),
      notes: 'The debate is evenly matched.'
    }))
  });
  assert.equal(verdict.status, 'completed');
  assert.equal(verdict.winner, 'DRAW');
  assert.equal(verdict.teamA.score, 70);
  assert.equal(verdict.teamB.score, 70);
});

test('response evaluation selection prefers a matching backend batch and rejects stale data', () => {
  const snapshot = {
    responseHash: 'current-hash',
    status: 'completed',
    judges: [{ judgeId: 'manual-judge-1', status: 'completed' }]
  };
  const matchingBackend = {
    responseHash: 'current-hash',
    status: 'partial',
    judges: [{ judgeId: 'judge-1', status: 'running' }]
  };
  assert.equal(
    resolveResponseEvaluation('current-hash', matchingBackend, snapshot)?.status,
    'partial'
  );

  const staleBackend = {
    responseHash: 'old-hash',
    status: 'completed',
    judges: [{ judgeId: 'judge-old', status: 'completed' }]
  };
  assert.equal(
    resolveResponseEvaluation('current-hash', staleBackend, snapshot),
    snapshot
  );

  const staleSnapshot = { responseHash: 'old-hash', status: 'completed', judges: [] };
  assert.equal(
    resolveResponseEvaluation('current-hash', staleBackend, staleSnapshot),
    undefined
  );
  assert.equal(resolveResponseEvaluation('current-hash', null, undefined), undefined);
});

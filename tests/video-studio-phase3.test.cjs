const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const source = fs.readFileSync(path.join(__dirname, '..', 'frontend-modules', 'judge-evaluations.js'), 'utf8');

function boot() {
  const listeners = {};
  const window = {
    localStorage: { getItem() { return null; }, setItem() {} },
    ADAVideoStudioAPI: { isReady() { return false; } },
    setTimeout,
    clearTimeout
  };
  const document = {
    addEventListener(type, handler) { listeners[type] = handler; },
    getElementById() { return null; },
    querySelectorAll() { return []; }
  };
  const context = vm.createContext({ window, document, console, Date, Math, JSON, String, Array, Object, Number, Boolean });
  vm.runInContext(source, context);
  return window.ADAJudgeEvaluations;
}

test('response evaluation panel offers manual fallback and does not claim AI is connected', () => {
  const module = boot();
  const html = module.render({
    id: 'turn-01',
    response: 'A completed response',
    judgeEvaluations: { status: 'not-requested', rubricVersion: 'arena-rubric-v1', judges: [] }
  });
  assert.match(html, /Five independent judges/);
  assert.match(html, /Evaluate with 5 AI judges/);
  assert.match(html, /disabled/);
  assert.match(html, /Manual score entry/);
  assert.match(html, /Manual entry remains available offline/);
});

test('five completed manual entries show an explicitly manual average', () => {
  const module = boot();
  const judges = Array.from({ length: 5 }, (_, index) => ({
    judgeId: 'manual-judge-' + (index + 1),
    name: 'Judge ' + (index + 1),
    source: 'manual',
    model: 'manual-entry',
    status: 'completed',
    total: 80 + index,
    rationale: 'A reasoned manual assessment.'
  }));
  const html = module.render({
    id: 'turn-02',
    response: 'Another completed response',
    judgeEvaluations: { mode: 'manual-local', status: 'completed', judges }
  });
  assert.match(html, /Rata-rata lima juri: 82.0\/100/);
  assert.match(html, /MANUAL/);
  assert.match(html, /Five independent judges/);
});

test('incomplete evaluation does not fabricate a five-judge average', () => {
  const module = boot();
  const html = module.render({
    id: 'turn-03',
    response: 'A response with only one score',
    judgeEvaluations: {
      mode: 'manual-local',
      status: 'needs_manual',
      judges: [{ judgeId: 'manual-judge-1', source: 'manual', status: 'completed', total: 90 }]
    }
  });
  assert.match(html, /Rata-rata sementara \(1\/5\): 90\.0\/100/);
  assert.match(html, /Rata-rata sementara/);
});

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.resolve(__dirname, '..');
const read = (file) => fs.readFileSync(path.join(root, file), 'utf8');

function createMatch() {
  return {
    id: 'match-fixture-01',
    topic: 'Should artificial intelligence be regulated?',
    context: 'A topic-neutral fixture for the Video Studio.',
    teamA: { name: 'Team A', side: 'PRO' },
    teamB: { name: 'Team B', side: 'CONTRA' },
    turns: [
      { id: 'turn-a1', round: 1, stage: 'Opening statement', team: 'A', response: 'Team A opening response.', responseVersion: 1 },
      { id: 'turn-b1', round: 1, stage: 'Argument exchange', team: 'B', response: 'Team B rebuttal response.', responseVersion: 1 }
    ],
    judges: Array.from({ length: 5 }, (_, index) => ({
      name: 'Judge ' + (index + 1),
      completed: false,
      scores: {}
    })),
    status: 'debate',
    updatedAt: '2026-12-07T00:00:00.000Z'
  };
}

function bootStudio(match) {
  const storage = new Map();
  storage.set('ai-debate-arena-v1', JSON.stringify({ matches: [match], currentMatchId: match.id }));
  const localStorage = {
    getItem(key) { return storage.has(key) ? storage.get(key) : null; },
    setItem(key, value) { storage.set(key, String(value)); },
    removeItem(key) { storage.delete(key); }
  };
  let id = 0;
  const window = {
    localStorage,
    crypto: { randomUUID() { id += 1; return 'fixture-uuid-' + id; } },
    setTimeout,
    clearTimeout
  };
  const listeners = {};
  const rootElement = {
    innerHTML: '',
    addEventListener(type, handler) { listeners[type] = handler; }
  };
  const document = {
    readyState: 'complete',
    getElementById(elementId) { return elementId === 'video-studio-view' ? rootElement : null; },
    querySelector() { return null; },
    addEventListener() {}
  };
  const context = vm.createContext({ window, document, console, Date, Math, JSON, String, Array, Object, Number, Boolean, Error, encodeURIComponent });
  vm.runInContext(read('frontend-modules/video-studio-schema.js'), context);
  vm.runInContext(read('frontend-modules/api-client.js'), context);
  vm.runInContext(read('frontend-modules/avatar-library.js'), context);
  vm.runInContext(read('frontend-modules/video-studio.js'), context);
  return { window, rootElement, listeners, storage };
}

test('project draft is versioned and does not duplicate response text', () => {
  const match = createMatch();
  const app = bootStudio(match);
  const draft = app.window.ADAVideoStudioSchema.createProjectDraft(match);

  assert.equal(app.window.ADAVideoStudioSchema.validateProject(draft), true);
  assert.equal(draft.schemaVersion, 1);
  assert.equal(draft.matchId, match.id);
  assert.equal(draft.matchSummary.completedTurns, 2);
  assert.equal(draft.scenePlan.filter((scene) => scene.kind === 'judge-reveal').length, 2);
  assert.equal(JSON.stringify(draft).includes('Team A opening response.'), false);
  assert.equal(JSON.stringify(draft).includes('Team B rebuttal response.'), false);
});

test('snapshot hash changes when debate content changes', () => {
  const match = createMatch();
  const app = bootStudio(match);
  const before = app.window.ADAVideoStudioSchema.hashSnapshot(match);
  match.turns[0].response = 'Edited opening response.';
  const after = app.window.ADAVideoStudioSchema.hashSnapshot(match);

  assert.notEqual(before, after);
});

test('scene planner marks response-level judge cards as not configured', () => {
  const match = createMatch();
  const app = bootStudio(match);
  const scenes = app.window.ADAVideoStudioSchema.buildScenePlan(match);
  const judgeScenes = scenes.filter((scene) => scene.kind === 'judge-reveal');

  assert.equal(judgeScenes.length, 2);
  assert.ok(judgeScenes.every((scene) => scene.availability === 'not-configured'));
  assert.ok(scenes.some((scene) => scene.kind === 'opening'));
  assert.ok(scenes.some((scene) => scene.kind === 'verdict'));
  assert.ok(scenes.some((scene) => scene.kind === 'closing'));
  const listenerScenes = scenes.filter((scene) => scene.kind === 'listener');
  assert.equal(listenerScenes.length, 2);
  assert.ok(listenerScenes.every((scene) => scene.reaction === 'attentive'));
});

test('Studio renders a local project draft without a backend or media upload', () => {
  const match = createMatch();
  const app = bootStudio(match);
  app.window.ADAVideoStudio.render();

  assert.match(app.rootElement.innerHTML, /Create video project/);
  assert.match(app.rootElement.innerHTML, /Phase 4 provider integration/);

  const button = {
    getAttribute(name) { return name === 'data-studio-action' ? 'create-project' : null; }
  };
  app.listeners.click({
    target: {
      closest(selector) { return selector === '[data-studio-action]' ? button : null; }
    }
  });

  const saved = JSON.parse(app.window.localStorage.getItem('ai-debate-video-projects-v1'));
  assert.equal(saved.projects.length, 1);
  assert.equal(app.window.ADAVideoStudioSchema.validateProject(saved.projects[0]), true);
  assert.match(app.rootElement.innerHTML, /Scene preview/);
  assert.match(app.rootElement.innerHTML, /Render final video/);
  assert.match(app.rootElement.innerHTML, /LAYOUT MOCKUP/);
  assert.equal(JSON.stringify(saved).includes('Team A opening response.'), false);
});

test('Studio exposes reaction upload, expression, and camera controls for listener scenes', () => {
  const match = createMatch();
  const app = bootStudio(match);
  app.window.ADAVideoStudio.render();
  const createButton = {
    getAttribute(name) { return name === 'data-studio-action' ? 'create-project' : null; }
  };
  app.listeners.click({
    target: { closest(selector) { return selector === '[data-studio-action]' ? createButton : null; } }
  });

  const saved = JSON.parse(app.window.localStorage.getItem('ai-debate-video-projects-v1'));
  const listener = saved.projects[0].scenePlan.find((scene) => scene.kind === 'listener');
  assert.ok(listener);
  const selectButton = {
    getAttribute(name) {
      if (name === 'data-studio-action') return 'select-scene';
      if (name === 'data-scene-id') return listener.sceneId;
      return null;
    }
  };
  app.listeners.click({
    target: { closest(selector) { return selector === '[data-studio-action]' ? selectButton : null; } }
  });

  assert.match(app.rootElement.innerHTML, /Listener reaction asset/);
  assert.match(app.rootElement.innerHTML, /LISTENER EXPRESSION/);
  assert.match(app.rootElement.innerHTML, /CAMERA MOTION/);
  assert.match(app.rootElement.innerHTML, /data-listener-reaction-file/);
  assert.match(app.rootElement.innerHTML, /permission to use it commercially/);
});

test('Studio exposes music upload, voice gain, and automatic ducking controls', () => {
  const match = createMatch();
  const app = bootStudio(match);
  app.window.ADAVideoStudio.render();
  const createButton = {
    getAttribute(name) { return name === 'data-studio-action' ? 'create-project' : null; }
  };
  app.listeners.click({
    target: { closest(selector) { return selector === '[data-studio-action]' ? createButton : null; } }
  });

  const saved = JSON.parse(app.window.localStorage.getItem('ai-debate-video-projects-v1'));
  assert.equal(saved.projects[0].config.music.duckingEnabled, true);
  assert.equal(saved.projects[0].config.audio.voiceLevel, 100);
  assert.match(app.rootElement.innerHTML, /Audio production mix/);
  assert.match(app.rootElement.innerHTML, /data-music-bed-file/);
  assert.match(app.rootElement.innerHTML, /MUSIC LICENSE/);
  assert.match(app.rootElement.innerHTML, /permission to use it commercially/);
  assert.match(app.rootElement.innerHTML, /VOICE LEVEL/);
  assert.match(app.rootElement.innerHTML, /Automatic voice ducking/);
  assert.match(app.rootElement.innerHTML, /DUCKING DEPTH/);

  app.listeners.change({
    target: {
      value: '110',
      matches(selector) { return selector === '[data-config-setting="voiceLevel"]'; }
    }
  });
  const updated = JSON.parse(app.window.localStorage.getItem('ai-debate-video-projects-v1'));
  assert.equal(updated.projects[0].config.audio.voiceLevel, 110);
});

test('Studio displays the final video QA report and quality-check failure details', () => {
  const app = bootStudio(createMatch());
  app.window.ADAVideoStudio.render();
  const createButton = {
    getAttribute(name) { return name === 'data-studio-action' ? 'create-project' : null; }
  };
  app.listeners.click({
    target: { closest(selector) { return selector === '[data-studio-action]' ? createButton : null; } }
  });

  const saved = JSON.parse(app.window.localStorage.getItem('ai-debate-video-projects-v1'));
  saved.projects[0].renderJob = {
    status: 'completed',
    stage: 'completed',
    progress: 100,
    segments: { total: 5, completed: 5 },
    result: {
      qualityReport: {
        status: 'passed',
        profile: 'ada-master-1080p30',
        video: { audio: { maxVolumeDb: -1.2 } },
        captions: { cueCount: 24 }
      }
    }
  };
  app.window.localStorage.setItem('ai-debate-video-projects-v1', JSON.stringify(saved));
  app.window.ADAVideoStudio.render();

  assert.match(app.rootElement.innerHTML, /FINAL VIDEO QA · PASSED/);
  assert.match(app.rootElement.innerHTML, /H\.264 · AAC · 1920×1080 · 30 FPS/);
  assert.match(app.rootElement.innerHTML, /Audio peak -1\.2 dBFS · 24 subtitle cues/);
  assert.match(app.rootElement.innerHTML, /Phase 9 · Resumable/);
  assert.match(app.rootElement.innerHTML, /5\/5 segments/);

  saved.projects[0].renderJob = {
    status: 'failed',
    stage: 'failed',
    progress: 96,
    errorCode: 'RENDER_OUTPUT_INVALID',
    errorMessage: 'The master video must be exactly 1920×1080.'
  };
  app.window.localStorage.setItem('ai-debate-video-projects-v1', JSON.stringify(saved));
  app.window.ADAVideoStudio.render();
  assert.match(app.rootElement.innerHTML, /FINAL VIDEO QA · FAILED/);
  assert.match(app.rootElement.innerHTML, /RENDER_OUTPUT_INVALID/);
  assert.match(app.rootElement.innerHTML, /exactly 1920×1080/);
});

test('API client remains offline until a backend URL is configured', async () => {
  const app = bootStudio(createMatch());
  assert.equal(app.window.ADAVideoStudioAPI.isConfigured(), false);
  await assert.rejects(
    app.window.ADAVideoStudioAPI.createProject({}),
    /Backend Video Studio belum dikonfigurasi/
  );
});

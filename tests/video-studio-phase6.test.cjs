const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const appSource = fs.readFileSync(path.join(__dirname, '..', 'app.js'), 'utf8');

function legacyMatch(id = 'legacy-match-01') {
  return {
    id,
    topic: 'Should AI be regulated?',
    createdAt: '2026-12-01T10:00:00.000Z',
    updatedAt: '2026-12-01T10:00:00.000Z',
    teamA: { name: 'Team A', side: 'PRO' },
    teamB: { name: 'Team B', side: 'CONTRA' },
    turns: [
      { round: 1, stage: 'Opening statement', team: 'A', response: 'A saved legacy response.' }
    ],
    judges: [],
    status: 'debate'
  };
}

function bootApp(initialData) {
  const values = new Map([['ai-debate-arena-v1', JSON.stringify(initialData)]]);
  const storage = {
    getItem(key) { return values.has(key) ? values.get(key) : null; },
    setItem(key, value) { values.set(key, String(value)); },
    removeItem(key) { values.delete(key); }
  };

  class FakeElement {
    constructor(id) {
      this.id = id;
      this.listeners = {};
      this.textContent = '';
      this.innerHTML = '';
      this.value = '';
      this.files = [];
      this.classList = {
        add() {},
        remove() {},
        toggle() {}
      };
    }
    addEventListener(type, handler) { this.listeners[type] = handler; }
    click() {}
    remove() {}
  }

  const elements = new Map();
  const getElement = (id) => {
    if (!elements.has(id)) elements.set(id, new FakeElement(id));
    return elements.get(id);
  };

  class FakeFileReader {
    readAsText(file) {
      this.result = file.text;
      if (typeof this.onload === 'function') this.onload();
    }
  }

  let exportedBlob = null;
  const urlApi = {
    createObjectURL(blob) {
      exportedBlob = blob;
      return 'blob:phase6-fixture';
    },
    revokeObjectURL() {}
  };

  const document = {
    body: { appendChild() {} },
    querySelector() { return null; },
    getElementById(id) { return getElement(id); },
    createElement(id) { return new FakeElement(id); },
    addEventListener() {}
  };
  const window = {
    addEventListener() {},
    scrollTo() {}
  };

  const context = vm.createContext({
    window,
    document,
    localStorage: storage,
    FileReader: FakeFileReader,
    Blob,
    URL: urlApi,
    console,
    Date,
    Math,
    JSON,
    String,
    Array,
    Object,
    Number,
    Boolean,
    Error,
    setTimeout() { return 1; },
    clearTimeout() {}
  });

  vm.runInContext(appSource, context, { filename: 'app.js' });
  return { storage, elements, get exportedBlob() { return exportedBlob; } };
}

function readSavedMatch(app) {
  const saved = JSON.parse(app.storage.getItem('ai-debate-arena-v1'));
  assert.equal(saved.matches.length, 1);
  return saved.matches[0];
}

test('legacy localStorage matches migrate in place without losing debate history', () => {
  const match = legacyMatch();
  const app = bootApp({ matches: [match], currentMatchId: match.id });
  const migrated = readSavedMatch(app);

  assert.equal(migrated.id, 'legacy-match-01');
  assert.equal(migrated.topic, 'Should AI be regulated?');
  assert.equal(migrated.mode, 'manual');
  assert.equal(migrated.teamA.participantType, 'human');
  assert.equal(migrated.teamB.participantType, 'human');
  assert.equal(migrated.teamA.participantTypeDetail, '');
  assert.equal(migrated.schemaVersion, 1);
  assert.equal(migrated.turns[0].id, 'turn-legacy-match-01-1');
  assert.equal(migrated.turns[0].response, 'A saved legacy response.');
  assert.equal(migrated.turns[0].responseVersion, 1);
  assert.deepEqual(
    JSON.parse(JSON.stringify(migrated.turns[0].judgeEvaluations)),
    { status: 'not-requested', rubricVersion: 'arena-rubric-v1', judges: [] }
  );
});

test('legacy AI model profiles migrate as external AI participants', () => {
  const match = legacyMatch('legacy-ai-match');
  match.teamA.model = 'ChatGPT';
  match.teamB.model = 'Gemini';
  const app = bootApp({ matches: [match], currentMatchId: match.id });
  const migrated = readSavedMatch(app);

  assert.equal(migrated.mode, 'manual');
  assert.equal(migrated.teamA.participantType, 'ai');
  assert.equal(migrated.teamB.participantType, 'ai');
});

test('legacy JSON backups import safely and remain exportable as version 3', async () => {
  const app = bootApp({ matches: [], currentMatchId: null });
  const fileInput = app.elements.get('import-file');
  assert.ok(fileInput?.listeners.change);

  fileInput.listeners.change({
    target: {
      files: [{ text: JSON.stringify({ version: 2, matches: [legacyMatch('backup-match-01')] }) }]
    }
  });

  const imported = readSavedMatch(app);
  assert.equal(imported.id, 'backup-match-01');
  assert.equal(imported.turns[0].id, 'turn-backup-match-01-1');
  assert.equal(imported.turns[0].responseVersion, 1);

  const backupButton = app.elements.get('backup-button');
  assert.ok(backupButton?.listeners.click);
  backupButton.listeners.click();

  assert.ok(app.exportedBlob);
  const exported = JSON.parse(await app.exportedBlob.text());
  assert.equal(exported.app, 'AI Debate Arena');
  assert.equal(exported.version, 3);
  assert.equal(exported.matches.length, 1);
  assert.equal(exported.matches[0].turns[0].response, 'A saved legacy response.');
});

test('frontend sources do not contain backend credential variable names', () => {
  const frontendFiles = [
    'app.js',
    'frontend-modules/api-client.js',
    'frontend-modules/video-studio.js',
    'frontend-modules/avatar-library.js',
    'frontend-modules/judge-evaluations.js'
  ];
  const secretNames = /\b(?:JWT_SECRET|S3_SECRET_ACCESS_KEY|MEDIA_TTS_API_KEY|MEDIA_AVATAR_API_KEY|JUDGE_[1-5]_API_KEY)\b/;
  for (const relativePath of frontendFiles) {
    const source = fs.readFileSync(path.join(__dirname, '..', relativePath), 'utf8');
    assert.doesNotMatch(source, secretNames, relativePath + ' must not contain backend secret variable names');
  }
});

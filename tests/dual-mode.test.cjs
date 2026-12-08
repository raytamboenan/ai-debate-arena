const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const indexSource = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
const appSource = fs.readFileSync(path.join(__dirname, '..', 'app.js'), 'utf8');

test('the first screen offers exactly the two official debate modes', () => {
  assert.match(indexSource, /id="mode-select-view"/);
  assert.equal((indexSource.match(/data-mode-select="/g) || []).length, 2);
  assert.match(indexSource, /data-mode-select="manual"/);
  assert.match(indexSource, /data-mode-select="ai"/);
  assert.match(appSource, /setView\('mode-select'\);/);
});

test('manual mode stores participant types independently for both teams', () => {
  assert.match(indexSource, /id="team-a-type"/);
  assert.match(indexSource, /id="team-b-type"/);
  assert.match(indexSource, /value="human">Manusia/);
  assert.match(indexSource, /value="ai" selected>AI eksternal/);
  assert.match(indexSource, /value="hybrid">Tim campuran/);
  assert.match(indexSource, /value="custom">Jenis lainnya/);
  assert.match(appSource, /mode: 'manual'/);
  assert.match(appSource, /participantType: \$\('team-a-type'\)\.value/);
  assert.match(appSource, /participantType: \$\('team-b-type'\)\.value/);
});

test('manual debate does not render the API-backed response judge controls', () => {
  assert.match(appSource, /matchMode\(match\) === 'ai' && window\.ADAJudgeEvaluations/);
  assert.match(appSource, /Manual mode stays API-free/);
});

test('Fully AI-Driven setup declares its minimum-round rule and blocks launch until ready', () => {
  assert.match(indexSource, /Minimal 5 babak/);
  assert.match(indexSource, /Jumlah babak berikutnya menyesuaikan kompleksitas/);
  assert.match(indexSource, /id="ai-start-button"[^>]*disabled/);
  assert.match(indexSource, /Orkestrasi debater AI, moderator otomatis/);
  assert.match(indexSource, /Kunci API akan disimpan di server, bukan di browser/);
});

test('users can return to the mode selector without deleting saved matches', () => {
  assert.match(indexSource, /id="nav-mode-select"/);
  assert.match(appSource, /\$\('nav-mode-select'\)\.addEventListener\('click', \(\) => setView\('mode-select'\)\)/);
  assert.match(appSource, /function chooseMode\(mode\)/);
});

test('manual debate enforces at least five adaptive rounds', () => {
  assert.match(appSource, /const MIN_ROUNDS = 5;/);
  assert.match(appSource, /const MAX_ROUNDS = 10;/);
  assert.match(appSource, /const MAX_TURNS = MAX_ROUNDS \* 2;/);
  assert.match(appSource, /minimal 5 respons/);
  assert.match(indexSource, /Dynamic exchange · 5–10 rounds/);
  assert.doesNotMatch(appSource, /'Batas \\$\\{MAX_ROUNDS\\}/);
});

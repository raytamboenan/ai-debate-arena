const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
const app = fs.readFileSync(path.join(root, 'app.js'), 'utf8');

test('fresh visits show the two-mode selector before the existing debate workspace', () => {
  const selectorStart = html.indexOf('id="mode-select-view"');
  const heroStart = html.indexOf('id="hero-strip"');
  const setupStart = html.indexOf('id="setup-view"');
  assert.ok(selectorStart >= 0 && selectorStart < heroStart && heroStart < setupStart);
  const selector = html.slice(selectorStart, heroStart);
  assert.match(selector, /data-select-mode="manual"/);
  assert.match(selector, /data-select-mode="ai"/);
  assert.match(html, /<nav class="main-nav hidden" id="main-nav"/);
  assert.match(html, /<div class="topbar-right hidden" id="topbar-right"/);
});

test('both modes can be selected directly and the mode selector can be reopened', () => {
  assert.match(html, /id="nav-mode-switch"/);
  assert.match(html, /id="mode-switch-menu"/);
  assert.match(app, /function selectMode\(mode\)/);
  assert.match(app, /function showModeSelector\(\)/);
  assert.match(app, /setView\('mode-select'\)/);
  assert.match(app, /data-select-mode/);
  assert.match(app, /activeMode = match\.mode === 'ai' \? 'ai' : 'manual'/);
});

test('manual setup exposes independent participant types and a minimum-five adaptive round selector', () => {
  assert.match(html, /id="team-a-type"/);
  assert.match(html, /id="team-b-type"/);
  assert.match(html, /value="human"/);
  assert.match(html, /value="ai-manual"/);
  assert.match(html, /value="custom"/);
  assert.match(html, /id="round-count"/);
  assert.match(html, /value="5"/);
  assert.match(html, /value="9"/);
  assert.match(app, /createRoundPlan\(topic, context, roundSelection\)/);
  assert.match(app, /createPlannedTurns\(roundPlan, firstSpeaker, createTurn\)/);
});

test('the AI mode is visibly a readiness screen and does not claim paid generation is active', () => {
  assert.match(html, /ENGINE INTEGRATION IN PROGRESS/);
  assert.match(html, /Belum mengirim request berbayar/);
  assert.match(html, /ZytroAPI Adapter & Scheduler/);
});

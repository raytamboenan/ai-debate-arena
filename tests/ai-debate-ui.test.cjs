const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const indexSource = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
const appSource = fs.readFileSync(path.join(root, 'app.js'), 'utf8');
const apiClientSource = fs.readFileSync(path.join(root, 'frontend-modules', 'api-client.js'), 'utf8');
const aiUI = fs.readFileSync(path.join(root, 'frontend-modules', 'ai-debate-ui.js'), 'utf8');
const oidcAuth = fs.readFileSync(path.join(root, 'frontend-modules', 'oidc-auth.js'), 'utf8');
const guestAuth = fs.readFileSync(path.join(root, 'frontend-modules', 'cloudflare-guest-auth.js'), 'utf8');

test('Fully AI-Driven setup and live match views are loaded by the application', () => {
  assert.match(indexSource, /id="ai-setup-view"/);
  assert.match(indexSource, /id="ai-debate-view"/);
  assert.match(indexSource, /frontend-modules\/ai-debate-ui\.js/);
  assert.equal((indexSource.match(/frontend-modules\/oidc-auth\.js/g) || []).length, 1);
  assert.equal((indexSource.match(/frontend-modules\/ai-debate-ui\.js/g) || []).length, 1);
  assert.match(appSource, /'ai-debate'/);
  assert.match(appSource, /ADAAIDebateUI\.renderSetup/);
  assert.match(appSource, /ADAAIDebateUI\.renderMatch/);
  assert.match(appSource, /ADAAIDebateUI\.onViewChange\(view\)/);
  assert.match(aiUI, /if \(view !== 'ai-debate'\)/);
});

test('AI debate setup exposes language, position, topic, and the five-round minimum', () => {
  assert.match(indexSource, /id="ai-topic"/);
  assert.match(indexSource, /id="ai-language"/);
  assert.match(indexSource, /id="ai-team-a-side"/);
  assert.match(indexSource, /Minimal 5 babak/);
  assert.match(indexSource, /Maksimal 10/);
  assert.match(indexSource, /id="ai-start-button"[^>]*disabled/);
});

test('browser client calls authenticated AI debate lifecycle endpoints', () => {
  assert.match(apiClientSource, /getAIDebateConfiguration/);
  assert.match(apiClientSource, /startAIDebate/);
  assert.match(apiClientSource, /getAIDebates/);
  assert.match(apiClientSource, /getAIDebate/);
  assert.match(apiClientSource, /cancelAIDebate/);
  assert.match(apiClientSource, /retryAIDebate/);
  assert.match(apiClientSource, /Authorization: 'Bearer ' \+ token/);
  assert.match(apiClientSource, /credentials: 'omit'/);
});

test('UI withholds the winner until five completed judges and a completed verdict are present', () => {
  assert.match(aiUI, /verdict\.judgeCount === 5/);
  assert.match(aiUI, /completedJudges === 5/);
  assert.match(aiUI, /status === 'completed'/);
  assert.match(aiUI, /Pemenang belum diumumkan/);
  assert.match(aiUI, /budget harian global/);
});

test('AI match UI supports polling, history, cancellation, and recovery', () => {
  assert.match(aiUI, /setInterval\(function \(\) \{ void refreshMatch\(\); \}, 4000\)/);
  assert.match(aiUI, /getAIDebates\(12\)/);
  assert.match(aiUI, /cancelAIDebate/);
  assert.match(aiUI, /retryAIDebate/);
  assert.match(aiUI, /data-open-ai-match/);
});

test('OIDC login uses PKCE and keeps access tokens in memory only', () => {
  assert.match(indexSource, /frontend-modules\/oidc-auth\.js/);
  assert.match(indexSource, /ada-auth-authorization-endpoint/);
  assert.match(indexSource, /ada-auth-token-endpoint/);
  assert.match(oidcAuth, /code_challenge_method', 'S256'/);
  assert.match(oidcAuth, /grant_type', 'authorization_code'/);
  assert.match(oidcAuth, /function getAccessToken\(\)/);
  assert.match(oidcAuth, /function isAuthenticated\(\)/);
  assert.doesNotMatch(oidcAuth, /localStorage\.setItem/);
  assert.doesNotMatch(oidcAuth, /sessionStorage\.setItem\([^,]+,\s*accessToken/);
});

test('browser UI contains no provider API keys or token persistence', () => {
  assert.doesNotMatch(aiUI, /API_KEY|apiKey|localStorage\.setItem/);
  assert.doesNotMatch(apiClientSource, /localStorage\.setItem\([^\n]*(token|access)/i);
});

test('Cloudflare guest sessions are cookie-backed and lazy so Manual mode stays API-free', () => {
  assert.ok(indexSource.includes('frontend-modules/cloudflare-guest-auth.js'));
  assert.ok(indexSource.includes('id="ai-session-button"'));
  assert.ok(indexSource.includes('id="ai-session-status"'));
  assert.ok(guestAuth.includes('usesCookies: true'));
  assert.ok(guestAuth.includes('window.ADA_AI_AUTH'));
  assert.ok(!guestAuth.includes('window.ADA_AUTH ='));
  assert.ok(guestAuth.includes("credentials: 'include'"));
  assert.ok(guestAuth.includes('Aktifkan Sesi Tamu'));
  assert.ok(!guestAuth.includes('void initialize()'));
  assert.doesNotMatch(guestAuth, /localStorage|sessionStorage/);
});

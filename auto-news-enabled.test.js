'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const root = __dirname;
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'news-uddan-auto-on-'));
const dataDir = path.join(scratch, 'data');
fs.mkdirSync(dataDir, { recursive: true });
fs.writeFileSync(path.join(dataDir, 'own-news.json'), JSON.stringify({ items: [] }));
const settingsFile = path.join(dataDir, 'settings.json');
const settingsBytes = JSON.stringify({ autoNews: '1', autoRssEnabled: '1', adTop: 'preserve-ad-setting' });
fs.writeFileSync(settingsFile, settingsBytes);
fs.writeFileSync(path.join(dataDir, 'analytics.json'), JSON.stringify({ totalViews: 0, days: {}, since: Date.now() }));

let child;
let baseUrl;
let cookie = '';
let childOutput = '';

test.before(async () => {
  const env = {
    PATH: process.env.PATH || '/usr/bin:/bin', HOME: process.env.HOME || '/tmp',
    PORT: '0', NODE_ENV: 'test', ADMIN_PASS: 'auto-workflow-test-password',
    DATA_DIR: dataDir, PRIVATE_BACKUP_DIR: path.join(dataDir, '.private-backups'),
    SITE_URL: 'http://127.0.0.1', NEWS_UDDAN_TEST_MODE: '1',
    // Old auto-on settings and RSS env flags must not bypass source/provider approval gates.
    AUTO_PUBLISH_ENABLED: '0', AUTO_RSS_PUBLISH_ENABLED: '1', AUTO_RSS_SOURCE_MAP_APPROVED: '1', AUTO_TRANSLATION_ENABLED: '0',
    TELEGRAM_ENABLED: '0', ON_DEMAND_VIDEO_ENABLED: '0', MEDIA_ENABLED: '0', MEDIA_EPHEMERAL_THUMBNAILS: '0', R2_MEDIA_ENABLED: '0',
  };
  child = spawn(process.execPath, [path.join(root, 'server.js')], { cwd: root, env, stdio: ['ignore', 'pipe', 'pipe'] });
  await new Promise((resolve, reject) => {
    let settled = false;
    const timer = setTimeout(() => { if (!settled) { settled = true; reject(new Error(`server startup timeout: ${childOutput}`)); } }, 12000);
    const collect = (chunk) => {
      childOutput += chunk.toString();
      const match = childOutput.match(/NEWS UDDAN v2 live → http:\/\/0\.0\.0\.0:(\d+)/);
      if (match && !settled) { settled = true; clearTimeout(timer); baseUrl = `http://127.0.0.1:${match[1]}`; resolve(); }
    };
    child.stdout.on('data', collect);
    child.stderr.on('data', collect);
    child.on('error', (e) => { if (!settled) { settled = true; clearTimeout(timer); reject(e); } });
    child.on('exit', (code) => { if (!settled) { settled = true; clearTimeout(timer); reject(new Error(`server exited ${code}: ${childOutput}`)); } });
  });
  const login = await fetch(`${baseUrl}/admin/login`, {
    method: 'POST', redirect: 'manual', headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ pass: 'auto-workflow-test-password' }),
  });
  assert.equal(login.status, 302);
  cookie = String(login.headers.get('set-cookie') || '').split(';')[0];
});

test.after(async () => {
  if (child && child.exitCode == null) {
    child.kill('SIGTERM');
    await new Promise((resolve) => child.once('exit', resolve));
  }
  fs.rmSync(scratch, { recursive: true, force: true });
});

function adminFetch(urlPath, options = {}) {
  return fetch(`${baseUrl}${urlPath}`, {
    ...options,
    headers: { ...(options.headers || {}), cookie },
    redirect: options.redirect || 'manual',
  });
}

test('legacy daily templates stay off and cannot re-upload the same fixed article after a couple of days', async () => {
  const adminPage = await adminFetch('/admin');
  assert.equal(adminPage.status, 200);
  const html = await adminPage.text();
  assert.match(html, /पुराना 8-slot template auto-publisher/);
  assert.match(html, /बंद है/);
  assert.doesNotMatch(html, /AUTO_NEWS_FORCE_ON=1/);

  const statusResponse = await adminFetch('/admin/auto');
  assert.equal(statusResponse.status, 200);
  const status = await statusResponse.json();
  assert.equal(status.auto, false);
  assert.equal(status.autoPublishHardDisabled, true);
  assert.equal(status.aiContentGeneratorReady, false);
  assert.equal(status.sourceMapApprovalAttested, true);
  assert.equal(status.sourceMapApproved, false);
  assert.equal(status.sourceApprovalManifestReady, false);
  assert.deepEqual(status.missingApprovalFeedIds, ['pib-hindi']);
  assert.equal(status.autoPublishLockReason, 'source-map-invalid-or-unapproved');
  assert.equal(status.legacyTemplatesEnabled, false);
  assert.equal(status.total, 0);
  assert.deepEqual(status.slots, []);
  assert.deepEqual(status.legacyTemplateSlots, []);

  const enable = await adminFetch('/admin/auto/toggle', {
    method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ enabled: '1' }),
  });
  assert.equal(enable.headers.get('location'), '/admin?err=auto-not-ready#autoNewsPanel');
  const run = await adminFetch('/admin/auto/run', { method: 'POST' });
  assert.equal(run.headers.get('location'), '/admin?err=auto-not-ready#autoNewsPanel');

  const fill = await adminFetch('/admin/autofill');
  assert.equal(fill.headers.get('location'), '/admin?ok=auto0');
  const saved = JSON.parse(fs.readFileSync(path.join(dataDir, 'own-news.json'), 'utf8')).items;
  assert.equal(saved.length, 0);

  const secondFill = await adminFetch('/admin/autofill');
  assert.equal(secondFill.headers.get('location'), '/admin?ok=auto0');
  const afterRetry = JSON.parse(fs.readFileSync(path.join(dataDir, 'own-news.json'), 'utf8')).items;
  assert.equal(afterRetry.length, 0);
  assert.equal(fs.readFileSync(settingsFile, 'utf8'), settingsBytes, 'legacy auto-pilot must not rewrite saved ad settings');
});

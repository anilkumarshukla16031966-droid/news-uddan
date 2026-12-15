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
const settingsBytes = JSON.stringify({ autoNews: '0', adTop: 'preserve-ad-setting' });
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
    // Deliberately unset both publisher env flags to verify V3's force-on default.
    AUTO_PUBLISH_ENABLED: '0', AUTO_TRANSLATION_ENABLED: '0',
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

test('V3 autopost force-on overrides old autoNews=0 in memory and publishes due slots without rewriting ad settings', async () => {
  const adminPage = await adminFetch('/admin');
  assert.equal(adminPage.status, 200);
  assert.match(await adminPage.text(), /<option value="1" selected>चालू — template लेख, verified current headlines नहीं<\/option>/);

  const statusResponse = await adminFetch('/admin/auto');
  assert.equal(statusResponse.status, 200);
  const status = await statusResponse.json();
  assert.equal(status.auto, true);
  assert.equal(status.total, 8);
  const due = status.slots.filter((slot) => slot.due).length;
  assert.ok(due >= 0 && due <= 8);

  const fill = await adminFetch('/admin/autofill');
  assert.match(fill.headers.get('location'), new RegExp(`ok=auto${due}$`));
  const saved = JSON.parse(fs.readFileSync(path.join(dataDir, 'own-news.json'), 'utf8')).items;
  assert.equal(saved.length, due);
  assert.ok(saved.every((article) => article.auto === true));

  const secondFill = await adminFetch('/admin/autofill');
  assert.match(secondFill.headers.get('location'), /ok=auto0$/);
  const afterRetry = JSON.parse(fs.readFileSync(path.join(dataDir, 'own-news.json'), 'utf8')).items;
  assert.equal(afterRetry.length, due);
  assert.equal(fs.readFileSync(settingsFile, 'utf8'), settingsBytes, 'auto-pilot must not rewrite ad settings');
});

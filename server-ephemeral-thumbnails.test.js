'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const root = __dirname;
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'news-uddan-server-ephemeral-'));
const dataDir = path.join(scratch, 'data');
const mediaDir = path.join(scratch, 'media');
fs.mkdirSync(dataDir, { recursive: true });
fs.writeFileSync(path.join(dataDir, 'own-news.json'), JSON.stringify({ items: [] }));
fs.writeFileSync(path.join(dataDir, 'settings.json'), JSON.stringify({ autoNews: '0' }));
fs.writeFileSync(path.join(dataDir, 'analytics.json'), JSON.stringify({ totalViews: 0, days: {}, since: Date.now() }));

let child;
let baseUrl;
let cookie = '';
let childOutput = '';

test.before(async () => {
  const env = {
    PATH: process.env.PATH || '/usr/bin:/bin', HOME: process.env.HOME || '/tmp',
    PORT: '0', NODE_ENV: 'test', ADMIN_PASS: 'ephemeral-workflow-test-password',
    DATA_DIR: dataDir, PRIVATE_BACKUP_DIR: path.join(dataDir, '.private-backups'), MEDIA_DIR: mediaDir,
    MEDIA_EPHEMERAL_THUMBNAILS: '1', MEDIA_ENABLED: '0', MEDIA_PERSISTENT_STORAGE_VERIFIED: '0',
    MEDIA_MAX_BYTES: '10485760', MEDIA_MAX_IMAGE_BYTES: '10485760', MEDIA_RESERVE_BYTES: '1',
    SITE_URL: 'http://127.0.0.1', NEWS_UDDAN_TEST_MODE: '1',
    AUTO_NEWS_FORCE_ON: '0', AUTO_NEWS_ENABLED: '0', AUTO_PUBLISH_ENABLED: '0', AUTO_TRANSLATION_ENABLED: '0',
    TELEGRAM_ENABLED: '0', ON_DEMAND_VIDEO_ENABLED: '0', R2_MEDIA_ENABLED: '0',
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
    child.on('error', (error) => { if (!settled) { settled = true; clearTimeout(timer); reject(error); } });
    child.on('exit', (code) => { if (!settled) { settled = true; clearTimeout(timer); reject(new Error(`server exited ${code}: ${childOutput}`)); } });
  });
  const login = await fetch(`${baseUrl}/admin/login`, {
    method: 'POST', redirect: 'manual', headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ pass: 'ephemeral-workflow-test-password' }),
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

function form(values) { return new URLSearchParams(values); }
function adminFetch(pathname, options = {}) {
  return fetch(`${baseUrl}${pathname}`, {
    ...options,
    headers: { ...(options.headers || {}), cookie },
    redirect: options.redirect || 'manual',
  });
}

test('Admin can upload a temporary thumbnail and publish a story without R2 or persistent-disk attestation', async () => {
  const statusResponse = await adminFetch('/api/admin/media');
  assert.equal(statusResponse.status, 200);
  const status = await statusResponse.json();
  assert.equal(status.storage.enabled, true);
  assert.equal(status.storage.ephemeral, true);
  assert.equal(status.storage.persistentStorageVerified, false);
  assert.equal(status.storage.videoUploadsEnabled, false);

  const imageBytes = Buffer.from([0xff,0xd8,0xff,0x00,0x10,0x20,0x30,0x40]);
  const upload = await adminFetch('/admin/media/upload?kind=thumbnail', {
    method: 'POST', headers: { 'content-type': 'image/jpeg' }, body: imageBytes,
  });
  assert.equal(upload.status, 201);
  const uploaded = await upload.json();
  assert.match(uploaded.url, /^\/media\/[a-f0-9]{32}$/);
  const served = await fetch(`${baseUrl}${uploaded.url}`);
  assert.equal(served.status, 200);
  assert.deepEqual(Buffer.from(await served.arrayBuffer()), imageBytes);

  const published = await adminFetch('/admin/add', {
    method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: form({ title: 'Temporary thumbnail test story', desc: 'यह temporary फोटो के साथ test खबर है।', category: '', state: '', image: uploaded.url }),
  });
  assert.equal(published.headers.get('location'), '/admin?ok=1');
  const saved = JSON.parse(fs.readFileSync(path.join(dataDir, 'own-news.json'), 'utf8')).items;
  assert.equal(saved.length, 1);
  assert.equal(saved[0].image, uploaded.url);
  assert.equal(saved[0].category, '');
  assert.equal(saved[0].state, '');
});

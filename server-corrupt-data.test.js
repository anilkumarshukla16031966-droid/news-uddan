'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');

const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'news-uddan-corrupt-data-'));
const dataDir = path.join(scratch, 'data');
fs.mkdirSync(dataDir, { recursive: true });
const ownFile = path.join(dataDir, 'own-news.json');
const originalBytes = '{"items":["do-not-overwrite"';
fs.writeFileSync(ownFile, originalBytes);
const settingsFile = path.join(dataDir, 'settings.json');
const originalSettingsBytes = '{"adTop":"keep-this-setting"';
fs.writeFileSync(settingsFile, originalSettingsBytes);
let child;
let base;
let cookie;
let output = '';

test.before(async () => {
  child = spawn(process.execPath, [path.join(__dirname, 'server.js')], {
    cwd: __dirname,
    env: {
      PATH: process.env.PATH || '/usr/bin:/bin', HOME: process.env.HOME || '/tmp',
      PORT: '0', NODE_ENV: 'test', ADMIN_PASS: 'corrupt-test-password',
      DATA_DIR: dataDir, PRIVATE_BACKUP_DIR: path.join(dataDir, '.private-backups'),
      SITE_URL: 'http://127.0.0.1', NEWS_UDDAN_TEST_MODE: '1',
      AUTO_NEWS_FORCE_ON: '0', AUTO_NEWS_ENABLED: '0', AUTO_PUBLISH_ENABLED: '0', AUTO_TRANSLATION_ENABLED: '0', ALLOW_OVERWRITE_UNRECOVERABLE_NEWS: '0',
      TELEGRAM_ENABLED: '0', MEDIA_ENABLED: '0', MEDIA_EPHEMERAL_THUMBNAILS: '0', ON_DEMAND_VIDEO_ENABLED: '0',
    },
    stdio: ['ignore','pipe','pipe'],
  });
  await new Promise((resolve, reject) => {
    let settled = false;
    const timer = setTimeout(() => { if (!settled) { settled = true; reject(new Error(`startup timeout: ${output}`)); } }, 12000);
    const collect = (chunk) => {
      output += chunk.toString();
      const match = output.match(/NEWS UDDAN v2 live → http:\/\/0\.0\.0\.0:(\d+)/);
      if (match && !settled) { settled = true; clearTimeout(timer); base = `http://127.0.0.1:${match[1]}`; resolve(); }
    };
    child.stdout.on('data', collect);
    child.stderr.on('data', collect);
    child.on('error', (e) => { if (!settled) { settled = true; clearTimeout(timer); reject(e); } });
    child.on('exit', (code) => { if (!settled) { settled = true; clearTimeout(timer); reject(new Error(`server exited ${code}: ${output}`)); } });
  });
  const login = await fetch(`${base}/admin/login`, {
    method: 'POST', redirect: 'manual', headers: { 'content-type':'application/x-www-form-urlencoded' },
    body: new URLSearchParams({pass:'corrupt-test-password'}),
  });
  assert.equal(login.status, 302);
  cookie = String(login.headers.get('set-cookie') || '').split(';')[0];
});

test.after(async () => {
  if (child && child.exitCode == null) {
    child.kill('SIGTERM');
    await new Promise((resolve) => child.once('exit', resolve));
  }
  fs.rmSync(scratch, {recursive:true,force:true});
});

test('Unreadable own-news without a recoverable private snapshot blocks writes instead of replacing it', async () => {
  const response = await fetch(`${base}/admin/add`, {
    method:'POST', redirect:'manual',
    headers:{cookie,'content-type':'application/x-www-form-urlencoded'},
    body:new URLSearchParams({title:'नई खबर',desc:'हिंदी मूल खबर',category:'top',state:'उत्तर प्रदेश',image:''}),
  });
  assert.equal(response.status, 302);
  assert.match(response.headers.get('location'), /err=save/);
  assert.equal(fs.readFileSync(ownFile,'utf8'), originalBytes);
  assert.equal(fs.existsSync(path.join(dataDir,'.private-backups')), false);

  const settingsResponse = await fetch(`${base}/admin/ads`, {
    method:'POST', redirect:'manual',
    headers:{cookie,'content-type':'application/x-www-form-urlencoded'},
    body:new URLSearchParams({adsenseHead:'new code',adsenseClient:'new client',adTop:'replace',tgUser:'replacement'}),
  });
  assert.equal(settingsResponse.status, 302);
  assert.match(settingsResponse.headers.get('location'), /err=settings/);
  assert.equal(fs.readFileSync(settingsFile,'utf8'), originalSettingsBytes);
  const adminPage = await fetch(`${base}/admin?err=settings`, {headers:{cookie}});
  assert.match(await adminPage.text(), /Settings save नहीं हुईं; पुरानी values बदली नहीं गईं/);
  const readiness = await fetch(`${base}/api/admin/readiness`, {headers:{cookie}});
  const status = await readiness.json();
  assert.equal(status.dataWriteSafe, false);
  assert.equal(status.settingsWriteSafe, false);
  const backup = await fetch(`${base}/admin/backup`, {headers:{cookie}});
  assert.equal(backup.status, 503);
  assert.equal((await backup.json()).error, 'BACKUP_REFUSED_UNREADABLE_DATA');
});

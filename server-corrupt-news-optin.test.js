'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');

const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'news-uddan-corrupt-news-optin-'));
const dataDir = path.join(scratch, 'data');
fs.mkdirSync(dataDir, { recursive: true });
const ownFile = path.join(dataDir, 'own-news.json');
const corruptBytes = '{"items":["unreadable-before-repair"';
fs.writeFileSync(ownFile, corruptBytes);
const settingsFile = path.join(dataDir, 'settings.json');
const settingsBytes = JSON.stringify({ adTop: 'keep-this-ad-setting', adMiddle: 'keep-middle-ad', autoNews: '0' });
fs.writeFileSync(settingsFile, settingsBytes);
fs.writeFileSync(path.join(dataDir, 'analytics.json'), JSON.stringify({ totalViews: 0, days: {}, since: Date.now() }));

let child;
let baseUrl;
let cookie = '';
let output = '';

test.before(async () => {
  const env = {
    PATH: process.env.PATH || '/usr/bin:/bin', HOME: process.env.HOME || '/tmp',
    PORT: '0', NODE_ENV: 'test', ADMIN_PASS: 'corrupt-news-test-password',
    DATA_DIR: dataDir, PRIVATE_BACKUP_DIR: path.join(dataDir, '.private-backups'),
    SITE_URL: 'http://127.0.0.1', NEWS_UDDAN_TEST_MODE: '1',
    ALLOW_OVERWRITE_UNRECOVERABLE_NEWS: '1', AUTO_NEWS_FORCE_ON: '0', AUTO_NEWS_ENABLED: '0', AUTO_PUBLISH_ENABLED: '0',
    AUTO_TRANSLATION_ENABLED: '0', TELEGRAM_ENABLED: '0', MEDIA_EPHEMERAL_THUMBNAILS: '0',
    MEDIA_ENABLED: '0', ON_DEMAND_VIDEO_ENABLED: '0', R2_MEDIA_ENABLED: '0',
  };
  child = spawn(process.execPath, [path.join(__dirname, 'server.js')], { cwd: __dirname, env, stdio: ['ignore', 'pipe', 'pipe'] });
  await new Promise((resolve, reject) => {
    let settled = false;
    const timer = setTimeout(() => { if (!settled) { settled = true; reject(new Error(`startup timeout: ${output}`)); } }, 12000);
    const collect = (chunk) => {
      output += chunk.toString();
      const match = output.match(/NEWS UDDAN v2 live → http:\/\/0\.0\.0\.0:(\d+)/);
      if (match && !settled) { settled = true; clearTimeout(timer); baseUrl = `http://127.0.0.1:${match[1]}`; resolve(); }
    };
    child.stdout.on('data', collect);
    child.stderr.on('data', collect);
    child.on('error', (error) => { if (!settled) { settled = true; clearTimeout(timer); reject(error); } });
    child.on('exit', (code) => { if (!settled) { settled = true; clearTimeout(timer); reject(new Error(`server exited ${code}: ${output}`)); } });
  });
  const login = await fetch(`${baseUrl}/admin/login`, {
    method: 'POST', redirect: 'manual', headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ pass: 'corrupt-news-test-password' }),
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

test('Unreadable own-news can accept new posts after private backup; ad settings bytes stay unchanged', async () => {
  assert.match(output, /unreadable own-news file copied to private backup/);
  const backupDir = path.join(dataDir, '.private-backups');
  const backups = fs.readdirSync(backupDir).filter((name) => name.startsWith('own-news.'));
  assert.ok(backups.length >= 1);
  assert.equal(fs.readFileSync(path.join(backupDir, backups[0]), 'utf8'), corruptBytes);
  assert.equal(fs.statSync(path.join(backupDir, backups[0])).mode & 0o777, 0o600);

  const response = await fetch(`${baseUrl}/admin/add`, {
    method: 'POST', redirect: 'manual',
    headers: { 'content-type': 'application/x-www-form-urlencoded', cookie },
    body: new URLSearchParams({ title: 'नई खबर, सुरक्षित ad settings', desc: 'यह नई खबर सेव हुई और ad settings अलग रहीं।', category: '', state: '', image: '' }),
  });
  assert.equal(response.headers.get('location'), '/admin?ok=1');
  const saved = JSON.parse(fs.readFileSync(ownFile, 'utf8'));
  assert.equal(saved.items.length, 1);
  assert.equal(saved.items[0].title, 'नई खबर, सुरक्षित ad settings');
  assert.equal(fs.readFileSync(settingsFile, 'utf8'), settingsBytes);
});

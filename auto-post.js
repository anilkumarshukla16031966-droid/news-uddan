'use strict';
// News Uddan — CONTINUOUS auto-poster
// 1) posts remaining pending.json articles
// 2) then KEEPS GENERATING fresh unique Hindi news forever and posting them
// (server's trend engine auto-boosts every own news to the TOP of the trending feed)
const http = require('http');
const fs = require('fs');
const path = require('path');
const { makeArticle } = require('./gen');

const PENDING = path.join(__dirname, 'pending.json');
const COUNTER = path.join(__dirname, 'counter.json');
const HOST = '127.0.0.1';
const PORT = Number(process.env.PORT || 3000);
const ADMIN_PASS = process.env.ADMIN_PASS || 'uddan2026';
const MIN_DELAY = Number(process.env.MIN_DELAY || 60000); // 1 min
const MAX_DELAY = Number(process.env.MAX_DELAY || 120000); // 2 min

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const rnd = (a, b) => a + Math.floor(Math.random() * (b - a + 1));

// start generating beyond the original 200 to avoid title collisions
let counter = 200;
try { const c = JSON.parse(fs.readFileSync(COUNTER, 'utf8')); if (c && typeof c.i === 'number') counter = c.i; } catch {}
const seen = new Set();

function loadPending() {
  try { const a = JSON.parse(fs.readFileSync(PENDING, 'utf8')); return Array.isArray(a) ? a : []; }
  catch { return []; }
}
function savePending(arr) { fs.writeFileSync(PENDING, JSON.stringify(arr, null, 0)); }
function saveCounter() { fs.writeFileSync(COUNTER, JSON.stringify({ i: counter })); }

function nextArticle() {
  // prefer remaining pending items first, then generate fresh forever
  while (true) {
    const pending = loadPending();
    if (pending.length) {
      const a = pending[0];
      savePending(pending.slice(1));
      if (a && a.title && a.desc) { seen.add(a.title); return a; }
      continue; // drop invalid, try next
    }
    let art, guard = 0;
    do { art = makeArticle(counter + guard * 131); guard++; } while (seen.has(art.title) && guard < 1000);
    seen.add(art.title);
    counter = counter + guard * 131 + 1;
    saveCounter();
    return art;
  }
}

function req(method, p, body, cookie) {
  return new Promise((resolve, reject) => {
    const headers = { 'Content-Type': 'application/x-www-form-urlencoded' };
    let data = '';
    if (body) { data = body; headers['Content-Length'] = Buffer.byteLength(data); }
    if (cookie) headers['Cookie'] = cookie;
    const r = http.request({ host: HOST, port: PORT, path: p, method, headers }, (res) => {
      const sc = res.headers['set-cookie'];
      let ck = '';
      if (sc) for (const c of sc) if (c.includes('uddan_admin=')) ck = c.split(';')[0];
      res.resume();
      resolve({ status: res.statusCode, cookie: ck });
    });
    r.on('error', reject);
    if (data) r.write(data);
    r.end();
  });
}

(async () => {
  console.log(`[auto-post] CONTINUOUS mode | delay ${MIN_DELAY}-${MAX_DELAY}ms | trend-engine keeps own news on top`);
  console.log(`[auto-post] starting counter=${counter}, pending=${loadPending().length}`);
  let login = await req('POST', '/admin/login', 'pass=' + encodeURIComponent(ADMIN_PASS));
  let cookie = login.cookie;
  if (!cookie) { console.error('[auto-post] LOGIN FAILED — is server up on', PORT, '?'); process.exit(1); }
  console.log('[auto-post] logged in.');

  let total = 0;
  // run forever: post, wait, repeat. Retries on errors, never stops on its own.
  while (true) {
    const a = nextArticle();
    const body = [
      'title=' + encodeURIComponent(a.title),
      'desc=' + encodeURIComponent(a.desc),
      'category=' + encodeURIComponent(a.category),
      'source=' + encodeURIComponent(a.source || 'News Uddan'),
      'link=' + encodeURIComponent(a.link || ''),
      'image=' + encodeURIComponent(a.image || ''),
    ].join('&');
    try {
      const res = await req('POST', '/admin/add', body, cookie);
      if (res.status === 302 || res.status === 200) {
        total++;
        const t = new Date().toLocaleTimeString('en-IN', { timeZone: 'Asia/Kolkata' });
        console.log(`[${t}] ✅ #${total} posted | ${a.category} | ${a.title.slice(0, 64)}`);
      } else {
        console.log(`[auto-post] status ${res.status}, retry in 5s`);
        await sleep(5000);
        continue;
      }
    } catch (e) {
      console.log(`[auto-post] error: ${e.message}, retry in 8s`);
      await sleep(8000);
      continue;
    }
    await sleep(rnd(MIN_DELAY, MAX_DELAY));
  }
})();

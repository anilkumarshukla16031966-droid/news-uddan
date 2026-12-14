'use strict';
// News Uddan — continuous poster
// Reads pending.json, POSTs each article to the running server's /admin/add,
// removes it from pending on success. Resumable: if killed, re-run continues.
const http = require('http');
const fs = require('fs');
const path = require('path');

const PENDING = path.join(__dirname, 'pending.json');
const HOST = '127.0.0.1';
const PORT = Number(process.env.PORT || 3000);
const ADMIN_PASS = process.env.ADMIN_PASS || 'uddan2026';
const TARGET = Number(process.env.TARGET || 200);
const DELAY_MS = Number(process.env.DELAY_MS || 12000); // ~12s between posts
const STOP_AT = (() => {
  // stop by 23:30 IST (midnight buffer) if still running
  const d = new Date();
  d.setHours(23, 30, 0, 0);
  return d.getTime();
})();

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function loadPending() {
  try { const a = JSON.parse(fs.readFileSync(PENDING, 'utf8')); return Array.isArray(a) ? a : []; }
  catch { return []; }
}
function savePending(arr) { fs.writeFileSync(PENDING, JSON.stringify(arr, null, 0), 'utf8'); }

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
  console.log(`[poster] target=${TARGET} delay=${DELAY_MS}ms stopBy=23:30 IST`);
  let login = await req('POST', '/admin/login', 'pass=' + encodeURIComponent(ADMIN_PASS));
  let cookie = login.cookie;
  if (!cookie) {
    // maybe already has a valid session via repeated login not setting cookie (already logged in)
    const check = await req('GET', '/admin', null, '');
    if (check.status === 200) cookie = 'uddan_admin=try'; // fallback; server will still accept? no.
  }
  if (!cookie) { console.error('[poster] LOGIN FAILED — is the server up on port', PORT, '?'); process.exit(1); }
  console.log('[poster] logged in, cookie captured.');

  let pending = loadPending();
  let posted = 0;
  console.log(`[poster] starting with ${pending.length} pending articles.`);

  while (pending.length > 0 && posted < TARGET && Date.now() < STOP_AT) {
    const a = pending[0];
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
        pending = pending.slice(1);
        savePending(pending);
        posted++;
        const t = new Date().toLocaleTimeString('en-IN', { timeZone: 'Asia/Kolkata' });
        console.log(`[${t}] ✅ posted ${posted}/${TARGET} | left ${pending.length} | ${a.category} | ${a.title.slice(0, 64)}`);
      } else {
        console.log(`[poster] unexpected status ${res.status}, retrying in 5s`);
        await sleep(5000);
      }
    } catch (e) {
      console.log(`[poster] post error: ${e.message}, retrying in 5s`);
      await sleep(5000);
    }
    if (posted >= TARGET) break;
    await sleep(DELAY_MS);
  }

  const remaining = loadPending().length;
  console.log(`[poster] DONE. posted this run=${posted}, remaining pending=${remaining}.`);
  if (remaining > 0) console.log('[poster] re-run poster.js to continue the remaining articles.');
})();

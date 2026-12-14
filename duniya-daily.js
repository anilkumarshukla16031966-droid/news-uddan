'use strict';
// News Uddan — DUNIYA (world) daily poster
// Har din PER_DAY (default 5) duniya-category ki news automatically post karta hai,
// din bhar spread karke. Server ka trend engine inhe bhi trending top par la dega.
const http = require('http');
const fs = require('fs');
const path = require('path');
const { TPLS, fill } = require('./gen');

const HOST = process.env.TARGET_HOST || '127.0.0.1';
const PORT = Number(process.env.PORT || 3000);
const ADMIN_PASS = process.env.ADMIN_PASS || 'uddan2026';
const PER_DAY = Number(process.env.PER_DAY || 5);
const STATE = path.join(__dirname, 'duniya-state.json');
const CNT = path.join(__dirname, 'duniya-counter.json');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const todayStr = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' }); // YYYY-MM-DD
const rnd = (a, b) => a + Math.floor(Math.random() * (b - a + 1));

// start high so it doesn't collide with auto-post's low indices
let counter = 70000;
try { counter = Number(JSON.parse(fs.readFileSync(CNT, 'utf8')).i || 70000); } catch {}
const seen = new Set();

function makeDuniya(idx) {
  const tpls = TPLS['duniya'];
  const t = tpls[idx % tpls.length];
  return {
    title: fill(t.h, idx),
    desc: t.p.map((p) => fill(p, idx)).join('\n\n'),
    category: 'duniya',
    source: 'News Uddan',
    link: '',
    image: null,
  };
}
function nextDuniya() {
  let art, guard = 0;
  do { art = makeDuniya(counter + guard * 137); guard++; } while (seen.has(art.title) && guard < 1000);
  seen.add(art.title);
  counter = counter + guard * 137 + 1;
  fs.writeFileSync(CNT, JSON.stringify({ i: counter }));
  return art;
}
function loadState() { try { return JSON.parse(fs.readFileSync(STATE, 'utf8')); } catch { return { date: '', count: 0 }; } }
function saveState(s) { fs.writeFileSync(STATE, JSON.stringify(s)); }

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
  let login = await req('POST', '/admin/login', 'pass=' + encodeURIComponent(ADMIN_PASS));
  let cookie = login.cookie;
  if (!cookie) { console.error('[duniya-daily] LOGIN FAILED — check HOST/PORT/ADMIN_PASS'); process.exit(1); }
  console.log(`[duniya-daily] started → ${HOST}:${PORT} | perDay=${PER_DAY} | trend-engine keeps own news on top`);

  while (true) {
    let st = loadState();
    if (st.date !== todayStr()) { st = { date: todayStr(), count: 0 }; saveState(st); }
    if (st.count < PER_DAY) {
      const a = nextDuniya();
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
          st.count++; saveState(st);
          const t = new Date().toLocaleTimeString('en-IN', { timeZone: 'Asia/Kolkata' });
          console.log(`[${t}] ✅ duniya ${st.count}/${PER_DAY} | ${a.title.slice(0, 60)}`);
        } else { console.log('[duniya-daily] status', res.status, 'retry in 5m'); await sleep(300000); continue; }
      } catch (e) { console.log('[duniya-daily] error:', e.message, 'retry in 5m'); await sleep(300000); continue; }
      // spread the rest of the day (~4-5h gap so 5 posts cover the day)
      await sleep(rnd(4 * 3600, 5 * 3600) * 1000);
    } else {
      // today's quota done — check again in 30 min (until next day resets)
      console.log(`[duniya-daily] ${PER_DAY}/${PER_DAY} done for ${st.date} — waiting for next day`);
      await sleep(30 * 60 * 1000);
    }
  }
})();

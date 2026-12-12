/**
 * NEWS UDDAN v2 — खबरों की उड़ान
 * ---------------------------------------------------------------
 * Naya kya hai:
 *  1) ADMIN PANEL  — apni khabren likho (title + image + text + category)
 *  2) OWN NEWS     — aapki khabren sabse upar, "आपकी खबर" badge ke saath
 *  3) ANALYTICS    — kitne log aaye, kaunse page, kaunsa city (admin me dikhega)
 *  4) AD SLOTS     — AdSense/Adsterra code daalne ki jagah (admin se)
 *  5) SEO          — sitemap.xml, robots.txt, JSON-LD, og:image, canonical
 *  6) SHARE        — WhatsApp/Telegram/Facebook buttons (viral ke liye)
 *
 * Zero dependencies — sirf Node.js (>=18)
 * Run: node server.js
 */

const http = require('http');
const https = require('https');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const PORT = process.env.PORT || 3000;
const REFRESH_MS = 3 * 60 * 1000;
const MAX_ARTICLES = 600;
const DATA_DIR = path.join(__dirname, 'data');
const DATA_FILE = path.join(DATA_DIR, 'articles.json');
const OWN_FILE = path.join(DATA_DIR, 'own-news.json');
const ANALYTICS_FILE = path.join(DATA_DIR, 'analytics.json');
const SETTINGS_FILE = path.join(DATA_DIR, 'settings.json');

// Admin password — Render me env var ADMIN_PASS se badal sakte hain
const ADMIN_PASS = process.env.ADMIN_PASS || 'uddan2026';
const SITE_URL = (process.env.SITE_URL || 'https://news-uddan.onrender.com').replace(/\/$/, '');
const SITE_NAME = 'News Uddan';
const SITE_TAGLINE = 'खबरों की उड़ान';

// ---------------------------------------------------------------------------
// Feed configuration (17 feeds)
// ---------------------------------------------------------------------------
const FEEDS = [
  { url: 'https://news.google.com/rss?hl=hi-IN&gl=IN&ceid=IN:hi',                                  category: 'top',        source: 'Google News' },
  { url: 'https://news.google.com/rss/headlines/section/topic/NATION?hl=hi&gl=IN&ceid=IN:hi',      category: 'desh',       source: 'Google News' },
  { url: 'https://feeds.feedburner.com/ndtvkhabar-latest',                                         category: 'desh',       source: 'NDTV India' },
  { url: 'https://feeds.bbci.co.uk/hindi/rss.xml',                                                 category: 'desh',       source: 'BBC Hindi' },
  { url: 'https://www.aajtak.in/rssfeeds/?id=home',                                                category: 'desh',       source: 'Aaj Tak' },
  { url: 'https://www.amarujala.com/rss/breaking-news.xml',                                        category: 'desh',       source: 'Amar Ujala' },
  { url: 'https://news.google.com/rss/headlines/section/topic/WORLD?hl=hi&gl=IN&ceid=IN:hi',       category: 'duniya',     source: 'Google News' },
  { url: 'https://news.google.com/rss/search?q=lucknow%20OR%20%E0%A4%B2%E0%A4%96%E0%A4%A8%E0%A4%8A&hl=hi&gl=IN&ceid=IN:hi', category: 'lucknow', source: 'Google News' },
  { url: 'https://news.google.com/rss/search?q=%E0%A4%89%E0%A4%A4%E0%A5%8D%E0%A4%A4%E0%A4%B0%20%E0%A4%AA%E0%A5%8D%E0%A4%B0%E0%A4%A6%E0%A5%87%E0%A4%B6&hl=hi&gl=IN&ceid=IN:hi', category: 'lucknow', source: 'Google News' },
  { url: 'https://news.google.com/rss/headlines/section/topic/BUSINESS?hl=hi&gl=IN&ceid=IN:hi',    category: 'business',   source: 'Google News' },
  { url: 'https://timesofindia.indiatimes.com/rssfeeds/1898055.cms',                               category: 'business',   source: 'Times of India' },
  { url: 'https://news.google.com/rss/headlines/section/topic/SPORTS?hl=hi&gl=IN&ceid=IN:hi',      category: 'khel',       source: 'Google News' },
  { url: 'https://timesofindia.indiatimes.com/rssfeeds/4719148.cms',                               category: 'khel',       source: 'Times of India' },
  { url: 'https://feeds.bbci.co.uk/hindi/sport/rss.xml',                                           category: 'khel',       source: 'BBC Hindi' },
  { url: 'https://news.google.com/rss/headlines/section/topic/ENTERTAINMENT?hl=hi&gl=IN&ceid=IN:hi', category: 'manoranjan', source: 'Google News' },
  { url: 'https://timesofindia.indiatimes.com/rssfeeds/1081479906.cms',                            category: 'manoranjan', source: 'Times of India' },
  { url: 'https://news.google.com/rss/headlines/section/topic/TECHNOLOGY?hl=hi&gl=IN&ceid=IN:hi',  category: 'tech',       source: 'Google News' },
];

const BLOCKED_SOURCES = ['vietnam.vn','gamsgo','coupons','dealsshutter','bajajfinserv markets','fonearena deals','promo','casino','betting','lottery'];
const SPAM_TITLE_PATTERNS = [
  /% off/i, /डिस्काउंट कोड/i, /कूपन कोड/i, /buy now/i, /sale live/i, /offer ends/i,
  /की छूट/i, /पर छूट/i, /\d+\s*%\s*(की\s*)?छूट/i,
  /^\s*(top \d+|best \d+)\s.{0,40}(deals?|offers?|discount|coupons?)\b/i,
  /\b(coupon|promo code|deal of the day|clearance sale|flash sale)\b/i,
  /सबसे सस्ते? (फोन|मोबाइल|लैपटॉप)/i, /सबसे ज्यादा डाउनलोड/i,
];

function isBlocked(source, title) {
  const s = (source || '').toLowerCase();
  const t = (title || '').toLowerCase();
  if (BLOCKED_SOURCES.some((b) => s.includes(b))) return true;
  if (SPAM_TITLE_PATTERNS.some((re) => re.test(t))) return true;
  return false;
}

const CATEGORIES = {
  top:        { label: 'टॉप न्यूज़' },
  lucknow:    { label: 'लखनऊ-यूपी' },
  desh:       { label: 'देश' },
  duniya:     { label: 'दुनिया' },
  business:   { label: 'बिज़नेस' },
  khel:       { label: 'खेल' },
  manoranjan: { label: 'मनोरंजन' },
  tech:       { label: 'टेक्नोलॉजी' },
};

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------
function fetchUrl(url, redirectsLeft = 5) {
  return new Promise((resolve, reject) => {
    const mod = url.startsWith('https') ? https : http;
    const req = mod.get(url, {
      headers: {
        'User-Agent': 'Mozilla/5.0 (X11; Linux x86_64) NewsUddan/2.0',
        'Accept': 'application/rss+xml, application/xml, text/xml, */*',
      },
      timeout: 15000,
    }, (res) => {
      if ([301, 302, 303, 307, 308].includes(res.statusCode) && res.headers.location && redirectsLeft > 0) {
        const next = new URL(res.headers.location, url).toString();
        res.resume();
        return resolve(fetchUrl(next, redirectsLeft - 1));
      }
      if (res.statusCode !== 200) { res.resume(); return reject(new Error('HTTP ' + res.statusCode)); }
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    });
    req.on('timeout', () => { req.destroy(new Error('timeout')); });
    req.on('error', reject);
  });
}

function decodeEntities(s = '') {
  let out = s;
  for (let pass = 0; pass < 2; pass++) {
    out = out
      .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(+n))
      .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCharCode(parseInt(n, 16)))
      .replace(/&quot;/g, '"').replace(/&apos;/g, "'")
      .replace(/&nbsp;/g, ' ').replace(/&hellip;/g, '…')
      .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
  }
  return out.replace(/\u00a0/g, ' ');
}

function stripTags(s = '') {
  return decodeEntities(s.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1'))
    .replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
}

function getTag(xml, tag) {
  const re = new RegExp('<' + tag + '[^>]*>([\\s\\S]*?)<\\/' + tag + '>', 'i');
  const m = xml.match(re);
  return m ? m[1] : '';
}

function getAttr(xml, tag, attr) {
  const re = new RegExp('<' + tag + '[^>]*\\s' + attr + '="([^"]*)"', 'i');
  const m = xml.match(re);
  return m ? decodeEntities(m[1]) : '';
}

function hashId(str) {
  let h = 5381;
  for (let i = 0; i < str.length; i++) h = ((h << 5) + h + str.charCodeAt(i)) >>> 0;
  return h.toString(36);
}

function cleanText(s = '') {
  return decodeEntities(String(s)).replace(/\u00a0/g, ' ').replace(/\s+/g, ' ').trim();
}
function sanitizeArticle(a) {
  return { ...a, title: cleanText(a.title), desc: cleanText(a.desc || '') };
}
function esc(s) {
  return String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
function slugify(s) {
  return cleanText(s).toLowerCase()
    .replace(/[^\w\u0900-\u097F]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 80) || 'khabar';
}

// ---------------------------------------------------------------------------
// RSS parsing
// ---------------------------------------------------------------------------
function parseFeed(xml, feed) {
  const items = [];
  const itemBlocks = xml.split(/<item[\s>]/).slice(1);
  const now = Date.now();

  for (const raw of itemBlocks) {
    const block = '<item ' + raw.split(/<\/item>/)[0] + '</item>';
    const title = stripTags(getTag(block, 'title'));
    if (!title) continue;

    let link = stripTags(getTag(block, 'link')).trim();
    if (!link) link = getAttr(block, 'link', 'href');

    const desc = stripTags(getTag(block, 'description')).slice(0, 500);
    let pub = getTag(block, 'pubDate') || getTag(block, 'dc:date') || getTag(block, 'published');
    let ts = pub ? Date.parse(pub) : NaN;
    if (isNaN(ts)) ts = now;
    // Kuch feeds IST me date dete hain jise parser UTC maan leta hai — future date ban jaati hai.
    // Isliye future timestamp ko 'abhi' par cap kar do.
    if (ts > now + 60000) ts = now;

    let image = getAttr(block, 'media:content', 'url') ||
                getAttr(block, 'media:thumbnail', 'url') ||
                getAttr(block, 'enclosure', 'url');
    if (!image) {
      const m = block.match(/<img[^>]+src="([^"]+)"/i);
      if (m) image = decodeEntities(m[1]);
    }

    let source = feed.source;
    let finalTitle = title;
    const srcTag = stripTags(getTag(block, 'source'));
    if (srcTag) {
      source = srcTag;
      finalTitle = title.replace(new RegExp('\\s*[-–|]\\s*' + srcTag.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\s*$'), '');
    } else if (/google news/i.test(feed.source)) {
      const parts = title.split(' - ');
      if (parts.length > 1) {
        source = parts.pop().trim();
        finalTitle = parts.join(' - ').trim() || title;
      }
    }

    if (isBlocked(source, finalTitle)) continue;

    const id = hashId(finalTitle + '|' + (link || source));
    items.push({
      id, title: finalTitle, link: link || '#', desc,
      image: image || null, source,
      category: feed.category, ts, fetchedAt: now, own: false,
    });
  }
  return items;
}

// ---------------------------------------------------------------------------
// Store
// ---------------------------------------------------------------------------
let articles = [];      // RSS feed articles
let ownNews = [];       // aapki khud ki khabren
let lastUpdated = 0;
let feedStats = [];
let settings = { adsenseHead: '', adTop: '', adInArticle: '', adSidebar: '', siteName: SITE_NAME };

function ensureDir() {
  try { fs.mkdirSync(DATA_DIR, { recursive: true }); } catch {}
}
function loadJson(file, fallback) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return fallback; }
}
function saveJson(file, obj) {
  try { ensureDir(); fs.writeFileSync(file, JSON.stringify(obj)); } catch (e) { console.error('[save]', e.message); }
}

function loadFromDisk() {
  const raw = loadJson(DATA_FILE, null);
  if (raw && Array.isArray(raw.articles)) {
    articles = raw.articles.filter((a) => !isBlocked(a.source, a.title));
    lastUpdated = raw.lastUpdated || 0;
    feedStats = raw.feedStats || [];
    console.log(`[store] ${articles.length} RSS articles loaded`);
  }
  const own = loadJson(OWN_FILE, null);
  if (own && Array.isArray(own.items)) {
    ownNews = own.items;
    console.log(`[store] ${ownNews.length} apni khabren loaded`);
  }
  const st = loadJson(SETTINGS_FILE, null);
  if (st) settings = { ...settings, ...st };
}

let saveTimer = null;
function saveToDisk() {
  if (saveTimer) return;
  saveTimer = setTimeout(() => {
    saveTimer = null;
    saveJson(DATA_FILE, { lastUpdated, feedStats, articles: articles.slice(0, MAX_ARTICLES) });
  }, 1000);
}
function saveOwn() { saveJson(OWN_FILE, { items: ownNews }); }
function saveSettings() { saveJson(SETTINGS_FILE, settings); }

let refreshing = false;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function fetchFeedWithRetry(feed) {
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const xml = await fetchUrl(feed.url);
      return parseFeed(xml, feed);
    } catch (e) {
      const is429 = /429/.test(e.message);
      if (attempt < 2) await sleep(is429 ? 2500 * (attempt + 1) : 1200);
      else throw e;
    }
  }
}

async function refreshAll() {
  if (refreshing) return;
  refreshing = true;
  const started = Date.now();
  console.log(`[refresh] ${new Date().toISOString()} — ${FEEDS.length} feeds`);

  const results = await Promise.allSettled(FEEDS.map(async (feed, i) => {
    if (/google\.com/.test(feed.url)) await sleep(350 * i);
    return { feed, items: await fetchFeedWithRetry(feed) };
  }));

  const byId = new Map(articles.map((a) => [a.id, a]));
  let added = 0;
  const stats = [];

  results.forEach((r, i) => {
    const feed = FEEDS[i];
    if (r.status === 'fulfilled') {
      const { items } = r.value;
      let fresh = 0;
      for (const it of items) if (!byId.has(it.id)) { byId.set(it.id, it); fresh++; }
      added += fresh;
      stats.push({ source: feed.source, category: feed.category, ok: true, count: items.length, fresh });
    } else {
      stats.push({ source: feed.source, category: feed.category, ok: false, count: 0, fresh: 0, error: r.reason?.message || 'error' });
      console.log(`[refresh] FAIL ${feed.source}/${feed.category}: ${r.reason?.message}`);
    }
  });

  articles = [...byId.values()].sort((a, b) => b.ts - a.ts).slice(0, MAX_ARTICLES);
  lastUpdated = Date.now();
  feedStats = stats;
  saveToDisk();

  const took = ((Date.now() - started) / 1000).toFixed(1);
  const okCount = stats.filter((s) => s.ok).length;
  console.log(`[refresh] done in ${took}s — ${okCount}/${FEEDS.length} feeds OK, +${added} new, total ${articles.length}`);
  refreshing = false;
}

// ---------------------------------------------------------------------------
// Combined list: apni khabren pehle
// ---------------------------------------------------------------------------
function allArticles() {
  const own = ownNews
    .filter((a) => !a.hidden)
    .map((a) => ({ ...a, own: true }))
    .sort((x, y) => y.ts - x.ts);
  return own.concat(articles);
}

const EMPTY_IMG_GRADIENTS = null; // frontend handles gradients

function diversify(list) {
  if (list.length < 6) return list;
  const buckets = new Map();
  for (const a of list) {
    const key = (a.own ? 'OWN' : a.source) + '|' + a.category;
    if (!buckets.has(key)) buckets.set(key, []);
    buckets.get(key).push(a);
  }
  const keys = [...buckets.keys()].sort((x, y) => buckets.get(y)[0].ts - buckets.get(x)[0].ts);
  const out = [];
  const limit = Math.min(60, list.length);
  let round = 0;
  while (out.length < limit) {
    let added = false;
    for (const k of keys) {
      const b = buckets.get(k);
      if (b.length > round) { out.push(b[round]); added = true; }
      if (out.length >= limit) break;
    }
    if (!added) break;
    round++;
  }
  const seen = new Set(out.map((a) => a.id));
  return out.concat(list.filter((a) => !seen.has(a.id)));
}

function listResponse(query) {
  const page = Math.max(1, parseInt(query.get('page') || '1', 10));
  const perPage = Math.min(60, Math.max(1, parseInt(query.get('perPage') || '24', 10)));
  const category = query.get('category') || '';
  const q = (query.get('q') || '').trim().toLowerCase();

  let list = allArticles();
  if (category && CATEGORIES[category]) list = list.filter((a) => a.category === category);
  if (q) {
    list = list.filter((a) =>
      (a.title || '').toLowerCase().includes(q) ||
      (a.desc || '').toLowerCase().includes(q) ||
      (a.source || '').toLowerCase().includes(q));
  }
  if (!category && !q) list = diversify(list);

  const total = list.length;
  const start = (page - 1) * perPage;
  return {
    page, perPage, total,
    totalPages: Math.max(1, Math.ceil(total / perPage)),
    lastUpdated,
    categories: CATEGORIES,
    articles: list.slice(start, start + perPage).map(sanitizeArticle),
  };
}

// ---------------------------------------------------------------------------
// Analytics — page views, unique visitors, referrers, cities
// ---------------------------------------------------------------------------
let analytics = {
  totalViews: 0,
  days: {},          // "2026-12-12": { views, visitors: {hash:1}, paths:{}, refs:{} }
  since: Date.now(),
};
(function initAnalytics() {
  const a = loadJson(ANALYTICS_FILE, null);
  if (a && a.days) analytics = a;
})();

const visitorSeen = new Set();
let analyticsTimer = null;
function saveAnalyticsSoon() {
  if (analyticsTimer) return;
  analyticsTimer = setTimeout(() => { analyticsTimer = null; saveJson(ANALYTICS_FILE, analytics); }, 5000);
}

function todayKey() { return new Date().toISOString().slice(0, 10); }

function trackView(req, pathname, articleId) {
  try {
    const today = todayKey();
    if (!analytics.days[today]) analytics.days[today] = { views: 0, visitors: {}, paths: {}, refs: {}, articles: {} };
    const d = analytics.days[today];

    d.views++;
    analytics.totalViews++;

    // visitor id: IP + user agent ka hash (24 ghante ke liye)
    const ip = (req.headers['x-forwarded-for'] || '').split(',')[0].trim() || req.socket.remoteAddress || '';
    const ua = req.headers['user-agent'] || '';
    const vid = hashId(ip + '|' + ua + '|' + today);
    if (!d.visitors[vid]) d.visitors[vid] = 1;
    visitorSeen.add(today + ':' + vid);

    // kaunsa page
    const p = pathname === '/' ? '/home' : pathname.slice(0, 60);
    d.paths[p] = (d.paths[p] || 0) + 1;

    // kahan se aaye
    let ref = req.headers.referer || '';
    if (ref) {
      try { ref = new URL(ref).hostname.replace(/^www\./, ''); } catch { ref = 'other'; }
      if (ref.includes(req.headers.host || '')) ref = 'internal';
    } else ref = 'direct';
    d.refs[ref] = (d.refs[ref] || 0) + 1;

    if (articleId) d.articles[articleId] = (d.articles[articleId] || 0) + 1;

    // 90 din se purana data hatao
    const keys = Object.keys(analytics.days).sort();
    while (keys.length > 90) delete analytics.days[keys.shift()];

    saveAnalyticsSoon();
  } catch (e) { /* analytics kabhi site na tode */ }
}

function analyticsSummary(days = 30) {
  const out = { totals: { views: 0, visitors: 0 }, days: [], topPaths: {}, topRefs: {}, topArticles: {}, today: null };
  const keys = Object.keys(analytics.days).sort().slice(-days);
  const aggPaths = {}, aggRefs = {}, aggArticles = {};
  for (const k of keys) {
    const d = analytics.days[k];
    const visitors = Object.keys(d.visitors || {}).length;
    out.totals.views += d.views;
    out.totals.visitors += visitors;
    out.days.push({ date: k, views: d.views, visitors });
    for (const [p, n] of Object.entries(d.paths || {})) aggPaths[p] = (aggPaths[p] || 0) + n;
    for (const [r, n] of Object.entries(d.refs || {})) aggRefs[r] = (aggRefs[r] || 0) + n;
    for (const [a, n] of Object.entries(d.articles || {})) aggArticles[a] = (aggArticles[a] || 0) + n;
  }
  out.today = analytics.days[todayKey()] ? {
    date: todayKey(),
    views: analytics.days[todayKey()].views,
    visitors: Object.keys(analytics.days[todayKey()].visitors || {}).length,
  } : { date: todayKey(), views: 0, visitors: 0 };
  const top = (obj, n = 10) => Object.entries(obj).sort((a, b) => b[1] - a[1]).slice(0, n);
  out.topPaths = top(aggPaths);
  out.topRefs = top(aggRefs);
  out.topArticles = top(aggArticles);
  out.allTimeViews = analytics.totalViews;
  return out;
}

// ---------------------------------------------------------------------------
// Admin auth — simple cookie session
// ---------------------------------------------------------------------------
const ADMIN_TOKEN = crypto.createHash('sha256').update('uddan::' + ADMIN_PASS).digest('hex').slice(0, 32);
function isAdmin(req) {
  const c = req.headers.cookie || '';
  return c.includes('uddan_admin=' + ADMIN_TOKEN);
}
function setAdminCookie(res) {
  res.setHeader('Set-Cookie', `uddan_admin=${ADMIN_TOKEN}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${60 * 60 * 24 * 30}`);
}

// ---------------------------------------------------------------------------
// Image proxy
// ---------------------------------------------------------------------------
const IMG_CACHE_DIR = path.join(DATA_DIR, 'imgcache');
const imgMemCache = new Map();
const IMG_MAX_MEM = 120;

function fetchBinary(url, redirectsLeft = 4) {
  return new Promise((resolve, reject) => {
    const mod = url.startsWith('https') ? https : http;
    const req = mod.get(url, {
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36',
        'Accept': 'image/avif,image/webp,image/apng,image/*,*/*;q=0.8',
        'Accept-Language': 'en-IN,en;q=0.9',
        'Referer': (() => { try { return new URL(url).origin + '/'; } catch { return ''; } })(),
      },
      timeout: 12000,
    }, (res) => {
      if ([301, 302, 303, 307, 308].includes(res.statusCode) && res.headers.location && redirectsLeft > 0) {
        res.resume();
        return resolve(fetchBinary(new URL(res.headers.location, url).toString(), redirectsLeft - 1));
      }
      if (res.statusCode !== 200) { res.resume(); return reject(new Error('HTTP ' + res.statusCode)); }
      const type = res.headers['content-type'] || '';
      if (!/^image\//i.test(type)) { res.resume(); return reject(new Error('not image')); }
      const chunks = [];
      let size = 0;
      res.on('data', (c) => { size += c.length; if (size > 6 * 1024 * 1024) req.destroy(); chunks.push(c); });
      res.on('end', () => resolve({ buf: Buffer.concat(chunks), type }));
    });
    req.on('timeout', () => req.destroy(new Error('timeout')));
    req.on('error', reject);
  });
}

async function serveImageProxy(res, rawUrl) {
  const fail = () => { res.writeHead(404, { 'Cache-Control': 'public, max-age=300' }); res.end(); };
  if (!rawUrl || !/^https?:\/\//i.test(rawUrl)) return fail();

  const hit = imgMemCache.get(rawUrl);
  if (hit && Date.now() - hit.ts < 6 * 3600 * 1000) {
    res.writeHead(200, { 'Content-Type': hit.type, 'Cache-Control': 'public, max-age=86400' });
    return res.end(hit.buf);
  }
  const cacheName = hashId(rawUrl) + (rawUrl.match(/\.(jpe?g|png|webp|gif|avif)/i) ? '.' + rawUrl.match(/\.(jpe?g|png|webp|gif|avif)/i)[1].toLowerCase() : '.img');
  const cachePath = path.join(IMG_CACHE_DIR, cacheName);
  try {
    try {
      const buf = fs.readFileSync(cachePath);
      const ext = cacheName.split('.').pop();
      const type = { png: 'image/png', webp: 'image/webp', gif: 'image/gif', avif: 'image/avif', jpg: 'image/jpeg', jpeg: 'image/jpeg' }[ext] || 'image/jpeg';
      imgMemCache.set(rawUrl, { buf, type, ts: Date.now() });
      res.writeHead(200, { 'Content-Type': type, 'Cache-Control': 'public, max-age=86400' });
      return res.end(buf);
    } catch {}
    const { buf, type } = await fetchBinary(rawUrl);
    imgMemCache.set(rawUrl, { buf, type, ts: Date.now() });
    if (imgMemCache.size > IMG_MAX_MEM) imgMemCache.delete(imgMemCache.keys().next().value);
    try { ensureDir(); fs.mkdirSync(IMG_CACHE_DIR, { recursive: true }); fs.writeFileSync(cachePath, buf); } catch {}
    res.writeHead(200, { 'Content-Type': type, 'Cache-Control': 'public, max-age=86400' });
    res.end(buf);
  } catch { fail(); }
}

// ---------------------------------------------------------------------------
// HTTP helpers
// ---------------------------------------------------------------------------
function sendJson(res, code, obj) {
  res.writeHead(code, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'Access-Control-Allow-Origin': '*',
  });
  res.end(JSON.stringify(obj));
}
function sendHtml(res, html, code = 200) {
  res.writeHead(code, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-cache' });
  res.end(html);
}
function readBody(req, limit = 2 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (c) => { size += c.length; if (size > limit) { req.destroy(); reject(new Error('too big')); } chunks.push(c); });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}
function parseForm(body) {
  const out = {};
  for (const pair of (body || '').split('&')) {
    if (!pair) continue;
    const [k, v] = pair.split('=');
    if (k) out[decodeURIComponent(k.replace(/\+/g, ' '))] = decodeURIComponent((v || '').replace(/\+/g, ' '));
  }
  return out;
}

// ---------------------------------------------------------------------------
// Article page (SEO ke liye — Google isko index karega, share bhi isi par hoga)
// ---------------------------------------------------------------------------
function articlePage(a) {
  const url = `${SITE_URL}/news/${encodeURIComponent(a.id)}`;
  const img = a.image ? `${SITE_URL}/imgproxy?u=${encodeURIComponent(a.image)}` : `${SITE_URL}/og.png`;
  const desc = (a.desc || a.title || '').slice(0, 160);
  const ld = {
    '@context': 'https://schema.org',
    '@type': 'NewsArticle',
    headline: a.title,
    image: [img],
    datePublished: new Date(a.ts).toISOString(),
    dateModified: new Date(a.ts).toISOString(),
    author: { '@type': 'Organization', name: a.source || 'News Uddan' },
    publisher: { '@type': 'Organization', name: SITE_NAME, logo: { '@type': 'ImageObject', url: `${SITE_URL}/og.png` } },
    mainEntityOfPage: { '@type': 'WebPage', '@id': url },
    description: desc,
  };
  const shareText = encodeURIComponent(a.title);
  const shareUrl = encodeURIComponent(url);

  return `<!DOCTYPE html>
<html lang="hi">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>${esc(a.title)} | ${SITE_NAME}</title>
<meta name="description" content="${esc(desc)}">
<link rel="canonical" href="${esc(url)}">
<meta property="og:type" content="article">
<meta property="og:title" content="${esc(a.title)}">
<meta property="og:description" content="${esc(desc)}">
<meta property="og:image" content="${esc(img)}">
<meta property="og:url" content="${esc(url)}">
<meta property="og:site_name" content="${SITE_NAME}">
<meta name="twitter:card" content="summary_large_image">
<meta name="twitter:title" content="${esc(a.title)}">
<meta name="twitter:image" content="${esc(img)}">
<link rel="icon" href="data:image/svg+xml,<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 100 100'><text y='.9em' font-size='90'>📰</text></svg>">
<script type="application/ld+json">${JSON.stringify(ld)}</script>
${settings.adsenseHead || ''}
<style>
  *{box-sizing:border-box}
  body{margin:0;font-family:"Noto Sans Devanagari","Nirmala UI","Mangal",-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,Arial,sans-serif;
       background:#f4f5f7;color:#15161a;line-height:1.7;font-size:17px}
  a{color:inherit;text-decoration:none}
  .wrap{max-width:760px;margin:0 auto;padding:0 16px}
  header{background:#fff;border-bottom:1px solid #e6e8ec;position:sticky;top:0;z-index:10}
  .bar{display:flex;align-items:center;justify-content:space-between;height:58px}
  .logo{display:flex;align-items:center;gap:8px;font-weight:900;font-size:19px}
  .logo .m{width:30px;height:30px;border-radius:8px;background:linear-gradient(135deg,#d92027,#ff7a3d);display:grid;place-items:center;color:#fff;font-size:16px}
  .logo b{color:#d92027}
  .back{font-size:13.5px;font-weight:700;color:#6b7280;border:1px solid #e6e8ec;padding:7px 13px;border-radius:999px}
  .back:hover{color:#d92027;border-color:#d92027}
  main{padding:20px 0 50px}
  .card{background:#fff;border:1px solid #e6e8ec;border-radius:14px;overflow:hidden}
  .hero{aspect-ratio:16/9;background:#eceef1}
  .hero img{width:100%;height:100%;object-fit:cover;display:block}
  .body{padding:22px 24px 28px}
  .pill{display:inline-block;background:#d92027;color:#fff;font-size:11px;font-weight:800;letter-spacing:.6px;padding:4px 9px;border-radius:5px}
  .pill.own{background:#0f766e}
  h1{margin:12px 0 10px;font-size:28px;line-height:1.35;font-weight:800;letter-spacing:-.4px}
  .meta{color:#6b7280;font-size:13.5px;font-weight:600;padding-bottom:14px;border-bottom:1px solid #f1f2f5;margin-bottom:18px}
  .desc{font-size:17px;color:#3d4048;margin:0 0 22px;white-space:pre-wrap}
  .share{display:flex;flex-wrap:wrap;gap:9px;margin:22px 0}
  .sbtn{display:inline-flex;align-items:center;gap:7px;padding:10px 16px;border-radius:999px;font-size:13.5px;font-weight:700;border:1px solid #e6e8ec;background:#fff}
  .sbtn.wa{background:#25D366;color:#fff;border-color:#25D366}
  .sbtn.tg{background:#229ED9;color:#fff;border-color:#229ED9}
  .sbtn.fb{background:#1877F2;color:#fff;border-color:#1877F2}
  .sbtn.cp{color:#3d4048}
  .cta{display:block;text-align:center;background:#d92027;color:#fff;padding:14px;border-radius:999px;font-weight:800;font-size:15px;margin-top:8px}
  .src{font-size:12.5px;color:#6b7280;margin-top:18px;padding-top:14px;border-top:1px solid #f1f2f5}
  footer{color:#6b7280;font-size:12.5px;text-align:center;padding:26px 16px 40px}
  footer a{color:#d92027;font-weight:700}
  @media(max-width:600px){h1{font-size:22px}.body{padding:16px 16px 22px}.desc{font-size:16px}}
</style>
</head>
<body>
<header><div class="wrap bar">
  <a href="/" class="logo"><span class="m">📰</span><span>News <b>Uddan</b></span></a>
  <a href="/" class="back">← होम</a>
</div></header>
<main><div class="wrap">
  <article class="card">
    ${a.image ? `<div class="hero"><img src="/imgproxy?u=${encodeURIComponent(a.image)}" alt="${esc(a.title)}" onerror="this.parentNode.style.display='none'"></div>` : ''}
    <div class="body">
      <span class="pill${a.own ? ' own' : ''}">${a.own ? 'आपकी खबर' : esc(CATEGORIES[a.category]?.label || 'खबर')}</span>
      <h1>${esc(a.title)}</h1>
      <div class="meta">${esc(a.source || SITE_NAME)} · ${new Date(a.ts).toLocaleString('hi-IN', { day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit' })}</div>
      ${settings.adInArticle || ''}
      <p class="desc">${esc(a.desc || '')}</p>
      <div class="share">
        <a class="sbtn wa" target="_blank" rel="noopener" href="https://wa.me/?text=${encodeURIComponent(a.title + ' ' + url)}">WhatsApp</a>
        <a class="sbtn tg" target="_blank" rel="noopener" href="https://t.me/share/url?url=${shareUrl}&text=${shareText}">Telegram</a>
        <a class="sbtn fb" target="_blank" rel="noopener" href="https://www.facebook.com/sharer/sharer.php?u=${shareUrl}">Facebook</a>
        <button class="sbtn cp" onclick="navigator.clipboard.writeText('${esc(url)}').then(()=>{this.textContent='✅ कॉपी हो गया'})">🔗 लिंक कॉपी</button>
      </div>
      <a class="cta" href="/">📰 और खबरें पढ़ें — News Uddan</a>
      ${a.link && a.link !== '#' ? `<p class="src">स्रोत: ${esc(a.source)} — <a href="${esc(a.link)}" target="_blank" rel="noopener nofollow">मूल खबर पढ़ें ↗</a></p>` : ''}
    </div>
  </article>
</div></main>
<footer>
  © ${new Date().getFullYear()} ${SITE_NAME} — ${SITE_TAGLINE} · Made with ❤️ in Lucknow<br>
  <a href="/">होम</a> · <a href="/privacy">प्राइवेसी</a> · <a href="/about">हमारे बारे में</a>
</footer>
</body>
</html>`;
}

// ---------------------------------------------------------------------------
// Static info pages
// ---------------------------------------------------------------------------
function infoPage(title, html) {
  return `<!DOCTYPE html><html lang="hi"><head><meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>${esc(title)} | ${SITE_NAME}</title>
<meta name="robots" content="index,follow">
<link rel="icon" href="data:image/svg+xml,<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 100 100'><text y='.9em' font-size='90'>📰</text></svg>">
<style>body{margin:0;font-family:"Noto Sans Devanagari",-apple-system,"Segoe UI",Roboto,Arial,sans-serif;background:#f4f5f7;color:#15161a;line-height:1.75}
.wrap{max-width:720px;margin:0 auto;padding:0 16px}
header{background:#fff;border-bottom:1px solid #e6e8ec}.bar{display:flex;align-items:center;justify-content:space-between;height:58px}
.logo{display:flex;align-items:center;gap:8px;font-weight:900;font-size:19px}.logo .m{width:30px;height:30px;border-radius:8px;background:linear-gradient(135deg,#d92027,#ff7a3d);display:grid;place-items:center;color:#fff;font-size:16px}.logo b{color:#d92027}
.back{font-size:13.5px;font-weight:700;color:#6b7280;border:1px solid #e6e8ec;padding:7px 13px;border-radius:999px}
main{padding:26px 0 50px}.card{background:#fff;border:1px solid #e6e8ec;border-radius:14px;padding:26px}
h1{margin:0 0 16px;font-size:25px;font-weight:800}h2{font-size:18px;margin:22px 0 8px}p{color:#3d4048;margin:10px 0}a{color:#d92027}
footer{color:#6b7280;font-size:12.5px;text-align:center;padding:20px}</style></head>
<body><header><div class="wrap bar"><a href="/" class="logo"><span class="m">📰</span><span>News <b>Uddan</b></span></a><a href="/" class="back">← होम</a></div></header>
<main><div class="wrap"><div class="card">${html}</div></div></main>
<footer>© ${new Date().getFullYear()} ${SITE_NAME} · Made with ❤️ in Lucknow</footer></body></html>`;
}

const PRIVACY_HTML = infoPage('प्राइवेसी पॉलिसी', `
<h1>प्राइवेसी पॉलिसी</h1>
<p>अंतिम अपडेट: ${new Date().toLocaleDateString('hi-IN')}</p>
<h2>हम क्या जानकारी इकट्ठा करते हैं</h2>
<p>हम आपका नाम, ईमेल या फोन नंबर नहीं मांगते। केवल विज़िट की गिनती के लिए सामान्य जानकारी (पेज, समय, ब्राउज़र) दर्ज होती है।</p>
<h2>कुकीज़</h2>
<p>हमारी साइट तकनीकी कुकीज़ इस्तेमाल करती है। विज्ञापन देने वाली कंपनियां (जैसे Google AdSense) अपनी कुकीज़ का उपयोग कर सकती हैं ताकि आपको उपयुक्त विज्ञापन दिखाए जा सकें।</p>
<h2>Google AdSense</h2>
<p>हम Google AdSense का उपयोग कर सकते हैं। Google विज्ञापन दिखाने के लिए आपकी विज़िट की जानकारी का उपयोग करता है। आप <a href="https://www.google.com/settings/ads" target="_blank" rel="noopener">Google Ads Settings</a> से पर्सनलाइज़्ड विज्ञापन बंद कर सकते हैं।</p>
<h2>दूसरी वेबसाइटों के लिंक</h2>
<p>हमारी साइट पर अन्य न्यूज़ वेबसाइटों के लिंक हैं। उनकी प्राइवेसी पॉलिसी हमारी नहीं है — उन्हें पढ़ना आपकी ज़िम्मेदारी है।</p>
<h2>बच्चों की प्राइवेसी</h2>
<p>हम 13 साल से कम उम्र के बच्चों से कोई जानकारी नहीं लेते।</p>
<h2>संपर्क</h2>
<p>कोई सवाल हो तो ईमेल करें: <b>anilkumarshukla16031966@gmail.com</b></p>
`);

const ABOUT_HTML = infoPage('हमारे बारे में', `
<h1>News Uddan — खबरों की उड़ान</h1>
<p><b>News Uddan</b> एक हिंदी न्यूज़ एग्रीगेटर है जो लखनऊ, उत्तर प्रदेश से चलाया जाता है। हमारा मकसद है — ताज़ा और भरोसेमंद खबरें एक ही जगह, आसान भाषा में।</p>
<h2>खबरें कहाँ से आती हैं</h2>
<p>हम India के प्रमुख न्यूज़ स्रोतों (Google News, NDTV India, BBC Hindi, Aaj Tak, Amar Ujala, Times of India) से खबरें इकट्ठा करते हैं। हर खबर के साथ स्रोत का नाम और मूल लिंक दिया जाता है। पूरी खबर पढ़ने के लिए आप मूल वेबसाइट पर जाते हैं।</p>
<h2>कॉपीराइट</h2>
<p>सभी खबरों का कॉपीराइट उनके मूल प्रकाशकों के पास है। हम केवल हेडलाइन और छोटा सारांश दिखाते हैं, साथ में स्रोत का लिंक देते हैं। अगर आपको लगता है कि किसी सामग्री से आपका कॉपीराइट प्रभावित हुआ है, तो हमें ईमेल करें — हम 48 घंटे में हटा देंगे।</p>
<h2>संपर्क</h2>
<p>ईमेल: <b>anilkumarshukla16031966@gmail.com</b><br>स्थान: लखनऊ, उत्तर प्रदेश, भारत</p>
`);

const CONTACT_HTML = infoPage('संपर्क करें', `
<h1>संपर्क करें</h1>
<p>कोई खबर भेजनी है? विज्ञापन करना है? या कोई सुझाव है? हमसे संपर्क करें।</p>
<h2>ईमेल</h2>
<p><b>anilkumarshukla16031966@gmail.com</b></p>
<h2>क्या-क्या भेज सकते हैं</h2>
<p>• अपने इलाके की खबर<br>• फोटो/वीडियो के साथ सूचना<br>• विज्ञापन के लिए पूछताछ<br>• साइट में सुधार का सुझाव</p>
<h2>स्थान</h2>
<p>लखनऊ, उत्तर प्रदेश, भारत</p>
`);

// ---------------------------------------------------------------------------
// Admin panel HTML
// ---------------------------------------------------------------------------
function adminLoginPage(err = '') {
  return `<!DOCTYPE html><html lang="hi"><head><meta charset="UTF-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><title>Admin Login | ${SITE_NAME}</title>
<link rel="icon" href="data:image/svg+xml,<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 100 100'><text y='.9em' font-size='90'>📰</text></svg>">
<style>body{margin:0;font-family:"Noto Sans Devanagari",-apple-system,"Segoe UI",Roboto,sans-serif;background:#15161a;color:#fff;display:grid;place-items:center;min-height:100vh;padding:20px}
.box{background:#1e2128;border:1px solid #2e323c;border-radius:16px;padding:30px;width:100%;max-width:380px}
h1{margin:0 0 6px;font-size:20px}p.s{margin:0 0 22px;color:#8b91a0;font-size:13.5px}
input{width:100%;box-sizing:border-box;height:46px;border-radius:10px;border:1px solid #2e323c;background:#15161a;color:#fff;padding:0 14px;font-size:16px;outline:none;margin-bottom:14px}
input:focus{border-color:#d92027}
button{width:100%;height:46px;border:0;border-radius:10px;background:#d92027;color:#fff;font-weight:800;font-size:15px;cursor:pointer}
button:hover{background:#a8151b}
.e{background:#3b1517;border:1px solid #7a2226;color:#ff8b90;padding:10px 12px;border-radius:8px;font-size:13px;margin-bottom:14px}
a{color:#8b91a0;font-size:13px;text-align:center;display:block;margin-top:16px;text-decoration:none}</style></head>
<body><form class="box" method="POST" action="/admin/login">
<h1>📰 ${SITE_NAME}</h1><p class="s">एडमिन पैनल — लॉगिन करें</p>
${err ? `<div class="e">${esc(err)}</div>` : ''}
<input type="password" name="pass" placeholder="पासवर्ड" required autofocus>
<button type="submit">लॉगिन</button>
<a href="/">← साइट पर वापस</a>
</form></body></html>`;
}

function adminPage() {
  const own = ownNews.slice().sort((a, b) => b.ts - a.ts);
  const rows = own.map((a) => `
    <tr>
      <td>${a.image ? `<img src="/imgproxy?u=${encodeURIComponent(a.image)}" style="width:52px;height:38px;object-fit:cover;border-radius:6px">` : '<span style="color:#6b7280">—</span>'}</td>
      <td><b>${esc(a.title)}</b><div style="color:#6b7280;font-size:12px">${new Date(a.ts).toLocaleString('hi-IN')}</div></td>
      <td>${esc(CATEGORIES[a.category]?.label || a.category)}</td>
      <td style="white-space:nowrap">
        <a class="mini" href="/news/${encodeURIComponent(a.id)}" target="_blank">देखें</a>
        <form method="POST" action="/admin/delete" style="display:inline" onsubmit="return confirm('हटाना है?')">
          <input type="hidden" name="id" value="${esc(a.id)}"><button class="mini del">हटाएं</button>
        </form>
      </td>
    </tr>`).join('');

  const stats = analyticsSummary(30);
  const maxViews = Math.max(1, ...stats.days.map((d) => d.views));
  const chart = stats.days.slice(-14).map((d) => {
    const h = Math.round((d.views / maxViews) * 100);
    return `<div class="bar-wrap" title="${d.date}: ${d.views} views, ${d.visitors} visitors">
      <div class="bar" style="height:${Math.max(4, h)}%"></div>
      <span>${d.date.slice(8)}</span></div>`;
  }).join('');

  const titleOf = (id) => {
    const a = allArticles().find((x) => x.id === id);
    return a ? a.title : id;
  };
  const listRows = (arr, empty = 'कोई डेटा नहीं', useTitle = false) => arr.length
    ? arr.map(([k, v]) => `<tr><td>${useTitle ? `<a href="/news/${encodeURIComponent(k)}" target="_blank" style="color:#15161a">${esc(titleOf(k))}</a>` : esc(k)}</td><td style="text-align:right"><b>${v}</b></td></tr>`).join('')
    : `<tr><td colspan="2" style="color:#6b7280">${empty}</td></tr>`;

  return `<!DOCTYPE html><html lang="hi"><head><meta charset="UTF-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><title>Admin | ${SITE_NAME}</title>
<link rel="icon" href="data:image/svg+xml,<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 100 100'><text y='.9em' font-size='90'>📰</text></svg>">
<style>
*{box-sizing:border-box}body{margin:0;font-family:"Noto Sans Devanagari",-apple-system,"Segoe UI",Roboto,sans-serif;background:#f4f5f7;color:#15161a;line-height:1.6}
header{background:#15161a;color:#fff;position:sticky;top:0;z-index:20}
.bar{max-width:1080px;margin:0 auto;padding:0 16px;display:flex;align-items:center;justify-content:space-between;height:58px}
.bar h1{margin:0;font-size:17px;font-weight:900}.bar h1 b{color:#ff5a60}
.bar a{color:#b9bcc4;font-size:13px;font-weight:700;text-decoration:none;margin-left:14px}
.bar a:hover{color:#fff}
.wrap{max-width:1080px;margin:0 auto;padding:22px 16px 60px}
.card{background:#fff;border:1px solid #e6e8ec;border-radius:14px;padding:20px;margin-bottom:18px}
.card h2{margin:0 0 16px;font-size:16px;font-weight:800;display:flex;align-items:center;gap:9px}
.card h2 .b{width:4px;height:16px;background:#d92027;border-radius:2px}
label{display:block;font-size:13px;font-weight:700;color:#3d4048;margin:0 0 5px}
input,select,textarea{width:100%;box-sizing:border-box;border:1px solid #dfe2e8;border-radius:9px;padding:10px 12px;font-size:14.5px;font-family:inherit;outline:none;background:#fff}
input:focus,select:focus,textarea:focus{border-color:#d92027;box-shadow:0 0 0 3px rgba(217,32,39,.08)}
textarea{resize:vertical;min-height:110px;line-height:1.6}
.grid{display:grid;grid-template-columns:1fr 1fr;gap:14px}
.f{margin-bottom:14px}
.btn{border:0;border-radius:9px;padding:11px 20px;font-size:14px;font-weight:800;cursor:pointer;font-family:inherit}
.btn.p{background:#d92027;color:#fff}.btn.p:hover{background:#a8151b}
.btn.g{background:#0f766e;color:#fff}
.ok{background:#e7f7ef;border:1px solid #a7dcc0;color:#0a6b3d;padding:10px 14px;border-radius:9px;font-size:13.5px;font-weight:700;margin-bottom:16px}
.kpi{display:grid;grid-template-columns:repeat(4,1fr);gap:12px;margin-bottom:18px}
.k{background:#fff;border:1px solid #e6e8ec;border-radius:12px;padding:15px}
.k .n{font-size:26px;font-weight:900;letter-spacing:-1px}
.k .l{font-size:11.5px;color:#6b7280;font-weight:700;text-transform:uppercase;letter-spacing:.5px}
.k .s{font-size:11.5px;color:#0f766e;font-weight:700;margin-top:2px}
.chart{display:flex;align-items:flex-end;gap:6px;height:110px;padding-top:8px}
.bar-wrap{flex:1;display:flex;flex-direction:column;align-items:center;justify-content:flex-end;height:100%}
.bar{width:100%;background:linear-gradient(180deg,#ff5a60,#d92027);border-radius:4px 4px 0 0;min-height:3px}
.bar-wrap span{font-size:9.5px;color:#9ca3af;margin-top:4px}
table{width:100%;border-collapse:collapse;font-size:13.5px}
th{text-align:left;font-size:11px;text-transform:uppercase;letter-spacing:.5px;color:#6b7280;padding:8px 6px;border-bottom:1px solid #e6e8ec}
td{padding:9px 6px;border-bottom:1px solid #f1f2f5;vertical-align:middle}
.mini{font-size:12px;font-weight:700;padding:5px 10px;border-radius:7px;border:1px solid #dfe2e8;background:#fff;color:#3d4048;text-decoration:none;cursor:pointer;font-family:inherit;display:inline-block}
.mini:hover{border-color:#d92027;color:#d92027}
.mini.del:hover{border-color:#dc2626;color:#dc2626}
.two{display:grid;grid-template-columns:1fr 1fr;gap:18px}
.hint{font-size:12px;color:#6b7280;margin-top:4px}
@media(max-width:760px){.kpi{grid-template-columns:1fr 1fr}.two,.grid{grid-template-columns:1fr}}
</style></head>
<body>
<header><div class="bar">
  <h1>📰 News <b>Uddan</b> — Admin</h1>
  <div><a href="/" target="_blank">साइट देखें ↗</a><a href="/admin/logout">लॉगआउट</a></div>
</div></header>
<div class="wrap">

  <div class="kpi">
    <div class="k"><div class="l">आज के विज़िटर</div><div class="n">${stats.today.visitors}</div><div class="s">${stats.today.views} page views</div></div>
    <div class="k"><div class="l">30 दिन विज़िटर</div><div class="n">${stats.totals.visitors}</div><div class="s">${stats.totals.views} views</div></div>
    <div class="k"><div class="l">कुल (all time)</div><div class="n">${stats.allTimeViews}</div><div class="s">page views</div></div>
    <div class="k"><div class="l">आपकी खबरें</div><div class="n">${ownNews.length}</div><div class="s">published</div></div>
  </div>

  <div class="card">
    <h2><span class="b"></span>पिछले 14 दिन का ट्रैफिक</h2>
    <div class="chart">${chart || '<p style="color:#6b7280;font-size:13px">अभी कोई डेटा नहीं — साइट खोलो तो डेटा आना शुरू होगा</p>'}</div>
  </div>

  <div class="two">
    <div class="card">
      <h2><span class="b"></span>सबसे ज़्यादा देखे गए (30 दिन)</h2>
      <table><tr><th>पेज/खबर</th><th style="text-align:right">Views</th></tr>${listRows(stats.topArticles, 'अभी कोई डेटा नहीं', true)}</table>
    </div>
    <div class="card">
      <h2><span class="b"></span>ट्रैफिक कहाँ से आया</h2>
      <table><tr><th>Source</th><th style="text-align:right">Visits</th></tr>${listRows(stats.topRefs, 'अभी कोई डेटा नहीं')}</table>
    </div>
  </div>

  <div class="card">
    <h2><span class="b"></span>नई खबर लिखें</h2>
    <form method="POST" action="/admin/add">
      <div class="f"><label>हेडलाइन (शीर्षक) *</label>
        <input name="title" required placeholder="जैसे: लखनऊ में आज से नई बस सेवा शुरू" maxlength="180"></div>
      <div class="grid">
        <div class="f"><label>कैटेगरी</label>
          <select name="category">${Object.entries(CATEGORIES).map(([k, v]) => `<option value="${k}">${v.label}</option>`).join('')}</select></div>
        <div class="f"><label>स्रोत (जैसे: News Uddan)</label>
          <input name="source" value="News Uddan" maxlength="60"></div>
      </div>
      <div class="f"><label>इमेज URL (optional)</label>
        <input name="image" placeholder="https://..." maxlength="500">
        <div class="hint">कोई भी photo ka direct link. Khali chhodo to gradient card banega.</div></div>
      <div class="f"><label>खबर का विवरण * (अपने शब्दों में — 2-5 लाइन)</label>
        <textarea name="desc" required placeholder="खबर अपने शब्दों में लिखें... स्रोत का हवाला दें।"></textarea></div>
      <div class="f"><label>मूल स्रोत का लिंक (optional)</label>
        <input name="link" placeholder="https://..." maxlength="500">
        <div class="hint">Agar kisi aur site se inspiration li hai to credit dena zaroori hai.</div></div>
      <button class="btn p" type="submit">✓ खबर पब्लिश करें</button>
    </form>
  </div>

  <div class="card">
    <h2><span class="b"></span>आपकी खबरें (${own.length})</h2>
    <table>
      <tr><th></th><th>शीर्षक</th><th>कैटेगरी</th><th>क्रिया</th></tr>
      ${rows || '<tr><td colspan="4" style="color:#6b7280">अभी कोई खबर नहीं — ऊपर से पहली खबर लिखें</td></tr>'}
    </table>
  </div>

  <div class="card">
    <h2><span class="b"></span>विज्ञापन सेटिंग (AdSense / Adsterra)</h2>
    <form method="POST" action="/admin/ads">
      <div class="f"><label>&lt;head&gt; में जाने वाला code (AdSense verification)</label>
        <textarea name="adsenseHead" placeholder="&lt;script async src=&quot;...adsbygoogle.js?client=ca-pub-XXXX&quot; crossorigin=&quot;anonymous&quot;&gt;&lt;/script&gt;">${esc(settings.adsenseHead || '')}</textarea></div>
      <div class="f"><label>ऊपर का banner (home page)</label>
        <textarea name="adTop" placeholder="&lt;div&gt;...&lt;/div&gt;">${esc(settings.adTop || '')}</textarea></div>
      <div class="f"><label>खबर के अंदर का ad</label>
        <textarea name="adInArticle" placeholder="&lt;div&gt;...&lt;/div&gt;">${esc(settings.adInArticle || '')}</textarea></div>
      <div class="f"><label>Sidebar ad</label>
        <textarea name="adSidebar" placeholder="&lt;div&gt;...&lt;/div&gt;">${esc(settings.adSidebar || '')}</textarea></div>
      <button class="btn g" type="submit">✓ सेव करें</button>
    </form>
  </div>

  <div class="card">
    <h2><span class="b"></span>ज़रूरी लिंक</h2>
    <p style="font-size:13.5px;color:#3d4048;margin:0 0 8px">
      <a href="/sitemap.xml" target="_blank">sitemap.xml</a> — Google Search Console में submit करें (SEO के लिए ज़रूरी)<br>
      <a href="/robots.txt" target="_blank">robots.txt</a> · <a href="/privacy" target="_blank">Privacy</a> · <a href="/about" target="_blank">About</a> · <a href="/contact" target="_blank">Contact</a>
    </p>
    <p style="font-size:12.5px;color:#6b7280;margin:0">
      ⚠️ Render free tier पर data restart होने पर मिट सकता है। कभी-कभी <b>Backup</b> लेते रहें।
    </p>
  </div>

</div>
<script>
// form submit ke baad scroll top
if (location.search.includes('ok=1')) window.scrollTo({top:0,behavior:'smooth'});
</script>
</body></html>`;
}

// ---------------------------------------------------------------------------
// Sitemap + robots
// ---------------------------------------------------------------------------
function sitemap() {
  const list = allArticles().slice(0, 500);
  const urls = [`<url><loc>${SITE_URL}/</loc><changefreq>hourly</changefreq><priority>1.0</priority></url>`];
  for (const a of list) {
    urls.push(`<url><loc>${SITE_URL}/news/${encodeURIComponent(a.id)}</loc><lastmod>${new Date(a.ts).toISOString()}</lastmod><changefreq>daily</changefreq><priority>0.7</priority></url>`);
  }
  return `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${urls.join('')}</urlset>`;
}

// ---------------------------------------------------------------------------
// HTTP server
// ---------------------------------------------------------------------------
const MIME = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8', '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.ico': 'image/x-icon',
  '.xml': 'application/xml; charset=utf-8',
};

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  const p = url.pathname;

  try {
    // ---------- APIs ----------
    if (p === '/api/news') { trackView(req, p); return sendJson(res, 200, listResponse(url.searchParams)); }
    if (p === '/api/meta') {
      return sendJson(res, 200, {
        lastUpdated, total: allArticles().length, ownCount: ownNews.length, feedStats,
        categories: CATEGORIES, sources: [...new Set(FEEDS.map((f) => f.source))],
        refreshMinutes: REFRESH_MS / 60000, siteName: SITE_NAME, siteUrl: SITE_URL,
      });
    }
    if (p === '/api/latest-id') {
      const all = allArticles();
      return sendJson(res, 200, { newest: all[0]?.ts || 0, ids: all.slice(0, 5).map((a) => a.id) });
    }
    if (p === '/imgproxy') return serveImageProxy(res, url.searchParams.get('u') || '');
    if (p === '/api/refresh') {
      refreshAll().then(() => sendJson(res, 200, { ok: true, total: allArticles().length, lastUpdated }))
                  .catch((e) => sendJson(res, 500, { ok: false, error: e.message }));
      return;
    }

    // ---------- SEO ----------
    if (p === '/sitemap.xml') {
      res.writeHead(200, { 'Content-Type': MIME['.xml'] });
      return res.end(sitemap());
    }
    if (p === '/robots.txt') {
      res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
      return res.end(`User-agent: *\nAllow: /\nDisallow: /admin\nSitemap: ${SITE_URL}/sitemap.xml\n`);
    }

    // ---------- Admin ----------
    if (p === '/admin/login') {
      if (req.method === 'POST') {
        const form = parseForm(await readBody(req));
        if (form.pass === ADMIN_PASS) {
          setAdminCookie(res);
          res.writeHead(302, { Location: '/admin' });
          return res.end();
        }
        return sendHtml(res, adminLoginPage('गलत पासवर्ड। फिर कोशिश करें।'), 401);
      }
      return sendHtml(res, adminLoginPage());
    }
    if (p === '/admin/logout') {
      res.setHeader('Set-Cookie', 'uddan_admin=; Path=/; Max-Age=0');
      res.writeHead(302, { Location: '/admin' });
      return res.end();
    }
    if (p === '/admin' || p.startsWith('/admin/')) {
      if (!isAdmin(req)) {
        if (p !== '/admin') { res.writeHead(302, { Location: '/admin' }); return res.end(); }
        return sendHtml(res, adminLoginPage());
      }

      if (p === '/admin/add' && req.method === 'POST') {
        const f = parseForm(await readBody(req));
        const title = cleanText(f.title || '').slice(0, 200);
        const desc = cleanText(f.desc || '').slice(0, 1500);
        if (title && desc) {
          const ts = Date.now();
          ownNews.unshift({
            id: 'own-' + hashId(title + ts),
            title, desc,
            link: (f.link || '').trim(),
            image: (f.image || '').trim() || null,
            source: cleanText(f.source || 'News Uddan').slice(0, 60),
            category: CATEGORIES[f.category] ? f.category : 'top',
            ts, own: true,
          });
          saveOwn();
        }
        res.writeHead(302, { Location: '/admin?ok=1' });
        return res.end();
      }
      if (p === '/admin/delete' && req.method === 'POST') {
        const f = parseForm(await readBody(req));
        ownNews = ownNews.filter((a) => a.id !== f.id);
        saveOwn();
        res.writeHead(302, { Location: '/admin?ok=1' });
        return res.end();
      }
      if (p === '/admin/ads' && req.method === 'POST') {
        const f = parseForm(await readBody(req));
        settings.adsenseHead = f.adsenseHead || '';
        settings.adTop = f.adTop || '';
        settings.adInArticle = f.adInArticle || '';
        settings.adSidebar = f.adSidebar || '';
        saveSettings();
        res.writeHead(302, { Location: '/admin?ok=1' });
        return res.end();
      }
      return sendHtml(res, adminPage());
    }

    // ---------- og image ----------
    if (p === '/og.png') {
      try {
        const buf = fs.readFileSync(path.join(__dirname, 'og.png'));
        res.writeHead(200, { 'Content-Type': 'image/png', 'Cache-Control': 'public, max-age=86400' });
        return res.end(buf);
      } catch { res.writeHead(404); return res.end(); }
    }

    // ---------- Info pages ----------
    if (p === '/privacy') return sendHtml(res, PRIVACY_HTML);
    if (p === '/about') return sendHtml(res, ABOUT_HTML);
    if (p === '/contact') return sendHtml(res, CONTACT_HTML);

    // ---------- Article page ----------
    if (p.startsWith('/news/')) {
      const id = decodeURIComponent(p.slice(6));
      const a = allArticles().find((x) => x.id === id);
      if (!a) { res.writeHead(302, { Location: '/' }); return res.end(); }
      trackView(req, p, a.id);
      return sendHtml(res, articlePage(a));
    }

    // ---------- Home ----------
    if (p === '/' || p === '/index.html') {
      trackView(req, '/');
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-cache' });
      return res.end(PAGE_HTML());
    }

    // ---------- 404 ----------
    res.writeHead(302, { Location: '/' });
    return res.end();
  } catch (e) {
    console.error('[server]', e.message);
    try { res.writeHead(500); res.end('Error'); } catch {}
  }
});

// ---------------------------------------------------------------------------
// Home page HTML (function — settings.ads inject karne ke liye)
// ---------------------------------------------------------------------------
function PAGE_HTML() {
  return `<!DOCTYPE html>
<html lang="hi">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>${SITE_NAME} — ${SITE_TAGLINE} | ताज़ा हिंदी खबरें</title>
<meta name="description" content="${SITE_NAME} — हिंदी में ताज़ा खबरें, लखनऊ-यूपी, देश, दुनिया, बिज़नेस, खेल, मनोरंजन और टेक्नोलॉजी। खबरें हर 3 मिनट में अपडेट।">
<link rel="canonical" href="${SITE_URL}/">
<meta property="og:type" content="website">
<meta property="og:title" content="${SITE_NAME} — ${SITE_TAGLINE}">
<meta property="og:description" content="हिंदी में ताज़ा खबरें — लखनऊ, यूपी, देश, दुनिया, खेल, बिज़नेस।">
<meta property="og:image" content="${SITE_URL}/og.png">
<meta property="og:url" content="${SITE_URL}/">
<meta property="og:site_name" content="${SITE_NAME}">
<meta name="twitter:card" content="summary_large_image">
<link rel="icon" href="data:image/svg+xml,<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 100 100'><text y='.9em' font-size='90'>📰</text></svg>">
<link rel="manifest" href="/manifest.webmanifest">
<meta name="theme-color" content="#d92027">
${settings.adsenseHead || ''}
<script type="application/ld+json">${JSON.stringify({
    '@context': 'https://schema.org', '@type': 'WebSite', name: SITE_NAME,
    url: SITE_URL, potentialAction: { '@type': 'SearchAction', target: `${SITE_URL}/?q={search_term_string}`, 'query-input': 'required name=search_term_string' },
  })}</script>
<style>
  :root{--red:#d92027;--red-dark:#a8151b;--ink:#15161a;--ink2:#3d4048;--muted:#6b7280;--line:#e6e8ec;--bg:#f4f5f7;--card:#fff;--shadow:0 1px 2px rgba(16,24,40,.06),0 4px 14px rgba(16,24,40,.06);--radius:12px}
  *{box-sizing:border-box;-webkit-tap-highlight-color:transparent}
  html,body{margin:0;padding:0}
  body{font-family:"Noto Sans Devanagari","Nirmala UI","Mangal",-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,Arial,sans-serif;background:var(--bg);color:var(--ink);line-height:1.55;font-size:16px}
  a{color:inherit;text-decoration:none}img{display:block;max-width:100%}button{font-family:inherit;cursor:pointer}
  .wrap{max-width:1180px;margin:0 auto;padding:0 16px}
  .topbar{background:var(--ink);color:#fff;font-size:12.5px}
  .topbar .wrap{display:flex;align-items:center;justify-content:space-between;gap:12px;height:34px}
  .topbar .date{color:#b9bcc4;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
  .live{display:inline-flex;align-items:center;gap:6px;color:#ff5a60;font-weight:700;letter-spacing:.4px;white-space:nowrap}
  .dot{width:7px;height:7px;border-radius:50%;background:#ff3b40;animation:pulse 1.6s infinite}
  @keyframes pulse{0%,100%{opacity:1;transform:scale(1)}50%{opacity:.35;transform:scale(.8)}}
  header.site{background:#fff;border-bottom:1px solid var(--line);position:sticky;top:0;z-index:40}
  .head-row{display:flex;align-items:center;gap:14px;height:64px}
  .logo{display:flex;align-items:center;gap:9px;font-weight:900;font-size:22px;letter-spacing:-.4px}
  .logo .mark{width:34px;height:34px;border-radius:9px;background:linear-gradient(135deg,var(--red),#ff7a3d);display:grid;place-items:center;color:#fff;font-size:18px;box-shadow:0 2px 8px rgba(217,32,39,.35)}
  .logo b{color:var(--red)}
  .logo small{display:block;font-size:10.5px;font-weight:600;color:var(--muted);letter-spacing:.6px;line-height:1;margin-top:2px}
  .search{margin-left:auto;position:relative;flex:1;max-width:340px}
  .search input{width:100%;height:38px;border:1px solid var(--line);background:#f7f8fa;border-radius:999px;padding:0 40px 0 16px;font-size:14px;outline:none;transition:.15s}
  .search input:focus{background:#fff;border-color:var(--red);box-shadow:0 0 0 3px rgba(217,32,39,.09)}
  .search .ico{position:absolute;right:12px;top:9px;color:var(--muted);font-size:16px;pointer-events:none}
  .refresh-btn{height:38px;padding:0 15px;border:1px solid var(--line);background:#fff;border-radius:999px;font-size:13.5px;font-weight:600;color:var(--ink2);display:inline-flex;align-items:center;gap:7px;transition:.15s;white-space:nowrap}
  .refresh-btn:hover{border-color:#cfd3da;background:#fafbfc}
  .refresh-btn.spin .arrow{animation:spin .9s linear infinite}
  @keyframes spin{to{transform:rotate(360deg)}}
  nav.cats{background:#fff;border-bottom:1px solid var(--line);position:sticky;top:64px;z-index:35;overflow-x:auto;scrollbar-width:none}
  nav.cats::-webkit-scrollbar{display:none}
  .cats-in{display:flex;gap:4px;min-width:max-content}
  .cat{border:0;background:none;padding:13px 14px;font-size:14.5px;font-weight:600;color:var(--ink2);position:relative;white-space:nowrap;transition:.15s;border-bottom:3px solid transparent}
  .cat:hover{color:var(--red)}.cat.active{color:var(--red);border-bottom-color:var(--red)}
  .ticker{background:#fff;border-bottom:1px solid var(--line);overflow:hidden}
  .ticker .wrap{display:flex;align-items:center;height:38px;padding:0}
  .ticker .label{background:var(--red);color:#fff;font-size:11.5px;font-weight:800;letter-spacing:.7px;padding:6px 11px;border-radius:6px;margin:0 12px;white-space:nowrap}
  .ticker-track{display:flex;gap:28px;white-space:nowrap;animation:scrollx 60s linear infinite;font-size:13.5px;color:var(--ink2)}
  .ticker-track:hover{animation-play-state:paused}
  .ticker-track span{display:inline-flex;align-items:center;gap:8px}
  .ticker-track span::before{content:"•";color:var(--red);font-size:16px;line-height:1}
  @keyframes scrollx{from{transform:translateX(0)}to{transform:translateX(-50%)}}
  .breaking{position:fixed;left:50%;transform:translateX(-50%) translateY(-120%);top:14px;z-index:80;background:var(--red);color:#fff;padding:11px 20px;border-radius:999px;font-weight:700;font-size:14px;box-shadow:0 8px 26px rgba(217,32,39,.4);transition:transform .35s cubic-bezier(.2,.9,.3,1);cursor:pointer}
  .breaking.show{transform:translateX(-50%) translateY(0)}
  main{padding:22px 0 40px}
  .grid-2{display:grid;grid-template-columns:1fr 320px;gap:26px;align-items:start}
  .hero{position:relative;border-radius:var(--radius);overflow:hidden;background:#20232a;min-height:330px;box-shadow:var(--shadow);display:block}
  .hero img{width:100%;height:100%;position:absolute;inset:0;object-fit:cover;transition:transform .5s}
  .hero:hover img{transform:scale(1.03)}
  .hero .veil{position:absolute;inset:0;background:linear-gradient(180deg,rgba(0,0,0,0) 25%,rgba(0,0,0,.55) 62%,rgba(0,0,0,.9) 100%)}
  .hero .body{position:absolute;left:0;right:0;bottom:0;padding:22px 24px;color:#fff}
  .pill{display:inline-block;background:var(--red);color:#fff;font-size:11px;font-weight:800;letter-spacing:.7px;padding:4px 9px;border-radius:5px;text-transform:uppercase}
  .pill.own{background:#0f766e}
  .hero h2{margin:10px 0 7px;font-size:27px;line-height:1.32;font-weight:800;letter-spacing:-.3px}
  .hero p{margin:0;color:#d9dbe0;font-size:14px;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}
  .hero .meta{margin-top:9px;font-size:12.5px;color:#aeb2bb;display:flex;gap:8px;align-items:center}
  .side{display:flex;flex-direction:column;gap:12px}
  .side-card{display:flex;gap:12px;background:var(--card);border:1px solid var(--line);border-radius:10px;padding:11px;transition:.15s}
  .side-card:hover{border-color:#d6d9df;box-shadow:var(--shadow);transform:translateY(-1px)}
  .side-card .thumb{width:86px;height:66px;border-radius:8px;flex:0 0 auto;overflow:hidden;background:#eef0f3}
  .side-card .thumb img{width:100%;height:100%;object-fit:cover}
  .side-card h3{margin:0 0 5px;font-size:14px;line-height:1.38;font-weight:700;display:-webkit-box;-webkit-line-clamp:3;-webkit-box-orient:vertical;overflow:hidden}
  .side-card .src{font-size:11.5px;color:var(--muted);font-weight:600}
  .sec-head{display:flex;align-items:center;gap:10px;margin:30px 0 14px}
  .sec-head h2{margin:0;font-size:19px;font-weight:800;letter-spacing:-.2px}
  .sec-head .bar{width:4px;height:19px;background:var(--red);border-radius:2px}
  .sec-head .line{flex:1;height:1px;background:var(--line)}
  .cards{display:grid;grid-template-columns:repeat(auto-fill,minmax(250px,1fr));gap:18px}
  .card{background:var(--card);border:1px solid var(--line);border-radius:var(--radius);overflow:hidden;display:flex;flex-direction:column;transition:.18s}
  .card:hover{box-shadow:0 6px 22px rgba(16,24,40,.10);transform:translateY(-2px);border-color:#d8dbe1}
  .card .thumb{aspect-ratio:16/9;background:#eceef1;overflow:hidden;position:relative}
  .card .thumb img{width:100%;height:100%;object-fit:cover;transition:transform .45s}
  .card:hover .thumb img{transform:scale(1.05)}
  .card .in{padding:13px 14px 15px;display:flex;flex-direction:column;gap:8px;flex:1}
  .card .tag{font-size:10.5px;font-weight:800;letter-spacing:.6px;color:var(--red);text-transform:uppercase}
  .card .tag.own{color:#0f766e}
  .card h3{margin:0;font-size:15.5px;line-height:1.42;font-weight:700;display:-webkit-box;-webkit-line-clamp:3;-webkit-box-orient:vertical;overflow:hidden}
  .card p{margin:0;font-size:13px;color:var(--muted);display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}
  .card .foot{margin-top:auto;padding-top:9px;border-top:1px solid #f1f2f5;display:flex;justify-content:space-between;align-items:center;font-size:11.5px;color:var(--muted);font-weight:600}
  .card .foot .share{background:none;border:0;padding:2px 4px;font-size:14px;color:var(--muted);border-radius:6px}
  .card .foot .share:hover{background:#f2f4f7;color:var(--red)}
  .ph{width:100%;height:100%;display:grid;place-items:center;color:rgba(255,255,255,.55);font-size:24px;font-weight:900}
  .center{text-align:center;padding:30px 0}
  .btn{border:1px solid var(--line);background:#fff;border-radius:999px;padding:11px 26px;font-size:14px;font-weight:700;color:var(--ink);transition:.15s}
  .btn:hover{border-color:var(--red);color:var(--red)}.btn:disabled{opacity:.5;cursor:default}
  .muted{color:var(--muted);font-size:14px}
  .skeleton{background:linear-gradient(90deg,#eef0f3 25%,#f6f7f9 37%,#eef0f3 63%);background-size:400% 100%;animation:sk 1.3s ease infinite;border-radius:8px}
  @keyframes sk{0%{background-position:100% 50%}100%{background-position:0 50%}}
  .widget{background:var(--card);border:1px solid var(--line);border-radius:var(--radius);padding:16px;margin-bottom:18px}
  .widget h4{margin:0 0 12px;font-size:14px;font-weight:800;display:flex;align-items:center;gap:8px}
  .widget h4 .bar{width:3px;height:15px;background:var(--red);border-radius:2px}
  .src-list{display:flex;flex-wrap:wrap;gap:7px}
  .src-chip{font-size:11.5px;font-weight:600;color:var(--ink2);background:#f4f5f7;border:1px solid var(--line);padding:4px 9px;border-radius:999px}
  .adbox{background:#fff;border:1px dashed #d5d9e0;border-radius:12px;padding:10px;margin:20px 0;text-align:center;min-height:60px;overflow:hidden}
  .adbox .lbl{font-size:9.5px;color:#9ca3af;letter-spacing:1px;text-transform:uppercase;margin-bottom:4px}
  .modal{position:fixed;inset:0;background:rgba(10,12,16,.6);backdrop-filter:blur(3px);z-index:100;display:none;align-items:center;justify-content:center;padding:18px}
  .modal.show{display:flex}
  .modal-box{background:#fff;border-radius:16px;max-width:640px;width:100%;max-height:88vh;overflow:auto;box-shadow:0 24px 60px rgba(0,0,0,.3)}
  .modal-box .top{position:relative}
  .modal-box .top img{width:100%;aspect-ratio:16/9;object-fit:cover;background:#eceef1}
  .modal-box .close{position:absolute;top:12px;right:12px;width:34px;height:34px;border-radius:50%;border:0;background:rgba(0,0,0,.55);color:#fff;font-size:18px;display:grid;place-items:center}
  .modal-box .content{padding:20px 22px 24px}
  .modal-box h2{margin:8px 0 10px;font-size:21px;line-height:1.35;font-weight:800}
  .modal-box .meta{font-size:12.5px;color:var(--muted);font-weight:600;margin-bottom:12px}
  .modal-box p{font-size:14.5px;color:var(--ink2);margin:0 0 18px}
  .modal-actions{display:flex;gap:10px;flex-wrap:wrap}
  .btn-primary{background:var(--red);color:#fff;border:0;border-radius:999px;padding:11px 22px;font-weight:700;font-size:14px;display:inline-flex;align-items:center;gap:8px}
  .btn-primary:hover{background:var(--red-dark)}
  .share-row{display:flex;gap:8px;flex-wrap:wrap;margin-top:12px}
  .sb{border:1px solid var(--line);background:#fff;border-radius:999px;padding:8px 14px;font-size:12.5px;font-weight:700;display:inline-flex;align-items:center;gap:6px;color:var(--ink2)}
  .sb.wa{background:#25D366;color:#fff;border-color:#25D366}
  .sb.tg{background:#229ED9;color:#fff;border-color:#229ED9}
  .toast{position:fixed;bottom:22px;left:50%;transform:translateX(-50%) translateY(80px);background:var(--ink);color:#fff;padding:11px 20px;border-radius:999px;font-size:13.5px;font-weight:600;z-index:120;transition:transform .3s;box-shadow:0 10px 30px rgba(0,0,0,.3)}
  .toast.show{transform:translateX(-50%) translateY(0)}
  footer{background:var(--ink);color:#a8acb5;padding:34px 0 26px;font-size:13.5px}
  footer .brand{color:#fff;font-weight:900;font-size:18px;margin-bottom:8px}
  footer .brand b{color:#ff5a60}
  footer p{margin:6px 0;max-width:640px}
  footer .links{margin-top:12px;display:flex;gap:16px;flex-wrap:wrap}
  footer .links a{color:#c9ccd3;font-weight:600;font-size:13px}
  footer .links a:hover{color:#fff}
  footer .made{margin-top:14px;color:#7d818b;font-size:12.5px}
  @media(max-width:900px){.grid-2{grid-template-columns:1fr}.hero h2{font-size:22px}.head-row{height:58px}nav.cats{top:58px}}
  @media(max-width:600px){.search{max-width:none}.refresh-btn span.txt{display:none}.refresh-btn{padding:0 12px}.hero{min-height:250px}.hero h2{font-size:19px}.cards{grid-template-columns:1fr 1fr;gap:12px}.card .in{padding:10px 11px 12px}.card h3{font-size:13.5px}.card p{display:none}.logo{font-size:18px}.ticker{display:none}}
  @media(max-width:420px){.cards{grid-template-columns:1fr}}
</style>
</head>
<body>

<div class="topbar"><div class="wrap">
  <div class="date" id="todayDate">—</div>
  <div class="live"><span class="dot"></span> LIVE</div>
</div></div>

<header class="site"><div class="wrap head-row">
  <a href="/" class="logo"><span class="mark">📰</span><span>News <b>Uddan</b><small>खबरों की उड़ान</small></span></a>
  <div class="search">
    <input id="searchInput" type="search" placeholder="खबरें खोजें… (जैसे क्रिकेट, लखनऊ)" autocomplete="off">
    <span class="ico">🔍</span>
  </div>
  <button class="refresh-btn" id="refreshBtn" title="अभी अपडेट करें"><span class="arrow">⟳</span><span class="txt">अपडेट करें</span></button>
</div></header>

<nav class="cats"><div class="wrap"><div class="cats-in" id="catNav"></div></div></nav>

<div class="ticker" id="tickerWrap"><div class="wrap">
  <div class="label">ब्रेकिंग</div>
  <div class="ticker-track" id="tickerTrack"></div>
</div></div>

<div class="breaking" id="breakingBadge">⚡ नई खबरें आई हैं — देखें</div>

<main><div class="wrap">
  ${settings.adTop ? `<div class="adbox"><div class="lbl">विज्ञापन</div>${settings.adTop}</div>` : ''}
  <div id="heroArea">
    <div class="grid-2">
      <div class="skeleton" style="height:330px"></div>
      <div class="side">
        <div class="skeleton" style="height:88px"></div>
        <div class="skeleton" style="height:88px"></div>
        <div class="skeleton" style="height:88px"></div>
      </div>
    </div>
  </div>

  <div class="sec-head"><span class="bar"></span><h2 id="secTitle">ताज़ा खबरें</h2><span class="line"></span></div>

  <div class="grid-2">
    <div>
      <div class="cards" id="cards"></div>
      <div class="center" id="loadArea"><button class="btn" id="loadMore">और खबरें लोड करें</button></div>
    </div>
    <aside>
      ${settings.adSidebar ? `<div class="adbox"><div class="lbl">विज्ञापन</div>${settings.adSidebar}</div>` : ''}
      <div class="widget">
        <h4><span class="bar"></span>खबरों के स्रोत</h4>
        <div class="src-list" id="srcList"><span class="muted">लोड हो रहा है…</span></div>
      </div>
      <div class="widget">
        <h4><span class="bar"></span>स्टेटस</h4>
        <div class="muted" id="statLine">—</div>
      </div>
    </aside>
  </div>
</div></main>

<footer><div class="wrap">
  <div class="brand">News <b>Uddan</b> — खबरों की उड़ान</div>
  <p>यह एक न्यूज़ एग्रीगेटर है। सारी खबरें उनके मूल प्रकाशकों (Google News, NDTV, BBC Hindi, Aaj Tak, Amar Ujala आदि) की हैं। पूरी खबर पढ़ने पर आप मूल वेबसाइट पर जाते हैं।</p>
  <div class="links">
    <a href="/">होम</a><a href="/about">हमारे बारे में</a><a href="/privacy">प्राइवेसी</a><a href="/contact">संपर्क</a><a href="/sitemap.xml">Sitemap</a>
  </div>
  <p class="made">Made with ❤️ in Lucknow</p>
</div></footer>

<div class="modal" id="modal">
  <div class="modal-box">
    <div class="top"><img id="mImg" alt=""><button class="close" id="mClose">✕</button></div>
    <div class="content">
      <span class="pill" id="mTag">खबर</span>
      <h2 id="mTitle"></h2>
      <div class="meta" id="mMeta"></div>
      <p id="mDesc"></p>
      <div class="modal-actions">
        <a class="btn-primary" id="mLink">पूरी खबर पढ़ें ↗</a>
      </div>
      <div class="share-row" id="mShareRow"></div>
    </div>
  </div>
</div>

<div class="toast" id="toast"></div>

<script>
(function(){
  "use strict";
  var state={category:"",q:"",page:1,perPage:24,total:0,loading:false,lastIds:"",articles:[],meta:null};
  var $=function(id){return document.getElementById(id)};
  var catNav=$("catNav"),cardsEl=$("cards"),heroArea=$("heroArea"),loadMore=$("loadMore"),loadArea=$("loadArea"),
      secTitle=$("secTitle"),searchInput=$("searchInput"),refreshBtn=$("refreshBtn"),srcList=$("srcList"),
      statLine=$("statLine"),tickerTrack=$("tickerTrack"),tickerWrap=$("tickerWrap"),
      breakingBadge=$("breakingBadge"),toastEl=$("toast");
  var GRADS=[["#ff512f","#dd2476"],["#1e3c72","#2a5298"],["#134e5e","#71b280"],["#c31432","#240b36"],["#f46b45","#eea849"],["#42275a","#734b6d"],["#0f2027","#2c5364"],["#e65c00","#f9d423"]];
  var CATS=[{id:"",label:"होम"},{id:"top",label:"टॉप न्यूज़"},{id:"lucknow",label:"लखनऊ-यूपी"},{id:"desh",label:"देश"},{id:"duniya",label:"दुनिया"},{id:"business",label:"बिज़नेस"},{id:"khel",label:"खेल"},{id:"manoranjan",label:"मनोरंजन"},{id:"tech",label:"टेक्नोलॉजी"}];

  function esc(s){return String(s==null?"":s).replace(/[&<>"']/g,function(c){return {"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]})}
  function gradFor(str){var h=0;for(var i=0;i<str.length;i++)h=(h*31+str.charCodeAt(i))>>>0;var g=GRADS[h%GRADS.length];return "linear-gradient(135deg,"+g[0]+","+g[1]+")"}
  function timeAgo(ts){if(!ts)return "";var d=Math.floor((Date.now()-ts)/1000);if(d<60)return "अभी";if(d<3600)return Math.floor(d/60)+" मिनट पहले";if(d<86400)return Math.floor(d/3600)+" घंटे पहले";if(d<604800)return Math.floor(d/86400)+" दिन पहले";try{return new Date(ts).toLocaleDateString("hi-IN",{day:"numeric",month:"short"})}catch(e){return ""}}
  function catLabel(id){for(var i=0;i<CATS.length;i++)if(CATS[i].id===id)return CATS[i].label;return "खबर"}
  function proxyImg(u){return u?"/imgproxy?u="+encodeURIComponent(u):""}
  function imgTag(a){var style=gradFor(a.id||a.title||"x");
    if(a.image)return '<img loading="lazy" src="'+esc(proxyImg(a.image))+'" alt="" onerror="this.onerror=null;this.parentNode.innerHTML=&quot;<div class=\\'ph\\' style=\\''+style+'\\'>📰</div>&quot;">';
    return '<div class="ph" style="background:'+style+'">📰</div>'}
  function toast(m){toastEl.textContent=m;toastEl.classList.add("show");clearTimeout(toastEl._t);toastEl._t=setTimeout(function(){toastEl.classList.remove("show")},2200)}

  // copy-link buttons (data-copy)
  document.addEventListener("click",function(e){
    var b=e.target.closest?e.target.closest("[data-copy]"):null;
    if(!b)return;
    e.preventDefault();
    var u=b.getAttribute("data-copy");
    if(navigator.clipboard&&navigator.clipboard.writeText){
      navigator.clipboard.writeText(u).then(function(){toast("लिंक कॉपी हो गया ✅")}).catch(function(){toast(u)});
    } else { toast(u); }
  });

  try{$("todayDate").textContent=new Date().toLocaleDateString("hi-IN",{weekday:"long",day:"numeric",month:"long",year:"numeric"})}catch(e){}

  function buildNav(){var html="";CATS.forEach(function(c){html+='<button class="cat'+(c.id===state.category?" active":"")+'" data-cat="'+c.id+'">'+c.label+"</button>"});
    catNav.innerHTML=html;
    Array.prototype.forEach.call(catNav.querySelectorAll(".cat"),function(b){b.addEventListener("click",function(){
      state.category=b.getAttribute("data-cat");state.q="";searchInput.value="";state.page=1;
      secTitle.textContent=state.category?catLabel(state.category):"ताज़ा खबरें";
      buildNav();window.scrollTo({top:0,behavior:"smooth"});load(true)})})}

  function cardHtml(a){return '<a class="card" href="/news/'+encodeURIComponent(a.id)+'" data-id="'+esc(a.id)+'">'+
    '<div class="thumb">'+imgTag(a)+"</div>"+
    '<div class="in">'+
      '<span class="tag'+(a.own?" own":"")+'">'+(a.own?"⭐ आपकी खबर":esc(catLabel(a.category)))+"</span>"+
      "<h3>"+esc(a.title)+"</h3>"+
      (a.desc?"<p>"+esc(a.desc)+"</p>":"")+
      '<div class="foot"><span>'+esc(a.source||"")+"</span><span>"+timeAgo(a.ts)+"</span></div>"+
    "</div></a>"}

  function renderHero(list){
    if(!list.length){heroArea.innerHTML='<div class="center"><p class="muted">खबरें लोड नहीं हो पाईं। "अपडेट करें" दबाएँ।</p></div>';return}
    if(state.category||state.q){heroArea.innerHTML="";return}
    var main=list[0],side=list.slice(1,4);
    var sideHtml=side.map(function(a){return '<a class="side-card" href="/news/'+encodeURIComponent(a.id)+'" data-id="'+esc(a.id)+'">'+
      '<div class="thumb">'+imgTag(a)+"</div><div><h3>"+esc(a.title)+'</h3><div class="src">'+esc(a.source||"")+"</div></div></a>"}).join("");
    heroArea.innerHTML='<div class="grid-2"><a class="hero" href="/news/'+encodeURIComponent(main.id)+'" data-id="'+esc(main.id)+'">'+
      imgTag(main)+'<div class="veil"></div><div class="body">'+
        '<span class="pill'+(main.own?" own":"")+'">'+(main.own?"⭐ आपकी खबर":"ब्रेकिंग")+"</span>"+
        "<h2>"+esc(main.title)+"</h2>"+(main.desc?"<p>"+esc(main.desc)+"</p>":"")+
        '<div class="meta"><span>'+esc(main.source||"")+"</span>·<span>"+timeAgo(main.ts)+"</span></div>"+
      "</div></a>"+'<div class="side">'+sideHtml+"</div></div>"}

  function renderCards(list,append){var html=list.map(cardHtml).join("");
    if(append)cardsEl.insertAdjacentHTML("beforeend",html);else cardsEl.innerHTML=html}

  function renderTicker(list){if(!list.length){tickerWrap.style.display="none";return}
    tickerWrap.style.display="";
    var items=list.slice(0,10).map(function(a){return "<span>"+esc(a.title)+"</span>"}).join("");
    tickerTrack.innerHTML=items+items}

  function findArticle(id){for(var i=0;i<state.articles.length;i++)if(state.articles[i].id===id)return state.articles[i];return null}

  var modal=$("modal");
  function openModal(a){
    if(!a)return;
    var style=gradFor(a.id||a.title||"x");
    var img=$("mImg");
    img.onerror=function(){this.onerror=null;this.style.display="none";this.parentNode.style.background=style;this.parentNode.style.minHeight="170px"};
    img.style.minHeight="";
    if(a.image){img.style.display="";img.src=proxyImg(a.image);img.alt=a.title}
    else{img.style.display="none";img.parentNode.style.background=style}
    $("mTag").textContent=a.own?"⭐ आपकी खबर":catLabel(a.category);
    $("mTag").className="pill"+(a.own?" own":"");
    $("mTitle").textContent=a.title||"";
    $("mMeta").textContent=(a.source||"")+" · "+timeAgo(a.ts);
    $("mDesc").textContent=a.desc||"इस खबर का विवरण उपलब्ध नहीं है। पूरी खबर मूल स्रोत पर पढ़ें।";
    var pageUrl=location.origin+"/news/"+encodeURIComponent(a.id);
    var mLink=$("mLink");
    if(a.link&&a.link!=="#"){mLink.href=a.link;mLink.target="_blank";mLink.rel="noopener nofollow";mLink.textContent="मूल खबर पढ़ें ↗"}
    else{mLink.href=pageUrl;mLink.target="_self";mLink.textContent="पूरी खबर देखें →"}
    var t=encodeURIComponent(a.title||""),u=encodeURIComponent(pageUrl);
    $("mShareRow").innerHTML=
      '<a class="sb wa" target="_blank" rel="noopener" href="https://wa.me/?text='+t+"%20"+u+'">WhatsApp</a>'+
      '<a class="sb tg" target="_blank" rel="noopener" href="https://t.me/share/url?url='+u+"&text="+t+'">Telegram</a>'+
      '<button class="sb" type="button" data-copy="'+esc(pageUrl)+'">🔗 कॉपी</button>';
    modal.classList.add("show");document.body.style.overflow="hidden";
  }
  function closeModal(){modal.classList.remove("show");document.body.style.overflow=""}
  $("mClose").addEventListener("click",closeModal);
  modal.addEventListener("click",function(e){if(e.target===modal)closeModal()});
  document.addEventListener("keydown",function(e){if(e.key==="Escape")closeModal()});

  function fetchNews(append){
    if(state.loading)return;
    state.loading=true;loadMore.disabled=true;loadMore.textContent="लोड हो रहा है…";
    var url="/api/news?page="+state.page+"&perPage="+state.perPage;
    if(state.category)url+="&category="+encodeURIComponent(state.category);
    if(state.q)url+="&q="+encodeURIComponent(state.q);
    fetch(url,{cache:"no-store"}).then(function(r){return r.json()}).then(function(data){
      var list=data.articles||[];state.total=data.total||0;
      if(append)state.articles=state.articles.concat(list);else state.articles=list;
      if(state.page===1){renderHero(list);renderCards(list,false)}else{renderCards(list,true)}
      if(!state.category&&!state.q&&state.page===1)renderTicker(list);
      var more=state.page*state.perPage<state.total;
      loadArea.style.display=more?"":"none";
      if(!list.length&&state.page===1)cardsEl.innerHTML='<div class="center" style="grid-column:1/-1"><p class="muted">कोई खबर नहीं मिली।</p></div>';
    }).catch(function(){
      if(state.page===1)cardsEl.innerHTML='<div class="center" style="grid-column:1/-1"><p class="muted">खबरें लोड नहीं हो पाईं।</p></div>';
    }).then(function(){state.loading=false;loadMore.disabled=false;loadMore.textContent="और खबरें लोड करें"});
  }

  function loadMeta(){
    fetch("/api/meta",{cache:"no-store"}).then(function(r){return r.json()}).then(function(m){
      state.meta=m;
      srcList.innerHTML=(m.sources||[]).slice(0,16).map(function(s){return '<span class="src-chip">'+esc(s)+"</span>"}).join("")||'<span class="muted">—</span>';
      var ok=(m.feedStats||[]).filter(function(f){return f.ok}).length;
      statLine.textContent="कुल खबरें: "+(m.total||0)+" · फीड: "+ok+"/"+(m.feedStats||[]).length+" · अपडेट: "+(m.lastUpdated?timeAgo(m.lastUpdated):"—");
    }).catch(function(){});
  }

  function pollLatest(){
    fetch("/api/latest-id",{cache:"no-store"}).then(function(r){return r.json()}).then(function(d){
      var key=(d.ids||[]).join(",");if(!state.lastIds){state.lastIds=key;return}
      if(key&&key!==state.lastIds){state.lastIds=key;breakingBadge.classList.add("show")}
    }).catch(function(){});
  }
  breakingBadge.addEventListener("click",function(){breakingBadge.classList.remove("show");state.page=1;load(true);loadMeta();window.scrollTo({top:0,behavior:"smooth"})});

  var searchTimer;
  searchInput.addEventListener("input",function(){
    clearTimeout(searchTimer);
    searchTimer=setTimeout(function(){
      var v=searchInput.value.trim();if(v===state.q)return;
      state.q=v;state.page=1;
      secTitle.textContent=v?'खोज: "'+v+'"':(state.category?catLabel(state.category):"ताज़ा खबरें");
      load(true);
    },380);
  });

  loadMore.addEventListener("click",function(){state.page++;fetchNews(true)});

  refreshBtn.addEventListener("click",function(){
    refreshBtn.classList.add("spin");refreshBtn.disabled=true;toast("अपडेट हो रहा है…");
    fetch("/api/refresh",{cache:"no-store"}).then(function(r){return r.json()})
      .then(function(){state.page=1;load(true);loadMeta();toast("अपडेट हो गया ✅")})
      .catch(function(){toast("अपडेट नहीं हो पाया")})
      .then(function(){refreshBtn.classList.remove("spin");refreshBtn.disabled=false});
  });

  document.addEventListener("click",function(e){
    var el=e.target.closest?e.target.closest("[data-id]"):null;
    if(!el)return;
    // card ka link seedha article page par jaye (SEO) — sirf modal ke liye rok
    if(e.metaKey||e.ctrlKey||e.shiftKey)return;
    e.preventDefault();
    openModal(findArticle(el.getAttribute("data-id")));
  });

  function load(reset){if(reset)state.page=1;fetchNews(!reset)}

  buildNav();
  fetchNews(false);
  loadMeta();
  pollLatest();
  setInterval(pollLatest,90000);
})();
</script>
</body>
</html>`;
}

// ---------------------------------------------------------------------------
// Boot
// ---------------------------------------------------------------------------
ensureDir();
loadFromDisk();
server.listen(PORT, '0.0.0.0', () => {
  console.log(`\n  ⚡ NEWS UDDAN v2 live → http://0.0.0.0:${PORT}`);
  console.log(`  📰 ${allArticles().length} articles | admin: /admin (pass: ${process.env.ADMIN_PASS ? 'env se' : ADMIN_PASS})`);
  console.log(`  🔄 refresh har ${REFRESH_MS / 60000} min\n`);
  refreshAll();
  setInterval(refreshAll, REFRESH_MS);
});

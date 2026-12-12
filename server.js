/**
 * NEWS UDDAN — खबरों की उड़ान
 * Zero-dependency Node.js news server.
 * - RSS feeds se news automatically fetch karta hai (har 3 minute)
 * - In-memory + JSON file me store karta hai
 * - REST API serve karta hai (site auto-refresh karti rehti hai)
 * - Naye post aane par browser ko live "breaking" toast dikhta hai
 *
 * Run:  node server.js   (default port 3000, PORT env se override ho sakta hai)
 */

const http = require('http');
const https = require('https');
const fs = require('fs');
const path = require('path');

const PORT = process.env.PORT || 3000;
const REFRESH_MS = 3 * 60 * 1000;           // har 3 minute me feeds refresh
const MAX_ARTICLES = 600;                    // max articles memory me
const DATA_FILE = path.join(__dirname, 'data', 'articles.json');
const PUBLIC_DIR = path.join(__dirname, 'public');

// ---------------------------------------------------------------------------
// Feed configuration
// ---------------------------------------------------------------------------
const FEEDS = [
  // --- National / Top ---
  { url: 'https://news.google.com/rss?hl=hi-IN&gl=IN&ceid=IN:hi',                                  category: 'top',      source: 'Google News' },
  { url: 'https://news.google.com/rss/headlines/section/topic/NATION?hl=hi&gl=IN&ceid=IN:hi',      category: 'desh',     source: 'Google News' },
  { url: 'https://feeds.feedburner.com/ndtvkhabar-latest',                                          category: 'desh',     source: 'NDTV India' },
  { url: 'https://feeds.bbci.co.uk/hindi/rss.xml',                                                  category: 'desh',     source: 'BBC Hindi' },
  { url: 'https://www.aajtak.in/rssfeeds/?id=home',                                                 category: 'desh',     source: 'Aaj Tak' },
  { url: 'https://www.amarujala.com/rss/breaking-news.xml',                                         category: 'desh',     source: 'Amar Ujala' },

  // --- World ---
  { url: 'https://news.google.com/rss/headlines/section/topic/WORLD?hl=hi&gl=IN&ceid=IN:hi',       category: 'duniya',   source: 'Google News' },

  // --- Lucknow / UP (local) ---
  { url: 'https://news.google.com/rss/search?q=lucknow%20OR%20%E0%A4%B2%E0%A4%96%E0%A4%A8%E0%A4%8A&hl=hi&gl=IN&ceid=IN:hi', category: 'lucknow', source: 'Google News' },
  { url: 'https://news.google.com/rss/search?q=%E0%A4%89%E0%A4%A4%E0%A5%8D%E0%A4%A4%E0%A4%B0%20%E0%A4%AA%E0%A5%8D%E0%A4%B0%E0%A4%A6%E0%A5%87%E0%A4%B6&hl=hi&gl=IN&ceid=IN:hi', category: 'lucknow', source: 'Google News' },

  // --- Business ---
  { url: 'https://news.google.com/rss/headlines/section/topic/BUSINESS?hl=hi&gl=IN&ceid=IN:hi',    category: 'business', source: 'Google News' },
  { url: 'https://timesofindia.indiatimes.com/rssfeeds/1898055.cms',                                category: 'business', source: 'Times of India' },

  // --- Sports ---
  { url: 'https://news.google.com/rss/headlines/section/topic/SPORTS?hl=hi&gl=IN&ceid=IN:hi',      category: 'khel',     source: 'Google News' },
  { url: 'https://timesofindia.indiatimes.com/rssfeeds/4719148.cms',                                category: 'khel',     source: 'Times of India' },
  { url: 'https://feeds.bbci.co.uk/hindi/sport/rss.xml',                                            category: 'khel',     source: 'BBC Hindi' },

  // --- Entertainment ---
  { url: 'https://news.google.com/rss/headlines/section/topic/ENTERTAINMENT?hl=hi&gl=IN&ceid=IN:hi', category: 'manoranjan', source: 'Google News' },
  { url: 'https://timesofindia.indiatimes.com/rssfeeds/1081479906.cms',                             category: 'manoranjan', source: 'Times of India' },

  // --- Tech ---
  { url: 'https://news.google.com/rss/headlines/section/topic/TECHNOLOGY?hl=hi&gl=IN&ceid=IN:hi',  category: 'tech',     source: 'Google News' },
];

// Spam / scammy / low-quality sources ko block karo
const BLOCKED_SOURCES = [
  'vietnam.vn', 'gamsgo', 'coupons', 'dealsshutter', 'bajajfinserv markets',
  'fonearena deals', 'promo', 'casino', 'betting', 'lottery',
];

// Promotional / non-news titles (Google News aggregator se aane wale spam ke liye)
const SPAM_TITLE_PATTERNS = [
  /% off/i, /डिस्काउंट कोड/i, /कूपन कोड/i, /buy now/i, /sale live/i, /offer ends/i,
  /की छूट/i, /पर छूट/i, /\d+\s*%\s*(की\s*)?छूट/i,     // "80% की छूट, $37.99 से"
  /^\s*(top \d+|best \d+)\s.{0,40}(deals?|offers?|discount|coupons?)\b/i,
  /\b(coupon|promo code|deal of the day|clearance sale|flash sale)\b/i,
  /सबसे सस्ते? (फोन|मोबाइल|लैपटॉप)/i,
  /सबसे ज्यादा डाउनलोड/i,   // "most downloaded apps" type listicles from spam sites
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
  desh:       { label: 'देश' },
  duniya:     { label: 'दुनिया' },
  lucknow:    { label: 'लखनऊ-यूपी' },
  business:   { label: 'बिज़नेस' },
  khel:       { label: 'खेल' },
  manoranjan: { label: 'मनोरंजन' },
  tech:       { label: 'टेक्नोलॉजी' },
};

// ---------------------------------------------------------------------------
// Small helpers
// ---------------------------------------------------------------------------
function fetchUrl(url, redirectsLeft = 5) {
  return new Promise((resolve, reject) => {
    const mod = url.startsWith('https') ? https : http;
    const req = mod.get(url, {
      headers: {
        'User-Agent': 'Mozilla/5.0 (X11; Linux x86_64) NewsUddan/1.0',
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
  // Double-decoded entities (&amp;nbsp;) bhi handle karne ke liye 2 passes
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
  // Only single-tag grabs; RSS items me kaafi consistent hota hai.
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

// Google News ke links redirect pages hote hain jo kabhi-kabhi khulte hain. Thoda saaf karte hain.
function cleanLink(link) {
  return (link || '').trim();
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

    let link = cleanLink(stripTags(getTag(block, 'link')));
    if (!link) link = getAttr(block, 'link', 'href');

    const desc = stripTags(getTag(block, 'description')).slice(0, 500);
    let pub = getTag(block, 'pubDate') || getTag(block, 'dc:date') || getTag(block, 'published');
    let ts = pub ? Date.parse(pub) : NaN;
    if (isNaN(ts)) ts = now;

    // Image hunt: media:content -> media:thumbnail -> enclosure -> img tag in description
    let image = getAttr(block, 'media:content', 'url') ||
                getAttr(block, 'media:thumbnail', 'url') ||
                getAttr(block, 'enclosure', 'url');
    if (!image) {
      const m = block.match(/<img[^>]+src="([^"]+)"/i);
      if (m) image = decodeEntities(m[1]);
    }

    // Google News full titles me " - Source" suffix hota hai
    let source = feed.source;
    let finalTitle = title;
    const srcTag = stripTags(getTag(block, 'source'));
    if (srcTag) {
      if (!('source' in {}) && /google news/i.test(feed.source)) { /* noop */ }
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
      id,
      title: finalTitle,
      link: link || '#',
      desc,
      image: image || null,
      source,
      category: feed.category,
      ts,
      fetchedAt: now,
    });
  }
  return items;
}

// ---------------------------------------------------------------------------
// Store
// ---------------------------------------------------------------------------
let articles = [];            // sorted newest first
let lastUpdated = 0;
let feedStats = [];
let seenNewest = 0;           // newest ts at last user poll (breaking badge ke liye)

function loadFromDisk() {
  try {
    const raw = JSON.parse(fs.readFileSync(DATA_FILE, 'utf8'));
    if (Array.isArray(raw.articles)) {
      // Purane spam articles bhi clean karo disk se load karte waqt
      const before = raw.articles.length;
      articles = raw.articles.filter((a) => !isBlocked(a.source, a.title));
      const removed = before - articles.length;
      console.log(`[store] loaded ${articles.length} articles from disk${removed ? ` (${removed} spam removed)` : ''}`);
    }
    lastUpdated = raw.lastUpdated || 0;
    feedStats = raw.feedStats || [];
  } catch { /* first run */ }
}

let saveTimer = null;
function saveToDisk() {
  if (saveTimer) return;
  saveTimer = setTimeout(() => {
    saveTimer = null;
    try {
      fs.mkdirSync(path.dirname(DATA_FILE), { recursive: true });
      fs.writeFileSync(DATA_FILE, JSON.stringify({ lastUpdated, feedStats, articles: articles.slice(0, MAX_ARTICLES) }));
    } catch (e) { console.error('[store] save failed:', e.message); }
  }, 1000);
}

let refreshing = false;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function fetchFeedWithRetry(feed) {
  // Google News rate-limits bursts — thoda stagger + retry
  const isGoogle = /google\.com/.test(feed.url);
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const xml = await fetchUrl(feed.url);
      return parseFeed(xml, feed);
    } catch (e) {
      const is429 = /429/.test(e.message);
      if (attempt < 2) { await sleep(is429 ? 2500 * (attempt + 1) : 1200); }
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
    // Google feeds ko 350ms ke gaps me bhejo — 429 se bachne ke liye
    const isGoogle = /google\.com/.test(feed.url);
    if (isGoogle) await sleep(350 * i);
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
      for (const it of items) {
        if (!byId.has(it.id)) { byId.set(it.id, it); fresh++; }
      }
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
// API
// ---------------------------------------------------------------------------
const EMPTY_IMG_GRADIENTS = [
  ['#ff512f', '#dd2476'], ['#1e3c72', '#2a5298'], ['#134e5e', '#71b280'],
  ['#c31432', '#240b36'], ['#f46b45', '#eea849'], ['#42275a', '#734b6d'],
  ['#0f2027', '#2c5364'], ['#e65c00', '#f9d423'],
];

// Home feed me ek hi source/category ka boom na ho — round-robin interleave
function diversify(list) {
  if (list.length < 6) return list;

  // Bucket: har source+category combo ki list (order = recency)
  const buckets = new Map();
  for (const a of list) {
    const key = a.source + '|' + a.category;
    if (!buckets.has(key)) buckets.set(key, []);
    buckets.get(key).push(a);
  }
  // Buckets ko unke latest item ke hisaab se sort karo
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
  // Baaki (agar koi bacha) timestamp order me append
  const seen = new Set(out.map((a) => a.id));
  const rest = list.filter((a) => !seen.has(a.id));
  return out.concat(rest);
}

function listResponse(query) {
  const page = Math.max(1, parseInt(query.get('page') || '1', 10));
  const perPage = Math.min(60, Math.max(1, parseInt(query.get('perPage') || '24', 10)));
  const category = query.get('category') || '';
  const q = (query.get('q') || '').trim().toLowerCase();

  let list = articles;
  if (category && CATEGORIES[category]) list = list.filter((a) => a.category === category);
  if (q) {
    list = list.filter((a) =>
      a.title.toLowerCase().includes(q) ||
      a.desc.toLowerCase().includes(q) ||
      a.source.toLowerCase().includes(q));
  }
  // Home (bina filter) pe source diversity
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

// Purane stored articles ke liye bhi serve ke waqt entities clean karo
function cleanText(s = '') {
  return decodeEntities(String(s)).replace(/\u00a0/g, ' ').replace(/\s+/g, ' ').trim();
}
function sanitizeArticle(a) {
  return { ...a, title: cleanText(a.title), desc: cleanText(a.desc || '') };
}

function sendJson(res, code, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(code, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'Access-Control-Allow-Origin': '*',
  });
  res.end(body);
}

// ---------------------------------------------------------------------------
// Image proxy — hotlink-blocked images server-side fetch + cache
// (NDTV jaisi sites datacenter IPs se direct requests block karti hain)
// ---------------------------------------------------------------------------
const IMG_CACHE_DIR = path.join(__dirname, 'data', 'imgcache');
const imgMemCache = new Map(); // url -> { buf, type, ts }
const IMG_MAX_MEM = 120;

function fetchBinary(url, redirectsLeft = 4) {
  return new Promise((resolve, reject) => {
    const mod = url.startsWith('https') ? https : http;
    const req = mod.get(url, {
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36',
        'Accept': 'image/avif,image/webp,image/apng,image/*,*/*;q=0.8',
        'Accept-Language': 'en-IN,en;q=0.9',
        'Referer': new URL(url).origin + '/',
      },
      timeout: 12000,
    }, (res) => {
      if ([301, 302, 303, 307, 308].includes(res.statusCode) && res.headers.location && redirectsLeft > 0) {
        res.resume();
        return resolve(fetchBinary(new URL(res.headers.location, url).toString(), redirectsLeft - 1));
      }
      if (res.statusCode !== 200) { res.resume(); return reject(new Error('HTTP ' + res.statusCode)); }
      const type = res.headers['content-type'] || '';
      if (!/^image\//i.test(type)) { res.resume(); return reject(new Error('not image: ' + type)); }
      const chunks = [];
      let size = 0;
      res.on('data', (c) => { size += c.length; if (size > 6 * 1024 * 1024) { req.destroy(); } chunks.push(c); });
      res.on('end', () => resolve({ buf: Buffer.concat(chunks), type }));
    });
    req.on('timeout', () => req.destroy(new Error('timeout')));
    req.on('error', reject);
  });
}

async function serveImageProxy(res, rawUrl) {
  const fail = () => {
    // 1x1 transparent pixel — client ka onerror fallback isse gradient tile pe le jaata hai
    res.writeHead(404, { 'Cache-Control': 'public, max-age=300' });
    res.end();
  };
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
      const type = cacheName.endsWith('.png') ? 'image/png' : cacheName.endsWith('.webp') ? 'image/webp' : cacheName.endsWith('.gif') ? 'image/gif' : cacheName.endsWith('.avif') ? 'image/avif' : 'image/jpeg';
      imgMemCache.set(rawUrl, { buf, type, ts: Date.now() });
      res.writeHead(200, { 'Content-Type': type, 'Cache-Control': 'public, max-age=86400' });
      return res.end(buf);
    } catch { /* not cached yet */ }

    const { buf, type } = await fetchBinary(rawUrl);
    imgMemCache.set(rawUrl, { buf, type, ts: Date.now() });
    if (imgMemCache.size > IMG_MAX_MEM) imgMemCache.delete(imgMemCache.keys().next().value);
    try {
      fs.mkdirSync(IMG_CACHE_DIR, { recursive: true });
      fs.writeFileSync(cachePath, buf);
    } catch {}
    res.writeHead(200, { 'Content-Type': type, 'Cache-Control': 'public, max-age=86400' });
    res.end(buf);
  } catch (e) {
    fail();
  }
}

// ---------------------------------------------------------------------------
// HTTP server
// ---------------------------------------------------------------------------
const MIME = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8', '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.ico': 'image/x-icon',
  '.webmanifest': 'application/manifest+json',
};

const server = http.createServer((req, res) => {
  const url = new URL(req.url, 'http://localhost');
  const p = url.pathname;

  // API routes
  if (p === '/api/news') return sendJson(res, 200, listResponse(url.searchParams));
  if (p === '/api/meta') {
    return sendJson(res, 200, {
      lastUpdated, total: articles.length, feedStats,
      categories: CATEGORIES,
      sources: [...new Set(FEEDS.map((f) => f.source))],
      refreshMinutes: REFRESH_MS / 60000,
    });
  }
  if (p === '/api/latest-id') {
    // Top 5 article IDs — client isse naya-post detect karta hai (ts se zyada reliable)
    return sendJson(res, 200, { newest: articles[0]?.ts || 0, ids: articles.slice(0, 5).map((a) => a.id) });
  }
  if (p === '/imgproxy') {
    // sirf /imgproxy?u=<encoded image url>
    return serveImageProxy(res, url.searchParams.get('u') || '');
  }
  if (p === '/api/refresh') {
    // Manual trigger — browser se "अभी अपडेट करें" button
    refreshAll().then(() => sendJson(res, 200, { ok: true, total: articles.length, lastUpdated }))
                .catch((e) => sendJson(res, 500, { ok: false, error: e.message }));
    return;
  }

  // Frontend — inline HTML (public folder ki zaroorat nahi)
  let filePath = path.normalize(path.join(PUBLIC_DIR, p === '/' ? 'index.html' : p));
  if (filePath.startsWith(PUBLIC_DIR)) {
    try {
      const data = fs.readFileSync(filePath);
      res.writeHead(200, { 'Content-Type': MIME[path.extname(filePath)] || 'text/html; charset=utf-8' });
      return res.end(data);
    } catch { /* file nahi mili — inline page bhejo */ }
  }
  res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-cache' });
  res.end(PAGE_HTML);
});

// ---------------------------------------------------------------------------
// Inline frontend
const PAGE_HTML = "<!DOCTYPE html>\n<html lang=\"hi\">\n<head>\n<meta charset=\"UTF-8\">\n<meta name=\"viewport\" content=\"width=device-width, initial-scale=1.0\">\n<title>News Uddan — खबरों की उड़ान</title>\n<meta name=\"description\" content=\"News Uddan — हिंदी में ताज़ा खबरें, लखनऊ-यूपी, देश, दुनिया, बिज़नेस, खेल, मनोरंजन और टेक्नोलॉजी। खबरें खुद-ब-खुद अपडेट होती हैं।\">\n<link rel=\"icon\" href=\"data:image/svg+xml,<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 100 100'><text y='.9em' font-size='90'>📰</text></svg>\">\n<style>\n  :root{\n    --red:#d92027; --red-dark:#a8151b; --ink:#15161a; --ink2:#3d4048;\n    --muted:#6b7280; --line:#e6e8ec; --bg:#f4f5f7; --card:#ffffff;\n    --shadow:0 1px 2px rgba(16,24,40,.06),0 4px 14px rgba(16,24,40,.06);\n    --radius:12px;\n  }\n  *{box-sizing:border-box;-webkit-tap-highlight-color:transparent}\n  html,body{margin:0;padding:0}\n  body{\n    font-family:\"Noto Sans Devanagari\",\"Nirmala UI\",\"Mangal\",-apple-system,BlinkMacSystemFont,\"Segoe UI\",Roboto,Arial,sans-serif;\n    background:var(--bg); color:var(--ink); line-height:1.55; font-size:16px;\n  }\n  a{color:inherit;text-decoration:none}\n  img{display:block;max-width:100%}\n  button{font-family:inherit;cursor:pointer}\n  .wrap{max-width:1180px;margin:0 auto;padding:0 16px}\n\n  /* ---------- Top bar ---------- */\n  .topbar{background:var(--ink);color:#fff;font-size:12.5px}\n  .topbar .wrap{display:flex;align-items:center;justify-content:space-between;gap:12px;height:34px}\n  .topbar .date{color:#b9bcc4;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}\n  .live{display:inline-flex;align-items:center;gap:6px;color:#ff5a60;font-weight:700;letter-spacing:.4px;white-space:nowrap}\n  .dot{width:7px;height:7px;border-radius:50%;background:#ff3b40;animation:pulse 1.6s infinite}\n  @keyframes pulse{0%,100%{opacity:1;transform:scale(1)}50%{opacity:.35;transform:scale(.8)}}\n\n  /* ---------- Header ---------- */\n  header.site{background:#fff;border-bottom:1px solid var(--line);position:sticky;top:0;z-index:40}\n  .head-row{display:flex;align-items:center;gap:14px;height:64px}\n  .logo{display:flex;align-items:center;gap:9px;font-weight:900;font-size:22px;letter-spacing:-.4px}\n  .logo .mark{width:34px;height:34px;border-radius:9px;background:linear-gradient(135deg,var(--red),#ff7a3d);display:grid;place-items:center;color:#fff;font-size:18px;box-shadow:0 2px 8px rgba(217,32,39,.35)}\n  .logo b{color:var(--red)}\n  .logo small{display:block;font-size:10.5px;font-weight:600;color:var(--muted);letter-spacing:.6px;line-height:1;margin-top:2px}\n  .search{margin-left:auto;position:relative;flex:1;max-width:340px}\n  .search input{\n    width:100%;height:38px;border:1px solid var(--line);background:#f7f8fa;border-radius:999px;\n    padding:0 40px 0 16px;font-size:14px;outline:none;transition:.15s;\n  }\n  .search input:focus{background:#fff;border-color:var(--red);box-shadow:0 0 0 3px rgba(217,32,39,.09)}\n  .search .ico{position:absolute;right:12px;top:9px;color:var(--muted);font-size:16px;pointer-events:none}\n  .refresh-btn{\n    height:38px;padding:0 15px;border:1px solid var(--line);background:#fff;border-radius:999px;\n    font-size:13.5px;font-weight:600;color:var(--ink2);display:inline-flex;align-items:center;gap:7px;transition:.15s;white-space:nowrap\n  }\n  .refresh-btn:hover{border-color:#cfd3da;background:#fafbfc}\n  .refresh-btn.spin .arrow{animation:spin .9s linear infinite}\n  @keyframes spin{to{transform:rotate(360deg)}}\n\n  /* ---------- Nav ---------- */\n  nav.cats{background:#fff;border-bottom:1px solid var(--line);position:sticky;top:64px;z-index:35;overflow-x:auto;scrollbar-width:none}\n  nav.cats::-webkit-scrollbar{display:none}\n  .cats-in{display:flex;gap:4px;padding:0 0 0;min-width:max-content}\n  .cat{\n    border:0;background:none;padding:13px 14px;font-size:14.5px;font-weight:600;color:var(--ink2);\n    position:relative;white-space:nowrap;transition:.15s;border-bottom:3px solid transparent\n  }\n  .cat:hover{color:var(--red)}\n  .cat.active{color:var(--red);border-bottom-color:var(--red)}\n\n  /* ---------- Ticker ---------- */\n  .ticker{background:#fff;border-bottom:1px solid var(--line);overflow:hidden}\n  .ticker .wrap{display:flex;align-items:center;gap:0;height:38px;padding:0}\n  .ticker .label{\n    background:var(--red);color:#fff;font-size:11.5px;font-weight:800;letter-spacing:.7px;\n    padding:6px 11px;border-radius:6px;margin:0 12px;white-space:nowrap\n  }\n  .ticker-track{display:flex;gap:28px;white-space:nowrap;animation:scrollx 60s linear infinite;font-size:13.5px;color:var(--ink2)}\n  .ticker-track:hover{animation-play-state:paused}\n  .ticker-track span{display:inline-flex;align-items:center;gap:8px}\n  .ticker-track span::before{content:\"•\";color:var(--red);font-size:16px;line-height:1}\n  @keyframes scrollx{from{transform:translateX(0)}to{transform:translateX(-50%)}}\n\n  /* ---------- Breaking badge ---------- */\n  .breaking{\n    position:fixed;left:50%;transform:translateX(-50%) translateY(-120%);top:14px;z-index:80;\n    background:var(--red);color:#fff;padding:11px 20px;border-radius:999px;font-weight:700;font-size:14px;\n    box-shadow:0 8px 26px rgba(217,32,39,.4);transition:transform .35s cubic-bezier(.2,.9,.3,1);cursor:pointer\n  }\n  .breaking.show{transform:translateX(-50%) translateY(0)}\n\n  /* ---------- Layout ---------- */\n  main{padding:22px 0 40px}\n  .grid-2{display:grid;grid-template-columns:1fr 320px;gap:26px;align-items:start}\n\n  /* Hero */\n  .hero{position:relative;border-radius:var(--radius);overflow:hidden;background:#20232a;min-height:330px;box-shadow:var(--shadow);display:block}\n  .hero img{width:100%;height:100%;position:absolute;inset:0;object-fit:cover;transition:transform .5s}\n  .hero:hover img{transform:scale(1.03)}\n  .hero .veil{position:absolute;inset:0;background:linear-gradient(180deg,rgba(0,0,0,0) 25%,rgba(0,0,0,.55) 62%,rgba(0,0,0,.9) 100%)}\n  .hero .body{position:absolute;left:0;right:0;bottom:0;padding:22px 24px;color:#fff}\n  .pill{display:inline-block;background:var(--red);color:#fff;font-size:11px;font-weight:800;letter-spacing:.7px;padding:4px 9px;border-radius:5px;text-transform:uppercase}\n  .hero h2{margin:10px 0 7px;font-size:27px;line-height:1.32;font-weight:800;letter-spacing:-.3px}\n  .hero p{margin:0;color:#d9dbe0;font-size:14px;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}\n  .hero .meta{margin-top:9px;font-size:12.5px;color:#aeb2bb;display:flex;gap:8px;align-items:center}\n\n  /* Side stories */\n  .side{display:flex;flex-direction:column;gap:12px}\n  .side-card{display:flex;gap:12px;background:var(--card);border:1px solid var(--line);border-radius:10px;padding:11px;transition:.15s}\n  .side-card:hover{border-color:#d6d9df;box-shadow:var(--shadow);transform:translateY(-1px)}\n  .side-card .thumb{width:86px;height:66px;border-radius:8px;flex:0 0 auto;overflow:hidden;background:#eef0f3}\n  .side-card .thumb img{width:100%;height:100%;object-fit:cover}\n  .side-card h3{margin:0 0 5px;font-size:14px;line-height:1.38;font-weight:700;display:-webkit-box;-webkit-line-clamp:3;-webkit-box-orient:vertical;overflow:hidden}\n  .side-card .src{font-size:11.5px;color:var(--muted);font-weight:600}\n\n  /* Section heading */\n  .sec-head{display:flex;align-items:center;gap:10px;margin:30px 0 14px}\n  .sec-head h2{margin:0;font-size:19px;font-weight:800;letter-spacing:-.2px}\n  .sec-head .bar{width:4px;height:19px;background:var(--red);border-radius:2px}\n  .sec-head .line{flex:1;height:1px;background:var(--line)}\n\n  /* Cards grid */\n  .cards{display:grid;grid-template-columns:repeat(auto-fill,minmax(250px,1fr));gap:18px}\n  .card{background:var(--card);border:1px solid var(--line);border-radius:var(--radius);overflow:hidden;display:flex;flex-direction:column;transition:.18s}\n  .card:hover{box-shadow:0 6px 22px rgba(16,24,40,.10);transform:translateY(-2px);border-color:#d8dbe1}\n  .card .thumb{aspect-ratio:16/9;background:#eceef1;overflow:hidden;position:relative}\n  .card .thumb img{width:100%;height:100%;object-fit:cover;transition:transform .45s}\n  .card:hover .thumb img{transform:scale(1.05)}\n  .card .in{padding:13px 14px 15px;display:flex;flex-direction:column;gap:8px;flex:1}\n  .card .tag{font-size:10.5px;font-weight:800;letter-spacing:.6px;color:var(--red);text-transform:uppercase}\n  .card h3{margin:0;font-size:15.5px;line-height:1.42;font-weight:700;display:-webkit-box;-webkit-line-clamp:3;-webkit-box-orient:vertical;overflow:hidden}\n  .card p{margin:0;font-size:13px;color:var(--muted);display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}\n  .card .foot{margin-top:auto;padding-top:9px;border-top:1px solid #f1f2f5;display:flex;justify-content:space-between;align-items:center;font-size:11.5px;color:var(--muted);font-weight:600}\n  .card .foot .share{background:none;border:0;padding:2px 4px;font-size:14px;color:var(--muted);border-radius:6px}\n  .card .foot .share:hover{background:#f2f4f7;color:var(--red)}\n\n  /* gradient placeholder */\n  .ph{width:100%;height:100%;display:grid;place-items:center;color:rgba(255,255,255,.55);font-size:24px;font-weight:900}\n\n  /* Load more / states */\n  .center{text-align:center;padding:30px 0}\n  .btn{\n    border:1px solid var(--line);background:#fff;border-radius:999px;padding:11px 26px;font-size:14px;\n    font-weight:700;color:var(--ink);transition:.15s\n  }\n  .btn:hover{border-color:var(--red);color:var(--red)}\n  .btn:disabled{opacity:.5;cursor:default}\n  .muted{color:var(--muted);font-size:14px}\n  .skeleton{background:linear-gradient(90deg,#eef0f3 25%,#f6f7f9 37%,#eef0f3 63%);background-size:400% 100%;animation:sk 1.3s ease infinite;border-radius:8px}\n  @keyframes sk{0%{background-position:100% 50%}100%{background-position:0 50%}}\n\n  /* Sidebar widget */\n  .widget{background:var(--card);border:1px solid var(--line);border-radius:var(--radius);padding:16px;margin-bottom:18px}\n  .widget h4{margin:0 0 12px;font-size:14px;font-weight:800;letter-spacing:.2px;display:flex;align-items:center;gap:8px}\n  .widget h4 .bar{width:3px;height:15px;background:var(--red);border-radius:2px}\n  .src-list{display:flex;flex-wrap:wrap;gap:7px}\n  .src-chip{font-size:11.5px;font-weight:600;color:var(--ink2);background:#f4f5f7;border:1px solid var(--line);padding:4px 9px;border-radius:999px}\n\n  /* Modal */\n  .modal{position:fixed;inset:0;background:rgba(10,12,16,.6);backdrop-filter:blur(3px);z-index:100;display:none;align-items:center;justify-content:center;padding:18px}\n  .modal.show{display:flex}\n  .modal-box{background:#fff;border-radius:16px;max-width:640px;width:100%;max-height:88vh;overflow:auto;box-shadow:0 24px 60px rgba(0,0,0,.3)}\n  .modal-box .top{position:relative}\n  .modal-box .top img{width:100%;aspect-ratio:16/9;object-fit:cover;background:#eceef1}\n  .modal-box .close{position:absolute;top:12px;right:12px;width:34px;height:34px;border-radius:50%;border:0;background:rgba(0,0,0,.55);color:#fff;font-size:18px;display:grid;place-items:center}\n  .modal-box .content{padding:20px 22px 24px}\n  .modal-box h2{margin:8px 0 10px;font-size:21px;line-height:1.35;font-weight:800}\n  .modal-box .meta{font-size:12.5px;color:var(--muted);font-weight:600;margin-bottom:12px}\n  .modal-box p{font-size:14.5px;color:var(--ink2);margin:0 0 18px}\n  .modal-actions{display:flex;gap:10px;flex-wrap:wrap}\n  .btn-primary{background:var(--red);color:#fff;border:0;border-radius:999px;padding:11px 22px;font-weight:700;font-size:14px;display:inline-flex;align-items:center;gap:8px}\n  .btn-primary:hover{background:var(--red-dark)}\n\n  /* Toast */\n  .toast{position:fixed;bottom:22px;left:50%;transform:translateX(-50%) translateY(80px);background:var(--ink);color:#fff;padding:11px 20px;border-radius:999px;font-size:13.5px;font-weight:600;z-index:120;transition:transform .3s;box-shadow:0 10px 30px rgba(0,0,0,.3)}\n  .toast.show{transform:translateX(-50%) translateY(0)}\n\n  /* Footer */\n  footer{background:var(--ink);color:#a8acb5;padding:34px 0 26px;font-size:13.5px}\n  footer .brand{color:#fff;font-weight:900;font-size:18px;margin-bottom:8px}\n  footer .brand b{color:#ff5a60}\n  footer p{margin:6px 0;max-width:640px}\n  footer .made{margin-top:14px;color:#7d818b;font-size:12.5px}\n\n  @media(max-width:900px){\n    .grid-2{grid-template-columns:1fr}\n    .hero h2{font-size:22px}\n    .head-row{height:58px}\n    nav.cats{top:58px}\n  }\n  @media(max-width:600px){\n    .search{max-width:none}\n    .refresh-btn span.txt{display:none}\n    .refresh-btn{padding:0 12px}\n    .hero{min-height:250px}\n    .hero h2{font-size:19px}\n    .cards{grid-template-columns:1fr 1fr;gap:12px}\n    .card .in{padding:10px 11px 12px}\n    .card h3{font-size:13.5px}\n    .card p{display:none}\n    .logo{font-size:18px}\n    .ticker{display:none}\n  }\n  @media(max-width:420px){\n    .cards{grid-template-columns:1fr}\n  }\n</style>\n</head>\n<body>\n\n<div class=\"topbar\">\n  <div class=\"wrap\">\n    <div class=\"date\" id=\"todayDate\">—</div>\n    <div class=\"live\"><span class=\"dot\"></span> LIVE</div>\n  </div>\n</div>\n\n<header class=\"site\">\n  <div class=\"wrap head-row\">\n    <a href=\"/\" class=\"logo\">\n      <span class=\"mark\">📰</span>\n      <span>News <b>Uddan</b><small>खबरों की उड़ान</small></span>\n    </a>\n    <div class=\"search\">\n      <input id=\"searchInput\" type=\"search\" placeholder=\"खबरें खोजें… (जैसे क्रिकेट, लखनऊ)\" autocomplete=\"off\">\n      <span class=\"ico\">🔍</span>\n    </div>\n    <button class=\"refresh-btn\" id=\"refreshBtn\" title=\"अभी अपडेट करें\">\n      <span class=\"arrow\">⟳</span><span class=\"txt\">अपडेट करें</span>\n    </button>\n  </div>\n</header>\n\n<nav class=\"cats\">\n  <div class=\"wrap\"><div class=\"cats-in\" id=\"catNav\"></div></div>\n</nav>\n\n<div class=\"ticker\" id=\"tickerWrap\">\n  <div class=\"wrap\">\n    <div class=\"label\">ब्रेकिंग</div>\n    <div class=\"ticker-track\" id=\"tickerTrack\"></div>\n  </div>\n</div>\n\n<div class=\"breaking\" id=\"breakingBadge\">⚡ नई खबरें आई हैं — देखें</div>\n\n<main>\n  <div class=\"wrap\">\n    <div id=\"heroArea\">\n      <div class=\"grid-2\">\n        <div class=\"skeleton\" style=\"height:330px\"></div>\n        <div class=\"side\">\n          <div class=\"skeleton\" style=\"height:88px\"></div>\n          <div class=\"skeleton\" style=\"height:88px\"></div>\n          <div class=\"skeleton\" style=\"height:88px\"></div>\n        </div>\n      </div>\n    </div>\n\n    <div class=\"sec-head\">\n      <span class=\"bar\"></span><h2 id=\"secTitle\">ताज़ा खबरें</h2><span class=\"line\"></span>\n    </div>\n\n    <div class=\"grid-2\">\n      <div>\n        <div class=\"cards\" id=\"cards\"></div>\n        <div class=\"center\" id=\"loadArea\">\n          <button class=\"btn\" id=\"loadMore\">और खबरें लोड करें</button>\n        </div>\n      </div>\n      <aside>\n        <div class=\"widget\">\n          <h4><span class=\"bar\"></span>खबरों के स्रोत</h4>\n          <div class=\"src-list\" id=\"srcList\"><span class=\"muted\">लोड हो रहा है…</span></div>\n        </div>\n        <div class=\"widget\">\n          <h4><span class=\"bar\"></span>स्टेटस</h4>\n          <div class=\"muted\" id=\"statLine\">—</div>\n        </div>\n      </aside>\n    </div>\n  </div>\n</main>\n\n<footer>\n  <div class=\"wrap\">\n    <div class=\"brand\">News <b>Uddan</b> — खबरों की उड़ान</div>\n    <p>यह एक न्यूज़ एग्रीगेटर है। सारी खबरें उनके मूल प्रकाशकों (Google News, NDTV, BBC Hindi, Aaj Tak, Amar Ujala आदि) की हैं। पूरी खबर पढ़ने पर आप मूल वेबसाइट पर जाते हैं।</p>\n    <p class=\"made\">Made with ❤️ in Lucknow</p>\n  </div>\n</footer>\n\n<div class=\"modal\" id=\"modal\">\n  <div class=\"modal-box\">\n    <div class=\"top\">\n      <img id=\"mImg\" alt=\"\">\n      <button class=\"close\" id=\"mClose\">✕</button>\n    </div>\n    <div class=\"content\">\n      <span class=\"pill\" id=\"mTag\">खबर</span>\n      <h2 id=\"mTitle\"></h2>\n      <div class=\"meta\" id=\"mMeta\"></div>\n      <p id=\"mDesc\"></p>\n      <div class=\"modal-actions\">\n        <a class=\"btn-primary\" id=\"mLink\" target=\"_blank\" rel=\"noopener noreferrer\">पूरी खबर पढ़ें ↗</a>\n        <button class=\"btn\" id=\"mShare\">📤 शेयर करें</button>\n      </div>\n    </div>\n  </div>\n</div>\n\n<div class=\"toast\" id=\"toast\"></div>\n\n<script>\n(function(){\n  \"use strict\";\n\n  var state = { category:\"\", q:\"\", page:1, perPage:24, total:0, loading:false, lastIds:\"\", articles:[], meta:null };\n\n  var $ = function(id){ return document.getElementById(id); };\n  var catNav = $(\"catNav\"), cardsEl = $(\"cards\"), heroArea = $(\"heroArea\"),\n      loadMore = $(\"loadMore\"), loadArea = $(\"loadArea\"), secTitle = $(\"secTitle\"),\n      searchInput = $(\"searchInput\"), refreshBtn = $(\"refreshBtn\"),\n      srcList = $(\"srcList\"), statLine = $(\"statLine\"),\n      tickerTrack = $(\"tickerTrack\"), tickerWrap = $(\"tickerWrap\"),\n      breakingBadge = $(\"breakingBadge\"), toastEl = $(\"toast\");\n\n  var GRADS = [\n    [\"#ff512f\",\"#dd2476\"],[\"#1e3c72\",\"#2a5298\"],[\"#134e5e\",\"#71b280\"],[\"#c31432\",\"#240b36\"],\n    [\"#f46b45\",\"#eea849\"],[\"#42275a\",\"#734b6d\"],[\"#0f2027\",\"#2c5364\"],[\"#e65c00\",\"#f9d423\"]\n  ];\n\n  var CATS = [\n    { id:\"\",           label:\"होम\" },\n    { id:\"top\",        label:\"टॉप न्यूज़\" },\n    { id:\"lucknow\",    label:\"लखनऊ-यूपी\" },\n    { id:\"desh\",       label:\"देश\" },\n    { id:\"duniya\",     label:\"दुनिया\" },\n    { id:\"business\",   label:\"बिज़नेस\" },\n    { id:\"khel\",       label:\"खेल\" },\n    { id:\"manoranjan\", label:\"मनोरंजन\" },\n    { id:\"tech\",       label:\"टेक्नोलॉजी\" }\n  ];\n\n  /* ---------- helpers ---------- */\n  function esc(s){\n    return String(s == null ? \"\" : s).replace(/[&<>\"']/g, function(c){\n      return {\"&\":\"&amp;\",\"<\":\"&lt;\",\">\":\"&gt;\",'\"':\"&quot;\",\"'\":\"&#39;\"}[c];\n    });\n  }\n\n  function gradFor(str){\n    var h = 0;\n    for (var i=0;i<str.length;i++) h = (h*31 + str.charCodeAt(i)) >>> 0;\n    var g = GRADS[h % GRADS.length];\n    return \"background:linear-gradient(135deg,\" + g[0] + \",\" + g[1] + \")\";\n  }\n\n  function timeAgo(ts){\n    if (!ts) return \"\";\n    var d = Math.floor((Date.now() - ts)/1000);\n    if (d < 60) return \"अभी\";\n    if (d < 3600) return Math.floor(d/60) + \" मिनट पहले\";\n    if (d < 86400) return Math.floor(d/3600) + \" घंटे पहले\";\n    if (d < 604800) return Math.floor(d/86400) + \" दिन पहले\";\n    try { return new Date(ts).toLocaleDateString(\"hi-IN\", { day:\"numeric\", month:\"short\" }); } catch(e){ return \"\"; }\n  }\n\n  function catLabel(id){\n    for (var i=0;i<CATS.length;i++) if (CATS[i].id === id) return CATS[i].label;\n    return \"खबर\";\n  }\n\n  function proxyImg(u){\n    if (!u) return \"\";\n    return \"/imgproxy?u=\" + encodeURIComponent(u);\n  }\n\n  function imgTag(a, cls){\n    var style = gradFor(a.id || a.title || \"x\");\n    if (a.image) {\n      return '<img class=\"' + (cls||\"\") + '\" loading=\"lazy\" src=\"' + esc(proxyImg(a.image)) + '\" alt=\"\" ' +\n             'onerror=\"this.onerror=null;this.parentNode.innerHTML=&quot;<div class=\\'ph\\' style=\\'' + style + '\\'>📰</div>&quot;\">';\n    }\n    return '<div class=\"ph\" style=\"' + style + '\">📰</div>';\n  }\n\n  function toast(msg){\n    toastEl.textContent = msg;\n    toastEl.classList.add(\"show\");\n    clearTimeout(toastEl._t);\n    toastEl._t = setTimeout(function(){ toastEl.classList.remove(\"show\"); }, 2200);\n  }\n\n  /* ---------- date ---------- */\n  try {\n    $(\"todayDate\").textContent = new Date().toLocaleDateString(\"hi-IN\", {\n      weekday:\"long\", day:\"numeric\", month:\"long\", year:\"numeric\"\n    });\n  } catch(e){}\n\n  /* ---------- nav ---------- */\n  function buildNav(){\n    var html = \"\";\n    CATS.forEach(function(c){\n      html += '<button class=\"cat' + (c.id === state.category ? \" active\" : \"\") +\n              '\" data-cat=\"' + c.id + '\">' + c.label + \"</button>\";\n    });\n    catNav.innerHTML = html;\n    Array.prototype.forEach.call(catNav.querySelectorAll(\".cat\"), function(b){\n      b.addEventListener(\"click\", function(){\n        state.category = b.getAttribute(\"data-cat\");\n        state.q = \"\"; searchInput.value = \"\";\n        state.page = 1;\n        secTitle.textContent = state.category ? catLabel(state.category) : \"ताज़ा खबरें\";\n        buildNav();\n        window.scrollTo({ top:0, behavior:\"smooth\" });\n        load(true);\n      });\n    });\n  }\n\n  /* ---------- render ---------- */\n  function cardHtml(a){\n    return '<a class=\"card\" href=\"#\" data-id=\"' + esc(a.id) + '\">' +\n      '<div class=\"thumb\">' + imgTag(a) + \"</div>\" +\n      '<div class=\"in\">' +\n        '<span class=\"tag\">' + esc(catLabel(a.category)) + \"</span>\" +\n        \"<h3>\" + esc(a.title) + \"</h3>\" +\n        (a.desc ? \"<p>\" + esc(a.desc) + \"</p>\" : \"\") +\n        '<div class=\"foot\"><span>' + esc(a.source || \"\") + \"</span><span>\" + timeAgo(a.ts) + \"</span></div>\" +\n      \"</div></a>\";\n  }\n\n  function renderHero(list){\n    if (!list.length) {\n      heroArea.innerHTML = '<div class=\"center\"><p class=\"muted\">खबरें लोड नहीं हो पाईं। थोड़ी देर बाद \"अपडेट करें\" दबाएँ।</p></div>';\n      return;\n    }\n    if (state.category || state.q) { heroArea.innerHTML = \"\"; return; }\n\n    var main = list[0], side = list.slice(1,4);\n    var sideHtml = side.map(function(a){\n      return '<a class=\"side-card\" href=\"#\" data-id=\"' + esc(a.id) + '\">' +\n        '<div class=\"thumb\">' + imgTag(a) + \"</div>\" +\n        \"<div><h3>\" + esc(a.title) + '</h3><div class=\"src\">' + esc(a.source||\"\") + \"</div></div>\" +\n      \"</a>\";\n    }).join(\"\");\n\n    heroArea.innerHTML =\n      '<div class=\"grid-2\">' +\n        '<a class=\"hero\" href=\"#\" data-id=\"' + esc(main.id) + '\">' +\n          imgTag(main) +\n          '<div class=\"veil\"></div>' +\n          '<div class=\"body\">' +\n            '<span class=\"pill\">ब्रेकिंग</span>' +\n            \"<h2>\" + esc(main.title) + \"</h2>\" +\n            (main.desc ? \"<p>\" + esc(main.desc) + \"</p>\" : \"\") +\n            '<div class=\"meta\"><span>' + esc(main.source||\"\") + \"</span>·<span>\" + timeAgo(main.ts) + \"</span></div>\" +\n          \"</div></a>\" +\n        '<div class=\"side\">' + sideHtml + \"</div>\" +\n      \"</div>\";\n  }\n\n  function renderCards(list, append){\n    var html = list.map(cardHtml).join(\"\");\n    if (append) cardsEl.insertAdjacentHTML(\"beforeend\", html);\n    else cardsEl.innerHTML = html;\n  }\n\n  function renderTicker(list){\n    if (!list.length) { tickerWrap.style.display = \"none\"; return; }\n    tickerWrap.style.display = \"\";\n    var items = list.slice(0,10).map(function(a){\n      return \"<span>\" + esc(a.title) + \"</span>\";\n    }).join(\"\");\n    tickerTrack.innerHTML = items + items; // duplicate for seamless loop\n  }\n\n  function findArticle(id){\n    for (var i=0;i<state.articles.length;i++) if (state.articles[i].id === id) return state.articles[i];\n    return null;\n  }\n\n  /* ---------- modal ---------- */\n  var modal = $(\"modal\");\n  function openModal(a){\n    if (!a) return;\n    var style = gradFor(a.id || a.title || \"x\");\n    $(\"mImg\").onerror = function(){\n      this.onerror = null;\n      this.style.display = \"none\";\n      this.parentNode.style.background = style.replace(\"background:\", \"\");\n      this.parentNode.style.minHeight = \"170px\";\n    };\n    $(\"mImg\").style.minHeight = \"\";\n    if (a.image) { $(\"mImg\").style.display = \"\"; $(\"mImg\").src = proxyImg(a.image); $(\"mImg\").alt = a.title; }\n    else { $(\"mImg\").style.display = \"none\"; $(\"mImg\").parentNode.style.background = \"\"; }\n    $(\"mTag\").textContent = catLabel(a.category);\n    $(\"mTitle\").textContent = a.title || \"\";\n    $(\"mMeta\").textContent = (a.source || \"\") + \" · \" + timeAgo(a.ts);\n    $(\"mDesc\").textContent = a.desc || \"इस खबर का विवरण उपलब्ध नहीं है। पूरी खबर मूल स्रोत पर पढ़ें।\";\n    $(\"mLink\").href = a.link || \"#\";\n    $(\"mShare\").onclick = function(){ shareArticle(a); };\n    modal.classList.add(\"show\");\n    document.body.style.overflow = \"hidden\";\n  }\n  function closeModal(){\n    modal.classList.remove(\"show\");\n    document.body.style.overflow = \"\";\n  }\n  $(\"mClose\").addEventListener(\"click\", closeModal);\n  modal.addEventListener(\"click\", function(e){ if (e.target === modal) closeModal(); });\n  document.addEventListener(\"keydown\", function(e){ if (e.key === \"Escape\") closeModal(); });\n\n  function shareArticle(a){\n    var url = a.link || location.href;\n    var data = { title: a.title, text: a.title, url: url };\n    if (navigator.share) {\n      navigator.share(data).catch(function(){});\n    } else if (navigator.clipboard) {\n      navigator.clipboard.writeText(a.title + \"\\n\" + url)\n        .then(function(){ toast(\"लिंक कॉपी हो गया ✅\"); })\n        .catch(function(){ toast(\"कॉपी नहीं हो पाया\"); });\n    } else {\n      toast(\"लिंक: \" + url);\n    }\n  }\n\n  /* ---------- data ---------- */\n  function fetchNews(append){\n    if (state.loading) return;\n    state.loading = true;\n    loadMore.disabled = true;\n    loadMore.textContent = \"लोड हो रहा है…\";\n\n    var url = \"/api/news?page=\" + state.page + \"&perPage=\" + state.perPage;\n    if (state.category) url += \"&category=\" + encodeURIComponent(state.category);\n    if (state.q) url += \"&q=\" + encodeURIComponent(state.q);\n\n    fetch(url, { cache:\"no-store\" })\n      .then(function(r){ return r.json(); })\n      .then(function(data){\n        var list = data.articles || [];\n        state.total = data.total || 0;\n        if (append) state.articles = state.articles.concat(list);\n        else state.articles = list;\n\n        if (state.page === 1) {\n          renderHero(list);\n          renderCards(list, false);\n        } else {\n          renderCards(list, true);\n        }\n\n        if (!state.category && !state.q && state.page === 1) renderTicker(list);\n\n        var more = state.page * state.perPage < state.total;\n        loadArea.style.display = more ? \"\" : \"none\";\n        if (!list.length && state.page === 1) {\n          cardsEl.innerHTML = '<div class=\"center\" style=\"grid-column:1/-1\"><p class=\"muted\">कोई खबर नहीं मिली। खोज बदल कर देखें।</p></div>';\n        }\n      })\n      .catch(function(){\n        if (state.page === 1) {\n          cardsEl.innerHTML = '<div class=\"center\" style=\"grid-column:1/-1\"><p class=\"muted\">खबरें लोड नहीं हो पाईं। इंटरनेट जाँचें या \"अपडेट करें\" दबाएँ।</p></div>';\n        }\n      })\n      .then(function(){\n        state.loading = false;\n        loadMore.disabled = false;\n        loadMore.textContent = \"और खबरें लोड करें\";\n      });\n  }\n\n  function loadMeta(){\n    fetch(\"/api/meta\", { cache:\"no-store\" }).then(function(r){ return r.json(); }).then(function(m){\n      state.meta = m;\n      if (m.sources && m.sources.length) {\n        srcList.innerHTML = m.sources.slice(0,16).map(function(s){\n          return '<span class=\"src-chip\">' + esc(s) + \"</span>\";\n        }).join(\"\");\n      } else {\n        srcList.innerHTML = '<span class=\"muted\">अभी कोई स्रोत नहीं</span>';\n      }\n      var okFeeds = (m.feedStats || []).filter(function(f){ return f.ok; }).length;\n      var upd = m.lastUpdated ? timeAgo(m.lastUpdated) : \"कभी नहीं\";\n      statLine.textContent = \"कुल खबरें: \" + (m.total || 0) + \" · फीड ठीक: \" + okFeeds + \"/\" + (m.feedStats||[]).length + \" · अपडेट: \" + upd;\n    }).catch(function(){});\n  }\n\n  /* ---------- new-post polling ---------- */\n  function pollLatest(){\n    fetch(\"/api/latest-id\", { cache:\"no-store\" }).then(function(r){ return r.json(); }).then(function(d){\n      var key = (d.ids || []).join(\",\");\n      if (!state.lastIds) { state.lastIds = key; return; }\n      if (key && key !== state.lastIds) {\n        state.lastIds = key;\n        breakingBadge.classList.add(\"show\");\n      }\n    }).catch(function(){});\n  }\n\n  breakingBadge.addEventListener(\"click\", function(){\n    breakingBadge.classList.remove(\"show\");\n    state.page = 1;\n    load(true);\n    loadMeta();\n    window.scrollTo({ top:0, behavior:\"smooth\" });\n  });\n\n  /* ---------- bindings ---------- */\n  var searchTimer;\n  searchInput.addEventListener(\"input\", function(){\n    clearTimeout(searchTimer);\n    searchTimer = setTimeout(function(){\n      var v = searchInput.value.trim();\n      if (v === state.q) return;\n      state.q = v; state.page = 1;\n      secTitle.textContent = v ? 'खोज: \"' + v + '\"' : (state.category ? catLabel(state.category) : \"ताज़ा खबरें\");\n      load(true);\n    }, 380);\n  });\n\n  loadMore.addEventListener(\"click\", function(){\n    state.page++;\n    fetchNews(true);\n  });\n\n  refreshBtn.addEventListener(\"click\", function(){\n    refreshBtn.classList.add(\"spin\");\n    refreshBtn.disabled = true;\n    toast(\"अपडेट हो रहा है…\");\n    fetch(\"/api/refresh\", { cache:\"no-store\" })\n      .then(function(r){ return r.json(); })\n      .then(function(){ state.page = 1; load(true); loadMeta(); toast(\"अपडेट हो गया ✅\"); })\n      .catch(function(){ toast(\"अपडेट नहीं हो पाया\"); })\n      .then(function(){ refreshBtn.classList.remove(\"spin\"); refreshBtn.disabled = false; });\n  });\n\n  document.addEventListener(\"click\", function(e){\n    var el = e.target.closest ? e.target.closest(\"[data-id]\") : null;\n    if (!el) return;\n    e.preventDefault();\n    openModal(findArticle(el.getAttribute(\"data-id\")));\n  });\n\n  function load(reset){\n    if (reset) state.page = 1;\n    fetchNews(!reset);\n  }\n\n  /* ---------- boot ---------- */\n  buildNav();\n  fetchNews(false);\n  loadMeta();\n  pollLatest();\n  setInterval(pollLatest, 90000);\n})();\n</script>\n</body>\n</html>\n";

// ---------------------------------------------------------------------------
// Boot
// ---------------------------------------------------------------------------
loadFromDisk();
server.listen(PORT, '0.0.0.0', () => {
  console.log(`\n  ⚡ NEWS UDDAN live → http://0.0.0.0:${PORT}`);
  console.log(`  📰 ${articles.length} cached articles | refresh har ${REFRESH_MS / 60000} min\n`);
  refreshAll();
  setInterval(refreshAll, REFRESH_MS);
});

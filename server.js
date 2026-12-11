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

  // Static files
  let filePath = path.normalize(path.join(PUBLIC_DIR, p === '/' ? 'index.html' : p));
  if (!filePath.startsWith(PUBLIC_DIR)) { res.writeHead(403); return res.end('Forbidden'); }
  fs.readFile(filePath, (err, data) => {
    if (err) {
      // SPA-ish fallback
      fs.readFile(path.join(PUBLIC_DIR, 'index.html'), (e2, home) => {
        if (e2) { res.writeHead(404); return res.end('Not found'); }
        res.writeHead(200, { 'Content-Type': MIME['.html'] });
        res.end(home);
      });
      return;
    }
    res.writeHead(200, { 'Content-Type': MIME[path.extname(filePath)] || 'application/octet-stream' });
    res.end(data);
  });
});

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

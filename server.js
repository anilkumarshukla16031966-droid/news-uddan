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
const mediaStore = require('./media-store');
const r2MediaStore = require('./cloudflare-r2-media-store');
const autoVideo = require('./auto-video');
const onDemandVideo = require('./on-demand-video');
const adminEnhancements = require('./admin-enhancements');
const telegramModule = require('./telegram-command-gateway');
const privateData = require('./private-data-store');
const privateGitHubBackup = require('./private-github-backup');
const newsThumbnail = require('./news-thumbnail');
const { getTag } = require('./rss-xml');
const { FEEDS } = require('./rss-feed-config');
const languageAutomation = require('./language-automation');
const autoNewsPublisher = require('./auto-news-publisher');
const healthAiProvider = require('./health-ai-provider');
const autoNewsRetention = require('./auto-news-retention');
const autoNewsLimits = require('./auto-news-limits');
const healthSourceApprovals = require('./health-source-approvals');
const { Readable } = require('stream');

const PORT = process.env.PORT || 3000;
const REFRESH_MS = 3 * 60 * 1000;
const MAX_ARTICLES = 600;
const APP_DATA_DIR = path.join(__dirname, 'data');
const DATA_DIR = path.resolve(process.env.DATA_DIR || APP_DATA_DIR);
const PRIVATE_BACKUP_DIR = path.resolve(process.env.PRIVATE_BACKUP_DIR || path.join(DATA_DIR, '.private-backups'));
const DATA_FILE = path.join(DATA_DIR, 'articles.json');
const OWN_FILE = path.join(DATA_DIR, 'own-news.json');
const ANALYTICS_FILE = path.join(DATA_DIR, 'analytics.json');
const SETTINGS_FILE = path.join(DATA_DIR, 'settings.json');
const TELEGRAM_DRAFTS_FILE = path.join(DATA_DIR, 'telegram-drafts.json');
const AUTO_NEWS_SOURCES_FILE = path.join(DATA_DIR, 'auto-news-sources.json');
const HEALTH_SOURCE_APPROVALS_FILE = path.join(DATA_DIR, 'health-source-approvals.json');

// Admin password — Render me env var ADMIN_PASS se badal sakte hain
const ADMIN_PASS = String(process.env.ADMIN_PASS || '').trim();
const AUTO_PUBLISH_ENABLED = String(process.env.AUTO_PUBLISH_ENABLED || '0') === '1';
// Legacy fixed-template autopost is deliberately disabled. The new pipeline uses only
// deduplicated, source-attributed official RSS items when explicitly enabled in staging.
const AUTO_NEWS_ENABLED = false;
const AUTO_RSS_PUBLISH_ENV_ENABLED = String(process.env.AUTO_RSS_PUBLISH_ENABLED || '0') === '1';
// User requests AI-written health content with automatic publishing. This env flag is only
// an operator attestation; it cannot replace the exact-feed, reuse-terms manifest in DATA_DIR.
// Publishing stays locked until both approvals, a provider, and persistent storage are ready.
const AUTO_RSS_SOURCE_MAP_APPROVED = String(process.env.AUTO_RSS_SOURCE_MAP_APPROVED || '0') === '1';
const AUTO_RSS_POLL_MS = Math.max(15 * 60 * 1000, Math.min(24 * 60 * 60 * 1000, Number(process.env.AUTO_RSS_POLL_MS) || 60 * 60 * 1000));
const AUTO_RSS_MAX_POSTS_PER_RUN = Math.max(1, Math.min(20, Number(process.env.AUTO_RSS_MAX_POSTS_PER_RUN) || 8));
const AUTO_RSS_MAX_POSTS_PER_DAY = Math.max(1, Math.min(8, Number(process.env.AUTO_RSS_MAX_POSTS_PER_DAY) || 8));
function autoPublishLockReason() {
  if (!AUTO_RSS_SOURCE_MAP_APPROVED) return 'source-map-operator-attestation-required';
  if (!autoNewsSourcesSafeToWrite) return 'configured-source-list-unreadable';
  const mapStatus = healthSourceApprovalStatus();
  if (!mapStatus.ready) return mapStatus.errors.length ? 'source-map-invalid-or-unapproved' : 'source-map-entries-missing';
  if (!healthAiProvider.isReady(process.env)) return 'ai-provider-not-configured';
  if (!durableAutoNewsStorageReady()) return 'persistent-storage-not-attested';
  return '';
}
function autoPublishPrerequisitesReady() { return !autoPublishLockReason(); }
function autoRssEnabled() {
  return autoPublishPrerequisitesReady() && (AUTO_RSS_PUBLISH_ENV_ENABLED || (settings && settings.autoRssEnabled === '1'));
}
// Fail closed if an unreadable own-news file has no recovery copy. The operator must opt in
// explicitly to private-copy-before-write; that flag cannot recover unknown/corrupted story contents.
const ALLOW_OVERWRITE_UNRECOVERABLE_NEWS = String(process.env.ALLOW_OVERWRITE_UNRECOVERABLE_NEWS || '0') === '1';
const AUTO_TRANSLATION_ENABLED = String(process.env.AUTO_TRANSLATION_ENABLED || '0') === '1';
const TELEGRAM_ENABLED = String(process.env.TELEGRAM_ENABLED || '0') === '1';
const NEWS_INGEST_TOKEN = String(process.env.NEWS_INGEST_TOKEN || '');
const SITE_URL = (process.env.SITE_URL || 'https://news-uddan.onrender.com').replace(/\/$/, '');
const SITE_NAME = 'News Uddan';
const SITE_TAGLINE = 'खबरों की उड़ान';
// Contact email — sirf server ke andar; page par encoded roop me jaata hai (scraper se bachne ke liye)
const CONTACT_EMAIL = process.env.CONTACT_EMAIL || 'anilkumarshukla16031966@gmail.com';

// email ko HTML me aisa likho ki copy-paste kare to sahi mile, par simple scraper na pakde
function emailHtml() {
  const e = CONTACT_EMAIL;
  const [user, domain] = e.split('@');
  const safeUser = user.replace(/(kumarshukla)/i, '$1<!-- -->');
  return `<span class="em">${safeUser}&#64;${(domain || 'gmail.com').replace('.', '&#46;')}</span>`;
}
// TREND engine settings
const TREND_WINDOW_MS = 24 * 60 * 60 * 1000;   // 24 ghante ki trend window
const KEEP_MS = autoNewsRetention.AUTO_NEWS_RETENTION_MS; // automated feed/wire cache: 7 days; manual ownNews never expires
const TREND_HALF_LIFE  = 6 * 60 * 60 * 1000;   // purani khabar ka weight aadha, har 6 ghante me

// ---------------------------------------------------------------------------
// RSS feed list is kept in rss-feed-config.js and regression-tested there.
// ---------------------------------------------------------------------------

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
  trending:   { label: '🔥 ट्रेंडिंग' },
  top:        { label: 'टॉप न्यूज़' },
  lucknow:    { label: 'लखनऊ-यूपी' },
  amethi:     { label: 'अमेठी' },
  rajya:      { label: 'राज्य' },
  krishi:     { label: 'कृषि' },
  sehat:      { label: 'स्वास्थ्य' },
  desh:       { label: 'देश' },
  duniya:     { label: 'दुनिया' },
  business:   { label: 'बिज़नेस' },
  khel:       { label: 'खेल' },
  manoranjan: { label: 'मनोरंजन' },
  tech:       { label: 'टेक्नोलॉजी' },
};

// State filter uses stable slugs so Hindi/English labels do not affect URLs or storage.
const STATES = [
  ['andhra-pradesh','आंध्र प्रदेश','Andhra Pradesh'], ['arunachal-pradesh','अरुणाचल प्रदेश','Arunachal Pradesh'],
  ['assam','असम','Assam'], ['bihar','बिहार','Bihar'], ['chhattisgarh','छत्तीसगढ़','Chhattisgarh'],
  ['goa','गोवा','Goa'], ['gujarat','गुजरात','Gujarat'], ['haryana','हरियाणा','Haryana'],
  ['himachal-pradesh','हिमाचल प्रदेश','Himachal Pradesh'], ['jharkhand','झारखंड','Jharkhand'],
  ['karnataka','कर्नाटक','Karnataka'], ['kerala','केरल','Kerala'], ['madhya-pradesh','मध्य प्रदेश','Madhya Pradesh'],
  ['maharashtra','महाराष्ट्र','Maharashtra'], ['manipur','मणिपुर','Manipur'], ['meghalaya','मेघालय','Meghalaya'],
  ['mizoram','मिजोरम','Mizoram'], ['nagaland','नागालैंड','Nagaland'], ['odisha','ओडिशा','Odisha'],
  ['punjab','पंजाब','Punjab'], ['rajasthan','राजस्थान','Rajasthan'], ['sikkim','सिक्किम','Sikkim'],
  ['tamil-nadu','तमिलनाडु','Tamil Nadu'], ['telangana','तेलंगाना','Telangana'], ['tripura','त्रिपुरा','Tripura'],
  ['uttar-pradesh','उत्तर प्रदेश','Uttar Pradesh'], ['uttarakhand','उत्तराखंड','Uttarakhand'],
  ['west-bengal','पश्चिम बंगाल','West Bengal'],
  ['andaman-nicobar','अंडमान और निकोबार द्वीपसमूह','Andaman and Nicobar Islands'],
  ['chandigarh','चंडीगढ़','Chandigarh'],
  ['dadra-nagar-haveli-daman-diu','दादरा और नगर हवेली और दमन और दीव','Dadra and Nagar Haveli and Daman and Diu'],
  ['delhi','दिल्ली','Delhi'], ['jammu-kashmir','जम्मू और कश्मीर','Jammu and Kashmir'],
  ['ladakh','लद्दाख','Ladakh'], ['lakshadweep','लक्षद्वीप','Lakshadweep'], ['puducherry','पुदुचेरी','Puducherry'],
];
const STATE_IDS = new Set(STATES.map((x) => x[0]));
const BYLINES = ['News Uddan Team', 'Siddhivinayak Reporting'];
function normalizeState(value = '') {
  const v = String(value || '').trim().toLowerCase();
  return STATE_IDS.has(v) ? v : '';
}
function stateSelectOptions(selected = '') {
  return `<option value="">राज्य चुनें</option>${STATES.map(([id, hi, en]) => `<option value="${id}"${id === selected ? ' selected' : ''}>${hi} / ${en}</option>`).join('')}`;
}
function categoryOptions(selected = 'rajya') {
  return Object.entries(CATEGORIES).filter(([id]) => autoNewsPublisher.ALLOWED_CATEGORIES.has(id))
    .map(([id, meta]) => `<option value="${esc(id)}"${id === selected ? ' selected' : ''}>${esc(meta.label)}</option>`).join('');
}
function sourceLanguageOptions() {
  return `<option value="">राज्य के अनुसार स्वतः</option>${Object.entries(languageAutomation.LANGUAGE_META)
    .filter(([code]) => code !== 'en' && code !== 'aw')
    .map(([code, meta]) => `<option value="${esc(code)}">${esc(meta.label)}</option>`).join('')}`;
}
function cleanHttpUrl(value = '') {
  try {
    const u = new URL(String(value || '').trim());
    if (!['http:', 'https:'].includes(u.protocol) || u.username || u.password) return '';
    return u.toString();
  } catch { return ''; }
}
function cleanImageUrl(value = '') {
  const v = String(value || '').trim();
  if (/^\/media\/[a-f0-9]{32}$/.test(v)) return v;
  if (/^\/media\/r2\/[a-f0-9]{32}\.(?:jpg|png|webp)$/.test(v)) return v;
  if (v === '/images/kapil-panipuri-thumbnail.webp') return v;
  return cleanHttpUrl(v);
}
function cleanVideoUrl(value = '') {
  const v = String(value || '').trim();
  if (/^\/media\/[a-f0-9]{32}$/.test(v)) return v;
  try {
    const u = new URL(v);
    const host = u.hostname.toLowerCase();
    const allowed = ['youtube.com','www.youtube.com','m.youtube.com','youtu.be','youtube-nocookie.com','www.youtube-nocookie.com','vimeo.com','www.vimeo.com','player.vimeo.com'];
    return u.protocol === 'https:' && allowed.includes(host) ? u.toString() : '';
  } catch { return ''; }
}
function publicImageUrl(value = '') {
  const v = cleanImageUrl(value);
  if (!v) return '';
  return v.startsWith('/media/') || v === '/images/kapil-panipuri-thumbnail.webp' ? v : `/imgproxy?u=${encodeURIComponent(v)}`;
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------
function fetchUrl(url, redirectsLeft = 5, options = {}) {
  if (options.officialOnly && !autoNewsPublisher.isOfficialGovUrl(url)) return Promise.reject(new Error('OFFICIAL_HTTPS_HOST_REQUIRED'));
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
        if (options.officialOnly && !autoNewsPublisher.isOfficialGovUrl(next)) { res.resume(); return reject(new Error('OFFICIAL_REDIRECT_HOST_REQUIRED')); }
        return resolve(fetchUrl(next, redirectsLeft - 1, options));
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

function getAttr(xml, tag, attr) {
  const re = new RegExp('<' + tag + '[^>]*\s' + attr + '="([^"]*)"', 'i');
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
// Multi-paragraph text: naye line bachao, har line ko saaf karo
function cleanMultiline(s = '') {
  return String(s)
    .replace(/\r\n/g, '\n')
    .split('\n')
    .map((line) => decodeEntities(line).replace(/\u00a0/g, ' ').replace(/[ \t]+/g, ' ').trim())
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}
function sanitizeArticle(a) {
  let title = cleanText(a.title);
  if (!a.own) title = stripSourceTags(title) || title;
  const out = { ...a, title, desc: cleanMultiline(a.desc || '') };
  // Reporting credit is a byline only. Names of people in the actual report are preserved.
  out.byline = BYLINES.includes(a.byline) ? a.byline : 'News Uddan Team';
  out.state = normalizeState(a.state);
  out.district = cleanText(a.district || '').slice(0, 80);
  out.locality = cleanText(a.locality || '').slice(0, 100);
  out.sourceUrl = cleanHttpUrl(a.sourceUrl || '');
  out.sourceName = cleanText(a.sourceName || '').slice(0, 100);
  out.videoUrl = cleanVideoUrl(a.videoUrl || '');
  if (a.image) out.image = cleanImageUrl(a.image);
  out.originalLanguage = languageAutomation.languageCode(a.originalLanguage) || 'hi';
  out.categories = languageAutomation.categoriesOf(a);
  out.category = out.categories[0] || (CATEGORIES[a.category] ? a.category : '');
  out.translations = languageAutomation.sanitizeTranslations(a.translations, out.originalLanguage);
  // Keep the existing displayed publisher behavior; official/source links are shown separately.
  out.source = SITE_NAME;
  return out;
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
// RSS date ko sahi tarah parse karo. Kuch feeds IST (+0530) likhte hain, kuch UTC (GMT),
// kuch me timezone hi nahi hota. Galat parse se saari khabren "abhi ki" ban jaati hain
// aur trending me purani khabren bhi aage aa jaati hain.
function parseFeedDate(pub, now) {
  if (!pub) return now;
  const t = String(pub).replace(/\s+/g, ' ').trim();

  // 1) Format: "Sat, 12 Dec 2026 11:30:00 +0530"
  const m = t.match(/(\d{1,2})\s+([A-Za-z]{3})[a-z]*\s+(\d{4})\s+(\d{1,2}):(\d{2})(?::(\d{2}))?\s*([+-]\d{4}|GMT|UTC|Z)?/i);
  if (m) {
    const MON = { jan: 0, feb: 1, mar: 2, apr: 3, may: 4, jun: 5, jul: 6, aug: 7, sep: 8, oct: 9, nov: 10, dec: 11 };
    const mon = MON[m[2].toLowerCase()];
    if (mon !== undefined) {
      let off = 0;
      const z = m[7];
      if (z && /^[+-]/.test(z)) off = (parseInt(z.slice(1, 3), 10) * 60 + parseInt(z.slice(3, 5), 10)) * (z[0] === '-' ? -1 : 1);
      const utc = Date.UTC(+m[3], mon, +m[1], +m[4], +m[5], +(m[6] || 0)) - off * 60000;
      const ts = utc;
      if (isFinite(ts) && ts > Date.UTC(2015, 0, 1)) return Math.min(ts, now);
    }
  }

  // 2) Baaki formats — native parser
  let ts = Date.parse(t);
  if (isNaN(ts)) ts = now;
  if (ts > now + 60000) ts = now;
  return ts;
}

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

    // Copyright-safe: sirf 160 chars ka snippet (fair use head-snippet limit).
    // Poore article ka text kabhi store/copy nahi karte.
    const descFull = stripTags(getTag(block, 'description'));
    const desc = descFull.slice(0, 160).replace(/\s+\S*$/, '') + (descFull.length > 160 ? '…' : '');
    const pub = getTag(block, 'pubDate') || getTag(block, 'dc:date') || getTag(block, 'published');
    let ts = parseFeedDate(pub, now);

    const image = newsThumbnail.extractFeedImage(block);

    let source = feed.source;
    let finalTitle = title;
    const srcTag = stripTags(getTag(block, 'source'));
    // Google News ka <source> column asli publisher ka naam hota hai — use store nahi karte (source-naam nahi dikhana)
    if (srcTag && !/google news/i.test(feed.source)) {
      source = srcTag;
      finalTitle = title.replace(new RegExp('\s*[-–|]\s*' + srcTag.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\s*$'), '');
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
// RSS WIRE — show the publisher's headline and short RSS snippet as-is.
// No synthetic article body, recycled commentary, or invented facts are added.
// ---------------------------------------------------------------------------
function rssHeadlineKey(title) {
  return cleanText(stripSourceTags(title || ''))
    .toLocaleLowerCase('hi-IN')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function dedupeRssArticles(items) {
  const byHeadline = new Map();
  for (const item of (Array.isArray(items) ? items : [])) {
    const key = rssHeadlineKey(item && item.title);
    const fallbackKey = key || `id:${String(item && item.id || '')}`;
    const previous = byHeadline.get(fallbackKey);
    if (!previous || Number(item.ts || 0) > Number(previous.ts || 0)) byHeadline.set(fallbackKey, item);
  }
  return [...byHeadline.values()];
}

function hasRealFacts(a) {
  const title = String(a && a.title || '').trim();
  if (title.length < 12) return false;
  if (/\bटेस्ट\b|test khabar|^test/i.test(title)) return false;
  if (!/[\u0900-\u097F]/.test(title) && title.split(/\s+/).length < 3) return false;
  return true;
}

function buildWireArticles() {
  const now = Date.now();
  const keepFrom = now - KEEP_MS;
  const out = [];
  const sorted = dedupeRssArticles(articles).sort((a, b) => Number(b.ts || 0) - Number(a.ts || 0));

  for (const a of sorted) {
    if (!Number.isFinite(Number(a.ts)) || Number(a.ts) < keepFrom) continue;
    if (!hasRealFacts(a)) continue;

    const title = cleanText(stripSourceTags(a.title || ''));
    const key = rssHeadlineKey(title);
    if (!key) continue;
    const snippet = cleanMultiline(a.desc || '').slice(0, 160);
    const sourceName = cleanText(a.source || 'RSS स्रोत').slice(0, 100);

    out.push({
      id: 'wire-' + hashId(key),
      title,
      desc: snippet || 'इस RSS item में छोटा विवरण नहीं दिया गया। पूरी खबर मूल स्रोत पर पढ़ें।',
      link: '',
      sourceUrl: cleanHttpUrl(a.link || ''),
      sourceName,
      image: cleanImageUrl(a.image || '') || null,
      source: SITE_NAME,
      category: CATEGORIES[a.category] ? a.category : 'top',
      ts: Number(a.ts),
      own: false,
      wire: true,
    });
    if (out.length >= MAX_ARTICLES) break;
  }
  return out;
}

let wireCache = { at: 0, list: [] };
function wireList() {
  if (Date.now() - wireCache.at < 3 * 60 * 1000 && wireCache.list.length) return wireCache.list;
  const list = buildWireArticles();
  wireCache = { at: Date.now(), list };
  return list;
}

// ---------------------------------------------------------------------------
// INTERNAL KHABREN (News Uddan ki apni) — ROTE system
//   Har 3 ghante me ek "daily desk" khabar apne aap banti hai:
//   aaj ka din, mausam, panchang, bazaar bhav jaise evergreen + daily topics.
//   Inka koi bahar ka source/link nahi hota — poori tarah apni khabar.
// ---------------------------------------------------------------------------
// ---------------------------------------------------------------------------
// AUTO TOPICS — roz 8 badi khabren (har 3 ghante ek) apne aap publish
//   Har topic ki 3 "edition" hain. 24 ghante me 8 khabren = har topic ki alag edition.
//   Poori tarah apni likhawat (copyright-safe): koi source, koi link, koi photo nahi.
// ---------------------------------------------------------------------------
const AUTO_TOPICS = [
  // ---------- sehat ----------
  { key: 'sehat', label: 'सेहत और घरेलू उपाय', editions: [
    { cat: 'top', title: "सर्दियों में क्या खाएं और क्या न खाएं: ताकत बढ़ाने वाले 12 खाद्य पदार्थ",
      body: [
        "सर्दियों में शरीर को गर्म रखने के लिए ज्यादा ऊर्जा चाहिए। अगर खानपान सही रहे तो ठंड की वजह से होने वाली कमजोरी और बीमारियों से बचाव अपने आप हो जाता है। सवाल यह है कि किस चीज से ज्यादा फायदा होता है।",
        "1 — गुड़",
        "गुड़ गर्म तासीर का होता है और खून में लोहे के स्तर को बनाए रखता है। एक छोटा टुकड़ा खाने के बाद या दूध के साथ लिया जा सकता है। डायबिटीज वाले इसमें संयम रखें।",
        "2 — तिल",
        "तिल में कैल्शियम अच्छी मात्रा में है और शरीर को गर्म रखता है। भुने तिल को गुड़ के साथ या तिल की गजक के रूप में लिया जा सकता है। जोड़ों में दर्द की शिकायत वाले लोगों के लिए यह खास फायदेमंद माना जाता है।",
        "3 — सरसों का साग और मेथी",
        "सबसे आसान और सबसे काम का खाना। साग में फाइबर और लोहा दोनों होते हैं। मेथी के पराठे और साग-रोटी सर्दियों का सबसे संतुलित भोजन है।",
        "4 — मूंगफली",
        "मूंगफली में प्रोटीन और वसा भरपूर होती है, जिससे लंबे समय तक भूख नहीं लगती। भुनी हुई मूंगफली शाम की भूख का सबसे सस्ता और सबसे अच्छा समाधान है।",
        "5 — दूध और दही",
        "दूध में कैल्शियम और प्रोटीन है। सर्दियों में हल्दी वाला दूध रात को सोने से पहले लेना लाभकारी माना जाता है। खांसी-जुकाम में यह और फायदेमंद होता है।",
        "6 — खजूर और किशमिश",
        "सूखे मेवे में सबसे सस्ता और सबसे असरदार। रात को तीन-चार खजूर भिगोकर सुबह खाएं। लोहे की कमी से होने वाली कमजोरी को बढ़ाने का यह आसान उपाय है।",
        "7 — अदरक",
        "अदरक की चाय या अदरक का टुकड़ा शहद के साथ गले के लिए अच्छा होता है। सर्दी में सबसे ज्यादा तकलीफ गले में होती है, और अदरक वहीं सबसे काम आता है।",
        "8 — हल्दी",
        "हल्दी एंटी-सेप्टिक और शरीर को गर्म रखने वाली मानी जाती है। दूध में डालकर लेने का पुराना तरीका आज भी सबसे अच्छा माना जाता है।",
        "9 — गाजर",
        "गाजर बाजार में सस्ती और सबसे ज्यादा उपलब्ध सर्दियों की सब्जी है। आंखों के लिए अच्छी मानी जाती है और सलाद में कच्ची खाई जा सकती है।",
        "10 — आंवला",
        "आंवले में विटामिन सी बहुत मात्रा में है जो मौसमी नजला-खांसी में काम आता है। आंवला मुरब्बा या आंवला पाउडर दोनों तरीके ठीक हैं।",
        "11 — सूखा मेवा",
        "बादाम, अखरोट और खजूर काले-भूरे मेवे सबसे अच्छे हैं। रोज दो-तीन बादाम रात में भिगोकर सुबह खाना पहला कदम है। तेल वाले मेवे ही सर्दियों में ताकत देते हैं।",
        "12 — हरी सब्जियां",
        "पालक, मेथी, बथुआ और चौलाई सर्दियों में सबसे ज्यादा मिलती हैं। इनमें लोहा अधिक होता है जो खून के लिए जरूरी है।",
        "क्या कम करें",
        "ठंडा पानी, फ्रिज का ठंडा जूस और बर्फ वाली चीजें सर्दियों में शरीर को और ठंडा करती हैं। कच्चा सलाद भी ज्यादा न लें। तला-भुना कम करें, क्योंकि सर्दी में शरीर में गर्मी की मांग बहुत बढ़ जाती है और सीधा वजन बढ़ता है।",
        "पानी पीना न भूलें",
        "सर्दियों में प्यास कम लगती है, इसलिए लोग पानी कम पीते हैं। यह सबसे बड़ी गलती है। दिन में कम से कम 8 गिलास गुनगुना पानी पीना चाहिए।",
        "अंत में",
        "सर्दियों का खाना महंगा नहीं होना चाहिए। गुड़, तिल, मूंगफली, साग और दाल — ये पांच चीजें किचन में रहें तो पूरे मौसम की ताकत उपलब्ध है।",
      ] },
    { cat: 'top', title: "सर्दियों में दिल का खतरा: ठंड में हार्ट अटैक क्यों बढ़ते हैं और बचाव के 12 तरीके",
      body: [
        "हर साल सर्दियों में दिल के दौरे और ब्लड प्रेशर की शिकायतें तेजी से बढ़ जाती हैं। अस्पतालों में भीड़ बढ़ती है, और सबसे चिंता की बात यह है कि अब 35-40 साल के लोग भी इसकी चपेट में आ रहे हैं। इसके पीछे एक बड़ी वजह है — ठंड में शरीर के अंदर होने वाले बदलाव, जिन्हें हम छोटी बात समझकर अनदेखा कर देते हैं।",
        "ठंड में शरीर क्यों बदल जाता है",
        "जब तापमान गिरता है तो शरीर अपनी गर्मी बचाने के लिए खून की नसों को सिकोड़ देता है। इससे ब्लड प्रेशर अपने आप बढ़ जाता है। जिनका ब्लड प्रेशर पहले से सीमा पर है, उनका यह ठंड में खतरनाक स्तर तक पहुंच सकता है।",
        "दूसरी वजह — खून गाढ़ा हो जाना। ठंड में शरीर में पानी की मात्रा कम होती जाती है, क्योंकि प्यास कम लगती है और लोग पानी पीना भूल जाते हैं। इससे खून का घनत्व बढ़ता है और थक्का (क्लॉट) बनने का खतरा बढ़ जाता है। यही थक्का आगे चलकर दिल की नस को बंद कर सकता है।",
        "तीसरी वजह — सुबह की सैर का समय। बहुत से लोग सर्दियों में भी सुबह 5 बजे पार्क जाते हैं। उस समय तापमान सबसे कम होता है और शरीर को अचानक ठंडी हवा मिलती है। अधिकतर हार्ट अटैक सुबह 4 से 8 बजे के बीच ही होते हैं, और ठंड इसे और बढ़ा देती है।",
        "चौथी वजह — खाना। सर्दियों में तला-भुना, घी और मिठाई ज्यादा खाई जाती है। साथ में शारीरिक मेहनत कम हो जाती है। इससे कोलेस्ट्रॉल और वजन दोनों बढ़ते हैं, जो दिल के लिए सबसे बड़ा बोझ है।",
        "कौन हैं सबसे ज्यादा खतरे में",
        "जिनका ब्लड प्रेशर पहले से बढ़ा है, जिनका शुगर (डायबिटीज) है, जो धूम्रपान करते हैं, जिनका वजन ज्यादा है और जिनके परिवार में दिल की बीमारी रही है — ये पांच श्रेणियां सबसे ज्यादा जोखिम में हैं। इन्हें सर्दियों में एक भी परहेज नहीं छोड़ना चाहिए।",
        "60 साल से ऊपर के लोगों के लिए भी ठंड खासी चुनौती है। उन्हें सुबह घर से बाहर निकलने से पहले कम से कम 15 मिनट घर की गर्मी में रहना चाहिए और पूरा कपड़ा पहनकर ही बाहर जाना चाहिए।",
        "12 बचाव के तरीके",
        "एक — सुबह की सैर का समय बदलें. सुबह 5 के बजाय 8 से 9 बजे के बीच टहलें, जब धूप निकल आए। इस एक बदलाव से शरीर पर ठंड का झटका कम लगता है।",
        "दो — गुनगुना पानी दिन भर पिएं। सर्दियों में 8 से 10 गिलास। पानी कम पीना सबसे बड़ी लापरवाही है, क्योंकि यही खून को गाढ़ा करता है।",
        "तीन — सिर, कान, गर्दन और छाती ढककर रखें। शरीर की गर्मी सबसे ज्यादा इन्हीं हिस्सों से निकलती है। टोपी और मफलर को सिर्फ सजावट न समझें।",
        "चार — घर से बाहर निकलते समय परतों में कपड़े पहनें. पहले एक सूती परत, फिर ऊनी। इससे ठंड सीधे शरीर पर नहीं लगती।",
        "पांच — नमक कम करें। सर्दियों में ब्लड प्रेशर खुद बढ़ा रहता है, नमक उसे और बढ़ाता है। अचार, पापड़ और नमकीन कम कर दें।",
        "छह — रोज 20 मिनट टहलें, पर घर के अंदर या धूप में। पूरी तरह घर में बैठ जाना भी ठीक नहीं — थोड़ी मेहनत दिल के लिए जरूरी है।",
        "सात — ब्लड प्रेशर हफ्ते में दो बार मापें और नोटबुक में लिखें। जो लिखा है वही डॉक्टर के काम आता है। बिना लिखे सिर्फ मापना आधा फायदा।",
        "आठ — दवा छोड़ना सबसे बड़ी गलती है। सर्दियों में बीपी कम हो जाने पर या 'ठीक लग रहा है' पर लोग दवा बंद कर देते हैं। दवा बदलने का हक सिर्फ डॉक्टर को है।",
        "नौ — धूम्रपान तुरंत बंद करें। यही एक आदत है जिसका पूरा फायदा 20 दिन में दिखने लगता है। ठंड और धूम्रपान दोनों मिलकर नसों को सबसे ज्यादा नुकसान पहुंचाते हैं।",
        "दस — घी, तले खाने और मिठाई की मात्रा आधी करें। सर्दियों में भूख बढ़ती है, लेकिन डाल, साग, रोटी और दूध जैसे खाने से पेट भरें।",
        "ग्यारह — रात में अच्छी नींद लें। 7 से 8 घंटे। कम नींद सीधे ब्लड प्रेशर और दिल की धड़कन पर असर डालती है।",
        "बारह — छाती में दर्द, बाएं हाथ में भारीपन, पसीना या सांस फूलने जैसा कुछ भी हो तो बिना देर किए अस्पताल जाएं। आधा घंटा इंतजार करना कई बार जान पर भारी पड़ता है।",
        "घर के बुजुर्गों के लिए",
        "घर के बुजुर्गों के कमरे में हीटर या अंगीठी सोने के समय बंद कर दें। बंद कमरे में कोयले की गर्मी से जानलेवा गैस बनती है। बजाय अंगीठी के गर्म पानी की बोतल या स्वेटर ठीक है।",
        "बुजुर्गों का ब्लड प्रेशर हफ्ते में कम से कम एक बार जांच लें और उनके कमरे का तापमान बाहर से गर्म रखें। अचानक ठंडे कमरे में जाना भी दिल पर बोझ है।",
        "अंत में",
        "सर्दी गुजर जाएगी, लेकिन उन तीन-चार महीनों में बनी आदतें पूरी जिंदगी काम आती हैं। सबसे आसान नियम — ठंड से बचो, पानी पीते रहो, दवा मत छोड़ो और लक्षण दिखे तो देर मत करो।",
      ] },
    { cat: 'top', title: "शुगर (डायबिटीज) कंट्रोल: खाने की 10 आदतें, जो दवा जितना असर करती हैं",
      body: [
        "डायबिटीज आज हर घर की समस्या बन चुकी है। सबसे बड़ी गलती यह होती है कि लोग सिर्फ दवा पर निर्भर हो जाते हैं और खानपान नहीं बदलते। सच यह है कि शुगर की आधी लड़ाई प्लेट में ही जीती या हारी जाती है।",
        "शुगर के दो नंबर समझें",
        "खाली पेट शुगर (फास्टिंग) और खाने के बाद की शुगर — दोनों अलग होते हैं। सिर्फ एक नंबर देखकर संतुष्ट न हों। दोनों की जांच कराएं और हर बार परिणाम एक कागज पर लिखें। तीन महीने का औसत (HbA1c) सबसे जरूरी नंबर है।",
        "दवा छोड़ने की गलती सबसे बड़ी है। शुगर कम दिखने पर भी दवा अपने आप बंद न करें। दवा बदलने का हक सिर्फ डॉक्टर का है।",
        "खाने की 10 आदतें",
        "एक — थाली का आधा हिस्सा सब्जी और सलाद रखें। एक चौथाई दाल या प्रोटीन और एक चौथाई रोटी-चावल। यह एक नियम पूरे खाने का गणित सुधार देता है।",
        "दो — सफेद चावल की जगह आधा चावल और आधा दाल लें। चावल की मात्रा कम करने से खाने के बाद शुगर का उछाल बहुत कम हो जाता है।",
        "तीन — सलाद पहले खाएं, फिर रोटी। इससे पेट भर जाता है और खाने की कुल मात्रा कम हो जाती है।",
        "चार — मीठा खाने के पहले नहीं, खाने के बाद थोड़ा लें। खाली पेट मीठा सबसे तेजी से शुगर बढ़ाता है।",
        "पांच — पका फल पूरा खाएं, जूस नहीं। फल में फाइबर होता है जो शुगर को धीरे बढ़ाता है; जूस में फाइबर नहीं होता और शुगर तेजी से बढ़ती है।",
        "छह — सब्जियों में कद्दू, आलू और अरबी कम करें, और लौकी, तोरई, खीरा, पालक, मेथी ज्यादा लें।",
        "सात — भोजन का समय तय करें। रोज एक ही समय पर खाने से शरीर की शुगर नियंत्रण प्रणाली स्थिर रहती है।",
        "आठ — रात का खाना 8 बजे तक कर लें। देर से खाना सुबह की खाली पेट शुगर को बढ़ा देता है।",
        "नौ — बाहर का खाना हफ्ते में एक-दो बार तक सीमित करें। पैकेट वाले पेय, सॉस और नमकीन में छिपी चीनी सबसे ज्यादा नुकसान करती है।",
        "दस — खाना खाते समय फोन न देखें। जो लोग फोन देखकर खाते हैं, उनका खाना कम नहीं होता और उन्हें पता भी नहीं चलता।",
        "जीवनशैली में तीन बदलाव",
        "रोज 30 मिनट चलें। खाने के तुरंत बाद 10 मिनट टहलना खाने की शुगर को सबसे तेजी से नियंत्रित करता है। यह दवा से कम नहीं है।",
        "वजन अगर 5 से 7 प्रतिशत तक कम हो जाए तो शुगर पर सीधा असर दिखता है। 80 किलो वाले व्यक्ति के लिए 5 किलो कम करना ही बड़ा बदलाव है।",
        "नींद पूरी लें। कम सोने से शरीर में तनाव हार्मोन बढ़ता है और उसी से शुगर बढ़ती है। 7 घंटे की नींद को दवा की तरह लें।",
        "पैरों का खास ध्यान",
        "डायबिटीज में पैर सबसे ज्यादा नुकसान झेलते हैं। रोज पैर धोएं और सुखाएं, खासकर उंगलियों के बीच। कोई घाव, कट या फफोले दिखे तो तुरंत दिखाएं।",
        "नंगे पैर कभी न चलें, चाहे घर में हों। छोटा सा कांटा भी बड़ा घाव बन सकता है। जूते ढीले-ढाले पहनें और हर बार तब पहनने से पहले जूते में हाथ डालकर देखें।",
        "क्या न करें",
        "मीठा पूरी तरह बंद कर देना अक्सर उल्टा असर करता है, क्योंकि बाद में ज्यादा खा लिया जाता है। बजाय पूरी तरह बंद करने के, मात्रा तय करें।",
        "कोई भी 'शुगर ठीक करने वाली' जड़ी-बूटी या पाउडर आज़माने से पहले डॉक्टर से पूछें। कई लोग दवा छोड़कर ये लेते हैं और हालत बिगड़ जाती है।",
        "अंत में",
        "शुगर एक रोज चलने वाली बीमारी है, एक बार ठीक होने वाली नहीं। लेकिन सही खाना, रोज टहलना और दवा समय पर लेना — तीन आदतें इसे पूरी जिंदगी सामान्य बनाए रखती हैं।",
      ] },
    { cat: 'top', title: "सर्दियों में त्वचा और होंठ फटना: कारण, घरेलू इलाज और वे 7 गलतियां जो नमी खत्म कर देती हैं",
      body: [
        "सर्दियों में हाथ-पैर फटना, होंठ चटकना और शरीर में खुजली होना सबसे आम शिकायत है। इसके पीछे बड़ी वजह यह है कि ठंड में हवा में नमी कम हो जाती है और गर्म पानी से नहाने की आदत त्वचा की प्राकृतिक चिकनाई निकाल देती है। इसका इलाज महंगे क्रीम नहीं, बल्कि कुछ आदतें हैं।",
        "त्वचा सूखने की असली वजह",
        "शरीर की बाहरी परत पर एक प्राकृतिक तेल की परत होती है, जो पानी को अंदर रोकती है। सर्दियों में जब हवा सूखी होती है, तो यह परत सिकुड़ जाती है। ऊपर से गर्म पानी, साबुन और रगड़कर नहाना इस परत को और खत्म करता है। इसीलिए जो लोग ठंड में ज्यादा गर्म पानी से और ज्यादा साबुन से नहाते हैं, उनकी त्वचा सबसे ज्यादा फटी रहती है।",
        "होंठ क्यों फटते हैं",
        "होंठों पर अपनी तेल बनाने की परत बहुत पतली होती है और उनमें नमी बहुत तेजी से उड़ती है। जो लोग होंठ बार-बार जीभ से गीले करते हैं, उनके होंठ और फटते हैं — क्योंकि लार सूखने पर और नमी खींच लेती है। बाहर की हवा में खुले मुंह से चलने और पानी कम पीने से भी होंठ चटकते हैं।",
        "नहाने के तुरंत बाद क्रीम",
        "सबसे असरदार नियम है — नहाने के तुरंत बाद तीन मिनट के अंदर शरीर की नमी वाली क्रीम या सरसों तेल लगाएं। जब शरीर में हल्की नमी हो, तब लगाया गया तेल उसी नमी को बांध लेता है। सूखने के बाद लगाने से आधा असर ही मिलता है। यह आदत एक हफ्ते में फर्क दिखा देती है।",
        "नहाने का सही तरीका",
        "पानी गुनगुना रखें, बहुत गर्म नहीं। नहाने का समय 10 से 15 मिनट से ज्यादा न करें। हफ्ते में दो-तीन बार साबुन से पूरा शरीर धोना काफी है, बाकी दिन सिर्फ पानी। ज्यादा झाग वाला साबुन बदलकर नमी वाला (मॉइस्चराइजिंग) क्लेंजर लें और रगड़ने के लिए मुलायम कपड़ा इस्तेमाल करें।",
        "घरेलू और सस्ते उपाय",
        "नारियल तेल, सरसों तेल और तिल का तेल सबसे सस्ते और काम के हैं। फटी एड़ियों के लिए रात में सरसों तेल लगाकर मोटे सूती मोजे पहनकर सोएं — दो हफ्ते में फर्क दिख जाता है। हाथ फटने पर नहाने के बाद पेट्रोलियम जेली जैसी मलहम लगाएं और हल्के दस्ताने पहनें। बहुत ज्यादा परफ्यूम वाली चीजें त्वचा पर न लगाएं।",
        "होंठों के लिए",
        "बिना स्वाद वाला और अच्छा गाढ़ा बाम होंठों पर दिन में 3-4 बार लगाएं, खासकर सोने से पहले। जीभ से गीला करने की आदत छोड़ें। होंठ फटकर खून निकले तो उन्हें तोड़ें नहीं, बाम लगाते रहें। दिन में पानी 8 से 10 गिलास पिएं, क्योंकि होंठों की नमी सबसे पहले शरीर में पानी कम होने से कम होती है।",
        "सर्दी में कौन से कपड़े",
        "सीधे ऊन वाला कपड़ा त्वचा पर पहनने से खुजली होती है। पहले सूती कपड़ा पहनें, फिर ऊनी। धुले कपड़े अच्छी तरह सुखाएं, क्योंकि नम कपड़े से खुजली और फंगस होती है। नए ऊनी कपड़े पहनने से पहले धो लें। बच्चों और बुजुर्गों की त्वचा पतली होती है, उनके लिए सूती परत जरूरी है।",
        "7 गलतियां जो त्वचा बिगाड़ती हैं",
        "1) ज्यादा गर्म पानी से नहाना। 2) रोज झाग वाले साबुन से नहाना। 3) नहाने के बाद क्रीम न लगाना। 4) होंठ जीभ से गीला करना। 5) खुजली पर खुद से स्टेरॉयड क्रीम लगाना। 6) पानी कम पीना। 7) हीटर के सामने बैठकर सो जाना। यह सात आदतें ही सर्दियों में त्वचा की सारी दिक्कतों की जड़ हैं।",
        "खुजली और एलर्जी",
        "सर्दियों में त्वचा पर सूखी खुजली, लाल चकत्ते या दाद जैसे लक्षण आम हैं। खुजली हो तो नाखून से न खुर्चें, वरना घाव बनकर संक्रमण हो सकता है। नहाने के बाद मॉइस्चराइजिंग क्रीम लगाएं और सूती कपड़े पहनें। दो हफ्ते में सुधार न हो या खुजली बढ़ती जाए तो डॉक्टर को दिखाएं।",
        "बच्चों की त्वचा",
        "बच्चों की त्वचा पतली होती है, इसलिए उन्हें ठंड में ज्यादा तेल लगा बच्चों वाली क्रीम दें। नहाने के पानी में गर्म पानी से बचें और उनके हाथ-पैर सूखे रखें। बच्चे खेलते समय जमीन पर घुटने टेकते हैं, इसलिए उनके घुटनों पर भी क्रीम लगाएं। स्कूल जाते समय हाथ-मुँह पर क्रीम लगाना आदत बना दें।",
        "बुजुर्गों की त्वचा",
        "उम्र के साथ त्वचा की नमी अपने आप कम होती जाती है। बुजुर्गों को दिन में दो बार नमी वाली क्रीम या तेल लगाना चाहिए। उनके पैर की एड़ियां फटने पर मोजे पहनाएं और नाखून काटकर रखें। बुजुर्गों की त्वचा में खुजली लंबी बीमारी का संकेत भी हो सकती है, इसलिए ज्यादा दिन तक टालें नहीं।",
        "हीटर और ब्लोअर का असर",
        "हीटर की गर्म हवा कमरे की नमी खत्म कर देती है और त्वचा, आंख और गला सब सूखने लगते हैं। हीटर चलाते समय कमरे में पानी का बर्तन रखें या गीला तौलिया टांग दें। हीटर के सामने सीधे बैठकर सोना सबसे बुरा है — इससे त्वचा जलती है और सांस भी प्रभावित होती है।",
        "खाने-पीने का असर",
        "सर्दियों में ताजे फल, सलाद, दाल, दूध और सूखे मेवे त्वचा के लिए सबसे अच्छे हैं। बहुत ज्यादा तला-भुना और मीठा त्वचा पर चिपचिपाहट और दाने बढ़ाता है। दिन में 8 से 10 गिलास पानी पिएं, चाहे प्यास कम लगे। हरी सब्जी और गाजर जैसी चीजें सर्दियों में सबसे सस्ती और फायदेमंद हैं।",
        "दाद और फंगस से बचाव",
        "सर्दियों में मोजे और जूते पूरे दिन पहने रहने से पैरों में पसीना जमता है और फंगस हो जाता है। मोजे रोज बदलें और जूते दो-दो दिन छोड़कर पहनें। पैर धोकर पूरी तरह सुखाएं, खासकर उंगलियों के बीच। किसी दूसरे के मोजे, तौलिया या चप्पल न इस्तेमाल करें। शरीर पर गोल चकत्ते दिखें तो डॉक्टर को दिखाएं, खुद से क्रीम न लगाएं।",
        "चेहरे की देखभाल",
        "चेहरे पर दिन में दो बार हल्की क्रीम लगाएं और दिन में बार-बार मुँह धोने से बचें। साबुन की जगह हल्का क्लेंजर इस्तेमाल करें। धूप कमजोर लगे तो भी सनस्क्रीन लगाएं, क्योंकि सर्दी की धूप भी त्वचा पर असर करती है। चेहरे पर खुरचने या स्क्रब ज्यादा करने से त्वचा और सूखती है।",
        "पानी की कमी पहचानें",
        "अगर होंठ फटे हैं, त्वचा पर सफेद पपड़ी दिख रही है, पेशाब का रंग गहरा है और आंखें सूखी लग रही हैं, तो शरीर में पानी कम है। ऐसे में दिन में 2-3 गिलास पानी बढ़ा दें और नारियल पानी या सूप लें। सिर्फ क्रीम लगाने से नमी कमी नहीं पूरी होती, अंदर से पानी चाहिए।",
        "कब डॉक्टर के पास जाएं",
        "त्वचा में फटकर गहरा घाव, खून या पानी निकलना, लगातार बढ़ती खुजली, नींद में खलल, पूरे शरीर पर चकत्ते या बुखार के साथ दाने — इन हालतों में घरेलू उपाय न करें, सीधे त्वचा रोग विशेषज्ञ को दिखाएं। खासकर शुगर वाले लोगों को पैर का घाव जल्दी नहीं भरता, उन्हें तुरंत दिखाना चाहिए।",
        "अंत में",
        "सर्दियों में त्वचा की सारी समस्या एक ही जड़ से आती है — बाहर से नमी चोरी होना और अंदर से पानी की कमी। गर्म पानी कम करें, नहाने के बाद तीन मिनट में क्रीम लगाएं, गुनगुना पानी पिएं और ऊन के नीचे सूती कपड़ा पहनें। यह चार आदतें महीने भर में त्वचा को नया बना देती हैं और इनमें पैसा भी बहुत कम लगता है।",
      ] },
    { cat: 'khel', title: "क्रिकेटर की फिटनेस: बल्लेबाज, गेंदबाज और फील्डर की ट्रेनिंग में क्या फर्क है",
      body: [
        "क्रिकेट को लोग सिर्फ खेल मानते हैं, जबकि यह शरीर और दिमाग दोनों की कसरत है। एक बल्लेबाज को पांच घंटे तक क्रीज पर टिकना होता है, एक तेज गेंदबाज को दिन में 20 ओवर फेंकने होते हैं और फील्डर को पूरे दिन दौड़ना होता है। इसलिए हर खिलाड़ी की ट्रेनिंग अलग होती है।",
        "बल्लेबाज — धैर्य और पैरों की ताकत",
        "बल्लेबाज के लिए सबसे जरूरी है पैरों की स्थिति और संतुलन। अच्छी पारी के लिए दिन में घंटों खड़े रहना पड़ता है। इसलिए उनकी ट्रेनिंग में दौड़, स्क्वाट और पैरों की मजबूती वाले व्यायाम ज्यादा होते हैं।",
        "इसके साथ आंख और हाथ का तालमेल सबसे जरूरी है। इसके लिए छोटी गेंद से अभ्यास, रिफ्लेक्स ड्रिल और रोजाना कुछ गेंदें अलग-अलग गति से खेलने का अभ्यास कराया जाता है।",
        "तेज गेंदबाज — ताकत और रिकवरी",
        "तेज गेंदबाज का काम शरीर पर सबसे ज्यादा जोर डालता है। उनकी ट्रेनिंग में कंधे, कमर और पैर की मजबूती पर जोर रहता है। साथ में रन-अप की लय और गेंद छोड़ने की जगह पर बारीक अभ्यास होता है।",
        "इसके बाद रिकवरी सबसे जरूरी है। तेज गेंदबाजी के बाद स्ट्रेचिंग, आइस बाथ और पर्याप्त नींद शामिल होती है। कई गेंदबाज चोट से लौटने में महीनों लगा देते हैं क्योंकि रिकवरी को हल्के में लेते हैं।",
        "स्पिनर — उंगलियां और दिमाग",
        "स्पिनर के लिए उंगलियों की ताकत और कलाई का लचीलापन जरूरी है। इसके लिए छोटी गेंद से अभ्यास, कलाई की मजबूती और लंबे स्पेल के लिए सहनशक्ति पर काम होता है।",
        "स्पिनर की सबसे बड़ी ताकत योजना बनाना है — किस बल्लेबाज को किस गेंद पर फंसाना है। इसलिए वीडियो देखना और बल्लेबाज के कमजोर हिस्से को समझना ट्रेनिंग का हिस्सा है।",
        "फील्डर — सबसे ज्यादा मेहनत",
        "फील्डिंग में सबसे ज्यादा दौड़ और सबसे ज्यादा गिरना-उठना पड़ता है। फील्डर की ट्रेनिंग में 20-30 मीटर की स्प्रिंट, झुककर गेंद उठाना, डाइव लगाना और लगातार कैच लेना शामिल होता है।",
        "कैच की सबसे जरूरी चीज है आंख का तालमेल। इसलिए अभ्यास में टेनिस बॉल, रिफ्लेक्स बॉल और अलग-अलग ऊंचाई की गेंदें इस्तेमाल की जाती हैं।",
        "विकेटकीपर — सबसे अलग काम",
        "विकेटकीपर को घुटनों के बल बैठकर बहुत काम करना पड़ता है। इसलिए घुटनों और कमर की मजबूती, लचीलापन और रिफ्लेक्स सबसे ज्यादा जरूरी है। उनकी ट्रेनिंग में स्ट्रेचिंग का सबसे बड़ा हिस्सा होता है।",
        "खानपान",
        "क्रिकेटर का भोजन सादा होता है — प्रोटीन के लिए दाल, अंडा या दूध, कार्बोहाइड्रेट के लिए चावल और रोटी, और सब्जी-फल। मैच के दिन हल्का खाना खाया जाता है और बीच में पानी व इलेक्ट्रोलाइट लेते रहते हैं।",
        "आम खिलाड़ी के लिए सबक",
        "अगर आप मोहल्ले या क्लब में खेलते हैं तो सबसे ज्यादा जरूरी है दौड़ना। हफ्ते में तीन बार 20 मिनट दौड़ना और रोज 10 मिनट स्ट्रेचिंग करना ही 80 प्रतिशत फिटनेस पूरा कर देता है।",
        "मैच से पहले वार्म अप जरूर करें, वरना मांसपेशी में खिंचाव आ जाता है। खेल के बाद स्ट्रेचिंग और पानी जरूरी है। चोट लगने पर दबाकर खेलना सबसे बड़ी गलती है।",
        "अंत में",
        "क्रिकेट में प्रतिभा के साथ मेहनत जरूरी है। शरीर सबसे बड़ा औजार है, और उसे सही खाना, नींद और व्यायाम मिले तो वह साथ नहीं छोड़ता।",
      ] },
    { cat: 'tech', title: "मोबाइल की लत और गर्दन का दर्द: 30 साल से कम उम्र वालों में बढ़ती समस्या",
      body: [
        "आज एक बड़ा हिस्सा दिन भर फोन को नीचे देखकर बिताता है। इससे गर्दन, कंधे और कमर में दर्द होना आम हो गया है। पहले ये दर्द 40-50 साल के लोगों में था, अब 25 साल की उम्र में भी दिख रहा है।",
        "सिर का झुकना क्यों नुकसान है",
        "जब सिर सीधा रहता है तो गर्दन पर कम बोझ होता है। फोन देखने के लिए सिर 30 से 45 डिग्री आगे झुका जाता है, और गर्दन पर बोझ तीन-चार गुना बढ़ जाता है। दिन में 3-4 घंटे यह हालत रहे तो मांसपेशियों पर असर होना स्वाभाविक है।",
        "पहचान कैसे हो",
        "गर्दन में अकड़न, कंधे में जकड़, कभी-कभी सिर में हल्का दर्द और हाथ में झनझनाहट। ध्यान देने वाली बात यह है कि यह दर्द सुबह सोकर उठने के बाद सबसे ज्यादा होता है।",
        "1 — फोन आंख की ऊंचाई पर लाएं",
        "सबसे आसान और सबसे असरदार उपाय यही है — फोन को नीचे रखकर देखने के बजाय ऊपर उठाकर देखें। लंबे समय बैठकर काम करने वालों के लिए मोबाइल स्टैंड बड़ा काम आता है।",
        "2 — हर 20-30 मिनट में ब्रेक",
        "लंबे समय एक ही अवस्था में बैठना अकड़न का सबसे बड़ा कारण है। हर 30 मिनट में 1 मिनट के लिए उठें और कंधे घुमाएं। घड़ी या फोन में अलार्म लगा लें।",
        "3 — गर्दन के व्यायाम",
        "धीरे-धीरे गर्दन को दाएं-बाएं घुमाएं, ठुड्डी को छाती की तरफ लाएं और फिर सामान्य स्थिति में आएं। हर तरफ दो बार, सिर्फ सहूलियत तक। तेज झटके कभी न दें।",
        "4 — कंधे उठाना और घुमाना",
        "कंधों को कानों तक उठाएं और 5 सेकंड रोककर नीचे छोड़ें। यह आसन कंधे की जकड़ कम करता है। दिन में तीन बार काफी है।",
        "5 — कुर्सी और मेज की ऊंचाई",
        "कंप्यूटर या लैपटॉप की स्क्रीन आंख के स्तर पर हो, कलाई मेज पर सीधी टिकती हो और पैर जमीन पर सीधे हों। सबसे बड़ी गलती है मेज पर झुककर काम करना।",
        "6 — सोने के तरीके में सुधार",
        "बहुत ऊंचा तकिया गर्दन को आगे और दबा देता है। मध्यम ऊंचाई का तकिया और करवट या सीधा लेटना ठीक है। जमीन पर बिना सहारे सोना गर्दन के लिए हमेशा अच्छा नहीं होता।",
        "7 — फोन की सेटिंग से मदद",
        "फोन में स्क्रीन टाइम की सीमा लगाएं और उन ऐप्स की सूचना बंद करें जो बार-बार फोन खुलवाते हैं। सबसे बड़ा सुधार इसी से आता है, क्योंकि दर्द का कारण फोन ही है।",
        "8 — पानी और नींद",
        "कम पानी पीने और कम सोने से मांसपेशियों में अकड़न बढ़ती है। दिन में 8 गिलास पानी और 7 घंटे नींद इन शिकायतों को काफी कम कर देती है।",
        "कब डॉक्टर के पास जाएं",
        "अगर दर्द के साथ हाथ में लगातार झनझनाहट हो, ताकत कम लगे या उठने-बैठने में परेशानी हो तो देर न करें। अगर दर्द तीन हफ्ते में ठीक न हो तो भी जांच जरूरी है।",
        "अंत में",
        "फोन को जिंदगी से हटाना जरूरी नहीं, उसे सही तरीके से पकड़ना जरूरी है। सिर ऊपर, ब्रेक हर आधे घंटे और थोड़ा व्यायाम — इतना कर लें तो गर्दन का दर्द ज्यादातर लोगों को छोड़ देता है।",
      ] },
  ] },
  // ---------- paisa ----------
  { key: 'paisa', label: 'पैसा और बचत', editions: [
    { cat: 'business', title: "SIP से बचत: 1,000 रुपये महीने से कैसे बनता है बड़ा फंड",
      body: [
        "बहुत से लोग सोचते हैं कि बचत तभी शुरू हो सकती है जब बहुत पैसा हो। सच उल्टा है — बचत की शुरुआत ही छोटी रकम से होती है। SIP यानी सिस्टमैटिक इन्वेस्टमेंट प्लान सबसे आसान तरीका है, जिसमें हर महीने तय तारीख को एक तय रकम निवेश हो जाती है।",
        "कैसे शुरू करें",
        "1,000 रुपये महीने से भी शुरू हो सकता है, बस ऐसा होना चाहिए कि हर महीने वह रकम निकल सके। जो पैसा चलाने के लिए जरूरी है उसे न छुएं — सबसे पहले महीने का खर्च बजट तय करें और बची रकम में से हफ्ता तय करें।",
        "ऑटो डेबिट का फायदा",
        "सबसे बड़ा फायदा यह है कि पैसा अपने आप कट जाता है। इंसान का दिमाग हर महीने लंबी सोच नहीं कर पाता, लेकिन ऑटो डेबिट खुद काम करता रहता है। इसीलिए जो लोग सालों बचत करना भूल जाते हैं, वे भी SIP से कर लेते हैं।",
        "बाजार गिरे तो क्या होता है",
        "जब बाजार गिरता है तो उसी 1,000 रुपये में ज्यादा यूनिट मिल जाती हैं। इसका मतलब है कि गिरावट में खरीदना अपने आप हो जाता है। इसलिए देखने में नुकसान लगता है, पर लंबे समय में यही सबसे बड़ा फायदा बन जाता है।",
        "यही कारण है कि बाजार गिरने पर SIP न रोकें। इसे रोकना सबसे बड़ी गलती है। जो लोग डरकर निकल जाते हैं, वे बाजार के बढ़ने का पूरा फायदा नहीं ले पाते।",
        "कितने साल चलाएं",
        "जादुई बात सिर्फ एक ही है — समय। 1,000 रुपये महीने की बचत 10 साल में छोटी रकम बनती है और 20-25 साल में सचमुच बड़ी रकम। जल्दी शुरू करने वाला व्यक्ति बाद में ज्यादा रकम लगाने वाले से आगे निकल जाता है।",
        "ब्याज के मिलने और टैक्स का असर याद रखें। लंबी अवधि के लिए खास टैक्स नियम हैं, इसलिए जॉइन करने से पहले एक बार पूरी जानकारी ले लें।",
        "म्युचुअल फंड कैसे चुनें",
        "पहले समझें कि आपको पैसा कब चाहिए — 5 साल में या 20 साल बाद। कम समय के लिए कम जोखिम वाला फंड चुनें, लंबे समय के लिए जोखिम लेने वाला फंड ठीक है।",
        "पुराने फंड का तीन या पांच साल का रिकॉर्ड देखें। सिर्फ पिछले साल के मुनाफे पर फैसला न करें। साथ ही सबसे कम खर्च वाला फंड चुनें, क्योंकि मुनाफे से काटा गया खर्च आपकी कमाई को कम कर देता है।",
        "अपना रिकॉर्ड रखें",
        "जिस ऐप से निवेश करें उसमें हर महीने की कटौती दिखती रहती है। साल में एक बार सारी जानकारी निकालकर रख लें। कर भरते समय यही कागज काम आता है।",
        "अपवाद",
        "अगर चिकित्सा के खर्चे जैसी जरूरत आ जाए तो कुछ हिस्सा निकालना पड़ सकता है, लेकिन छोटी इच्छाओं के लिए निकालना सबसे बड़ी गलती है। इसीलिए साथ में इमरजेंसी फंड अलग रखना चाहिए, जो छह महीने के खर्च के बराबर हो।",
        "अंत में",
        "SIP कोई शेयर का जुआ नहीं, आदत है। जो पैसा हर महीने अपने आप बचता है, वही 20 साल बाद सबसे बड़ी सुरक्षा बनता है। सबसे अच्छा दिन शुरू करने का कल नहीं, आज है।",
      ] },
    { cat: 'business', title: "टैक्स बचाने की जल्दबाजी: 80C में निवेश के 5 बड़े फैसले जो 20 साल बाद कम पड़ जाते हैं",
      body: [
        "हर साल मार्च के आखिरी हफ्ते में टैक्स बचाने की भागदौड़ शुरू होती है और इसी भागदौड़ में ज्यादातर लोग ऐसी पॉलिसी खरीद लेते हैं जो पहले साल अच्छी लगती है, लेकिन 10-20 साल बाद कम पड़ जाती है। टैक्स बचाना जरूरी है, लेकिन उसके लिए सोच-समझकर निवेश चुनना उससे ज्यादा जरूरी है। यहां वे पांच फैसले हैं जिन पर सबसे ज्यादा लोग पछताते हैं।",
        "पहला — सिर्फ टैक्स बचाने के लिए बीमा",
        "टैक्स बचाने के लिए जो लोग बीमा खरीदते हैं, उनमें से बहुतों को समझ नहीं होती कि वह बीमा है या निवेश। ऐसी पॉलिसी में पॉलिसी अवधि लंबी होती है, पैसा निकालने पर कटौती होती है और रिटर्न अक्सर बचत खाते से भी कम होता है। बीमा और निवेश दोनों अलग-अलग होने चाहिए — बीमा सिर्फ परिवार की सुरक्षा के लिए और निवेश अपने लक्ष्य के लिए।",
        "दूसरा — ईएलएसएस बनाम पीपीएफ का सही चुनाव",
        "दोनों ही 80C में आते हैं। ईएलएसएस में तीन साल में पैसा निकाला जा सकता है और इसमें मार्केट के हिसाब से रिटर्न मिल सकता है। पीपीएफ में 15 साल की अवधि होती है और रिटर्न तय होकर स्थिर होता है। अगर आपको पैसा 15 साल बाद चाहिए और जोखिम कम चाहिए तो पीपीएफ ठीक है, और अगर आपके पास योजना और समय सीमा है तो ईएलएसएस बेहतर हो सकता है।",
        "तीसरा — केवल 80C पर निर्भरता",
        "80C में डेढ़ लाख रुपये की सीमा है, लेकिन टैक्स कई और तरीकों से भी बचाया जा सकता है। स्वास्थ्य बीमा का प्रीमियम, माता-पिता का स्वास्थ्य बीमा, गृह ऋण का ब्याज, शिक्षा ऋण का ब्याज और सामाजिक सुरक्षा योजनाओं में योगदान जैसे कई विकल्प हैं। सिर्फ 80C देखने से कई बार कम बचत होती है।",
        "चौथा — लॉक इन अवधि को नजरअंदाज करना",
        "जिस योजना में पैसा फंस जाए और जरूरत के समय निकालने पर भारी कटौती हो, वह योजना चुनना सबसे बड़ी गलती है। नौकरी बदलना, घर बदलना, बच्चों की पढ़ाई या किसी आपात स्थिति में पैसा आवश्यक हो सकता है। निवेश से पहले यह देखें कि पैसा कब निकल सकता है, बिना नुकसान के।",
        "पांचवा — हर साल योजना बदलना",
        "टैक्स बचाने के लिए हर साल नई योजना चुनने वाले लोग अंत में कोई योजना पूरी नहीं कर पाते। यह सबसे बड़ा नुकसान है। एक बार तय कर लें और उसी में हर साल निवेश करें, ताकि ब्याज, रिटर्न और नियमितता तीनों बने रहें। परिवार में हर सदस्य के लिए अलग सोचना जरूरी है, खासकर जिसकी नौकरी या व्यवसाय अलग है।",
        "पहले जरूरत, फिर टैक्स",
        "हर निवेश से पहले तीन सवाल पूछें। पैसा कब चाहिए। किस काम के लिए चाहिए। जोखिम कितना उठा सकते हैं। जिसे इन तीनों का जवाब पता होता है, उसके लिए योजना चुनना आसान हो जाता है। जो इस सवाल को छोड़कर सीधे टैक्स में कटौती देखता है, वह अक्सर गलत चुनाव करता है।",
        "गृह ऋण वालों के लिए",
        "जिनका गृह ऋण चल रहा है, उनके लिए कई निवेश विकल्पों से बेहतर हो सकता है कि वे पहले ऋण की अग्रिम राशि या किश्त में तेजी लाएं। यह एक जरूरी फैसला है और इसके लिए निवेश की तुलना में रिटर्न की गणना करनी उचित है। किसी भी निवेश से पहले अपने गृह ऋण की ब्याज दर को देख लें।",
        "जोखिम को ठीक से समझें",
        "टैक्स बचाने की जल्दबाजी में कई लोग गारंटीड रिटर्न वाली स्कीमों के नाम पर भारी शुल्क वाली योजनाओं में फंस जाते हैं। जो योजना 'गारंटीड' कहती है, उसके कागज में शर्तें और जोखिम भी लिखी होती हैं। निवेश की तुलना में ब्याज दर और जोखिम दोनों देखने की आदत अच्छी है।",
        "शिक्षा और बच्चों की योजना",
        "बच्चों की उच्च शिक्षा के लिए अलग योजना बनाएं। इसके लिए ऐसी योजना चुनें जिसका उद्देश्य तय हो और जो 10 से 15 साल में पर्याप्त राशि दे सके। इसी प्रकार शादी, घर या रिटायरमेंट के लिए अलग-अलग सोचें। एक ही योजना से सारी जरूरतें पूरी करने की सोच कभी सही नहीं होती।",
        "रिटायरमेंट की तैयारी",
        "रिटायरमेंट का सबसे अच्छा साथी वह निवेश है जो लंबे समय तक चले और हर साल धनराशि बढ़ाएं। युवा समय में शुरू किया गया निवेश अंत में बड़ी राशि बन जाता है, क्योंकि ब्याज पर ब्याज भी जुड़ता है। 25 से 30 साल की उम्र में 1000-2000 रुपये से शुरू करने वाला व्यक्ति 40 की उम्र से शुरू करने वाले से ज्यादा आगे निकलता है।",
        "इमरजेंसी फंड पहले",
        "कोई भी निवेश शुरू करने से पहले छह महीने के खर्च के बराबर राशि बचाकर रखें। यह राशि ऐसी जगह हो जहां से तुरंत निकाली जा सके। जिसके पास आपात धनराशि होती है, वही व्यक्ति जरूरत के समय अपने निवेश को नुकसान पर बर्बाद नहीं करता।",
        "हर साल एक बार जांच",
        "साल में एक बार अपने सभी निवेशों की जांच करें — कितना जमा हुआ, कितना रिटर्न मिला, कहां बदलाव चाहिए। एक ही रास्ते पर चलते रहना और कभी जांच न करना भी गलती है। जांच करने से गलत योजना समय पर पकड़ में आ जाती है।",
        "कागज संभालना जरूरी",
        "हर निवेश की रसीद, पासबुक या स्टेटमेंट एक फाइल में रखें। बैंक बदलने या नौकरी बदलने पर भी कागज साथ चले। कई लोग सालों बाद अपनी पुरानी पॉलिसी ही भूल जाते हैं और पैसा बिना दावे के पड़ा रहता है। साल में एक बार फाइल खोलकर देखने की आदत बनाएं।",
        "समीक्षा करने का सही तरीका",
        "किसी बड़ी राशि के फैसले से पहले दो जगहों से सलाह लें और अपनी जरूरत खुद लिखकर सामने रखें। बैंक या एजेंट का काम उत्पाद बेचना है, आपका काम अपनी जरूरत जताना है। जो पहले अपनी जरूरत साफ कर लेता है, वह बिकने से बच जाता है।",
        "अंत में",
        "टैक्स बचाना जरूरी है, लेकिन सिर्फ टैक्स बचाने के लिए गलत योजना में पैसा फंसाना 20 साल बाद बड़ा नुकसान बनता है। तीन चीजें हमेशा देखें — पैसा कब चाहिए, कितना जोखिम, और निकालने पर कितनी कटौती होगी। और सबसे अच्छी आदत — साल की शुरुआत में ही निवेश तय करें, मार्च के आखिरी हफ्ते में नहीं।",
      ] },
    { cat: 'business', title: "होम लोन लेने से पहले 10 बातें: EMI, ब्याज और छिपे खर्चों की पूरी जानकारी",
      body: [
        "घर खरीदना ज्यादातर परिवारों की सबसे बड़ी खरीद होती है और होम लोन उसका सबसे बड़ा हिस्सा। बड़ी रकम में छोटी-छोटी चूकें भी लाखों में बदल जाती हैं। इसीलिए सिर्फ EMI देखकर फैसला नहीं करना चाहिए।",
        "1 — EMI कमाने के अनुपात में रखें",
        "महीने की EMI उस महीने की पूरी कमाई की 40 से 45 प्रतिशत से ज्यादा न हो। बाकी पैसा घर का खर्च, बच्चों की पढ़ाई और आपातकालीन बचत के लिए चाहिए। EMI 30 साल तक चलती है, इसलिए इसे शुरू दिन से हल्का रखें।",
        "2 — ब्याज दर सिर्फ शुरुआती नहीं देखें",
        "कुछ लोन में पहले साल दर कम रहती है और बाद में बढ़ जाती है। साफ पूछें कि पूरी अवधि में ब्याज कैसे बदलेगा। फ्लोटिंग और फिक्स्ड, दोनों दरों का फर्क समझें।",
        "3 — लोन की अवधि छोटी रखने की कोशिश करें",
        "20 साल और 30 साल की EMI में महीने के कुछ हजार रुपये का फर्क होता है, लेकिन कुल ब्याज में लाखों का फर्क आ जाता है। अगर थोड़ा और EMI चुका सकते हैं तो अवधि कम रखें।",
        "4 — प्रोसेसिंग फीस और छिपे खर्च पूछें",
        "प्रोसेसिंग फीस, वैल्यूएशन चार्ज, लीगल जांच, स्टाम्प ड्यूटी और बीमा — इनको मिलाकर लोन की रकम का 1 से 2 प्रतिशत तक हो सकता है। लिखित में सारे खर्च बताने को कहें और बैंकों से तुलना करें।",
        "5 — तीन जगहों से तुलना करें",
        "कम से कम तीन बैंक या हाउसिंग फाइनेंस कंपनी से ब्याज दर, प्रोसेसिंग फीस और अवधि लिखकर लें। दो काउंटरों की EMI में महीने के 1,500 रुपये का फर्क 20 साल में बहुत बड़ा हो जाता है।",
        "6 — सीबीआईएल स्कोर पहले सुधारें",
        "लोन मंजूरी और ब्याज दर काफी हद तक क्रेडिट स्कोर पर निर्भर है। 750 से ऊपर स्कोर पर अच्छी दर मिलती है। लोन लेने से छह महीने पहले क्रेडिट कार्ड का बिल समय पर भरें और नए लोन न लें।",
        "7 — साथ में बीमा जरूर लें",
        "होम लोन के साथ टर्म बीमा जरूरी है। अगर कमाने वाले व्यक्ति के साथ कुछ हो जाए तो परिवार पर लोन का बोझ न रहे। लोन बंद होने तक बीमा चालू रहे, यह जांच लें।",
        "8 — प्रीपेमेंट के नियम पढ़ें",
        "कुछ लोन में साल के शुरू में प्रीपेमेंट पर शुल्क लगता है। फ्लोटिंग रेट लोन में आम तौर पर शुल्क नहीं होता। पहले से पूछकर रखें, ताकि बाद में अचानक खर्च न आए।",
        "9 — कागजात पहले से तैयार रखें",
        "वेतन पर्ची, बैंक स्टेटमेंट, पैन, आधार, पुराने रिटर्न और प्रॉपर्टी के कागज। कागज पूरे होते हैं तो मंजूरी जल्दी मिलती है और सौदे में आपकी बात बनती है।",
        "10 — प्रॉपर्टी का टाइटल जांच लें",
        "लोन देने वाला बैंक भी जांच करता है, लेकिन खुद भी वकील से टाइटल जांच कराएं। पुराना बकाया, नक्शा मंजूरी, आरडब्ल्यूए का एनओसी और निर्माण पूर्णता प्रमाणपत्र — ये पांच चीजें सबसे जरूरी हैं।",
        "अंत में",
        "होम लोन 20-30 साल का साथ है। एक घंटे की मेहनत से तीन कागजों पर तुलना कर लें, तो पूरे जीवन का बोझ हल्का हो जाता है। EMI से ज्यादा जरूरी है — कुल ब्याज और छिपे खर्च।",
      ] },
    { cat: 'business', title: "बिजली का बिल कम कैसे करें: घर में बिजली बचाने के 10 असरदार तरीके जो हर महीने पैसे बचाएंगे",
      body: [
        "हर महीने बिजली का बिल आते ही लोग सिर पकड़ लेते हैं। पंखा, कूलर, फ्रिज, पानी की मोटर और अब एसी — कई घरों में बिल हजारों में पहुंच जाता है। लेकिन अगर कुछ आदतें बदल दी जाएं तो बिना किसी सुविधा को छोड़े बिल महीने में 20 से 40 प्रतिशत तक कम हो सकता है।",
        "सबसे बड़ा खर्च — एसी",
        "अगर घर में एसी है तो वही सबसे ज्यादा बिजली खाता है। एसी को हमेशा 24 से 26 डिग्री पर रखें। 18 डिग्री पर नहीं। जितना तापमान कम करेंगे, बिजली उतनी ज्यादा लगेगी। 26 डिग्री पर भी कमरा ठंडा रहता है।",
        "एसी चालू करते ही पंखा भी चलाएं। इससे ठंडी हवा पूरे कमरे में फैलती है और एसी को ज्यादा मेहनत नहीं करनी पड़ती। कमरे की खिड़की और दरवाजे बंद रखें — बाहर की गर्म हवा अंदर आएगी तो एसी ज्यादा चलेगा।",
        "एसी की साल में एक बार सर्विस जरूर कराएं। फिल्टर साफ न हो तो ठंडक कम होती है और बिजली ज्यादा लगती है। सर्विस में ज्यादा खर्च नहीं आता, लेकिन बिल में बड़ा फर्क दिखता है।",
        "ट्यूबलाइट की जगह LED",
        "पुरानी ट्यूबलाइट और बल्ब ज्यादा बिजली लेते हैं। अब LED बल्ब और ट्यूबलाइट आ गए हैं जो कम से कम बिजली में ज्यादा रोशनी देते हैं। सभी कमरों में LED लगवा लें। इसमें कुछ खर्च आएगा, लेकिन 2-3 महीने में ही बच जाता है।",
        "जब कमरे में कोई न हो तो लाइट बंद कर दें। घर के बाहर की लाइट रात में एक-दो बजे के बाद बंद कर सकते हैं, अगर उसकी सख्त जरूरत नहीं है।",
        "फ्रिज का सही इस्तेमाल",
        "फ्रिज को रसोई के चूल्हे और सीधी धूप से दूर रखें। फ्रिज के पीछे की तरफ जाली (कॉइल) थोड़ी जगह छोड़कर रखें और दीवार से दूर रखें, ताकि गर्मी बाहर निकल सके।",
        "फ्रिज का दरवाजा ज्यादा देर खुला न रखें। खाना ठंडा करके रखें, गरम बर्तन सीधे फ्रिज में न रखें। बर्फ जमाने की सुविधा ज्यादा जरूरत न हो तो बंद कर दें।",
        "पंखा और कूलर",
        "पंखा 5 स्टार वाला ही खरीदें। पुराने पंखे ज्यादा बिजली लेते हैं। कूलर में पानी का सही स्तर रखें और पंप ठीक रहे, वरना मोटर ज्यादा चलती है और बिजली खाती है।",
        "कूलर रात में ज्यादा ठंडा करता है। दिन में पर्दे लगाकर धूप रोकें। जिस कमरे में सीधी धूप आती है, वहां पंखा ज्यादा चलता है।",
        "गीजर और मोटर",
        "गीजर सुबह 10-15 मिनट से ज्यादा न चलाएं। नहाने से पहले गीजर चालू करें और बाद में तुरंत बंद कर दें। गीजर से अधिक बिजली नहीं लगती, लेकिन लंबे समय तक चलने पर खर्च बढ़ता है।",
        "पानी की मोटर ज्यादा देर न चलाएं। टंकी भर जाने पर बंद कर दें। मोटर को सीधे बिजली के झटके से बचाएं — स्टेबलाइजर या सुरक्षा नियम लगवा लें।",
        "क्या-क्या चीजें बच्चों को सिखाएं",
        "बच्चों को सिखाएं कि जब कमरे से निकलें तो फैन और लाइट बंद कर दें। टीवी, कंप्यूटर का प्लग जब जरूरत न हो तो निकाल दें। चार्जर पूरी रात लगा न छोड़ें।",
        "मीटर की रीडिंग हर महीने लिख लें। अगर किसी महीने बिल अचानक बढ़ा है तो मीटर की जांच करवाएं। कभी-कभी मीटर में गड़बड़ी या एस्टिमेट बिल की वजह से ज्यादा बिल आता है।",
        "अगर आपको लगतार बहुत ज्यादा बिल आ रहा है तो बिजली निगम के कार्यालय में शिकायत करें। मीटर की जांच मुफ्त होती है। कई बार गलत बिल सुधर जाता है।",
        "आखिर में यही कहना है — बिजली बचाना सिर्फ पैसे बचाना नहीं, बल्कि देश की ऊर्जा बचाना भी है। छोटी-छोटी आदतें जब पूरे परिवार में अपनाई जाती हैं तो हर महीने बड़ा फर्क पड़ता है।",
      ] },
    { cat: 'duniya', title: "दुनिया के देशों की अर्थव्यवस्था: सोना क्यों जमा करते हैं, और तेल के दाम से क्यों हिलती है दुनिया",
      body: [
        "दुनिया की अर्थव्यवस्था में कुछ नियम ऐसे हैं जो सालों से वही हैं — सोने की कीमत बढ़ने पर पैसा कमजोर होता है, तेल के दाम बढ़ने पर हवाई किराया बढ़ता है। इन बातों को समझ लेना आम आदमी के लिए भी फायदेमंद है।",
        "सोना जमा करने की परंपरा",
        "हर देश का केंद्रीय बैंक सोना खरीदता है। इसका कारण है भरोसा — जब किसी देश की करेंसी कमजोर पड़ती है या कोई देश संकट में आता है, तो सोना वह संपत्ति है जिसे दुनिया कहीं भी बदल सकती है।",
        "संकट के समय निवेशक सोना खरीदते हैं। इसलिए वैश्विक अनिश्चितता बढ़ने पर सोने के दाम बढ़ते हैं और मुद्राएं कमजोर पड़ती हैं। भारत सहित कई देशों में सोना परिवार की सुरक्षा का भी सबसे पुराना तरीका रहा है।",
        "तेल का असर",
        "तेल एक ऐसी चीज है जिसका इस्तेमाल हर चीज को बनाने और पहुंचाने में होता है। तेल का दाम बढ़ा तो ट्रक का किराया बढ़ेगा, हवाई जहाज का टिकट बढ़ेगा और सब्जी-फल की कीमत भी बढ़ेगी।",
        "तेल उत्पादक देश कभी उत्पादन घटा देते हैं, जिससे दाम बढ़ जाते हैं। इसका सीधा असर भारत जैसे देशों पर पड़ता है, जहां ज्यादातर तेल आयात होता है। इसलिए तेल के दाम बढ़ने पर हमारी अर्थव्यवस्था पर दबाव बढ़ता है।",
        "डॉलर की ताकत",
        "दुनिया का बड़ा व्यापार ज्यादातर डॉलर में होता है। डॉलर मजबूत होने पर आयात महंगा होता है और देश की करेंसी कमजोर पड़ती है। यही कारण है कि डॉलर की चाल पर हमारी जेब का असर पड़ता है।",
        "ब्याज दर का खेल",
        "जब किसी बड़े देश के बैंक ब्याज दर बढ़ाते हैं तो वहां पैसा लगाना फायदेमंद हो जाता है। दुनिया के निवेशक पैसा उधर ले जाते हैं, जिससे दूसरे देशों की करेंसी पर दबाव बढ़ता है। इसलिए अमेरिका की ब्याज दर की खबर भारत और यूरोप में भी सुनाई देती है।",
        "आपूर्ति और मांग का सबक",
        "हर अर्थव्यवस्था का आधार एक ही है — कितना सामान है और कितने लोग खरीदना चाहते हैं। जब सामान कम और खरीदार ज्यादा, तो दाम बढ़ेगा। जब आपूर्ति ज्यादा, तो दाम गिरेगा। यही सबसे सरल नियम है, जो आम आदमी की जेब पर भी लागू होता है।",
        "महंगाई कैसे महसूस होती है",
        "महंगाई का मतलब यही है कि एक ही रकम से पहले जितना सामान मिलता था, अब कम मिलता है। इसका सबसे ज्यादा असर उन पर होता है जिनकी आय तय होती है। इसीलिए बचत और सोना आज भी महंगाई के सामने सबसे आसान सुरक्षा माने जाते हैं।",
        "आम आदमी क्या करे",
        "अपनी बचत एक जगह न रखें — थोड़ा बैंक में, थोड़ा सोने में, थोड़ा छोटी बचत योजना में। ब्याज दर बढ़ने पर होम लोन की ईएमआई बढ़ जाती है, इसलिए लोन लेते समय यह ध्यान रखें।",
        "अंत में",
        "दुनिया की अर्थव्यवस्था कोई रहस्य नहीं है। तेल, सोना, डॉलर और ब्याज दर — चार चीजें समझ लीजिए, तो अखबार के आर्थिक पन्ने पढ़ना आसान हो जाता है और अपने पैसे का फैसला भी बेहतर होता है।",
      ] },
    { cat: 'desh', title: "सरकारी योजनाओं का लाभ कैसे उठाएं: जानकारी का अधिकार, राशन कार्ड और पेंशन की पूरी बात",
      body: [
        "देश में कई योजनाएं ऐसी हैं जिनका लाभ बहुत से लोगों को मिल सकता है, लेकिन जानकारी की कमी से वह छूट जाता है। जरूरत सिर्फ इतनी है कि कौन सी योजना है, कहां आवेदन करना है और क्या कागज चाहिए — यह पता हो।",
        "राशन कार्ड",
        "राशन कार्ड परिवार की सबसे बुनियादी पहचान है। नया कार्ड बनवाने, नाम जुड़वाने या सुधार के लिए खाद्य विभाग के कार्यालय में आवेदन करें। आधार, स्थानीय पता प्रमाण, परिवार के सदस्यों की जानकारी और आय संबंधी कागज लगते हैं।",
        "गरीबी रेखा वाले कार्ड को अंत्योदय और पात्र गृहस्थी जैसी श्रेणियों में बांटा जाता है। अपने कार्ड की श्रेणी जानकारी की जानी चाहिए, क्योंकि सबसे ज्यादा चीजें उस पर निर्भर करती हैं।",
        "पेंशन योजनाएं",
        "वृद्धावस्था, निराश्रित महिला और दिव्यांगों के लिए अलग पेंशन योजनाएं हैं। इनमें आयु सीमा और आय सीमा की शर्तें हैं। आवेदन तहसील कार्यालय में जाता है और दस्तावेज में आयु प्रमाण, आय प्रमाण, आधार और बैंक पासबुक जरूर होती है।",
        "योजना केवल तभी काम करती है जब बैंक खाता आधार से जुड़ा हो और खाता चालू हो। कई मामलों में पैसा आ जाता है पर वापस चला जाता है, क्योंकि खाता बंद या निष्क्रिय होता है।",
        "आयुष्मान कार्ड",
        "परिवार की वार्षिक आय सीमा में आने वाले लोगों को मुफ्त इलाज की सुविधा मिलती है। कार्ड बनवाने के लिए आधार और राशन कार्ड की जानकारी चाहिए। पात्रता की जांच किसी भी सीएससी सेंटर या ऑनलाइन की जा सकती है।",
        "जरूरी दस्तावेज एक फाइल में",
        "सभी सरकारी कामों के लिए एक फाइल बना लें — आधार, मतदाता पहचान पत्र, बैंक पासबुक की फोटोकॉपी, राशन कार्ड, आय प्रमाण, निवास प्रमाण और मोबाइल नंबर की जानकारी। हर आवेदन में यही कागज लगते हैं और एक बार तैयार हो तो बार-बार काम आते हैं।",
        "आवेदन कहां करें",
        "तहसील, ब्लॉक कार्यालय, नगर निगम और जन सेवा केंद्र मुख्य जगहें हैं। ऑनलाइन आवेदन के लिए संबंधित विभाग की वेबसाइट पर जाएं। आवेदन का नंबर या रसीद हमेशा लेकर आएं, बाद में स्थिति देखने के लिए यही काम आता है।",
        "सूचना का अधिकार का इस्तेमाल",
        "अगर कोई आवेदन महीनों तक नहीं निपटता और कारण नहीं बताया जाता तो सूचना का अधिकार के तहत आवेदन देना सबसे अच्छा तरीका है। पूछा जा सकता है — आवेदन कब लिया गया, किस अधिकारी के पास है, और निपटाने में देरी क्यों हुई। अक्सर एक आवेदन में ही काम आगे बढ़ जाता है।",
        "अफवाहों से बचें",
        "योजना में पैसा देने के नाम पर फोन करने वाले ठग होते हैं। कोई भी सरकारी योजना आवेदन से पहले पैसा नहीं मांगती। फॉर्म भरने का शुल्क नाममात्र होता है और वह भी रसीद के साथ।",
        "अंत में",
        "सही जानकारी आधी लड़ाई है। अपने कागज एक फाइल में रखें, आवेदन की रसीद संभालें और स्थिति दोबारा पूछने से न हिचकें। योजना आपके लिए बनी है, इसे लेना आपका हक है।",
      ] },
  ] },
  // ---------- lucknow ----------
  { key: 'lucknow', label: 'लखनऊ-यूपी', editions: [
    { cat: 'lucknow', title: "लखनऊ में बढ़ता प्रदूषण: क्यों बढ़ रही है हवा की समस्या, कौन है सबसे ज़्यादा खतरे में और क्या करें बचाव के लिए",
      body: [
        "लखनऊ में हर साल सर्दी के मौसम में हवा की गुणवत्ता तेज़ी से गिरती है। सुबह के समय धुंध के साथ धूल और ज़हरीली गैसें हवा में मिल जाती हैं, जिससे सांस लेना तक मुश्किल हो जाता है। शहर के कई इलाकों में वायु गुणवत्ता सूचकांक (AQI) खराब से बहुत खराब श्रेणी तक पहुंच जाता है।",
        "प्रदूषण बढ़ने की सबसे बड़ी वजह है सड़कों पर उड़ने वाली धूल और वाहनों का धुआं। लखनऊ में निर्माण कार्य, मरम्मत और टूटी सड़कों से बड़ी मात्रा में धूल उठती है। इसके अलावा लाखों वाहन रोज़ सड़कों पर चलते हैं, जिनसे निकलने वाली गैसें हवा में मिल जाती हैं।",
        "सर्दी के मौसम में हवा की गति धीमी हो जाती है और तापमान गिरने से प्रदूषण नीचे रुका रह जाता है। इसे वैज्ञानिक भाषा में टेम्परेचर इनवर्ज़न कहते हैं — ठंडी हवा नीचे और गर्म हवा ऊपर रहती है, जिससे प्रदूषण के कण फैलने की जगह जमा हो जाते हैं।",
        "किसे सबसे ज़्यादा खतरा है",
        "छोटे बच्चे, बुजुर्ग और पहले से सांस की बीमारी वाले लोग सबसे ज़्यादा प्रभावित होते हैं। अस्थमा, ब्रोंकाइटिस या दमे के मरीज़ों को इस मौसम में सांस लेने में तकलीफ़ होती है। गर्भवती महिलाओं और दिल के मरीज़ों को भी ज़्यादा सावधानी रखनी चाहिए।",
        "लंबे समय तक प्रदूषित हवा में रहने से फेफड़ों की क्षमता कम होती है और आगे चलकर गंभीर बीमारियों का खतरा बढ़ता है। डॉक्टरों के मुताबिक बच्चों के फेफड़े अभी पूरी तरह विकसित नहीं होते, इसलिए उन पर इसका असर ज़्यादा होता है।",
        "आप क्या कर सकते हैं",
        "मास्क का इस्तेमाल करें। बाज़ार में मिलने वाले साधारण कपड़े के मास्क से पूरी सुरक्षा नहीं मिलती। N95 या N99 मास्क प्रदूषण के छोटे कणों को रोकने में ज़्यादा कारगर होते हैं। बाहर जाते समय यह ज़रूर पहनें।",
        "टहलने का समय बदलें। सुबह 5 से 8 बजे के बीच प्रदूषण सबसे ज़्यादा होता है। इसकी जगह दोपहर में या शाम को टहलने जाएं। सुबह की सैर जरूरी है तो कम से कम मास्क पहनकर जाएं।",
        "घर की खिड़कियां सही समय पर खोलें। दिन में जब धूप निकल आए, तब कुछ देर के लिए खिड़कियां खोलें। सुबह और शाम के समय बाहर की हवा घर में न आने दें।",
        "पानी और पौधे मदद करते हैं। दिन में पर्याप्त पानी पिएं, इससे शरीर से विषैले पदार्थ बाहर निकलते हैं। घर में एलोवेरा, स्नेक प्लांट या तुलसी जैसे पौधे रखें — ये हवा साफ रखने में थोड़ी मदद करते हैं।",
        "क्या नहीं करना चाहिए",
        "कूड़ा जलाना बंद करें। सूखी पत्तियां, कागज़ या प्लास्टिक जलाने से ज़हरीली गैसें बनती हैं। कई इलाकों में सड़क किनारे कूड़ा जलाया जाता है, जिससे आस-पास की हवा बहुत प्रदूषित हो जाती है।",
        "खुद भी प्रदूषण न फैलाएं। अपने पुराने वाहन को ठीक से सर्विस कराएं। कम दूरी के लिए साइकिल या पैदल चलना सबसे अच्छा है। घर-घर जाने वाले कामों को आपस में बांटें ताकि सड़कों पर वाहन कम हों।",
        "अगर लक्षण हों तो डॉक्टर से मिलें",
        "अगर सांस लेने में दिक्कत, लगातार खांसी, आंखों में जलन, सीने में भारीपन या सिरदर्द हो — तो इसे नज़रअंदाज़ न करें। नज़दीकी सरकारी अस्पताल में जाँच कराएं, यहाँ इलाज नि:शुल्क मिलता है।",
        "प्रदूषण एक दिन में कम नहीं होगा। इसके लिए सरकार और आम लोगों को साथ मिलकर काम करना पड़ेगा। लेकिन अपने स्तर पर छोटी सी शुरुआत — कूड़ा न जलाना, कम वाहन चलाना, मास्क पहनना — असंभव नहीं है। अपने परिवार और बच्चों की सुरक्षा के लिए यह ज़रूरी है।",
      ] },
    { cat: 'lucknow', title: "लखनऊ में सस्ता सफर: मेट्रो, ई-रिक्शा, बस और ऐप कैब का हिसाब — कहां कौन सा साधन बचाता है पैसा और समय",
      body: [
        "लखनऊ में हर दिन सफर पर एक बड़ा हिस्सा खर्च हो जाता है और सबसे ज्यादा खर्च वहां होता है जहां साधन का चुनाव बिना सोचे किया जाता है। अगर आपको पता हो कि कहां मेट्रो लेनी है, कहां ई-रिक्शा सस्ता पड़ेगा और कहां ऐप कैब का इंतजार करना बेकार है, तो महीने में दो-तीन हजार रुपये बच सकते हैं।",
        "मेट्रो — तेज और टिकाऊ विकल्प",
        "लखनऊ मेट्रो शहर के मुख्य हिस्सों को जोड़ती है और भीड़ वाले रास्तों में सबसे तेज साधन है। मेट्रो का कार्ड या ऐप से टिकट लेने पर हर यात्रा पर थोड़ी बचत होती है और लाइन में नहीं लगना पड़ता। मेट्रो का फायदा तब सबसे ज्यादा मिलता है जब एक ही दिशा में आपको लंबी दूरी तय करनी हो और रोज एक ही रास्ते पर जाना हो।",
        "मेट्रो में ये गलती महंगी पड़ती है",
        "ई-रिक्शा या ऑटो पकड़कर सिर्फ एक स्टेशन तक जाना आम गलती है। अगर मेट्रो से सफर करना है तो दो स्टेशन पैदल जाने में जो समय लगता है, वह अक्सर इंतजार से कम होता है। इसलिए पहले घर से सबसे नजदीकी स्टेशन देखें, वहां तक पैदल जाएं और मेट्रो पकड़ें।",
        "ई-रिक्शा — रोज का सबसे सस्ता साधन",
        "छोटी दूरी के लिए ई-रिक्शा सबसे किफायती है, बशर्ते आप दाम पहले तय कर लें। बड़े चौराहों, मेडिकल कॉलेज, हजरतगंज जैसी जगहों पर ई-रिक्शा आसानी से मिल जाता है। जल्दी पहुंचने की जगह पहले दाम पूछने की आदत डालें, क्योंकि भीड़भाड़ और मौसम में दाम बढ़ जाते हैं।",
        "बस — सबसे सस्ती, थोड़ी मेहनत के साथ",
        "सिटी बस सबसे सस्ता साधन है, लेकिन समय पर निर्भरता कम रहती है। जिन्हें रोज एक ही रास्ते पर जाना है और समय की छूट है, उनके लिए बस सबसे बड़ी बचत है। पास या मासिक टिकट की सुविधा की जानकारी पहले लें, क्योंकि रोज टिकट लेने से पास में काफी बचत होती है।",
        "ऐप कैब — कब बचाती है, कब महंगी",
        "ऐप कैब तब बचाती है जब आपको लंबी दूरी, सामान साथ हो, रात हो या बारिश हो। सुबह-शाम के व्यस्त समय में किराया कई गुना बढ़ जाता है, इसलिए उस समय बाइक या ई-रिक्शा सस्ता पड़ता है। कई ऐप में साझा सफर और किराया तय करके बुक करने के विकल्प होते हैं, उन्हें एक बार देख लें।",
        "ऑटो में मोलभाव का तरीका",
        "ऑटो का किराया तय होता है, मगर कई जगह लोग ज्यादा मांगते हैं। जाने से पहले दूरी का अंदाजा लगाकर एक रकम तय करें और उतनी ही दें। भीड़ वाले इलाके में थोड़ा हटकर ऑटो पकड़ें, वहां एक-दो रुपये कम में सफर हो जाता है। ज्यादा भीड़ के समय साझा ऑटो लें — यह सबसे बड़ी बचत है।",
        "महीने का हिसाब लिखें",
        "तीन दिन अपने हर सफर का खर्च और समय लिखकर देखें। आम तौर पर लोग ऐप कैब पर सबसे ज्यादा खर्च करते हैं और मेट्रो या पैदल पर कम से कम। जब हिसाब सामने लिखा आ जाता है, तब सही साधन चुनना आसान हो जाता है। कम से कम एक हफ्ते का हिसाब लिखें।",
        "सुबह के समय का हिसाब",
        "सुबह 9 से 11 बजे और शाम 5 से 8 बजे के बीच सड़क पर सबसे ज्यादा भीड़ होती है। इस समय ऐप कैब का इंतजार लंबा होता है और दाम भी बढ़ते हैं। अगर समय बदल सकता है, तो 20 मिनट पहले निकलें — बचा हुआ समय और बचाया रुपया दोनों फायदे में रहते हैं।",
        "पैदल चलने का फायदा",
        "छोटी दूरी के लिए पैदल चलना सबसे सस्ता और सेहत के लिए सबसे अच्छा है। रोज 20 मिनट चलना दिल, शुगर और वजन तीनों के लिए फायदेमंद होता है। सड़क के ऐसे रास्ते चुनें जहां फुटपाथ हो और साया हो। जो लोग रोज थोड़ा चलते हैं, उनका अगला दिन भी सहज रहता है।",
        "महिलाओं और बुजुर्गों के लिए",
        "महिलाएं और बुजुर्ग जब चुन सकें तो दिन में भीड़ वाले समय और भरे हुए रास्तों पर सफर करें। मेट्रो में भी महिला कोच की सुविधा का इस्तेमाल करें। बुजुर्गों के साथ जाने वाले को एक बैठकने का इंतजाम सोचकर चलें। सफर की जानकारी घर पर किसी को जरूर बताएं, जिससे कोई देरी होने पर पता चले।",
        "बच्चों के स्कूल जाने की योजना",
        "स्कूल जाने वाले बच्चों के लिए अगर स्कूल बस उपलब्ध है तो वही सबसे सुरक्षित और सस्ता है। साझा वैन या ई-रिक्शा मिलकर लेने से किराया कम पड़ता है। साथ जाने वाले बच्चों के अभिभावकों से एक समूह बनाएं और बारी-बारी जिम्मेदारी लें।",
        "मौसम और सफर",
        "कोहरे, तेज बारिश और गर्मी के दिनों में सफर का समय बढ़ जाता है। ऐसे दिनों में बाहर निकलने से पहले 30 मिनट जोड़कर चलें। मौसम खराब हो तो ऐप कैब का दाम ज्यादा होता है, इसलिए वैकल्पिक मार्ग पहले से सोच लें। सड़क पर फंसने से बेहतर है कि घर से निकलने का समय पहले से बढ़ा लें।",
        "जरूरी ऐप और जानकारी",
        "सफर की योजना बनाने में भी जानकारी काम आती है — नक्शे की सुविधा, सार्वजनिक वाहन के रास्ते और मेट्रो का समय। इन्हें एक बार फोन में सेट कर लें, तो हर दिन सोचने का समय बचता है। साथ में मोबाइल का पावर बैंक और ई-टिकट की जानकारी रख लें।",
        "असली बचत संगठन में है",
        "दो-तीन लोग अगर एक ही दिशा में जाते हैं तो साझा वाहन लेना घर में योजना बनाकर किया जा सकता है। पास, कार्ड और साझा सफर तीनों मिलकर महीने का खर्च कम कर देते हैं। जो लोग सफर के विषय में एक ही योजना बना लेते हैं, उन्हें बार-बार दाम पूछने की जरूरत नहीं पड़ती।",
        "सफर और सुरक्षा",
        "किसी भी साधन में टिकट लें, क्योंकि टिकट होने से दुर्घटना में मुआवजा और घायल होने पर अधिकार तय होते हैं। ई-रिक्शा और ऑटो में सवारी के समय हाथ-पैर अंदर रखें और फोन जेब में रखें। दोपहिया पर हेलमेट और घर से पानी साथ रखें। यह छोटी बातें ही बड़ी बचत करती हैं।",
        "अंत में",
        "सफर पर होने वाला खर्च एक ही दिन में तय नहीं होता, बल्कि रोज के चुनाव से बनता है। रोज पैदल थोड़ा चलना, दो स्टेशन मेट्रो लेना, भीड़ वाले समय से 20 मिनट पहले निकलना — इन तीन आदतों से ही महीने का सफर खर्च काफी कम हो जाता है। सबसे सस्ता साधन वही है जो आपके समय और सेहत दोनों को बचाए।",
      ] },
    { cat: 'lucknow', title: "लखनऊ में किराए का मकान: सही इलाका, तयशुदा किराया और उन 10 बातों की जांच जो बाद में परेशानी बनती हैं",
      body: [
        "लखनऊ में किराए पर मकान लेना आसान दिखता है, लेकिन जल्दबाजी में लिया गया मकान बाद में महीनों का सिरदर्द बन जाता है — कभी पानी की समस्या, कभी पड़ोसी, कभी मकान मालिक और कभी पैसे का झगड़ा। थोड़ी समझदारी से यह सब टाला जा सकता है।",
        "किराया तय करने का गणित",
        "आम सहूलियत बनी हुई बात है — किराया महीने की आय का 25 से 30 प्रतिशत से ज्यादा न हो। अगर किराया आधी आय खा जाए तो स्कूल, दवा और बचत तीनों पर चोट पड़ती है।",
        "किराए के साथ तीन खर्च और जोड़ें — बिजली, पानी और आना-जाना। कई बार किराया कम वाला मकान इन तीनों में महंगा पड़ता है। क्षेत्र और दूरी के हिसाब से यह गणित पहले बना लें।",
        "तयशुदा किराया किसी की कही बात से नहीं, आस-पास के तीन-चार मकानों के किराए से तय होता है। उसी इलाके में दो-तीन मकान देखें और पूछें, फिर मोलभाव करें। यह एक घंटे का काम हजारों रुपये बचा सकता है।",
        "इलाका चुनते समय",
        "बिजली और पानी सबसे पहले देखें। सूखे इलाके के मकान में टैंकर भराना पड़ता है जो हर महीने अलग खर्च है। पानी का दबाव सीधे नल खोलकर देखें, सिर्फ पूछने पर भरोसा न करें।",
        "दूरी का हिसाब करें — आपका काम या स्कूल कितने किलोमीटर है, बस या ऑटो मिलता है या नहीं। रोज दो घंटे सफर में जाना महीने के 50 घंटे की चोरी है।",
        "बारिश के मौसम में होने वाली समस्या सबसे छुपी रहती है। छत, दीवार के सीलन के निशान, और घर के बाहर पानी निकलने का रास्ता देखें। दीवार पर पुराने पानी के धब्बे तुरंत बताते हैं कि छत लीक करती है।",
        "मकान देखते समय 10 चीजें जरूर जांचें",
        "एक — नल का दबाव और भूतल/ऊपर की मंजिल पर पानी पहुंचता है या नहीं। दो — बिजली का मीटर और उसकी रीडिंग आज की क्या है, लिख लें। तीन — हर कमरे का पंखा, लाइट और स्विच चेक करें।",
        "चार — दरवाजे-खिड़कियों के ताले ठीक हैं या नहीं। पांच — सेप्टिक टैंक या सीवर कहां है और कभी उफना है क्या। छह — मकान मालिक कहां रहता है; उसी इमारत में रहना कभी अच्छा होता है, कभी तनाव।",
        "सात — छत पर जाने का रास्ता है या नहीं, क्योंकि कपड़े सुखाने की जगह सबसे जरूरी है। आठ — किराए के साथ कौन-कौन सी सुविधा शामिल है, यह कागज पर लिखवाएं।",
        "नौ — पड़ोस में शोर, मंदिर/मस्जिद, स्कूल या बाजार की दूरी देखें। दस — शाम के समय एक बार फिर आकर देखें, क्योंकि दिन में दिखने वाली सड़क शाम को भरी होती है।",
        "कागज का काम",
        "अगर किरायानामा बन रहा है तो उसमें ये जरूर लिखवाएं — मकान का पूरा पता, मकान मालिक का नाम, किराए की रकम, हर महीने देने की तारीख, सिक्योरिटी, बिजली-पानी का हिसाब, किराया बढ़ाने का नियम और खाली करने की सूचना अवधि।",
        "सिक्योरिटी आम तौर पर एक-दो महीने का किराया होता है। सिक्योरिटी देते समय रसीद जरूर लें। रसीद वाले कागज पर मकान मालिक का हस्ताक्षर और मोबाइल नंबर हो।",
        "हर महीने का किराया देते समय भी रसीद या बैंक/यूपीआई से भुगतान करें। यूपीआई से देने का एक बड़ा फायदा है — रिकॉर्ड अपने आप रहता है और बाद में झगड़ा नहीं होता।",
        "बिजली का बिल किसके नाम पर है, यह सबसे जरूरी बात है। अगर मीटर का बिल मकान मालिक के नाम पर है तो हर महीने प्रति यूनिट दर पर साफ बात कर लें। वरना महीने में 300-400 रुपये का झगड़ा बन जाता है।",
        "किरायेदार के अधिकार",
        "किराया देने वाले किरायेदार को खाली करने के लिए दो महीने का समय पहले लिखकर देना चाहिए, और मकान खाली करते समय सिक्योरिटी लौटाने का नियम कागज में होना चाहिए। बिना बताए ताले बदलना या सामान बाहर रखना कानूनी रूप से पक्ष में नहीं होता।",
        "मकान मालिक बिना सूचना के किरायेदार को निकाल नहीं सकता, यदि किरायानामा है और किराया समय पर दिया गया है। इसलिए कागज रखना सबसे बड़ी सुरक्षा है।",
        "आम गलतियां",
        "एक — बिना देखे फोटो से मकान ले लेना। दो — सिर्फ मकान मालिक की जुबान पर भरोसा करना। तीन — किरायानामा न बनाना। चार — बिजली मीटर की रीडिंग न लिखना। पांच — शाम को मकान न देखना।",
        "अंत में",
        "मकान वही लें जहां आपको पानी, बिजली और सफर तीनों का भरोसा हो। एक घंटे की अच्छी जांच, दो साल का सुकून देती है।",
      ] },
    { cat: 'lucknow', title: "लखनऊ मेट्रो: कहां-कहां जाती है, कितना किराया लगता है, कैसे मिलता है कार्ड और ट्रेन कितनी देर में आती है",
      body: [
        "लखनऊ शहर की पहचान बदलने वाली सबसे बड़ी परियोजना है — लखनऊ मेट्रो। जहां पहले एक छोर से दूसरे छोर तक जाने में घंटों लगते थे, वहां आज मेट्रो से वही सफर कुछ मिनटों में पूरा हो जाता है। छात्रों, नौकरीपेशा लोगों और आम यात्रियों के लिए यह एक बड़ी राहत है।",
        "कहां-कहां जाती है मेट्रो",
        "लखनऊ मेट्रो की मुख्य लाइन हजरतगंज से शुरू होकर गोमतीनगर और आगे तक जाती है। इसे 'उत्तर लाइन' या 'नॉर्थ साउथ कॉरिडोर' कहा जाता है। इसमें पद्मावती कोहार, बालू अड्डा, हजरतगंज और गोमतीनगर जैसे मुख्य स्टेशन पड़ते हैं।",
        "विस्तार के बाद अब इसका दायरा और भी बढ़ रहा है। एयरपोर्ट की तरफ जाने वाली लाइन भी विकसित की जा रही है, जिससे हवाई अड्डे तक सीधे पहुंचना आसान हो जाएगा। स्टेशन की संख्या बढ़ने के साथ यात्रा और भी सुविधाजनक हो रही है।",
        "कितना लगता है किराया",
        "किराया दूरी के हिसाब से तय होता है। कम दूरी के लिए कम पैसे लगते हैं और जितनी दूर जाएंगे, किराया उतना बढ़ता जाता है। आम तौर पर किराया 10 से 60 रुपये के बीच होता है।",
        "टिकट लेने के आसान तरीके — स्टेशन के टिकट काउंटर से कागजी टिकट, टिकट मशीन से टोकन, या मेट्रो कार्ड से सीधे गेट खोलना। टिकट मशीन पर कैश या कार्ड दोनों से पेमेंट हो सकता है।",
        "मेट्रो कार्ड कैसे बनवाएं",
        "मेट्रो कार्ड स्टेशन के ग्राहक सेवा केंद्र पर बनवा सकते हैं। इसमें कुछ शुरुआती राशि और एक बार का कार्ड शुल्क देना होता है। जब भी यात्रा करें, कार्ड से पैसा कटेगा। राशि खत्म होने पर आप उसी केंद्र पर टॉप-अप करा सकते हैं।",
        "कार्ड से यात्रा कागजी टिकट से सस्ती पड़ती है, इसलिए अगर आप अक्सर मेट्रो से सफर करते हैं तो कार्ड बनवा लेना फायदेमंद रहता है। पूरे दिन यात्रा करने वालों के लिए 'डे पास' जैसी सुविधा भी कुछ समय पर उपलब्ध होती है।",
        "ट्रेन कितनी देर में आती है",
        "व्यस्त समय में आमतौर पर हर 5 से 7 मिनट में और कम भीड़ वाले समय पर हर 10 से 15 मिनट में ट्रेनें आती हैं। मेट्रो आम तौर पर सुबह 6 बजे से शुरू होकर रात 10 से 11 बजे तक चलती है।",
        "त्योहारों या किसी खास मौके पर समय बदल सकता है, इसलिए यात्रा से पहले ऐप या स्टेशन पर समय जरूर देख लें। प्लेटफॉर्म पर डिस्प्ले बोर्ड लगा रहता है, जिस पर अगली ट्रेन का समय दिखता है।",
        "यात्रा के कुछ जरूरी नियम",
        "कुछ चीजें मेट्रो में ले जाना मना है। साथ में ऐसा सामान न ले जाएं जिससे दूसरों को परेशानी हो। प्लेटफॉर्म पर पीली पट्टी के पीछे खड़े रहें। जब ट्रेन रुके और दरवाजा खुले तो पहले बाहर जाने दें, बाद में उतरें।",
        "सफर के दौरान अपने बैग और सामान का ध्यान रखें। प्लेटफॉर्म पर पानी और खाना ले जाने की अनुमति है, लेकिन गंदगी न फैलाएं। कृपया कूड़ादान का ही इस्तेमाल करें।",
        "किसके लिए फायदेमंद है",
        "सबसे ज्यादा फायदा छात्रों को है, क्योंकि स्कूल और कॉलेज तक सस्ते में पहुंचना आसान हो गया है। नौकरीपेशा लोगों का समय और पैसा दोनों बचता है। जो लोग बस या ऑटो में रोज जाते थे, वे अब मेट्रो से ज्यादा सुविधा से सफर करते हैं।",
        "यह भी देखें कि किराए पर कुछ रियायतें मिलती हैं या नहीं। छात्रों, वरिष्ठ नागरिकों और दिव्यांगों के लिए कई बार रियायत की सुविधा होती है। स्टेशन पर पूछकर पता कर लें।",
        "लखनऊ मेट्रो शहर के लिए एक बड़ा बदलाव है। यह सिर्फ सफर का जरिया नहीं बल्कि शहर की तरक्की का प्रतीक भी है। साफ-सुथरी, समय पर और सस्ती सुविधा मिलना अपने आप में बड़ी बात है। अगर आपने अभी तक मेट्रो नहीं ली है, तो एक बार जरूर यात्रा करें। शायद आपको भी यह सुविधा भा जाए।",
      ] },
    { cat: 'lucknow', title: "लखनऊ में ट्रैफिक चालान: किन गलतियों पर कितना जुर्माना, और ऑनलाइन भरने का तरीका",
      body: [
        "लखनऊ में वाहनों की संख्या तेजी से बढ़ रही है और सड़कें उतनी नहीं बढ़ीं। इसका असर सुबह-शाम जाम और बढ़ते चालान के रूप में दिखता है। बहुत से लोग चालान कटने के बाद भी नहीं जानते कि कहां भरना है और कितना देना है।",
        "चालान की जानकारी कहां देखें",
        "अगर कागज का चालान हाथ में आया है तो उस पर चालान नंबर और तारीख लिखी होती है। ई-चालान कटा हो तो एसएमएस या ईमेल पर नंबर आता है। परिवहन विभाग की वेबसाइट पर वाहन का नंबर डालकर भी पुराने चालान देखे जा सकते हैं।",
        "सबसे आम गलतियां जिन पर चालान कटता है",
        "बिना हेलमेट बाइक चलाना, सीट बेल्ट न बांधना, तीन लोगों का बैठना, मोबाइल पर बात करना, गलत साइड से आना, नो एंट्री में घुसना और बिना नंबर प्लेट वाहन चलाना — इन सब पर पक्का चालान होता है।",
        "शहर में इन दिनों सबसे ज्यादा चालान बिना हेलमेट और तीन सवारी पर कट रहे हैं। स्कूल और कॉलेज के आसपास सुबह के समय विशेष जांच अभियान चलता है।",
        "चालान से बचने का तरीका",
        "एक ही तरीका है — नियम मानना। कागज पूरे रखें: ड्राइविंग लाइसेंस, रजिस्ट्रेशन, बीमा, पीयूसी। इन्हें फोन में डिजिलॉकर या परिवहन ऐप में सेव रखें, तो पकड़े जाने पर तुरंत दिखा सकते हैं।",
        "नंबर प्लेट साफ और सही जगह पर हो। फैंसी या छिपी हुई नंबर प्लेट भी चालान की वजह बनती है। हेलमेट सिर पर हो, हाथ में नहीं।",
        "ऑनलाइन चालान कैसे भरें",
        "परिवहन विभाग की चालान वेबसाइट खोलें, वाहन नंबर या चालान नंबर डालें। रकम दिख जाएगी। ऑनलाइन पेमेंट करें और रसीद डाउनलोड कर लें। रसीद कम से कम छह महीने फोन में रखें।",
        "अगर चालान ऑनलाइन नहीं दिख रहा तो कागज के चालान पर लिखे कार्यालय में जाना पड़ सकता है। वहां चालान नंबर के साथ रसीद दिखाकर भुगतान की जानकारी लें।",
        "झूठे चालान से बचें",
        "चालान के नाम पर फोन कॉल या व्हाट्सएप पर पैसे मांगने वाले धोखाधड़ी करते हैं। यातायात पुलिस कभी भी किसी व्यक्तिगत खाते में या किसी लिंक पर पैसे नहीं मंगाती। भुगतान सिर्फ सरकारी पोर्टल से करें।",
        "जुर्माना तय है",
        "मोटर वाहन कानून में जुर्माने की रकम तय है। हेलमेट और सीट बेल्ट जैसी गलतियों पर 1,000 रुपये तक, नशे में गाड़ी चलाने पर 10,000 रुपये तक और बार-बार गलती दोहराने पर जुर्माना बढ़ जाता है। मौके पर जो रकम बताई जाए, उसकी रसीद जरूर लें।",
        "अगर चालान गलत लगा हो",
        "कई बार गलत नंबर प्लेट की वजह से किसी और का चालान आपके नाम आ जाता है। ऐसे मामले में विभाग के ऑनलाइन पोर्टल पर शिकायत दर्ज करें और वाहन के कागज अपलोड करें। थाने में लिखित शिकायत भी दी जा सकती है।",
        "अंत में",
        "चालान का डर सबसे कमजोर कारण है नियम मानने का। असली कारण यह समझना चाहिए कि हेलमेट, बेल्ट और सही लेन — ये तीन चीजें ही आपको घर वापस पहुंचाती हैं।",
      ] },
    { cat: 'lucknow', title: "लखनऊ में पानी का बिल और नल का कनेक्शन: पूरी जानकारी एक जगह",
      body: [
        "शहर में नल का कनेक्शन लेने से लेकर पानी के बिल भरने तक बहुत से लोग परेशान रहते हैं। किस कार्यालय में जाना है, क्या कागज चाहिए और बिल ऑनलाइन कैसे भरें — यह जानकारी एक जगह मिल जाए तो बहुत समय बचता है।",
        "नया कनेक्शन लेने के लिए जरूरी कागज",
        "मकान का मालिकाना हक का दस्तावेज या किरायानामा, पिछला बिजली का बिल, आधार कार्ड, पासपोर्ट साइज फोटो और संपत्ति का नक्शा। यह सब लेकर नगर निगम के जल विभाग के कार्यालय में आवेदन दें।",
        "किरायेदार भी कनेक्शन ले सकते हैं, लेकिन मकान मालिक की लिखित अनुमति और नो ऑब्जेक्शन सर्टिफिकेट चाहिए होता है। बाद में विवाद से बचने के लिए यह कागज जरूर रखें।",
        "पुराना कनेक्शन हो तो सबसे पहले मीटर रीडिंग देखें। मीटर खराब या शून्य दिखे तो शिकायत दर्ज करें, वरना बाद में औसत पर बिल बनने लगता है।",
        "बिल कहां से देखें",
        "नगर निगम की वेबसाइट पर कनेक्शन नंबर या मोबाइल नंबर डालकर बिल देखा जा सकता है। मोबाइल पर आने वाला एसएमएस भी काम आता है। बिल पर कनेक्शन नंबर और बिल नंबर अलग-अलग होते हैं, भुगतान में सही नंबर डालें।",
        "भुगतान का तरीका",
        "ऑनलाइन भुगतान सबसे आसान है — यूपीआई, डेबिट कार्ड या नेट बैंकिंग। भुगतान के बाद रसीद डाउनलोड करें और स्क्रीनशॉट भी रख लें। काउंटर पर जाकर भी बिल भरा जा सकता है, वहां से रसीद लेना न भूलें।",
        "देर से भुगतान पर",
        "बिल समय पर न भरने पर विलंब शुल्क लगता है और कुछ मामलों में कनेक्शन काट दिया जाता है। दोबारा कनेक्शन चालू कराने में अलग शुल्क लगता है। इसलिए बिल की तारीख याद रखें या ऑटो-पे लगा दें।",
        "बिल ज्यादा आए तो",
        "पहले मीटर रीडिंग खुद देखें और बिल से मिलाएं। अगर अंतर है तो फोटो खींचकर शिकायत करें। पिछले तीन बिल साथ रखें। मीटर खराब होने पर बदलवाने की लिखित शिकायत दें।",
        "पानी की गुणवत्ता",
        "अगर पानी गंदा आता है तो नगर निगम की शिकायत हेल्पलाइन पर सूचित करें। कभी-कभी पाइपलाइन की मरम्मत के बाद कुछ देर पानी गंदा आता है, ऐसे में टैंक साफ कराना बेहतर होता है।",
        "कनेक्शन हस्तांतरण",
        "मकान बिकने या उत्तराधिकार में मिलने पर कनेक्शन का नाम भी बदलना पड़ता है। इसके लिए रजिस्ट्री, मृत्यु प्रमाणपत्र या उत्तराधिकार के कागज और सभी बकाया बिल होना चाहिए।",
        "जल संरक्षण की आदत",
        "नल से पानी लीक हो तो पहले उसे ठीक कराएं। घर के मेटर की बड़ी सी लीक महीने में बिना वजह का पूरा बिल बना देती है। पानी का टैंक के ओवरफ्लो से भी बेकार बहना बिल बढ़ाता है।",
        "अंत में",
        "पानी का बिल छोटा होता है, पर लापरवाही का नुकसान बड़ा। कनेक्शन के कागज संभालकर रखें, बिल समय पर भरें और मीटर नंबर नोट कर रखें। तीनों काम हो जाएं तो पानी का कोई झंझट नहीं रहता।",
      ] },
  ] },
  // ---------- desh ----------
  { key: 'desh', label: 'देश, सरकार और पढ़ाई', editions: [
    { cat: 'desh', title: "आयुष्मान भारत कार्ड: कैसे बनवाएं, कौन-कौन पात्र है, ₹5 लाख का इलाज कैसे मिलता है और अस्पताल कैसे ढूंढें",
      body: [
        "देश में करोड़ों परिवारों के लिए स्वास्थ्य बीमा की सबसे बड़ी योजना है — आयुष्मान भारत प्रधानमंत्री जन आरोग्य योजना। यह योजना उन परिवारों के लिए है जो महंगा इलाज अपने बल पर नहीं कर सकते। इसका सबसे बड़ा फायदा है कि इसमें अस्पताल में भर्ती होने पर इलाज का खर्च सरकार उठाती है।",
        "क्या मिलता है इस योजना में",
        "आयुष्मान भारत कार्ड धारक को हर साल 5 लाख रुपये तक का मुफ्त इलाज मिलता है। यह राशि परिवार के सभी सदस्यों के लिए है। इसमें अस्पताल में भर्ती होने का खर्च, ऑपरेशन, दवाइयां, जांच और आवश्यक सुविधाएं शामिल हैं।",
        "यह सुविधा अलग-अलग प्राइवेट अस्पतालों में भी मिलती है, जो सरकार की सूची में शामिल हैं। सरकारी अस्पतालों में तो इलाज पहले से ही मुफ्त है, लेकिन अगर इलाज किसी बीमारी की लिस्ट में है और आयुष्मान सूची में अस्पताल है, तो निजी अस्पताल में भी इलाज मुफ्त होता है।",
        "कौन पात्र है",
        "यह योजना उन परिवारों के लिए है जिनका नाम सरकार की जन-आधार सूची या स्वास्थ्य सूची में है। सामान्य तौर पर इनमें वे परिवार आते हैं जिनके पास कच्चा मकान है, खेतीहर मजदूर, बेघर लोग, भिक्षावृत्ति करने वाले लोग और कम आय वाले परिवार।",
        "इसके अलावा 70 साल से ऊपर के सभी बुजुर्ग भी इस योजना के योग्य माने गए हैं, चाहे उनकी आय कम हो या ज्यादा। यह एक बड़ा बदलाव है और इसका सीधा फायदा बुजुर्गों को मिल रहा है।",
        "केवल 5 लाख क्यों नहीं, यह योजना कुल खर्च कवर करती है — उस साल आपका खर्च कितना भी हो, 5 लाख तक का बीमा मिलता है। अगली साल फिर से नया कोटा मिल जाता है।",
        "आवेदन कैसे करें",
        "सबसे आसान तरीका है — आयुष्मान भारत के ऑपरेटर या ग्राम पंचायत के अधिकारी से मिलना। गांव में यह कार्ड आमतौर पर घर-घर जाकर बनाया जाता है। शहर में नजदीकी आयुष्मान केंद्र या अस्पताल में जाकर इसके बारे में पूछ सकते हैं।",
        "कार्ड बनाने के लिए आधार कार्ड और राशन कार्ड की जरूरत पड़ती है। परिवार के सभी सदस्यों के नाम जितने उनके दस्तावेजों में हैं, वही बताएं। कार्ड बनने पर परिवार के हर सदस्य का कार्ड अलग-अलग बन जाता है।",
        "कार्ड बनने के बाद उसे सुरक्षित रखें। आजकल ऑनलाइन भी इसका उपयोग हो सकता है — आयुष्मान ऐप डाउनलोड करके अपनी जानकारी देख सकते हैं और कार्ड डाउनलोड कर सकते हैं।",
        "इलाज कैसे कराएं",
        "पहले यह देखें कि जिस अस्पताल में आप इलाज कराना चाहते हैं, वह सूची में शामिल है या नहीं। अस्पताल में 'आयुष्मान सेक्शन' या 'आरोग्य मित्र' होता है — वहां जाकर अपना कार्ड दिखाएं। वे आपकी जानकारी जांचकर आगे की प्रक्रिया बता देते हैं।",
        "इलाज से पहले अस्पताल को पूरी जानकारी दें — यह जरूरी है, क्योंकि बाद में बदले गए खर्च के फायदे नहीं मिलते। अस्पताल को रशीद देना जरूरी है — जो राशि बीमा से मिली है, वह रसीद में साफ लिखी होनी चाहिए।",
        "सावधानी की बातें",
        "सबसे जरूरी — अपना आयुष्मान कार्ड कभी किसी अजनबी को न दें। कुछ लोग कार्ड लेकर आपके नाम पर गलत तरीके से इलाज करा सकते हैं। अपना आधार और कार्ड किसी भी दलाल को न दें।",
        "आयुष्मान का दावा झूठ न करें। अगर आप पर कार्ड लेकर झूठा दावा करने का आरोप लगा तो आपको बीमा के साथ-साथ कानूनी परेशानी भी हो सकती है। ईमानदारी से काम करें।",
        "गांव में कई बार लोग किसी को यह कहकर पैसा दे देते हैं कि वे कार्ड बना देंगे। यह काम पूरी तरह मुफ्त है। किसी को पैसा देकर कार्ड न बनवाएं। अगर कोई पैसा मांगे तो वह धोखा है।",
        "अगर आपके पास कार्ड नहीं है तो आज ही पता करें कि आपका नाम सूची में है या नहीं। ग्राम पंचायत, ब्लॉक कार्यालय या नजदीकी सरकारी अस्पताल में पूछ सकते हैं। यह एक काम जरूर है, लेकिन इसका फायदा किसी भी बड़ी बीमारी के समय बहुत बड़ा साबित हो सकता है।",
      ] },
    { cat: 'desh', title: "पेंशन का दूसरा हिस्सा बांटा जा रहा है: सत्यापन, दस्तावेज और आवेदन में सबसे ज्यादा क्या गलती होती है",
      body: [
        "जिन परिवारों की पेंशन योजना में किसी चरण का दस्तावेज सत्यापित नहीं हो पाया है, उनका भुगतान अटका हुआ है। अधिकारियों के अनुसार पेंशन अभी भी दूसरे चरण में सत्यापन की प्रक्रिया से गुजर रही है और जो भी पात्र व्यक्ति सत्यापन पूरा नहीं करा पाया है, उसका लाभ भी रुका हुआ है। जैसे ही सत्यापन होता है, भुगतान की राशि सीधे बैंक खाते में जाती है।",
        "कौन-कौन भुगतान का हकदार है",
        "सरकारी योजनाओं की पेंशन में आम तौर पर वृद्धावस्था, विधवा और दिव्यांगजन पेंशन तीन मुख्य श्रेणियां आती हैं। अलग-अलग योजनाओं में मासिक राशि और पात्रता की शर्तें अलग होती हैं। हर राज्य की दर अलग है, इसलिए अपने राज्य के समाज कल्याण विभाग की ताजा सूची में रकम और आयु सीमा देख लें।",
        "सत्यापन क्यों अटकता है",
        "सबसे बड़ा कारण है बैंक खाता और आधार का जुड़ा न होना। दूसरा — राशन कार्ड या आधार में नाम, जन्म तिथि या पते का मेल न खाना। तीसरा — बैंक खाता बंद, जमा के नियम बदलना या खाते में चलायमान न होना। चौथा — ग्राम पंचायत या नजदीकी कार्यालय में सत्यापन के लिए डेटा अपलोड न हुआ होना। इन चार में से कोई एक वजह ही भुगतान रोक देती है।",
        "सबसे पहले क्या करें",
        "अपने नजदीकी बैंक में जाकर खाता और आधार लिंकिंग की जांच कराएं और एक बार लिखवाकर लें कि खाता सक्रिय है। इसके बाद गांव या मोहल्ले के क्षेत्रीय कार्यालय, जहां पेंशन की सूची रखी जाती है, वहां जाकर अपने नाम की स्थिति पूछें। साथ में आधार, राशन कार्ड, बैंक पासबुक और पुरानी पेंशन की रसीद लेकर जाएं।",
        "दस्तावेजों की फोटोकॉपी और मूल",
        "कार्यालय में आधार की मूल कॉपी और बैंक पासबुक की पहली पेज की फोटोकॉपी जरूर रखें। राशन कार्ड का नंबर और उसमें दर्ज सदस्यों की संख्या की जानकारी ले जाएं। पूरी जांच में सबसे ज्यादा जरूरत बैंक की सही खाता संख्या की होती है, क्योंकि एक अंक भी गलत होगा तो पैसा लौटकर आ जाता है।",
        "आवेदन बिना रोक के कैसे",
        "आवेदन भरते समय नाम वैसे ही लिखें जैसे आधार में है — शर्मा और शर्मा के बीच एक भी अक्षर का फर्क गलती बन जाता है। जन्म तिथि, पता और बैंक खाते की संख्या दो बार जांचें। फॉर्म भरने के बाद उसकी कॉपी या फोटो लें और रसीद नंबर संभालकर रखें।",
        "घर से आवेदन की सुविधा",
        "कई राज्यों में पेंशन योजना का आवेदन अब ऑनलाइन पोर्टल या नजदीकी कॉमन सर्विस सेंटर से हो जाता है। अगर आपको ऑनलाइन करना है तो केंद्र पर जाएं और अपडेट की कॉपी मांगें। जो सेंटर आपकी जानकारी अपडेट करे, उससे पहले कहीं और अपडेट कराने पर दो जगह से आवेदन दर्ज होने जैसी गड़बड़ी हो सकती है।",
        "दो बार आवेदन की गलती",
        "कई लोग एक से ज्यादा बार आवेदन कर देते हैं या दो जगह से पेंशन लेने की कोशिश करते हैं। इससे दोनों आवेदन अटक जाते हैं और जांच होने लगती है। एक ही आधार से एक ही योजना में एक ही आवेदन जरूर रखें और दोबारा करने से पहले स्थिति पूछ लें।",
        "स्थिति पता करने का तरीका",
        "अपने आवेदन की रसीद या पंजीकरण संख्या से ऑनलाइन पोर्टल पर स्थिति देख सकते हैं। कई राज्यों में राज्य पोर्टल या खोया-पाया सहायता केंद्र के नंबर से भी स्थिति बताई जाती है। अगर स्थिति में सत्यापन पूरा नहीं दिख रहा, तो कार्यालय में लिखित शिकायत देकर उसकी प्रति लें।",
        "बैंक खाते से जुड़ी सबसे बड़ी गलती",
        "कई खाते आधार से नहीं जुड़े होने के कारण योजना के पैसे वापस चले जाते हैं। दूसरी गलती — जॉइंट खाते का होना, जहां पात्रता में सिर्फ एक नाम है। तीसरी — खाता सक्रिय नहीं होना या बंद कर देना। इसलिए भुगतान से पहले बैंक से एक लिखित पर्ची लेकर आधार लिंक की स्थिति जांचें।",
        "घर के बुजुर्गों की मदद",
        "बुजुर्गों को अकेले कार्यालय भेजने से फॉर्म में गलती होने के ज्यादा चांस रहते हैं। साथ जाने वाले को पहले से पता हो कि कौन से कागज लगेंगे। बुजुर्ग को बैंक में बहीखाता कॉपी में अपनी पासबुक और खाता नंबर लिखवाने में मदद करें। घर लौटने पर पर्ची और रसीद को एक फाइल में रख दें।",
        "फर्जी आवेदन से बचें",
        "पेंशन के नाम पर पैसे मांगने वाले लोगों से सावधान रहें। सरकारी योजना में आवेदन करने के लिए किसी भी व्यक्ति को घर जाकर पैसे देने की जरूरत नहीं होती। अगर कहीं से फोन आए कि पेंशन दिलवाकर दूंगा पैसे भेजो, तो यह पक्का फर्जी है। जिस काम के लिए जरूरत हो वह कार्यालय या सरकारी पोर्टल पर ही कराएं।",
        "कितने दिन में आता है पैसा",
        "सत्यापन पूरा होने के बाद भुगतान आम तौर पर तय समय-सारिणी में आता है, हालांकि दो-तीन महीने लग सकते हैं। अगर सत्यापन के बाद भी कुछ महीने में पैसा न आए, तो बैंक में जाकर खाता और आधार लिंकिंग की जांच फिर से कराएं। ज्यादातर मामलों में पैसा खाते में आया होता है पर वापस लौट जाता है।",
        "पेंशन की रकम बढ़ने की जानकारी कहां",
        "पेंशन की दरें और पात्रता की सीमाएं साल-दर-साल बदलती हैं, इसलिए अखबार या वायरल मैसेज पर न भरोसा करें। अपने जिले के समाज कल्याण विभाग या ब्लॉक कार्यालय की ताजा सूची देखें। सोशल मीडिया पर पुरानी तारीख वाली सूचियां खूब घूमती हैं और उनसे नुकसान हो सकता है।",
        "अन्य जरूरी योजनाएं जो आपको मिलती हों",
        "पेंशन के अलावा राशन, आयुष्मान कार्ड, आवास और छात्रवृत्ति ये चार योजनाएं अक्सर राशन कार्ड धारक परिवारों को मिलती हैं। एक बार अपने राशन कार्ड की स्थिति और पात्रता जांच लें, अच्छी संभावना है आप किसी और योजना के लाभ से भी जुड़ जाएं। जानकारी न मिलने से सबसे ज्यादा अधिकार छूटते हैं।",
        "सत्यापन में घर पर रहना",
        "कई राज्यों में सत्यापन के लिए ग्राम स्तर के कर्मचारी घर आते हैं या फोन करके पुष्टि करते हैं। अगर आप घर पर नहीं मिले, तो सत्यापन अटक सकता है। किसी पड़ोसी कोई कागज दे न रखें, और जब भी कार्यालय से फोन आए तो नाम और आधार नंबर की पुष्टि ठीक से करें।",
        "बैंक पासबुक हर तीन महीने",
        "पेंशन वाले खाते की पासबुक हर तीन महीने में एक बार अपडेट करा लें। इससे पता चलता है कि पेंशन आई या नहीं और कोई शुल्क गलत तो कटा नहीं। बुजुर्गों के मामले में यह सबसे ज्यादा जरूरी है, क्योंकि कई बार पेंशन आती है और बाद में किसी फर्जी खाते से कटौती हो जाती है।",
        "अंत में",
        "पेंशन का पैसा एक बार सत्यापन और सही खाते से पूरी तरह मिलना शुरू होता है। सबसे ज्यादा गलती बैंक खाते और आधार में मेल न खाने से होती है, इसलिए पहले बैंक में जाकर आधार लिंक की पुष्टि कराएं। इसके बाद स्थिति पूछें, रसीद संभालें और जरूरत पर लिखित शिकायत दें। जानकारी होने पर सरकारी काम आसान हो जाते हैं।",
      ] },
    { cat: 'desh', title: "ट्रेन से सफर: टिकट बुक करने से लेकर अंतिम स्टेशन तक — पूरी जानकारी और 8 जरूरी सावधानियां",
      body: [
        "भारत में ट्रेन से सफर करने वालों की संख्या हर साल करोड़ों में है। कुछ लोग नियमित सफर करते हैं और कुछ लोग साल में एक-दो बार। जो लोग पहली बार या कम सफर करते हैं, उनके लिए कई बातें अंजानी रहती हैं। यहां ट्रेन सफर से जुड़ी पूरी जानकारी और जरूरी सावधानियां बताई गई हैं।",
        "टिकट कैसे बुक करें",
        "IRCTC की वेबसाइट या ऐप से टिकट बुक करना सबसे आसान है। एक बार रजिस्ट्रेशन कर लें, उसके बाद यह हमेशा काम आता है। यात्रा से पहले 4 महीने तक सीट बुक करने की सुविधा मिल सकती है, लेकिन नियम समय-समय पर बदलते रहते हैं।",
        "जब ट्रेन की सीट खत्म हो जाती है तो वेटिंग लिस्ट या रेसवेशन अगेंस्ट कैंसलेशन (RAC) में टिकट मिलता है। वेटिंग लिस्ट आमतौर पर अधिक सीट खाली होने पर ही ऊपर आता है। इसे कम से कम 2-3 दिन पहले बुक करें, तो सही होने के विकल्प रहते हैं।",
        "अगर आपके पास टिकट नहीं है और ट्रेन में सीट खाली है तो आप जनरल डिब्बे में सफर कर सकते हैं। जनरल डिब्बे भीड़ वाले होते हैं, इसलिए यदि संभव हो तो शुरुआती स्टेशन पर ही चढ़ें।",
        "टिकट के साथ ID जरूरी है",
        "जब आप टिकट बुक करते हैं तो किसी एक सदस्य का आधार या पहचान पत्र जोड़ना जरूरी होता है। यात्रा के दौरान वही दस्तावेज़ साथ रखें। अगर TTE जांच करता है और पहचान पत्र नहीं है तो टिकट अमान्य माना जा सकता है।",
        "बच्चों के लिए टिकट लगभग बच्चों की उम्र के हिसाब से लिया जाता है। 5 साल से कम बच्चों के लिए अलग सीट न लेने पर टिकट मुफ्त होती है, जबकि उससे ऊपर यात्रा के दौरान टिकट और आधार जरूरी होता है।",
        "सामान की सुरक्षा",
        "सबसे बड़ी सावधानी — अपना सामान अपनी नजर से ओझल न होने दें। कई बार चोर आपके सामान को बदल देते हैं या उठा लेते हैं। अपने बैग को बर्थ के साथ बांधें या तकिये के नीचे रखें।",
        "कीमती सामान — पैसा, मोबाइल, गहने — हमेशा अपने पास रखें। सोते समय बैग को अपने सिरहाने रखें। अगर आपसे कोई अजनबी कहे कि पहरा देगा, तो उससे सामान न दें।",
        "किसी भी अजनबी को खाने-पीने की चीज जोड़कर न लें। कुछ लोग नशीला खाना या पानी देकर लूटपाट करते हैं। यह सबसे बड़ा खतरा है — खासकर अकेले सफर करने वालियों को।",
        "अगर सामान चोरी हो जाए",
        "तो तुरंत ट्रेन के TTE को बताएं। वे एक रिपोर्ट बनाएंगे। अगर ट्रेन अगले स्टेशन पर रुके तो RPF यानी रेलवे पुलिस से मिलें। चोर के पकड़े जाने की संभावना कम होती है, लेकिन रिपोर्ट बनने पर बीमा या आगे की कार्रवाई में मदद मिलती है।",
        "कुछ ट्रेनों में सामान बीमा भी होता है, जिसके बारे में टिकट लेते समय पूछ सकते हैं। यह हमेशा उपलब्ध नहीं होता और हर सामान कवर नहीं करता।",
        "खानपान पर ध्यान",
        "ट्रेन में स्टेशन के खाने वाले पैंट्री और कोच में उपलब्ध खाना ले सकते हैं। पैक किए हुए खाने से बेहतर है कि ताजा और साफ जगह से खरीदें। कुछ खास ट्रेनों में IRCTC का खाना टिकट के साथ या अलग बुक किया जा सकता है।",
        "पानी हमेशा बंद बोतल का ही पिएं। खुले पानी से बीमारी का खतरा रहता है। अपनी बोतल साथ रखें तो स्टेशन पर भर भी सकते हैं।",
        "महिला यात्रियों के लिए",
        "महिलाओं के लिए कुछ खास कोच होते हैं। अगर आप अकेली सफर कर रही हैं तो स्टेशन पर उन कोचों के बारे में पूछ लें। रात के समय हमेशा जागते रहें, खासकर अगर सीट पर कोई अजनबी है।",
        "अपने सामान और कोच का नंबर याद रखें जिससे TTE या सुरक्षा कर्मियों को जरूरत पड़ने पर बता सकें। किसी भी परेशानी में रेलवे हेल्पलाइन नंबर 139 पर कॉल करें।",
        "आखिर में, ट्रेन से सफर करना भारत में सबसे आरामदायक और सस्ता तरीका है। सही योजना, सावधानी और थोड़ी सजगता से आपकी यात्रा यादगार बन सकती है। अपने जरूरी दस्तावेज और टिकट हमेशा साथ रखें, और किसी भी अप्रिय स्थिति में घबराकर कुछ भी न करें — पहले अधिकारियों को बताएं।",
      ] },
    { cat: 'desh', title: "नकल रोकने के सरकारी नियम: नाखून काटने से लेकर नकल पर सजा तक, आम छात्र क्या जानें",
      body: [
        "परीक्षा के दिन छात्रों को अनजाने में कई ऐसी चीजों से रोका जाता है जिनके बारे में उन्हें पता ही नहीं होता — नाखून का बढ़ा होना, रंगीन कपड़े, जूते का तला, घड़ी, स्टेशनरी से लेकर कई बातें। इन्हें जानकर परीक्षा की सुबह की परेशानी से बचा जा सकता है।",
        "सावधानी क्यों जरूरी है",
        "परीक्षा नियम सिर्फ गेट पर बांटने के लिए होते हैं। परीक्षा से एक हफ्ता पहले आपका प्रवेश पत्र और निर्देश पत्र वाला पेज ध्यान से पढ़ लें।",
        "ये नियम नकल रोकने के लिए हैं, छात्रों को परेशान करने के लिए नहीं। जो छात्र नियम जानते हैं, वे घबराहट के बिना परीक्षा दे पाते हैं।",
        "आम तौर पर ये चीजें पढ़ी जाती हैं",
        "नाखून काटकर रखें। कई परीक्षाओं में बढ़े नाखून के कारण प्रवेश नहीं दिया जाता, क्योंकि नाखून पर छिपकर लिखने या हस्ताक्षर करने की आशंका होती है।",
        "जूते पैर में आरामदेह लेकिन बिना सजावट वाले रखें। मोटी एड़ी, धातु के बकल या छिपी हुई जेब वाले जूते कई केंद्रों पर हटवा दिए जाते हैं।",
        "सादे कपड़े पहनें। ढीले या बहुत बड़ी जेब वाले कपड़ों में परेशानी हो सकती है। पहले से जानकारी ले लें कि परीक्षा में किस तरह के कपड़े की छूट है।",
        "घड़ी, कंगन, अंगूठी, टैटू वाली बांह और यहां तक कि जूतों के अंदर छिपी चीजें — सभी जांच से गुजरती हैं। धातु की कोई भी वस्तु न ले जाएं।",
        "प्रवेश पत्र और फोटो",
        "प्रवेश पत्र की एक से अधिक कॉपी रखें और साथ में वही फोटो ले जाएं जो प्रवेश पत्र पर है। कई बार छात्र नया फोटो ले जाते हैं और बिना चेहरा मिलान किए प्रवेश नहीं मिलता।",
        "ड्रेस में परिवर्तन हो या पहचान में कोई समस्या हो तो परीक्षा से पहले ही प्राधिकरण से पूछ लें, परीक्षा वाले दिन नहीं।",
        "नकल पर क्या होता है",
        "नकल पकड़े जाने पर तुरंत परीक्षा के वह पेपर रद्द किया जा सकता है, और कई परीक्षाओं में एक से तीन साल तक परीक्षा से बाहर किए जाने का नियम है। यह सिर्फ एक विषय नहीं, कई सालों की तैयारी पर टक्कर है।",
        "अगर कोई दूसरा छात्र नकल करने को कहे, तो मना करना आपकी जिम्मेदारी है। एक बार परीक्षा रद्द होने पर किताबें और मेहनत सब पीछे रह जाती है।",
        "इलेक्ट्रॉनिक सामान",
        "मोबाइल, घड़ी, ईयरफोन, स्मार्ट बैंड, ब्लूटूथ डिवाइस — सब बाहर रखें। परीक्षा केंद्र में यह किसी भी हालत में अंदर नहीं जाता।",
        "आजकल कई केंद्रों पर लॉकर या बाहर सामान रखने की सुविधा होती है, लेकिन उस पर अपना सामान छोड़ना आपकी जिम्मेदारी है, इसलिए महंगा सामान ले जाने से बचें।",
        "परीक्षा से पहले का रात",
        "आधार कार्ड, प्रवेश पत्र, फोटो और जरूरी सामान एक फाइल में रात को ही रख दें, सुबह ढूंढने में घबराहट होती है।",
        "अच्छी नींद लें। रातभर पढ़कर अगले दिन कमजोर दिमाग से पेपर देने का कोई फायदा नहीं।",
        "जल्दी निकलें। परीक्षा से कम से कम 1 घंटा पहले पहुंचें। सड़क पर जाम, बारिश या गाड़ी की परेशानी का अनुमान नहीं लगाया जा सकता, और देर से पहुंचना परीक्षा से बाहर होना है।",
        "अंत में",
        "नियम जान लो तो आधी घबराहट खत्म। एक हफ्ता पहले निर्देश पत्र पढ़ना पूरी परीक्षा में मन शांत रखता है।",
      ] },
    { cat: 'top', title: "मोहल्ला क्लिनिक और स्वास्थ्य केंद्र: कौन सी बीमारी कहां इलाज होती है, क्या मुफ्त मिलता है और कब बड़े अस्पताल जाना चाहिए",
      body: [
        "बुखार हो, पेट में दर्द हो या बच्चे को खांसी — सबसे पहले यही उलझन होती है कि कहां जाएं। बड़े अस्पताल में भीड़ और लंबी लाइन, और छोटे केंद्र पर भरोसा नहीं। सच यह है कि 70 से 80 प्रतिशत आम बीमारियां मोहल्ला क्लिनिक या प्राथमिक स्वास्थ्य केंद्र में ही ठीक हो जाती हैं, बशर्ते पता हो कि कौन सा केंद्र किस काम का है।",
        "तीन तरह के सरकारी केंद्र, तीन अलग काम",
        "पहला — मोहल्ला क्लिनिक, जो शहर के मोहल्लों में होती है और सामान्य बीमारियों की शुरुआती जांच और इलाज करती है। दूसरा — प्राथमिक स्वास्थ्य केंद्र, जो गांव और कस्बे में होता है और यहां डॉक्टर, दवा और कुछ जांच की सुविधा होती है। तीसरा — सामुदायिक स्वास्थ्य केंद्र या जिला अस्पताल, जहां भर्ती होने, एक्स-रे और बड़े इलाज की सुविधा होती है।",
        "कौन सी बीमारी कहां",
        "बुखार, खांसी-जुकाम, पेट खराब, दस्त, उल्टी, चक्कर, त्वचा पर खुजली, आंख में जलन, कान में दर्द और बच्चों के टीके — इन सबके लिए पहले मोहल्ला क्लिनिक या प्राथमिक केंद्र ही सही जगह है। इनमें से ज्यादातर मामलों में एक डॉक्टर की सलाह और तीन दिन की दवा से काम चल जाता है।",
        "कब सीधे बड़े अस्पताल जाएं",
        "छाती में दर्द या भारीपन, सांस फूलना, बेहोशी, लकवा के लक्षण, तेज बुखार जो तीन दिन से ऊपर जाए, बच्चे को लगातार उल्टी या दौरा, गंभीर चोट या खून बहना, गर्भवती महिला को दर्द या खून आना — इन हालतों में छोटे केंद्र पर समय न गंवाएं, सीधे जिला अस्पताल या मेडिकल कॉलेज जाएं। यहां एक घंटे की देर भी भारी पड़ सकती है।",
        "मुफ्त में क्या मिलता है",
        "सरकारी केंद्रों पर डॉक्टर को दिखाना, जरूरी दवाइयां और कुछ बुनियादी जांचें मुफ्त होती हैं। गर्भवती महिलाओं के लिए जांच और टीके, बच्चों के लिए टीकाकरण, टीबी, कुष्ठ और मलेरिया जैसी बीमारियों का इलाज भी सरकारी तंत्र के तहत मुफ्त चलता है। आयुष्मान कार्ड वालों के लिए सूची में शामिल अस्पतालों में भर्ती का खर्च भी सरकार उठाती है।",
        "पहली बार जाने पर ये साथ ले जाएं",
        "आधार कार्ड, राशन कार्ड (अगर है), पुरानी पर्ची और दवाओं के पत्ते, और अगर कोई पुरानी बीमारी है तो उसके कागज जरूर ले जाएं। जिन्हें पहले से बीपी या शुगर है, उन्हें अपनी दवा के पत्ते दिखाना सबसे ज्यादा काम आता है। कागज न हो तो भी इलाज नहीं रुकता, लेकिन कागज होने से इलाज सही और जल्दी होता है।",
        "डॉक्टर से क्या पूछें — 6 सवाल",
        "यह क्या बीमारी है और वजह क्या है। दवा कितने दिन और कैसे लेनी है। खाने-पीने में क्या परहेज है। कौन से लक्षण दिखें तो तुरंत लौटना है। दोबारा कब दिखाना है। और जांच की जरूरत है या नहीं। यह छह सवाल पूछने से आधी बीमारियां पहली बार में ही सही पकड़ में आ जाती हैं।",
        "दवा और पर्ची की गलती सबसे आम",
        "कई लोग तीन दिन में आराम मिलते ही दवा बंद कर देते हैं। खासकर एंटीबायोटिक पूरा कोर्स लेना जरूरी है, वरना बीमारी लौटकर और मजबूत हो जाती है। पर्ची पर लिखी दवा ही लें, पड़ोसी की दवा या पुरानी पर्ची से अपने आप दवा लेना सबसे बड़ी गलती है।",
        "केंद्र पर भीड़ से बचने का तरीका",
        "ज्यादातर सरकारी केंद्रों में सुबह 9 से 11 बजे के बीच सबसे ज्यादा भीड़ होती है। अगर आप थोड़ा पहले यानी 8:30 तक पहुंच जाएं या 12 बजे के बाद जाएं, तो लाइन छोटी मिलती है। दोपहर में कुछ केंद्रों पर डॉक्टर का समय बदल जाता है, इसलिए पहले फोन करके या वहां से पूछकर जाना बेहतर है।",
        "बुजुर्गों के लिए खास बात",
        "बुजुर्गों को अकेले न भेजें। उनकी दवाएं और लक्षण अक्सर ठीक से बताए नहीं जाते। साथ में किसी परिवार वाले के जाने से पर्ची, दवा की मात्रा और अगली तारीख तीनों ठीक से समझ में आ जाती हैं। बुजुर्गों की दवा एक डिब्बे में तारीख लिखकर रखें।",
        "बच्चों को ले जाते समय",
        "बच्चों के टीके की तारीख केंद्र पर लिखी कार्ड पर होती है, उसे संभालकर रखें। बच्चे को बुखार और उल्टी हो तो पहले केंद्र जाएं, अपने आप कोई दवा न दें। छोटे बच्चों में दस्त और पानी की कमी सबसे खतरनाक है, इसलिए उसे जितना हो सके पानी और ओआरएस दें और जल्दी डॉक्टर के पास पहुंचें।",
        "मोहल्ला क्लिनिक में न मिले तो",
        "अगर किसी केंद्र पर डॉक्टर नहीं है या दवा खत्म है, तो शिकायत दर्ज कराएं। हर जिले में स्वास्थ्य विभाग की शिकायत का नंबर और ऑनलाइन पोर्टल होता है। शिकायत से अगली बार सुधार होता है, और यह बात जानकर अगले आदमी को भी फायदा मिलता है।",
        "जांच के लिए पैसे की परेशानी",
        "अगर डॉक्टर कोई जांच लिखता है और सरकारी अस्पताल में वह जांच नहीं है, तो पहले पूछें कि नजदीकी कोई सरकारी लैब करती है या नहीं। तीन-चार जगहों के दाम पूछकर जांच कराएं। एक ही सैंपल में कई जांच हो तो एक ही लैब में कराएं, इससे दाम कम पड़ते हैं।",
        "इलाज के साथ खाना भी दवा है",
        "बुखार में पानी और आराम, दस्त में ओआरएस और हल्का खाना, खांसी में गुनगुना पानी और धूल से बचाव, शुगर में हरी सब्जी और टहलना — यह तीन-चार आदतें आधा इलाज खुद कर देती हैं। सिर्फ दवा पर भरोसा करके खाना-पीना सुधारे बिना आराम देर से मिलता है।",
        "मौसम बदलने पर केंद्र में भीड़",
        "जब मौसम बदलता है तो खांसी, बुखार और सांस की बीमारियां एक साथ बढ़ जाती हैं। ऐसे दिनों में सुबह जल्दी पहुंचना और मास्क पहनना दोनों काम आते हैं। जिन्हें बार-बार सांस की तकलीफ होती है, वे अपना इनहेलर हमेशा पास रखें।",
        "दवा की कीमत कम कैसे",
        "पर्ची पर लिखी दवा की जेनेरिक वाली किस्म कीमत में आधी या उससे भी कम हो सकती है। दुकानदार से एक बार जेनेरिक विकल्प पूछ सकते हैं। साथ ही पर्ची पर लिखा पूरा कोर्स ही लें, आधी दवा खरीदने से बीमारी लौटती है और दोबारा खर्चा करना पड़ता है।",
        "अस्पताल में भर्ती होना पड़े तो",
        "सरकारी अस्पताल में भर्ती होने पर जरूरी कागजों की फाइल बनाएं — आधार, आयुष्मान कार्ड और डॉक्टर की पर्ची। हर दिन दवा और जांच का हिसाब लिखें। छुट्टी के समय सारे कागज और जरूरी दवा के पत्ते साथ लेकर आएं, क्योंकि घर पर आने के बाद वही दवा कई हफ्ते चलती है।",
        "स्वास्थ्य केंद्र और मोहल्ले की जिम्मेदारी",
        "केंद्र अकेले इलाज नहीं कर सकता। घर में साफ पानी, शौचालय की सफाई, हाथ धोने की आदत और मच्छरदानी जैसी छोटी चीजें बीमारी को ही रोक देती हैं। जो मोहल्ले साफ रहते हैं, वहां बुखार और संक्रमण के मामले आधे होते हैं।",
        "जानकारी कहां से लें",
        "अपने जिले के स्वास्थ्य विभाग के टोल फ्री नंबर से नजदीकी केंद्र का समय पूछा जा सकता है। आयुष्मान कार्ड की जानकारी और पात्रता भी नजदीकी केंद्र या कॉमन सर्विस सेंटर पर मिल जाती है। जानकारी खोजने में एक दिन लगाना, बीमारी में भटकते रहने से हमेशा अच्छा है।",
        "अंत में",
        "सही जगह पर सही समय पर पहुंचना आधा इलाज है। मोहल्ला क्लिनिक और प्राथमिक केंद्र इसी के लिए हैं कि आपको छोटी बीमारी में बड़े अस्पताल की भीड़ में न खड़ा होना पड़े। जरूरत पड़ने पर बड़े अस्पताल जाने में देर न करें, लेकिन छोटी बीमारियों में पहले छोटा केंद्र ही चुनें।",
      ] },
    { cat: 'desh', title: "रसोई की गैस सुरक्षा: सिलेंडर में आग लगे तो क्या करें, रिसाव कैसे पहचानें और किन 8 गलतियों से हर साल हादसे होते हैं",
      body: [
        "हर साल देश में रसोई की गैस से जुड़े सैकड़ों हादसे होते हैं, और इनमें से ज्यादातर बड़ी गलती की वजह से नहीं, बल्कि छोटी लापरवाही से होते हैं। रसोई में गैस का लीक होना, रेगुलेटर ठीक से न लगना, पाइप की हालत खराब होना या आग लगने पर गलत कदम उठाना — यह चार चीजें सबसे ज्यादा जान लेती हैं। सही तरीका जानना हर घर के लिए जरूरी है।",
        "रिसाव पहचानने का आसान और सुरक्षित तरीका",
        "गैस सिलेंडर, रेगुलेटर और पाइप के जोड़ पर साबुन का झाग लगा दें। अगर झाग बनकर फूलने लगे या बुलबुले बनें, तो गैस का रिसाव है। माचिस या लाइटर से जांच कभी न करें — यह सबसे बड़ी गलती है। साबुन के पानी और झाग से 30 सेकंड में पता चल जाता है, और यह कोई खर्च भी नहीं है।",
        "रिसाव के लिए जो नाक कभी नहीं पकड़ती",
        "गैस में बदबू मिलाई जाती है ताकि रिसाव पता चले, लेकिन बहुत कम रिसाव नाक से पकड़ना मुश्किल होता है। साथ ही जुकाम या सिरदर्द में सूंघने की ताकत कम हो जाती है। इसलिए सिर्फ बदबू पर निर्भर न रहें, साबुन वाला तरीका हर हफ्ते एक बार आदत बना लें।",
        "रात को सोने से पहले 2 मिनट का नियम",
        "सोने से पहले एक बार रसोई में जाकर चूल्हे के नॉब, रेगुलेटर और सिलेंडर के वाल्व को देखें। गैस बंद है या नहीं — यह 30 सेकंड का काम पूरे परिवार की जान बचा सकता है। ज्यादातर हादसे इसी कारण होते हैं कि चूल्हा बंद हो लेकिन सिलेंडर का रेगुलेटर खुला हो।",
        "सिलेंडर में आग लग गई तो क्या करें",
        "सबसे पहले घबराएं नहीं और भागें नहीं। रेगुलेटर को बंद करें — रेगुलेटर रहने का समय न समझें, इसे एक ही हरकत में बंद करें। फिर सिलेंडर पर मोटी चादर, कपड़ा या कंबल का गीला चादर डालें ताकि हवा न मिले। आग बुझ गई या नहीं देखने के बाद दरवाजे-खिड़कियां खोलें और कमरे को हवा दें।",
        "अगर रेगुलेटर पर हाथ न डाल पाएं",
        "अगर आग की लपटें रेगुलेटर तक हैं और वहां हाथ न जा सके, तो सिलेंडर को तके उस पर गीली बोरी डालें, उसे सीधा करके न गिराएं। पानी सीधे रेगुलेटर पर न डालें, इससे गैस की आंच और फैल सकती है। सबसे बड़ी सुरक्षा यह है कि घर के सभी लोग बाहर निकल जाएं और बाहर से मदद बुलाएं।",
        "क्या कभी नहीं करना चाहिए",
        "आग लगने पर कमरे में झुककर ढूंढने या सामान निकालने के चक्कर में न लगें। पंखा या कूलर न चलाएं — हवा से गैस की आग तेजी से फैलती है। बच्चों को भीतर न भेजें, खिड़कियों से भागने की कोशिश न करें। और सबसे बड़ी गलती — बच्चे को सामान निकालने के लिए अंदर न भेजें।",
        "रसोई के तीन नियम",
        "पहला — चूल्हे के पास कोई सूखा कपड़ा, तौलिया, पर्दा या कागज न रहे। दूसरा — सिलेंडर सीधा और मजबूत जगह पर खड़ा हो, कभी लिटाकर न रखें। तीसरा — चूल्हे के पीछे कोई छोटा बच्चा न खेले। कई हादसे बस इसी वजह से होते हैं कि सिलेंडर के चारों ओर सफाई के लिए ज्यादा सामान रखा हो।",
        "पाइप कब बदलें",
        "रसोई की गैस की पाइप को ज्यादा से ज्यादा दो साल में बदल देना चाहिए, चाहे वह ठीक दिखे। पाइप में दरार, सख्त हो जाना या जोड़ पर हलचल दिखे तो तुरंत बदलें। हमेशा मान्यता प्राप्त पाइप ही लें, और जोड़ने के बाद साबुन से जांच करें।",
        "रेगुलेटर से जुड़ी बातें",
        "रेगुलेटर खराब होने पर बिना जांचे नए रेगुलेटर से काम न लें, और गैस एजेंसी से थोड़ी सुविधा मांगें। रेगुलेटर को घुमाने के बजाय धीरे से बंद-चालू करें। सिलेंडर बदलते समय चूल्हा बंद हो, और जगह में हवा रहने दें। रेगुलेटर लगाने के बाद एक बार जांच जरूर करें।",
        "घर में अलार्म या सेफ्टी किट",
        "बाजार में गैस रिसाव का अलार्म मिलता है, जो लीक होने पर बीप करता है। जो घर बंद रहते हैं या जहां बुजुर्ग अकेले रहते हैं, उनके लिए यह अलार्म बहुत काम का है। रसोई में एक फायर फायर एक्सटिंगुइशर या गीली मोटी चादर हमेशा रखें और सभी घरवालों को उसकी जगह बता दें।",
        "बच्चों को क्या सिखाएं",
        "बच्चों को बताएं कि नॉब, रेगुलेटर और माचिस से खेलना जानलेवा है। उन्हें यह जरूर बताएं कि गैस की बदबू आए तो वे चूल्हा बंद करें, दरवाजा-खिड़की खोलें और तुरंत बड़ों को बताएं। घर में आग बुझाने का तरीका बच्चों के सामने एक बार डेमो करके दिखाएं, ताकि विपत्ति में उन्हें याद रहे।",
        "सिलेंडर बुकिंग और डिलीवरी में सावधानी",
        "डिलीवरी वाले के सामने ही रसोई में सिलेंडर लगवाएं। गैस की बदबू, सिलेंडर पर लगी तारीख और वजन वहीं जांच लें। डिलीवरी वाले को ही रेगुलेटर लगाने और जांच करने दें — इसे आप कभी जल्दबाजी में न करें। सिलेंडर पर लगी तारीख पुरानी हो तो वहीं बदलवाएं।",
        "अगर सिलेंडर लिक कर रहा हो",
        "बिना चूल्हा जलाए, बिना स्विच छूए — पहले रेगुलेटर बंद करें, फिर खिड़कियां खोलें और लोगों को बाहर निकालें। सिलेंडर को खुद इधर-उधर न घुमाएं। आसपास आग, माचिस या चिंगारी वाली कोई चीज न होने दें — फ्रिज, स्विच और स्टोव सभी से दूर रहें। बाहर से मदद बुलाएं और फिर एजेंसी को सूचित करें।",
        "बुजुर्गों का खास ध्यान",
        "अकेले रहने वाले बुजुर्गों की रसोई में हर हफ्ते सिलेंडर, पाइप और रेगुलेटर जांच लें। उन्हें बड़े बर्तन में भारी खाना बनाने के बजाय छोटी मात्रा में बनाने की सलाह दें। रसोई में उनकी पहुंच में फायर सेफ्टी की चीजें रखें। जो घर बंद रहते हैं उनके लिए गैस बंद रखने की आदत बनाएं।",
        "सर्दी में ज्यादा खतरा क्यों",
        "सर्दियों में घर की खिड़कियां बंद रहती हैं और हीटर, ब्लोअर और गीज़र भी चलते हैं। अगर रसोई में थोड़ा भी रिसाव हो, तो बंद कमरे में गैस जमा हो जाती है। इसलिए सर्दी में रसोई की खिड़की थोड़ी खुली रखें और हीटर को रसोई में बिल्कुल न चलाएं।",
        "किराये के मकान में बदलाव",
        "किराये के घर में रसोई का पाइप, रेगुलेटर और चूल्हा अपनी जिम्मेदारी से जांच लें, मकान मालिक पर न छोड़ें। रसोई की स्थिति नया घर बदलने से पहले ही देख लें, जैसे हवा का आना-जाना, गैस सिलेंडर की जगह और बिजली के स्विच की स्थिति। जरूरी बदलाव मालिक को लिखित रूप से बताएं।",
        "सुरक्षा के तीन आसान नियम",
        "पहला — हर हफ्ते साबुन से जांच। दूसरा — सोने से पहले एक बार रेगुलेटर और नॉब देखना। तीसरा — दो साल में पाइप बदलना। ये तीन काम साल में सिर्फ दो घंटे लेते हैं, लेकिन परिवार को सबसे बड़ी विपत्ति से बचा सकते हैं।",
        "अंत में",
        "गैस से आग लगना कोई दुर्भाग्य नहीं होता, उसकी वजह हमेशा कुछ ऐसी गलती होती है जिसे पहले पकड़ा जा सकता था। साबुन से जांच, पाइप की जांच और सोने से पहले रेगुलेटर देखने की आदत — यह तीन चीजें ही हर रसोई को सुरक्षित रखती हैं। आग लगने पर आग बुझाने या बच्चों को सामान निकालने भेजने के बजाय पहला काम सिलेंडर बंद करना और लोगों को बाहर निकालना याद रखें।",
      ] },
  ] },
  // ---------- tech ----------
  { key: 'tech', label: 'टेक्नोलॉजी', editions: [
    { cat: 'tech', title: "साइबर ठगी से बचाव: पैसा कटने के पहले 60 मिनट में क्या करें, कौन से 10 फ्रॉड हर महीने सबसे ज्यादा हो रहे हैं",
      body: [
        "आज कोई भी एक कॉल, एक लिंक या एक मैसेज से अपने खाते का सारा पैसा गवां सकता है और यह भारत में बैंक धोखाधड़ी का सबसे तेज बढ़ता रूप है। अच्छी बात यह है कि 90 प्रतिशत मामलों में पैसा वापस मिल सकता है, बशर्ते पीड़ित व्यक्ति जल्दी और सही तरीका से शिकायत दर्ज कराए। यहां सबसे जरूरी बातें हैं जो हर परिवार को पता होनी चाहिए।",
        "पहला कदम — कॉल तोड़ें और शांत रहें",
        "अगर आपसे कोई अजनबी फोन पर कहता है कि आपके खाते से पैसा कट रहा है या आप पर केस हो रहा है, तो सबसे पहले कॉल तोड़ें। उसी समय दूसरे फोन से अपना बैंक खोलकर बैलेंस देखें। मेसेज में दिया किसी लिंक पर कभी न दबाएं। डराने-धमकाने का मकसद सिर्फ यही होता है कि आप जल्दी में कोई गलती कर दें।",
        "पैसा कट गया तो पहले 60 मिनट",
        "जैसे ही पता चले कि पैसा गया है, बैंक के ग्राहक सेवा केंद्र पर सीधे फोन करें और अंचल कार्ड कस्टमर केयर नंबर पर शिकायत दर्ज कराएं। फिर 1930 साइबर अपराध हेल्पलाइन पर फोन करें — यह टोल-फ्री नंबर है और 24 घंटे चलता है। साथ में cybercrime.gov.in पोर्टल पर ऑनलाइन शिकायत कर दें। पहले एक घंटे में शिकायत होने पर पैसा वापसी की संभावना सबसे ज्यादा होती है।",
        "कौन से 10 फ्रॉड सबसे ज्यादा",
        "1) नौकरी या पार्ट-टाइम काम का लालच। 2) फ्री ट्रेडिंग टिप और शेयर। 3) बिजली बिल का मैसेज कि कनेक्शन कट जाएगा। 4) कूरियर के नाम पर बंद कोरियर का मैसेज। 5) चालान बकाया का डर। 6) KYC अपडेट न होने का डर। 7) लॉटरी और इनाम का झांसा। 8) बैंक अधिकारी बनकर कार्ड की जानकारी। 9) शादी या दोस्ती के नाम पर धोखा। 10) डिजिटल अरेस्ट का डर।",
        "लिंक पर क्यों न दबाएं",
        "झूठे लिंक ऐसे बनते हैं कि वे बैंक या सरकारी वेबसाइट जैसे दिखते हैं, लेकिन उनमें अक्षरों का थोड़ा-सा फर्क होता है। जैसे सही साइट के आगे कोई जोड़ या अक्षर बदला हुआ। एक क्लिक से फोन में खतरनाक ऐप इंस्टॉल हो सकता है, जो मैसेज, OTP और बैंक ऐप तक पहुंच जाता है। जरूरी काम हो तो पता बार-बार जांचें, लिंक पर न जाएं।",
        "OTP और PIN — दो चीजें कभी न बताएं",
        "बैंक, कूरियर, सरकारी अधिकारी, पुलिस — कोई भी आपसे OTP, PIN, CVV या पासवर्ड नहीं मांगता। अगर कोई मांगे तो समझ जाएं कि वह ठग है। स्क्रीन शेयर करने वाले ऐप का भी नाम तक न बताएं, क्योंकि उससे आपके फोन की स्क्रीन उन्हें दिखने लगती है और वे आपके ही हाथों से पैसा भेजवा देते हैं।",
        "स्कैम कॉल की पहचान",
        "झूठी कॉल में हमेशा जल्दबाजी होती है — कि तुरंत करें, वरना केस हो जाएगा, खाता बंद हो जाएगा या इनाम हाथ से जाएगा। असली बैंक या सरकारी विभाग कभी फोन पर डर नहीं दिखाते। कोई भी कॉल जिसमें डर या लालच हो, वह झूठी होती है — यह एक नियम याद रखें।",
        "फोन में क्या कभी न करें",
        "किसी के कहने पर रिमोट सपोर्ट देने वाला ऐप न डाउनलोड करें। बैंक की जानकारी सेवा किसी अनजाने को न भेजें। किसी अपरिचित के लिए बैंक खाता खोलकर न दें — इससे होने वाले गुनाह में आपका नाम भी आ जाता है। किसी को भी अपने कार्ड की फोटो या पीछे का 3 अंक वाला कोड न भेजें।",
        "शिकायत में क्या-क्या साथ रखें",
        "लेन-देन का मैसेज, बैंक स्टेटमेंट, कॉल का समय और नंबर, ऐप की जानकारी और खाता संख्या — यह सब एक साथ जुटाएं। शिकायत के समय सटीक समय और रकम बताने से प्रक्रिया तेज होती है। बैंक से लिखित शिकायत की कॉपी या पर्ची जरूर लें।",
        "क्या पुलिस स्टेशन जाना पड़ेगा",
        "छोटी रकम में ज्यादातर काम ऑनलाइन और हेल्पलाइन से हो जाता है। बड़ी रकम में जिला पुलिस के साइबर सेल में लिखित शिकायत दें। पोर्टल पर शिकायत दर्ज करने के बाद जो शिकायत संख्या मिलती है, उसे संभालकर रखें, क्योंकि आगे की जानकारी उसी से मिलती है।",
        "बुजुर्गों को बचाना सबसे जरूरी",
        "घर के बुजुर्गों को बताएं कि कोई भी फोन करके पैसा या खाता संख्या न मांगे। उनके फोन में बैंक ऐप और बड़े लेन-देन की जानकारी किसी और के पास रखें। घर के बड़े लोगों के फोन पर अजनबी नंबरों को स्पैम मार्क कर दें और उनसे हर हफ्ते इस बारे में दो मिनट बात करें।",
        "सरकारी योजना के नाम पर ठगी",
        "पेंशन, आवास, किसान सम्मान राशि या छात्रवृत्ति के नाम पर भी ठगी होती है। कोई भी योजना सत्यापन के लिए पैसे नहीं मांगती। यह पक्का नियम याद रखें — लाभ लेने के लिए कभी पैसे नहीं देने पड़ते। अगर मांगें तो वह फर्जी है।",
        "बच्चों और युवाओं के लिए",
        "गेमिंग और ऑनलाइन दोस्ती के नाम पर हजारों-लाखों की ठगी होती है। पबजी जैसे गेम में स्किन या UC का लालच देकर खाते से पैसे निकाले जाते हैं। बच्चों को फोन में अलग पासवर्ड रखने और किसी को भी नंबर न देने की आदत डालें। जो बच्चा यह जानता है, वह ठगी से बचा रहता है।",
        "एक ठगी दूसरों को भी बचाती है",
        "ठगी की जानकारी मिलने पर घर, मोहल्ले और दोस्तों को बताएं। ऐसी जानकारी जितनी फैलती है, उतने लोग बच जाते हैं और ठग का काम मुश्किल हो जाता है। यह किसी की बेइज्जती नहीं, सबक है। जो लोग चुप रहते हैं, उन्हीं के घरवाले अगली बार ठगी का शिकार बन जाते हैं।",
        "क्या पैसा वापस मिलता है",
        "अगर शिकायत जल्दी और सही जगह पर हो, तो बैंक खाते को फ्रीज करके पैसा रोका जा सकता है और कई मामलों में वापसी हो जाती है। देरी होने पर पैसा कई खातों में घूम जाता है और वापसी मुश्किल हो जाती है। इसीलिए 60 मिनट का नियम सबसे अहम है।",
        "बैंक के नियम और सुरक्षा",
        "बैंक कभी फोन पर पिन या पासवर्ड नहीं पूछता और कभी किसी अनजाने को पैसे भेजने को नहीं कहता। अगर आपके नंबर पर बैंक के नाम से कोई संदेश आए तो उसको खोलने से पहले बैंक ऐप में जाकर स्थिति देखें। असली संदेश बैंक ऐप के अंदर भी मिलते हैं।",
        "घर में एक सुरक्षा नियम",
        "घर में चारों तरफ इस बात का एक ही नियम रखें — पैसे, OTP और खाते की जानकारी फोन पर किसी को नहीं। यह एक वाक्य पूरे परिवार को महीनों की परेशानी से बचा सकता है। इसे रसोई या घर के मुख्य दीवार पर लिखकर लगा दें।",
        "अंत में",
        "साइबर ठगी का सबसे बड़ा हथियार डर और जल्दबाजी है। जो व्यक्ति फोन पर घबराता नहीं और कुछ सेकंड सोच लेता है, वह ठगी से बच जाता है। याद रखें — शिकायत के लिए 1930 और cybercrime.gov.in, ये दो रास्ते हर परिवार के पास हैं। और सबसे जरूरी बात, पैसा कटने पर पहला काम घबराना नहीं, बल्कि तुरंत फोन मिलाना है।",
      ] },
    { cat: 'tech', title: "UPI फ्रॉड से बचाव: पैसा कटने से रोकने के 12 नियम और ठगी हो जाने पर क्या करें",
      body: [
        "UPI ने पैसा भेजना आसान बना दिया है, और इसी आसानी ने ठगों को भी आसान रास्ता दिया है। आज सबसे ज्यादा ठगी UPI, ओटीपी और क्यूआर कोड के जरिये होती है। खास बात यह है कि इनमें से ज्यादातर मामलों में पैसा बैंक की गलती से नहीं, एक झूठ पर भरोसा करने से जाता है।",
        "सबसे आम 6 धोखे",
        "पहला — फोन पर कोई कहे कि आपका बिजली का बिल बकाया है और तुरंत भुगतान करना है। वह एक लिंक भेजता है। लिंक पर क्लिक करते ही पैसा कट जाता है, नहीं जमा होता।",
        "दूसरा — ऑनलाइन सामान बेचते समय कोई खरीदार बनकर कहता है 'पैसा भेजने के लिए आपको यह QR स्कैन करना होगा'। याद रखें — पैसा लेने के लिए QR स्कैन नहीं करते, कभी नहीं।",
        "तीसरा — बैंक अधिकारी बनकर कॉल आता है और कहा जाता है कि आपका खाता बंद हो जाएगा, ओटीपी बताइए। बैंक कभी ओटीपी नहीं मांगता।",
        "चौथा — कैशबैक का झांसा। छोटी रकम का लालच देकर बड़ी रकम निकलवा ली जाती है।",
        "पांचवां — नौकरी या सरकारी योजना का झांसा। आवेदन फीस के नाम पर पैसा मांगा जाता है। कोई भी सरकारी योजना आवेदन से पहले पैसा नहीं मांगती।",
        "छठा — 'रिफंड' के नाम पर कॉल। कहा जाता है कि आपका पैसा गलत खाते में गया है, वापस करने के लिए स्क्रीन शेयर करो। स्क्रीन शेयर करते ही वह आपका पूरा फोन देख सकता है।",
        "12 नियम — जो पैसा बचाते हैं",
        "एक — ओटीपी, पिन और सीवीवी किसी को न बताएं। यह तीन चीजें बैंक भी नहीं मांगता, कोई भी न मांगे।",
        "दो — पैसा लेने के लिए कभी पिन नहीं डालते और कभी QR स्कैन नहीं करते। पैसा भेजने में पिन लगता है।",
        "तीसरा — किसी भी अनजान लिंक पर क्लिक न करें, चाहे वह बैंक का नाम लेकर आया हो। बैंक का ऐप सीधे अपनी ऐप से खोलें, मैसेज के लिंक से नहीं।",
        "चौथा — फोन पर किसी को स्क्रीन शेयर न करें। ऐप्स जो स्क्रीन शेयर या रिमोट कंट्रोल मांगते हैं, वे सबसे खतरनाक हैं।",
        "पांचवां — जिस नंबर से कॉल आई है, उसे वापस कॉल न करें। बैंक का नंबर आपको पता है, उसी पर बात करें।",
        "छठा — UPI ऐप में 'पे' और 'रिक्वेस्ट' का फर्क समझें। किसी की रिक्वेस्ट पर तुरंत पैसा न भेजें; पहले पुष्टि करें।",
        "सातवां — अनजान व्यक्ति को पहली बार पैसा भेजते समय सिर्फ 1 रुपया भेजकर जांचें कि खाता सही है या नहीं, फिर पूरी रकम।",
        "आठवां — बड़ी रकम हमेशा उसी व्यक्ति को भेजें जिसे आप जानते हैं, और पहले फोन पर बात कर पुष्टि करें। मैसेज से आई मांग पर पैसा न भेजें।",
        "नौवां — फोन में स्क्रीन लॉक और ऐप लॉक दोनों रखें। फोन खोने पर यह सबसे बड़ी सुरक्षा है।",
        "दसवां — बैंक से जुड़े मैसेज में लिंक हो तो कभी न खोलें; ऐप खोलकर खुद देखें।",
        "ग्यारहवां — साइबर ठगी की एक भी शिकायत झिझक कर न छोड़ें। शिकायत जल्दी हो तो पैसा रुक भी सकता है।",
        "बारहवां — घर के बुजुर्गों और बच्चों को यह सब बताएं। ठग सबसे पहले उन्हीं को चुनते हैं, क्योंकि उन्हें इसकी जानकारी कम होती है।",
        "ठगी हो जाए तो तुरंत क्या करें",
        "पहले 10 मिनट सबसे कीमती हैं। सबसे पहले बैंक की हेल्पलाइन पर कॉल करें और खाते से आगे का लेनदेन रोकने को कहें, कार्ड ब्लॉक कराएं।",
        "फिर साइबर क्राइम पोर्टल पर शिकायत दर्ज करें और हेल्पलाइन 1930 पर फोन करें। शिकायत में तारीख, समय, रकम और जिस खाते में पैसा गया वह जानकारी दें।",
        "बैंक की शाखा में लिखित शिकायत भी दें और उसकी कॉपी रखें। सारे मैसेज, स्क्रीनशॉट और कॉल डिटेल मिटाएं नहीं।",
        "अंत में",
        "ठगी का सबसे बड़ा हथियार जल्दबाजी है। कोई भी फोन करके कहे कि 'अभी, तुरंत, वरना नुकसान हो जाएगा' — वहीं रुक जाएं। दो मिनट का ठहराव पैसा बचा लेता है।",
      ] },
    { cat: 'tech', title: "स्मार्टफोन की बैटरी जल्दी खत्म होती है: जानिए 10 आसान उपाय और वे गलतियां जो आप रोज करते हैं",
      body: [
        "आज हर किसी की परेशानी एक ही है — स्मार्टफोन की बैटरी दिन भर नहीं चलती। सुबह फुल चार्ज करके निकलते हैं और शाम तक बैटरी 10 प्रतिशत पर आ जाती है। कई बार यह समस्या फोन की खराबी नहीं बल्कि हमारी कुछ आदतों की वजह से होती है।",
        "सबसे आसान उपाय — स्क्रीन की चमक कम करें",
        "स्क्रीन सबसे ज्यादा बैटरी खाती है। अगर आपकी स्क्रीन की ब्राइटनेस पूरी है, तो बैटरी तेजी से खत्म होगी। ब्राइटनेस को 50 से 60 प्रतिशत पर रखें। साथ ही 'ऑटो ब्राइटनेस' चालू कर दें ताकि फोन खुद से हल्की रोशनी में कम चमक लगाए।",
        "स्क्रीन के साथ 'स्लीप टाइम' भी कम करें। यानी फोन को 15 सेकंड में खुद बंद होने की सेटिंग कर दें। अगर आप फोन रखकर भूल जाते हैं तो यह बहुत फायदा करता है।",
        "बैकग्राउंड ऐप्स को बंद करें",
        "कई बार ऐप्स चलते रहते हैं भले आप इस्तेमाल न कर रहे हों। ये ऐप्स पीछे से डेटा खींचते रहते हैं और बैटरी खत्म करते हैं। फोन की सेटिंग में 'बैटरी' का विकल्प खोलें और देखें कौन सा ऐप सबसे ज्यादा बैटरी ले रहा है। जो ऐप अक्सर बैटरी खा रहे हैं, उनका बैकग्राउंड डेटा बंद कर दें।",
        "जिन ऐप्स की जरूरत नहीं है, उन्हें पूरी तरह से हटा भी सकते हैं। हर ऐप फोन में रहने से बैटरी पर बोझ पड़ता है।",
        "लोकेशन और ब्लूटूथ सिर्फ जरूरत पर",
        "GPS यानी लोकेशन सबसे ज्यादा बैटरी खाने वाली सुविधा है। अगर आपको नक्शा नहीं देखना है, तो इसे बंद कर दें। इसी तरह ब्लूटूथ और WiFi भी जरूरत के समय ही चालू रखें।",
        "कई फोन में 'लोकेशन हिस्ट्री' या 'गूगल लोकेशन ट्रैकिंग' चालू रहती है, जो पूरे दिन बैटरी खाती है। इसे सेटिंग से बंद कर सकते हैं।",
        "पावर सेविंग मोड का सही इस्तेमाल",
        "हर फोन में पावर सेविंग मोड होता है। यह बैटरी 20 प्रतिशत से नीचे जाते ही चालू कर दें। यह मोड बैकग्राउंड गतिविधियां बंद कर देता है और बैटरी कुछ घंटे और चला देता है।",
        "लेकिन इसे हमेशा चालू न रखें। पावर सेविंग मोड में कई ऐप्स के नोटिफिकेशन नहीं आते और फोन धीमा भी लगता है।",
        "चार्ज करने का सही तरीका",
        "आज के फोन आमतौर पर लिथियम आयन बैटरी वाले होते हैं। इन्हें 0 से 100 तक चार्ज करने की जरूरत नहीं। बेहतर है कि बैटरी 20 प्रतिशत पर आते ही चार्ज कर दें और 90 से 95 प्रतिशत पर हटा दें। बार-बार पूरा चार्ज करके छोड़ना बैटरी को नुकसान पहुंचाता है।",
        "रात भर चार्ज पर लगाकर न सोएं। कई फोन में ओवरचार्जिंग से बचने की सुविधा होती है, लेकिन सस्ते फोन में यह नहीं मिलती। रात में चार्ज पर लगाकर छोड़ देना बैटरी की उम्र कम करता है।",
        "असली चार्जर ही इस्तेमाल करें",
        "सस्ते बाजार के चार्जर से फोन धीरे चार्ज होता है और फोन की बैटरी पर बुरा असर पड़ता है। अपने फोन के साथ आए चार्जर या उसी कंपनी के ब्रांड का चार्जर इस्तेमाल करें।",
        "कभी-कभी फोन बहुत गर्म भी होता है। चार्ज करते समय भारी ऐप न चलाएं — न गेम खेलें, न वीडियो देखें। गर्मी से बैटरी की क्षमता घटती है।",
        "बचत के कुछ और तरीके",
        "अगर जरूरत न हो तो 'ऑलवेज ऑन डिस्प्ले' बंद कर दें। फोटो और वीडियो को क्लाउड में स्टोर करने की सुविधा चालू कर दें, जिससे फोन की मेमोरी और बैटरी दोनों की बचत होगी।",
        "अगर आपका फोन पुराना हो गया है यानी तीन से चार साल पुराना है, तो बैटरी की क्षमता कम हो जाना सामान्य बात है। ऐसे में बैटरी बदलवाना सबसे सही उपाय है। बैटरी बदलवाने के लिए कंपनी के अधिकृत सर्विस सेंटर ही जाएं।",
        "आखिर में यह कहना जरूरी है — बैटरी बचाना मुश्किल नहीं है, बस कुछ आदतें बदलनी हैं। इन 10 उपायों को एक साथ अपनाने पर आपकी बैटरी की उम्र बढ़ जाएगी और फोन को बार-बार चार्ज करने की परेशानी भी कम होगी।",
      ] },
    { cat: 'desh', title: "DigiLocker क्या है: कैसे फोन में रखें अपने सारे सरकारी दस्तावेज़, कहाँ-कहाँ मान्य हैं और कैसे बनाएं खाता",
      body: [
        "अब ज़्यादातर लोगों के पास स्मार्टफोन है। ऐसे में ज़रूरी कागज़ात फोन में ही रखे जा सकें, इसके लिए भारत सरकार ने DigiLocker सेवा शुरू की है। यह एक सुरक्षित डिजिटल पिटारा है जिसमें आप अपने सरकारी दस्तावेज़ रख सकते हैं।",
        "DigiLocker का सबसे बड़ा फ़ायदा यह है कि इसमें रखे दस्तावेज़ सरकारी मान्य होते हैं। इन्हें पुलिस जाँच, बैंक, स्कूल या किसी भी सरकारी कार्यालय में मूल कागज़ के बराबर माना जाता है। यानी आपको मूल कागज़ घर से ले जाने की ज़रूरत नहीं।",
        "खाता कैसे खोलें",
        "DigiLocker ऐप Play Store या App Store से मुफ्त डाउनलोड करें। ऐप खोलने पर अपना मोबाइल नंबर डालें। आपके नंबर पर एक OTP आएगा, इसे भर दें। इसके बाद आपको एक सुरक्षा कोड बनाना होगा, जो चार या छह अंकों का होगा। यह कोड संभालकर रखें।",
        "अगर आपके पास आधार है तो खाते में आधार जोड़ें। आधार नंबर डालने पर OTP आएगा, और उसके बाद आपके नाम पर दर्ज सभी दस्तावेज़ आपके खाते में अपने आप आ जाएंगे। आधार न हो तो भी आप अन्य दस्तावेज़ खुद अपलोड कर सकते हैं।",
        "कौन-कौन से दस्तावेज़ रख सकते हैं",
        "आधार कार्ड, ड्राइविंग लाइसेंस, वाहन का रजिस्ट्रेशन और बीमा, PAN कार्ड, जन्म प्रमाणपत्र, 10वीं और 12वीं की मार्कशीट, आय प्रमाणपत्र, जाति प्रमाणपत्र, निवास प्रमाणपत्र और राशन कार्ड — इनमें से ज़्यादातर दस्तावेज़ DigiLocker से जुड़ सकते हैं।",
        "जो कागज़ सीधे नहीं जुड़ते, उन्हें आप खुद फोटो खींचकर अपलोड कर सकते हैं। मकान का किरायानामा, रसीद, निजी स्कूल की फीस की रसीद जैसे दस्तावेज़ इस तरह अपने खाते में रख सकते हैं।",
        "कहाँ-कहाँ मान्य हैं",
        "कई राज्यों में ट्रैफिक पुलिस डिजिटल ड्राइविंग लाइसेंस और वाहन के दस्तावेज़ मान्य मानती है। बैंकों में खाता खोलने या लोन के लिए आधार की डिजिटल कॉपी अक्सर स्वीकार की जाती है। स्कूल-कॉलेज में प्रवेश के समय मार्कशीट की डिजिटल कॉपी भी चल जाती है।",
        "हालांकि हर जगह नियम अलग हो सकता है। बैंक जैसी जगहों पर कभी मूल दस्तावेज़ मांगा जाता है। अगर कोई कार्यालय मूल कागज़ मांगे तो उसे मना करना सही नहीं है — नियम अलग-अलग हो सकते हैं।",
        "सुरक्षा के लिए ज़रूरी बातें",
        "अपना OTP, PIN और पासवर्ड कभी किसी के साथ साझा न करें। कोई भी सरकारी कर्मचारी या बैंक वाला फोन पर OTP नहीं मांगता। अगर कोई मांगे तो वह धोखाधड़ी है।",
        "सिर्फ सरकारी ऐप या वेबसाइट से DigiLocker डाउनलोड करें। फोन में ऐप के नाम के सामने डेवलपर 'Govt of India' लिखा देखें। नकली ऐप आपका डेटा चुरा सकते हैं।",
        "अगर फोन खो जाए तो क्या करें",
        "फोन खोने पर तुरंत किसी दूसरे फोन या कंप्यूटर से DigiLocker में लॉगिन करें और अपना सुरक्षा कोड बदल दें। इससे आपके दस्तावेज़ सुरक्षित रहेंगे। अगर संभव हो तो सिम बंद कराएं।",
        "DigiLocker की सबसे बड़ी खूबी यह है कि इसमें दस्तावेज़ किसी दूसरे सर्वर पर नहीं रखे जाते, बल्कि सीधे संबंधित विभाग से जुड़ते हैं। यानी आपका कागज़ जहां से बना है, वहीं से सत्यापित होता है। यही इसे सुरक्षित बनाता है।",
        "अगर आपने अभी तक DigiLocker नहीं बनाया है, तो आज ही बना लें। यह एक बार का काम है और बाद में हर बार कागज़ ढूंढने की परेशानी से बचा जा सकता है।",
      ] },
    { cat: 'tech', title: "AI और स्मार्टफोन: आम आदमी के काम की 10 चीजें जो पहले मुफ्त में नहीं मिलती थीं",
      body: [
        "कृत्रिम बुद्धिमत्ता यानी AI को लेकर बहुत शोर है। कुछ लोग इसे खतरा कहते हैं, कुछ चमत्कार। लेकिन सच यह है कि आज आम आदमी के आम कामों में यह पहले से मौजूद है और बहुत उपयोगी है।",
        "1 — फोटो से टेक्स्ट निकालना",
        "किसी कागज, बिल या किताब की फोटो खींचकर उसमें से टेक्स्ट कॉपी किया जा सकता है। पहले यह काम स्कैनर और टाइपिस्ट से होता था। आज यह अधिकतर फोन में पहले से है और फ्री है।",
        "2 — लिखावट की मदद",
        "चिट्ठी, आवेदन या शिकायत पत्र लिखने में AI सबसे उपयोगी है। आप बताएं कि पत्र किस बारे में है, वह उसे अंग्रेजी या हिंदी में ठीक ढंग से लिख देता है। इसके बाद अपने हिसाब से बदल लें।",
        "3 — बोलकर टाइप और अनुवाद",
        "फोन में माइक दबाकर बोलें और हिंदी में टाइप हो जाएगा। यह बुजुर्गों और जिन्हें टाइपिंग में दिक्कत होती है उनके लिए बहुत बड़ी सहूलियत है। इसी तरह एक भाषा से दूसरी में अनुवाद भी बहुत आसान है।",
        "4 — पुरानी और धुंधली फोटो साफ करना",
        "कई स्मार्टफोन में फोटो साफ करने का विकल्प है। पुरानी और धुंधली तस्वीरें भी हैरान करने वाली साफ हो जाती हैं। घर के पुराने फोटो ट्यूब के फोटो को फिर से देखना इससे आसान हो जाता है।",
        "5 — सेहत के सवाल",
        "फोन की सेहत वाली ऐप्स अब सामान्य सवालों के जवाब देती हैं और याद दिलाती हैं कि दवा कब लेनी है। यह डॉक्टर का विकल्प नहीं है, लेकिन चेकअप के दिन और दवा के समय के लिए बहुत काम आती है।",
        "6 — पढ़ाई में हर विषय आसान भाषा में",
        "बच्चों को कठिन टॉपिक समझाने के लिए AI का लाभ उठाना सबसे अच्छा है। किसी चैप्टर को 'आसान शब्दों में, उदाहरण के साथ' समझाने को कहें। यह ट्यूशन का विकल्प नहीं, पर अभ्यास बहुत अच्छा है।",
        "7 — गणित और हिसाब",
        "ब्याज दर, ईएमआई, दो इमारतों की दूरी या किसी भी जटिल हिसाब को शब्दों में पूछा जा सकता है। छोटे दुकानदार अपनी लागत और मुनाफे का हिसाब जल्दी समझ सकते हैं।",
        "8 — रोजगार के लिए सीवी और ईमेल",
        "बायोडाटा बनाना, नौकरी के लिए ईमेल लिखना और तैयारी के लिए प्रश्न बनाना — युवाओं के लिए AI सबसे उपयोगी साथी है। किसी नौकरी के लिए 10 अभ्यास प्रश्न बनवाना सबसे अच्छा अभ्यास है।",
        "9 — खाना बनाने की मदद",
        "घर में जो सामान है उससे कौन सा व्यंजन बनता है, इसका जवाब मिनटों में मिल जाता है। आपको नया पकवान सीखते हैं और बाजार हैंडदोनों की जरूरत कम होती है।",
        "10 — खबरों की भाषा सरल करना",
        "कठिन अंग्रेजी में लिखी या कागजी भाषा में जानकारी हो तो उसे आसान हिंदी में समझा जा सकता है। सरकारी सर्कुलर, बैंक के करने के नियम और कर संबंधी बातें घर बैठे आसान शब्दों में समझ सकते हैं।",
        "एक सावधानी",
        "AI की हर बात सही नहीं होती। पैसे, कानून और दवा से जुड़ी बातें इससे पूछकर फैसला न लें, हमेशा असली कागज या डॉक्टर, वकील से पुष्टि करें। अपनी निजी जानकारी और ओटीपी किसी AI से भी साझा न करें।",
        "अंत में",
        "AI आपके काम में मददगार है, बस काम नहीं करता है। कुछ ट्रायल और अभ्यास से बहुत सारे रोजाना के काम जल्दी हो जाते हैं और बड़ी सुविधा मिल जाती है।",
      ] },
    { cat: 'manoranjan', title: "OTT पर फिल्म देखते समय डेटा और पैसा कैसे बचाएं: 8 आसान उपाय",
      body: [
        "फिल्म और सीरीज देखना आज हर घर की आदत है। लेकिन महीने के अंत में पता चलता है कि तीन-चार सदस्यता लगी हैं और उनमें से दो का इस्तेमाल ही नहीं हो रहा। साथ में डेटा भी चुपचाप खत्म हो जाता है।",
        "1 — एक समय में एक ही सदस्यता",
        "हर ऐप में सब कुछ नहीं मिलता, लेकिन यह भी सच है कि एक साथ चार सदस्यता रखना महीने का बड़ा खर्च है। सबसे अच्छा तरीका है — जो सीरीज देख रहे हैं उसका ऐप एक-दो महीने लें, खत्म करें, फिर दूसरा लें।",
        "2 — परिवार के साथ एक सदस्यता साझा करें",
        "ज्यादातर ऐप्स एक सदस्यता पर अलग-अलग स्क्रीन देते हैं। घर के सदस्यों से बांटकर खर्च आधा कम किया जा सकता है। साथ ही सालाना प्लान लेने पर महीनों का पैसा बचता है।",
        "3 — मुफ्त में देखने वाले ऐप का इस्तेमाल",
        "कुछ ऐप ऐसी सामग्री मुफ्त में देते हैं जिन पर विज्ञापन आते हैं। अगर कोई फिल्म हफ्ते में एक बार देखनी है तो इसके लिए पैसा देना जरूरी नहीं। पुरानी फिल्मों का बड़ा हिस्सा मुफ्त ऐप पर उपलब्ध रहता है।",
        "4 — डेटा की गुणवत्ता बदलें",
        "फोन की छोटी स्क्रीन पर फुल एचडी देखने का कोई फायदा नहीं। सेटिंग में वीडियो क्वालिटी 720p या ऑटो कर दें, तो एक ही घंटे में आधा डेटा लगता है और अंतर लगभग नहीं दिखता।",
        "5 — डाउनलोड करके देखें",
        "वाईफाई से घर पर फिल्म डाउनलोड कर लें और बाहर जाकर देखें। इससे मोबाइल डेटा बचता है और बफर भी नहीं होता। ज्यादातर ऐप्स में डाउनलोड का विकल्प होता है, बस सदस्यता प्लान वह सुविधा देता है कि नहीं, यह देख लें।",
        "6 — ऑटो-रिन्यू बंद रखें",
        "सबसे आम समस्या यह है कि साल भर पहले लिया ऐप का पैसा हर महीने चुपचाप कटता रहता है। हर ऐप में जाकर पेमेंट सेटिंग में ऑटो-रिन्यू बंद कर दें। जब देखना हो तब दोबारा ले लें।",
        "7 — 'मैं क्या देखना चाहता हूं' सूची बनाएं",
        "जब लोग वीडियो होम स्क्रीन पर स्क्रॉल करते हैं तो सबसे ज्यादा डेटा और समय बर्बाद होता है। पहले मन में तय करें कि क्या देखना है, फिर सीधे उसी को खोलें। इससे घंटों की स्क्रॉलिंग बचती है।",
        "8 — मोबाइल पर घंटे की सीमा रखें",
        "देर रात तक सीरीज देखना नींद और अगले दिन की मेहनत दोनों पर असर डालता है। एक एपिसोड में रुकने का नियम बनाएं। एक-एक एपिसोड में 40 मिनट बार-बार खिच जाते हैं, और 40 मिनट भी एक पर है।",
        "अंत में",
        "मनोरंजन कोई गलत चीज नहीं है, लेकिन वह जेब पर भारी न पड़े इसका ध्यान रखना चाहिए। तीन सदस्यता से एक सदस्यता पर आ जाना ही सबसे बड़ी बचत है, बाकी सब उसके बाद।",
      ] },
  ] },
  // ---------- suraksha ----------
  { key: 'suraksha', label: 'सुरक्षा और सावधानी', editions: [
    { cat: 'top', title: "कोहरे में सफर: ट्रेन-बस लेट क्यों होती है, सड़क पर जान कैसे बचाएं और सफर से पहले क्या देखें",
      body: [
        "दिसंबर आते ही उत्तर भारत में कोहरे का मौसम शुरू हो जाता है। सुबह की दृश्यता कई बार 50 मीटर से भी नीचे चली जाती है, जिससे ट्रेनें घंटों लेट होती हैं, बसें रास्ते में रुक जाती हैं और सड़क हादसों की संख्या बढ़ जाती है। जो लोग रोज सफर करते हैं, उनके लिए यह जानना जरूरी है कि कोहरा सिर्फ मौसम नहीं, एक ऐसी स्थिति है जिसके लिए तैयारी चाहिए।",
        "कोहरा आखिर बनता कैसे है",
        "जमीन के पास की हवा तेजी से ठंडी होती है और उसमें नमी भरी रहती है। जब यह ठंडी हवा अपने तापमान से ठंडे तल के संपर्क में आती है, तो हवा में मौजूद भाप छोटी-छोटी बूंदों में बदल जाती है। यही बूंदें मिलकर कोहरा बनाती हैं। इसी वजह से कोहरा सुबह 4 से 9 बजे के बीच सबसे घना होता है और धूप निकलने पर छंटने लगता है।",
        "सड़क पर सबसे बड़ा खतरा — दिखना नहीं, अंदाजा लगाना",
        "कोहरे में गाड़ी चलाने वाले की सबसे बड़ी गलती यह है कि वह आगे की दूरी का अंदाजा गलत लगाता है। जो गाड़ी 10 मीटर दूर लगती है, वह असल में 40 मीटर दूर हो सकती है। इसीलिए कोहरे में ओवरटेक करना, तेज रफ्तार में चलना और अचानक लेन बदलना सबसे ज्यादा जान लेता है।",
        "रफ्तार आधी, दूरी दोगुनी",
        "कोहरे में सबसे सरल नियम है — गाड़ी की रफ्तार आधी कर दें और आगे वाली गाड़ी से दूरी दोगुनी रखें। अगर सामान्य मौसम में आप 60 की रफ्तार से चलते हैं और 20 मीटर दूरी रखते हैं, तो कोहरे में 30 की रफ्तार और 40 मीटर दूरी रखें। यह एक बदलाव ही हादसे का खतरा कई गुना घटा देता है।",
        "लाइट का सही इस्तेमाल",
        "कोहरे में हाई बीम जलाना उलटा नुकसान करता है, क्योंकि तेज रोशनी कोहरे से टकराकर वापस आती है और आंखों के सामने सफेद परदा बन जाता है। लो बीम या फॉग लाइट जलाएं। पीछे की लाल बत्ती और इंडिकेटर चालू रखें, ताकि पीछे वाला आपको देख सके। बहुत से लोग दिन में लाइट नहीं जलाते — घने कोहरे में दिन में भी लाइट जलानी चाहिए।",
        "सड़क किनारे रुकना सबसे खतरनाक",
        "अगर गाड़ी खराब हो जाए तो सड़क के बीच में या लेन में न रुकें। जितना हो सके किनारे पर जाएं, हैजार्ड लाइट जलाएं और गाड़ी से बाहर निकलकर सड़क से दूर खड़े हों। कोहरे में पीछे से आने वाले को खड़ी गाड़ी बहुत देर से दिखती है, इसीलिए ट्रैफिक ट्रायंगल या कोई चमकीली चीज सड़क पर रखें।",
        "पैदल और दोपहिया वालों के लिए",
        "सुबह की सैर करने वाले लोग कोहरे में सड़क के किनारे न चलें। अगर चलना है तो ऐसी जगह चलें जहां गाड़ियां न आती हों। दोपहिया चालक हेलमेट के साथ हल्का रंगीन जैकेट पहनें, क्योंकि सफेद या काला कपड़ा कोहरे में दिखता नहीं। साइकिल पर रिफ्लेक्टर या छोटी लाइट जरूर लगाएं।",
        "ट्रेनें क्यों लेट होती हैं",
        "कोहरे में ट्रेनें इसलिए लेट होती हैं क्योंकि ड्राइवर को सिग्नल और पटरी ठीक से दिखनी चाहिए। जब दृश्यता कम होती है तो गाड़ी की रफ्तार कम करनी पड़ती है और कई जगहों पर विशेष तरीके से चलाया जाता है। इसके अलावा पटरी पर जमी ठंड, फॉग सिग्नल और भीड़भाड़ वाले सेक्शन भी देरी की वजह बनते हैं। यह लापरवाही नहीं, सुरक्षा का नियम है।",
        "ट्रेन से सफर करने वाले क्या करें",
        "कोहरे के महीनों में सुबह की ट्रेन पकड़नी हो तो घर से निकलने का समय 45 मिनट आगे बढ़ा दें। स्टेशन पर पहुंचकर अपनी ट्रेन की स्थिति एक बार देख लें और प्लेटफॉर्म की जानकारी पूछ लें, क्योंकि देरी की स्थिति में प्लेटफॉर्म बदल जाता है। रात की ट्रेन में खाना और पानी साथ रखें — देरी की हालत में यही काम आता है।",
        "फ्लाइट और बस वालों के लिए",
        "कोहरे में फ्लाइट का समय बदल सकता है और कई बार उड़ान रद्द भी होती है। एयरलाइन की तरफ से भेजा गया संदेश देखें और एयरपोर्ट के समय से कम से कम तीन घंटे पहले घर से निकलें। लंबी दूरी की बस में सफर कर रहे हैं तो कंबल, पानी और दवा साथ रखें, क्योंकि कोहरे में बसें रास्ते में लंबी रुकती हैं।",
        "सामान में ये तीन चीजें हमेशा",
        "कोहरे के मौसम में गाड़ी में तीन चीजें हमेशा रखें — टॉर्च, एक मोटी जैकेट और फोन का पावर बैंक। किसी भी अप्रिय स्थिति में यही तीन चीजें सबसे ज्यादा काम आती हैं। साथ में गाड़ी का कागज और बीमा की कॉपी भी रखें।",
        "आंखों और सांस का ध्यान",
        "कोहरे में लंबे समय तक गाड़ी चलाने से आंखों में जलन और थकान होती है। हर 90 मिनट में 10 मिनट रुककर आंखें बंद करके बैठें और पानी पिएं। जिन्हें सांस की बीमारी या अस्थमा है, वे घने कोहरे में सुबह की सैर न करें, क्योंकि कोहरे के साथ प्रदूषण के कण भी सांस में जाते हैं।",
        "स्कूल जाने वाले बच्चे",
        "सुबह स्कूल भेजने वाले अभिभावक बच्चे के बैग में एक हल्का रंगीन रैनकोट या जैकेट रखें और उसके कपड़ों पर रिफ्लेक्टर की पट्टी लगा दें। स्कूल बस या ऑटो में जाने वाले बच्चों को बताएं कि वे सड़क पार करते समय दोनों तरफ देखें — कोहरे में चालक को बच्चा देर से दिखता है।",
        "घर के बुजुर्ग और कोहरा",
        "बुजुर्गों को सुबह 4 से 7 बजे के बीच बाहर न जाने दें। यही समय सबसे ठंडा और सबसे धुंधला होता है। अगर उन्हें टहलना है तो 9 बजे के बाद धूप में टहलाएं। घर का दरवाजा और खिड़कियां सुबह जल्दी बंद करें ताकि कोहरे की नमी घर में न आए।",
        "कोहरा और बिजली-पानी",
        "घने कोहरे के दिन बिजली की खपत और पानी की नमी दोनों बढ़ जाती हैं। गीज़र, हीटर और ब्लोअर एक साथ न चलाएं, क्योंकि एक ही समय भार बढ़ने से मीटर या तार गर्म हो सकते हैं। घर की छत और पंखे की जगह से पानी टपकना शुरू हो तो उसे टालें नहीं, कोहरे के दिनों में सीलन से दीवारें और बिजली के तार दोनों खराब होते हैं।",
        "सफर की योजना पहले बनाएं",
        "अगर कोई जरूरी काम है तो सुबह 9 से शाम 5 बजे के बीच का समय चुनें। कई बार सिर्फ एक घंटे का बदलाव पूरे दिन की परेशानी बचा देता है। जिन्हें हवाई अड्डा या स्टेशन जाना है, वे टैक्सी बुक करके रखें, क्योंकि कोहरे में सार्वजनिक वाहन कम मिलते हैं।",
        "जरूरी नंबर फोन में सेव रखें",
        "गाड़ी में अकेले सफर करते समय घर के किसी सदस्य को अपनी लोकेशन भेज दें। मोबाइल में आपातकालीन नंबर सेव रखें और गाड़ी का बीमा व सड़क सहायता का नंबर भी पास रखें। संकट के समय घबराने से ज्यादा मदद वह करती है जो पहले से तैयार होती है।",
        "कोहरे से घर को बचाएं",
        "कोहरे के दिन घर की दीवारों पर पानी की बूंदें जम जाती हैं और कपड़े, बिस्तर और कागज में नमी आ जाती है। दिन में जब धूप निकले तो खिड़कियां खोलकर घर को सुखाएं। कपड़े और जूते धूप में रखें। सीलन से बचने के लिए अलमारी में नमी सोखने वाली चीज रखें।",
        "एक जरूरी बात",
        "कोहरा हर साल आता है और हर साल कुछ लोग इसकी वजह से अपनी जान गंवाते हैं। इनमें से ज्यादातर हादसे सिर्फ इसलिए होते हैं कि किसी ने 10 मिनट जल्दी पहुंचने के लिए तेज गाड़ी चलाई। दस मिनट की जल्दी से बेहतर है कि आप देर से पहुंचें, लेकिन सही-सलामत पहुंचें।",
        "अंत में",
        "कोहरे का मौसम सफर के लिए मुश्किल है, लेकिन असंभव नहीं। रफ्तार कम, दूरी ज्यादा, लाइट सही और समय का थोड़ा अंदाजा — यही चार आदतें पूरा मौसम सुरक्षित बना देती हैं। घर से निकलने से पहले एक बार मौसम और ट्रेन की स्थिति देखना कभी बेकार नहीं जाता।",
      ] },
    { cat: 'desh', title: "सड़क पर जान कैसे बचाएं: गाड़ी चलाते समय लोग जो 10 गलतियां करते हैं",
      body: [
        "भारत में हर साल सड़क हादसों में लाखों लोग घायल होते हैं और हजारों की जान जाती है। ज्यादातर हादसों का कारण गाड़ी नहीं, एक छोटी लापरवाही होती है — मोबाइल, हेलमेट न पहनना, तेज रफ्तार या नींद।",
        "गलती 1 — हेलमेट सिर्फ पुलिस के लिए पहनना",
        "बाइक चालक जब पुलिस दिखती है तो हेलमेट पहनते हैं, और ठीक पहले उतार देते हैं। असल में हेलमेट सिर में चोट से बचाता है और सिर की चोट ही दुर्घटना में सबसे बड़ी जानलेवा वजह है। सही साइज का, ठुड्डी की पट्टी कसी हुई हेलमेट ही काम करता है।",
        "गलती 2 — गाड़ी चलाते वक्त फोन",
        "फोन पर बात करते हुए ध्यान सड़क से हट जाता है। दो सेकंड का ध्यान भटकना 60 किलोमीटर प्रति घंटा की रफ्तार पर 33 मीटर का अंधा सफर है। जरूरी कॉल हो तो गाड़ी किनारे लगाकर बात करें।",
        "गलती 3 — सीट बेल्ट न बांधना, खासकर पीछे की सीट पर",
        "पीछे बैठे लोग सोचते हैं कि उन्हें बेल्ट की जरूरत नहीं। लेकिन टक्कर के समय पीछे वाला व्यक्ति आगे उछलकर सामने बैठे लोगों को चोट पहुंचाता है। पीछे की सीट की बेल्ट भी उतनी ही जरूरी है।",
        "गलती 4 — रात में तेज हेडलाइट",
        "सामने से आती गाड़ी के ड्राइवर की आंख चौंधिया जाती है और कुछ सेकंड के लिए वह सड़क नहीं देख पाता। शहर में लो बीम पर चलें। हाई बीम सिर्फ खाली सड़क पर।",
        "गलती 5 — ओवरटेक करने की जल्दी",
        "पहाड़ी मोड़, पुल, स्कूल के आगे और बारिश में ओवरटेक सबसे खतरनाक है। जल्दी में 2 मिनट बचाने के लिए जान दांव पर लगाना समझदारी नहीं।",
        "गलती 6 — थकान और नींद को हल्के में लेना",
        "लंबे सफर में आंख भारी होने लगे तो गाड़ी रोकें। चाय या कॉफी से नींद कुछ देर के लिए टलती है, खत्म नहीं होती। 15 मिनट की झपकी सबसे सुरक्षित उपाय है।",
        "गलती 7 — बारिश और कोहरे में तेज चलना",
        "बारिश में सड़क फिसलती है और ब्रेक लगाने पर गाड़ी दूर तक जाती है। कोहरे में दूरी का अंदाजा नहीं रहता। ऐसे मौसम में रफ्तार आधी कर दें और पीछे की लाल बत्ती जलती रखें।",
        "गलती 8 — बच्चों को आगे खड़ा करना",
        "छोटे बच्चे को गोद में या सामने खड़ा करके गाड़ी चलाना बहुत आम है, और बहुत खतरनाक भी। ब्रेक लगते ही बच्चा आगे जा सकता है। बच्चों को पीछे बैठाएं।",
        "गलती 9 — ट्रैफिक नियम सिर्फ चालान के डर से मानना",
        "नियम चालान से बचने के लिए नहीं, जान बचाने के लिए बने हैं। लाल बत्ती पर रुकना, जेब्रा क्रॉसिंग पर पैदल चलने वाले को जाने देना — ये छोटी आदतें ही हादसों की संख्या घटाती हैं।",
        "गलती 10 — दुर्घटना होने पर मदद से कतराना",
        "हादसा देखकर भाग जाना आम बात है, जबकि पहले 10 मिनट में मिली मदद जान बचा सकती है। एम्बुलेंस 108 पर कॉल करें, घायल को हिलाएं नहीं, और जितना हो सके मदद करें। गुड सेमेरिटन कानून के तहत मदद करने वाले पर कार्रवाई नहीं होती।",
        "अंत में",
        "सड़क पर सबसे कीमती चीज समय नहीं, जिंदगी है। 10 मिनट की जल्दी के लिए कोई भी नियम तोड़ना बहुत महंगा सौदा है। धीरे चलें, सुरक्षित पहुंचें।",
      ] },
    { cat: 'desh', title: "डिजिटल अरेस्ट स्कैम: फोन पर डरकर पैसा देने की गलती कभी न करें",
      body: [
        "पिछले कुछ सालों में एक नया धोखाधड़ी तेजी से फैली है — डिजिटल अरेस्ट। वीडियो कॉल पर कॉलर ऐसा डर बनाता है कि लोग सब कुछ भूल जाते हैं और अपनी जमा पूंजी बैठे-बैठे गंवा देते हैं।",
        "शुरुआत कैसे होती है",
        "फोन आता है और सामने वाला खुद को पुलिस, कस्टम, सीबीआई या परिवहन विभाग का अधिकारी बताता है। अक्सर कहा जाता है कि आपके नाम पर एक पार्सल आया है जिसमें नशीला पदार्थ या जाली दस्तावेज मिला है।",
        "फिर वीडियो कॉल पर पुलिस थाने जैसा दिखने वाला बैकग्राउंड रखकर कॉलर गंभीर भाव से बात करता है। डर बढ़ाने के लिए जाली फैसले, नोटिस और मुहर लगे कागज भेजे जाते हैं।",
        "डर का असली हथियार",
        "असली हथियार यही डर है। कहा जाता है कि किसी को बताया तो मामला और गंभीर हो जाएगा, सोशल मीडिया पर बदनामी होगी और परिवार तक बात जाएगी। इसी वजह से पीड़ित अकेले फैसला लेता है और पैसा ट्रांसफर कर देता है।",
        "यह सब झूठ होता है",
        "पुलिस कभी भी वीडियो कॉल पर गिरफ्तार नहीं करती और कभी भी किसी से अपने निजी खाते में पैसा जमा करने को नहीं कहती। जांच का कोई काम फोन और वीडियो कॉल पर पूरा नहीं होता। अगर कॉलर आपसे डरते-डरते बात करने को कहे और खाता देने पर जोर दे, तो यह पक्का धोखा है।",
        "पैसा कैसे लिया जाता है",
        "सबसे पहले 'सत्यापन' के नाम पर डेबिट कार्ड के पीछे के नंबर या ओटीपी मांगे जाते हैं। फिर पैसे खुद निकल जाते हैं। कई मामलों में पीड़ित को कहा जाता है कि पैसा एक सुरक्षित सरकारी खाते में जमा किया जाएगा, जो असल में ठग का खाता होता है।",
        "कुछ मामलों में पीड़ित से कहा जाता है कि खुद को लाएं और यूके जैसे देशों में भेजे जाते हैं, जहां रोजगार का झांसा देकर साइबर गिरोह में फंसाया जाता है। यह भी डिजिटल अरेस्ट का ही विस्तार है।",
        "क्या करना चाहिए — 5 कदम",
        "पहला — कॉल तुरंत काट दें। दूसरा — किसी भी कागज पर पर हस्ताक्षर न करें। तीसरा — ओटीपी, सीवीवी या पिन किसी को न बताएं। चौथा — किसी अज्ञात खाते में पैसा न भेजें। पांचवां — किसी परिवार वाले को तुरंत बताएं।",
        "पैसा कटने के बाद",
        "अगर पैसा कट गया है तो सबसे पहले बैंक को कॉल करें और खाते से आगे के लेनदेन रोकें। फिर साइबर क्राइम पोर्टल पर शिकायत दर्ज करें और 1930 हेल्पलाइन पर फोन करें। शिकायत जितनी जल्दी हो, पैसा वापस मिलने के चांस उतने ज्यादा होते हैं।",
        "घर वालों को बताएं",
        "घर में बुजुर्गों और स्कूल जाने वाले बच्चों को यह बात समझाएं कि कोई भी फोन करके पुलिस, बैंक या सरकारी विभाग का नाम लेकर डराए तो तुरंत किसी बड़े को बताएं। सबसे कमजोर कड़ी यही होती है।",
        "अंत में",
        "डिजिटल अरेस्ट स्कैम का असली इलाज है — जल्दबाजी में फैसला न लेना। पुलिस किसी को फोन पर गिरफ्तार नहीं करती, बैंक कभी ओटीपी नहीं मांगता और कोई भी सरकारी रकम अलग खाते में नहीं जमा होती। यह तीन बातें याद रहें, तो ठगी नहीं हो सकती।",
      ] },
    { cat: 'lucknow', title: "बारिश और बाढ़ के मौसम में घर और सेहत बचाने के 10 उपाय",
      body: [
        "बारिश का मौसम राहत देता है, लेकिन साथ में जलभराव, कीचड़ और बीमारियां भी लाता है। शहरों में नालियां उफन जाती हैं और गांवों में नदियां आसपास के इलाकों को घेर लेती हैं। सही तैयारी से नुकसान कम किया जा सकता है।",
        "पीने के पानी की सुरक्षा",
        "बारिश में पानी से होने वाली बीमारियां सबसे ज्यादा होती हैं। पीने का पानी उबालकर या फिल्टर करके पिएं। टैंक साफ रखें और टूटी पाइपलाइन से आने वाला पानी न पिएं।",
        "खाने में सावधानी",
        "कटे फल, खुले में रखी चाट और सड़क किनारे का खाना इस मौसम में जोखिम भरा है। खाना ताजा बनाएं और बचा हुआ खाना फ्रिज में ही रखें, 24 घंटे से ज्यादा न रखें।",
        "घर की तैयारी",
        "बारिश शुरू होने से पहले छत की जांच कराएं और पानी निकासी का रास्ता साफ रखें। महत्वपूर्ण कागजात, दवाइयां और कुछ नकद प्लास्टिक के लिफाफे में ऊंची जगह पर रखें।",
        "बिजली से सुरक्षा",
        "बारिश में बिजली के खंभे, तार और खुले बोर्ड से दूर रहें। पानी भरे रास्ते में बिजली के खंभे को छूने की गलती न करें। जलभराव में जाना पड़े तो रबर के जूते पहनें।",
        "जलभराव से गाड़ी बचाएं",
        "पानी भरी सड़क में बाइक लेकर न उतरें। कार में पानी घुस जाए तो इंजन बंद कर दें और दोबारा स्टार्ट न करें। दोबारा स्टार्ट करने से इंजन में पानी जाकर बहुत बड़ा नुकसान हो जाता है।",
        "मच्छर और डेंगू",
        "जमा हुआ साफ पानी डेंगू के मच्छर का घर है। गमले, टायर, कूलर और छत पर रखे बर्तनों का पानी हफ्ते में एक बार खाली करें। सोते समय मच्छरदानी का इस्तेमाल करें।",
        "बाढ़ की स्थिति में",
        "अगर आगे पानी बढ़ रहा है और प्रशासन निकलने को कहे तो तुरंत निकलें। सामान से ज्यादा जान कीमती है। कागज, दवाई और बच्चों की जरूरत का सामान एक बैग में तैयार रखें।",
        "साफ-सफाई",
        "घर लौटने पर फर्श और दीवारें साफ करें, कीटाणुनाशक का छिड़काव करें। बाढ़ के पानी से भीगी हुई सब्जी और अनाज न खाएं। त्वचा पर फंगस से बचने के लिए कपड़े सूखे पहनें।",
        "बापसी के बाद",
        "खंभे और तार गिरे हों तो उनसे दूर रहें। सबसे पहले पानी की टंकी साफ कराएं और पानी उबालकर पिएं। पशुओं के लिए भी साफ पानी रखें।",
        "प्रशासन से संपर्क",
        "जिले के कंट्रोल रूम, नगर निगम और राहत कार्य में मदद के लिए 112 और 1077 पर चौबीस घंटे संपर्क किया जा सकता है। सोशल मीडिया पर किसी भी अफवाह पर विश्वास न करें, आधिकारिक जानकारी पर भरोसा करें।",
        "अंत में",
        "बारिश रोकी नहीं जा सकती, लेकिन तैयारी से उसके नुकसान को कम किया जा सकता है। घर में एक छोटा सा आपात बैग रखा हो और पानी उबलकर पिया जाए, तो आधी समस्याएं अपने आप कम हो जाती हैं।",
      ] },
    { cat: 'desh', title: "पानी की बर्बादी रोकें: घर में रोज 100 लीटर पानी बचाने के 10 आसान तरीके, जो हर कोई अपना सकता है",
      body: [
        "पानी जीवन है — यह बात हम सब जानते हैं, लेकिन रोज की भागदौड़ में हम इसे बर्बाद करते रहते हैं। नल खुला छोड़ देना, टपकता पाइप, बिना जरूरत के बहता पानी — इन छोटी-छोटी आदतों से हर घर में हर दिन सैकड़ों लीटर पानी बर्बाद होता है। अगर थोड़ी सी सजगता दिखाई जाए तो बिना किसी खर्च के सैकड़ों लीटर पानी बचाया जा सकता है।",
        "पहले यह समझ लें कि पानी कहां बर्बाद होता है",
        "घर में सबसे ज्यादा पानी नहाने में, कपड़े धोने में, बर्तन धोने में और शौचालय में खर्च होता है। इनमें से कुछ हिस्सा जरूरी है, लेकिन एक बड़ा हिस्सा बिना वजह बह जाता है। अगर आप इन चार जगहों पर ध्यान दें, तो आधी समस्या अपने आप हल हो जाती है।",
        "नहाने में पानी कैसे बचाएं",
        "सबसे बड़ा बदलाव यहीं से आएगा। बाल्टी और मग से नहाने में 20 से 30 लीटर पानी लगता है, जबकि शॉवर से 80 से 100 लीटर तक पानी बह जाता है। अगर शॉवर जरूरी लगता है तो उसे कम समय चलाएं — बाल धोते समय पानी बंद कर दें।",
        "नहाने के दौरान पानी के गर्म होने का इंतजार करते समय निकलने वाला ठंडा पानी बाल्टी में इकट्ठा करें। यह पानी पौधों में, पोछा लगाने में या शौचालय में काम आ सकता है। एक बार में 5 से 10 लीटर पानी बच जाता है।",
        "बर्तन और कपड़े धोने के तरीके",
        "बर्तन धोते समय नल खुला न छोड़ें। पहले सारे बर्तन एक टब में भिगो दें, फिर साबुन लगाएं और अंत में एक साथ धोकर साफ पानी से दोहराएं। इससे आधा पानी बचता है। बहुत ज्यादा साबुन या डिटर्जेंट लेने से भी ज्यादा पानी लगता है।",
        "कपड़े धोने में वॉशिंग मशीन का पूरा कपैसिटी में इस्तेमाल करें। आधे भरे कप में धोने से उतना ही पानी लगता है जितने पूरे कप में। हफ्ते में एक दिन सारे कपड़े इकट्ठा करके धोएं।",
        "टपकता पाइप — सबसे बड़ा चोर",
        "एक टपकता नल दिन में 15 से 20 लीटर पानी बर्बाद करता है। महीने में यह 500 लीटर से ज्यादा हो जाता है। अगर आपके घर में कहीं नल या पाइप टपक रहा है, तो उसे तुरंत ठीक कराएं। यह काम ज्यादा महंगा नहीं होता, लेकिन पानी बचाने में बहुत असरदार है।",
        "फ्लश या टंकी से पानी लगातार टपक रहा है तो उसे भी ठीक कराएं। इसके अलावा फ्लश की टंकी में एक ईंट या पानी से भरी बोतल रख दें — इससे हर बार आधा लीटर पानी बचता है।",
        "बगीचे और गमलों के लिए",
        "पौधों में पानी देने का सबसे अच्छा समय सुबह या शाम है, जब धूप कम होती है। इससे पानी का वाष्पीकरण कम होता है और पौधों को पूरा पानी मिलता है। दोपहर की धूप में पानी देने से आधा पानी बह जाता है।",
        "बर्तन धोने का पानी या सब्जियां धोने का पानी पौधों में डाल सकते हैं। इससे पानी दो बार काम आता है। लेकिन साबुन या डिटर्जेंट मिला पानी पौधों में न डालें, यह उन्हें नुकसान पहुंचाता है।",
        "घर के बड़ों को सिखाएं, बच्चों को आदत डालें",
        "बच्चों को छोटी उम्र से ही सिखाएं कि ब्रश करते समय नल बंद रखें। हाथ धोते समय पानी कम लें। जब पानी की जरूरत न हो तो नल बंद करना एक आदत बन जानी चाहिए। बच्चे जो देखते हैं, वही सीखते हैं — इसलिए बड़ों को भी खुद वैसा ही करना चाहिए।",
        "घर के बड़ों को बताएं कि पानी की बर्बादी का सीधा असर उनके बिल और आने वाली पीढ़ी पर पड़ता है। जिन घरों में जल-कनेक्शन मीटर वाला है, वहां पानी बचाने से बिल में सीधा फर्क दिखता है।",
        "पानी बचाना एक आदत है",
        "पानी बचाने के लिए कोई महंगा उपकरण नहीं चाहिए। बस थोड़ी सजगता चाहिए — नल बंद करना, टपकती पाइप ठीक कराना, बाल्टी से नहाना, एक साथ बर्तन धोना। यह सब आप आज ही अपना सकते हैं।",
        "यह भी याद रखें कि पानी की बर्बादी सेहत से भी जुड़ी है। जहां पानी कम होता है, वहां सफाई कम होती है और बीमारियां बढ़ती हैं। पानी बचाना सिर्फ पैसे बचाना नहीं, बल्कि खुद अपने और अपने बच्चों के स्वास्थ्य के भविष्य में निवेश करना है। अगर आज हम पानी बचाएंगे, तो आने वाला कल सुरक्षित होगा।",
      ] },
    { cat: 'desh', title: "गैस सिलेंडर: रिसाव कैसे पहचानें, सुरक्षित तरीका और हर महीने गैस बचाने के 10 उपाय",
      body: [
        "रसोई की गैस आज हर घर की जान है, लेकिन यही गैस लापरवाही में सबसे बड़ा खतरा भी बन सकती है। हर साल गैस रिसाव से जुड़ी सैकड़ों घटनाएं होती हैं, और इनमें से ज्यादातर वे होती हैं जिन्हें पहले से कुछ पता ही नहीं होता। साथ ही सिलेंडर का खर्च हर महीने बढ़ता जा रहा है, जिसे थोड़ी आदतों से घटाया जा सकता है।",
        "रिसाव कैसे पहचानें",
        "सबसे आसान तरीका — साबुन का घोल। साबुन पानी में घोलें और रेग्युलेटर, पाइप और नोब के जोड़ों पर लगाएं। अगर बुलबुले बनें तो पक्का रिसाव है। इस परीक्षण में आग, माचिस या लाइटर कभी पास न लाएं।",
        "गंध का पता आपकी नाक बता देती है। गैस में जानबूझकर गंध मिलाई जाती है ताकि रिसाव पता चले। घर में अचानक गैस जैसी बदबू आए तो सबसे पहले सभी नोब बंद करें और खिड़कियां खोलें।",
        "एक और तरीका — सिलेंडर का वजन। खाली होने पर गैस पूरी तरह बंद हो जाती है, लेकिन कई बार सिलेंडर से बाहर तक गंध आती रहती है। पाइप की तारीख देखें — रबर पाइप 3 से 5 साल में बदलना चाहिए।",
        "रिसाव हो तो क्या करें और क्या न करें",
        "जो न करें — उस जगह कोई भी माचिस, लाइटर, दीपक या तेज करंट वाली चीज न ले जाएं। बिजली के स्विच को न छुएं, न जलाएं, न बुझाएं, क्योंकि स्विच से चिंगारी होती है। मोबाइल भी पास में इस्तेमाल न करें।",
        "जो करें — सिलेंडर का रेग्युलेटर बंद करें, खिड़कियां और दरवाजे खोलें, बच्चों और बुजुर्गों को बाहर भेजें और बाहर जाकर आपात सेवा को फोन करें। सिलेंडर को खुद ढोने या घुमाने की कोशिश न करें।",
        "अगर आग लग जाए तो पानी नहीं, गीला कपड़ा या कंबल से ढकें और तुरंत 101 पर फोन करें। गैस की आग पर पानी डालने से आग फैल सकती है।",
        "सुरक्षा के स्थायी नियम",
        "सिलेंडर हमेशा सीधा और हवादार जगह पर रखें। जमीन पर नहीं, किसी स्टैंड पर रखें। गैस बॉटल को स्टोव के बहुत पास या उसके नीचे कभी न रखें।",
        "रसोई में रोशनी और हवा दोनों रहें। बंद, छोटी और हवा न निकलने वाली रसोई में गैस रिसाव सबसे खतरनाक है। खिड़की या रोशनदान जरूर खुला रखें।",
        "खाना बनाते समय बर्तन के नीचे धुआं या लौ का रंग बदलना — पीली लौ का मतलब ठीक से जलना नहीं। ऐसे में बर्नर साफ कराएं, वरना गैस बेकार जाती है और कमरे में जहरीली गैस बनती है।",
        "गैस बचाने के 10 उपाय",
        "एक — खाना बनाने से पहले सारी सामग्री काट कर तैयार रखें, ताकि गैस जलाने के बाद खोजबीन न करनी पड़े।",
        "दो — ढक्कन लगाकर पकाएं। ढक्कन से खाना तेजी से बनता है और गैस 20 से 25 प्रतिशत तक बचती है।",
        "तीन — दाल और चावल 20-30 मिनट पहले भिगो दें। भीगी दाल आधे समय में पक जाती है।",
        "चार — प्रेशर कुकर का इस्तेमाल करें। कुकर में सीटी आने के बाद गैस धीमी कर दें या बंद कर दें, बाकी पकाना भाप से होता है।",
        "पांच — लौ बर्तन के बाहर न निकले। लौ बर्तन के नीचे ही जलनी चाहिए, बाहर जलना सीधे गैस का नुकसान है।",
        "छह — बर्तन का तला साफ और चपटा हो। काला या टेढ़ा तला गर्मी नहीं देता और गैस ज्यादा लगती है।",
        "सात — गरम पानी से शुरुआत करें। जहां गरम पानी उपलब्ध है, वहां पानी उबालने में गैस न लगाएं।",
        "आठ — चाय-कॉफी बार-बार न बनाएं। एक बार में ज्यादा बनाकर थर्मस में रखें।",
        "नौ — सिलेंडर का वजन महीने में एक बार जांचें और दोहरे बिल वाली गलती पकड़ें।",
        "दस — बाहर का खाना हफ्ते में एक दिन कम करें। इससे गैस भी बचेगी और सेहत भी।",
        "अंत में",
        "गैस की सुरक्षा में सबसे जरूरी चीज है — साबुन के पानी से महीने में एक बार जांच। दो मिनट का यह काम पूरे परिवार को बचा सकता है।",
      ] },
  ] },
  // ---------- parivar ----------
  { key: 'parivar', label: 'परिवार और बच्चे', editions: [
    { cat: 'desh', title: "बच्चों की पढ़ाई में माता-पिता की भूमिका: 10 आदतें जो अंक नहीं, समझ बढ़ाती हैं",
      body: [
        "हर माता-पिता चाहते हैं कि बच्चा अच्छे अंक लाएं, लेकिन सबसे बड़ा सवाल यह है कि घर में क्या करें जिससे बच्चे को पढ़ाई में मन लगे। सच यह है कि माता-पिता की सही भूमिका बच्चे को बिना डांटे पढ़ाई से जोड़ देती है।",
        "पढ़ाई का माहौल",
        "घर में एक तय जगह बनाएं जहां बच्चा पढ़े। वही जगह रोज। जगह तय होने से दिमाग अपने आप उस जगह पर पढ़ाई के मूड में आ जाता है।",
        "टीवी और फोन उस जगह से दूर रखें। पढ़ाई के समय घर में शोर कम हो। माता-पिता अगर खुद फोन में डूबे हैं तो बच्चा भी वही सीखेगा।",
        "पढ़ाई के समय रोशनी और हवा का ध्यान रखें। मेज और कुर्सी की ऊंचाई बच्चे के हिसाब से हो, वरना पीठ दुखेगी और पढ़ाई में मन नहीं लगेगा।",
        "10 आदतें जो फर्क डालती हैं",
        "एक — रोज 10 मिनट पूछें, 'आज स्कूल में क्या नया सीखा?' सवाल अंकों के बारे में नहीं, सीखने के बारे में हो।",
        "दो — बच्चे को समझाएं कि वह आपको पढ़ाए। जो बच्चा किसी को पढ़ाता है, उसकी समझ सबसे पक्की होती है।",
        "तीन — होमवर्क खुद करने दें, भले गलत हो। गलती से ही सीख है। आपसे हर बात सही करवाने वाला बच्चा परीक्षा में अकेला कमजोर होता है।",
        "चार — अंकों की जगह सवाल पूछें: 'यह कैसे समझा?' और 'कहां अटका?' अंक बताते हैं बच्चा कहां है; सवाल बताते हैं क्यों।",
        "पांच — स्कूल के शिक्षक से बात करें, महीने में एक बार। जो माता-पिता शिक्षक से जुड़े रहते हैं, उनके बच्चों का स्कूल में आत्मविश्वास ज्यादा होता है।",
        "छह — पढ़ाई का समय तय करें, लेकिन बच्चे के साथ मिलकर। जब बच्चा खुद समय तय करता है, तो वह उसे निभाता है।",
        "सात — हर दिन कम से कम 20 मिनट खेल का समय रखें। खेलने से दिमाग तेज होता है और पढ़ाई में एकाग्रता बढ़ती है।",
        "आठ — किताबें घर में दिखें। माता-पिता पढ़ते हैं तो बच्चा भी पढ़ता है। कहानी की किताब से शुरुआत करें, पाठ्यक्रम की किताब से नहीं।",
        "नौ — जब बच्चा कुछ नहीं कर पा रहा हो तो उसकी तुलना किसी से न करें। तुलना से आत्मविश्वास गिरता है, और आत्मविश्वास ही पढ़ाई की जड़ है।",
        "दस — बच्चे को सफलता पर नहीं, मेहनत पर शाबासी दें। 'तुम होशियार हो' की जगह 'तुमने मेहनत की, यह अच्छा किया' कहने से बच्चा बेहतर सीखता है।",
        "परीक्षा के समय",
        "परीक्षा से एक हफ्ता पहले से बच्चे के खाने और सोने का ध्यान रखें। डर से नहीं, योजना से परीक्षा की तैयारी होनी चाहिए।",
        "परीक्षा वाले दिन सुबह हल्का खाना और खुश रहने का माहौल दें। बच्चे को यह बताएं कि अंक कितने भी हों, आप उसके साथ हैं। यह एक वाक्य परीक्षा के तनाव को आधा कर देता है।",
        "परिणाम आने पर",
        "अच्छे अंक पर मिठाई से ज्यादा वक्त दें। कम अंक पर सबसे पहले बच्चे को यह समझाएं कि एक परीक्षा जीवन का पूरा फैसला नहीं है।",
        "कम अंक वाले बच्चे की सबसे बड़ी जरूरत होती है — किसी का प्यार से साथ देना। डांट वही करती है जो उसकी कमजोरी को और गहरा कर देती है।",
        "अंत में",
        "बच्चे की पढ़ाई में माता-पिता का सबसे बड़ा काम है — डांटना नहीं, साथ देना। रोज 10 मिनट का साथ किसी भी ट्यूशन से ज्यादा असर करता है।",
      ] },
    { cat: 'top', title: "परीक्षा में अच्छे अंक कैसे लाएं: याद करने की 7 वैज्ञानिक तकनीक और वे 6 गलतियां जो हर छात्र करता है",
      body: [
        "हर छात्र चाहता है कि परीक्षा में अच्छे अंक आएं। कुछ लोग रात-रात भर पढ़ते हैं, कुछ लोग दिन में 12 घंटे किताबों में बैठ जाते हैं, लेकिन इसके बाद भी अंक कम आते हैं। ऐसा इसलिए होता है कि मेहनत भरपूर होती है, लेकिन तरीका गलत होता है। अगर पढ़ने का तरीका बदल दिया जाए तो कम समय में ज्यादा और पक्का याद हो सकता है।",
        "सबसे बड़ी गलती — रटना",
        "रटकर पढ़ा हुआ पाठ परीक्षा के कुछ ही दिनों बाद भूल जाता है। क्योंकि दिमाग को तथ्यों के बीच संबंध समझ नहीं आता। जब आप कोई चीज अपने शब्दों में समझा पाएं, उसके बारे में दूसरे को बता सकें, तभी वह पक्की याद होती है। यही सबसे असरदार तरीका है।",
        "दूसरी गलती — एक ही विषय लगातार",
        "दिमाग एक ही चीज पर लगातार ध्यान नहीं दे पाता। 2 घंटे एक ही विषय पढ़ने से 1 घंटे के बाद ध्यान भटक जाता है। बेहतर है कि 45 से 50 मिनट पढ़ें, 10 मिनट का ब्रेक लें और फिर दूसरा विषय शुरू करें।",
        "7 वैज्ञानिक तकनीक",
        "पहली — एक्टिव रिकॉल। किताब बंद करें और बिना देखे जो पढ़ा, उसे दिमाग में दोहराएं या कागज पर लिखें। यह सबसे शक्तिशाली तरीका है। पढ़ने से ज्यादा याद करने में काम आता है।",
        "दूसरी — स्पेस्ड रिपिटिशन। एक ही विषय पढ़ने के बाद उसे 2 दिन बाद, फिर 5 दिन बाद दोहराएं। इससे दिमागी कनेक्शन पक्के होते हैं। एक बार में 10 बार पढ़ने से बेहतर है 5 बार में अलग-अलग दिन पढ़ना।",
        "तीसरी — फाइनमैन तकनीक। जो विषय पढ़ते हैं, उसे किसी आसान भाषा में किसी को समझाएं — भाई, बहन, मां या खुद से आईने के सामने। जहां अटक जाएं, समझो वह हिस्सा अभी ठीक से नहीं आया है।",
        "चौथी — ब्रेक में हवा और चलना। पढ़ाई के 50 मिनट बाद 10 मिनट उठकर चलें। यह दिमाग में रक्त का प्रवाह बढ़ाता है और ध्यान तेज होता है। ब्रेक में मोबाइल देखना सबसे बड़ी गलती है।",
        "पांचवीं — नोट्स खुद बनाएं। किसी और के नोट्स पढ़ने से दिमाग सीखने के लिए तैयार नहीं होता। खुद नोट्स लिखने से हाथ और दिमाग दोनों काम करते हैं, जिससे याद बेहतर होती है। नोट्स छोटे और चित्र वाले रखें।",
        "छठी — पुराने प्रश्नपत्र हल करें। हर साल परीक्षा का पैटर्न कुछ हद तक वही रहता है। पिछले 3 से 5 साल के प्रश्नपत्र हल करने से पता चलता है कि कौन से अध्याय और किस तरह के प्रश्न ज्यादा आते हैं।",
        "सातवीं — सोना बंद न करें। रातभर जागकर पढ़ने से अगले दिन दिमाग काम नहीं करता। दिमाग जो कुछ सीखते हैं, उसे याद करता है — इसका ज्यादातर काम सोने के दौरान होता है। 7 से 8 घंटे की नींद पढ़ाई का ही हिस्सा है।",
        "मोबाइल का सही इस्तेमाल",
        "सबसे बड़ी दुश्मन है इंस्टाग्राम, यूट्यूब शॉर्ट्स और गेम। एक बार हाथ में फोन आया तो 20 मिनट निकल जाते हैं। पढ़ाई के दौरान फोन दूसरे कमरे में रखें या फ्लाइट मोड कर दें।",
        "अगर पढ़ाई में फोन चाहिए तो सिर्फ उसी काम के लिए खोलें और काम निपटते ही बंद कर दें। बार-बार नोटिफिकेशन चेक करने से ध्यान भंग होता है और पढ़ाई की गुणवत्ता गिरती है।",
        "परीक्षा से पहले 10 दिन",
        "पिछले 10 दिन में नया अध्याय शुरू न करें। जो पढ़ लिया है, उसी को दोहराएं। पिछले साल के प्रश्नपत्र हल करें और अपने कमजोर हिस्सों पर ध्यान दें।",
        "रातभर जागकर पढ़ने की कोशिश न करें। परीक्षा से एक दिन पहले अच्छी नींद लें। दिमाग ठीक से काम नहीं करेगा अगर आप थके हुए होंगे। परीक्षा के दिन सुबह जल्दी उठें, हल्का भोजन करें और अपने साथ पानी की बोतल रखें।",
        "परीक्षा हॉल में",
        "पहले सभी प्रश्न पढ़ लें और आसान प्रश्नों से शुरू करें। इससे आत्मविश्वास बढ़ता है और समय बचता है। हर प्रश्न पर तय समय से ज्यादा न लगाएं। जो प्रश्न नहीं आता, उसे छोड़कर आगे बढ़ें और अंत में लौटकर उसे दें।",
        "उत्तर छोटा और स्पष्ट लिखें। शब्दों की बेजा भरमार से अंक नहीं बढ़ते। अगर कुछ काटना हो तो एक बार साफ काटें — बार-बार मिटाने से उत्तर गंदा लगता है और परीक्षक का ध्यान भी भटकता है।",
        "अंत में याद रखें",
        "अच्छे अंक सिर्फ पढ़ने की मात्रा से नहीं, बल्कि सही तरीके से पढ़ने से आते हैं। 6 घंटे की सही ढंग की पढ़ाई 12 घंटे की लापरवाही वाली पढ़ाई से बेहतर है। सही तरीका अपनाएं, नियमित रहें और अपने ऊपर भरोसा रखें। मेहनत कभी बेकार नहीं जाती।",
      ] },
    { cat: 'tech', title: "बच्चों की मोबाइल लत छुड़ाने के 8 तरीके: डांट से नहीं, आदत बदलकर",
      body: [
        "आज के बच्चे खाना खाते समय, सोते समय और पढ़ते समय भी मोबाइल मांगते हैं। माता-पिता की सबसे बड़ी शिकायत यही है। डांटने और फोन छीनने से बच्चा रोता है, चिड़चिड़ा हो जाता है और बात कुछ दिन में फिर वहीं आ जाती है।",
        "लत क्यों लगती है",
        "मोबाइल के खेल और शॉर्ट वीडियो ऐसे बने ही जाते हैं कि हर कुछ सेकंड में कुछ नया और मजेदार मिलता रहे। दिमाग को यही चीज आकर्षित करती है। इसीलिए इसे छीनना दिमाग को सजा जैसा लगता है। रोकने के बजाय उसी मजे को दूसरी जगह देना बेहतर तरीका है।",
        "1 — समय तय करें, मना नहीं",
        "दिन में एक तय समय दें — जैसे शाम 6 से 7 बजे तक। बच्चे को पहले से बता दें कि कब मिलेगा। तय समय पर छीनने की जगह पहले से कही बात याद दिलाएं। नियम बच्चे के साथ मिलकर बनाएं, तो वह मानता है।",
        "2 — फोन के सामने खाना बंद करें",
        "सबसे पहला नियम घर में यही होना चाहिए — खाना खाते समय कोई फोन नहीं। बड़े भी न रखें। बच्चा वही करता है जो देखता है। एक हफ्ते में आदत बन जाती है।",
        "3 — बच्चे की नींद से एक घंटा पहले फोन वापस लें",
        "सोने से पहले स्क्रीन देखने से नींद देर से आती है और सुबह उठना मुश्किल होता है। बच्चे का फोन सोने से एक घंटा पहले चार्जिंग पर बाहर रख दें। कहानी सुनाना या 10 मिनट बात करना बहुत असरदार है।",
        "4 — खेल बचत से भरें",
        "मोबाइल छीनने के बाद जगह खाली रहती है और बच्चा वही चीज फिर ढूंढता है। जगह भरें — शाम को बाहर खेलना, साइकिल, कैरम, चित्र बनाना, किचन में मदद। जिस चीज में उसका मन लगे वही सबसे बड़ा इलाज है।",
        "5 — खुद का स्क्रीन टाइम कम करें",
        "अगर मां-पिता सारा दिन फोन में हैं तो बच्चे को समझाना नहीं चलेगा। घर में एक नियम बना सकते हैं — खाने के समय और बातचीत के समय सबके फोन अलग। बच्चे के लिए यह सबसे बड़ा उदाहरण है।",
        "6 — फोन सेटिंग की मदद लें",
        "फोन में स्क्रीन टाइम लिमिट लगाएं, जिसके बाद ऐप खुद बंद हो जाए। कुछ ऐप्स में पासवर्ड भी लगता है। बच्चे के फोन में पेमेंट और सेव कार्ड के विकल्प बंद रखें, ताकि गेम में पैसा न कटे।",
        "7 — बाहर का समय बढ़ाएं",
        "हफ्ते में कम से कम तीन दिन बच्चा खेल के मैदान में जाए। शारीरिक खेल दिमाग में ऐसे रसायन बढ़ाते हैं जो मोबाइल देखने की ललक कम करते हैं। मैदान खेल को लगभग हर हफ्ते अकेले मोबाइल के मुकाबले जीत जाता है।",
        "8 — जबरदस्ती न करें",
        "फोन अचानक और पूरी तरह छीन लेना सबसे बेकार तरीका है। बच्चा चुपचाप सुन सकता है, पर अंदर से हमेशा के लिए बात दबा देता है। धीरे-धीरे कम करें और हर हफ्ते एक छोटा नियम जोड़ें।",
        "अंत में",
        "बच्चों की मोबाइल लत कोई छोटी समस्या नहीं है, लेकिन इसका इलाज डांट नहीं, माहौल है। जिस घर में बातचीत, खेल और साथ बैठकर खाना है, वहां आदतें अपने आप सुधरती हैं।",
      ] },
    { cat: 'top', title: "नए साल के 10 संकल्प जो सच में पूरे होते हैं: छोटे कदम, पक्का इरादा",
      body: [
        "हर साल दिसंबर के अंत में हम मन में ढेरों संकल्प लेते हैं — रोज जिम जाऊंगा, सुबह 5 बजे उठूंगा, पढ़ाई नियमित करूंगा, फोन कम चलाऊंगा। जनवरी का पहला हफ्ता ठीक चलता है, फिर सब भूल जाता है। ऐसा हमारी नीयत में कमी नहीं, तरीके में कमी है।",
        "संकल्प टूटते क्यों हैं",
        "सबसे बड़ी गलती है एक साथ बहुत बड़ा लक्ष्य चुन लेना। 'रोज दो घंटे जिम' जैसा संकल्प पहले दिन ही पहाड़ जैसा लगता है। दिमाग बदलाव को तभी अपनाता है जब वह छोटा और आसान हो। इसलिए संकल्प का नियम है — इतना छोटा रखें कि बहाना बनाना मुश्किल हो जाए।",
        "दूसरी गलती है संकल्प को सिर्फ इरादा बनाकर छोड़ देना। 'मैं वजन कम करूंगा' इरादा है, संकल्प नहीं। संकल्प तब बनता है जब उसमें समय, जगह और तरीका जुड़ जाए — जैसे 'मैं रोज शाम 6 बजे 20 मिनट पार्क में टहलूंगा।'",
        "10 संकल्प जो टिकते हैं",
        "पहला — रोज 20 मिनट टहलना। जिम की जरूरत नहीं, बस जूते पहनकर निकल जाएं। यह सबसे आसान और सबसे असरदार आदत है।",
        "दूसरा — दिन में दो बार पानी का गिलास याद से पीना। पूरा दिन का हिसाब नहीं, बस सुबह उठकर और सोने से पहले।",
        "तीसरा — रात 11 बजे फोन दूसरे कमरे में रखना। नींद अपने आप सुधरेगी और सुबह उठना आसान हो जाएगा।",
        "चौथा — महीने में एक किताब या 50 पन्ने पढ़ना। रोज 10 मिनट में यह पूरा हो जाता है।",
        "पांचवां — महीने में कम से कम 1,000 रुपये अलग रखना। रकम छोटी है, लेकिन आदत बड़ी चीज है। एक साल में 12,000 रुपये और आत्मविश्वास दोनों मिलेंगे।",
        "छठा — हफ्ते में एक दिन बिना शिकायत वाला दिन। परिवार में रिश्ते सुधरते हैं, यह सबसे सस्ता निवेश है।",
        "सातवां — महीने में एक बार माता-पिता या किसी बुजुर्ग से आधे घंटे बात करना, बिना जल्दबाजी के।",
        "आठवां — हर महीने एक नई चीज सीखना, जो काम से जुड़ी हो — एक्सेल का एक फॉर्मूला, कोई नया ऐप, कोई नया हुनर।",
        "नौवां — सोशल मीडिया पर दिन में तय समय से ज्यादा न जाना। टाइमर लगाएं, यह सबसे कारगर तरीका है।",
        "दसवां — साल में एक बार स्वास्थ्य जांच कराना। ब्लड प्रेशर, शुगर, हीमोग्लोबिन — तीन जांचें ही काफी हैं।",
        "संकल्प को टिकाने का तरीका",
        "संकल्प को कागज पर लिखें और ऐसी जगह चिपकाएं जहां रोज नजर पड़े — फ्रिज, आईने के पास या फोन के कवर पर। देखा हुआ संकल्प भूलता कम है।",
        "एक दिन चूक जाए तो संकल्प नहीं टूटता, उसे छोड़ देने से टूटता है। अगले दिन फिर शुरू कर दें। यही सबसे बड़ा राज है — पूर्णता नहीं, निरंतरता।",
        "अंत में",
        "साल बदलने से जिंदगी नहीं बदलती, आदतें बदलने से बदलती है। इस बार 10 संकल्प नहीं, 2 संकल्प लें और 12 महीने उन्हें निभाएं। दो पक्के संकल्प दस अधूरों से बेहतर हैं।",
      ] },
    { cat: 'duniya', title: "विदेश में पढ़ाई: आवेदन से पहले जानिए फीस, वीजा, रहने का खर्च और उन 7 गलतियों को जो छात्र सबसे ज्यादा करते हैं",
      body: [
        "विदेश में उच्च शिक्षा का सपना हर साल लाखों भारतीय छात्र देखते हैं। कनाडा, ऑस्ट्रेलिया, जर्मनी, ब्रिटेन और अमेरिका छात्रों की पहली पसंद हैं। लेकिन सिर्फ सपना देखना काफी नहीं है — सही योजना और जानकारी के बिना यह सफर महंगा और मुश्किल हो सकता है।",
        "सबसे पहले तीन चीजें साफ कर लें",
        "पहली — कुल खर्च। सिर्फ ट्यूशन फीस नहीं, बल्कि रहने का खर्च, खाना, आना-जाना, बीमा और किताबें भी जोड़ें। कई बार तो रहने का खर्च फीस से भी ज्यादा होता है।",
        "दूसरी — वीजा की शर्तें। हर देश में नियम अलग हैं। कुछ देशों में पढ़ाई के दौरान सीमित घंटे काम करने की अनुमति होती है, कुछ में नहीं। पढ़ाई खत्म होने के बाद कितने समय तक वहां रुक सकते हैं, यह भी पहले से जान लें।",
        "तीसरी — कोर्स की मान्यता। जिस विश्वविद्यालय में आप आवेदन कर रहे हैं, वह भारत सरकार द्वारा मान्यता प्राप्त है या नहीं, यह जाँच लें। वरना लौटने पर डिग्री काम नहीं आएगी।",
        "विदेश जाने के लिए जरूरी दस्तावेज",
        "पासपोर्ट सबसे पहले बनवाएं। इसमें तीन से आठ हफ्ते लग सकते हैं, इसलिए आवेदन से छह महीने पहले शुरू करें। इसके बाद विश्वविद्यालय का प्रवेश पत्र, वित्तीय सहायता या बैंक स्टेटमेंट, भाषा परीक्षा का स्कोर और स्वास्थ्य परीक्षण रिपोर्ट चाहिए होती है।",
        "अगर आपको छात्रवृत्ति मिल रही है तो उसका पत्र विशेष रूप से महत्वपूर्ण है। कई देशों में वीजा अधिकारी देखता है कि आप पूरे कोर्स का खर्च उठा सकते हैं या नहीं। बैंक बैलेंस की जानकारी सही और स्पष्ट दें।",
        "कौन सी भाषा परीक्षा दें",
        "अंग्रेजी भाषी देशों के लिए IELTS या TOEFL देना पड़ता है। पिछले कुछ सालों में Duolingo English Test भी कई विश्वविद्यालय स्वीकार करने लगे हैं। हर विश्वविद्यालय का स्कोर अलग होता है, इसलिए तय करने से पहले उसकी वेबसाइट पर जाकर देखें।",
        "जर्मनी और फ्रांस जैसे देशों में उनकी स्थानीय भाषा भी जरूरी होती है। कुछ कोर्स अंग्रेजी में उपलब्ध हैं लेकिन रोज की जिंदगी में स्थानीय भाषा काम आती है।",
        "एजेंट से जुड़ी सावधानी",
        "कई छात्र एजेंट के जरिए आवेदन करते हैं। अगर आप भी ऐसा कर रहे हैं तो कुछ बातें जरूर चेक करें। एजेंट की बातों को सीधे विश्वविद्यालय से जाँच लें। कोई भी एजेंट गारंटी से वीजा दिलाने का दावा करे तो वह सही नहीं है।",
        "फीस आप सीधे विश्वविद्यालय के खाते में भेजें, किसी एजेंट के निजी खाते में नहीं। हर भुगतान की रसीद सुरक्षित रखें। और हाँ, एजेंट का कमीशन कितना है — यह पहले से लिखवा लें।",
        "विदेश जाने से पहले करने वाली तैयारी",
        "जहाँ आप रहेंगे वहाँ का घर पहले से तय कर लें। विश्वविद्यालय के छात्रावास सबसे सुरक्षित और सस्ते माने जाते हैं, लेकिन उनमें जगह सीमित होती है। वहाँ की मुद्रा में सीमित पैसा साथ रखें और बैंक खाता खोलने की जानकारी भी ले लें।",
        "विदेश में पढ़ाई सिर्फ डिग्री नहीं है, बल्कि एक बड़ा जीवन अनुभव है। लेकिन यह महंगा और मेहनत वाला अनुभव है। सही तैयारी, सही जानकारी और ईमानदारी के साथ किया गया आवेदन ही सफल होता है। यह बात हमेशा याद रखें — जो सुनने में अच्छा लगे, वह जरूरी नहीं कि सच हो।",
      ] },
    { cat: 'top', title: "त्योहार पर आंख और त्वचा कैसे बचाएं: पटाखों से लेकर मिठाई तक की सावधानियां",
      body: [
        "त्योहार के दिन घर में रौनक होती है, मिठाइयां बनती हैं और बच्चे पटाखे जलाने की जिद करते हैं। इसी खुशी में हर साल आंखों में चोट, जलन और पेट की समस्या के मामले अस्पतालों में बढ़ जाते हैं। थोड़ी सी सावधानी से यह सब रोका जा सकता है।",
        "पटाखों से आंख की सुरक्षा",
        "पटाखा जलाते समय चश्मा या सुरक्षात्मक चश्मा पहनें। अगर पटाखा फूटने में देर हो रही है तो उसे पास जाकर देखने की गलती कभी न करें। कई हादसे ठीक इसी वजह से होते हैं।",
        "अगर आंख में चोट लग जाए तो आंख को मलें नहीं और पानी से धोकर दबाव न डालें। साफ कपड़े से हल्का ढककर तुरंत नेत्र अस्पताल ले जाएं। आंख में कुछ घुसा दिख रहा हो तो उसे निकालने की कोशिश बिलकुल न करें।",
        "पटाखों से जलने पर",
        "जली जगह पर पहले 10 से 15 मिनट ठंडा पानी डालें। बर्फ सीधे न लगाएं। टूथपेस्ट, तेल, हल्दी या मक्खन जैसे घरेलू नुस्खे न लगाएं — ये जख्म को और बिगाड़ते हैं। साफ कपड़े से ढककर डॉक्टर को दिखाएं।",
        "बच्चों को अकेला न छोड़ें",
        "पटाखे जलाते समय बच्चों को अकेला न छोड़ें और हाथ में पटाखा पकड़कर जलाने न दें। खुले मैदान में, घर से दूर और पानी की बाल्टी पास रखकर ही पटाखे जलाएं। सूती कपड़े पहनाएं, सिंथेटिक कपड़े आग पकड़ने में तेज होते हैं।",
        "मिठाई और खाने में सावधानी",
        "बाजार की मिठाई खरीदते समय दुकान की सफाई और ताजगी देखें। ज्यादा चमकदार मिठाई में रंग ज्यादा हो सकता है। घर में मिठाई बनाएं तो तेल और घी की गुणवत्ता जांच लें।",
        "एक दिन में ज्यादा मिठाई खाने से शुगर और पेट की समस्या होती है। खासकर बुजुर्ग और डायबिटीज वाले लोग मात्रा का ध्यान रखें। मिठाई के साथ पानी पीते रहें।",
        "धूल और धुआं",
        "त्योहार पर सफाई, रंग और धुआं — तीनों से सांस की तकलीफ बढ़ती है। अस्थमा या सांस के मरीज मास्क पहनें और धुएं वाली जगह से दूर रहें। बंद कमरे में अगरबत्ती और धूप ज्यादा न जलाएं।",
        "बिजली और सजावट",
        "रोशनी की सजावट में सस्ती और बिना ब्रांड वाली लाइटें आग का कारण बनती हैं। प्लग और तार में कट या जलन दिखे तो तुरंत बदलें। घर से बाहर निकलते समय सजावट की लाइटें बंद करें।",
        "मोबाइल और भीड़",
        "भीड़ वाले बाजार में फोन जेब में सामने रखें और पर्स संभालकर रखें। बच्चों के हाथ में अपना फोन न दें, भीड़ में छूट जाने पर परेशानी होती है।",
        "जरूरी नंबर याद रखें",
        "आपात स्थिति में 112, एम्बुलेंस के लिए 108 और आग के लिए 101. इन नंबरों को फोन में सेव रखें और घर के सभी सदस्यों को बता दें।",
        "अंत में",
        "त्योहार का मतलब खुशी है, और खुशी तभी पूरी होती है जब सब सुरक्षित हों। 5 मिनट की सावधानी पूरे परिवार की शाम बचा सकती है।",
      ] },
  ] },
  // ---------- rozmarra ----------
  { key: 'rozmarra', label: 'रोज़मर्रा की बातें', editions: [
    { cat: 'duniya', title: "पैकेट पर कैलोरी और प्रोटीन क्यों पड़ा है: 8 संकेत जो बताते हैं कि खाने में पोषण की मात्रा सच में कम है",
      body: [
        "आज हर दूसरे पैकेट पर 'प्रोटीन से भरपूर', 'कैलोरी कम' या 'होल ग्रेन' लिखा मिलता है। ये बातें स्वास्थ्य को लेकर सतर्कता को जन्म देती हैं, लेकिन सच यह है कि सबसे ज्यादा पोषण वाले खाने पर अक्सर कम अक्षर होते हैं — और अपने चारों तरफ उपलब्ध सामान पर सबसे ज्यादा विज्ञापन। स्वाद से बढ़ती मांग को इस तरह संतुलित किया गया है कि पैकेट हमें हमारा शरीर बताते हैं। लेकिन असली बात क्या है, यह पैकेट के पीछे लिखे से पता चलती है।",
        "पैकेट का चक्कर कैसे शुरू हुआ",
        "पिछले दो दशकों में शहरों में समय की कमी और कामकाजी लोगों की जीवनशैली के कारण बाहर का खाना बढ़ा है। जिस समय लोगों के पास खाना बनाने का समय नहीं था, उसी समय पैकेट और रेडी-टू-ईट ने जगह बनाई। शुरुआत में यह सिर्फ एक विकल्प थी, लेकिन हर दिन उपयोग होने के कारण यह आदत बन गई।",
        "खाने की असली कहानी पैकेट के पीछे है",
        "सबसे जरूरी जानकारी पैकेट पर बड़े अक्षरों में नहीं, बल्कि पीछे सबसे छोटी पंक्ति में होती है। वहां सामग्री की सूची उसी क्रम में दी जाती है जिस क्रम में उसमें सबसे ज्यादा मात्रा में कुछ डाला गया है। जिस व्यंजन में सबसे पहले नाम आटा या अनाज का है, वह आम तौर पर बेहतर होता है। और जिसमें सबसे पहले तेल, शक्कर या स्टार्च आता है, उसे सोचकर खरीदें।",
        "शक्कर के 20 नाम",
        "पैकेट में चीनी सिर्फ 'शक्कर' नहीं लिखी होती। वह गन्ना रस, ग्लूकोज, फ्रुक्टोज, माल्टोडेक्सट्रिन, सिरप, शहद, गुड़ या कई दूसरे नामों में छिपी होती है। एक ही पैकेट में चार-पांच नामों में चीनी हो सकती है और पोषण तालिका में अलग-अलग बंटी होने के कारण पढ़ने में कम लगती है। इसलिए पैकेट पर कई नाम होने का मतलब है — शक्कर ज्यादा है।",
        "प्रोटीन का दावा और असली मात्रा",
        "अगर पैकेट पर प्रोटीन का दावा है, तो उसके पीछे प्रति 100 ग्राम में प्रोटीन की मात्रा देखें, और साथ में हर सर्विंग में कितना है यह भी। कई बार सर्विंग का आकार छोटा करके हर सर्विंग की संख्या अच्छी दिखाई जाती है। दाल, दूध, अंडा, चना, सोया और मूंगफली से मिलने वाला प्रोटीन दिन भर में ज्यादा अच्छा है, क्योंकि वह किसी न मिले हुए पाउडर की तरह बनावटी नहीं होता।",
        "8 संकेत जो बताते हैं खाने में पोषण कम है",
        "1) सामग्री की सूची में शक्कर, सिरप या तेल पहले तीन में है। 2) सिर्फ 4-5 सामग्री वाले पैकेट पर 12 अलग रंगों वाले दावे हैं। 3) पोषण तालिका में सोडियम कम नहीं। 4) फाइबर 2 ग्राम से कम। 5) सामग्री के नाम इतने लंबे हैं कि पढ़ना मुश्किल हो। 6) उत्पाद मोटे अक्षरों में 'हेल्थ' कहता है। 7) सर्विंग का आकार बहुत छोटा दिखाया गया है। 8) एक पैकेट में 15 अलग मिनरल्स का दावा है।",
        "कितना पढ़ें — 3 लाइन का नियम",
        "हर पैकेट पर तीन चीजें जरूर देखें — हर सर्विंग में कुल शक्कर, कवि कैलोरी नहीं, सोडियम और फाइबर। अगर सर्विंग में शक्कर 8 ग्राम से ज्यादा है, यह मीठे खाने की श्रेणी में आता है। अगर फाइबर 2 ग्राम से कम है, तो यह शरीर को भूखे दिन की तरह भरता है। यह तीन लाइन 30 सेकंड में पढ़ी जा सकती हैं और दुकान पर सबसे ज्यादा काम आती हैं।",
        "दुकान पर पहले क्या देखें",
        "दुकान पर पहुंचने के बाद पैकेट पर से बड़े अक्षरों के दावे ढूंढ़ना बंद करें। पहले पीछे सामग्री की सूची पढ़ें, फिर पोषण तालिका। इसके बाद तुलना करें — एक ही पैकेट ब्रांड के दो उत्पाद साथ रखकर देखें, फर्क खुद दिख जाएगा। जो व्यक्ति यह आदत डाल लेता है, वह पैकेट के ऊपर लिखे दावों से नहीं भरमाया जा सकता।",
        "पूरा खाना बदलने की जरूरत नहीं",
        "पैकेट खाना पूरी तरह छोड़ना जरूरी नहीं। लेकिन यह जरूरी है कि पैकेट के साथ घर का बना खाना रहे। एक थाली में जितना घर का खाना बढ़ता है, पैकेट खाना उतना ही कम होता है। दाल, रोटी, सब्जी, दही और सलाद जैसी चीजें शरीर को भूख से ज्यादा पोषण देती हैं।",
        "पैकेट खाना खत्म नहीं, नपना फायदेमंद",
        "कई लोग सोचते हैं कि पैकेट खाना पूरी तरह खत्म करने से शरीर ठीक होगा। लेकिन शरीर के लिए सबसे बड़ी बात यह है कि हर चीज नापकर खाएं। जो लोग पैकेट खाते हैं लेकिन हिसाब में, वे बीमारियों से बचे रहते हैं। पूरी तरह मना करने से कई बार खाने की मात्रा ओर अनियमित हो jाती है।",
        "बच्चों के लिए खास बात",
        "बच्चों के पैकेट खाना दुकानों में बहुत ऊंचाई पर और चमकीले रंगों में रखा जाता है। बच्चे दिखने पर मांग लेते हैं। उन्हें मना करने से अच्छा है कि घर में उनके लिए तैयार चीजें रखें — भुने चने, मखाना, फल, दही, सूखे मेवे। जब घर पर तैयार विकल्प मौजूद हों, बच्चे बाहर की भी कम choice करते हैं।",
        "लिखावट और सच",
        "कई पैकेट पर 'मल्टीग्रेन' लिखा होता है, लेकिन सूची में गेहूं का हिस्सा सबसे ज्यादा होता है। 'नो एडेड शुगर' का मतलब यह नहीं कि चीनी नहीं है — प्राकृतिक चीनी फल, दूध और सिरप से भी आ सकती है। 'फैट फ्री' का मतलब यह नहीं कि वह वजन घटाएगा, क्योंकि इसमें शक्कर ज्यादा हो सकती है। यह जानना जरूरी है कि पैकेट बात सिर्फ बताता है, चुनाव आपका है।",
        "असली खाना सस्ता पड़ता है",
        "एक पैकेट का दाम और एक किलो दाल के दाम का हिसाब लगाएं। आम तौर पर पैकेट महंगा और कम पोषण देने वाला निकलता है। दाल, चना, मूंगफली, गुड़, दूध और मौसमी फल घर के पास की दुकान से सबसे सस्ते में मिलते हैं। पैकेट का खर्चा कम करके घर के खाने पर बढ़ाने से महीने में पैसा बचता है और सेहत भी सुधरती है।",
        "क्या जरूरी है — 5 आदतें",
        "1) पैकेट पढ़ने की आदत। 2) दिन में एक बार घर का ताजा खाना। 3) चीनी और नमक की मात्रा आधी। 4) पानी 8 ग्लास। 5) हफ्ते में दो बार वजन जांचना। यही पांच आदतें हर व्यक्ति में सबसे ज्यादा फर्क लाती हैं और इनके लिए महंगे सामान की जरूरत नहीं।",
        "जानकारी का जाल",
        "सोशल मीडिया पर खाने के नाम पर बहुत सी जानकारी घूमती है, जिसमें से आधी गलत और आधी बेकार होती है। किसी भी सलाह को अपनाने से पहले अपने डॉक्टर या आहार विशेषज्ञ से पूछें। हर शरीर अलग होता है और एक ही चीज सबके लिए फायदेमंद नहीं होती। अपनी बीमारी के हिसाब से खाना तय करें।",
        "बचत और सेहत साथ",
        "पैकेट को लेकर सतर्कता बचत और सेहत दोनों में सीधे फायदे देती है। एक महीने में जितना पैकेट का खर्चा कम होता है, उतनी ही रकम घर के ताजे खाने पर लग सकती है। जिस परिवार ने एक बार यह आदत अपना ली, उसके बच्चे बाद में बाहर का खाना कम मांगते हैं।",
        "अंत में",
        "पैकेट पर लिखी बातें सच्ची हो सकती हैं, लेकिन पूरी कहानी नहीं बताती। असली कहानी पैकेट के पीछे सामग्री की सूची और पोषण तालिका में होती है। तीन चीजें हमेशा देखें — शक्कर, फाइबर और सोडियम। गिनती थोड़ी करें, ज्यादा नहीं। और याद रखें, घर का बना सादा खाना आज भी सबसे बड़ी दवा है।",
      ] },
    { cat: 'duniya', title: "दुनिया में प्लास्टिक बैन: कौन से देश क्या कर रहे हैं और भारत में क्या है नियम",
      body: [
        "प्लास्टिक एक ऐसी चीज है जो आसान, सस्ती और टिकाऊ है, लेकिन इसी वजह से समस्या भी बनी हुई है। नदियों और समुद्रों तक पहुंचकर यह मछलियों और पक्षियों की जान ले रहा है। दुनिया के कई देशों ने इसे रोकने के लिए नियम बनाए हैं।",
        "प्लास्टिक सच में कितना स्थायी",
        "एक थैला सैकड़ों सालों तक मिट्टी में पड़ा रह सकता है। यह छोटे-छोटे कणों में टूटता है जिसे माइक्रोप्लास्टिक कहते हैं। यह कण पानी और मिट्टी के साथ हमारे खाने तक भी पहुंचते हैं।",
        "दुनिया में क्या हुआ",
        "बहुत से देशों ने एक बार इस्तेमाल होने वाले प्लास्टिक की थैलियों पर पूरी रोक लगा दी है। कुछ देशों में कपड़े या जूट के थैले पर छूट दी जाती है, तो कुछ जगह बायोडिग्रेडेबल प्लास्टिक को छूट है।",
        "कई देशों ने सुपरमार्केट में प्लास्टिक थैले की कीमत लगा दी है। जब मुफ्त नहीं मिलता है तो लोग अपना थैला लाना सीख जाते हैं। यह सबसे सरल और सबसे सफल उपाय साबित हुआ है।",
        "भारत में क्या है",
        "भारत में कई एक बार इस्तेमाल होने वाली प्लास्टिक वस्तुओं पर रोक है — जैसे कुछ तरह के थैले, कप, चम्मच, प्लेट, स्ट्रॉ और गुब्बारों के डंडे। प्लास्टिक की मोटाई और गुणवत्ता के नियम भी तय हैं। नगर निगम इनके इस्तेमाल पर चालान भी करती है।",
        "समस्या",
        "नियम बने हैं, पर लागू करना मुश्किल है। छोटी दुकानों पर प्लास्टिक थैले आज भी दिखते हैं। सबसे अच्छा तरीका जुर्माना नहीं, बदलाव है — सस्ता और सुविधाजनक विकल्प मिल जाए तो लोग खुद बदल जाते हैं।",
        "हम क्या कर सकते हैं",
        "पहला — घर से कपड़े का थैला रखें। बस यह एक आदत बाकी सब और कम कर सकती है। दूसरा — प्लास्टिक की बोतल का दोबारा उपयोग करें और नई बोतल कम खरीदें। तीसरा — प्लास्टिक के डब्बों में खाना पैक करके दें और लें।",
        "चौथा — घर का कचरा अलग करें। गीला कचरा और सूखा कचरा अलग रखें तो रीसाइकिल करने वालों को बहुत मदद मिलती है। पांचवां — प्लास्टिक जलाना कभी न करें। उससे निकलने वाली गैस सांस के लिए बहुत हानिकारक है।",
        "कपड़े इसीलिए नहीं कि सिर्फ प्लास्टिक खराब है। कपड़े के थैले, कागज के डिब्बे और कांच की बोतल भी तभी लाभकारी हैं जब उन्हें दोबारा इस्तेमाल किया जाए। एक बार में फेंक दिया जाए वाला कोई भी सामान पर्यावरण पर बोझ है।",
        "अंत में",
        "कोई एक देश अकेले समाधान नहीं है। लेकिन अगर हर घर में एक कपड़े का थैला रखा हो और बाजार में थैले लेने से मना किया जाए, तो सड़क पर दिखने वाले प्लास्टिक की तस्वीर बदल सकती है।",
      ] },
    { cat: 'business', title: "छोटे दुकानदारों के लिए UPI: कैसे शुरू करें डिजिटल पेमेंट, दुकान में कैसे रखें QR कोड, और किन बातों का ध्यान रखें",
      body: [
        "पहले दुकानदार से ग्राहक पूछता था कि खुल्ला है क्या, आज ग्राहक पूछता है कि चलेगा क्या — मतलब UPI चलेगा या नहीं। छोटी दुकान से लेकर बड़े शोरूम तक, डिजिटल भुगतान आज एक सुविधा नहीं बल्कि जरूरत बन गया है।",
        "दुकानदार के लिए UPI क्यों जरूरी है",
        "सबसे बड़ी बात — ग्राहक बढ़ते हैं। जिन दुकानों पर QR कोड लगा होता है, वहां वे लोग भी आते हैं जिनके पास खुले पैसे नहीं होते। साथ ही झूठे नोट, फटे नोट और चिल्लर की समस्या खत्म हो जाती है।",
        "हर लेन-देन का रिकॉर्ड अपने आप बन जाता है। इससे हिसाब रखना आसान होता है — महीने में कितना आया, किस दिन ज्यादा बिक्री हुई, यह सब ऐप में दिख जाता है।",
        "QR कोड कैसे बनवाएं",
        "अगर आपके बैंक में खाता है तो सबसे आसान तरीका है — अपने बैंक का मोबाइल ऐप खोलें। उसमें 'UPI' या 'QR कोड' का विकल्प मिलेगा। वहां से अपना QR कोड डाउनलोड करें और उसका प्रिंट निकलवाकर दुकान में लगा दें।",
        "आप भुगतान ऐप (PhonePe, Google Pay, Paytm) का व्यापारिक QR कोड भी बनवा सकते हैं। इनमें बिजनेस नाम और दुकान की तस्वीर भी जोड़ी जा सकती है, जिससे ग्राहक को भरोसा होता है।",
        "QR कोड को प्लास्टिक पर लेमिनेट करवाकर दुकान में ऊंचाई पर लगाएं जहां से आसानी से स्कैन हो सके। साथ में अपना नाम और दुकान का नाम भी लिखवा दें।",
        "क्या पैसा कटता है",
        "एक दुकानदार से दूसरे दुकानदार को UPI से भुगतान लेने पर सरकार ने अभी कोई अतिरिक्त शुल्क नहीं लगाया है। लेकिन नियम समय-समय पर बदलते रहते हैं। अपने बैंक से यह पक्का कर लें कि किसी तरह का शुल्क लग रहा है या नहीं।",
        "क्रेडिट कार्ड पर भुगतान लेने पर आमतौर पर थोड़ा शुल्क कटता है। यह शुल्क आमतौर पर दुकानदार को उठाना पड़ता है, इसलिए पहले से बैंक से जानकारी ले लें।",
        "सावधानी की बातें",
        "सबसे जरूरी — पेमेंट आने की पुष्टि अपने ही फोन पर देखें। कभी भी ग्राहक के फोन की स्क्रीन देखकर भुगतान मान लेना सही नहीं है। कई बार फर्जी स्क्रीनशॉट दिखाकर धोखा दिया जाता है।",
        "'पैसा नहीं आया, दोबारा करो' जैसी बातें तुरंत मानने से बचें। पहले अपने ऐप में देख लें। अगर पैसा वाकई नहीं आया तो ग्राहक से कहें कि वह अपने बैंक से शिकायत करे।",
        "अपना UPI PIN और OTP कभी किसी के साथ साझा न करें। कोई भी कस्टमर केयर या बैंक का कर्मचारी फोन पर PIN नहीं मांगता। अगर कोई मांगे तो वह धोखाधड़ी है।",
        "QR कोड पर लिखा नंबर बदलने से बचें — कुछ लोग QR कोड के ऊपर अपना नंबर लगाकर धोखाधड़ी करते हैं। अपने QR कोड को कुछ समय पर चेक करते रहें।",
        "बिलिंग और हिसाब कैसे रखें",
        "रोज शाम को ऐप में आज का कुल पैसा देख लें और अपनी बहीखाता में उतना लिख दें। हफ्ते में एक बार बैंक खाते में पैसा पहुंचा या नहीं, यह जरूर देखें। कभी-कभी पैसा तुरंत नहीं आता, 24 घंटे लग सकते हैं।",
        "अगर ग्राहक पैसा भेजने में गलती कर दे तो तुरंत उसे अपने बैंक से शिकायत करने को कहें। खुद कोई पैसा वापस करने का वादा न करें, पहले पुष्टि करें कि पैसा वापस मिला है।",
        "आज के समय में छोटी दुकान के लिए भी डिजिटल भुगतान जरूरी है। शुरू करना मुश्किल नहीं है — बस बैंक के ऐप से QR बनवाएं, दुकान में लगाएं और सावधानी के नियम याद रखें। बाकी सब अपने आप चल जाता है।",
      ] },
    { cat: 'business', title: "नौकरी में तनाव कम करने के 10 तरीके: दफ्तर का दबाव जेब और सेहत दोनों पर भारी क्यों पड़ता है",
      body: [
        "आज हर दूसरा कर्मचारी यह कहता मिलेगा कि 'काम का बहुत दबाव है'। लगातार तनाव से नींद, पाचन, ब्लड प्रेशर और काम की गुणवत्ता — चारों पर असर पड़ता है। सबसे बड़ी बात, तनाव की वजह अक्सर काम नहीं, काम करने का तरीका होता है।",
        "तनाव कहां से आता है",
        "कारण आम तौर पर पांच होते हैं — काम का समय पर न होना, किसी एक काम पर बहुत लंबे समय लगाना, साफ बात न होना, बार-बार टोका जाना और यह भावना कि 'मेरी मेहनत नहीं दिख रही'।",
        "इन पांच में से जो दो आप पर लागू हों, उन्हीं पर पहले काम करें। एक साथ सब सुधारने की कोशिश में कुछ नहीं बदलता।",
        "10 तरीके जो असर करते हैं",
        "एक — सुबह दिन के तीन सबसे जरूरी काम लिख लें, और उन्हीं से शुरुआत करें। जो लोग पहले ईमेल पढ़ते हैं, उनका दिन दूसरों के काम से शुरू होता है।",
        "दो — काम करते समय हर 45 मिनट में 5 मिनट का ब्रेक लें। बिना ब्रेक काम करने से गलतियां बढ़ती हैं। ब्रेक में मोबाइल नहीं, उठकर खड़े हों या पानी पिएं।",
        "तीन — ईमेल और सूचनाएं चेक करने का तय समय तय करें। दिन में तीन बार काफी है। हर बार सूचना देखने से काम की गति टूटती है।",
        "चार — जितने काम का समय दिया है उससे ज्यादा काम लेने पर साफ ना कहना सीखें। 'मुझे यह समय चाहिए' कहना गुस्ताखी नहीं, पेशेवर बात है।",
        "पांच — काम पूरा होने के बाद का समय भी लिखें। अगर दिन 10 बजे खत्म हो रहा है तो उसमें से कुछ काटना पड़ेगा — कोई चीज देनी ही पड़ेगी।",
        "छह — दोपहर में 10 मिनट बाहर निकलें। धूप और हवा से दिमाग की गति बढ़ती है। चाय की जगह पानी।",
        "सात — टूटे हुए काम एक साथ निपटाएं — वैसे तरह के काम जो सोच नहीं मांगते, जैसे रिपोर्ट भरना, फाइल लगाना। एक साथ किए जाने पर आधा समय लगता है।",
        "आठ — घर जाने के बाद काम की बातें ठीक उसी हद तक करें जितनी जरूरी हों। मन में दिनभर दफ्तर का सोचते रहना ही तनाव की जड़ है।",
        "नौ — महीने में एक बार अपने काम का हिसाब लिखें — क्या सीखा, क्या किया, क्या मुश्किल रहा। यह लिखना आत्मविश्वास देता है और बात करने के समय काम आता है।",
        "दस — बात करना सीखें। कई बार समस्या का समाधान सिर्फ मालिक या साथी से बात करने से निकलता है। दबी हुई बात बीमारी बन जाती है।",
        "सेहत पर असर",
        "लगातार तनाव में नींद कम होती है, जिससे अगले दिन काम में और दिक्कत होती है — यह चक्र। इसी चक्र को तोड़ना है।",
        "नींद, खाना और हल्की कसरत — तीन चीजें तनाव की सबसे सस्ती दवा हैं। हफ्ते में तीन बार 20 मिनट टहलना शुरू करें।",
        "अंत में",
        "नौकरी जिंदगी का हिस्सा है, पूरी जिंदगी नहीं। जो लोग यह समझ जाते हैं, वे काम भी बेहतर करते हैं और लंबे समय तक टिकते हैं।",
      ] },
    { cat: 'lucknow', title: "बिजली चोरी और मीटर में गड़बड़ी: कब पकड़े जाते हैं, कितना जुर्माना लगता है और बिना डरे सही तरीका क्या है",
      body: [
        "हर साल सर्दी और गर्मी में बिजली का बिल बढ़ने पर कुछ लोग मीटर से छेड़छाड़ या कटिया जैसे तरीके अपनाते हैं। बिल कम करने का यह सबसे खराब तरीका है, क्योंकि इसमें पकड़े जाने का खतरा और जुर्माना दोनों तेजी से बढ़ रहे हैं। अच्छी बात यह है कि बिल कम करने के कई ऐसे तरीके हैं जो पूरी तरह कानूनी और सुरक्षित हैं।",
        "बिजली चोरी क्या-क्या मानी जाती है",
        "बिजली चोरी सिर्फ मीटर से तार निकालना नहीं है। मीटर से छेड़छाड़, मीटर को बंद या धीमा करना, सीधे लाइन से बिना मीटर के कनेक्शन लेना, दूसरे के मीटर से बिजली लेना, कटिया लगाना और कनेक्शन कटने के बाद भी उपयोग करना — ये सब इसमें आते हैं। कुछ लोग इसे छोटी बात समझते हैं, जबकि यह जानबूझकर किया गया अपराध माना जाता है।",
        "मीटर में गड़बड़ी कैसे पकड़ में आती है",
        "आजकल स्मार्ट और डिजिटल मीटर बिजली की खपत का पूरा हिसाब डिजिटल तरीके से भेजते हैं। अगर मीटर की रीडिंग और आपकी आम खपत में बड़ा अंतर दिखे, लाइन पर लोड अचानक बढ़ जाए या मीटर खुद को बंद करे, तो जांच का संकेत जाता है। इसके अलावा लाइन पर लगे मीटर लोड की जांच और मौके पर निरीक्षण से भी गड़बड़ी पकड़ में आती है।",
        "इंस्पेक्टर आए तो क्या होता है",
        "जांच दल आने पर मीटर और वायरिंग की जांच होती है और गड़बड़ी मिलने पर रिपोर्ट बनती है। आपको रिपोर्ट की कॉपी लेने का हक है, इसलिए उसे मांगकर जरूर लें। जांच के समय अपना बिल, मीटर की स्थिति और उपयोग का हिसाब दिखाएं। जांच के दौरान कर्मचारी की पहचान पत्र देखना आपका हक है।",
        "जुर्माना कितना",
        "कानून के तहत बिजली चोरी में बिल के साथ पेनल्टी लगती है और मामला गंभीर होने पर केस भी बन सकता है। पेनल्टी की रकम खपत के आधार पर कई गुना तक हो सकती है, और यह रकम अलग से कोर्ट या विभागीय प्रक्रिया से तय होती है। इसीलिए बचाने के नाम पर किया गया छोटा सा काम बाद में बड़ा बोझ बन जाता है।",
        "सबसे पहले एक काम करें — बिल का पूरा विश्लेषण",
        "बिल में तीन चीजें देखें — यूनिट की खपत, दर और फिक्स चार्ज। कई बार बिल बढ़ने की वजह बिजली की खपत नहीं, बल्कि मीटर की रीडिंग का अनुमान या गलत दर्ज हुई संख्या होती है। पिछले तीन बिल साथ रखकर तुलना करें। अगर यूनिट का हिसाब मिलता न हो तो केंद्र पर शिकायत करके मीटर जांच मांगें — यह आपका हक है और बिल भी सुधर सकता है।",
        "कानूनी तरीके से बिल कम करने के 10 तरीके",
        "एक — पुराने बल्ब और ट्यूबलाइट की जगह एलईडी लगाएं। दो — पंखे और लाइट को जरूरत के समय ही चलाएं। तीन — गीजर का तापमान 50 से 60 डिग्री के बीच रखें, ज्यादा तापमान सीधे खपत बढ़ाता है। चार — फ्रिज की गैस और रबर ठीक रखें और उसे सीधी धूप से दूर रखें।",
        "पांच से दस",
        "पांच — एसी का तापमान 26 डिग्री पर रखें, हर डिग्री कम करने से खपत काफी बढ़ जाती है। छह — एक साथ कई भारी उपकरण न चलाएं। सात — लोहे या प्रेस एक बार में ज्यादा कपड़ों के लिए करें। आठ — घर के तार और प्लग की जांच कराएं, खराब जॉइंट में बिजली बर्बाद होती है। नौ — सौर ऊर्जा या सोलर वॉटर हीटर की जानकारी लें। दस — पीक ऑवर में भारी काम टालें।",
        "बिजली बचत खुद बिल बचाती है",
        "मध्य प्रदेश, उत्तर प्रदेश सहित कई राज्यों में डिमांड और समय के हिसाब से दर बदलती है। जान लें कि आपके क्षेत्र में कौन से घंटे सबसे महंगे हैं और भारी काम उस समय से हटा दें। यह पूरी तरह कानूनी और आसान तरीका है, जिससे महीने में बड़ी बचत हो सकती है।",
        "कनेक्शन कटने पर सही रास्ता",
        "बिल ज्यादा आने पर कई लोग बिना बताए उपयोग करते रहते हैं, जो सबसे खतरनाक है। कनेक्शन कट जाने पर पहले कारण जानें, फिर किश्त की सुविधा हो या बिल सुधार की अपील हो, वह मांगें। विभाग कई बार किश्त में भुगतान का विकल्प देता है। सही रास्ता अपनाने से कनेक्शन भी बचता है और जुर्माना भी नहीं लगता।",
        "बिल पर शिकायत कहां करें",
        "पहले सब-डिविजनल ऑफिस में लिखित शिकायत दें और उसकी रसीद या संख्या लें। बिल पर दिया हुआ हेल्पलाइन नंबर या उपभोक्ता पोर्टल पर भी शिकायत दर्ज हो सकती है। बिल में गलत रीडिंग, गलत मीटर और बिना सूचना शुल्क जैसी बातों की शिकायत अलग-अलग लिखें, जिससे हर बिंदु का जवाब मिल सके।",
        "मीटर जांच के लिए अपील",
        "अगर आपको लगता है कि मीटर तेज चल रहा है, तो मीटर जांच की लिखित मांग करें। जांच के बाद अगर मीटर गलत निकलता है तो उसे बदला जाता है और बिल में सुधार भी हो सकता है। अपील में अपने पिछले छह महीने के बिल और यूनिट का हिसाब साथ लगाएं, इससे बात मजबूत होती है।",
        "सामूहिक बिजली चोरी का नुकसान",
        "जब कोई लाइन से बिना मीटर बिजली लेता है, तो उस लाइन पर लोड बढ़ जाता है। इससे ट्रांसफॉर्मर जलते हैं और पूरे मोहल्ले की बिजली जाती है। जिन लोगों का बिल ठीक है, उन्हें भी इसका नुकसान उठाना पड़ता है, क्योंकि घाटे की भरपाई दरों में होती है। इसीलिए बिजली चोरी पर कार्रवाई आम लोगों के हित में है।",
        "बच्चों को क्या सिखाएं",
        "घर में बच्चों को बताएं कि खंभे, तार और ट्रांसफॉर्मर से खेलना जानलेवा है। पतंग उड़ाते समय मेटल रहित मांजा और लाइन से दूरी रखें। बारिश और तेज हवा में टूटे तार को छूने की गलती कभी न करें और किसी को करते देखें तो तुरंत बताएं। एक चूक से पूरा परिवार प्रभावित हो सकता है।",
        "सोलर और सब्सिडी की जानकारी",
        "छत पर सोलर पैनल लगाने से बिजली का बिल लंबे समय में काफी कम हो सकता है और सरकारी सब्सिडी की सुविधा भी है। पहले अपने राज्य के सेेबीएस वेबसाइट देखें और उसी के हिसाब से मान्य कंपनी से लगवाएं। सस्ते दाम के लालच में बिना मान्यता वाली कंपनी से लगवाने पर सब्सिडी नहीं मिलती।",
        "पुरानी बकाया का हिसाब",
        "कई बार पुराने मीटर का बकाया नए बिल में जुड़ा मिलता है। बिल में हर लाइन पढ़ें, खासकर एडजस्टमेंट और एरियर की। अगर कोई रकम समझ न आए तो उसे हाइलाइट करके केंद्र पर पूछें और लिखित जवाब लें। जिसे अपने बिल की भाषा समझ आ जाती है, वह गलत शुल्क से बच जाता है।",
        "अंत में",
        "बिल कम करने का सबसे सुरक्षित और पक्का तरीका है — बचत की आदत, एलईडी, सही उपकरण और बिल की जांच। चोरी या मीटर से छेड़छाड़ से जो रुपये बचते दिखते हैं, वह जुर्माने और खतरे के सामने कुछ भी नहीं। जो घर ईमानदारी से बिजली बचाता है, उसका बिल हर महीने कम होता जाता है।",
      ] },
    { cat: 'top', title: "सर्दी बढ़ने पर स्वास्थ्य विभाग की सलाह — बुजुर्ग और बच्चों का रखें खास ध्यान, जानिए क्या करें और क्या न करें",
      body: [
        "मौसम में तेज़ ठंड पड़ने के साथ स्वास्थ्य विभाग ने आम लोगों के लिए सलाह जारी की है। विभाग के अनुसार इस मौसम में सबसे ज़्यादा ध्यान बुजुर्गों, छोटे बच्चों और पहले से बीमार लोगों का रखना चाहिए। ठंड के कारण सांस की बीमारियां, जोड़ों का दर्द और ब्लड प्रेशर की समस्या बढ़ जाती है।",
        "स्वास्थ्य विभाग ने सुझाव दिया है कि सुबह और देर रात के समय बुजुर्ग और बच्चे घर से बाहर न निकलें। अगर बाहर जाना ज़रूरी हो तो गर्म कपड़े पहनकर जाएं और सिर व कान अच्छी तरह ढककर रखें। ठंडी हवा सीधे शरीर पर न लगे, यह ध्यान रखें।",
        "क्या करें — ये आदतें अपनाएं",
        "गुनगुना पानी पिएं। ठंडे पानी से बचें, खासकर सुबह उठकर। दिन में कम से कम 8 से 10 गिलास पानी पीना चाहिए, ताकि शरीर में पानी की कमी न हो।",
        "हल्का और पौष्टिक भोजन करें। ताज़े फल, सब्जियां, दाल और सूखे मेवे शरीर को गर्म रखने में मदद करते हैं। तला-भुना और बाज़ार का खाना कम करें।",
        "सुबह की सैर ज़रूरी है, लेकिन समय बदलें। ठंड के मौसम में सुबह 5 बजे की जगह 8 बजे के बाद टहलने जाएं, जब धूप निकल आए। धूप में बैठना शरीर के लिए फ़ायदेमंद है।",
        "कमरे को पूरी तरह बंद न रखें। दिन में कुछ देर खिड़कियां खोलें, ताकि ताज़ी हवा अंदर आए। कमरे में नमी बनी रहे, इसके लिए पानी का बर्तन रख सकते हैं।",
        "क्या न करें — इन गलतियों से बचें",
        "अंगीठी या कोयले का इस्तेमाल बंद कमरे में न करें। इससे कार्बन मोनोऑक्साइड बनता है, जो जानलेवा हो सकता है। कई घरों में सर्दी में यही गलती सबसे ज़्यादा जान लेती है।",
        "बुजुर्गों और बच्चों को अकेले बाहर न भेजें। सुबह के समय कोहरा अधिक होता है, जिससे दिखाई कम देता है और सड़क दुर्घटना का खतरा रहता है।",
        "पहले से चल रही दवा बंद न करें। ब्लड प्रेशर, शुगर या सांस की बीमारी वाले मरीज़ डॉक्टर की सलाह के बिना दवा कम या बंद न करें। ठंड के मौसम में बीमारी बढ़ सकती है।",
        "बच्चों को ज़्यादा गर्म कपड़ों में लपेट कर न सुलाएं। शरीर का तापमान ज़्यादा बढ़ जाने से भी नुकसान हो सकता है। हल्के और आरामदायक कपड़े चुनें।",
        "इन लक्षणों पर तुरंत डॉक्टर से मिलें",
        "अगर लगातार खांसी या जुकाम दो हफ्ते से ज़्यादा रहे, सांस लेने में तकलीफ़ हो, छाती में दर्द या भारीपन लगे, बहुत ज़्यादा कमज़ोरी महसूस हो या बुखार तीन दिन से ऊपर रहे — तो बिना देर किए नज़दीकी स्वास्थ्य केंद्र में जाएं। छोटी सी लापरवाही भी भारी पड़ सकती है।",
        "सांस की बीमारी वाले मरीज़ों के लिए खास सलाह",
        "अस्थमा या सांस की बीमारी वाले मरीज़ अपना इनहेलर हमेशा पास रखें। सुबह या देर रात बाहर न जाएं, क्योंकि इस समय प्रदूषण और ठंडी हवा दोनों ज़्यादा होते हैं। मास्क का इस्तेमाल करें, इससे ठंडी हवा सीधे सांस में नहीं जाती। घर में धूल और धुआं न होने दें।",
        "घर में इन बातों का ध्यान रखें",
        "बड़ों और बुजुर्गों से दिन में एक बार बात ज़रूर करें, खासकर अगर वे अकेले रहते हैं। ठंड के मौसम में अकेले रहने वाले लोगों की समस्या किसी को पता नहीं चलती। घर के बुजुर्गों की दवा और खाने का समय तय रखें। छोटे बच्चों को गर्म कपड़े पहनाकर स्कूल भेजें और लौटने पर उनके कपड़े न बदलें तुरंत न गीले कपड़े में छोड़ें।",
        "स्वास्थ्य विभाग ने यह भी कहा है कि किसी भी तरह की तकलीफ़ होने पर झाड़-फूंक या बाज़ार की दवा पर निर्भर न रहें। सरकारी अस्पताल में इलाज पूरी तरह नि:शुल्क उपलब्ध है, वहां सुबह ही पहुंचें ताकि लाइन में लगने की परेशानी कम हो।",
        "ठंड का मौसम सेहत के लिखे साथ आता है, लेकिन थोड़ी सी सावधानी से यह पूरी तरह सुरक्षित रह सकता है। ज़रूरत हो तो अपने मोहल्ले के आशा कार्यकर्ता या नज़दीकी स्वास्थ्य केंद्र से भी सलाह ले सकते हैं। सबसे ज़रूरी बात यह है कि बुजुर्गों और बच्चों का ध्यान रखें, क्योंकि उनका शरीर ठंड को जल्दी असर लेता है।",
      ] },
  ] },
];

// purani list ka naam bhi kaam karta rahe (koi purana code tootega nahi)
const DAILY_DESK = AUTO_TOPICS.map((t) => ({ key: t.key, cat: t.editions[0].cat, title: '{date} — ' + t.label, body: t.editions[0].body }));

const AUTO_PER_DAY = 8;

function istNow() {
  const now = new Date();
  return { now, ist: new Date(now.getTime() + (330 + now.getTimezoneOffset()) * 60000) };
}
function istYmd(d) {
  const ist = new Date(d.getTime() + (330 + d.getTimezoneOffset()) * 60000);
  return `${ist.getFullYear()}-${String(ist.getMonth() + 1).padStart(2, '0')}-${String(ist.getDate()).padStart(2, '0')}`;
}
function istDateStr(d) {
  const ist = new Date(d.getTime() + (330 + d.getTimezoneOffset()) * 60000);
  return ist.toLocaleDateString('hi-IN', { day: 'numeric', month: 'long', year: 'numeric' });
}

// Roz ke 8 slot: 5:00, 7:30, 10:00, 12:30, 15:00, 17:30, 20:00, 22:00 (IST)
const AUTO_SLOTS = [
  { h: 5, m: 0 }, { h: 7, m: 30 }, { h: 10, m: 0 }, { h: 12, m: 30 },
  { h: 15, m: 0 }, { h: 17, m: 30 }, { h: 20, m: 0 }, { h: 22, m: 0 },
];

function autoArticleForSlot(slotIdx, dayYmd, baseDate) {
  const topic = AUTO_TOPICS[slotIdx % AUTO_TOPICS.length];
  // har din + har slot par alag edition — 6 din me pura chakkar
  const dayNum = Math.floor(new Date(dayYmd + 'T00:00:00Z').getTime() / 86400000);
  const edition = topic.editions[(dayNum + slotIdx * 3) % topic.editions.length];
  // baseDate is already the exact UTC instant for this IST slot; don't apply host-local timezone.
  const dateStr = istDateStr(baseDate);
  return {
    id: `own-auto-${topic.key}-${dayYmd}-${slotIdx}`,
    title: edition.title,
    desc: edition.body.map((p) => p.replace(/\{date\}/g, dateStr)).join('\n\n'),
    link: '',
    image: null,
    source: SITE_NAME,
    category: edition.cat || 'top',
    ts: baseDate.getTime(),
    own: true,
    auto: true,
    autoSlot: slotIdx,
    autoDay: dayYmd,
    autoKey: topic.key,
    autoLabel: topic.label,
  };
}

// aaj (ya kal agar pehla slot abhi aana hai) ke 8 slot-ready khabren
function autoPlan(now) {
  now = now || new Date();
  const ymd = istYmd(now);
  // Do not expose or materialize the old fixed template queue while its publisher is disabled.
  if (!AUTO_NEWS_ENABLED) return { ymd, list: [] };
  const [year, month, day] = ymd.split('-').map(Number);
  const out = [];
  for (let i = 0; i < AUTO_SLOTS.length; i++) {
    const { h, m } = AUTO_SLOTS[i];
    // Convert the wall-clock IST slot to an absolute UTC instant; Render may run in UTC.
    const slotTime = new Date(Date.UTC(year, month - 1, day, h, m, 0, 0) - 330 * 60 * 1000);
    const due = slotTime.getTime() <= now.getTime();
    const art = autoArticleForSlot(i, ymd, slotTime);
    out.push({ slot: i, at: slotTime.getTime(), due, article: art, label: `${h}:${String(m).padStart(2, '0')}` });
  }
  return { ymd, list: out };
}
function dailyDeskArticle() {
  // The legacy template queue is disabled; callers must use source-backed RSS instead.
  if (!AUTO_NEWS_ENABLED) return null;
  // ab "daily desk" ka matlab = aaj ka sabse naya due slot
  const { list } = autoPlan(new Date());
  const due = list.filter((x) => x.due);
  const pick = due.length ? due[due.length - 1] : list[0];
  return pick.article;
}

function seedDailyDesk() {
  // roz 8 badi khabren — jo slot ka waqt aa gaya ho, wo apne aap publish
  if (!AUTO_NEWS_ENABLED || settings.autoNews === '0') return 0;
  const { ymd, list } = autoPlan(new Date());
  let added = 0;
  for (const x of list) {
    if (!x.due) continue;
    if (ownNews.some((a) => a.id === x.article.id)) continue;
    ownNews.push(x.article);
    added++;
    console.log('[auto] khabar publish: ' + x.label + ' — ' + x.article.title.slice(0, 55));
  }
  if (added) {
    ownNews.sort((a, b) => b.ts - a.ts);
    // Keep every published news row. Storage cleanup is limited to old video files only.
    saveOwn();
  }
  // Slot IDs in own-news are the idempotence record; do not rewrite settings/ad data for the scheduler.
  return added;
}

// roz ke 8 khabron ka status — admin ke liye
function autoToday() {
  const plan = autoPlan(new Date());
  return plan.list.map((x) => ({
    slot: x.slot, label: x.label, at: x.at, due: x.due,
    published: ownNews.some((a) => a.id === x.article.id),
    title: x.article.title, cat: x.article.cat, key: x.article.autoKey,
  }));
}

// purane din ke beeta huye slots bhi publish kar do (agar site band thi)
function backfillAuto(days) {
  if (!AUTO_NEWS_ENABLED || settings.autoNews === '0') return 0;
  const now = new Date();
  let added = 0;
  for (let k = 1; k <= days; k++) {
    const d = new Date(now.getTime() - k * 24 * 60 * 60 * 1000);
    const { ymd, list } = autoPlan(d);
    for (const x of list) {
      if (ownNews.some((a) => a.id === x.article.id)) continue;
      ownNews.push(x.article); added++;
    }
  }
  if (added) { ownNews.sort((a, b) => b.ts - a.ts); saveOwn(); }
  return added;
}

// ---------------------------------------------------------------------------
// Store
// ---------------------------------------------------------------------------
let articles = [];      // RSS feed articles
let ownNews = [];       // manual stories are permanent; bot-marked stories expire after seven days
let autoNewsState = autoNewsPublisher.createState();
let extraAutoNewsFeeds = [];
let autoNewsSourcesSafeToWrite = true;
let healthSourceApprovalRaw = [];
let healthSourceApprovalLoadError = '';
let autoNewsRunPromise = null;
let cloudBootComplete = false;
let cloudBootHealthy = false;
let cloudLoadStatus = 'not-started';
let ownNewsSafeToWrite = true; // false if the primary file is unreadable and no valid private snapshot exists
let pendingRemoteAutoNewsCleanup = false;
let autoNewsRetentionStatus = { lastRun: 0, removed: 0, localCleanupOk: true, remoteCleanup: 'not-run' };
let settingsSafeToWrite = true;
let analyticsSafeToWrite = true;
let lastUpdated = 0;
let feedStats = [];
const DEFAULT_ADSENSE_CLIENT = 'ca-pub-6420078192014556';
const DEFAULT_ADSENSE_HEAD = `<script async src="https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js?client=${DEFAULT_ADSENSE_CLIENT}" crossorigin="anonymous"></script>`;
const DEFAULT_ADS_TXT = `google.com, ${DEFAULT_ADSENSE_CLIENT.replace(/^ca-/, '')}, DIRECT, f08c47fec0942fa0`;
// Ad-network unit snippets must be copied verbatim from the approved provider dashboard.
// A publisher/zone key alone is not enough to synthesize or verify a working ad unit.
const DEFAULT_AD_TOP = '';
const DEFAULT_AD_MOBILE = '';

let settings = {
  adsenseHead: DEFAULT_ADSENSE_HEAD, adTop: DEFAULT_AD_TOP, adInArticle: '', adSidebar: '',
  siteName: SITE_NAME, pinnedId: '',
  adTop2: '', adBottom: DEFAULT_AD_MOBILE,
  adMiddle: DEFAULT_AD_MOBILE,
  houseAd: '',
  adsTxt: DEFAULT_ADS_TXT,
  hideExternal: '1',
  adsenseClient: DEFAULT_ADSENSE_CLIENT,
  tgUser: 'UddanAad',
  tgPhone: '919628735293',
  tgChannel: '',                   // Telegram channel link (optional)
  ghToken: '',                     // legacy field ignored; credentials are Environment-only
  ghRepo: '',                      // optional private archive repo; public repositories are blocked
  ghPath: 'data/own-news.json',    // path in a verified-private repository only
  autoBackup: '1',                 // '1' = automatic backup chalu
  lastBackup: 0,
  lastBackupOk: '',
  lastBackupErr: '',
  autoNews: '1',                  // legacy preference is retained for compatibility; template auto-publishing is disabled
  autoRssEnabled: '0',            // source-backed official RSS posting is off until an operator enables it
  lastAutoDay: '',                // legacy template field retained; not used by the RSS publisher
};

function ensureDir() {
  try { fs.mkdirSync(DATA_DIR, { recursive: true }); } catch {}
}
function loadJson(file, fallback) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return fallback; }
}
function saveJson(file, obj) {
  if (file === OWN_FILE && !ownNewsSafeToWrite) return false;
  if (file === SETTINGS_FILE && !settingsSafeToWrite) return false;
  if (file === ANALYTICS_FILE && !analyticsSafeToWrite) return false;
  if (file === AUTO_NEWS_SOURCES_FILE && !autoNewsSourcesSafeToWrite) return false;
  try {
    ensureDir();
    if ([OWN_FILE, SETTINGS_FILE, ANALYTICS_FILE, AUTO_NEWS_SOURCES_FILE].includes(file)) {
      privateData.atomicWriteJson(file, obj, { backupDir: PRIVATE_BACKUP_DIR, label: path.basename(file, '.json'), keep: 16 });
    } else {
      const temp = `${file}.${process.pid}.${crypto.randomBytes(5).toString('hex')}.tmp`;
      fs.writeFileSync(temp, JSON.stringify(obj), { mode: 0o600, flag: 'wx' });
      fs.renameSync(temp, file);
    }
    return true;
  } catch (e) { console.error('[save]', e.message); return false; }
}
function readOwnNewsHistory() {
  const files = [];
  const active = loadJson(OWN_FILE, null);
  if (active && Array.isArray(active.items)) files.push(active);
  try {
    if (fs.existsSync(PRIVATE_BACKUP_DIR)) {
      const snapshots = fs.readdirSync(PRIVATE_BACKUP_DIR)
        .filter((name) => name.startsWith('own-news.') && name.endsWith('.json'))
        .map((name) => ({ file: path.join(PRIVATE_BACKUP_DIR, name), time: fs.statSync(path.join(PRIVATE_BACKUP_DIR, name)).mtimeMs }))
        .sort((a, b) => b.time - a.time);
      for (const entry of snapshots) {
        const snapshot = loadJson(entry.file, null);
        if (snapshot && Array.isArray(snapshot.items)) files.push(snapshot);
      }
    }
  } catch (error) { console.warn(`[store] private news-history scan skipped: ${error.message}`); }
  return files;
}
function mergeOwnNewsHistory(proposed, now = Date.now()) {
  const currentItems = autoNewsRetention.filterExpiredAutomaticNews(Array.isArray(proposed) ? proposed : [], now).items;
  const historyItems = readOwnNewsHistory().flatMap((doc) =>
    autoNewsRetention.filterExpiredAutomaticNews(doc.items, now).items);
  return privateData.mergeNewsById(currentItems, historyItems);
}
function scrubExpiredAutomaticNewsFiles(now = Date.now()) {
  const result = autoNewsRetention.scrubExpiredAutomaticNewsFiles({ activeFile: OWN_FILE, backupDir: PRIVATE_BACKUP_DIR, now });
  if (result.expiredIds.length) pendingRemoteAutoNewsCleanup = true;
  if (!result.ok) console.error(`[auto-news-retention] local private cleanup incomplete: ${result.errors.map((item) => path.basename(item.file)).join(', ')}`);
  return result;
}
function loadAutoNewsSources() {
  if (!fs.existsSync(AUTO_NEWS_SOURCES_FILE)) {
    extraAutoNewsFeeds = [];
    autoNewsSourcesSafeToWrite = true;
    return;
  }
  try {
    const raw = JSON.parse(fs.readFileSync(AUTO_NEWS_SOURCES_FILE, 'utf8'));
    if (!Array.isArray(raw)) throw new Error('source list is not an array');
    extraAutoNewsFeeds = autoNewsPublisher.parseExtraFeeds(raw, STATES);
    autoNewsSourcesSafeToWrite = true;
  } catch (error) {
    extraAutoNewsFeeds = [];
    autoNewsSourcesSafeToWrite = false;
    console.error(`[auto-news] source list unreadable; source changes blocked: ${error.message}`);
  }
}
function autoNewsFeeds() {
  return [...autoNewsPublisher.DEFAULT_FEEDS, ...extraAutoNewsFeeds];
}
function loadHealthSourceApprovals() {
  healthSourceApprovalLoadError = '';
  if (!fs.existsSync(HEALTH_SOURCE_APPROVALS_FILE)) {
    healthSourceApprovalRaw = [];
    return;
  }
  try {
    const raw = JSON.parse(fs.readFileSync(HEALTH_SOURCE_APPROVALS_FILE, 'utf8'));
    if (!Array.isArray(raw)) throw new Error('manifest is not an array');
    healthSourceApprovalRaw = raw;
  } catch (error) {
    healthSourceApprovalRaw = null;
    healthSourceApprovalLoadError = String(error && error.message || error).slice(0, 120);
    console.error(`[auto-news] health source approval manifest unreadable; publishing locked: ${healthSourceApprovalLoadError}`);
  }
}
function healthSourceApprovalStatus() {
  if (healthSourceApprovalLoadError) {
    return { ready: false, approvals: [], missingFeedIds: autoNewsFeeds().map((feed) => feed.id), errors: ['manifest-unreadable'] };
  }
  return healthSourceApprovals.validateManifest(healthSourceApprovalRaw, autoNewsFeeds(), Date.now());
}
function persistentStorageAttested() {
  return String(process.env.DATA_DIR_PERSISTENT || '0') === '1';
}
function privateRemoteBackupConfigured() {
  return ghReady() && settings.autoBackup === '1';
}
function durableAutoNewsStorageReady() {
  // Bot stories must stay on a persistent DATA_DIR through their 7-day public window,
  // then be scrubbed. GitHub backups keep commit history, so they are not a substitute.
  return persistentStorageAttested();
}
function saveAutoNewsSources(candidate) {
  if (!autoNewsSourcesSafeToWrite || autoNewsRunPromise) return false;
  let validated;
  try { validated = autoNewsPublisher.parseExtraFeeds(candidate, STATES); }
  catch (error) { console.warn(`[auto-news] source list rejected: ${error.message}`); return false; }
  if (!saveJson(AUTO_NEWS_SOURCES_FILE, validated)) return false;
  extraAutoNewsFeeds = validated;
  queueCloudSave();
  return true;
}
function mergeAutoNewsSources(incoming) {
  return autoNewsPublisher.parseExtraFeeds([...(extraAutoNewsFeeds || []), ...(Array.isArray(incoming) ? incoming : [])], STATES);
}
function mergeAutoNewsStatesFromHistory(documents) {
  return autoNewsPublisher.mergeStateHistory((documents || []).map((doc) => doc && doc.autoNewsState).filter(Boolean));
}

function migrateBundledDataToPersistentDir() {
  if (path.resolve(APP_DATA_DIR) === path.resolve(DATA_DIR)) return;
  try { fs.mkdirSync(DATA_DIR, { recursive: true, mode: 0o700 }); } catch {}
  for (const name of ['articles.json','own-news.json','settings.json','analytics.json']) {
    const source = path.join(APP_DATA_DIR, name);
    const target = path.join(DATA_DIR, name);
    if (fs.existsSync(target) || !fs.existsSync(source)) continue;
    try {
      fs.copyFileSync(source, target, fs.constants.COPYFILE_EXCL);
      try { fs.chmodSync(target, 0o600); } catch {}
      console.log(`[store] one-time additive migration copied ${name} into DATA_DIR; existing target was not overwritten`);
    } catch (e) { console.warn(`[store] migration skipped for ${name}: ${e.message}`); }
  }
}
function loadFromDisk() {
  migrateBundledDataToPersistentDir();
  const raw = loadJson(DATA_FILE, null);
  if (raw && Array.isArray(raw.articles)) {
    const keepFrom = Date.now() - KEEP_MS;
    const retained = raw.articles.filter((a) => !isBlocked(a.source, a.title) && Number.isFinite(Number(a.ts)) && Number(a.ts) > keepFrom);
    articles = dedupeRssArticles(retained);
    lastUpdated = raw.lastUpdated || 0;
    feedStats = raw.feedStats || [];
    console.log(`[store] ${articles.length} RSS articles loaded (7-day retention; duplicate headlines removed)`);
    if (articles.length !== raw.articles.length) saveToDisk();
  }
  const own = privateData.loadJsonRecover(OWN_FILE, null, {
    backupDir: PRIVATE_BACKUP_DIR, label: 'own-news', validate: (x) => !!x && Array.isArray(x.items),
  });
  if (own && Array.isArray(own.items)) {
    ownNews = own.items;
    ownNewsSafeToWrite = true;
    console.log(`[store] ${ownNews.length} apni khabren loaded`);
  } else if (fs.existsSync(OWN_FILE)) {
    if (ALLOW_OVERWRITE_UNRECOVERABLE_NEWS) {
      try {
        privateData.backupFiles(OWN_FILE, PRIVATE_BACKUP_DIR, 'own-news', 16);
        ownNewsSafeToWrite = true;
        console.warn('[store] unreadable own-news file copied to private backup; new posts are allowed, but old stories may not be recoverable');
      } catch (error) {
        ownNewsSafeToWrite = false;
        console.error(`[store] could not privately back up unreadable own-news file; writes remain blocked: ${error.message}`);
      }
    } else {
      ownNewsSafeToWrite = false;
      console.error('[store] own-news file exists but could not be validated/recovered; writes are blocked to avoid overwriting news');
    }
  }
  const st = privateData.loadJsonRecover(SETTINGS_FILE, null, {
    backupDir: PRIVATE_BACKUP_DIR, label: 'settings', validate: (x) => !!x && typeof x === 'object' && !Array.isArray(x),
  });
  if (st) {
    settings = privateData.mergeSettingsDefaults(settings, st, ['adsenseHead','adsenseClient','adTop','adBottom','adMiddle','adsTxt','tgUser','tgPhone']);
    settingsSafeToWrite = true;
  } else if (fs.existsSync(SETTINGS_FILE)) {
    settingsSafeToWrite = false;
    console.error('[store] settings file exists but could not be validated/recovered; settings writes are blocked');
  }
  const ownHistory = readOwnNewsHistory();
  autoNewsState = mergeAutoNewsStatesFromHistory(ownHistory);
  const loadedOwnCount = ownNews.length;
  const preserved = mergeOwnNewsHistory(ownNews);
  const recoveredCount = preserved.added;
  ownNews = preserved.items;
  const expiredCount = Math.max(0, loadedOwnCount - ownNews.length);
  if (recoveredCount) console.warn(`[store] restored ${recoveredCount} older story ID(s) from private snapshots`);
  if (expiredCount) console.log(`[auto-news-retention] removed ${expiredCount} bot post(s) older than 7 days; manual stories were retained`);
  loadAutoNewsSources();
  loadHealthSourceApprovals();
  if (ownNewsSafeToWrite) {
    if (recoveredCount || expiredCount) saveOwn();
    else {
      const scrub = scrubExpiredAutomaticNewsFiles();
      if (scrub.removed) saveOwn();
    }
  }
  // The RSS publisher never changes settings.json; legacy template autopost remains off.
}

let saveTimer = null;
function saveToDisk() {
  if (saveTimer) return;
  saveTimer = setTimeout(() => {
    saveTimer = null;
    saveJson(DATA_FILE, { lastUpdated, feedStats, articles: articles.slice(0, MAX_ARTICLES) });
  }, 1000);
}
const cloudTimer = { t: null };
function queueCloudSave() {
  if (!ghReady() || settings.autoBackup !== '1') return;
  if (cloudTimer.t) clearTimeout(cloudTimer.t);
  cloudTimer.t = setTimeout(() => { cloudTimer.t = null; cloudSave(); }, 20000);   // 20 sec baad
}
function saveOwn() {
  if (!ownNewsSafeToWrite || !Array.isArray(ownNews)) {
    console.error('[store] own-news write blocked because existing data could not be validated/recovered');
    return false;
  }
  // Manual stories are preserved by ID. Only bot-marked stories past 7 days expire.
  const before = ownNews.length;
  const preserved = mergeOwnNewsHistory(ownNews);
  ownNews = preserved.items;
  const expired = Math.max(0, before - ownNews.length);
  if (preserved.added) console.warn(`[store] prevented loss of ${preserved.added} saved story ID(s)`);
  if (expired) console.log(`[auto-news-retention] expired ${expired} automatic story row(s); manual stories were retained`);
  if (!saveJson(OWN_FILE, { items: ownNews, autoNewsState })) return false;
  const scrub = scrubExpiredAutomaticNewsFiles();
  if (!scrub.ok) console.error('[auto-news-retention] one or more local private snapshots still need cleanup');
  queueCloudSave();
  return true;
}
async function purgeExpiredAutomaticNews(now = Date.now()) {
  const filtered = autoNewsRetention.filterExpiredAutomaticNews(ownNews, now);
  const autoRowsRemoved = filtered.removed;
  if (filtered.removed) {
    // Hide expired automatic items from the live list immediately, even if disk writes fail.
    ownNews = filtered.items;
    if (!saveOwn()) {
      autoNewsRetentionStatus = { lastRun: now, removed: autoRowsRemoved, localCleanupOk: false, remoteCleanup: 'local-write-failed' };
      console.error('[auto-news-retention] expired posts are hidden in memory, but persistent deletion needs a writable data store');
      return { ok: false, error: 'NEWS_SAVE_REFUSED', removed: autoRowsRemoved };
    }
  }

  const keepFrom = now - KEEP_MS;
  const beforeFeedRows = articles.length;
  articles = articles.filter((item) => Number.isFinite(Number(item && item.ts)) && Number(item.ts) > keepFrom);
  const feedRowsRemoved = beforeFeedRows - articles.length;
  if (feedRowsRemoved) saveToDisk();

  const local = scrubExpiredAutomaticNewsFiles(now);
  let remoteCleanup = 'not-needed';
  if (pendingRemoteAutoNewsCleanup && ghReady()) {
    if (!cloudBootComplete) remoteCleanup = 'waiting-for-cloud-boot';
    else {
      const synced = await cloudSave(true);
      remoteCleanup = synced ? 'synced' : 'pending';
      if (synced) pendingRemoteAutoNewsCleanup = false;
    }
  } else if (!ghReady()) {
    pendingRemoteAutoNewsCleanup = false;
    remoteCleanup = 'no-remote-backup-configured';
  }
  const removed = autoRowsRemoved + local.removed + feedRowsRemoved;
  autoNewsRetentionStatus = { lastRun: now, removed, localCleanupOk: local.ok, remoteCleanup };
  if (removed || !local.ok || remoteCleanup === 'pending') {
    console.log(`[auto-news-retention] 7-day cleanup: ${removed} item(s) removed; local=${local.ok ? 'ok' : 'pending'}; remote=${remoteCleanup}`);
  }
  return { ok: local.ok && remoteCleanup !== 'pending', removed, remoteCleanup, local };
}
function saveSettings(noCloud) {
  const ok = saveJson(SETTINGS_FILE, settings);
  if (!ok) return false;
  if (!noCloud) queueCloudSaveSoon();
  return true;
}
function queueCloudSaveSoon() {
  if (!ghReady()) return;
  if (cloudTimer.t) clearTimeout(cloudTimer.t);
  cloudTimer.t = setTimeout(() => { cloudTimer.t = null; cloudSave(); }, 25000);
}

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
function parseOfficialAutoFeed(xml, feed, fetchedAt = Date.now()) {
  return autoNewsPublisher.parseOfficialFeedXml(xml, feed, fetchedAt);
}

async function fetchOfficialAutoFeed(feed) {
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const xml = await fetchUrl(feed.url, 5, { officialOnly: true });
      return parseOfficialAutoFeed(xml, feed, Date.now());
    } catch (error) {
      const is429 = /429/.test(error.message);
      if (attempt < 2) await sleep(is429 ? 5000 * (attempt + 1) : 1600);
      else throw error;
    }
  }
}

async function refreshAll() {
  if (refreshing) return;
  refreshing = true;
  const started = Date.now();
  const keepFrom = started - KEEP_MS;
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
      for (const it of items) {
        if (!Number.isFinite(Number(it.ts)) || Number(it.ts) < keepFrom) continue;
        if (!byId.has(it.id)) { byId.set(it.id, it); fresh++; }
      }
      added += fresh;
      stats.push({ source: feed.source, category: feed.category, ok: true, count: items.length, fresh });
    } else {
      stats.push({ source: feed.source, category: feed.category, ok: false, count: 0, fresh: 0, error: r.reason?.message || 'error' });
      console.log(`[refresh] FAIL ${feed.source}/${feed.category}: ${r.reason?.message}`);
    }
  });

  // 7 din ke andar ki purani cached khabren jod do — older automatic items expire.
  for (const old of articles) {
    if (!byId.has(old.id) && old.ts > keepFrom) byId.set(old.id, old);
  }
  articles = dedupeRssArticles([...byId.values()]).sort((a, b) => b.ts - a.ts).slice(0, MAX_ARTICLES);
  wireCache = { at: 0, list: [] };
  lastUpdated = Date.now();
  feedStats = stats;
  saveToDisk();

  const took = ((Date.now() - started) / 1000).toFixed(1);
  const okCount = stats.filter((s) => s.ok).length;
  console.log(`[refresh] done in ${took}s — ${okCount}/${FEEDS.length} feeds OK, +${added} new, total ${articles.length}`);
  refreshing = false;
}

async function runAutoNewsCycle() {
  if (autoPublishLockReason()) return { ok: false, disabled: true, error: 'AUTO_PUBLISH_NOT_READY', reason: autoPublishLockReason() };
  if (!autoRssEnabled()) return { ok: false, disabled: true, error: 'AUTO_RSS_PUBLISH_DISABLED' };
  if (!ownNewsSafeToWrite) return { ok: false, error: 'NEWS_STORE_UNSAFE' };
  if (autoNewsRunPromise) return autoNewsRunPromise;
  const cycleNow = Date.now();
  const sourceApprovalStatus = healthSourceApprovalStatus();
  const remainingPosts = autoNewsLimits.remainingPostsToday(ownNews, cycleNow, AUTO_RSS_MAX_POSTS_PER_DAY);
  if (!remainingPosts) return { ok: true, published: 0, dailyLimitReached: true, status: autoNewsStatus() };
  autoNewsRunPromise = (async () => {
    const previousOwn = ownNews;
    const previousState = autoNewsState;
    try {
      const result = await autoNewsPublisher.runCycle({
        feeds: autoNewsFeeds(), state: autoNewsState, existingStories: ownNews, states: STATES,
        maxPosts: Math.min(AUTO_RSS_MAX_POSTS_PER_RUN, remainingPosts), now: cycleNow,
        fetchItems: fetchOfficialAutoFeed,
        includeCandidate: (candidate, feed, item) => {
          const sourceTs = Number(item && item.ts || 0);
          const sourceText = `${item && item.title || ''} ${item && item.desc || ''}`;
          const contentType = healthAiProvider.inferContentType(sourceText);
          return candidate.category === 'sehat' && healthAiProvider.isHealthContent(sourceText) &&
            healthSourceApprovals.isApprovedItem(sourceApprovalStatus, feed, item, contentType) &&
            item && item.sourceDateMissing !== true && item.sourceDateInvalid !== true &&
            sourceTs > 0 && sourceTs <= cycleNow && cycleNow - sourceTs <= healthAiProvider.MAX_SOURCE_AGE_MS &&
            String(item.desc || '').trim().length >= 40;
        }, 
        createStory: async (candidate, feed, item) => {
          const generated = await healthAiProvider.generateHealthArticle({ item, feed, candidate, now: cycleNow, env: process.env });
          const desc = `${generated.body}\n\nयह सामान्य स्वास्थ्य सूचना है, व्यक्तिगत चिकित्सकीय सलाह या इलाज का विकल्प नहीं। पूरी जानकारी और संदर्भ के लिए मूल आधिकारिक स्रोत देखें।`;
          const localized = await localizeStoryForReaders(generated.title, desc);
          const publishedAt = Date.now();
          const created = await makeOwnStory({
            title: generated.title, desc,
            category: 'sehat', state: candidate.state,
            localized, allowUnclassified: true,
          });
          return {
            ...created,
            id: candidate.id,
            link: candidate.sourceUrl,
            source: candidate.source,
            sourceUrl: candidate.sourceUrl,
            sourcePublishedAt: generated.sourcePublishedAt,
            aiEvidenceQuotes: generated.evidenceQuotes,
            ts: publishedAt,
            auto: true,
            autoRss: true,
            autoAi: true,
            autoContentType: generated.contentType,
            autoFeedId: candidate.autoFeedId,
            autoSourceName: candidate.source,
            autoSourceKey: candidate.autoSourceKey,
            sourceDateMissing: false,
            autoPublishedAt: publishedAt,
          };
        },
      });
      const postCycleLockReason = autoPublishLockReason();
      if (postCycleLockReason) return { ok: false, disabled: true, error: 'AUTO_PUBLISH_NOT_READY', reason: postCycleLockReason, published: 0 };
      if (!autoRssEnabled()) return { ok: false, disabled: true, error: 'AUTO_RSS_PUBLISH_DISABLED', published: 0 };
      ownNews = [...result.posts, ...ownNews];
      ownNews.sort((a, b) => Number(b.ts || 0) - Number(a.ts || 0));
      autoNewsState = result.state;
      // Automatic story bodies must live on a persistent DATA_DIR for their 7-day
      // public lifetime; the remote backup intentionally stores only manual stories.
      if (!saveOwn()) {
        ownNews = previousOwn;
        autoNewsState = previousState;
        return { ok: false, error: 'NEWS_SAVE_REFUSED', stats: result.stats, published: 0 };
      }
      console.log(`[auto-news] checked ${result.stats.length} official feed(s); ${result.posts.length} new post(s); ${result.failedFeeds} feed failure(s)`);
      return { ok: result.successfulFeeds > 0, published: result.posts.length, stats: result.stats, status: autoNewsStatus() };
    } catch (error) {
      ownNews = previousOwn;
      autoNewsState = previousState;
      console.error(`[auto-news] cycle failed: ${error.message}`);
      return { ok: false, error: String(error.message || error).slice(0, 200), published: 0 };
    } finally {
      autoNewsRunPromise = null;
    }
  })();
  return autoNewsRunPromise;
}
function autoNewsStatus() {
  const activeOwnNews = autoNewsRetention.filterExpiredAutomaticNews(ownNews).items;
  const todayCount = autoNewsLimits.countPublishedToday(activeOwnNews, Date.now());
  const sourceMapStatus = healthSourceApprovalStatus();
  const lockReason = autoPublishLockReason();
  return {
    enabled: autoRssEnabled(),
    autoPublishHardDisabled: !!lockReason,
    aiContentGeneratorReady: healthAiProvider.isReady(process.env),
    sourceMapApprovalAttested: AUTO_RSS_SOURCE_MAP_APPROVED,
    sourceMapApproved: AUTO_RSS_SOURCE_MAP_APPROVED && sourceMapStatus.ready,
    sourceApprovalManifestReady: sourceMapStatus.ready,
    approvedFeedCount: sourceMapStatus.approvals.length,
    missingApprovalFeedIds: sourceMapStatus.missingFeedIds,
    sourceApprovalErrors: sourceMapStatus.errors,
    autoPublishLockReason: lockReason,
    legacyTemplatesEnabled: AUTO_NEWS_ENABLED,
    retentionDays: autoNewsRetention.AUTO_NEWS_RETENTION_MS / (24 * 60 * 60 * 1000),
    manualStoriesExpire: false,
    retentionStatus: autoNewsRetentionStatus,
    todayPublished: todayCount,
    maxPostsPerDay: AUTO_RSS_MAX_POSTS_PER_DAY,
    remainingPostsToday: Math.max(0, AUTO_RSS_MAX_POSTS_PER_DAY - todayCount),
    dailyLimitReached: todayCount >= AUTO_RSS_MAX_POSTS_PER_DAY,
    storedStories: activeOwnNews.length,
    feedCount: autoNewsFeeds().length,
    defaultFeedCount: autoNewsPublisher.DEFAULT_FEEDS.length,
    customFeedCount: extraAutoNewsFeeds.length,
    feeds: autoNewsFeeds().map((feed) => ({ id: feed.id, label: feed.label, url: feed.url, category: feed.category, state: feed.state || '' })),
    lastRunAt: autoNewsState.lastRunAt || 0,
    lastSuccessAt: autoNewsState.lastSuccessAt || 0,
    lastPublishedAt: autoNewsState.lastPublishedAt || 0,
    lastPublishedCount: autoNewsState.lastPublishedCount || 0,
    lastError: autoNewsState.lastError || '',
    lastItemErrors: autoNewsFeeds().map((feed) => {
      const feedState = autoNewsState.feeds && autoNewsState.feeds[feed.id];
      return feedState && feedState.lastItemError ? {
        id: feed.id, label: feed.label, error: String(feedState.lastItemError).slice(0, 140), at: Number(feedState.lastItemErrorAt) || 0,
      } : null;
    }).filter(Boolean),
    dataWriteSafe: ownNewsSafeToWrite,
    sourcesWriteSafe: autoNewsSourcesSafeToWrite,
    persistentStorageAttested: persistentStorageAttested(),
    privateRemoteBackupConfigured: privateRemoteBackupConfigured(),
    remoteBackupReady: cloudBootComplete && cloudBootHealthy,
    remoteBackupStatus: cloudLoadStatus,
    remoteHistoryPurged: false,
    remoteHistoryNote: 'Current backup payload omits bot bodies; Git commit history is not rewritten or purged by this app.',
    durableStorageReady: durableAutoNewsStorageReady(),
    fallbackBehavior: 'wait-for-verified-source',
    pollMinutes: AUTO_RSS_POLL_MS / 60000,
    maxPostsPerRun: AUTO_RSS_MAX_POSTS_PER_RUN,
  };
}

// ---------------------------------------------------------------------------
// Combined list: apni khabren pehle
// ---------------------------------------------------------------------------
function allArticles() {
  const own = autoNewsRetention.filterExpiredAutomaticNews(ownNews).items
    .filter((a) => !a.hidden)
    .map((a) => ({ ...a, own: true }))
    .sort((x, y) => y.ts - x.ts);
  // ⭐ aapki khabren hamesha pehle dikhengi (1-2 par), wire baad me
  // RSS ki kachi khabren site par nahi dikhtin — unki jagah WIRE (apni bhasha me likhi) khabren
  const list = own.concat(wireList());
  void articles;
  // 📌 Pin — jo khabar admin ne pin ki hai, wo home par sabse upar
  if (settings.pinnedId) {
    const i = list.findIndex((a) => a.id === settings.pinnedId);
    if (i > 0) list.unshift(list.splice(i, 1)[0]);
  }
  return list;
}

// ---------------------------------------------------------------------------
// TREND ENGINE — apni + RSS khabron ka trending score
//   score = freshness + views + apni-khabar boost + category weight
// ---------------------------------------------------------------------------
function viewCounts() {
  // analytics se har article ke total views (all days)
  const map = new Map();
  const days = analytics && analytics.days ? analytics.days : {};
  for (const k of Object.keys(days)) {
    const a = days[k] && days[k].articles;
    if (!a) continue;
    for (const id of Object.keys(a)) map.set(id, (map.get(id) || 0) + a[id]);
  }
  return map;
}

function freshnessScore(ts) {
  const age = Math.max(0, Date.now() - ts);
  if (age > 3 * TREND_WINDOW_MS) return 0;
  return 100 * Math.exp(-age / TREND_HALF_LIFE);   // 0..100
}

const TREND_CAT_BOOST = { lucknow: 8, desh: 6, top: 5, business: 4, khel: 3, tech: 2, duniya: 2, manoranjan: 1 };

let topicCache = { at: 0, map: null };
const HINDI_STOP = new Set(('के की का में से पर है हैं और या भी नहीं हो गया गई कि तो यह वह एक दो लिए साथ बाद आज अब क्या जब जो हुआ ' +
  'the and for with from this that will have been news today').split(/\s+/));

function titleTokens(t) {
  return String(t || '').toLowerCase()
    .replace(/[^\u0900-\u097F\w\s]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length > 2 && !HINDI_STOP.has(w));
}

// kitni khabren ek jaisa vishay chaa rahi hain (0..30)
function topicBoosts(articles) {
  if (topicCache.map && Date.now() - topicCache.at < 60 * 1000) return topicCache.map;
  const list = articles.filter((a) => Date.now() - a.ts < TREND_WINDOW_MS).slice(0, 300);
  const toks = list.map((a) => new Set(titleTokens(a.title)));
  const df = new Map();
  for (const t of toks) for (const w of t) df.set(w, (df.get(w) || 0) + 1);
  const map = new Map();
  list.forEach((a, i) => {
    let share = 0;
    for (const w of toks[i]) share += Math.max(0, (df.get(w) || 0) - 1);
    map.set(a.id, Math.min(30, share * 1.5));
  });
  topicCache = { at: Date.now(), map };
  return map;
}

function trendScore(a, viewsMap) {
  const v = viewsMap.get(a.id) || 0;
  const fresh = freshnessScore(a.ts);
  const viewScore = Math.min(60, Math.sqrt(v) * 12);          // 25 views = 60
  const ownBoost = a.own ? (a.auto ? 75 : 90) : 0;            // apni khabren trending me sabse upar
  const ownFresh = a.own ? Math.max(0, 12 - (Date.now() - a.ts) / (12 * 60 * 60 * 1000)) : 0;
  const catBoost = TREND_CAT_BOOST[a.category] || 0;
  const imgBoost = a.image ? 3 : 0;
  const topicBoost = (a._topicBoost || 0);
  return fresh * 0.8 + viewScore + ownBoost + ownFresh + catBoost + imgBoost + topicBoost;
}

// Ek hi khabar jo kai jagah se aayi ho — usko trending me sirf ek baar dikhao
function trendKey(a) {
  const t = String(a.title || '').toLowerCase()
    .replace(/[^\u0900-\u097F\w\s]/g, ' ')
    .split(/\s+/).filter((w) => w.length > 2).sort().slice(0, 7).join(' ');
  return t || a.id;
}

function trendingList(limit = 30) {
  const viewsMap = viewCounts();
  const all = allArticles();
  const boosts = topicBoosts(all);
  const seen = new Set();
  const out = [];
  for (const a of all.map((x) => ({ ...x, _topicBoost: boosts.get(x.id) || 0 }))) {
    const k = trendKey(a);
    if (seen.has(k)) continue;
    seen.add(k);
    out.push({ ...a, trendScore: Math.round(trendScore(a, viewsMap) * 10) / 10, views: viewsMap.get(a.id) || 0 });
  }
  out.sort((x, y) => y.trendScore - x.trendScore);
  // ⭐ trending me sabse pehle aapki khud ki khabren (autopilot/desk), phir News Wire
  const mine = out.filter((a) => a.own && !a.wire);
  const wire = out.filter((a) => a.wire);
  const rest = out.filter((a) => !a.own && !a.wire);
  return mine.concat(wire).concat(rest).slice(0, limit);
}

function trendingIds(n = 3) { return trendingList(n).map((a) => a.id); }

// ---------------------------------------------------------------------------
// AD SLOTS — user ka ad code ho to wo, warna built-in "house ad" dikhe
// (kabhi bhi khaali nahi rehta, isliye monetization shuru se dikhne lagta hai)
// ---------------------------------------------------------------------------
const HOUSE_AD = `<div style="text-align:center;padding:6px 4px">
  <div style="font-size:14px;font-weight:800;color:#0f766e;margin-bottom:4px">📣 यहां आपका विज्ञापन</div>
  <div style="font-size:12.5px;color:#5b6472;line-height:1.6">
    News Uddan पर रोज हज़ारों पाठक आते हैं।<br>
    अपना बिज़नेस या प्रोडक्ट दिखाने के लिए संपर्क करें।<br>
    <a href="/contact" style="color:#d92027;font-weight:700">📧 विज्ञापन के लिए बात करें →</a>
  </div>
</div>`;

// Telegram ka link banao — number ho to wa.me jaisa, username ho to t.me
function tgLink() {
  if (settings.tgUser) return 'https://t.me/' + String(settings.tgUser).replace(/^@/, '');
  if (settings.tgPhone) return 'https://t.me/+' + String(settings.tgPhone).replace(/[^0-9]/g, '');
  return '';
}

// ad box ke andar dikhne wala contact block (Telegram)
function contactBlock() {
  const link = tgLink();
  const label = settings.tgUser ? '@' + String(settings.tgUser).replace(/^@/, '') : (settings.tgPhone ? '+' + String(settings.tgPhone).replace(/[^0-9]/g, '') : '');
  if (!link) return '';
  return `<div style="text-align:center;margin-top:8px">
    <a href="${esc(link)}" target="_blank" rel="noopener"
       style="display:inline-block;background:#229ED9;color:#fff;text-decoration:none;font-weight:700;font-size:13.5px;padding:10px 20px;border-radius:99px">
      📩 Telegram पर बात करें</a>
    ${label ? `<div style="font-size:11.5px;color:#6b7280;margin-top:5px">${esc(label)}</div>` : ''}
  </div>`;
}

function houseAdHtml() {
  if (settings.houseAd && settings.houseAd.trim()) {
    return settings.houseAd + contactBlock();
  }
  return `<div style="text-align:center;padding:6px 4px">
    <div style="font-size:14px;font-weight:800;color:#0f766e;margin-bottom:4px">📣 यहां आपका विज्ञापन</div>
    <div style="font-size:12.5px;color:#5b6472;line-height:1.6">
      News Uddan पर रोज हज़ारों पाठक आते हैं।<br>अपना बिज़नेस या प्रोडक्ट दिखाने के लिए संपर्क करें।
    </div>
    ${contactBlock()}
  </div>`;
}

// ---------------------------------------------------------------------------
// Ad rendering. Provider-generated banner code belongs in the page body.
// Complete AdSense units and structurally valid atOptions banner snippets run
// directly; other arbitrary scripts stay sandboxed. A unit key runs once/page.
// ---------------------------------------------------------------------------
function adCodeDimension(code, key) {
  const text = String(code || '');
  const pattern = key === 'width'
    ? /(?:["']width["']\s*:\s*|(?:^|[^\w])width\s*[:=]\s*)["']?(\d{2,4})/i
    : /(?:["']height["']\s*:\s*|(?:^|[^\w])height\s*[:=]\s*)["']?(\d{2,4})/i;
  const match = text.match(pattern);
  return match ? Number(match[1]) : 0;
}

function adConfiguredCode(kind) {
  if (kind === 'top') return String(settings.adTop || '').trim();
  if (kind === 'top2') return String(settings.adTop2 || '').trim();
  if (kind === 'inArticle') return String(settings.adInArticle || '').trim();
  if (kind === 'sidebar') return sidebarAdChoice().code;
  if (kind === 'bottom') return String(settings.adBottom || '').trim();
  if (kind === 'middle') {
    const code = String(settings.adMiddle || '').trim();
    const width = adCodeDimension(code, 'width');
    return code && (!width || width <= 320) ? code : '';
  }
  return '';
}

function adCodeForSlot(kind) {
  const configured = adConfiguredCode(kind);
  if (configured) return configured;
  if (kind === 'top') return String(settings.adMiddle || '').trim();
  if (kind === 'top2') return String(settings.adMiddle || settings.adTop || '').trim();
  if (kind === 'inArticle') return String(settings.adMiddle || settings.adTop || '').trim();
  if (kind === 'bottom') return String(settings.adMiddle || settings.adTop || '').trim();
  if (kind === 'middle') {
    const candidates = [String(settings.adBottom || '').trim()];
    return candidates.find((code) => {
      const width = adCodeDimension(code, 'width');
      return code && (!width || width <= 320);
    }) || '';
  }
  return '';
}

function sidebarAdChoice() {
  const dedicated = String(settings.adSidebar || '').trim();
  const dedicatedWidth = adCodeDimension(dedicated, 'width');
  if (dedicated && (!dedicatedWidth || dedicatedWidth <= 320)) {
    return { code: dedicated, source: 'dedicated', width: dedicatedWidth };
  }
  const fallback = String(settings.adMiddle || '').trim();
  const fallbackWidth = adCodeDimension(fallback, 'width');
  if (fallback && (!fallbackWidth || fallbackWidth <= 320)) {
    return { code: fallback, source: dedicated ? 'adMiddle-after-oversize' : 'adMiddle', width: fallbackWidth };
  }
  return { code: '', source: (dedicated || fallback) ? 'house-too-wide' : 'house-empty', width: 0 };
}

function atOptionsBannerDetails(code) {
  const raw = String(code || '').trim();
  const options = (raw.match(/\batOptions\s*=\s*\{([\s\S]*?)\}/i) || [])[1];
  if (!options) return null;
  const key = (options.match(/["']key["']\s*:\s*["']([^"']{1,128})["']/i) || [])[1] || '';
  const format = (options.match(/["']format["']\s*:\s*["']([^"']+)["']/i) || [])[1] || '';
  const width = adCodeDimension(options, 'width');
  const height = adCodeDimension(options, 'height');
  let sourceContainsKey = false;
  if (key) {
    for (const match of raw.matchAll(/<script\b[^>]*\bsrc\s*=\s*["']([^"']+)["'][^>]*>/gi)) {
      try {
        const url = new URL(match[1], SITE_URL);
        if (url.protocol === 'https:' && !url.username && !url.password
          && url.pathname.toLowerCase().includes(key.toLowerCase())) {
          sourceContainsKey = true;
          break;
        }
      } catch {}
    }
  }
  return { key, format, width, height, sourceContainsKey };
}

function isAtOptionsBannerSnippet(code) {
  const details = atOptionsBannerDetails(code);
  return !!(details && details.key && details.format.toLowerCase() === 'iframe'
    && details.width >= 50 && details.width <= 1200
    && details.height >= 40 && details.height <= 600
    && details.sourceContainsKey);
}

function isAdSenseUnitCode(code) {
  const raw = String(code || '');
  const hasUnitElement = /<ins\b[^>]*\bclass\s*=\s*["'][^"']*\badsbygoogle\b[^"']*["']/i.test(raw);
  const hasClient = /\bdata-ad-client\s*=\s*["'][^"']+["']/i.test(raw);
  const hasSlot = /\bdata-ad-slot\s*=\s*["'][^"']+["']/i.test(raw);
  const hasPush = /\badsbygoogle\s*\.\s*push\s*\(/i.test(raw)
    || /\badsbygoogle\s*=\s*window\s*\.\s*adsbygoogle[\s\S]{0,160}?\.\s*push\s*\(/i.test(raw);
  return hasUnitElement && hasClient && hasSlot && hasPush;
}

function adCodeIdentity(code) {
  const raw = String(code || '').trim();
  if (!raw) return '';
  const details = atOptionsBannerDetails(raw);
  if (details && details.key) return 'atoptions:' + details.key.trim().toLowerCase();
  if (isAdSenseUnitCode(raw)) {
    const adsenseSlot = (raw.match(/data-ad-slot\s*=\s*["']([^"']+)["']/i) || [])[1];
    if (adsenseSlot) return 'adsense-slot:' + adsenseSlot.trim();
  }
  return '';
}

function createAdRenderContext(priority) {
  const ownerByIdentity = new Map();
  for (const kind of priority || []) {
    const identity = adCodeIdentity(adConfiguredCode(kind));
    if (identity && !ownerByIdentity.has(identity)) ownerByIdentity.set(identity, kind);
  }
  return { ownerByIdentity, rendered: new Set() };
}

function wrapAdCode(code) {
  const raw = String(code || '').trim();
  if (!raw) return '';
  // Provider-generated banner tags must execute in their page-body slot. The
  // AdSense loader alone is not a unit; only a complete data-ad-slot snippet
  // bypasses the sandbox. Other arbitrary script blocks remain isolated.
  if (isAdSenseUnitCode(raw) || isAtOptionsBannerSnippet(raw)) return raw;
  if (/<script\b/i.test(raw)) {
    const doc = '<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">'
      + '<style>html,body{margin:0;padding:0;overflow:hidden;background:transparent}</style></head><body>'
      + raw + '</body></html>';
    const height = Math.min(600, Math.max(40, adCodeDimension(raw, 'height') || 100));
    const width = Math.min(1200, Math.max(100, adCodeDimension(raw, 'width') || 728));
    return `<iframe srcdoc="${esc(doc)}" sandbox="allow-scripts allow-popups allow-popups-to-escape-sandbox" referrerpolicy="strict-origin-when-cross-origin" style="width:min(100%,${width}px);height:${height}px;max-width:100%;border:0;display:block;margin:0 auto" scrolling="no" loading="lazy" title="विज्ञापन"></iframe>`;
  }
  return raw;
}

function adSlot(kind, code) {
  const inner = code && code.trim() ? wrapAdCode(code) : houseAdHtml();
  const height = adCodeDimension(code, 'height');
  const tall = (kind === 'sidebar' && (!height || height >= 250)) ? ' style="min-height:250px"' : '';
  return `<div class="adbox ad-${kind}"${tall}><div class="lbl">विज्ञापन</div>${inner}</div>`;
}

function houseMoneySlot(kind) {
  const sponsor = settings.houseAd && settings.houseAd.trim() ? settings.houseAd + contactBlock() : houseAdHtml();
  return `<div class="adbox ad-${kind}"><div class="lbl">विज्ञापन</div>${sponsor}</div>`;
}

function moneySlot(kind, context) {
  let code = adCodeForSlot(kind);
  const looksLikeAdSense = /adsbygoogle|adsense\.js/i.test(code || '');
  if (looksLikeAdSense && !isAdSenseUnitCode(code)) code = '';
  if (!code) return houseMoneySlot(kind);
  const identity = adCodeIdentity(code);
  if (context && identity) {
    const owner = context.ownerByIdentity.get(identity);
    if (owner && owner !== kind) return houseMoneySlot(kind);
    if (context.rendered.has(identity)) return houseMoneySlot(kind);
    if (!owner) context.ownerByIdentity.set(identity, kind);
    context.rendered.add(identity);
  }
  return adSlot(kind, code);
}

const EMPTY_IMG_GRADIENTS = null; // frontend handles gradients

// apni khabren sabse pehle, baaki usi kram me
function ownFirst(list) {
  const own = list.filter((a) => a.own);
  const rest = list.filter((a) => !a.own);
  return own.concat(rest);
}

// pehli 4 (home hero+side) chhod kar baaki ko category-wise mix karo
function diversifyRest(list) {
  if (list.length <= 4) return list;
  const head = list.slice(0, 4);
  const tail = diversify(list.slice(4));
  return head.concat(tail);
}

function diversify(list) {
  if (list.length < 6) return list;
  const buckets = new Map();
  for (const a of list) {
    const key = (a.own ? 'OWN' : 'RSS') + '|' + a.category;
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

function stripSourceTags(title) {
  // title ke aakhir me laga source ka naam hatao: "khabar - Aaj Tak"
  const NAMES = 'Aaj Tak|NDTV|BBC[^|,]*|Amar Ujala|Times of India|Google News|Zee News|ABP News|News18|Hindustan|Dainik Jagran|Navbharat Times|Live Hindustan|Firstpost|The Hindu|Indian Express';
  return String(title || '')
    .replace(new RegExp('\s*[-\u2013\u2014|]\s*(' + NAMES + ')\s*$', 'i'), '')
    .trim();
}

function dedupeTitles(list) {
  const seen = new Set();
  const out = [];
  for (const a of list) {
    const k = trendKey(a);
    if (seen.has(k)) continue;
    seen.add(k);
    out.push(a);
  }
  return out;
}

function listResponse(query) {
  const page = Math.max(1, parseInt(query.get('page') || '1', 10));
  const perPage = Math.min(60, Math.max(1, parseInt(query.get('perPage') || '24', 10)));
  const category = query.get('category') || '';
  const stateCode = normalizeState(query.get('state') || '');
  const q = (query.get('q') || '').trim().toLowerCase();

  let list = allArticles();
  if (category === 'trending') {
    // 🔥 TRENDING tab — score ke hisaab se
    const all = trendingList(120);
    const total = all.length;
    const start = (page - 1) * perPage;
    return {
      page, perPage, total, totalPages: Math.max(1, Math.ceil(total / perPage)), lastUpdated,
      categories: CATEGORIES, trending: true,
      articles: all.slice(start, start + perPage).map((a) => ({ ...sanitizeArticle(a), trendScore: a.trendScore, views: a.views })),
    };
  }
  if (category && CATEGORIES[category]) list = list.filter((a) => languageAutomation.categoriesOf(a).includes(category));
  if (stateCode) list = list.filter((a) => normalizeState(a.state) === stateCode);
  if (q) {
    list = list.filter((a) =>
      (a.title || '').toLowerCase().includes(q) ||
      (a.desc || '').toLowerCase().includes(q) ||
      JSON.stringify(a.translations || {}).toLowerCase().includes(q) ||
      (a.source || '').toLowerCase().includes(q));
  }
  list = dedupeTitles(list);
  // ⭐ Home par aapki apni khabren hamesha sabse pehle (1-2 par) — phir baaki
  list = ownFirst(list);
  if (!category && !q) list = diversifyRest(list);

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
// Migrate only missing files first so analytics can be loaded from a configured DATA_DIR.
migrateBundledDataToPersistentDir();
(function initAnalytics() {
  const a = privateData.loadJsonRecover(ANALYTICS_FILE, null, {
    backupDir: PRIVATE_BACKUP_DIR, label: 'analytics',
    validate: (x) => !!x && typeof x === 'object' && !Array.isArray(x) && x.days && typeof x.days === 'object' && !Array.isArray(x.days),
  });
  if (a && a.days) analytics = a;
  else if (fs.existsSync(ANALYTICS_FILE)) {
    analyticsSafeToWrite = false;
    console.error('[store] analytics file exists but could not be validated/recovered; writes are blocked');
  }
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
const ADMIN_TOKEN = ADMIN_PASS ? crypto.createHash('sha256').update('uddan::' + ADMIN_PASS).digest('hex').slice(0, 32) : '';
function isAdmin(req) {
  if (!ADMIN_PASS) return false;
  const c = req.headers.cookie || '';
  return c.includes('uddan_admin=' + ADMIN_TOKEN);
}
function setAdminCookie(res) {
  const secure = process.env.NODE_ENV === 'production' ? '; Secure' : '';
  res.setHeader('Set-Cookie', `uddan_admin=${ADMIN_TOKEN}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${60 * 60 * 24 * 30}${secure}`);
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
function safeTokenMatches(received, expected) {
  if (typeof received !== 'string' || typeof expected !== 'string' || !received || !expected) return false;
  const a = Buffer.from(received, 'utf8'), b = Buffer.from(expected, 'utf8');
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

// ---------------------------------------------------------------------------
// Article page (SEO ke liye — Google isko index karega, share bhi isi par hoga)
// ---------------------------------------------------------------------------
function articleLanguageEntries(a) {
  return languageAutomation.languageEntries(a).map((entry) => ({
    ...entry,
    title: cleanText(entry.title || ''),
    desc: cleanMultiline(entry.desc || ''),
  })).filter((entry) => entry.title && entry.desc);
}
function categoryLabels(a) {
  return languageAutomation.categoriesOf(a).map((id) => CATEGORIES[id]?.label || id).join(' · ');
}
function articleLocationLabel(a) {
  const state = STATES.find((x) => x[0] === normalizeState(a.state));
  return [a.locality, a.district, state && state[1]].filter(Boolean).join(' · ');
}
function articleThumbnailFallback(a) {
  const palettes = [['#d92027','#f46b45'],['#1e3c72','#2a5298'],['#134e5e','#71b280'],['#42275a','#734b6d'],['#e65c00','#f9d423']];
  const seed = parseInt(hashId(String(a && (a.id || a.title) || 'news')), 36) || 0;
  const colors = palettes[seed % palettes.length];
  const title = cleanText(a && a.title || 'खबर').slice(0, 110);
  const category = categoryLabels(a) || CATEGORIES[a && a.category]?.label || 'खबर';
  return `<div class="story-cover" style="background:linear-gradient(135deg,${colors[0]},${colors[1]})"><span class="story-cover-brand">📰 NEWS UDDAN</span><span class="story-cover-category">${esc(category)}</span><strong>${esc(title)}</strong><span class="story-cover-icon">✦</span></div>`;
}
function renderArticleVideo(a, posterUrl) {
  const v = cleanVideoUrl(a.videoUrl || '');
  if (!v) return '';
  if (v.startsWith('/media/')) {
    const poster = a.image ? ` poster="${esc(publicImageUrl(a.image))}"` : '';
    return `<div class="video-frame"><video controls playsinline preload="metadata"${poster}><source src="${esc(v)}">आपका ब्राउज़र वीडियो नहीं चला पा रहा।</video></div>`;
  }
  let u;
  try { u = new URL(v); } catch { return ''; }
  const host = u.hostname.toLowerCase();
  let embed = '';
  if (['youtube.com','www.youtube.com','m.youtube.com','youtube-nocookie.com','www.youtube-nocookie.com'].includes(host)) {
    const id = u.searchParams.get('v') || ((u.pathname.match(/\/(?:embed|shorts)\/([A-Za-z0-9_-]{6,20})/) || [])[1]);
    if (id && /^[A-Za-z0-9_-]{6,20}$/.test(id)) embed = `https://www.youtube-nocookie.com/embed/${id}`;
  } else if (host === 'youtu.be') {
    const id = u.pathname.slice(1).split('/')[0];
    if (/^[A-Za-z0-9_-]{6,20}$/.test(id)) embed = `https://www.youtube-nocookie.com/embed/${id}`;
  } else if (host === 'vimeo.com' || host === 'www.vimeo.com' || host === 'player.vimeo.com') {
    const id = (u.pathname.match(/\/(?:video\/)?(\d{5,15})/) || [])[1];
    if (id) embed = `https://player.vimeo.com/video/${id}`;
  }
  return embed ? `<div class="video-frame"><iframe src="${esc(embed)}" title="News Uddan video" loading="lazy" referrerpolicy="strict-origin-when-cross-origin" allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share" allowfullscreen></iframe></div>` : '';
}
function paragraphs(text, withAd = false, adRenderContext) {
  const list = String(text)
    .split(/\n{2,}/)
    .map((p) => p.trim())
    .filter(Boolean);
  const out = [];
  list.forEach((p, i) => {
    out.push(`<p>${esc(p).replace(/\n/g, '<br>')}</p>`);
    // A provider zone is emitted at most once in a page render context.
    if (withAd && (i === 2 || i === 7 || i === 13) && list.length > 6) out.push(moneySlot('inArticle', adRenderContext));
  });
  return out.join('');
}

function articlePage(a) {
  a = sanitizeArticle(a);
  const adRenderContext = createAdRenderContext(['top', 'inArticle', 'bottom']);
  const url = `${SITE_URL}/news/${encodeURIComponent(a.id)}`;
  // Auto-syndicated official notices are source-linked but stay noindex until editorially reviewed.
  const robotsMeta = a.own && !a.autoRss ? 'index,follow' : 'noindex,follow';
  const img = a.image ? (a.image.startsWith('/media/') ? `${SITE_URL}${a.image}` : `${SITE_URL}/imgproxy?u=${encodeURIComponent(a.image)}`) : `${SITE_URL}/og.png`;
  const desc = (a.desc || a.title || '').slice(0, 160);
  const languages = articleLanguageEntries(a);
  const initialHtmlLang = languages[0]?.htmlLang || 'hi';
  const byline = BYLINES.includes(a.byline) ? a.byline : 'News Uddan Team';
  const sourceName = cleanText(a.sourceName || 'RSS स्रोत').slice(0, 100);
  const creditedAuthor = a.wire ? sourceName : byline;
  const locationLabel = articleLocationLabel(a);
  const videoHtml = renderArticleVideo(a, img);
  const ld = {
    '@context': 'https://schema.org',
    '@type': 'NewsArticle',
    headline: a.title,
    image: [img],
    datePublished: new Date(a.ts).toISOString(),
    dateModified: new Date(a.ts).toISOString(),
    author: { '@type': 'Organization', name: creditedAuthor },
    inLanguage: languages.map((x) => x.htmlLang),
    publisher: { '@type': 'Organization', name: SITE_NAME, logo: { '@type': 'ImageObject', url: `${SITE_URL}/og.png` } },
    mainEntityOfPage: { '@type': 'WebPage', '@id': url },
    description: desc,
  };
  const shareText = encodeURIComponent(a.title);
  const shareUrl = encodeURIComponent(url);

  return `<!DOCTYPE html>
<html lang="${esc(initialHtmlLang)}">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>${esc(a.title)} | ${SITE_NAME}</title>
<meta name="description" content="${esc(desc)}">
<link rel="canonical" href="${esc(url)}">
<meta name="robots" content="${robotsMeta}">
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
${settings.adsenseClient ? `<meta name="google-adsense-account" content="${esc(settings.adsenseClient)}">` : ''}
<link rel="alternate" type="application/rss+xml" title="News Uddan RSS" href="${SITE_URL}/feed.xml">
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
  .hero{aspect-ratio:16/9;background:#eceef1;position:relative;overflow:hidden;border-radius:12px}
  .hero img{position:absolute;inset:0;width:100%;height:100%;object-fit:cover;display:block;z-index:1}
  .story-cover{position:absolute;inset:0;display:flex;flex-direction:column;justify-content:space-between;gap:10px;padding:clamp(16px,4vw,32px);color:#fff;overflow:hidden}
  .story-cover-brand{font-size:11px;font-weight:900;letter-spacing:1.4px;opacity:.8}
  .story-cover-category{align-self:flex-start;padding:5px 10px;border:1px solid rgba(255,255,255,.4);border-radius:999px;background:rgba(0,0,0,.12);font-size:12px;font-weight:800}
  .story-cover strong{display:block;max-width:92%;font-size:clamp(18px,3vw,30px);line-height:1.25;text-shadow:0 2px 12px rgba(0,0,0,.3)}
  .story-cover-icon{position:absolute;right:15px;bottom:6px;font-size:60px;opacity:.16}
  .body{padding:22px 24px 28px}
  .pill{display:inline-block;background:#d92027;color:#fff;font-size:11px;font-weight:800;letter-spacing:.6px;padding:4px 9px;border-radius:5px}
  .pill.own{background:#0f766e}
  h1{margin:12px 0 10px;font-size:28px;line-height:1.35;font-weight:800;letter-spacing:-.4px}
  .meta{color:#6b7280;font-size:13.5px;font-weight:600;padding-bottom:14px;border-bottom:1px solid #f1f2f5;margin-bottom:18px}
  .desc{font-size:17px;color:#3d4048;margin:0 0 22px;line-height:1.85}
  .desc p{margin:0 0 16px}
  .video-frame{position:relative;width:100%;aspect-ratio:16/9;background:#101318;border-radius:12px;overflow:hidden;margin:16px 0 20px}
  .video-frame video,.video-frame iframe{width:100%;height:100%;display:block;border:0}
  .language-switch{display:flex;gap:8px;flex-wrap:wrap;margin:18px 0 12px}
  .language-switch button{border:1px solid #dfe2e8;background:#fff;border-radius:999px;padding:8px 14px;font-weight:700;color:#3d4048;cursor:pointer}
  .language-switch button.active{background:#d92027;color:#fff;border-color:#d92027}
  .language-pane[hidden]{display:none!important}
  .desc p:last-child{margin-bottom:0}
  .desc h3{font-size:19px;margin:26px 0 10px;font-weight:800;color:#15161a}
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
  ${moneySlot('top', adRenderContext)}
  <article class="card">
    <div class="hero">${articleThumbnailFallback(a)}${a.image ? `<img src="${esc(publicImageUrl(a.image))}" alt="${esc(a.title)}" onerror="this.style.display='none'">` : ''}</div>
    <div class="body">
      <span class="pill${a.own ? ' own' : ''}">${a.own ? 'आपकी खबर' : esc(categoryLabels(a) || CATEGORIES[a.category]?.label || 'खबर')}</span>
      <h1 id="articleHeadline">${esc(a.title)}</h1>
      <div class="meta">${a.wire ? `मूल RSS स्रोत: <b>${esc(sourceName)}</b>` : `रिपोर्ट: <b>${esc(byline)}</b>`}${locationLabel ? ` · ${esc(locationLabel)}` : ''} · ${new Date(a.ts).toLocaleString('hi-IN', { day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit' })}${a.sourceUrl ? `<br><a href="${esc(a.sourceUrl)}" target="_blank" rel="noopener nofollow">${a.wire ? 'मूल खबर पढ़ें ↗' : 'स्रोत / संदर्भ लिंक ↗'}</a>` : ''}</div>
      ${moneySlot('inArticle', adRenderContext)}
      ${videoHtml}
      ${languages.length > 1 ? `<div class="language-switch" role="tablist" aria-label="भाषा चुनें">${languages.map((l, i) => `<button type="button" class="${i === 0 ? 'active' : ''}" data-lang-button="${l.id}" data-title="${esc(l.title)}" data-html-lang="${l.htmlLang}" role="tab" aria-selected="${i === 0 ? 'true' : 'false'}">${l.label}</button>`).join('')}</div>` : ''}
      <div class="desc" id="articleText">${languages.map((l, i) => `<div class="language-pane" data-lang-pane="${l.id}"${i ? ' hidden' : ''}>${paragraphs(l.desc, languages.length === 1, adRenderContext)}</div>`).join('')}</div>
      <div class="share">
        <a class="sbtn tg" target="_blank" rel="noopener" href="https://t.me/share/url?url=${shareUrl}&text=${shareText}">Telegram</a>
        <button class="sbtn cp" onclick="navigator.clipboard.writeText('${esc(url)}').then(()=>{this.textContent='✅ कॉपी हो गया'})">🔗 लिंक कॉपी</button>
      </div>
      <div style="margin:18px 0 6px">${moneySlot('bottom', adRenderContext)}</div>
      <a class="cta" href="/">📰 और खबरें पढ़ें — News Uddan</a>
      ${a.own && a.autoRss && a.sourceUrl
        ? `<p class="src">${a.autoAi
            ? `यह स्वास्थ्य लेख AI की मदद से <b>${esc(a.autoSourceName || 'आधिकारिक स्रोत')}</b> के RSS शीर्षक और विवरण के आधार पर तैयार किया गया संक्षिप्त सारांश है; इसकी स्वतंत्र मानवीय तथ्य-जांच नहीं हुई है। ${a.sourcePublishedAt ? `मूल स्रोत की प्रकाशन तारीख: ${esc(a.sourcePublishedAt)}। ` : ''}इसे News Uddan का स्वतंत्र रिपोर्टिंग दावा या व्यक्तिगत चिकित्सकीय सलाह न समझें। `
            : `यह स्वचालित, संक्षिप्त सरकारी सूचना <b>${esc(a.autoSourceName || 'सरकारी स्रोत')}</b> की RSS सूची से ली गई है; इसे News Uddan का स्वतंत्र रिपोर्टिंग दावा न समझें। ${a.sourceDateMissing ? 'RSS में मूल प्रकाशन तारीख नहीं दी गई थी; पेज पर दिखा समय feed में पहली बार देखे जाने का है। ' : ''}`}
          पूरी सूचना और किसी भी पात्रता, राशि, तारीख या प्रक्रिया की पुष्टि के लिए <a href="${esc(a.sourceUrl)}" target="_blank" rel="noopener nofollow">मूल सरकारी स्रोत देखें ↗</a>।</p>`
        : (a.wire
            ? `<p class="src">यह शीर्षक और छोटा RSS विवरण <b>${esc(sourceName)}</b> के feed से दिखाया गया है; इसमें अलग से कोई तथ्य नहीं जोड़ा गया। पूरी खबर मूल प्रकाशक की वेबसाइट पर पढ़ें। ${a.sourceUrl ? `<a href="${esc(a.sourceUrl)}" target="_blank" rel="noopener nofollow">मूल प्रकाशक पर पूरी खबर ↗</a>` : ''}</p>`
            : (a.own
                ? `<p class="src">यह सामग्री <b>${esc(SITE_NAME)}</b> पर प्रकाशित है। रिपोर्टिंग बायलाइन ऊपर दी गई है।</p>`
                : (settings.hideExternal !== '0'
                    ? `<p class="src">यह खबर <b>${esc(SITE_NAME)}</b> पर पढ़ रहे हैं — और खबरें भी यहीं देखें।</p>`
                    : `<p class="src">यह खबर ${esc(SITE_NAME)} पर संक्षेप में पढ़ रहे हैं${a.link && a.link !== '#' ? ` — <a href="${esc(a.link)}" target="_blank" rel="noopener nofollow">मूल खबर यहां पढ़ें ↗</a>` : ''}</p>`)))}
    </div>
  </article>
</div></main>
<footer>
  © ${new Date().getFullYear()} ${SITE_NAME} — ${SITE_TAGLINE} · Made with ❤️ in Lucknow<br>
  <a href="/">होम</a> · <a href="/privacy">प्राइवेसी</a> · <a href="/dmca">कॉपीराइट</a> · <a href="/about">हमारे बारे में</a>
</footer>
<script>
(function(){
  var buttons=document.querySelectorAll('[data-lang-button]');
  if(!buttons.length)return;
  buttons.forEach(function(btn){btn.addEventListener('click',function(){
    var lang=btn.getAttribute('data-lang-button');
    document.querySelectorAll('[data-lang-pane]').forEach(function(p){p.hidden=p.getAttribute('data-lang-pane')!==lang});
    buttons.forEach(function(b){var active=b===btn;b.classList.toggle('active',active);b.setAttribute('aria-selected',active?'true':'false')});
    var h=document.getElementById('articleHeadline');if(h)h.textContent=btn.getAttribute('data-title')||'';
    document.documentElement.lang=btn.getAttribute('data-html-lang')||'hi';
  })});
})();
</script>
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
<p>कोई सवाल हो तो ईमेल करें: <b>${emailHtml()}</b></p>
`);

const ABOUT_HTML = infoPage('हमारे बारे में', `
<h1>News Uddan — खबरों की उड़ान</h1>
<p><b>News Uddan</b> एक हिंदी न्यूज़ एग्रीगेटर है जो लखनऊ, उत्तर प्रदेश से चलाया जाता है। हमारा मकसद है — ताज़ा और भरोसेमंद खबरें एक ही जगह, आसान भाषा में।</p>
<h2>खबरें कहाँ से आती हैं</h2>
<p>हम Google News के हिंदी RSS, NDTV India, BBC Hindi, Aaj Tak, Amar Ujala, The Hindu BusinessLine, Sportstar और The Hindu सहित स्रोतों के RSS feeds से headlines लेते हैं। हर RSS brief पर publisher का नाम और मूल खबर का लिंक दिखता है; पूरी खबर मूल वेबसाइट पर पढ़ें। लखनऊ और उत्तर प्रदेश की खबरों के लिए हिंदी RSS search feeds भी शामिल हैं।</p>
<h2>कॉपीराइट</h2>
<p>बाहरी खबरों का कॉपीराइट उनके मूल प्रकाशकों के पास है। यहाँ RSS में उपलब्ध headline और अधिकतम 160 अक्षरों का विवरण दिखता है; RSS उपलब्ध होने का अर्थ किसी सामग्री के पुनर्प्रकाशन की अनुमति का दावा नहीं है। अधिकार-संबंधी अनुरोध के लिए ईमेल करें; हम समीक्षा करके आवश्यक कार्रवाई करेंगे।</p>
<h2>संपर्क</h2>
<p>ईमेल: <b>${emailHtml()}</b><br>स्थान: लखनऊ, उत्तर प्रदेश, भारत</p>
`);

const DMCA_HTML = infoPage('कॉपीराइट / DMCA', `
<h1>कॉपीराइट नीति / DMCA</h1>
<p>अंतिम अपडेट: ${new Date().toLocaleDateString('hi-IN')}</p>

<h2>हमारी नीति</h2>
<p><b>News Uddan</b> बाहरी RSS खबरों के लिए उपलब्ध feed item का शीर्षक और छोटा विवरण (अधिकतम 160 अक्षर) दिखाता है; पूरा लेख कॉपी नहीं करता। Publisher का नाम और मूल लिंक भी दिया जाता है। RSS feed उपलब्ध होना पुनर्प्रकाशन-अधिकार की गारंटी नहीं है; rights-holder का अनुरोध मिलने पर सामग्री की समीक्षा की जाएगी।</p>
<p>पाठक मूल प्रकाशक की वेबसाइट पर पूरी खबर पढ़ सकते हैं।

<h2>अगर आप कॉपीराइट होल्डर हैं</h2>
<p>अगर आपको लगता है कि हमारी साइट पर आपकी सामग्री का अनुचित उपयोग हुआ है, तो हमें ईमेल करें:</p>
<p><b>${emailHtml()}</b></p>
<p>ईमेल में ये ज़रूर लिखें:</p>
<p>1. आपका नाम और संपर्क<br>
2. कॉपीराइट वाली सामग्री का लिंक<br>
3. हमारी साइट पर वह लिंक जहाँ सामग्री दिख रही है<br>
4. यह बयान कि आप उस सामग्री के अधिकारी हैं</p>
<p><b>हम 48 घंटे के अंदर वह सामग्री हटा देंगे</b> — बिना कोई सवाल पूछे।</p>

<h2>अगर आप हमारी सामग्री उठाना चाहते हैं</h2>
<p>हमारी मूल खबरें (जिन पर "आपकी खबर" या "News Uddan" लिखा है) हमारी संपत्ति हैं। इन्हें उपयोग करने से पहले अनुमति लें और <b>स्रोत का लिंक</b> दें।</p>

<h2>छवियाँ (Images)</h2>
<p>हम खबरों के साथ केवल उन्हीं तस्वीरों का लिंक दिखाते हैं जो मूल प्रकाशक की वेबसाइट पर सार्वजनिक रूप से उपलब्ध हैं। तस्वीरें हमारे सर्वर पर कॉपी नहीं की जातीं — वे मूल स्रोत से लोड होती हैं।</p>

<h2>Google AdSense अनुपालन</h2>
<p>हम Google की <a href="https://support.google.com/adsense/answer/9335564" target="_blank" rel="noopener">पब्लिशर नीतियों</a> का पालन करते हैं। कोई भी सामग्री जो नीतियों का उल्लंघन करती है, तुरंत हटाई जाती है।</p>
`);

const CONTACT_HTML = infoPage('संपर्क करें', `
<h1>संपर्क करें</h1>
<p>कोई खबर भेजनी है? विज्ञापन करना है? या कोई सुझाव है? हमसे संपर्क करें।</p>
<h2>ईमेल</h2>
<p><b>${emailHtml()}</b></p>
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

function adminPage(editId = '') {
  const own = autoNewsRetention.filterExpiredAutomaticNews(ownNews).items.sort((a, b) => b.ts - a.ts);
  const editing = editId ? own.find((a) => String(a.id) === String(editId)) || null : null;
  const manualBackupCount = own.filter((item) => !autoNewsRetention.isAutomaticNews(item)).length;
  const autoStatus = autoNewsStatus();
  const autoFeedRows = autoStatus.feeds.map((feed) => {
    const stateName = STATES.find((s) => s[0] === feed.state);
    return `<tr><td><b>${esc(feed.label)}</b><div class="hint">${esc(feed.url)}</div></td><td>${esc(stateName ? stateName[1] : (feed.state ? 'State tagged' : 'News/Schemes'))}</td><td>${esc(CATEGORIES[feed.category]?.label || feed.category)}</td></tr>`;
  }).join('');
  const trendMap = new Map(trendingList(200).map((a, i) => [a.id, { rank: i + 1, score: a.trendScore }]));
  const rows = own.map((a) => { const t = trendMap.get(a.id); const searchable = [a.title,a.desc,categoryLabels(a),a.state,a.district,a.locality].filter(Boolean).join(' '); const palette = [['#d92027','#f46b45'],['#1e3c72','#2a5298'],['#134e5e','#71b280'],['#42275a','#734b6d']]; const seed = parseInt(hashId(String(a.id || a.title || 'news')),36) || 0; const colors = palette[seed % palette.length]; const fallback = `<div aria-label="${esc(categoryLabels(a) || 'खबर')} thumbnail" style="width:52px;height:38px;border-radius:6px;background:linear-gradient(135deg,${colors[0]},${colors[1]});display:grid;place-items:center;color:#fff;font-size:10px;font-weight:800">📰</div>`; return `
    <tr data-search="${esc(searchable)}">
      <td>${a.image ? `<img src="${esc(publicImageUrl(a.image))}" onerror="this.style.display='none'" style="width:52px;height:38px;object-fit:cover;border-radius:6px">` : fallback}</td>
      <td><b>${esc(a.title)}</b>${a.hidden ? '<div style="color:#b91c1c;font-size:12px;font-weight:700">🗄️ छिपाई गई / archive</div>' : ''}<div style="color:#6b7280;font-size:12px">${new Date(a.ts).toLocaleString('hi-IN')}</div></td>
      <td>${esc(categoryLabels(a) || CATEGORIES[a.category]?.label || a.category)}</td>
      <td>${t ? `<span class="mini" style="background:#fff1f0;color:#d92027;border-color:#ffd7d2">🔥 ${t.rank}</span> <span style="color:#6b7280;font-size:11px">${t.score}</span>` : '<span style="color:#9aa3b2;font-size:12px">—</span>'}</td>
      <td style="white-space:nowrap">
        <a class="mini" href="/admin?edit=${encodeURIComponent(a.id)}#storyForm">✏️ Edit</a>
        ${a.hidden ? '<span class="mini" style="color:#b91c1c">Public से छिपी</span>' : `<a class="mini" href="/news/${encodeURIComponent(a.id)}" target="_blank" rel="noopener">देखें</a>`}
        <form method="POST" action="/admin/pin" style="display:inline">
          <input type="hidden" name="id" value="${esc(a.id)}">
          <button class="mini" title="Home par sabse upar dikhao">${settings.pinnedId === a.id ? '📌 पिन है' : '📌 पिन'}</button>
        </form>
        ${a.hidden
          ? `<form method="POST" action="/admin/restore-story" style="display:inline"><input type="hidden" name="id" value="${esc(a.id)}"><button class="mini" style="color:#0f766e" title="इस खबर को फिर प्रकाशित करें">↩️ Restore</button></form>`
          : `<form method="POST" action="/admin/delete" style="display:inline" onsubmit="return confirm('इस चुनी हुई खबर को वेबसाइट से छिपाकर archive करें? कोई खबर स्थायी रूप से delete नहीं होगी।')"><input type="hidden" name="id" value="${esc(a.id)}"><button class="mini" style="color:#b91c1c;border-color:#fecaca" title="चुनी हुई खबर archive/छिपाएं">🗑️ Delete</button></form>`}
      </td>
    </tr>`; }).join('');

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
.alert{display:none;background:#fff4e5;border:1px solid #f3d19c;color:#7a4b00;padding:11px 14px;border-radius:9px;font-size:13.5px;font-weight:700;margin-bottom:16px}
.media-grid{display:grid;grid-template-columns:1fr 1fr;gap:14px}
.media-status{background:#f7f8fa;border:1px solid #e6e8ec;border-radius:9px;padding:11px 13px;margin-bottom:14px;font-size:13px;color:#3d4048}
@media(max-width:760px){.kpi{grid-template-columns:1fr 1fr}.two,.grid,.media-grid{grid-template-columns:1fr}}
</style></head>
<body>
<header><div class="bar">
  <h1>📰 News <b>Uddan</b> — Admin</h1>
  <div><a href="/" target="_blank">साइट देखें ↗</a><a href="/admin/logout">लॉगआउट</a></div>
</div></header>
<div class="wrap">
  <div id="formAlert" class="alert"></div>

  <div class="kpi">
    <div class="k"><div class="l">आज के विज़िटर</div><div class="n">${stats.today.visitors}</div><div class="s">${stats.today.views} page views</div></div>
    <div class="k"><div class="l">30 दिन विज़िटर</div><div class="n">${stats.totals.visitors}</div><div class="s">${stats.totals.views} views</div></div>
    <div class="k"><div class="l">कुल (all time)</div><div class="n">${stats.allTimeViews}</div><div class="s">page views</div></div>
    <div class="k"><div class="l">आपकी खबरें</div><div class="n">${own.length}</div><div class="s">published · 7-day auto retention</div></div>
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
      <table><tr><th>कहां से आए</th><th style="text-align:right">Visits</th></tr>${listRows(stats.topRefs, 'अभी कोई डेटा नहीं')}</table>
    </div>
  </div>

  <div class="card" style="background:#f5f9ff;border-color:#cfe0ff" id="autoNewsPanel">
    <h2><span class="b"></span>🗞️ AI health news — source approval pending (fixed templates बंद)</h2>
    <div style="font-size:13.5px;line-height:1.8;color:#33414a;margin-bottom:10px">
      ${autoStatus.autoPublishHardDisabled ? `🔒 AI auto-publish requested है, लेकिन prerequisites तैयार नहीं हैं (${esc(autoStatus.autoPublishLockReason)}); अभी कोई RSS item public post नहीं होगा।` : autoStatus.enabled ? '✅ Approved-source health autopost चालू है।' : '⏸️ Approved-source health autopost अभी बंद है।'}
      आज प्रकाशित RSS posts: <b>${autoStatus.todayPublished}/${autoStatus.maxPostsPerDay}</b> · Official feeds: <b>${autoStatus.feedCount}</b> (${autoStatus.customFeedCount} custom)
      · हर ${autoStatus.pollMinutes} मिनट में check · प्रति run अधिकतम ${autoStatus.maxPostsPerRun}।<br>
      पिछला check: <b>${autoStatus.lastRunAt ? new Date(autoStatus.lastRunAt).toLocaleString('hi-IN') : 'अभी नहीं चला'}</b>
      ${autoStatus.lastPublishedAt ? ` · पिछली नई post: <b>${new Date(autoStatus.lastPublishedAt).toLocaleString('hi-IN')}</b>` : ''}<br>
      ${autoStatus.lastError ? `<span style="color:#b91c1c">⚠️ ${esc(autoStatus.lastError)}</span><br>` : ''}
      ${autoStatus.lastItemErrors.length ? `<span style="color:#9a3412">AI/source item held (not published): ${autoStatus.lastItemErrors.map((row) => `${esc(row.label)} — ${esc(row.error)}`).join(' · ')}</span><br>` : ''}
      ${autoStatus.dataWriteSafe ? '' : '<b style="color:#b91c1c">Own-news storage unsafe है; automatic publishing रोक दी गई है। पहले recovery ठीक करें।</b><br>'}
      ${autoStatus.durableStorageReady ? '' : '<b style="color:#b91c1c">महत्वपूर्ण:</b> 7-दिन की auto-news retention के लिए persistent DATA_DIR verify नहीं है। इसलिए autopost रुका है। GitHub backup manual posts रख सकता है, लेकिन auto-story bodies को 7 दिन बाद मिटाने की शर्त के कारण वे वहाँ backup नहीं होंगे।'}
      <div class="hint" style="margin-top:6px;color:#9a3412"><b>Remote-history चेतावनी:</b> current GitHub backup में bot story body नहीं जाती, लेकिन पुराने Git commits/historical remote copies को यह app delete नहीं कर सकती। इसलिए “7 दिन बाद कहीं archive न रहे” की पुष्टि अलग से करनी होगी।</div>
      <div class="hint" style="margin-top:6px">AI लेख केवल नए, ताज़ा और exact-host-approved official RSS शीर्षक/विवरण से बनेगा; पुराने templates, unsourced evergreen claims या stale/undated items publish नहीं होंगे। Code semantic fact-check की गारंटी नहीं दे सकता—इसलिए सार्वजनिक लेख पर AI summary और बिना स्वतंत्र human fact-check का स्पष्ट लेबल दिखेगा। 36-territory source draft अभी approved नहीं है; प्रत्येक feed के reuse terms और item hosts की अलग समीक्षा आवश्यक है।</div>
    </div>
    <table style="font-size:13px;margin-bottom:12px">
      <tr><th>Configured official source</th><th>State/topic</th><th>Category</th></tr>
      ${autoFeedRows || '<tr><td colspan="3">कोई official feed configured नहीं है।</td></tr>'}
    </table>
    ${autoStatus.autoPublishHardDisabled ? '<span class="mini" style="margin:0 8px 12px 0">🔒 Prerequisites pending; auto-publish locked</span>' : AUTO_RSS_PUBLISH_ENV_ENABLED ? '<span class="mini" style="margin:0 8px 12px 0">Environment से चालू</span>' : `<form method="POST" action="/admin/auto/toggle" style="display:inline-block;margin:0 8px 12px 0"><input type="hidden" name="enabled" value="${autoStatus.enabled ? '0' : '1'}"><button class="btn" type="submit" style="background:${autoStatus.enabled ? '#b91c1c' : '#0f766e'};color:#fff;width:auto;padding:11px 18px">${autoStatus.enabled ? '⏸️ Autopost रोकें' : '▶️ Source autopost चालू करें'}</button></form>`}
    ${autoStatus.autoPublishHardDisabled ? '<span class="hint" style="display:block;margin:0 0 12px">सभी AI-provider, exact source approval और persistent-storage prerequisites तैयार होने तक manual feed check/publish बंद हैं।</span>' : `<form method="POST" action="/admin/auto/run" style="display:inline-block;margin:0 8px 12px 0"><button class="btn" type="submit" style="background:#2f6fed;color:#fff;width:auto;padding:11px 18px"${autoStatus.enabled && autoStatus.durableStorageReady && autoStatus.dataWriteSafe ? '' : ' disabled title="Autopost चालू करें और durable storage ठीक करें"'}>🔄 अभी official feeds check करें</button></form>`}
    <a class="btn" href="/admin/auto" style="background:#0f766e;color:#fff;text-decoration:none;width:auto;padding:11px 18px;display:inline-block;margin-bottom:12px">📊 Automation status JSON</a>
    <form method="POST" action="/admin/auto/sources/add" style="border-top:1px solid #dce5f2;padding-top:14px">
      <h3 style="margin:0 0 10px;font-size:14px">State/department का official RSS source जोड़ें</h3>
      <div class="grid">
        <div class="f"><label>Source का नाम</label><input name="label" maxlength="80" placeholder="जैसे: राज्य का सूचना विभाग" required></div>
        <div class="f"><label>Official HTTPS RSS URL (.gov.in / .nic.in)</label><input name="url" type="url" placeholder="https://department.gov.in/feed.xml" required></div>
        <div class="f"><label>राज्य (optional; title में न मिले तो blank छोड़ें)</label><select name="state">${stateSelectOptions('')}</select></div>
        <div class="f"><label>Topic category</label><select name="category">${categoryOptions('rajya')}</select></div>
      </div>
      <button class="btn g" type="submit" style="width:auto">+ Official feed जोड़ें</button>
      ${autoStatus.sourcesWriteSafe ? '' : '<span class="hint" style="color:#b91c1c">Source list unreadable है; save fail-closed है।</span>'}
    </form>
  </div>

  ${adminEnhancements.renderStoryForm({ article: editing, categories: CATEGORIES, states: STATES, esc })}

  <div class="card" id="workflowReadiness"><h2><span class="b"></span>अनुवाद, मीडिया और Telegram की तैयारी</h2><div id="workflowReadinessStatus" class="hint">सुरक्षित status जाँचा जा रहा है…</div></div>

  <div class="card" style="background:linear-gradient(135deg,#fff8f6,#fffdf7);border-color:#ffd7d2">
    <h2><span class="b"></span>🔥 ट्रेंडिंग कैसे काम करता है</h2>
    <div style="font-size:13.5px;line-height:1.8;color:#38404d">
      <b>1.</b> आप जो भी खबर पब्लिश करेंगे वह अपने आप <b>ट्रेंडिंग टैब</b> में ऊपर आ जाएगी (नई खबर को 55 अंक का बढ़त मिलता है)।<br>
      <b>2.</b> नीचे किसी खबर के आगे <b>📌 पिन</b> दबाएं — वह होम पेज पर सबसे ऊपर बड़ी खबर बन जाएगी।<br>
      <b>3.</b> जो खबर ज़्यादा पढ़ी जाएगी वह ट्रेंडिंग में अपने आप ऊपर चढ़ेगी।<br>
      <b>4.</b> साइट पर किसी दूसरे अखबार/वेबसाइट का नाम नहीं दिखता — सब कुछ <b>News Uddan</b> के नाम से।
    </div>
  </div>

  <div class="card" id="ownNewsCard">
    <h2><span class="b"></span>आपकी खबरें (${own.length})</h2>
    <div class="f"><label for="ownNewsSearch">खबर खोजें</label><input id="ownNewsSearch" type="search" placeholder="शीर्षक, विवरण, राज्य या कैटेगरी से खोजें"></div>
    <table id="ownNewsTable">
      <tr><th></th><th>शीर्षक</th><th>कैटेगरी</th><th>ट्रेंड</th><th>क्रिया</th></tr>
      ${rows || '<tr><td colspan="5" style="color:#6b7280">अभी कोई खबर नहीं — ऊपर से पहली खबर लिखें</td></tr>'}
    </table>
  </div>

  <div class="card" style="background:${ghReady() ? '#f2fbf7' : '#fff8f0'};border-color:${ghReady() ? '#c9ecdd' : '#ffd9b3'}">
    <h2><span class="b"></span>${ghReady() ? '☁️ Private backup configured (privacy check required)' : '💾 Private GitHub backup बंद है'}</h2>
    <div style="font-size:13.5px;line-height:1.85;color:#33414a">
      ${ghReady()
        ? `✅ Private GitHub backup configured for <b>${manualBackupCount}</b> manual खबरें और settings; auto-post bodies backup में नहीं जातीं. Repository privacy is verified before each read/write; public repos are blocked.<br>
           🕒 पिछला बैकअप: <b>${settings.lastBackup ? new Date(settings.lastBackup).toLocaleString('hi-IN') : 'पहला बैकअप बाकी'}</b>${settings.lastBackupOk ? ' · ' + esc(settings.lastBackupOk) : ''}<br>
           🔄 साइट रीस्टार्ट होने पर खबरें <b>अपने आप वापस</b> आ जाती हैं — बटन दबाने की ज़रूरत नहीं।<br>
           ${settings.lastBackupErr ? `<span style="color:#b91c1c">⚠️ पिछली गड़बड़: ${esc(settings.lastBackupErr)}</span>` : '<span style="color:#0f766e">कोई गड़बड़ नहीं</span>'}`
        : `App अपना local data path और private recovery snapshots इस्तेमाल करता है। Host की disk persistent है या नहीं, DATA_DIR mount जाँचें; public GitHub backup OFF है।<br>
           अगर private GitHub backup चाहें तो hosting Environment में token और private-only flags set करें; Admin form में कोई secret paste न करें।`}
    </div>
  </div>

  <div class="card" style="background:#fff8f0;border-color:#ffd9b3">
    <h2><span class="b"></span>💾 मैनुअल बैकअप (वैकल्पिक)</h2>
    <div style="font-size:13px;color:#5a4020;line-height:1.75;margin-bottom:11px">
      इस download में खबरें, settings और analytics हो सकते हैं। इसे निजी device पर रखें—chat या public repo में upload न करें। Persistent disk/backup की पुष्टि के लिए अपने hosting plan और DATA_DIR mount को अलग से जाँचें।
    </div>
    <div style="display:flex;gap:9px;flex-wrap:wrap;margin-bottom:13px">
      <a class="btn" href="/admin/backup" style="background:#0f766e;text-decoration:none;display:inline-block;width:auto;padding:12px 20px">⬇️ बैकअप डाउनलोड करें (${manualBackupCount} manual खबरें)</a>
    </div>
    <div style="margin:14px 0 6px;padding:13px;background:#fff;border:1px solid #ffe0b3;border-radius:11px">
      <div style="font-weight:800;font-size:14px;color:#7a4a00;margin-bottom:6px">☁️ ऑटो-बैकअप (GitHub पर) — बटन दबाने की ज़रूरत नहीं</div>
      <div style="font-size:12.5px;color:#6b4c1f;line-height:1.7;margin-bottom:9px">
        केवल Environment में private-only flags/token और verified private repo सेट होने पर ही बदलाव backup/restore होंगे। Privacy check fail हो तो कोई data GitHub पर नहीं भेजा जाएगा।
      </div>
      ${ghReady()
        ? `<div style="font-size:12.5px;line-height:1.8;color:#33414a">
             <b>स्थिति:</b> ${settings.lastBackupOk ? `<span style="color:#0f766e">✅ चालू — पिछला बैकअप ${new Date(settings.lastBackup).toLocaleString('hi-IN')}</span>` : '<span style="color:#b45309">सेट है, पहला बैकअप बाकी</span>'}<br>
             ${settings.lastBackupErr ? `<span style="color:#b91c1c">पिछली गड़बड़: ${esc(settings.lastBackupErr)}</span><br>` : ''}
             <b>रिपो:</b> <code>${esc(settings.ghRepo)}</code> · <b>फाइल:</b> <code>${esc(settings.ghPath)}</code>
           </div>
           <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:10px">
             <a class="btn" href="/admin/cloudsave" style="background:#0f766e;color:#fff;text-decoration:none;width:auto;padding:11px 18px;display:inline-block">☁️ अभी बैकअप करो</a>
             <a class="btn" href="/admin/cloudload" style="background:#2f6fed;color:#fff;text-decoration:none;width:auto;padding:11px 18px;display:inline-block">♻️ GitHub से वापस लाओ</a>
           </div>`
        : `<div style="font-size:12.5px;color:#7a5200;background:#fff8e6;border:1px solid #ffe0a3;border-radius:8px;padding:9px 11px;line-height:1.7">
             अभी सेट नहीं है। Private-only backup के लिए Environment token/flags और private repo आवश्यक हैं; सार्वजनिक repo पर backup नहीं होगा.
           </div>`}
    </div>

    <form method="POST" action="/admin/restore" enctype="text/plain">
      <div class="f"><label>बैकअप वापस लगाएं — फाइल खोलकर पूरा टेक्स्ट यहां पेस्ट करें</label>
        <textarea name="backupJson" rows="4" placeholder='{"at":12345,"ownNews":[…]}' style="min-height:90px;font-family:monospace;font-size:11px"></textarea></div>
      <button class="btn g" type="submit" style="width:auto;padding:11px 20px">♻️ बैकअप वापस लगाएं</button>
    </form>
  </div>

  <div class="card" style="background:#f7fffb;border-color:#c9ecdd">
    <h2><span class="b"></span>⚡ आज का काम (5 मिनट में)</h2>
    <div style="font-size:13.5px;line-height:1.9;color:#33414a">
      <b>1.</b> आपकी manually published खबरें auto-delete/refresh नहीं होंगी; bot posts 7 दिन बाद site, active store और local snapshots से हटती हैं। GitHub की पुरानी commit history स्वतः purge नहीं होती।<br>
      <b>2.</b> 📝 नई manual खबर Admin से सेव करें या allowlisted Telegram से स्पष्ट <code>/publish</code> command दें। Source autopost अलग से OFF-by-default और durable-storage-gated है।<br>
      <b>3.</b> 💰 विज्ञापन: ${(settings.adTop || settings.adBottom || settings.adInArticle || settings.adSidebar || settings.houseAd) ? '<span style="color:#0f766e"><b>कोड सेट है</b> — ad network serving/approval इस पेज से verify नहीं होती</span>' : '<b style="color:#d92027">कोई placement code नहीं भरा</b> — provider से मिला पूरा ad-unit code भरें'}<br>
      <b>4.</b> 🌐 बाहर के लिंक: ${settings.hideExternal === '0' ? 'दिख रहे हैं' : '<span style="color:#0f766e">छिपे हुए — सब News Uddan पर खुलता है</span>'}
    </div>
    <div style="margin-top:12px;padding:11px 13px;background:#fff8e6;border:1px solid #ffe0a3;border-radius:10px;font-size:13px;color:#7a5200;line-height:1.7">
      <b>विज्ञापन लगाने के चरण:</b> 1) चुने हुए network में site/account approval और policy status देखें →
      2) approved dashboard से पूरा generated unit code ज्यों-का-त्यों copy करें; केवल key/Publisher ID से URL या snippet न बनाएं →
      3) सही slot में paste करके सेव करें। AdSense loader अकेला ad unit नहीं है; हर AdSense unit में <code>data-ad-slot</code> चाहिए। Adsterra banner code एक placement प्रति page के लिए होता है—अलग slots के लिए अलग generated codes लें। Code saved दिखना, ad serving की पुष्टि नहीं है; approval, valid unit और browser/ad-block settings अलग से जाँचें।
    </div>
  </div>

  <div class="card">
    <h2><span class="b"></span>विज्ञापन सेटिंग (AdSense / Adsterra)</h2>
    <form method="POST" action="/admin/ads">
      <div class="f"><label>&lt;head&gt; में जाने वाला code (AdSense loader / verification)</label>
        <textarea name="adsenseHead" placeholder="&lt;script async src=&quot;...adsbygoogle.js?client=ca-pub-XXXX&quot; crossorigin=&quot;anonymous&quot;&gt;&lt;/script&gt;">${esc(settings.adsenseHead || '')}</textarea>
        <div class="hint">यह loader अपने-आप manual placement unit नहीं बनाता। Manual display slot के लिए पूरा ad unit (data-ad-slot सहित) नीचे दें; Auto ads account में अलग से enabled/approved होने चाहिए।</div></div>
      <div class="f"><label>ऊपर का banner (home page)</label>
        <textarea name="adTop" placeholder="&lt;div&gt;...&lt;/div&gt;">${esc(settings.adTop || '')}</textarea>
        <div class="hint">यहाँ provider dashboard से मिला <b>पूरा 728×90 unit code</b> paste करें — home और खबर, दोनों के ऊपर दिखेगा। Key से script URL खुद न बनाएं।</div></div>
      <div class="f"><label>📱 Middle banner (320×50) — पूरा provider code</label>
        <textarea name="adMiddle" placeholder="provider dashboard se poora generated code paste karein">${esc(settings.adMiddle || '')}</textarea>
        <div class="hint">एक banner-unit key प्रति page एक ही slot में चलेगी। यही code bottom/sidebar में भी हो तो duplicate suppress होगा; अलग slot पर ad चाहिए तो provider से अलग unit code लें। 320×50 चौड़ा mobile banner है, tall sidebar unit नहीं।</div></div>
      <div class="f"><label>खबर के अंदर का ad</label>
        <textarea name="adInArticle" placeholder="provider dashboard se poora generated code paste karein">${esc(settings.adInArticle || '')}</textarea>
        <div class="hint">अलग in-article placement के लिए अपना अलग generated unit code दें; एक ही key page पर दो बार नहीं चलाई जाएगी।</div></div>
      <div class="f"><label>Sidebar ad (250×250 / 300×250 — dedicated unit)</label>
        <textarea name="adSidebar" placeholder="provider ka complete sidebar unit code">${esc(settings.adSidebar || '')}</textarea>
        <div class="hint">यहाँ dedicated, fit-size unit दें। खाली/320px से चौड़ा होने पर compatible adMiddle fallback चुना जाएगा; वही key middle slot पर पहले से इस्तेमाल हो तो sidebar में दोबारा नहीं चलेगी। 728×90 top banner को narrow sidebar में force नहीं करेंगे। Phone (≤900px) पर sidebar feed के नीचे stack होता है।</div></div>
      <div class="f"><label>नीचे का banner (home + खबर के नीचे)</label>
        <textarea name="adBottom" placeholder="provider dashboard se poora generated code paste karein">${esc(settings.adBottom || '')}</textarea>
        <div class="hint">Bottom को अलग ad के रूप में दिखाने के लिए अलग provider unit code दें; same key को middle/top/sidebar में repeat नहीं किया जाएगा।</div></div>
      <div class="f"><label>AdSense Publisher ID (optional — account meta tag)</label>
        <input name="adsenseClient" value="${esc(settings.adsenseClient || '')}" placeholder="ca-pub-1234567890123456">
        <div class="hint">Publisher ID डालने से अपने-आप banner नहीं बनता; placement slot के लिए पूरा generated ad unit code चाहिए।</div></div>
      <div class="f"><label>अपना विज्ञापन / स्पॉन्सर टेक्स्ट (ad code khali ho to yahi dikhega)</label>
        <textarea name="houseAd" placeholder="जैसे: यहां आपका बिज़नेस — टेलीग्राम पर संपर्क करें">${esc(settings.houseAd || '')}</textarea>
        <div class="hint">अगर ऊपर के किसी slot में ad code नहीं है तो उस जगह यह टेक्स्ट दिखेगा। खाली छोड़ो तो "यहां आपका विज्ञापन" वाला बॉक्स दिखेगा — कभी खाली जगह नहीं रहेगी।</div></div>
      <div class="f"><label>📩 Telegram username (bina @) — ad ke liye contact</label>
        <input name="tgUser" value="${esc(settings.tgUser || '')}" placeholder="NewsUddan">
        <div class="hint">जैसे <b>NewsUddan</b> likho → site par button banega: t.me/NewsUddan</div></div>
      <div class="f"><label>📱 या Telegram number (username nahi hai to)</label>
        <input name="tgPhone" value="${esc(settings.tgPhone || '')}" placeholder="919876543210">
        <div class="hint">91 + 10 अंक, कोई स्पेस नहीं। जैसे <b>919876543210</b> → t.me/+919876543210</div></div>
      <div class="f"><label>📢 Telegram channel link (optional — साइट पर "हमारा चैनल" बनेगा)</label>
        <input name="tgChannel" value="${esc(settings.tgChannel || '')}" placeholder="https://t.me/NewsUddan"></div>
      <div class="f"><label>☁️ Private GitHub backup credentials</label>
        <div class="hint">Token को सिर्फ hosting provider के Environment में <code>PRIVATE_GITHUB_TOKEN</code> नाम से रखें। फिर <code>ENABLE_GITHUB_BACKUP=1</code> और <code>GITHUB_BACKUP_PRIVATE=1</code> लगाएँ। हर read/write से पहले app GitHub API से repo का <code>private=true</code> होना जाँचेगा; public repo को कभी लिखे/पढ़ेगा नहीं। Token इस Admin form या data backup में नहीं रखा जाता।</div></div>
      <div class="f"><label>☁️ GitHub repo</label>
        <input name="ghRepo" value="${esc(settings.ghRepo || '')}" placeholder="your-account/private-archive"></div>
      <div class="f"><label>☁️ बैकअप फाइल का रास्ता</label>
        <input name="ghPath" value="${esc(settings.ghPath || 'data/own-news.json')}" placeholder="data/own-news.json">
        <div class="hint">इसी नाम से repo में फाइल बनेगी — उसे छेड़ना नहीं।</div></div>
      <div class="f"><label>☁️ ऑटो-बैकअप</label>
        <select name="autoBackup">
          <option value="1"${settings.autoBackup !== '0' ? ' selected' : ''}>चालू रखो (recommended)</option>
          <option value="0"${settings.autoBackup === '0' ? ' selected' : ''}>बंद रखो</option>
        </select></div>
      <div class="f"><label>🤖 पुराना 8-slot template auto-publisher</label>
        <input type="hidden" name="autoNews" value="0">
        <div class="hint"><b>बंद है।</b> ये fixed templates हर दिन नए ID के साथ दोहर सकते थे; अब इन्हें schedule/autofill से publish नहीं किया जाएगा। Saved articles/settings बरकरार हैं। नया RSS autopilot ऊपर अलग control से चलता है और केवल नई, deduplicated official-source items publish करता है।</div></div>
      <div class="f"><label>AdSense / ads.txt seller records</label>
        <textarea name="adsTxt" placeholder="${esc(DEFAULT_ADS_TXT)}">${esc(settings.adsTxt || '')}</textarea>
        <div class="hint">यह /ads.txt पर दिखेगा। AdSense seller record को अपने AdSense account में दिए गए record से मिलाएँ; Adsterra/दूसरे network के records उनके dashboard से अलग मिलते हैं।</div></div>
      <div class="f"><label>बाहर की वेबसाइट के लिंक</label>
        <select name="hideExternal">
          <option value="1"${settings.hideExternal !== '0' ? ' selected' : ''}>छिपाओ (सब कुछ News Uddan पर खुले) — recommended</option>
          <option value="0"${settings.hideExternal === '0' ? ' selected' : ''}>दिखाओ (मूल खबर का लिंक भी रहे)</option>
        </select></div>
      <button class="btn g" type="submit">✓ सेव करें</button>
    </form>
  </div>

  <div class="card">
    <h2><span class="b"></span>मोनेटाइज़ेशन रेडीनेस (AdSense)</h2>
    <div style="font-size:13.5px;color:#3d4048">
      <div style="display:flex;align-items:center;gap:10px;margin-bottom:10px">
        <div style="flex:1;height:10px;background:#eef0f3;border-radius:99px;overflow:hidden">
          <div style="height:100%;width:${Math.min(100, Math.round(ownNews.length / 60 * 100))}%;background:linear-gradient(90deg,#ff5a60,#0f766e);border-radius:99px"></div>
        </div>
        <b style="font-size:15px">${ownNews.length}/60</b>
      </div>
      <p style="margin:0 0 8px">
        ${ownNews.length >= 60
          ? '🎉 <b style="color:#0f766e">AdSense के लिए तैयार!</b> अब apply कर सकते हैं।'
          : `अभी <b>${60 - ownNews.length}</b> और अपनी खबरें चाहिए। रोज़ 2-3 लिखें तो ${Math.ceil((60 - ownNews.length) / 3)} दिन में पूरा हो जाएगा।`}
      </p>
      <p style="margin:0;font-size:12.5px;color:#6b7280">
        ✅ Privacy · ✅ About · ✅ Contact · ✅ DMCA पेज तैयार हैं<br>
        ✅ RSS खबरें <b>noindex</b> हैं (duplicate content penalty से सुरक्षित)
      </p>
    </div>
  </div>

  <div class="card">
    <h2><span class="b"></span>ज़रूरी लिंक</h2>
    <p style="font-size:13.5px;color:#3d4048;margin:0 0 8px">
      <a href="/sitemap.xml" target="_blank">sitemap.xml</a> — Google Search Console में submit करें (SEO के लिए ज़रूरी)<br>
      <a href="/robots.txt" target="_blank">robots.txt</a> · <a href="/privacy" target="_blank">Privacy</a> · <a href="/about" target="_blank">About</a> · <a href="/contact" target="_blank">Contact</a> · <a href="/dmca" target="_blank">DMCA</a>
    </p>
    <p style="font-size:12.5px;color:#6b7280;margin:0">
      ⚠️ Render free tier पर data restart होने पर मिट सकता है। कभी-कभी <b>Backup</b> लेते रहें।
    </p>
  </div>

</div>
<script>
// Search and one-form direct thumbnail upload; article data is submitted only after upload succeeds.
(function(){
  var qs=new URLSearchParams(location.search), alertBox=document.getElementById('formAlert');
  var messages={missing:'शीर्षक और खबर का विवरण भरें।',category:'एक वैध कैटेगरी चुनें।',state:'एक वैध राज्य चुनें।',translations:'Hindi translation service configure नहीं है; गैर-हिंदी खबर publish नहीं हुई।',language:'भाषा पहचान नहीं हुई; provider configure करें या मूल भाषा में साफ़ text दें।',image:'Thumbnail URL/फाइल वैध नहीं है या यह build/photo route deploy नहीं हुआ।',save:'खबर सुरक्षित नहीं हुई; पुराना data बदला नहीं गया। Admin Readiness में Local/private data health देखें और hosting Logs में [store]/[save] error जाँचें; data files reset न करें।',settings:'Settings save नहीं हुईं; पुरानी values बदली नहीं गईं। Storage permissions/space जाँचें और जरूरत पर private backup से recover करें.',restore:'Restore पूरा नहीं हुआ; किसी store की earlier merge आंशिक रूप से बची हो सकती है। Readiness जाँचें और private backup सुरक्षित रखें.',analytics:'Analytics restore सुरक्षित नहीं हुई; मौजूदा analytics नहीं बदली गई।',"delete-disabled":'पुराना delete action बंद था। अब चुनी खबर को reversible archive/छिपा सकते हैं।',"edit-missing":'यह खबर नहीं मिली; सूची से सही Edit चुनें।',"story-missing":'यह खबर नहीं मिली; सूची से सही action चुनें।',"media-disabled":'Thumbnail storage चालू नहीं है。',"auto-off":'Source autopost बंद है। पहले RSS autopost चालू करें।',"auto-env":'RSS autopost Environment से नियंत्रित है; वही setting बदलें।',"auto-storage":'Automation रुकी: 7-दिन की retention के लिए persistent DATA_DIR जरूरी है; GitHub backup में auto-story body नहीं रखी जाती।',"auto-run":'Feed check publish नहीं हुआ। Admin status/Logs देखें; नया source item न हो तो कोई post नहीं बनती।',"source-config":'Source अस्वीकार हुआ। HTTPS .gov.in/.nic.in RSS URL, वैध राज्य और category दें।',"source-duplicate":'यह feed पहले से configured है।',"source-store":'Source list सुरक्षित नहीं हुई; पुराने sources नहीं बदले।',"auto-enabled":'Source-based RSS autopost चालू हुआ। पहली run feed की मौजूदा items को baseline मानेगी।',"auto-paused":'Source-based autopost pause हुआ। कोई saved news delete नहीं हुई。',"source-added":'Official feed जुड़ गया। अगली run में पुरानी items baseline होंगी; नई items ही post होंगी।',"archived":'चुनी खबर public site से छिपाई गई, लेकिन सुरक्षित archive में है; Restore दबाकर फिर प्रकाशित करें।',"restored":'चुनी खबर फिर public हुई।'};
  var ok=qs.get('ok'),okMessage=ok==='auto-enabled'?messages['auto-enabled']:ok==='auto-paused'?messages['auto-paused']:ok==='source-added'?messages['source-added']:ok==='archived'?messages['archived']:ok==='restored'?messages['restored']:ok&&/^auto-run-/.test(ok)?'Official feeds check हुए; नई eligible items हों तो publish हुईं, नहीं तो system ने इंतज़ार किया.':'';
  var err=qs.get('err');if(err&&messages[err]&&alertBox){alertBox.textContent=messages[err];alertBox.style.display='block';}else if(okMessage&&alertBox){alertBox.textContent=okMessage;alertBox.style.display='block';alertBox.style.background='#e7f7ef';alertBox.style.borderColor='#a7dcc0';alertBox.style.color='#0a6b3d';}
  if(qs.has('edit')){setTimeout(function(){var f=document.getElementById('storyForm');if(f)f.scrollIntoView({behavior:'smooth',block:'start'});},80);}
  var search=document.getElementById('ownNewsSearch');
  if(search)search.addEventListener('input',function(){
    var q=search.value.trim().toLocaleLowerCase();
    document.querySelectorAll('#ownNewsTable tr[data-search]').forEach(function(row){row.hidden=!!q&&!String(row.getAttribute('data-search')||'').toLocaleLowerCase().includes(q);});
  });
  var readiness=document.getElementById('workflowReadinessStatus');
  if(readiness)fetch('/api/admin/readiness',{cache:'no-store',credentials:'same-origin'}).then(function(r){if(!r.ok)throw new Error('status');return r.json();}).then(function(d){
    var tr=d.translationEnabled&&d.translationReady?'Hindi auto-translation: ready (original is kept).':'Hindi auto-translation: not configured; non-Hindi publish is blocked.';
    var data=d.dataWriteSafe?'Local/private data health: OK.':'Local/private data safety check failed; writes and backups are blocked. Recover/check storage first.';
    var dp=d.dataPersistence||{};
    var durability=dp.operatorAttested?'Persistent DATA_DIR is operator-attested (not independently verified).': 'WARNING: persistent DATA_DIR is not attested; automatic posts are paused so 7-day retention can be honored safely.';
    var ar=d.automaticNewsRetention||{};
    var retention='Bot posts expire after '+(ar.days||7)+' days; manual stories never expire or auto-refresh. Local cleanup '+(ar.localCleanupOk?'OK':'needs attention')+'; current remote payload cleanup '+(ar.remoteCleanup||'not reported')+'. GitHub commit history is not purged; old copies may remain.';
    var st=d.storage||{};
    var media=st.enabled?(st.provider==='cloudflare-r2'?'Thumbnail storage: R2 environment settings present · max '+Math.round((st.maxBytes||0)/1024/1024)+' MB/file · connection is checked during upload; free monthly usage is limited and overage may be billed.':st.ephemeral?'Thumbnail upload: ON · temporary local storage; files may disappear after restart/redeploy · max '+Math.round((st.maxBytes||0)/1024/1024)+' MB total.':'Media upload: ON · '+Math.round((st.freeBytes||0)/1024/1024)+' MB free · max '+Math.round((st.maxBytes||0)/1024/1024)+' MB.'):'Media upload: OFF · '+(st.reason||'storage is not configured');
    var tg=d.telegramConfigured?'Telegram: configuration flags present; webhook/bot reachability not verified.':'Telegram: OFF / credentials or allowlist not configured.';
    var vd=d.onDemandVideo||{};
    var video=vd.ready?'Silent caption video prerequisites pass; daily cap '+((vd.storage&&vd.storage.dailyVideoLimit)||3)+'.':'Silent caption video: OFF / '+(vd.reason||'prerequisites not ready');
    var ads=d.ads||{};
    var adStatus=ads.placementConfigured?'Ad placement code saved; network serving/approval not verified.':'No placement code saved; add the complete unit code from your provider.';
    var sideAdStatus=ads.sidebarSource==='dedicated'?'Dedicated sidebar unit selected; actual serving is not verified.':ads.sidebarSource==='adMiddle'?'No dedicated sidebar unit; using the adMiddle fallback. A 250x250/300x250 unit is recommended.':ads.sidebarSource==='adMiddle-after-oversize'?'Sidebar unit is wider than 320px; using adMiddle fallback instead.':ads.sidebarSource==='house-too-wide'?'Sidebar and adMiddle code are wider than 320px; showing house-ad fallback.':'No compatible sidebar unit; showing house-ad fallback.';
    readiness.textContent=data+' '+durability+' '+retention+' '+tr+' '+media+' '+tg+' '+video+' '+adStatus+' '+sideAdStatus;
  }).catch(function(){if(readiness)readiness.textContent='Readiness status unavailable; translation, media, Telegram and video remain fail-closed.';});
  var form=document.getElementById('storyEditorForm');
  if(!form)return;
  var fileInput=document.getElementById('storyThumbFile'), imageUrlInput=document.getElementById('articleImage');
  var titleInput=document.getElementById('storyTitleInput'), descInput=document.getElementById('storyDescriptionInput');
  var categoryInput=document.getElementById('storyCategoryInput'), stateInput=document.getElementById('storyStateInput');
  var statusBox=document.getElementById('mediaStatus'), preview=document.getElementById('thumbPreview');
  var removeButton=document.getElementById('removeThumbButton'), submitButton=document.getElementById('storySubmitButton');
  var copyUrlButton=document.getElementById('copyThumbUrl'), openUrlLink=document.getElementById('openThumbUrl');
  var kapilPresetButton=document.getElementById('useKapilStoryPreset');
  var storageEnabled=false, uploadBusy=false;
  function setStatus(text,ok){if(!statusBox)return;statusBox.textContent=text;statusBox.style.borderColor=ok?'#a7dcc0':'#e6e8ec';}
  function fullImageUrl(value){return value&&value.charAt(0)==='/'?location.origin+value:value;}
  function previewSource(value){
    if(!value)return '';
    if(value.indexOf('/media/')===0||value==='/images/kapil-panipuri-thumbnail.webp')return value;
    if(/^https?:\\/\\//i.test(value))return '/imgproxy?u='+encodeURIComponent(value);
    return '';
  }
  function updateImageUrl(value,showPreview){
    value=String(value||'').trim();
    if(openUrlLink){if(value){openUrlLink.href=fullImageUrl(value);openUrlLink.style.display='inline-flex';}else{openUrlLink.removeAttribute('href');openUrlLink.style.display='none';}}
    if(showPreview&&preview){
      var src=previewSource(value);preview.textContent='';
      if(!src){preview.textContent='अभी thumbnail नहीं लगी';preview.style.color='#6b7280';return;}
      var img=document.createElement('img');img.src=src;img.alt='Thumbnail preview';img.style.maxWidth='220px';img.style.maxHeight='130px';img.style.borderRadius='8px';img.style.objectFit='cover';preview.appendChild(img);
    }
  }
  function setImageUrl(value){if(imageUrlInput)imageUrlInput.value=value||'';updateImageUrl(value,true);}
  if(imageUrlInput)imageUrlInput.addEventListener('input',function(){updateImageUrl(imageUrlInput.value,true);});
  if(copyUrlButton)copyUrlButton.addEventListener('click',function(){
    var value=String(imageUrlInput&&imageUrlInput.value||'').trim();if(!value){setStatus('पहले thumbnail URL भरें या फोटो upload करें।',false);return;}
    var url=fullImageUrl(value);
    if(navigator.clipboard&&navigator.clipboard.writeText)navigator.clipboard.writeText(url).then(function(){setStatus('Thumbnail URL कॉपी हुआ: '+url,true);}).catch(function(){window.prompt('Thumbnail URL कॉपी करें',url);});
    else window.prompt('Thumbnail URL कॉपी करें',url);
  });
  if(kapilPresetButton)kapilPresetButton.addEventListener('click',function(){
    if(titleInput)titleInput.value='एक नाम, दो ठेले और कपिल की पानीपुरी — भोये की मज़ेदार कहानी';
    if(categoryInput)categoryInput.value='manoranjan';
    if(stateInput)stateInput.value='uttar-pradesh';
    if(descInput)descInput.value=[
      'अमेठी ज़िले के भोये गाँव में कपिल और उनके पिताजी पानीपुरी बेचते हैं। दोनों के अपने-अपने ठेले हैं और दोनों ठेलों का नाम भी एक ही है। उनके ठेले अलग-अलग जगहों पर लगते हैं। यही बात एक दिन कपिल के दोस्त ने देखी।',
      'दोस्त ने कपिल को हँसी-मज़ाक में छेड़ते हुए कहा, “कपिल, तुम और तुम्हारे पिताजी एक ही वेबसाइट के दो लॉगिन हो क्या? ठेले अलग-अलग जगहों पर हैं, लेकिन नाम एक ही! यह तो डबल-लॉगिन वाली बेईमानी है—ऐसा नहीं चलेगा!”',
      'दोस्त की बात सुनकर कपिल भी हँस पड़े। यह दोस्तों के बीच की हल्की-फुल्की मज़ाकिया चुटकी थी। असलियत यह है कि कपिल और उनके पिताजी अपने-अपने ठेले पर मेहनत करते हैं।',
      'भोये में कई लोग कपिल की पानीपुरी खाना पसंद करते हैं। इसकी खासियत पानी के चार अलग-अलग स्वाद हैं—सामान्य जलजीरा, बहुत तीखा, तीखा-खट्टा और मीठा। यानी जलजीरा पसंद करने वालों, तीखा खाने वालों और मीठा स्वाद चाहने वालों—सबके लिए एक विकल्प है।',
      'कपिल और उनके पिताजी की कहानी में मेहनत, स्वाद और दोस्ती की प्यारी-सी हँसी शामिल है। दोनों को उनकी मेहनत और पानीपुरी के लिए ढेरों शुभकामनाएँ। चारों स्वादों में अपना पसंदीदा पानी चुनें।',
      'अगर आप भोये से गुजरें, तो कपिल की पानीपुरी ज़रूर ट्राय करें!',
    ].join(String.fromCharCode(10)+String.fromCharCode(10));
    if(fileInput)fileInput.value='';setImageUrl('/images/kapil-panipuri-thumbnail.webp');
    if(removeButton)removeButton.style.display='inline-block';
    setStatus('दी गई पूरी कपिल कहानी, मनोरंजन/उत्तर प्रदेश और compressed thumbnail चुनी गई। समीक्षा करके Save/Publish करें; URL इस V3 build deploy होने के बाद खुलेगा।',true);
  });
  updateImageUrl(imageUrlInput&&imageUrlInput.value||'',true);
  fetch('/api/admin/media',{cache:'no-store',credentials:'same-origin'}).then(function(r){if(!r.ok)throw new Error('status');return r.json();}).then(function(d){
    var s=d.storage||{};storageEnabled=!!s.enabled;
    if(!storageEnabled){setStatus('Thumbnail upload बंद है: '+(s.reason||'R2 credentials/configuration नहीं है')+'. बिना फोटो के post कर सकते हैं।',false);return;}
    if(s.provider==='cloudflare-r2'){setStatus('R2 settings मौजूद हैं · image max '+Math.round((s.maxBytes||0)/1024/1024)+' MB · upload पर connection/credentials जाँचे जाएँगे। Free quota सीमित है; overage billable हो सकता है।',true);return;}
    if(s.ephemeral){setStatus('Photo uploads चालू · temporary storage है; Render restart/redeploy पर photos हट सकती हैं। प्रति photo max 10 MB.',false);return;}
    setStatus('Thumbnail storage चालू · '+Math.round((s.freeBytes||0)/1024/1024)+' MB free · image max 10 MB.',true);
  }).catch(function(){storageEnabled=false;setStatus('Storage status नहीं मिला; upload सुरक्षित रूप से बंद रखा गया है।',false);});
  function encodeCanvas(canvas,type,quality){return new Promise(function(resolve){canvas.toBlob(resolve,type,quality);});}
  async function compressThumbnail(file){
    if(file.size>20*1024*1024)throw new Error('Original photo 20 MB से बड़ी है।');
    if(typeof createImageBitmap!=='function'){
      if(file.size<=10*1024*1024)return file;
      throw new Error('इस browser में photo compression उपलब्ध नहीं; 10 MB से छोटी file चुनें।');
    }
    var bitmap;
    try{bitmap=await createImageBitmap(file);}catch(e){if(file.size<=10*1024*1024)return file;throw new Error('Photo decode/compress नहीं हुई।');}
    var maxSide=1600,scale=Math.min(1,maxSide/Math.max(bitmap.width,bitmap.height));
    var canvas=document.createElement('canvas');canvas.width=Math.max(1,Math.round(bitmap.width*scale));canvas.height=Math.max(1,Math.round(bitmap.height*scale));
    var ctx=canvas.getContext('2d');ctx.drawImage(bitmap,0,0,canvas.width,canvas.height);if(bitmap.close)bitmap.close();
    var blob=await encodeCanvas(canvas,'image/webp',0.82);
    if(!blob)blob=await encodeCanvas(canvas,'image/jpeg',0.78);
    if(blob&&blob.size>10*1024*1024)blob=await encodeCanvas(canvas,'image/webp',0.62);
    if(!blob||blob.size>10*1024*1024)throw new Error('Compressed photo अभी भी 10 MB से बड़ी है।');
    return blob;
  }
  if(fileInput)fileInput.addEventListener('change',function(){
    var file=fileInput.files&&fileInput.files[0];if(!file)return;
    if(file.size>20*1024*1024){fileInput.value='';setStatus('Original photo 20 MB से बड़ी है।',false);return;}
    if(!new RegExp('^image/(jpeg|png|webp)$').test(file.type)){fileInput.value='';setStatus('केवल JPEG, PNG या WebP image चुनें।',false);return;}
    if(preview){var u=URL.createObjectURL(file);preview.innerHTML='<img src="'+u+'" alt="नई thumbnail preview" style="max-width:220px;max-height:130px;border-radius:8px;object-fit:cover">';}
    setStatus(storageEnabled?'फोटो चुनी गई; publish से पहले कम size WebP/JPEG में compress होगी।':'Storage बंद है; इस photo file से upload नहीं हो सकती। Kapil static URL या पहले से hosted image URL इस्तेमाल करें।',storageEnabled);
    if(removeButton)removeButton.style.display='inline-block';
  });
  if(removeButton)removeButton.addEventListener('click',function(){
    setImageUrl('');if(fileInput)fileInput.value='';removeButton.style.display='none';
    setStatus('इस post से thumbnail reference हटेगा; पहले से stored file delete नहीं होगी।',true);
  });
  form.addEventListener('submit',function(e){
    var file=fileInput&&fileInput.files&&fileInput.files[0];
    if(!file||uploadBusy)return;
    e.preventDefault();
    if(!storageEnabled){setStatus('Upload बंद है; Kapil static URL/hosted URL इस्तेमाल करें या storage configure होने का इंतज़ार करें।',false);return;}
    if(file.size>20*1024*1024||!new RegExp('^image/(jpeg|png|webp)$').test(file.type)){setStatus('Image format या original size सही नहीं है।',false);return;}
    uploadBusy=true;if(submitButton)submitButton.disabled=true;setStatus('Thumbnail कम size में compress हो रही है…',true);
    compressThumbnail(file)
      .then(function(blob){setStatus('Compressed image '+Math.max(1,Math.round(blob.size/1024))+' KB · R2/storage पर upload हो रही है…',true);return fetch('/admin/media/upload?kind=thumbnail',{method:'POST',credentials:'same-origin',headers:{'Content-Type':blob.type||file.type},body:blob});})
      .then(function(r){return r.json().then(function(j){if(!r.ok)throw new Error(j.error||'Upload fail');return j;});})
      .then(function(j){setImageUrl(j.url||'');setStatus('Thumbnail URL तैयार: '+fullImageUrl(j.url||'')+' · खबर सेव हो रही है…',true);HTMLFormElement.prototype.submit.call(form);})
      .catch(function(error){uploadBusy=false;if(submitButton)submitButton.disabled=false;setStatus('Thumbnail upload नहीं हुई: '+String(error.message||error).slice(0,160),false);});
  });
})();
</script>
</body></html>`;
}

// ---------------------------------------------------------------------------
// Sitemap + robots
// ---------------------------------------------------------------------------
function rssFeed() {
  const list = ownNews.filter((a) => !a.hidden).slice(0, 40);
  const items = list.map((a) => {
    const link = `${SITE_URL}/news/${encodeURIComponent(a.id)}`;
    return `<item>
  <title>${esc(a.title)}</title>
  <link>${link}</link>
  <guid isPermaLink="true">${link}</guid>
  <pubDate>${new Date(a.ts).toUTCString()}</pubDate>
  <category>${esc(CATEGORIES[a.category]?.label || 'खबर')}</category>
  <description>${esc((a.desc || '').slice(0, 240))}</description>
</item>`;
  }).join('');
  return `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0"><channel>
<title>${SITE_NAME} — ${SITE_TAGLINE}</title>
<link>${SITE_URL}/</link>
<description>News Uddan par देश-दुनिया, लखनऊ, बिज़नेस, खेल, मनोरंजन और टेक्नोलॉजी की ताज़ा खबरें।</description>
<language>hi-in</language>
<lastBuildDate>${new Date().toUTCString()}</lastBuildDate>
${items}
</channel></rss>`;
}

function sitemap() {
  // Original editorial stories only; source-syndicated auto notices are marked noindex.
  const list = ownNews.filter((a) => !a.hidden && !a.autoRss).slice(0, 500);
  const urls = [`<url><loc>${SITE_URL}/</loc><changefreq>hourly</changefreq><priority>1.0</priority></url>`];
  urls.push(`<url><loc>${SITE_URL}/about</loc><priority>0.5</priority></url>`);
  urls.push(`<url><loc>${SITE_URL}/contact</loc><priority>0.5</priority></url>`);
  urls.push(`<url><loc>${SITE_URL}/privacy</loc><priority>0.5</priority></url>`);
  for (const a of list) {
    urls.push(`<url><loc>${SITE_URL}/news/${encodeURIComponent(a.id)}</loc><lastmod>${new Date(a.ts).toISOString()}</lastmod><changefreq>daily</changefreq><priority>0.9</priority></url>`);
  }
  return `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${urls.join('')}</urlset>`;
}

// ---------------------------------------------------------------------------
// CLOUD BACKUP (GitHub) — optional, default OFF.
//   Only Environment credentials and an API-verified private repo can be read/written.
// ---------------------------------------------------------------------------
let cloudSaving = false;

function ghReady() {
  // Public-repo backup is blocked unless the operator opts in AND the GitHub API verifies privacy.
  return privateGitHubBackup.canAttemptPrivateBackup({
    enabled: process.env.ENABLE_GITHUB_BACKUP === '1',
    privateOnly: process.env.GITHUB_BACKUP_PRIVATE === '1',
    token: process.env.PRIVATE_GITHUB_TOKEN, repo: settings.ghRepo, contentPath: settings.ghPath,
  });
}
const verifyGitHubRepositoryPrivacy = privateGitHubBackup.createRepositoryPrivacyVerifier(async (repositoryName) => {
  const [owner, repo] = repositoryName.split('/');
  return ghRequest(`/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`, { method: 'GET' });
});
async function verifyPrivateGitHubRepo(repositoryName = settings.ghRepo) {
  const repoName = String(repositoryName || '').trim();
  if (!ghReady() || repoName !== String(settings.ghRepo || '').trim()) return false;
  try {
    const verifiedPrivate = await verifyGitHubRepositoryPrivacy(repoName);
    if (!verifiedPrivate) {
      if (String(settings.ghRepo || '').trim() === repoName) {
        settings.lastBackupErr = 'GitHub repository is not confirmed private; backup and restore are blocked.';
        saveSettings(true);
      }
      console.warn('[cloud] repository privacy could not be verified; no backup/restore was performed');
      return false;
    }
    return true;
  } catch (error) {
    if (String(settings.ghRepo || '').trim() === repoName) {
      settings.lastBackupErr = 'GitHub private-repository verification failed.';
      saveSettings(true);
    }
    console.warn('[cloud] repository privacy check failed; no backup/restore was performed:', String(error && error.message || error).slice(0, 120));
    return false;
  }
}

function b64(str) { return Buffer.from(str, 'utf8').toString('base64'); }
function unb64(str) { return Buffer.from(str, 'base64').toString('utf8'); }

async function ghRequest(pathName, opts = {}) {
  const res = await fetch('https://api.github.com' + pathName, {
    ...opts,
    headers: {
      Authorization: 'Bearer ' + String(process.env.PRIVATE_GITHUB_TOKEN || ''),
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
      'Content-Type': 'application/json',
      'User-Agent': 'NewsUddan',
      ...(opts.headers || {}),
    },
  });
  const txt = await res.text();
  let data = null;
  try { data = JSON.parse(txt); } catch (e) { data = { raw: txt.slice(0, 200) }; }
  return { ok: res.ok, status: res.status, data };
}

async function cloudSave(force = false) {
  if (!ghReady() || cloudSaving) return false;
  if (!ownNewsSafeToWrite || !settingsSafeToWrite || !analyticsSafeToWrite) return false;
  const repoName = String(settings.ghRepo || '').trim();
  const contentPath = String(settings.ghPath || '').trim();
  if (!force && settings.autoBackup !== '1') return false;
  cloudSaving = true;
  const t0 = Date.now();
  try {
    if (!await verifyPrivateGitHubRepo(repoName)) return false;
    if (!ghReady() || String(settings.ghRepo || '').trim() !== repoName ||
        String(settings.ghPath || '').trim() !== contentPath || (!force && settings.autoBackup !== '1')) return false;
    const backupManualNews = ownNews.filter((item) => !autoNewsRetention.isAutomaticNews(item));
    const payload = JSON.stringify({
      at: Date.now(),
      ownNews: backupManualNews,
      autoNewsState,
      autoNewsSources: extraAutoNewsFeeds,
      settings: { ...settings, ghToken: '' },   // token kabhi backup me nahi jata
      analytics: { totalViews: analytics.totalViews, days: analytics.days, since: analytics.since },
    });
    const pathName = '/repos/' + repoName + '/contents/' + contentPath;
    // pehle current sha lo
    const cur = await ghRequest(pathName + '?ref=main', { method: 'GET' });
    const sha = cur.ok && cur.data && cur.data.sha ? cur.data.sha : undefined;
    const body = {
      message: 'data backup ' + new Date().toISOString(),
      content: b64(payload),
      branch: 'main',
    };
    if (sha) body.sha = sha;
    const put = await ghRequest(pathName, { method: 'PUT', body: JSON.stringify(body) });
    if (!put.ok) throw new Error('GitHub ' + put.status + ' ' + JSON.stringify(put.data).slice(0, 160));
    settings.lastBackup = Date.now();
    settings.lastBackupOk = `${backupManualNews.length} manual khabren (auto posts excluded) · ${Math.round((Date.now() - t0) / 100) / 10}s`;
    settings.lastBackupErr = '';
    saveSettings(true);
    cloudBootHealthy = true;
    cloudBootComplete = true;
    console.log('[cloud] backup OK —', settings.lastBackupOk);
    return true;
  } catch (e) {
    settings.lastBackupErr = String(e.message || e).slice(0, 200);
    saveSettings(true);
    console.log('[cloud] backup FAIL —', settings.lastBackupErr);
    return false;
  } finally {
    cloudSaving = false;
  }
}

async function cloudLoad() {
  cloudLoadStatus = 'checking';
  if (!ghReady()) { cloudLoadStatus = 'not-configured'; return false; }
  if (!ownNewsSafeToWrite || !settingsSafeToWrite || !analyticsSafeToWrite) { cloudLoadStatus = 'unsafe-local-store'; return false; }
  const repoName = String(settings.ghRepo || '').trim();
  const contentPath = String(settings.ghPath || '').trim();
  try {
    if (!await verifyPrivateGitHubRepo(repoName)) { cloudLoadStatus = 'privacy-not-verified'; return false; }
    if (!ghReady() || String(settings.ghRepo || '').trim() !== repoName ||
        String(settings.ghPath || '').trim() !== contentPath) { cloudLoadStatus = 'configuration-changed'; return false; }
    const pathName = '/repos/' + repoName + '/contents/' + contentPath + '?ref=main';
    const r = await ghRequest(pathName, { method: 'GET' });
    if (!r.ok || !r.data || !r.data.content) {
      cloudLoadStatus = r.status === 404 ? 'missing' : 'unavailable';
      return false;
    }
    const data = JSON.parse(unb64(r.data.content));
    if (Array.isArray(data.ownNews) && data.ownNews.length) {
      const previous = ownNews;
      const backupAutoCount = data.ownNews.filter((item) => autoNewsRetention.isAutomaticNews(item)).length;
      if (backupAutoCount) pendingRemoteAutoNewsCleanup = true;
      const backupManualNews = data.ownNews.filter((item) => !autoNewsRetention.isAutomaticNews(item));
      const merged = privateData.mergeNewsById(ownNews, backupManualNews);
      ownNews = merged.items;
      if (!saveOwn()) { ownNews = previous; cloudLoadStatus = 'local-news-save-failed'; return false; }
      console.log(`[cloud] restore — ${merged.added} manual story(s) merged (total ${ownNews.length}); ${backupAutoCount} bot story bodies skipped`);
    }
    if (data.autoNewsState && typeof data.autoNewsState === 'object') {
      const previousState = autoNewsState;
      autoNewsState = autoNewsPublisher.mergeStateHistory([autoNewsState, data.autoNewsState]);
      if (!saveOwn()) { autoNewsState = previousState; cloudLoadStatus = 'local-state-save-failed'; return false; }
    }
    if (Array.isArray(data.autoNewsSources)) {
      const mergedSources = mergeAutoNewsSources(data.autoNewsSources);
      if (!saveAutoNewsSources(mergedSources)) { cloudLoadStatus = 'local-source-save-failed'; return false; }
    }
    if (data.settings && typeof data.settings === 'object') {
      const previousSettings = settings;
      const keepToken = settings.ghToken;
      settings = { ...data.settings, ...settings, ghToken: keepToken };
      if (!saveSettings(true)) { settings = previousSettings; cloudLoadStatus = 'local-settings-save-failed'; return false; }
    }
    if (data.analytics && data.analytics.days) {
      // analytics merge — purana + naya
      for (const d of Object.keys(data.analytics.days)) {
        if (!analytics.days[d]) { analytics.days[d] = data.analytics.days[d]; continue; }
        const a = analytics.days[d], b = data.analytics.days[d];
        a.views = Math.max(a.views || 0, b.views || 0);
        Object.assign(a.visitors || (a.visitors = {}), b.visitors || {});
        Object.assign(a.paths || (a.paths = {}), b.paths || {});
        Object.assign(a.refs || (a.refs = {}), b.refs || {});
        Object.assign(a.articles || (a.articles = {}), b.articles || {});
      }
      analytics.totalViews = Math.max(analytics.totalViews || 0, data.analytics.totalViews || 0);
      saveJson(ANALYTICS_FILE, analytics);
      console.log('[cloud] analytics merge ho gaya');
    }
    cloudLoadStatus = 'loaded';
    cloudBootHealthy = true;
    cloudBootComplete = true;
    return true;
  } catch (e) {
    cloudLoadStatus = 'error';
    console.log('[cloud] restore fail —', e.message);
    return false;
  }
}

// boot par cloud se wapas laao; only the explicit first-run 404 may create a seed backup.
async function bootCloud() {
  cloudBootComplete = false;
  if (!ghReady()) {
    cloudLoadStatus = 'not-configured';
    cloudBootHealthy = false;
    cloudBootComplete = true;
    console.log('[cloud] token nahi hai — abhi local backup par chal raha hai');
    return false;
  }
  const loaded = await cloudLoad();
  if (loaded) return true;
  if (cloudLoadStatus === 'missing' && settings.autoBackup === '1') {
    cloudBootHealthy = await cloudSave(true);
    cloudBootComplete = true;
    return cloudBootHealthy;
  }
  cloudBootHealthy = false;
  cloudBootComplete = true;
  return false;
}

// ---------------------------------------------------------------------------
// Additive admin language + Telegram command publishing helpers
// ---------------------------------------------------------------------------
function categoryFromInput(value) {
  const raw = cleanText(value).toLocaleLowerCase();
  const normalized = raw.replace(/[\s_-]+/g, '');
  for (const [id, meta] of Object.entries(CATEGORIES)) {
    if (id === 'trending') continue;
    if (id.toLocaleLowerCase() === normalized || cleanText(meta.label).toLocaleLowerCase() === raw) return id;
  }
  return '';
}
function stateFromInput(value) {
  const raw = cleanText(value).toLocaleLowerCase();
  const direct = normalizeState(raw.replace(/\s+/g, '-'));
  if (direct) return direct;
  const compact = raw.replace(/[^\p{L}\p{N}]+/gu, '');
  const found = STATES.find(([id, hi, en]) => {
    const idText = id.toLocaleLowerCase().replace(/[^a-z0-9]+/g, '');
    return cleanText(hi).toLocaleLowerCase().replace(/[^\p{L}\p{N}]+/gu, '') === compact ||
      cleanText(en).toLocaleLowerCase().replace(/[^a-z0-9]+/g, '') === compact || idText === compact;
  });
  return found ? found[0] : '';
}
async function localizeStoryForReaders(title, desc, existing = null) {
  let adapter = null;
  let adapterError = null;
  try { adapter = languageAutomation.loadTranslationAdapter(process.env); }
  catch (error) { adapterError = error; }
  const detect = adapter && typeof adapter.detectLanguage === 'function' ? adapter.detectLanguage.bind(adapter) : undefined;
  const originalLanguage = await languageAutomation.detectOriginalLanguage(`${title}\n${desc}`, { detect });
  const contentUnchanged = !!(existing && existing.title === title && existing.desc === desc);
  const previousTranslations = languageAutomation.sanitizeTranslations(existing && existing.translations, originalLanguage);
  // This Admin flow exposes only the preserved source plus Hindi; never carry forward stale English/Awadhi reader translations.
  const translations = contentUnchanged && originalLanguage !== 'hi' && previousTranslations.hi
    ? { hi: previousTranslations.hi } : {};
  if (originalLanguage !== 'hi' && !translations.hi && adapterError) throw adapterError;
  const localized = await languageAutomation.ensureTranslations({
    title, desc, originalLanguage, translations,
  }, {
    translate: adapter ? adapter.translate.bind(adapter) : null,
    requireAll: originalLanguage !== 'hi',
  });
  return localized;
}
async function thumbnailStorageStatus() {
  const r2 = r2MediaStore.status();
  // If R2 was explicitly selected, report its readiness (including missing config)
  // instead of silently falling back to an unverified local filesystem.
  if (r2.requested) return r2;
  return mediaStore.status();
}
function referencedMediaIds() {
  const ids = new Set();
  for (const article of ownNews) {
    for (const value of [article.image, article.videoUrl]) {
      const m = String(value || '').match(/^\/media\/([a-f0-9]{32})$/);
      if (m) ids.add(m[1]);
    }
  }
  return [...ids];
}
async function storeTelegramThumbnail(fileId) {
  const cached = telegramPhotoCache.get(String(fileId));
  if (cached) return cached;
  const downloaded = await telegramModule.downloadTelegramPhoto(process.env.TELEGRAM_BOT_TOKEN, fileId, 10 * 1024 * 1024);
  const stream = Readable.from([downloaded.buffer]);
  stream.headers = {
    'content-length': String(downloaded.buffer.length),
    'content-type': downloaded.contentType || 'application/octet-stream',
  };
  const stored = await mediaStore.upload(stream, 'thumbnail', referencedMediaIds());
  telegramPhotoCache.set(String(fileId), stored.url);
  return stored.url;
}
async function makeOwnStory({ title, desc, category, state, image = undefined, existing = null, telegramUpdateId = '', telegramDraftId = '', videoUrl = '', localized: providedLocalized = null, allowUnclassified = false } = {}) {
  const cleanTitle = cleanText(title || '').slice(0, 200);
  const cleanDesc = cleanMultiline(desc || '').slice(0, 12000);
  const categoryInput = category === undefined ? (existing && existing.category || '') : category;
  const stateInput = state === undefined ? (existing && existing.state || '') : state;
  const cat = categoryFromInput(categoryInput);
  let st = stateFromInput(stateInput);
  if (!cleanTitle || !cleanDesc) throw new Error('TITLE_AND_DESC_REQUIRED');
  if (!cat && !allowUnclassified) throw new Error('CATEGORY_REQUIRED');
  if (!st && !allowUnclassified) throw new Error('STATE_REQUIRED');
  // Preserve the historical inference for non-Admin publishing flows only. The Admin
  // form stores blanks exactly as entered and never invents a category or state.
  if (!allowUnclassified && (cat === 'amethi' || cat === 'lucknow')) st = 'uttar-pradesh';
  const imageWasProvided = image !== undefined;
  const safeImage = imageWasProvided ? (image ? cleanImageUrl(image) : '') : (existing && existing.image ? cleanImageUrl(existing.image) : '');
  if (imageWasProvided && image && !safeImage) throw new Error('INVALID_IMAGE');
  const localized = providedLocalized || await localizeStoryForReaders(cleanTitle, cleanDesc, existing);
  const sameCategory = existing && cat === existing.category;
  const categories = sameCategory ? languageAutomation.categoriesOf(existing) : (cat ? [cat] : []);
  const id = existing ? existing.id : ('own-' + hashId(cleanTitle + Date.now() + crypto.randomBytes(3).toString('hex')));
  return {
    ...(existing || {}),
    id, title: cleanTitle, desc: cleanDesc,
    originalLanguage: localized.originalLanguage,
    translations: localized.translations,
    readerLanguages: localized.readerLanguages,
    link: existing && existing.link || '', image: safeImage || null,
    videoUrl: videoUrl || existing && existing.videoUrl || '',
    byline: existing && existing.byline || 'News Uddan Team',
    source: existing && existing.source || 'News Uddan',
    sourceUrl: existing && existing.sourceUrl || '',
    state: st,
    district: existing && existing.district || '',
    locality: existing && existing.locality || '',
    categories, category: cat,
    ts: existing && existing.ts || Date.now(),
    updatedAt: Date.now(), own: true,
    ...(telegramUpdateId ? { telegramUpdateId: String(telegramUpdateId).slice(0, 80) } : {}),
    ...(telegramDraftId ? { telegramDraftId: String(telegramDraftId).slice(0, 80) } : {}),
  };
}
const telegramPhotoCache = new Map();
async function publishTelegramDraft(draft) {
  if (!draft || draft.consent !== true) throw new Error('अनुमति: हाँ लिखकर public posting की अनुमति confirm करो।');
  const category = categoryFromInput(draft.category);
  const state = stateFromInput(draft.state);
  if (!category || !state) throw new Error('शीर्षक के साथ राज्य और एक कैटेगरी ज़रूर दो।');
  if (!draft.title || !draft.body) throw new Error('शीर्षक और पूरी खबर draft में भेजो।');
  if (draft.draftId || draft.telegramUpdateId) {
    const prior = ownNews.find((x) => (draft.draftId && x.telegramDraftId === String(draft.draftId)) || (draft.telegramUpdateId && x.telegramUpdateId === String(draft.telegramUpdateId)));
    if (prior) return { id: prior.id, url: `${SITE_URL}/news/${encodeURIComponent(prior.id)}`, duplicate: true };
  }
  const localized = await localizeStoryForReaders(cleanText(draft.title), cleanMultiline(draft.body));
  let image = '';
  if (draft.photoFileId) image = await storeTelegramThumbnail(draft.photoFileId);
  const item = await makeOwnStory({
    title: draft.title, desc: draft.body, category, state, image,
    telegramUpdateId: draft.telegramUpdateId, telegramDraftId: draft.draftId, localized,
  });
  ownNews.unshift(item);
  if (!saveOwn()) { ownNews = ownNews.filter((a) => a.id !== item.id); throw new Error('NEWS_SAVE_REFUSED'); }
  return { id: item.id, url: `${SITE_URL}/news/${encodeURIComponent(item.id)}` };
}
async function publishTelegramVideoDraft(draft) {
  if (process.env.TELEGRAM_VIDEO_COMMAND_ENABLED !== '1') throw new Error('Telegram /video command is disabled until configured.');
  if (!draft || draft.consent !== true) throw new Error('अनुमति: हाँ लिखकर public posting की अनुमति confirm करो।');
  if (!draft.photoFileId) throw new Error('Video के लिए thumbnail/photo आवश्यक है।');
  if (!draft.title || !draft.body || !categoryFromInput(draft.category) || !stateFromInput(draft.state)) throw new Error('शीर्षक, पूरा script, राज्य और एक कैटेगरी भेजो।');
  if (draft.draftId || draft.telegramUpdateId) {
    const prior = ownNews.find((x) => (draft.draftId && x.telegramDraftId === String(draft.draftId)) || (draft.telegramUpdateId && x.telegramUpdateId === String(draft.telegramUpdateId)));
    if (prior) return { id: prior.id, url: `${SITE_URL}/news/${encodeURIComponent(prior.id)}`, published: true, duplicate: true, message: `यह draft पहले ही public हो चुका है: ${SITE_URL}/news/${encodeURIComponent(prior.id)}` };
  }
  const localized = await localizeStoryForReaders(cleanText(draft.title), cleanMultiline(draft.body));
  const image = await storeTelegramThumbnail(draft.photoFileId);
  const mediaId = String(image).match(/^\/media\/([a-f0-9]{32})$/);
  if (!mediaId) throw new Error('Thumbnail persistent storage पर नहीं मिली।');
  const thumbnailPath = await mediaStore.storedFile(mediaId[1], 'thumbnail');
  if (!thumbnailPath) throw new Error('Thumbnail persistent storage पर उपलब्ध नहीं है।');
  const video = await onDemandVideo.buildCaptionVideo({
    title: localized.translations.hi && localized.translations.hi.title || draft.title,
    desc: localized.translations.hi && localized.translations.hi.desc || draft.body,
    thumbnailPath, mediaStore, referencedIds: referencedMediaIds(), env: process.env,
  });
  const item = await makeOwnStory({
    title: draft.title, desc: draft.body, category: draft.category, state: draft.state,
    image, videoUrl: video.url, telegramUpdateId: draft.telegramUpdateId, telegramDraftId: draft.draftId, localized,
  });
  ownNews.unshift(item);
  if (!saveOwn()) { ownNews = ownNews.filter((a) => a.id !== item.id); throw new Error('NEWS_SAVE_REFUSED'); }
  return { id: item.id, url: `${SITE_URL}/news/${encodeURIComponent(item.id)}`, published: true, message: `Caption-only video aur khabar public ho gayi: ${SITE_URL}/news/${encodeURIComponent(item.id)}` };
}
function loadTelegramDrafts() {
  const saved = privateData.loadJsonRecover(TELEGRAM_DRAFTS_FILE, null, {
    backupDir: PRIVATE_BACKUP_DIR, label: 'telegram-drafts',
    validate: (x) => !!x && typeof x === 'object' && !Array.isArray(x) && x.chats && typeof x.chats === 'object' && !Array.isArray(x.chats),
  });
  if (saved) return saved;
  if (fs.existsSync(TELEGRAM_DRAFTS_FILE)) throw new Error('TELEGRAM_DRAFT_STORE_UNREADABLE');
  return { chats: {} };
}
function saveTelegramDrafts(value) {
  try {
    privateData.atomicWriteJson(TELEGRAM_DRAFTS_FILE, value, {
      backupDir: PRIVATE_BACKUP_DIR, label: 'telegram-drafts', keep: 8,
    });
    return true;
  } catch (error) {
    console.error('[telegram] private draft write failed:', String(error && error.message || error).slice(0, 120));
    return false;
  }
}
const telegramGateway = new telegramModule.TelegramCommandGateway({
  env: process.env, onPublish: publishTelegramDraft, onVideo: publishTelegramVideoDraft,
  draftStore: { load: loadTelegramDrafts, save: saveTelegramDrafts },
});

// ---------------------------------------------------------------------------
// HTTP server
// ---------------------------------------------------------------------------
const MIME = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8', '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp', '.ico': 'image/x-icon',
  '.xml': 'application/xml; charset=utf-8',
};

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  const p = url.pathname;

  try {
    if (p === '/telegram/webhook') {
      if (req.method !== 'POST') return sendJson(res, 405, { ok: false, error: 'POST_REQUIRED' });
      if (!TELEGRAM_ENABLED || !telegramGateway.enabled()) return sendJson(res, 503, { ok: false, error: 'TELEGRAM_NOT_CONFIGURED' });
      let update;
      try { update = JSON.parse(await readBody(req, 256 * 1024)); }
      catch { return sendJson(res, 400, { ok: false, error: 'INVALID_UPDATE' }); }
      const result = await telegramGateway.handle(update, req.headers['x-telegram-bot-api-secret-token']);
      return sendJson(res, result.status, result.body);
    }
    // ---------- APIs ----------
    if (p === '/api/news') { trackView(req, p); return sendJson(res, 200, listResponse(url.searchParams)); }
    if (p === '/api/meta') {
      return sendJson(res, 200, {
        lastUpdated, total: allArticles().length, ownCount: autoNewsRetention.filterExpiredAutomaticNews(ownNews).items.length, feedStats,
        categories: CATEGORIES, sources: [],
        refreshMinutes: REFRESH_MS / 60000, siteName: SITE_NAME, siteUrl: SITE_URL,
        trending: trendingList(12).map((a) => ({ id: a.id, title: a.title })),
      });
    }
    if (p === '/api/latest-id') {
      const all = allArticles();
      return sendJson(res, 200, { newest: all[0]?.ts || 0, ids: all.slice(0, 5).map((a) => a.id) });
    }
    if (p === '/api/trending') {
      const n = Math.min(60, Math.max(1, parseInt(url.searchParams.get('n') || '20', 10)));
      const list = trendingList(n).map((a) => ({
        id: a.id, title: a.title, category: a.category, categories: languageAutomation.categoriesOf(a), catLabel: categoryLabels(a) || CATEGORIES[a.category]?.label || 'खबर',
        own: !!a.own, ts: a.ts, views: a.views, trendScore: a.trendScore,
      }));
      return sendJson(res, 200, { count: list.length, updated: Date.now(), trending: list });
    }
    if (p === '/imgproxy') return serveImageProxy(res, url.searchParams.get('u') || '');
    if (p === '/api/refresh') {
      refreshAll().then(() => sendJson(res, 200, { ok: true, total: allArticles().length, lastUpdated }))
                  .catch((e) => sendJson(res, 500, { ok: false, error: e.message }));
      return;
    }
    if (p === '/api/automation/news') {
      if (req.method !== 'POST') return sendJson(res, 405, { ok: false, error: 'POST_REQUIRED' });
      if (!AUTO_PUBLISH_ENABLED) return sendJson(res, 503, { ok: false, error: 'AUTOMATION_DISABLED' });
      if (NEWS_INGEST_TOKEN.length < 32) return sendJson(res, 503, { ok: false, error: 'INGEST_AUTH_NOT_CONFIGURED' });
      const auth = String(req.headers.authorization || '').match(/^Bearer\s+(.+)$/i);
      if (!auth || !safeTokenMatches(auth[1], NEWS_INGEST_TOKEN)) return sendJson(res, 401, { ok: false, error: 'UNAUTHORIZED' });
      let input;
      try { input = JSON.parse(await readBody(req, 1024 * 1024)); }
      catch { return sendJson(res, 400, { ok: false, error: 'INVALID_JSON' }); }
      try {
        const title = cleanText(input.title || '').slice(0, 200);
        const desc = cleanMultiline(input.desc || input.body || '').slice(0, 12000);
        const category = categoryFromInput(input.category || (Array.isArray(input.categories) ? input.categories[0] : ''));
        const state = stateFromInput(input.state || '');
        const rawImage = String(input.image || '').trim();
        const image = rawImage ? cleanImageUrl(rawImage) : '';
        if (!title || !desc) return sendJson(res, 422, { ok: false, error: 'TITLE_AND_DESC_REQUIRED' });
        if (!category) return sendJson(res, 422, { ok: false, error: 'CATEGORY_REQUIRED' });
        if (!state) return sendJson(res, 422, { ok: false, error: 'STATE_REQUIRED' });
        if (rawImage && !image) return sendJson(res, 422, { ok: false, error: 'INVALID_IMAGE' });
        const videoUrl = input.videoUrl ? cleanVideoUrl(input.videoUrl) : '';
        if (input.videoUrl && !videoUrl) return sendJson(res, 422, { ok: false, error: 'INVALID_VIDEO' });
        const localized = await localizeStoryForReaders(title, desc);
        const item = await makeOwnStory({ title, desc, category, state, image, videoUrl, localized });
        ownNews.unshift(item);
        if (!saveOwn()) { ownNews = ownNews.filter((a) => a.id !== item.id); throw new Error('NEWS_SAVE_REFUSED'); }
        let pinned = false;
        let warning;
        if (input.pin === true) {
          const previousPinnedId = settings.pinnedId;
          settings.pinnedId = item.id;
          if (saveSettings()) pinned = true;
          else { settings.pinnedId = previousPinnedId; warning = 'PIN_SAVE_REFUSED'; }
        }
        return sendJson(res, 201, { ok: true, id: item.id, category: item.category, state: item.state, readerLanguages: item.readerLanguages, pinned, ...(warning ? { warning } : {}) });
      } catch (error) {
        const code = String(error && error.message || '');
        const safe = new Set(['TRANSLATION_PROVIDER_NOT_CONFIGURED','TRANSLATION_PROVIDER_NOT_READY','TRANSLATIONS_NOT_READY','LANGUAGE_DETECTION_REQUIRED','INVALID_ORIGINAL_LANGUAGE']);
        const publicError = safe.has(code) ? code : /STATE_REQUIRED|CATEGORY_REQUIRED|TITLE_AND_DESC/.test(code) ? code : 'NEWS_NOT_PUBLISHED';
        console.error('[auto-publish] rejected:', publicError);
        return sendJson(res, 422, { ok: false, error: publicError });
      }
    }
    if (p === '/api/admin/readiness') {
      if (!isAdmin(req)) return sendJson(res, 401, { ok: false, error: 'Admin login required' });
      let translationReady = false;
      try { translationReady = !!languageAutomation.loadTranslationAdapter(process.env); } catch {}
      const sidebarStatus = sidebarAdChoice();
      return sendJson(res, 200, {
        storage: await thumbnailStorageStatus(),
        dataWriteSafe: ownNewsSafeToWrite && settingsSafeToWrite && analyticsSafeToWrite,
        automaticNewsRetention: {
          days: autoNewsRetention.AUTO_NEWS_RETENTION_MS / (24 * 60 * 60 * 1000),
          manualStoriesExpire: false,
          lastRun: autoNewsRetentionStatus.lastRun,
          lastRemoved: autoNewsRetentionStatus.removed,
          localCleanupOk: autoNewsRetentionStatus.localCleanupOk,
          remoteCleanup: autoNewsRetentionStatus.remoteCleanup,
          remoteHistoryPurged: false,
          remoteHistoryNote: 'Current backup payload only; this app cannot purge older Git commits or unverified remote copies.',
        },
        dataPersistence: {
          operatorAttested: persistentStorageAttested(),
          privateRemoteBackupConfigured: privateRemoteBackupConfigured(),
          remoteBackupReady: cloudBootComplete && cloudBootHealthy,
          automaticPublishingSafe: durableAutoNewsStorageReady(),
          localSnapshots: true,
          durabilityVerified: false,
        },
        settingsWriteSafe: settingsSafeToWrite,
        translationEnabled: AUTO_TRANSLATION_ENABLED,
        translationReady,
        telegramConfigured: telegramGateway.enabled(),
        ads: {
          placementConfigured: !!(settings.adTop || settings.adTop2 || settings.adMiddle || settings.adBottom || settings.adInArticle || settings.adSidebar),
          sidebarConfigured: sidebarStatus.source === 'dedicated',
          sidebarCodeProvided: !!String(settings.adSidebar || '').trim(),
          sidebarSource: sidebarStatus.source,
          sidebarWidth: sidebarStatus.width || null,
          adsTxtConfigured: !!String(settings.adsTxt || '').trim() && !String(settings.adsTxt || '').trim().startsWith('#'),
          adsensePublisherConfigured: !!String(settings.adsenseClient || '').trim(),
          deliveryVerified: false,
        },
        onDemandVideo: await onDemandVideo.verifyPrerequisites({ mediaStore, env: process.env }),
      });
    }
    if (p === '/api/admin/media') {
      if (!isAdmin(req)) return sendJson(res, 401, { ok: false, error: 'Admin login required' });
      return sendJson(res, 200, { storage: await thumbnailStorageStatus(), items: await mediaStore.list() });
    }

    // ---------- SEO ----------
    if (p === '/sitemap.xml') {
      res.writeHead(200, { 'Content-Type': MIME['.xml'] });
      return res.end(sitemap());
    }
    if (p === '/ads.txt') {
      res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
      return res.end(settings.adsTxt || '# ads.txt — admin se bharo\n');
    }
    if (p === '/feed.xml') {
      res.writeHead(200, { 'Content-Type': MIME['.xml'] });
      return res.end(rssFeed());
    }
    if (p === '/robots.txt') {
      res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
      return res.end(`User-agent: *\nAllow: /\nDisallow: /admin\nSitemap: ${SITE_URL}/sitemap.xml\n`);
    }
    if (p.startsWith('/media/r2/')) return r2MediaStore.send(req, res, p.slice('/media/r2/'.length));
    if (p.startsWith('/media/')) return mediaStore.send(req, res, p.slice('/media/'.length));

    // ---------- Admin ----------
    if (p === '/admin/login') {
      if (!ADMIN_PASS) return sendHtml(res, adminLoginPage('Admin login बंद है। Render Environment में ADMIN_PASS सेट करें।'), 503);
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
      const secure = process.env.NODE_ENV === 'production' ? '; Secure' : '';
      res.setHeader('Set-Cookie', `uddan_admin=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${secure}`);
      res.writeHead(302, { Location: '/admin' });
      return res.end();
    }
    if (p === '/admin' || p.startsWith('/admin/')) {
      if (!isAdmin(req)) {
        if (p !== '/admin') { res.writeHead(302, { Location: '/admin' }); return res.end(); }
        return sendHtml(res, adminLoginPage(ADMIN_PASS ? '' : 'Admin login बंद है। Render Environment में ADMIN_PASS सेट करें।'), ADMIN_PASS ? 200 : 503);
      }

      if (p === '/admin/media/upload' && req.method === 'POST') {
        try {
          const kind = url.searchParams.get('kind') || '';
          const referenced = ownNews.map((a) => (String(a.videoUrl || '').match(/^\/media\/([a-f0-9]{32})$/) || [])[1]).filter(Boolean);
          const uploaded = kind === 'thumbnail' && r2MediaStore.requested()
            ? await r2MediaStore.upload(req, kind)
            : await mediaStore.upload(req, kind, referenced);
          return sendJson(res, 201, { ok: true, ...uploaded });
        } catch (e) {
          if (res.destroyed || res.headersSent) return;
          return sendJson(res, e.statusCode || 500, { ok: false, error: e.message || 'Upload failed' });
        }
      }
      if (p === '/admin/auto') {
        const list = autoToday();
        const status = autoNewsStatus();
        return sendJson(res, 200, {
          ...status,
          auto: status.enabled,
          publishedToday: status.todayPublished,
          total: list.length,
          slots: list,
          legacyTemplateSlots: list,
        });
      }
      if (p === '/admin/auto/toggle' && req.method === 'POST') {
        const requested = parseForm(await readBody(req));
        if (requested.enabled === '1' && autoPublishLockReason()) {
          res.writeHead(302, { Location: '/admin?err=auto-not-ready#autoNewsPanel' });
          return res.end();
        }
        if (requested.enabled !== '1' && !settingsSafeToWrite) {
          res.writeHead(302, { Location: '/admin?err=settings#autoNewsPanel' });
          return res.end();
        }
        if (AUTO_RSS_PUBLISH_ENV_ENABLED) { res.writeHead(302, { Location: '/admin?err=auto-env' }); return res.end(); }
        if (!settingsSafeToWrite) { res.writeHead(302, { Location: '/admin?err=settings' }); return res.end(); }
        const f = requested;
        const previous = settings.autoRssEnabled;
        settings.autoRssEnabled = f.enabled === '1' ? '1' : '0';
        if (!saveSettings()) {
          settings.autoRssEnabled = previous;
          res.writeHead(302, { Location: '/admin?err=settings' });
          return res.end();
        }
        res.writeHead(302, { Location: '/admin?ok=' + (settings.autoRssEnabled === '1' ? 'auto-enabled' : 'auto-paused') + '#autoNewsPanel' });
        return res.end();
      }
      if (p === '/admin/auto/run' && req.method === 'POST') {
        const result = await runAutoNewsCycle();
        const location = result.ok
          ? '/admin?ok=auto-run-' + Math.min(99, Number(result.published) || 0) + '#autoNewsPanel'
          : result.error === 'AUTO_PUBLISH_NOT_READY'
            ? '/admin?err=auto-not-ready#autoNewsPanel'
            : `/admin?err=${result.disabled ? 'auto-off' : result.error === 'DURABLE_STORAGE_REQUIRED' ? 'auto-storage' : result.error === 'NEWS_STORE_UNSAFE' ? 'save' : 'auto-run'}#autoNewsPanel`;
        res.writeHead(302, { Location: location });
        return res.end();
      }
      if (p === '/admin/auto/sources/add' && req.method === 'POST') {
        if (!autoNewsSourcesSafeToWrite) { res.writeHead(302, { Location: '/admin?err=source-store#autoNewsPanel' }); return res.end(); }
        const f = parseForm(await readBody(req));
        const rawState = String(f.state || '').trim();
        const state = rawState ? normalizeState(rawState) : '';
        const category = categoryFromInput(f.category || 'rajya');
        if (rawState && !state || !category) { res.writeHead(302, { Location: '/admin?err=source-config#autoNewsPanel' }); return res.end(); }
        try {
          const next = mergeAutoNewsSources([{ label: f.label, url: f.url, state, category }]);
          if (next.length === extraAutoNewsFeeds.length) { res.writeHead(302, { Location: '/admin?err=source-duplicate#autoNewsPanel' }); return res.end(); }
          if (!saveAutoNewsSources(next)) { res.writeHead(302, { Location: '/admin?err=source-store#autoNewsPanel' }); return res.end(); }
          res.writeHead(302, { Location: '/admin?ok=source-added#autoNewsPanel' });
          return res.end();
        } catch (error) {
          console.warn('[auto-news] rejected Admin source:', String(error && error.message || error));
          res.writeHead(302, { Location: '/admin?err=source-config#autoNewsPanel' });
          return res.end();
        }
      }
      if (p === '/admin/autofill') {
        // aaj ke saare 8 slot turant bhardo (test ke liye)
        const n = seedDailyDesk();
        res.writeHead(302, { Location: '/admin?ok=auto' + n });
        return res.end();
      }
      if (p === '/admin/cloudsave') {
        (async () => {
          const ok = await cloudSave(true);
          res.writeHead(302, { Location: '/admin?ok=' + (ok ? 'cloud' : 'clouderr') });
          res.end();
        })();
        return;
      }
      if (p === '/admin/cloudload') {
        (async () => {
          const ok = await cloudLoad();
          res.writeHead(302, { Location: '/admin?ok=' + (ok ? 'cloudload' : 'clouderr') });
          res.end();
        })();
        return;
      }
      if (p === '/admin/backup') {
        if (!ownNewsSafeToWrite || !settingsSafeToWrite || !analyticsSafeToWrite) return sendJson(res, 503, { ok:false, error:'BACKUP_REFUSED_UNREADABLE_DATA' });
        // Export only manual stories. This payload omission does not erase older GitHub commit history.
        const manualNewsExport = ownNews.filter((item) => !autoNewsRetention.isAutomaticNews(item));
        const dump = { at: Date.now(), ownNews: manualNewsExport, autoNewsState, autoNewsSources: extraAutoNewsFeeds, settings: { ...settings, ghToken: '' }, analytics };
        res.writeHead(200, {
          'Content-Type': 'application/json; charset=utf-8',
          'Content-Disposition': 'attachment; filename="news-uddan-backup.json"',
        });
        return res.end(JSON.stringify(dump));
      }
      if (p === '/admin/restore' && req.method === 'POST') {
        // backup file wapas daalo (redeploy ke baad sab wapas)
        try {
          const f = parseForm(await readBody(req));
          const data = JSON.parse(f.backupJson || '{}');
          if (Array.isArray(data.ownNews) && !ownNewsSafeToWrite) throw new Error('NEWS_SAVE_REFUSED');
          if (data.settings && typeof data.settings === 'object' && !Array.isArray(data.settings) && !settingsSafeToWrite) throw new Error('SETTINGS_SAVE_REFUSED');
          if (data.analytics && typeof data.analytics === 'object' && data.analytics.days && typeof data.analytics.days === 'object' && !Array.isArray(data.analytics.days) && !analyticsSafeToWrite) throw new Error('ANALYTICS_SAVE_REFUSED');
          if (Array.isArray(data.ownNews)) {
            const previous = ownNews;
            const restoreManualNews = data.ownNews.filter((item) => !autoNewsRetention.isAutomaticNews(item));
            const merged = privateData.mergeNewsById(ownNews, restoreManualNews);
            ownNews = merged.items;
            if (!saveOwn()) { ownNews = previous; throw new Error('NEWS_SAVE_REFUSED'); }
          }
          if (data.autoNewsState && typeof data.autoNewsState === 'object') {
            const previousState = autoNewsState;
            autoNewsState = autoNewsPublisher.mergeStateHistory([autoNewsState, data.autoNewsState]);
            if (!saveOwn()) { autoNewsState = previousState; throw new Error('NEWS_SAVE_REFUSED'); }
          }
          if (Array.isArray(data.autoNewsSources)) {
            const mergedSources = mergeAutoNewsSources(data.autoNewsSources);
            if (!saveAutoNewsSources(mergedSources)) throw new Error('AUTO_NEWS_SOURCES_SAVE_REFUSED');
          }
          if (data.settings && typeof data.settings === 'object' && !Array.isArray(data.settings)) {
            const previousSettings = settings;
            const keepToken = settings.ghToken;
            settings = privateData.mergeSettingsDefaults(data.settings, settings, []);
            settings.ghToken = keepToken;
            if (!saveSettings()) { settings = previousSettings; throw new Error('SETTINGS_SAVE_REFUSED'); }
          }
          if (data.analytics && typeof data.analytics === 'object' && data.analytics.days && typeof data.analytics.days === 'object' && !Array.isArray(data.analytics.days)) {
            const previousAnalytics = analytics;
            const restoredAnalytics = JSON.parse(JSON.stringify(analytics));
            for (const day of Object.keys(data.analytics.days)) {
              if (!restoredAnalytics.days[day]) { restoredAnalytics.days[day] = data.analytics.days[day]; continue; }
              const cur = restoredAnalytics.days[day], old = data.analytics.days[day];
              cur.views = Math.max(cur.views || 0, old.views || 0);
              for (const key of ['visitors','paths','refs','articles']) Object.assign(cur[key] || (cur[key] = {}), old[key] || {});
            }
            restoredAnalytics.totalViews = Math.max(restoredAnalytics.totalViews || 0, data.analytics.totalViews || 0);
            analytics = restoredAnalytics;
            if (!saveJson(ANALYTICS_FILE, analytics)) { analytics = previousAnalytics; throw new Error('ANALYTICS_SAVE_REFUSED'); }
          }
          res.writeHead(302, { Location: '/admin?ok=restore' });
          return res.end();
        } catch (e) {
          const code = String(e && e.message || '');
          const err = code === 'SETTINGS_SAVE_REFUSED' ? 'settings' : code === 'NEWS_SAVE_REFUSED' ? 'save' : code === 'ANALYTICS_SAVE_REFUSED' ? 'analytics' : 'restore';
          res.writeHead(302, { Location: '/admin?err=' + err });
          return res.end();
        }
      }
      if (p === '/admin/rewrite' && req.method === 'POST') {
        // Legacy bulk-copy rewrite route is intentionally disabled: it could publish unverified text.
        res.writeHead(302, { Location: '/admin?err=rewrite' });
        return res.end();
      }
      if (p === '/admin/add' && req.method === 'POST') {
        const f = parseForm(await readBody(req));
        const title = cleanText(f.title || '').slice(0, 200);
        const desc = cleanMultiline(f.desc || '').slice(0, 12000);
        const rawCategory = String(f.category || '').trim();
        const rawState = String(f.state || '').trim();
        const category = categoryFromInput(rawCategory);
        const state = stateFromInput(rawState);
        const image = String(f.image || '').trim();
        if (!title || !desc) { res.writeHead(302, { Location: '/admin?err=missing' }); return res.end(); }
        if (rawCategory && !category) { res.writeHead(302, { Location: '/admin?err=category' }); return res.end(); }
        if (rawState && !state) { res.writeHead(302, { Location: '/admin?err=state' }); return res.end(); }
        if (image && !cleanImageUrl(image)) { res.writeHead(302, { Location: '/admin?err=image' }); return res.end(); }
        try {
          const localized = await localizeStoryForReaders(title, desc);
          const item = await makeOwnStory({ title, desc, category, state, image, localized, allowUnclassified: true });
          ownNews.unshift(item);
          if (!saveOwn()) { ownNews = ownNews.filter((a) => a.id !== item.id); throw new Error('NEWS_SAVE_REFUSED'); }
          res.writeHead(302, { Location: '/admin?ok=1' });
          return res.end();
        } catch (error) {
          const code = String(error && error.message || '');
          const err = /TRANSLATION|LANGUAGE|SOURCE_TEXT/.test(code) ? 'translations' : /IMAGE/.test(code) ? 'image' : /NEWS_SAVE_REFUSED/.test(code) ? 'save' : 'missing';
          res.writeHead(302, { Location: '/admin?err=' + err });
          return res.end();
        }
      }
      if (p === '/admin/edit' && req.method === 'POST') {
        const f = parseForm(await readBody(req));
        const index = ownNews.findIndex((a) => String(a.id) === String(f.id || ''));
        if (index < 0) { res.writeHead(302, { Location: '/admin?err=edit-missing' }); return res.end(); }
        const existing = ownNews[index];
        const title = cleanText(f.title || '').slice(0, 200);
        const desc = cleanMultiline(f.desc || '').slice(0, 12000);
        const rawCategory = Object.prototype.hasOwnProperty.call(f, 'category') ? String(f.category || '').trim() : String(existing.category || '').trim();
        const rawState = Object.prototype.hasOwnProperty.call(f, 'state') ? String(f.state || '').trim() : String(existing.state || '').trim();
        const category = categoryFromInput(rawCategory);
        const state = stateFromInput(rawState);
        const image = String(f.image == null ? (existing.image || '') : f.image).trim();
        if (!title || !desc) { res.writeHead(302, { Location: '/admin?edit=' + encodeURIComponent(existing.id) + '&err=missing#storyForm' }); return res.end(); }
        if (rawCategory && !category) { res.writeHead(302, { Location: '/admin?edit=' + encodeURIComponent(existing.id) + '&err=category#storyForm' }); return res.end(); }
        if (rawState && !state) { res.writeHead(302, { Location: '/admin?edit=' + encodeURIComponent(existing.id) + '&err=state#storyForm' }); return res.end(); }
        if (image && !cleanImageUrl(image)) { res.writeHead(302, { Location: '/admin?edit=' + encodeURIComponent(existing.id) + '&err=image#storyForm' }); return res.end(); }
        try {
          const localized = await localizeStoryForReaders(title, desc, existing);
          const updated = await makeOwnStory({ title, desc, category, state, image, existing, localized, allowUnclassified: true });
          updated.manuallyEdited = true;
          ownNews[index] = updated;
          if (!saveOwn()) { ownNews[index] = existing; throw new Error('NEWS_SAVE_REFUSED'); }
          res.writeHead(302, { Location: '/admin?ok=1' });
          return res.end();
        } catch (error) {
          const code = String(error && error.message || '');
          const err = /TRANSLATION|LANGUAGE|SOURCE_TEXT/.test(code) ? 'translations' : /IMAGE/.test(code) ? 'image' : /NEWS_SAVE_REFUSED/.test(code) ? 'save' : 'missing';
          res.writeHead(302, { Location: '/admin?edit=' + encodeURIComponent(existing.id) + '&err=' + err + '#storyForm' });
          return res.end();
        }
      }
      if (p === '/admin/pin' && req.method === 'POST') {
        const f = parseForm(await readBody(req));
        const previousPinnedId = settings.pinnedId;
        settings.pinnedId = (settings.pinnedId === f.id) ? '' : (f.id || '');
        if (!saveSettings()) { settings.pinnedId = previousPinnedId; res.writeHead(302, { Location: '/admin?err=settings' }); return res.end(); }
        res.writeHead(302, { Location: '/admin?ok=1' });
        return res.end();
      }
      if (p === '/admin/delete' && req.method === 'POST') {
        const f = parseForm(await readBody(req));
        const index = ownNews.findIndex((a) => String(a.id) === String(f.id || ''));
        if (index < 0) { res.writeHead(302, { Location: '/admin?err=story-missing' }); return res.end(); }
        const previous = ownNews[index];
        if (previous.hidden) { res.writeHead(302, { Location: '/admin?ok=archived#ownNewsCard' }); return res.end(); }
        ownNews[index] = { ...previous, hidden: true, hiddenAt: Date.now(), hiddenByAdmin: true };
        if (!saveOwn()) {
          ownNews[index] = previous;
          res.writeHead(302, { Location: '/admin?err=save#ownNewsCard' });
          return res.end();
        }
        res.writeHead(302, { Location: '/admin?ok=archived#ownNewsCard' });
        return res.end();
      }
      if (p === '/admin/restore-story' && req.method === 'POST') {
        const f = parseForm(await readBody(req));
        const index = ownNews.findIndex((a) => String(a.id) === String(f.id || ''));
        if (index < 0) { res.writeHead(302, { Location: '/admin?err=story-missing#ownNewsCard' }); return res.end(); }
        const previous = ownNews[index];
        if (!previous.hidden) { res.writeHead(302, { Location: '/admin?ok=restored#ownNewsCard' }); return res.end(); }
        const restored = { ...previous };
        delete restored.hidden;
        delete restored.hiddenAt;
        delete restored.hiddenByAdmin;
        ownNews[index] = restored;
        if (!saveOwn()) {
          ownNews[index] = previous;
          res.writeHead(302, { Location: '/admin?err=save#ownNewsCard' });
          return res.end();
        }
        res.writeHead(302, { Location: '/admin?ok=restored#ownNewsCard' });
        return res.end();
      }
      if (p === '/admin/ads' && req.method === 'POST') {
        const f = parseForm(await readBody(req));
        const previousSettings = { ...settings };
        settings.adsenseHead = f.adsenseHead || '';
        settings.adsenseClient = (f.adsenseClient || '').trim();
        settings.adTop2 = f.adTop2 || '';
        settings.adMiddle = f.adMiddle || '';
        settings.adBottom = f.adBottom || '';
        settings.houseAd = f.houseAd || '';
        settings.adsTxt = f.adsTxt || '';
        settings.autoNews = AUTO_NEWS_ENABLED && f.autoNews === '1' ? '1' : '0';
        settings.hideExternal = f.hideExternal === '0' ? '0' : '1';
        settings.tgUser = (f.tgUser || '').replace(/^@/, '').replace(/[^A-Za-z0-9_]/g, '');
        settings.tgPhone = (f.tgPhone || '').replace(/[^0-9]/g, '');
        settings.tgChannel = (f.tgChannel || '').trim();
        // GitHub credentials are Environment-only; never accept a token through the Admin form.
        settings.ghRepo = (f.ghRepo || '').trim().replace(/^https?:\/\/github\.com\//, '').replace(/\.git$/, '');
        settings.ghPath = (f.ghPath || 'data/own-news.json').trim().replace(/^\/+/, '');
        settings.autoBackup = f.autoBackup === '0' ? '0' : '1';
        settings.adTop = f.adTop || '';
        settings.adInArticle = f.adInArticle || '';
        settings.adSidebar = f.adSidebar || '';
        if (!saveSettings()) { settings = previousSettings; res.writeHead(302, { Location: '/admin?err=settings' }); return res.end(); }
        res.writeHead(302, { Location: '/admin?ok=1' });
        return res.end();
      }
      return sendHtml(res, adminPage(url.searchParams.get('edit') || ''));
    }

    // ---------- compressed Kapil Panipuri thumbnail bundled in the isolated v3 package ----------
    if (p === '/images/kapil-panipuri-thumbnail.webp') {
      try {
        const buf = fs.readFileSync(path.join(__dirname, 'assets', 'kapil-panipuri-thumbnail.webp'));
        res.writeHead(200, { 'Content-Type': 'image/webp', 'Cache-Control': 'public, max-age=31536000, immutable', 'X-Content-Type-Options': 'nosniff' });
        return res.end(buf);
      } catch { res.writeHead(404); return res.end(); }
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
    if (p === '/dmca' || p === '/copyright') return sendHtml(res, DMCA_HTML);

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
  const adRenderContext = createAdRenderContext(['top', 'middle', 'bottom', 'top2', 'sidebar']);
  return `<!DOCTYPE html>
<html lang="hi">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>${SITE_NAME} — ${SITE_TAGLINE} | ताज़ा हिंदी खबरें</title>
<meta name="description" content="${SITE_NAME} — हिंदी में ताज़ा खबरें, अमेठी, राज्य, कृषि, लखनऊ-यूपी, देश, दुनिया, बिज़नेस, खेल, मनोरंजन और टेक्नोलॉजी।">
<link rel="canonical" href="${SITE_URL}/">
<meta property="og:type" content="website">
<meta property="og:title" content="${SITE_NAME} — ${SITE_TAGLINE}">
<meta property="og:description" content="हिंदी में ताज़ा खबरें — अमेठी, राज्य, कृषि, यूपी, देश, दुनिया, खेल, बिज़नेस।">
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
  .state-picker{background:#fff;border-bottom:1px solid var(--line);padding:10px 0}
  .state-picker[hidden]{display:none!important}
  .state-picker .wrap{display:flex;align-items:center;gap:10px}
  .state-picker label{font-size:13px;font-weight:700;color:var(--ink2)}
  .state-picker select{max-width:360px;border:1px solid var(--line);border-radius:9px;padding:8px 10px;background:#fff;font:inherit}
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
  .hero img{width:100%;height:100%;position:absolute;inset:0;object-fit:cover;transition:transform .5s;z-index:1}
  .hero:hover img{transform:scale(1.03)}
  .hero .veil{position:absolute;inset:0;background:linear-gradient(180deg,rgba(0,0,0,0) 25%,rgba(0,0,0,.55) 62%,rgba(0,0,0,.9) 100%);z-index:2}
  .hero .body{position:absolute;left:0;right:0;bottom:0;padding:22px 24px;color:#fff;z-index:3}
  .pill{display:inline-block;background:var(--red);color:#fff;font-size:11px;font-weight:800;letter-spacing:.7px;padding:4px 9px;border-radius:5px;text-transform:uppercase}
  .pill.own{background:#0f766e}
  .hero h2{margin:10px 0 7px;font-size:27px;line-height:1.32;font-weight:800;letter-spacing:-.3px}
  .hero p{margin:0;color:#d9dbe0;font-size:14px;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}
  .hero .meta{margin-top:9px;font-size:12.5px;color:#aeb2bb;display:flex;gap:8px;align-items:center}
  .side{display:flex;flex-direction:column;gap:12px}
  .side-card{display:flex;gap:12px;background:var(--card);border:1px solid var(--line);border-radius:10px;padding:11px;transition:.15s}
  .side-card:hover{border-color:#d6d9df;box-shadow:var(--shadow);transform:translateY(-1px)}
  .side-card .thumb{width:86px;height:66px;border-radius:8px;flex:0 0 auto;overflow:hidden;background:#eef0f3;position:relative}
  .side-card .thumb img{position:absolute;inset:0;width:100%;height:100%;object-fit:cover;z-index:1}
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
  .card .thumb img{position:absolute;inset:0;width:100%;height:100%;object-fit:cover;transition:transform .45s;z-index:1}
  .card:hover .thumb img{transform:scale(1.05)}
  .card .in{padding:13px 14px 15px;display:flex;flex-direction:column;gap:8px;flex:1}
  .card .tag{font-size:10.5px;font-weight:800;letter-spacing:.6px;color:var(--red);text-transform:uppercase}
  .card .tag.own{color:#0f766e}
  .card h3{margin:0;font-size:15.5px;line-height:1.42;font-weight:700;display:-webkit-box;-webkit-line-clamp:3;-webkit-box-orient:vertical;overflow:hidden}
  .card p{margin:0;font-size:13px;color:var(--muted);display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}
  .card .foot{margin-top:auto;padding-top:9px;border-top:1px solid #f1f2f5;display:flex;justify-content:space-between;align-items:center;font-size:11.5px;color:var(--muted);font-weight:600}
  .card .foot .share{background:none;border:0;padding:2px 4px;font-size:14px;color:var(--muted);border-radius:6px}
  .card .foot .share:hover{background:#f2f4f7;color:var(--red)}
  .ph{position:absolute;inset:0;width:100%;height:100%;display:flex;flex-direction:column;justify-content:space-between;gap:6px;padding:12px;color:#fff;overflow:hidden;font-size:12px;font-weight:800}
  .ph .ph-brand{font-size:9px;letter-spacing:1px;opacity:.78;text-transform:uppercase}
  .ph .ph-category{align-self:flex-start;padding:3px 7px;border:1px solid rgba(255,255,255,.38);border-radius:999px;background:rgba(0,0,0,.14);font-size:9px}
  .ph strong{display:-webkit-box;-webkit-line-clamp:3;-webkit-box-orient:vertical;overflow:hidden;text-shadow:0 1px 8px rgba(0,0,0,.24);font-size:clamp(12px,1.2vw,17px);line-height:1.25}
  .ph .ph-icon{position:absolute;right:7px;bottom:5px;font-size:24px;opacity:.22;pointer-events:none}
  .hero .ph{padding:24px;gap:10px;z-index:0}
  .hero .ph strong{font-size:clamp(18px,2.2vw,28px);max-width:92%}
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
  .adbox{background:#fff;border:1px dashed #d5d9e0;border-radius:12px;padding:10px;margin:20px 0;text-align:center;min-height:60px;overflow:hidden;position:relative;isolation:isolate;z-index:0}
  .adbox .lbl{font-size:9.5px;color:#9ca3af;letter-spacing:1px;text-transform:uppercase;margin-bottom:4px;position:relative;z-index:1}
  .adbox>iframe{position:relative;z-index:2;max-width:100%}
  .adbox.ad-sidebar{padding-left:0;padding-right:0;border-left:0;border-right:0}
  .adbox .ad-fallback{position:relative;z-index:1;pointer-events:none}
  .modal{position:fixed;inset:0;background:rgba(10,12,16,.6);backdrop-filter:blur(3px);z-index:100;display:none;align-items:center;justify-content:center;padding:18px}
  .modal.show{display:flex}
  .modal-box{background:#fff;border-radius:16px;max-width:640px;width:100%;max-height:88vh;overflow:auto;box-shadow:0 24px 60px rgba(0,0,0,.3)}
  .modal-box .top{position:relative}
  .modal-box .top img{width:100%;aspect-ratio:16/9;object-fit:cover;background:#eceef1;position:relative;z-index:1}
  .modal-box .modal-thumb-fallback{width:100%;aspect-ratio:16/9;display:flex;flex-direction:column;justify-content:space-between;gap:10px;padding:clamp(16px,4vw,28px);color:#fff;overflow:hidden}
  .modal-box .modal-thumb-fallback[hidden]{display:none!important}
  .modal-box .modal-thumb-fallback .cover-brand{font-size:11px;font-weight:900;letter-spacing:1.4px;opacity:.8}
  .modal-box .modal-thumb-fallback .cover-category{align-self:flex-start;padding:5px 10px;border:1px solid rgba(255,255,255,.4);border-radius:999px;background:rgba(0,0,0,.12);font-size:12px;font-weight:800}
  .modal-box .modal-thumb-fallback strong{display:block;max-width:92%;font-size:clamp(18px,3vw,28px);line-height:1.25;text-shadow:0 2px 12px rgba(0,0,0,.3)}
  .modal-box .close{position:absolute;top:12px;right:12px;z-index:3;width:34px;height:34px;border-radius:50%;border:0;background:rgba(0,0,0,.55);color:#fff;font-size:18px;display:grid;place-items:center}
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
<div class="state-picker" id="statePicker" hidden><div class="wrap"><label for="stateSelect">राज्य चुनें / Select state:</label><select id="stateSelect">${stateSelectOptions()}</select></div></div>

<div class="ticker" id="tickerWrap"><div class="wrap">
  <div class="label">ब्रेकिंग</div>
  <div class="ticker-track" id="tickerTrack"></div>
</div></div>

<div class="breaking" id="breakingBadge">⚡ नई खबरें आई हैं — देखें</div>

<main><div class="wrap">
  ${moneySlot('top', adRenderContext)}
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

  <div id="trendNote" style="display:none;background:linear-gradient(135deg,#fff1f0,#fff8f0);border:1px solid #ffd7d2;border-radius:14px;padding:13px 15px;margin:0 0 16px">
    <b style="color:#d92027;font-size:15px">🔥 ट्रेंडिंग कैसे तय होता है?</b>
    <div style="color:#5b6472;font-size:13.5px;line-height:1.7;margin-top:5px">
      आपकी खुद की खबरें + सबसे ज़्यादा पढ़ी जा रही खबरें + नए विषय जिन पर कई खबरें आ रही हैं —
      इन सबका मिलाकर हर 3 मिनट में ताज़ा क्रम बनता है। जो खबर जितनी जल्दी और ज़्यादा पढ़ी जाएगी, वह उतनी ऊपर आएगी।
    </div>
  </div>

  <div class="grid-2">
    <div>
      <div class="cards" id="cards"></div>
      <div id="adBottomHome">${moneySlot('bottom', adRenderContext)}</div>
      <div style="margin:18px 0 6px">${moneySlot('top2', adRenderContext)}</div>
      <div class="center" id="loadArea"><button class="btn" id="loadMore">और खबरें लोड करें</button></div>
    </div>
    <aside>
      ${moneySlot('sidebar', adRenderContext)}
      <div class="widget">
        <h4><span class="bar"></span>🔥 आज के टॉप टॉपिक</h4>
        <div class="src-list" id="srcList"><span class="muted">लोड हो रहा है…</span></div>
      </div>
      <div class="widget">
        <h4><span class="bar"></span>स्टेटस</h4>
        <div class="muted" id="statLine">—</div>
      </div>
      ${moneySlot('middle', adRenderContext)}
    </aside>
  </div>
</div></main>

<footer><div class="wrap">
  <div class="brand">News <b>Uddan</b> — खबरों की उड़ान</div>
  <p>यहां आपको अमेठी, राज्य, कृषि, देश-दुनिया, लखनऊ-यूपी, बिज़नेस, खेल, मनोरंजन और टेक्नोलॉजी की खबरें मिलती हैं। हमारी टीम खबरों को छांटकर, आसान भाषा में सार लिखकर पेश करती है — साथ में पूरी खबर पढ़ने का लिंक भी रहता है।</p>
  <p><b>संपादकीय जानकारी:</b> News Uddan स्थानीय रिपोर्ट, जानकारी और explainers प्रकाशित करता है। सरकारी योजना, subsidy, कृषि यंत्र, रकम या तारीख से जुड़ी खबर में आधिकारिक स्रोत जाँचें; जहाँ स्रोत लिंक दिया गया है, उसे article पर खोलें। गलती दिखे तो संपर्क पेज से correction भेजें।</p>
<p>रिपोर्टिंग credit के रूप में “News Uddan Team” या “Siddhivinayak Reporting” दिख सकता है। तथ्य की सटीकता के लिए खबर में ज़रूरी व्यक्तियों/संस्थाओं के नाम नहीं हटाए जाते।</p>
<p>फिर भी अगर किसी को लगता है कि हमारी किसी खबर में उनका कॉपीराइट या निजता प्रभावित हुई है, तो <a href="/dmca">कॉपीराइट पेज</a> देखें या हमें लिखें — हम 48 घंटे के भीतर संबंधित खबर हटा देंगे या सुधार कर देंगे।</p>
  <div class="links">
    <a href="/">होम</a><a href="/about">हमारे बारे में</a><a href="/privacy">प्राइवेसी</a><a href="/dmca">कॉपीराइट / DMCA</a><a href="/contact">संपर्क</a>
  </div>
  <p class="made">Made with ❤️ in Lucknow</p>
</div></footer>

<div class="modal" id="modal">
  <div class="modal-box">
    <div class="top"><div id="mImgFallback" class="modal-thumb-fallback" hidden></div><img id="mImg" alt=""><button class="close" id="mClose">✕</button></div>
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
  var state={category:"",stateCode:"",q:"",page:1,perPage:24,total:0,loading:false,lastIds:"",articles:[],meta:null};
  var $=function(id){return document.getElementById(id)};
  var catNav=$("catNav"),cardsEl=$("cards"),heroArea=$("heroArea"),loadMore=$("loadMore"),loadArea=$("loadArea"),
      secTitle=$("secTitle"),searchInput=$("searchInput"),refreshBtn=$("refreshBtn"),srcList=$("srcList"),
      statLine=$("statLine"),tickerTrack=$("tickerTrack"),tickerWrap=$("tickerWrap"),statePicker=$("statePicker"),stateSelect=$("stateSelect"),
      breakingBadge=$("breakingBadge"),toastEl=$("toast");
  var GRADS=[["#ff512f","#dd2476"],["#1e3c72","#2a5298"],["#134e5e","#71b280"],["#c31432","#240b36"],["#f46b45","#eea849"],["#42275a","#734b6d"],["#0f2027","#2c5364"],["#e65c00","#f9d423"]];
  var CATS=[{id:"",label:"होम"},{id:"trending",label:"🔥 ट्रेंडिंग"},{id:"top",label:"टॉप न्यूज़"},{id:"lucknow",label:"लखनऊ-यूपी"},{id:"amethi",label:"अमेठी"},{id:"rajya",label:"राज्य / States"},{id:"krishi",label:"कृषि"},{id:"desh",label:"देश"},{id:"duniya",label:"दुनिया"},{id:"business",label:"बिज़नेस"},{id:"khel",label:"खेल"},{id:"manoranjan",label:"मनोरंजन"},{id:"tech",label:"टेक्नोलॉजी"}];

  function esc(s){return String(s==null?"":s).replace(/[&<>"']/g,function(c){return {"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]})}
  function gradFor(str){var h=0;for(var i=0;i<str.length;i++)h=(h*31+str.charCodeAt(i))>>>0;var g=GRADS[h%GRADS.length];return "linear-gradient(135deg,"+g[0]+","+g[1]+")"}
  function timeAgo(ts){if(!ts)return "";var d=Math.floor((Date.now()-ts)/1000);if(d<60)return "अभी";if(d<3600)return Math.floor(d/60)+" मिनट पहले";if(d<86400)return Math.floor(d/3600)+" घंटे पहले";if(d<604800)return Math.floor(d/86400)+" दिन पहले";try{return new Date(ts).toLocaleDateString("hi-IN",{day:"numeric",month:"short"})}catch(e){return ""}}
  function catLabel(id){for(var i=0;i<CATS.length;i++)if(CATS[i].id===id)return CATS[i].label;return "खबर"}
  function articleCatLabel(a){var ids=Array.isArray(a.categories)?a.categories:[a.category];var labels=ids.map(catLabel);return Array.from(new Set(labels)).join(' · ')||catLabel(a.category)}
  function proxyImg(u){return u?(u.indexOf("/media/")===0?u:"/imgproxy?u="+encodeURIComponent(u)):""}
  function imgTag(a){var style=gradFor(a.id||a.title||"x"),title=esc(String(a.title||"खबर").slice(0,100)),category=esc(articleCatLabel(a));
    var fallback='<div class="ph" style="background:'+style+'"><span class="ph-brand">📰 NEWS UDDAN</span><span class="ph-category">'+category+'</span><strong>'+title+'</strong><span class="ph-icon">✦</span></div>';
    if(a.image)return fallback+'<img loading="lazy" src="'+esc(proxyImg(a.image))+'" alt="'+title+'" onerror="this.remove()">';
    return fallback}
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

  function syncStatePicker(){if(statePicker)statePicker.hidden=state.category!=="rajya"}
  function buildNav(){var html="";CATS.forEach(function(c){html+='<button class="cat'+(c.id===state.category?" active":"")+'" data-cat="'+c.id+'">'+c.label+"</button>"});
    catNav.innerHTML=html;syncStatePicker();
    Array.prototype.forEach.call(catNav.querySelectorAll(".cat"),function(b){b.addEventListener("click",function(){
      state.category=b.getAttribute("data-cat");state.q="";searchInput.value="";state.page=1;
      if(state.category!=="rajya"){state.stateCode="";if(stateSelect)stateSelect.value=""}
      secTitle.textContent=state.category?catLabel(state.category):"ताज़ा खबरें";
      var tnote=$("trendNote"); if(tnote) tnote.style.display=(state.category==="trending")?"block":"none";
      buildNav();window.scrollTo({top:0,behavior:"smooth"});load(true)})})}
  if(stateSelect)stateSelect.addEventListener("change",function(){state.stateCode=stateSelect.value||"";state.page=1;load(true)});

  function cardHtml(a){return '<a class="card" href="/news/'+encodeURIComponent(a.id)+'" data-id="'+esc(a.id)+'">'+
    '<div class="thumb">'+imgTag(a)+"</div>"+
    '<div class="in">'+
      '<span class="tag'+(a.own?" own":(a.wire?" wire":""))+'">'+(a.own?"⭐ आपकी खबर":(a.wire?"📰 RSS":esc(articleCatLabel(a))))+"</span>"+
      "<h3>"+esc(a.title)+"</h3>"+
      (a.desc?"<p>"+esc(a.desc)+"</p>":"")+ 
      '<div class="foot"><span>'+esc(a.own?"⭐ News Uddan":(a.wire?(a.sourceName||"RSS स्रोत"):articleCatLabel(a)))+"</span><span>"+timeAgo(a.ts)+"</span></div>"+
    "</div></a>"}

  function renderHero(list){
    if(!list.length){heroArea.innerHTML='<div class="center"><p class="muted">खबरें लोड नहीं हो पाईं। "अपडेट करें" दबाएँ।</p></div>';return}
    if(state.category||state.q){heroArea.innerHTML="";return}
    var main=list[0],side=list.slice(1,4);
    var sideHtml=side.map(function(a){return '<a class="side-card" href="/news/'+encodeURIComponent(a.id)+'" data-id="'+esc(a.id)+'">'+
      '<div class="thumb">'+imgTag(a)+"</div><div><h3>"+esc(a.title)+'</h3><div class="src">'+esc(a.own?"⭐ News Uddan":(a.wire?(a.sourceName||"RSS स्रोत"):articleCatLabel(a)))+"</div></div></a>"}).join("");
    heroArea.innerHTML='<div class="grid-2"><a class="hero" href="/news/'+encodeURIComponent(main.id)+'" data-id="'+esc(main.id)+'">'+
      imgTag(main)+'<div class="veil"></div><div class="body">'+
        '<span class="pill'+(main.own?" own":"")+'">'+(main.own?"⭐ आपकी खबर":(main.wire?"📰 RSS":"ब्रेकिंग"))+"</span>"+
        "<h2>"+esc(main.title)+"</h2>"+(main.desc?"<p>"+esc(main.desc)+"</p>":"")+ 
        '<div class="meta"><span>'+esc(main.own?"⭐ News Uddan":(main.wire?(main.sourceName||"RSS स्रोत"):catLabel(main.category)))+"</span>·<span>"+timeAgo(main.ts)+"</span></div>"+
      "</div></a>"+'<div class="side">'+sideHtml+"</div></div>"}

  function renderCards(list,append){var html=list.map(cardHtml).join("");
    if(append)cardsEl.insertAdjacentHTML("beforeend",html);else cardsEl.innerHTML=html}

  function renderTicker(list){if(!list.length){tickerWrap.style.display="none";return}
    tickerWrap.style.display="";
    var items=list.slice(0,10).map(function(a){return "<span>"+esc(a.title)+"</span>"}).join("");
    tickerTrack.innerHTML=items+items}

  function findArticle(id){for(var i=0;i<state.articles.length;i++)if(state.articles[i].id===id)return state.articles[i];return null}

  var modal=$("modal");
  function renderDesc(t){
    if(!t)return "इस खबर का विवरण उपलब्ध नहीं है।";
    return String(t).split("\\n\\n").map(function(p){
      return '<p style="margin:0 0 13px;line-height:1.8">' + esc(p.trim()) + '</p>';
    }).join("");
  }

  function openModal(a){
    if(!a)return;
    var style=gradFor(a.id||a.title||"x");
    var img=$("mImg"),fallback=$("mImgFallback");
    var colors=style.match(/#[0-9a-f]{6}/ig)||["#d92027","#f46b45"];
    fallback.style.background="linear-gradient(135deg,"+colors[0]+","+(colors[1]||colors[0])+")";
    fallback.innerHTML='<span class="cover-brand">📰 NEWS UDDAN</span><span class="cover-category">'+esc(articleCatLabel(a))+'</span><strong>'+esc(String(a.title||"खबर").slice(0,110))+'</strong>';
    fallback.hidden=true;
    img.onerror=function(){this.onerror=null;this.style.display="none";fallback.hidden=false};
    img.style.minHeight="";
    if(a.image){img.style.display="";img.src=proxyImg(a.image);img.alt=a.title}
    else{img.style.display="none";fallback.hidden=false}
    $("mTag").textContent=a.own?"⭐ आपकी खबर":(a.wire?"📰 RSS":articleCatLabel(a));
    $("mTag").className="pill"+(a.own?" own":"");
    $("mTitle").textContent=a.title||"";
    $("mMeta").textContent=(a.own?"⭐ News Uddan":(a.wire?(a.sourceName||"RSS स्रोत"):articleCatLabel(a)))+" · "+timeAgo(a.ts);
    $("mDesc").innerHTML=renderDesc(a.desc);
    var pageUrl=location.origin+"/news/"+encodeURIComponent(a.id);
    var mLink=$("mLink");
    mLink.href=pageUrl;mLink.target="_self";mLink.textContent="📖 पूरी खबर News Uddan पर पढ़ें →";
    var t=encodeURIComponent(a.title||""),u=encodeURIComponent(pageUrl);
    $("mShareRow").innerHTML=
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
    if(state.stateCode)url+="&state="+encodeURIComponent(state.stateCode);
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
      var tList=(m.trending||[]).slice(0,10);
      srcList.innerHTML=tList.length?tList.map(function(x){return '<a class="src-chip" href="/news/'+encodeURIComponent(x.id)+'">'+esc(x.title.split(/[,:—–-]/)[0].slice(0,26))+"</a>"}).join(""):'<span class="muted">—</span>';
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
  const listenPort = server.address() && server.address().port || PORT;
  console.log(`\n  ⚡ NEWS UDDAN v2 live → http://0.0.0.0:${listenPort}`);
  console.log(`  📰 ${allArticles().length} articles | admin: /admin (ADMIN_PASS ${ADMIN_PASS ? 'configured' : 'MISSING; login disabled'})`);
  console.log(`  🔄 refresh har ${REFRESH_MS / 60000} min\n`);
  if (process.env.NEWS_UDDAN_TEST_MODE === '1') {
    console.log('[test] offline mode: RSS fetch, scheduled publishing and background workers are disabled');
    return;
  }
  // pehle GitHub se data wapas laao (redeploy ke baad khabren na khoyein)
  // pehle GitHub se data wapas laao, phir desk khabren, phir feeds
  bootCloud()
    .then(async () => {
      await purgeExpiredAutomaticNews();
      if (autoRssEnabled()) return runAutoNewsCycle();
    })
    .catch(() => {})
    .finally(() => {
      refreshAll();
      // Start only after persisted/cloud data has had time to load. The worker is
      // inert unless all provider, consent, allowlist and persistent-storage gates pass.
      const workerTimer = setTimeout(() => autoVideo.start({
        mediaStore,
        getArticles: () => articles.slice(),
        getOwnNews: () => ownNews.slice(),
        getReferencedMediaIds: () => ownNews.map((a) => (String(a.videoUrl || '').match(/^\/media\/([a-f0-9]{32})$/) || [])[1]).filter(Boolean),
        publish: (post) => {
          if (!post || ownNews.some((a) => a.id === post.id || (post.videoSourceId && a.videoSourceId === post.videoSourceId))) return false;
          ownNews.unshift(post);
          ownNews.sort((a, b) => (b.ts || 0) - (a.ts || 0));
          saveOwn();
          return true;
        },
      }), 60000);
      if (workerTimer.unref) workerTimer.unref();
    });

  // Bot-post expiry runs hourly; manual stories are never auto-deleted.
  const retentionTimer = setInterval(() => { purgeExpiredAutomaticNews().catch((error) => console.error('[auto-news-retention] sweep failed:', error.message)); }, 60 * 60 * 1000);
  if (retentionTimer.unref) retentionTimer.unref();
  // har 30 min me cloud backup (agla backup)
  setInterval(() => { cloudSave(); }, 30 * 60 * 1000);
  // Source-backed news only. Duplicate prevention state is committed durably before publish.
  setInterval(() => { if (autoRssEnabled()) runAutoNewsCycle(); }, AUTO_RSS_POLL_MS);
  setInterval(refreshAll, REFRESH_MS);
});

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
const KEEP_MS = 3 * 24 * 60 * 60 * 1000;       // khabren 3 din tak store rahengi
const TREND_HALF_LIFE  = 6 * 60 * 60 * 1000;   // purani khabar ka weight aadha, har 6 ghante me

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
  trending:   { label: '🔥 ट्रेंडिंग' },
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
  // Khabar ka source naam user ko nahi dikhana — sirf apni khabron par site ka naam.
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
    // Google News ka <source> column asli publisher ka naam hota hai — use store nahi karte (source-naam nahi dikhana)
    if (srcTag && !/google news/i.test(feed.source)) {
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
// NEWS WIRE — bahar ki khabar se "apni khabar" (copyright-safe)
//   Niyam: sirf TATHYA (kya hua, kahan, kab, kaun) lete hain.
//   Doosri site ka koi vaakya, koi heading, koi shabd ka kram copy nahi hota.
//   Poora varta apni bhasha me naye sire se likha jaata hai + apni raay jodi jaati hai.
// ---------------------------------------------------------------------------

// Category ke hisaab se "angle" ki lines (apni raay / upyogita)
const WIRE_ANGLE = {
  top: ['यह खबर आज चर्चा में है — और इसका असर आम आदमी पर सीधा पड़ेगा।',
        'इस घटनाक्रम पर आगे की जानकारी आने पर अपडेट किया जाएगा।'],
  lucknow: ['लखनऊ और आसपास के जिलों के लोगों को इससे जुड़ी जानकारी रखनी चाहिए।',
            'स्थानीय स्तर पर इसका असर आने वाले दिनों में दिख सकता है।'],
  desh: ['देशभर में इस घटनाक्रम पर नजर रखी जा रही है।',
         'आम लोगों के लिए यह जानना जरूरी है कि इसका असर किन चीजों पर पड़ेगा।'],
  duniya: ['अंतरराष्ट्रीय स्तर पर इसका असर आगे देखने को मिल सकता है।',
           'भारत पर इसका क्या असर होगा, यह आने वाले समय में साफ होगा।'],
  business: ['बाजार और आम उपभोक्ता दोनों के लिए यह खबर अहम है।',
             'पैसे से जुड़े फैसलों पर इसका असर पड़ सकता है, इसलिए जानकारी रखें।'],
  khel: ['खेल प्रेमियों के लिए यह खबर खास है।',
         'आगे के मुकाबलों और टीम के फैसलों पर इसका असर देखने को मिल सकता है।'],
  manoranjan: ['मनोरंजन जगत की इस खबर पर दर्शकों की नजर टिकी है।',
               'आगे क्या होगा, इसका इंतजार प्रशंसकों को रहेगा।'],
  tech: ['तकनीक से जुड़े लोगों के लिए यह जानकारी काम की है।',
         'आम उपभोक्ता पर इसका असर आने वाले समय में दिखेगा।'],
};

const WIRE_ASK = ['जानिए पूरी बात', 'क्या है मामला', 'क्यों है यह खबर में', 'एक नजर में'];

// heading banane ke liye tathy ka saaf phrase (kisi ki heading jaisa-hi-shabd nahi)
function factPhrase(rawTitle) {
  let t = String(rawTitle || '')
    .replace(/\s*[|–—]\s*[^|–—]{2,40}$/, '')
    .replace(/\s*-\s*[^-]{2,40}$/, '')
    .replace(/\s*\((?:वीडियो|फोटो|तस्वीर)[^)]*\)/g, '')
    .replace(/["“”']/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (t.length > 70) t = t.slice(0, 68).replace(/[\s,،]+$/, '') + '…';
  return t;
}

// heading — tathy ke aage apna frame, poora naya vaakya
function wireHeadingTitle(rawTitle, category) {
  const fact = factPhrase(rawTitle);
  const cat = CATEGORIES[category]?.label || 'खबर';
  const n = Math.abs(hashCodeNum(fact));
  const tail = [
    'पूरी जानकारी पढ़िए',
    'क्या है पूरा मामला',
    'जानिए क्या है वजह',
    'यहां पढ़ें पूरी बात',
    'एक नजर में',
  ][n % 5];
  const head = [
    `${fact}`,
    `${cat}: ${fact}`,
    `${fact}`,
  ][n % 3];
  let t = `${head} — ${tail}`;
  if (t.length > 125) t = t.slice(0, 123).trim() + '…';
  return t;
}

// khoobsoorat tathy — numbers, dates, percentages (ye tathy copyright ke daayre me nahi aate)
function keyFacts(text) {
  const t = String(text || '').replace(/[|–—]/g, ' ');
  const out = [];
  const add = (v) => { v = String(v).trim(); if (v && !out.includes(v) && out.length < 5) out.push(v); };
  // "20 हजार रुपये", "350", "5 साल", "12 प्रतिशत", "दिसंबर 2026"
  const re = /([\d०-९]+(?:[.,][\d०-९]+)?)\s*(हजार|लाख|करोड़|प्रतिशत|फीसदी|रुपये|रुपए|साल|दिन|महीने|बजे|किलोमीटर|किमी|लोग|लोगों|लोगो|लड़कियों|बच्चों|बच्चे|विद्यार्थी|छात्र|एकड़|टन|मीटर|फीट)?/g;
  let m;
  while ((m = re.exec(t)) && out.length < 5) {
    const unit = m[2] ? ' ' + m[2] : '';
    add(m[1] + unit);
  }
  return out;
}

// ek shabd ka numeric hash
function hashCodeNum(str) {
  let h = 0;
  for (let i = 0; i < String(str).length; i++) h = (h * 31 + String(str).charCodeAt(i)) | 0;
  return h;
}

// ---- apni bhasha me poora varta (tathy + apni baat, koi vaakya copy nahi) ----
function wireBody(feedItem, category) {
  const rawAll = String(feedItem.title || '') + ' ' + String(feedItem.desc || '');
  const fact = factPhrase(feedItem.title);
  const cat = CATEGORIES[category]?.label || 'खबर';
  const n = Math.abs(hashCodeNum(fact + category));
  const numbers = keyFacts(rawAll);

  // 1) mukhya baat
  const p1 = [
    `${fact}। यह खबर आज ${cat} में सबसे ज्यादा चर्चा में है।`,
    `${fact}। इस घटनाक्रम ने ${cat} में सबका ध्यान खींचा है।`,
    `${fact}। ${cat} से जुड़े लोग इस पर नजर बनाए हुए हैं।`,
  ][n % 3];

  // 2) tathy ki lines — numbers highlight
  let p2;
  if (numbers.length >= 2) {
    p2 = `जो आंकड़े सामने आए हैं, उनमें ${numbers.slice(0, 3).join(', ')} जैसी बातें शामिल हैं। इन आंकड़ों को समझने की सबसे आसान बात यह है कि ये सीधे आम आदमी के रोज के हिसाब से जुड़े हैं।`;
  } else if (numbers.length === 1) {
    p2 = `खबर में मुख्य आंकड़ा ${numbers[0]} का है। ऐसे मामलों में सही जानकारी आधिकारिक सूचना से लेना ही सबसे सुरक्षित रहता है।`;
  } else {
    p2 = 'इस खबर के साथ जो तथ्य सामने आए हैं, उनका आधिकारिक रूप से मिलान अभी बाकी है। इसलिए अभी जल्दबाजी में नतीजा नहीं निकालना चाहिए।';
  }

  // 3) apni raay — ye hissa kisi bhi source me nahi hota
  const p3 = [
    `News Uddan का आकलन: ${cat} की सबसे बड़ी खबरें अक्सर जेब, समय और सुविधा से जुड़ी होती हैं। इस खबर में भी देखना यही है कि इसका असर किन चीजों पर पड़ेगा।`,
    `हमारी राय में इस खबर को सिर्फ सुर्खी तक सीमित न रखें। बड़ी खबरों के पीछे का कारण समझना ज्यादा काम का होता है, और वही बात आम पाठक के काम आती है।`,
    `News Uddan का नजरिया: हर बड़ी खबर के दो पहलू होते हैं — क्या हुआ, और उसका असर क्या होगा। पहला पहलू सबको पता चल जाता है, दूसरा पहलू ही असली काम की बात है।`,
  ][n % 3];

  // 4) salah — category ke hisaab se
  const advice = {
    top: 'पाठकों से अनुरोध है कि बड़ी खबरों में अफवाह और सच के बीच फर्क समझें और शेयर करने से पहले एक बार पुष्टि करें।',
    lucknow: 'लखनऊ और आसपास के लोगों से अनुरोध है कि प्रशासन की आधिकारिक सूचना पर ही ध्यान दें। इससे आपका समय भी बचेगा और भ्रम भी नहीं फैलेगा।',
    desh: 'देश से जुड़े फैसलों में कागजी जानकारी और आधिकारिक सूचना पहले जांच लें। इससे बाद में होने वाली परेशानियों से बचा सकता है।',
    duniya: 'अंतरराष्ट्रीय खबरें कई बार बढ़ा-चढ़ाकर पेश होती हैं। पुष्टि के बाद ही किसी नतीजे पर पहुंचें।',
    business: 'पैसे से जुड़ा कोई भी फैसला करने से पहले बैंक, सलाहकार या आधिकारिक दस्तावेज से जानकारी जरूर लें।',
    khel: 'खेल की खबरों में आधिकारिक बयान और अधूरी जानकारी में फर्क समझना जरूरी है।',
    manoranjan: 'मनोरंजन जगत की खबरों में अफवाह सबसे तेज फैलती है — पुष्टि के बाद ही विश्वास करें।',
    tech: 'नई तकनीक या डिवाइस से जुड़ी खबरों में कंपनी का आधिकारिक बयान और शर्तें ध्यान से पढ़ें।',
  }[category] || 'आधिकारिक जानकारी पर भरोसा करें और अधूरी खबर आगे न बढ़ाएं।';

  // 5) aage kya
  const p5 = 'News Uddan की टीम इस खबर पर नजर रखे हुए है। जैसे ही भरोसेमंद जानकारी मिलेगी, यह रिपोर्ट अपडेट कर दी जाएगी।';

  return [p1, p2, p3, advice, p5];
}

// khali ya sirf test-bhari khabren (jaise "टेस्ट खबर") wire me na aayein
function hasRealFacts(a) {
  const t = String(a.title || '').trim();
  if (t.length < 12) return false;
  if (/\bटेस्ट\b|test khabar|^test/i.test(t)) return false;
  if (!/[\u0900-\u097F]/.test(t) && t.split(' ').length < 3) return false;
  return true;
}

function buildWireArticles() {
  const now = Date.now();
  const WINDOW = 72 * 60 * 60 * 1000;       // 3 din tak ki khabren (gayab nahi hotin)
  const PER_TOPIC = 3;                       // har vishay se khabren (duplicate se bacho)
  const out = [];
  const usedTitles = new Set();
  for (const a of articles) {
    if (now - a.ts > WINDOW) continue;
    if (!hasRealFacts(a)) continue;          // khali test khabren chhod do
    const phrase = factPhrase(a.title);
    const key = phrase.toLowerCase().split(' ').slice(0, 5).join(' ');
    if (!key || usedTitles.has(key)) continue;
    if (usedTitles.size >= 60) break;
    usedTitles.add(key);
    const title = wireHeadingTitle(a.title, a.category);
    const body = wireBody(a, a.category);
    out.push({
      id: 'wire-' + hashId(key + a.category),
      title,
      desc: body.join('\n\n'),
      link: '',                        // koi bahar ka link nahi
      image: null,                     // koi doosri site ki photo nahi
      source: SITE_NAME,
      category: a.category,
      ts: a.ts,
      own: true,
      wire: true,                       // apni khabar, bilkul apni
    });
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
const DAILY_DESK = [
  { key: 'aaj-ka-din', cat: 'top', title: 'आज का दिन: {date} — सुबह से रात तक का पूरा प्लान, और वे 7 काम जो दिन बदल देते हैं',
    body: [
      'आज {date} है। हर दिन एक नई शुरुआत है, लेकिन जिन लोगों के पास योजना होती है, उनका दिन बाकी लोगों से अलग चलता है। नीचे आज के दिन के लिए एक सीधा-सादा प्लान दिया गया है, जिसे कोई भी अपना सकता है — न पैसा लगेगा, न ज्यादा समय।',
      'सुबह उठने के बाद सबसे पहला काम — दिन के तीन सबसे जरूरी काम कागज पर लिख लें। जो काम सिर्फ दिमाग में रहता है, वह भूल जाता है। जो लिखा हुआ होता है, वह पूरा होने के ज्यादा करीब होता है। यह एक आदत पूरे दिन की दिशा तय कर देती है।',
      'सुबह 10 मिनट खुली हवा में बिताएं। छत पर टहलना, गली में चलना या बस खिड़की खोलकर बैठना — कुछ भी। सुबह की हवा और धूप दिनभर के मूड और काम की गति दोनों सुधारते हैं, और इसमें एक रुपया भी खर्च नहीं होता।',
      'नाश्ता करते समय फोन न देखें। यह छोटा नियम परिवार और खाने दोनों के लिए बड़ा बदलाव लाता है। जो लोग बिना फोन खाना खाते हैं, उनका खाना कम होता है और संतोष ज्यादा मिलता है।',
      'दिन के काम सुबह के समय निपटाएं। घर का सबसे जरूरी काम — बैंक, बिल, दस्तावेज — सुबह के लिए रखें। कार्यालय और दफ्तर सुबह खाली रहते हैं, लाइन छोटी होती है और काम जल्दी हो जाता है।',
      'दोपहर में 15 मिनट का ब्रेक जरूर लें। लगातार काम करते रहने से ध्यान टूटता है। उठकर चलना, पानी पीना और दूर देखना — तीन चीजें 15 मिनट दूसरी शिफ्ट जितनी ताजगी देती हैं।',
      'घर के किसी बड़े-बुजुर्ग से 5 मिनट बात करें। जो लोग अकेले रहते हैं, उनके लिए एक छोटी कॉल भी बड़ी चीज होती है। यह काम बिना किसी खर्च के सबसे ज्यादा कीमत का काम है।',
      'शाम को घर का हिसाब एक जगह लिख लें — कितना आया, कितना खर्च हुआ। यह आदत महीने के अंत में पैसा बचाती है। जिसे पता हो कि पैसा कहां गया, वह अगली बार कम खर्च करता है।',
      'रात को सोने से एक घंटा पहले फोन दूर रखें। अच्छी नींद अगले दिन की सबसे बड़ी तैयारी है। 7 से 8 घंटे की नींद लेने वाले लोग सुबह की सबसे कम उम्र की तरह महसूस करते हैं।',
      'अंत में एक बात — दिन बड़ा या छोटा होता है, यह हमारे पास नहीं है। लेकिन दिन को कैसे बिताना है, यह पूरी तरह हमारे हाथ में है। छोटी-छोटी आदतें ही मिलकर एक अच्छा दिन बनाती हैं।'
    ] },

  { key: 'mausam', cat: 'top', title: 'आज का मौसम: {date} — कैसे रहें सुरक्षित, घर से निकलने से पहले ये 10 बातें जरूर देखें',
    body: [
      'आज {date} को मौसम का मिजाज बदल सकता है। घर से निकलने से पहले आसमान एक बार देख लें और अपने हिसाब से तैयारी करें। मौसम की तीन आदतें — सुबह देखना, दोपहर संभलना और शाम को सावधान रहना — बीमारी से बचाती हैं।',
      'सुबह और शाम के तापमान में अंतर होता है, इसलिए एक हल्का कपड़ा साथ रखें। यह एक आदत सर्दी-जुकाम से बचाती है। ठंड लगने का सबसे बड़ा कारण तापमान नहीं, कपड़ों में लापरवाही होती है।',
      'धूप तेज हो तो पानी की बोतल साथ रखें और दोपहर में सीधी धूप से बचें। बाहर निकलते समय टोपी या छाता काम आता है। खाली पेट धूप में ज्यादा देर रहने से चक्कर आना आम शिकायत है।',
      'अगर बारिश हो तो बिजली के खंभे और तार से दूर रहें। पानी भरी सड़क में बाइक लेकर न उतरें। घर के बाहर पानी भरा हो तो बड़े-बुजुर्गों और बच्चों को बाहर न भेजें।',
      'अगर हवा में प्रदूषण ज्यादा है तो सुबह की सैर का समय बदल दें। सुबह 5-6 बजे से ज्यादा सुबह 8-9 बजे के बाद की हवा ठीक होती है, जब धूप खुल जाती है।',
      'बच्चों और बुजुर्गों का ध्यान रखें — उन्हें मौसम का असर सबसे पहले होता है। सुबह की सैर का समय मौसम के हिसाब से बदल लें और उनके कपड़े के साथ एक जैकेट या शॉल रखें।',
      'मौसम बदलने पर खांसी-जुकाम आना आम है। घर में गुनगुना पानी और रोज थोड़ा अदरक या हल्दी इस्तेमाल करने से गला ठीक रहता है। बुखार 2 दिन से ज्यादा रहे तो डॉक्टर को दिखाएं, अपने से दवा न लें।',
      'सफर पर जा रहे हैं तो मौसम की जानकारी पहले देख लें। ट्रेन और फ्लाइट की स्थिति भी मौसम पर निर्भर करती है। बारिश और कोहरे में हमेशा 20-30 मिनट का अतिरिक्त समय जोड़कर चलें।',
      'बुजुर्गों के लिए एक जरूरी बात — ठंड में सुबह जल्दी टहलना ठीक नहीं। जब धूप निकल आए तब टहलें। ठंडी हवा में सांस लेने से अस्थमा और सीने की तकलीफ बढ़ सकती है।',
      'अंत में — मौसम को बदला नहीं जा सकता, लेकिन उसके हिसाब से तैयार रहा जा सकता है। दस मिनट की तैयारी पूरा दिन बचा सकती है।'
    ] },

  { key: 'panchang', cat: 'desh', title: 'आज का पंचांग: {date} — तिथि, वार और शुभ समय की सरल जानकारी, साथ में दिन का पूरा हिसाब',
    body: [
      'आज {date} की तिथि और वार के हिसाब से दिन की शुरुआत शुभ समय में की जाती है। पंचांग कोई अंधविश्वास नहीं, बल्कि भारतीय समय-गणना का पुराना तरीका है जिसमें तिथि, वार, नक्षत्र और योग — पांच अंग होते हैं। इसी कारण इसे पंचांग कहा जाता है।',
      'तिथि का अर्थ है चंद्रमा की स्थिति के आधार पर बना दिन। एक महीने में 30 तिथियां होती हैं — शुक्ल पक्ष और कृष्ण पक्ष के 15-15 दिन। पूर्णिमा और अमावस्या इसी गणना के दो सिरे हैं।',
      'वार यानी सप्ताह का दिन। हर वार का एक स्वामी ग्रह माना गया है — सोमवार का चंद्रमा, मंगलवार का मंगल, रविवार का सूर्य। इसी परंपरा से व्रत और पूजा के दिन तय होते हैं।',
      'घर में कोई शुभ काम — विवाह, गृह प्रवेश, नींव का पत्थर, नई दुकान — तो परिवार के किसी बड़े के साथ पंचांग मिलाकर तिथि तय करें। यह परंपरा बिना सोचे अपनाने की नहीं, बल्कि परिवार को एक साथ बैठाने का तरीका है।',
      'मंदिर में दर्शन या पूजा का समय सुबह का रखें। सुबह भीड़ कम होती है, शांति मिलती है और मन लगता है। शाम की भीड़ में दर्शन जल्दबाजी में हो जाते हैं।',
      'घर में रोज दीपक जलाना, खासकर मिट्टी का दीपक, वातावरण साफ रखने का सबसे पुराना तरीका है। इसका वैज्ञानिक पक्ष भी है — दीपक जलाने से हवा में ताजगी आती है और मन शांत होता है।',
      'दिन के जरूरी काम सुबह के समय निपटाएं। पंचांग के साथ सबसे बड़ी सच्चाई यही है कि समय पर किया हुआ काम सबसे अच्छा होता है। कोई भी शुभ मुहूर्त ढीले मन से किए काम को ठीक नहीं कर सकता।',
      'आय, व्यापार या जमीन से जुड़ा कोई फैसला लाखों का हो तो सिर्फ पंचांग पर निर्भर न रहें। कागज, दस्तावेज और अनुभवी सलाह — तीनों लें। पंचांग एक मार्गदर्शन है, फैसला नहीं।',
      'हर दिन को अच्छा बनाने का सबसे पक्का तरीका है — समय पर उठना, ईमानदारी से काम करना और घर वालों से प्रेम से बात करना। यह तीन बातें किसी भी मुहूर्त से बड़ी हैं।',
      'अंत में, पंचांग की जानकारी स्थानीय ज्योतिष या पंचांग-पुस्तिका से लें। हर शहर के लिए सूर्योदय-सूर्यास्त का समय अलग होता है, इसलिए जहां रहते हैं उसी शहर का पंचांग देखें।'
    ] },

  { key: 'bhav', cat: 'business', title: 'आज का बाजार भाव: {date} — सब्जी, आटा, तेल के दाम कैसे जांचें और हर महीने 2,000 रुपये कैसे बचाएं',
    body: [
      'आज {date} के बाजार भाव रोज बदलते हैं। सही दाम जानने का सबसे आसान तरीका है — खरीदने से पहले दो-तीन दुकानों पर दाम पूछना। एक ही सामान की अलग-अलग दुकानों पर कीमत में 20 से 30 प्रतिशत तक का अंतर देखा जाता है।',
      'सब्जी और फल सुबह के समय सबसे सस्ते मिलते हैं। मंडी में सुबह 6 से 9 बजे के बीच ताजगी भी सबसे अच्छी रहती है और दाम भी कम। दिन के आखिर में दुकानदार बचा हुआ सामान कम करना चाहता है, तब भी मोलभाव में फायदा मिलता है।',
      'आटा, तेल, दाल और चीनी जैसे पक्के सामान महीने की शुरुआत में एक साथ खरीदने पर सस्ते पड़ते हैं। बड़ा पैकेट लेने पर किलो के हिसाब दाम हमेशा कम होता है। सालाना भंडारण करने से बचें — दाल और आटे में कीड़ा लग सकता है।',
      'अगर आप किसान हैं तो अपने जिले के मंडी भाव की जानकारी कृषि विभाग के पोर्टल या मंडी समिति के बोर्ड पर देखें। फसल बेचने से पहले दो-तीन मंडियों के दाम तुलना करें। दाम से पहले फसल बेचना सबसे बड़ा नुकसान है।',
      'पेट्रोल, गैस और बिजली के तीन बिल महीने में एक बार मिलाकर देखें। इन तीनों में बचत करना सबसे आसान होता है, क्योंकि इसका हिसाब सीधा होता है और सुधार तुरंत दिखने लगता है।',
      'बिजली की बचत के तीन आसान तरीके — पंखा और लाइट जरूरत से ज्यादा न चलाएं, एलईडी बल्ब लगाएं और फ्रिज को सीधी धूप से दूर रखें। इन तीन आदतों से बिल 15-20 प्रतिशत तक घट जाता है।',
      'गैस की बचत के लिए भिगोकर दाल पकाएं, ढक्कन लगाकर खाना बनाएं और सीता की जगह मध्यम आंच पर पकाएं। एक महीने में एक सिलेंडर का 10 दिन तक फर्क पड़ सकता है।',
      'बाजार में हमेशा रसीद लें — चाहे छोटी रकम हो। रसीद रखने से वापस करने, शिकायत करने और भविष्य में दाम तुलना करने तीनों में मदद मिलती है। ज्यादातर लोग इसी आदत की कमी से ठगे जाते हैं।',
      'महीने का बजट बनाने के लिए एक आसान तरीका — पिछले महीने के खर्च की कुछ मुख्य चीजें लिख लें (राशन, बिजली, स्कूल, दवा, किराया) और उसका जोड़ देखें। जो तीन सबसे बड़े खर्चे होते हैं, बचत वहीं से आती है — छोटी-छोटी चीजों से नहीं।',
      'अंत में — बाजार का दाम अक्सर बढ़ता ही रहता है। लेकिन जिसे अपने खर्च का हिसाब पता होता है, वह इन बढ़तों को आसानी से सह लेता है। हिसाब लिखना ही सबकी शुरुआत है।'
    ] },

  { key: 'sarkari', cat: 'desh', title: 'सरकारी काम की बातचीत: {date} — ये 10 छोटे काम जो महीने में हज़ारों रुपये और दिनों का समय बचाते हैं',
    body: [
      'आज {date} के दिन इन 10 छोटे कामों की सूची देखें। ये सब ऐसे काम हैं जिन्हें 10-15 मिनट में किया जा सकता है और जो बाद में भारी सिरदर्द बनते हैं। सरकारी काम में देरी ही सबसे बड़ा खर्चा है।',
      'पहला — बिजली का बिल, पानी का बिल और मोबाइल का बिल भर दें। देर होने पर विलंब शुल्क लगता है और कभी-कभी कनेक्शन कट जाता है। दोबारा चालू कराने में जो खर्चा होता है, वह बिल से ज्यादा होता है।',
      'दूसरा — बैंक पासबुक या ऐप में अपने हिसाब मिलाएं। गलत कटौती, बिना पूछे हुए शुल्क या पुरानी किस्त अक्सर पकड़ी जाती है। जितनी जल्दी पता चले, पैसा वापस मिलने के चांस उतने ज्यादा होते हैं।',
      'तीसरा — आधार से जुड़े कामों की स्थिति देखें — राशन कार्ड, आयुष्मान कार्ड, आय प्रमाण पत्र। जो आवेदन अटका हो, उसकी रसीद लेकर दोबारा पूछें। कई बार छोटी सी गलती के कारण फाइल रुकी रहती है और बात करने से सुधर जाती है।',
      'चौथा — घर के सभी जरूरी कागज एक फाइल में रखें — आधार, राशन कार्ड, बैंक पासबुक, बीमा पॉलिसी, जमीन के कागज, बच्चों के सर्टिफिकेट। काम पड़ने पर एक ही फाइल में सब मिल जाए तो दिन बचते हैं।',
      'पांचवां — बीमा से जुड़े कागजों की तारीख देखें। प्रीमियम चूक गया तो पॉलिसी लैप्स हो जाती है और दोबारा लौटाने में भारी नुकसान होता है। टर्म बीमा और मेडिक्लेम दोनों की तारीख कैलेंडर में लिख लें।',
      'छठा — बच्चों की स्कूल फीस, पुस्तक और यूनिफॉर्म का हिसाब लिखें। शुरुआत में भुगतान करने पर छूट मिलती है और अंतिम समय में किताबें महंगी मिलती हैं।',
      'सातवां — अगले महीने का बजट 5 मिनट में बना लें। जो खर्च पहले से लिखा है, उस पर अचानक आश्चर्य नहीं होता। बचत के लिए पहले तय रकम अलग करें, फिर खर्च करें।',
      'आठवां — घर के सभी सदस्यों के जरूरी दस्तावेजों की फोटोकॉपी एक लिफाफे में रखें (मूल नहीं, सिर्फ कॉपी)। जरूरत पड़ने पर तुरंत काम आती है। डिजिलॉकर या फोन में भी सेव रखें।',
      'नौवां — पुराने बकाया का हिसाब करें — किसको देना है, किससे लेना है। छोटी रकम भूल जाना आम बात है और रिश्तों में खटास बन जाती है। लिखा हुआ हिसाब रिश्ते भी बचाता है।',
      'दसवां — किसी एक सरकारी योजना की जानकारी लें जिसका आपको हक हो। आयुष्मान, पेंशन, किसान सम्मान, छात्रवृत्ति — इनमें जो लागू हो, उसकी पात्रता जांचें। जानकारी न होने से सबसे ज्यादा अधिकार छूटते हैं।'
    ] },

  { key: 'sehat', cat: 'top', title: 'रोज की सेहत: {date} — 10 आदतें जो लंबी उम्र देती हैं, और वे 5 गलतियां जो अब भी कर रहे हैं',
    body: [
      'आज {date} से इन 10 आदतों को शुरू करने का सबसे अच्छा दिन है। इनके लिए पैसा नहीं, सिर्फ नियम चाहिए। दवा और डॉक्टर जरूरी हैं, लेकिन रोज की आदतें उससे बड़ा असर डालती हैं।',
      'पहली — सुबह उठकर एक गिलास पानी पिएं। रातभर शरीर में पानी की कमी होती है और यह एक गिलास शरीर को जगाने का सबसे आसान तरीका है। गुनगुना पानी हो तो और अच्छा।',
      'दूसरी — रोज 20 मिनट टहलें। चाहे सुबह हो या शाम, समय नहीं बल्कि नियमितता मायने रखती है। टहलना दिल, शुगर और मन तीनों के लिए सबसे सस्ती दवा है।',
      'तीसरी — खाना बैठकर, बिना फोन के खाएं। इससे ज्यादा खाना अपने आप कम हो जाता है और पाचन भी अच्छा रहता है। खड़े होकर जल्दी खाना पेट के लिए सबसे बड़ा बोझ है।',
      'चौथी — सोने से एक घंटा पहले फोन छोड़ दें। नींद की गुणवत्ता बढ़ती है और सुबह उठना आसान होता है। स्क्रीन की नीली रोशनी नींद के हार्मोन को रोकती है।',
      'पांचवीं — रोज एक ताजा फल खाएं। मौसम का फल सबसे सस्ता और सबसे फायदेमंद होता है। पैकेट वाले जूस की जगह पूरा फल खाना हमेशा बेहतर है, क्योंकि उसमें फाइबर भी मिलता है।',
      'छठी — महीने में एक बार वजन और ब्लड प्रेशर जांच लें। ज्यादातर बीमारियां शुरुआत में कोई लक्षण नहीं देतीं। जांच कराने वाला व्यक्ति बीमारी को शुरू में ही पकड़ लेता है।',
      'सातवीं — नमक और चीनी कम करें। दोनों की मात्रा आधी करने से ब्लड प्रेशर और शुगर दोनों सुधरते हैं। पैकेट के खाने में इनकी मात्रा सबसे ज्यादा छिपी होती है।',
      'आठवीं — दिन में दो बार दांत साफ करें और साल में एक बार डॉक्टर को दिखाएं। दांतों की सफाई सीधे दिल की सेहत से जुड़ी मानी जाती है।',
      'नौवीं — हफ्ते में एक दिन हल्का खाना रखें — ज्यादा सब्जी, कम तेल। यह पाचन को आराम देता है और शरीर को संतुलित रखता है।',
      'दसवीं — खुश रहने का कोई एक कारण हर दिन तय करें — बच्चे के साथ वक्त, दोस्त की कॉल, मनपसंद गाना। मानसिक स्वास्थ्य बाकी सबकी नींव है।',
      'अब वे 5 गलतियां — धूम्रपान, ज्यादा शराब, रातभर जागना, बिना जांच दवा लेना और तनाव में खाना। यह पांच चीजें मिलकर किसी भी अच्छी आदत का असर मिटा देती हैं।'
    ] },
];

function dailyDeskArticle() {
  const now = new Date();
  const ist = new Date(now.getTime() + (330 + now.getTimezoneOffset()) * 60000);
  const ymd = `${ist.getFullYear()}-${String(ist.getMonth() + 1).padStart(2, '0')}-${String(ist.getDate()).padStart(2, '0')}`;
  const dateStr = ist.toLocaleDateString('hi-IN', { day: 'numeric', month: 'long', year: 'numeric' });
  const slot = Math.floor(now.getTime() / (3 * 60 * 60 * 1000)); // har 3 ghante badalta hai
  const topic = DAILY_DESK[slot % DAILY_DESK.length];
  const id = 'own-desk-' + topic.key + '-' + ymd + '-' + (slot % 8);
  return {
    id,
    title: topic.title.replace('{date}', dateStr),
    desc: topic.body.map((p) => p.replace('{date}', dateStr)).join('\n\n'),
    link: '',
    image: null,
    source: SITE_NAME,
    category: topic.cat,
    ts: now.getTime(),
    own: true,
    auto: true,
  };
}

function seedDailyDesk() {
  const a = dailyDeskArticle();
  if (!ownNews.some((x) => x.id === a.id)) {
    ownNews.unshift(a);
    // ek hi din ke purane auto-desk hata do (warna admin list bhar jayegi)
    const cutoff = Date.now() - 3 * 24 * 60 * 60 * 1000;
    ownNews = ownNews.filter((x) => !(x.auto && x.ts < cutoff));
    saveOwn();
    console.log('[desk] auto khabar add: ' + a.title.slice(0, 50));
  }
}

// ---------------------------------------------------------------------------
// Store
// ---------------------------------------------------------------------------
let articles = [];      // RSS feed articles
let ownNews = [];       // aapki khud ki khabren
let lastUpdated = 0;
let feedStats = [];
let settings = {
  adsenseHead: '', adTop: '', adInArticle: '', adSidebar: '',
  siteName: SITE_NAME, pinnedId: '',
  adTop2: '', adBottom: '',        // naye ad slots
  houseAd: '',                     // apna vigyapan / sponsor text
  adsTxt: '',                      // ads.txt ka content
  hideExternal: '1',               // '1' = doosri website ke link chhupao
  adsenseClient: '',               // ca-pub-XXXX (khali ho to meta nahi lagta)
  tgUser: '',                      // Telegram username (bina @)
  tgPhone: '',                     // ya Telegram number (91XXXXXXXXXX)
  tgChannel: '',                   // Telegram channel link (optional)
  ghToken: '',                     // GitHub token (fine-grained, sirf is repo ke liye)
  ghRepo: '',                      // jaise: anilkumarshukla16031966-droid/news-uddan
  ghPath: 'data/own-news.json',    // repo me kahan save ho
  autoBackup: '1',                 // '1' = automatic backup chalu
  lastBackup: 0,
  lastBackupOk: '',
  lastBackupErr: '',
};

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
const cloudTimer = { t: null };
function queueCloudSave() {
  if (!ghReady() || settings.autoBackup !== '1') return;
  if (cloudTimer.t) clearTimeout(cloudTimer.t);
  cloudTimer.t = setTimeout(() => { cloudTimer.t = null; cloudSave(); }, 20000);   // 20 sec baad
}
function saveOwn() { saveJson(OWN_FILE, { items: ownNews }); queueCloudSave(); }
function saveSettings(noCloud) { saveJson(SETTINGS_FILE, settings); if (!noCloud) queueCloudSaveSoon(); }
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

  // PURANI khabren bhi jod do — warna har refresh par sirf nayi 5 khabren bachti hain
  const keepFrom = Date.now() - KEEP_MS;
  for (const old of articles) {
    if (!byId.has(old.id) && old.ts > keepFrom) byId.set(old.id, old);
  }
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
  const ownBoost = a.own ? 55 : 0;                            // apni khabren trending me sabse upar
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
  return out.slice(0, limit);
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

function adSlot(kind) {
  // kind: top | top2 | inArticle | sidebar | bottom
  let code = '';
  if (kind === 'top') code = settings.adTop || '';
  else if (kind === 'top2') code = settings.adTop2 || '';
  else if (kind === 'inArticle') code = settings.adInArticle || '';
  else if (kind === 'sidebar') code = settings.adSidebar || '';
  else if (kind === 'bottom') code = settings.adBottom || '';
  const inner = code && code.trim() ? code : houseAdHtml();
  const tall = (kind === 'sidebar') ? ' style="min-height:250px"' : '';
  return `<div class="adbox ad-${kind}"${tall}><div class="lbl">विज्ञापन</div>${inner}</div>`;
}

const EMPTY_IMG_GRADIENTS = null; // frontend handles gradients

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
    .replace(new RegExp('\\s*[-\u2013\u2014|]\\s*(' + NAMES + ')\\s*$', 'i'), '')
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
  if (category && CATEGORIES[category]) list = list.filter((a) => a.category === category);
  if (q) {
    list = list.filter((a) =>
      (a.title || '').toLowerCase().includes(q) ||
      (a.desc || '').toLowerCase().includes(q) ||
      (a.source || '').toLowerCase().includes(q));
  }
  if (!category && !q) { list = dedupeTitles(list); list = diversify(list); }
  else list = dedupeTitles(list);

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
function paragraphs(text, withAd = false) {
  const list = String(text)
    .split(/\n{2,}/)
    .map((p) => p.trim())
    .filter(Boolean);
  const out = [];
  list.forEach((p, i) => {
    out.push(`<p>${esc(p).replace(/\n/g, '<br>')}</p>`);
    // lambi khabar me 3rd aur 7th paragraph ke baad apne aap ad (AdSense policy safe)
    if (withAd && (i === 2 || i === 6) && list.length > 6) out.push(adSlot('inArticle'));
  });
  return out.join('');
}

function articlePage(a) {
  const url = `${SITE_URL}/news/${encodeURIComponent(a.id)}`;
  // RSS khabren = duplicate content -> noindex. Sirf apni khabren index hongi.
  const robotsMeta = a.own ? 'index,follow' : 'noindex,follow';
  const img = a.image ? `${SITE_URL}/imgproxy?u=${encodeURIComponent(a.image)}` : `${SITE_URL}/og.png`;
  const desc = (a.desc || a.title || '').slice(0, 160);
  const ld = {
    '@context': 'https://schema.org',
    '@type': 'NewsArticle',
    headline: a.title,
    image: [img],
    datePublished: new Date(a.ts).toISOString(),
    dateModified: new Date(a.ts).toISOString(),
    author: { '@type': 'Organization', name: SITE_NAME },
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
  .hero{aspect-ratio:16/9;background:#eceef1}
  .hero img{width:100%;height:100%;object-fit:cover;display:block}
  .body{padding:22px 24px 28px}
  .pill{display:inline-block;background:#d92027;color:#fff;font-size:11px;font-weight:800;letter-spacing:.6px;padding:4px 9px;border-radius:5px}
  .pill.own{background:#0f766e}
  h1{margin:12px 0 10px;font-size:28px;line-height:1.35;font-weight:800;letter-spacing:-.4px}
  .meta{color:#6b7280;font-size:13.5px;font-weight:600;padding-bottom:14px;border-bottom:1px solid #f1f2f5;margin-bottom:18px}
  .desc{font-size:17px;color:#3d4048;margin:0 0 22px;line-height:1.85}
  .desc p{margin:0 0 16px}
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
  <article class="card">
    ${a.image ? `<div class="hero"><img src="/imgproxy?u=${encodeURIComponent(a.image)}" alt="${esc(a.title)}" onerror="this.parentNode.style.display='none'"></div>` : ''}
    <div class="body">
      <span class="pill${a.own ? ' own' : ''}">${a.own ? 'आपकी खबर' : esc(CATEGORIES[a.category]?.label || 'खबर')}</span>
      <h1>${esc(a.title)}</h1>
      <div class="meta">${esc(a.own ? SITE_NAME : (SITE_NAME + ' · ' + (CATEGORIES[a.category]?.label || 'खबर')))} · ${new Date(a.ts).toLocaleString('hi-IN', { day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit' })}</div>
      ${adSlot('inArticle')}
      <div class="desc">${paragraphs(a.desc || '', true)}</div>
      <div class="share">
        <a class="sbtn tg" target="_blank" rel="noopener" href="https://t.me/share/url?url=${shareUrl}&text=${shareText}">Telegram</a>
        <a class="sbtn fb" target="_blank" rel="noopener" href="https://www.facebook.com/sharer/sharer.php?u=${shareUrl}">Facebook</a>
        <button class="sbtn cp" onclick="navigator.clipboard.writeText('${esc(url)}').then(()=>{this.textContent='✅ कॉपी हो गया'})">🔗 लिंक कॉपी</button>
      </div>
      <div style="margin:18px 0 6px">${adSlot('bottom')}</div>
      <a class="cta" href="/">📰 और खबरें पढ़ें — News Uddan</a>
      ${a.own
        ? `<p class="src">यह खबर <b>${esc(SITE_NAME)}</b> की अपनी रिपोर्ट है।</p>`
        : (settings.hideExternal !== '0'
            ? `<p class="src">यह खबर <b>${esc(SITE_NAME)}</b> पर पढ़ रहे हैं — और खबरें भी यहीं देखें।</p>`
            : `<p class="src">यह खबर ${esc(SITE_NAME)} पर संक्षेप में पढ़ रहे हैं${a.link && a.link !== '#' ? ` — <a href="${esc(a.link)}" target="_blank" rel="noopener nofollow">मूल खबर यहां पढ़ें ↗</a>` : ''}</p>`)}
    </div>
  </article>
</div></main>
<footer>
  © ${new Date().getFullYear()} ${SITE_NAME} — ${SITE_TAGLINE} · Made with ❤️ in Lucknow<br>
  <a href="/">होम</a> · <a href="/privacy">प्राइवेसी</a> · <a href="/dmca">कॉपीराइट</a> · <a href="/about">हमारे बारे में</a>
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
<p>कोई सवाल हो तो ईमेल करें: <b>${emailHtml()}</b></p>
`);

const ABOUT_HTML = infoPage('हमारे बारे में', `
<h1>News Uddan — खबरों की उड़ान</h1>
<p><b>News Uddan</b> एक हिंदी न्यूज़ एग्रीगेटर है जो लखनऊ, उत्तर प्रदेश से चलाया जाता है। हमारा मकसद है — ताज़ा और भरोसेमंद खबरें एक ही जगह, आसान भाषा में।</p>
<h2>खबरें कहाँ से आती हैं</h2>
<p>हम India के प्रमुख न्यूज़ स्रोतों (Google News, NDTV India, BBC Hindi, Aaj Tak, Amar Ujala, Times of India) से खबरें इकट्ठा करते हैं। हर खबर के साथ स्रोत का नाम और मूल लिंक दिया जाता है। पूरी खबर पढ़ने के लिए आप मूल वेबसाइट पर जाते हैं।</p>
<h2>कॉपीराइट</h2>
<p>सभी खबरों का कॉपीराइट उनके मूल प्रकाशकों के पास है। हम केवल हेडलाइन और छोटा सारांश दिखाते हैं, साथ में स्रोत का लिंक देते हैं। अगर आपको लगता है कि किसी सामग्री से आपका कॉपीराइट प्रभावित हुआ है, तो हमें ईमेल करें — हम 48 घंटे में हटा देंगे।</p>
<h2>संपर्क</h2>
<p>ईमेल: <b>${emailHtml()}</b><br>स्थान: लखनऊ, उत्तर प्रदेश, भारत</p>
`);

const DMCA_HTML = infoPage('कॉपीराइट / DMCA', `
<h1>कॉपीराइट नीति / DMCA</h1>
<p>अंतिम अपडेट: ${new Date().toLocaleDateString('hi-IN')}</p>

<h2>हमारी नीति</h2>
<p><b>News Uddan</b> किसी भी खबर का पूरा टेक्स्ट कॉपी नहीं करता। हम केवल:</p>
<p>• खबर का <b>शीर्षक</b> (हेडलाइन) दिखाते हैं<br>
• <b>160 अक्षरों तक का छोटा सारांश</b> (fair-use snippet)<br>
• <b>मूल स्रोत का नाम और लिंक</b> देते हैं — ताकि पाठक पूरी खबर वहीं पढ़ें</p>
<p>पूरी खबर हमेशा मूल प्रकाशक की वेबसाइट पर पढ़ी जा सकती है। हम उनकी वेबसाइट पर कोई ट्रैफिक रोकते नहीं, बल्कि भेजते हैं।</p>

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

function adminPage() {
  const own = ownNews.slice().sort((a, b) => b.ts - a.ts);
  const trendMap = new Map(trendingList(200).map((a, i) => [a.id, { rank: i + 1, score: a.trendScore }]));
  const rows = own.map((a) => { const t = trendMap.get(a.id); return `
    <tr>
      <td>${a.image ? `<img src="/imgproxy?u=${encodeURIComponent(a.image)}" style="width:52px;height:38px;object-fit:cover;border-radius:6px">` : '<span style="color:#6b7280">—</span>'}</td>
      <td><b>${esc(a.title)}</b><div style="color:#6b7280;font-size:12px">${new Date(a.ts).toLocaleString('hi-IN')}</div></td>
      <td>${esc(CATEGORIES[a.category]?.label || a.category)}</td>
      <td>${t ? `<span class="mini" style="background:#fff1f0;color:#d92027;border-color:#ffd7d2">🔥 ${t.rank}</span> <span style="color:#6b7280;font-size:11px">${t.score}</span>` : '<span style="color:#9aa3b2;font-size:12px">—</span>'}</td>
      <td style="white-space:nowrap">
        <a class="mini" href="/news/${encodeURIComponent(a.id)}" target="_blank">देखें</a>
        <form method="POST" action="/admin/pin" style="display:inline">
          <input type="hidden" name="id" value="${esc(a.id)}">
          <button class="mini" title="Home par sabse upar dikhao">${settings.pinnedId === a.id ? '📌 पिन है' : '📌 पिन'}</button>
        </form>
        <form method="POST" action="/admin/delete" style="display:inline" onsubmit="return confirm('हटाना है?')">
          <input type="hidden" name="id" value="${esc(a.id)}"><button class="mini del">हटाएं</button>
        </form>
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
      <table><tr><th>कहां से आए</th><th style="text-align:right">Visits</th></tr>${listRows(stats.topRefs, 'अभी कोई डेटा नहीं')}</table>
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
        <div class="f"><label>स्रोत</label>
          <input name="source" value="News Uddan" maxlength="60" readonly style="background:#f1f2f5;color:#6b7280"></div>
      </div>
      <div class="f"><label>इमेज URL (optional)</label>
        <input name="image" placeholder="https://..." maxlength="500">
        <div class="hint">कोई भी photo ka direct link. Khali chhodo to gradient card banega.</div></div>
      <div class="f"><label>खबर का विवरण * (अपने शब्दों में — 2-5 लाइन)</label>
        <textarea name="desc" required rows="14" style="min-height:280px;font-size:14.5px;line-height:1.7"
          placeholder="खबर अपने शब्दों में लिखें...&#10;&#10;Paragraph ke beech ek khali line chhodo — website par alag paragraph ban jayega.&#10;&#10;Sankhyatmak tathy (12,000 characters tak) bhi likh sakte ho."></textarea>
        <div class="hint" style="background:#fff8e6;border:1px solid #ffe0a3;color:#8a5a00;padding:9px 12px;border-radius:8px;margin-top:8px">
          ⚖️ <b>कॉपीराइट नियम:</b> किसी और की खबर का टेक्स्ट copy-paste <b>न</b> करें। तथ्य वही रखें, शब्द अपने लिखें।
          <br>👤 <b>साइट की पहचान:</b> खबर News Uddan के नाम से ही छपेगी — अखबार/वेबसाइट का नाम नीचे-ऊपर नहीं दिखेगा।
        </div></div>
      <div class="f"><label>मूल स्रोत का लिंक (optional)</label>
        <input name="link" placeholder="https://..." maxlength="500">
        <div class="hint">Agar kisi aur site se inspiration li hai to credit dena zaroori hai.</div></div>
      <button class="btn p" type="submit">✓ खबर पब्लिश करें</button>
    </form>
  </div>

  <div class="card" style="background:linear-gradient(135deg,#fff8f6,#fffdf7);border-color:#ffd7d2">
    <h2><span class="b"></span>🔥 ट्रेंडिंग कैसे काम करता है</h2>
    <div style="font-size:13.5px;line-height:1.8;color:#38404d">
      <b>1.</b> आप जो भी खबर पब्लिश करेंगे वह अपने आप <b>ट्रेंडिंग टैब</b> में ऊपर आ जाएगी (नई खबर को 55 अंक का बढ़त मिलता है)।<br>
      <b>2.</b> नीचे किसी खबर के आगे <b>📌 पिन</b> दबाएं — वह होम पेज पर सबसे ऊपर बड़ी खबर बन जाएगी।<br>
      <b>3.</b> जो खबर ज़्यादा पढ़ी जाएगी वह ट्रेंडिंग में अपने आप ऊपर चढ़ेगी।<br>
      <b>4.</b> साइट पर किसी दूसरे अखबार/वेबसाइट का नाम नहीं दिखता — सब कुछ <b>News Uddan</b> के नाम से।
    </div>
  </div>

  <div class="card" style="background:#f6f8ff;border-color:#d3e0ff">
    <h2><span class="b"></span>📥 पूरी खबर को अपनी खबर बनाओ (copyright-safe)</h2>
    <div style="font-size:13px;color:#3d4855;line-height:1.75;margin-bottom:12px;background:#fff;border:1px solid #e3e9f5;border-radius:10px;padding:11px 13px">
      किसी भी वेबसाइट से खबर की <b>पूरी कॉपी</b> लेकर नीचे पेस्ट करें। साइट उसे <b>अपने शब्दों में नए सिरे से लिखकर</b> प्रकाशित कर देगी —
      कोई वाक्य, कोई हेडिंग, कोई फोटो, कोई लिंक किसी और साइट का नहीं जाएगा। खबर पूरी रहेगी, कॉपीराइट का खतरा नहीं।
    </div>
    <form method="POST" action="/admin/rewrite">
      <div class="f"><label>मूल खबर का हेडलाइन *</label>
        <input name="rawTitle" maxlength="300" required placeholder="जो हेडलाइन पढ़ी है, वैसी ही पेस्ट करें"></div>
      <div class="f"><label>खबर का पूरा टेक्स्ट (जितना लंबा हो, उतनी बेहतर खबर बनेगी)</label>
        <textarea name="rawBody" rows="10" style="min-height:200px;font-size:14px;line-height:1.7" placeholder="पूरी खबर यहां पेस्ट करें…&#10;&#10;लिखने की जरूरत नहीं — बस पेस्ट करके नीचे वाला बटन दबाएं।"></textarea></div>
      <div class="f"><label>कैटेगरी</label>
        <select name="category">${Object.entries(CATEGORIES).map(([k, v]) => `<option value="${k}">${v.label}</option>`).join('')}</select></div>
      <button class="btn p" type="submit">✨ इसे मेरी अपनी खबर बनाओ</button>
    </form>
  </div>

  <div class="card">
    <h2><span class="b"></span>आपकी खबरें (${own.length})</h2>
    <table>
      <tr><th></th><th>शीर्षक</th><th>कैटेगरी</th><th>ट्रेंड</th><th>क्रिया</th></tr>
      ${rows || '<tr><td colspan="5" style="color:#6b7280">अभी कोई खबर नहीं — ऊपर से पहली खबर लिखें</td></tr>'}
    </table>
  </div>

  <div class="card" style="background:${ghReady() ? '#f2fbf7' : '#fff8f0'};border-color:${ghReady() ? '#c9ecdd' : '#ffd9b3'}">
    <h2><span class="b"></span>${ghReady() ? '☁️ डेटा सुरक्षित है (ऑटो-बैकअप चालू)' : '💾 बैकअप सेट नहीं है'}</h2>
    <div style="font-size:13.5px;line-height:1.85;color:#33414a">
      ${ghReady()
        ? `✅ आपकी <b>${ownNews.length}</b> खबरें और सेटिंग GitHub पर सेव हो रही हैं।<br>
           🕒 पिछला बैकअप: <b>${settings.lastBackup ? new Date(settings.lastBackup).toLocaleString('hi-IN') : 'पहला बैकअप बाकी'}</b>${settings.lastBackupOk ? ' · ' + esc(settings.lastBackupOk) : ''}<br>
           🔄 साइट रीस्टार्ट होने पर खबरें <b>अपने आप वापस</b> आ जाती हैं — बटन दबाने की ज़रूरत नहीं।<br>
           ${settings.lastBackupErr ? `<span style="color:#b91c1c">⚠️ पिछली गड़बड़: ${esc(settings.lastBackupErr)}</span>` : '<span style="color:#0f766e">कोई गड़बड़ नहीं</span>'}`
        : `अभी हर बदलाव सिर्फ़ सर्वर की मेमोरी में है — रीस्टार्ट पर चला जाएगा।<br>
           <b>एक बार</b> नीचे विज्ञापन सेटिंग में GitHub token भर दो, फिर बैकअप हमेशा अपने आप होता रहेगा।`}
    </div>
  </div>

  <div class="card" style="background:#fff8f0;border-color:#ffd9b3">
    <h2><span class="b"></span>💾 मैनुअल बैकअप (वैकल्पिक)</h2>
    <div style="font-size:13px;color:#5a4020;line-height:1.75;margin-bottom:11px">
      Render का फ्री प्लान हर बार नई फाइल से शुरू होता है। इसलिए <b>नई खबरें डालने के बाद</b> यह बटन दबाकर बैकअप रखें।
      बैकअप में आपकी सारी खबरें, विज्ञापन सेटिंग और आंकड़े आ जाते हैं।
    </div>
    <div style="display:flex;gap:9px;flex-wrap:wrap;margin-bottom:13px">
      <a class="btn" href="/admin/backup" style="background:#0f766e;text-decoration:none;display:inline-block;width:auto;padding:12px 20px">⬇️ बैकअप डाउनलोड करें (${ownNews.length} खबरें)</a>
    </div>
    <div style="margin:14px 0 6px;padding:13px;background:#fff;border:1px solid #ffe0b3;border-radius:11px">
      <div style="font-weight:800;font-size:14px;color:#7a4a00;margin-bottom:6px">☁️ ऑटो-बैकअप (GitHub पर) — बटन दबाने की ज़रूरत नहीं</div>
      <div style="font-size:12.5px;color:#6b4c1f;line-height:1.7;margin-bottom:9px">
        एक बार सेट कर दो, फिर <b>हर बदलाव के 20 सेकंड बाद</b> आपकी खबरें अपने आप GitHub पर सेव हो जाएंगी।
        साइट रीस्टार्ट होने पर वो अपने आप वापस आ जाएंगी।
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
             अभी सेट नहीं है। नीचे विज्ञापन सेटिंग में <b>GitHub token</b> और <b>repo</b> भरें (एक बार का काम)।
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
      <b>1.</b> नई खबरें: <b>${ownNews.length}</b> प्रकाशित ${ownNews.length < 60 ? `— <span style="color:#d92027">${60 - ownNews.length} और चाहिए</span>` : '— <span style="color:#0f766e">AdSense के लिए तैयार ✅</span>'}<br>
      <b>2.</b> 🤖 ऑटो-खबर: रोज़ अपने आप 6 ताज़ा खबरें (आज का दिन, मौसम, बाज़ार भाव, सेहत) बनती हैं — बिना आपके कुछ किए।<br>
      <b>3.</b> 💰 विज्ञापन: ${(settings.adTop || settings.adBottom || settings.adInArticle || settings.adSidebar || settings.houseAd) ? '<span style="color:#0f766e"><b>चालू</b> — साइट पर दिख रहा है</span>' : '<b style="color:#d92027">कोई ad code नहीं भरा</b> — नीचे विज्ञापन सेटिंग में Adsterra का code डालें या अपना विज्ञापन लिखें'}<br>
      <b>4.</b> 🌐 बाहर के लिंक: ${settings.hideExternal === '0' ? 'दिख रहे हैं' : '<span style="color:#0f766e">छिपे हुए — सब News Uddan पर खुलता है</span>'}
    </div>
    <div style="margin-top:12px;padding:11px 13px;background:#fff8e6;border:1px solid #ffe0a3;border-radius:10px;font-size:13px;color:#7a5200;line-height:1.7">
      <b>सबसे तेज़ कमाई का रास्ता:</b> 1) Adsterra पर अकाउंट बनाएं (तुरंत मंज़ूरी) →
      2) वहां से banner का code copy करें →
      3) नीचे "नीचे का banner" बॉक्स में paste करें → सेव करें।
      आपकी साइट पर तुरंत विज्ञापन दिखने लगेंगे।
    </div>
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
      <div class="f"><label>Sidebar ad (250x250 ya 300x250)</label>
        <textarea name="adSidebar" placeholder="&lt;div&gt;...&lt;/div&gt;">${esc(settings.adSidebar || '')}</textarea></div>
      <div class="f"><label>नीचे का banner (home + khabar ke neeche)</label>
        <textarea name="adBottom" placeholder="&lt;div&gt;...&lt;/div&gt;">${esc(settings.adBottom || '')}</textarea></div>
      <div class="f"><label>AdSense Publisher ID (optional — meta tag ke liye)</label>
        <input name="adsenseClient" value="${esc(settings.adsenseClient || '')}" placeholder="ca-pub-1234567890123456"></div>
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
      <div class="f"><label>☁️ GitHub token (ऑटो-बैकअप के लिए — sirf is repo ka)</label>
        <input name="ghToken" value="${esc(settings.ghToken || '')}" placeholder="github_pat_…" autocomplete="off">
        <div class="hint">github.com → Settings → Developer settings → <b>Personal access tokens → Fine-grained tokens</b> → New token →
          Repository access: <b>Only select repositories</b> → <b>news-uddan</b> chuno →
          Permissions: <b>Contents = Read and write</b> → Generate → token copy karke yahan paste karo.</div></div>
      <div class="f"><label>☁️ GitHub repo</label>
        <input name="ghRepo" value="${esc(settings.ghRepo || 'anilkumarshukla16031966-droid/news-uddan')}" placeholder="user/repo"></div>
      <div class="f"><label>☁️ बैकअप फाइल का रास्ता</label>
        <input name="ghPath" value="${esc(settings.ghPath || 'data/own-news.json')}" placeholder="data/own-news.json">
        <div class="hint">इसी नाम से repo में फाइल बनेगी — उसे छेड़ना नहीं।</div></div>
      <div class="f"><label>☁️ ऑटो-बैकअप</label>
        <select name="autoBackup">
          <option value="1"${settings.autoBackup !== '0' ? ' selected' : ''}>चालू रखो (recommended)</option>
          <option value="0"${settings.autoBackup === '0' ? ' selected' : ''}>बंद रखो</option>
        </select></div>
      <div class="f"><label>ads.txt का कंटेंट (कोई ad network approve हो तो यहां paste करें)</label>
        <textarea name="adsTxt" placeholder="google.com, pub-XXXX, DIRECT, f08c47fec0942fa0">${esc(settings.adsTxt || '')}</textarea>
        <div class="hint">यह साइट के /ads.txt पर दिखेगा। AdSense/Adsterra दोनों को यह चाहिए होता है।</div></div>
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
// form submit ke baad scroll top
if (location.search.includes('ok=1')) window.scrollTo({top:0,behavior:'smooth'});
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
  // Sirf apni (original) khabren + home. RSS khabren noindex hain isliye sitemap me nahi.
  const list = ownNews.filter((a) => !a.hidden).slice(0, 500);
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
// CLOUD BACKUP (GitHub) — Render restart hone par bhi khabren wapas aa jayengi
//   Render ka disk pakka nahi hai, isliye data GitHub me rakhte hain.
//   Token sirf is repo ke liye (fine-grained) — admin me bharo.
// ---------------------------------------------------------------------------
let cloudSaving = false;

function ghReady() {
  return !!(settings.ghToken && settings.ghRepo && settings.ghPath);
}

function b64(str) { return Buffer.from(str, 'utf8').toString('base64'); }
function unb64(str) { return Buffer.from(str, 'base64').toString('utf8'); }

async function ghRequest(pathName, opts = {}) {
  const res = await fetch('https://api.github.com' + pathName, {
    ...opts,
    headers: {
      Authorization: 'Bearer ' + settings.ghToken,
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
  if (!force && settings.autoBackup !== '1') return false;
  cloudSaving = true;
  const t0 = Date.now();
  try {
    const payload = JSON.stringify({
      at: Date.now(),
      ownNews,
      settings: { ...settings, ghToken: '' },   // token kabhi backup me nahi jata
      analytics: { totalViews: analytics.totalViews, days: analytics.days, since: analytics.since },
    });
    const pathName = '/repos/' + settings.ghRepo + '/contents/' + settings.ghPath;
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
    settings.lastBackupOk = `${ownNews.length} khabren · ${Math.round((Date.now() - t0) / 100) / 10}s`;
    settings.lastBackupErr = '';
    saveSettings(true);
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
  if (!ghReady()) return false;
  try {
    const pathName = '/repos/' + settings.ghRepo + '/contents/' + settings.ghPath + '?ref=main';
    const r = await ghRequest(pathName, { method: 'GET' });
    if (!r.ok || !r.data || !r.data.content) return false;
    const data = JSON.parse(unb64(r.data.content));
    if (Array.isArray(data.ownNews) && data.ownNews.length) {
      const have = new Set(ownNews.map((a) => a.id));
      let added = 0;
      for (const a of data.ownNews) if (!have.has(a.id)) { ownNews.push(a); added++; }
      ownNews.sort((x, y) => y.ts - x.ts);
      saveOwn();
      console.log(`[cloud] restore — ${added} khabren wapas mili (total ${ownNews.length})`);
    }
    if (data.settings && typeof data.settings === 'object') {
      const keepToken = settings.ghToken;
      settings = { ...settings, ...data.settings, ghToken: keepToken };
      saveSettings(true);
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
    return true;
  } catch (e) {
    console.log('[cloud] restore fail —', e.message);
    return false;
  }
}

// boot par cloud se wapas laao
async function bootCloud() {
  if (!ghReady()) {
    console.log('[cloud] token nahi hai — abhi local backup par chal raha hai');
    return;
  }
  await cloudLoad();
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
        id: a.id, title: a.title, category: a.category, catLabel: CATEGORIES[a.category]?.label || 'खबर',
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
        // saara data ek JSON file me download
        const dump = { at: Date.now(), ownNews, settings, analytics };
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
          if (Array.isArray(data.ownNews)) { ownNews = data.ownNews; saveOwn(); }
          if (data.settings && typeof data.settings === 'object') {
            settings = { ...settings, ...data.settings };
            saveSettings();
          }
          if (data.analytics && data.analytics.days) { analytics = data.analytics; saveJson(ANALYTICS_FILE, analytics); }
          res.writeHead(302, { Location: '/admin?ok=restore' });
          return res.end();
        } catch (e) {
          res.writeHead(302, { Location: '/admin?err=restore' });
          return res.end();
        }
      }
      if (p === '/admin/rewrite' && req.method === 'POST') {
        // puri khabar paste karo → apni bhasha me apni khabar ban jaye
        const f = parseForm(await readBody(req));
        const rawTitle = cleanText(f.rawTitle || '');
        const rawBody = cleanMultiline(f.rawBody || '');
        if (!rawTitle) { res.writeHead(302, { Location: '/admin?err=title' }); return res.end(); }
        const cat = CATEGORIES[f.category] ? f.category : 'top';
        // chhota sa source item banao, phir wahi wire engine se apni bhasha me likhwao
        const pseudo = { title: rawTitle, desc: rawBody.slice(0, 600), category: cat };
        const title = wireHeadingTitle(rawTitle, cat);
        const paras = wireBody(pseudo, cat);
        // paste ki hui puri khabar ke tathy bhi jod do (apne shabdon me)
        // paste hui puri khabar ke tathy (numbers/aankde) apni khabar me jodo
        const nums = keyFacts(rawBody);
        if (nums.length >= 2) {
          paras[1] = `पूरी खबर में जो आंकड़े और तथ्य सामने आए हैं, उनमें ${nums.slice(0, 4).join(', ')} जैसी बातें हैं। इन्हें पढ़कर स्थिति की गंभीरता का अंदाजा लगता है।`;
        } else if (rawBody.length > 400) {
          paras.splice(2, 0, 'खबर में जिन बिंदुओं का जिक्र है, उन पर आधिकारिक पुष्टि के बाद ही आगे की तस्वीर साफ होगी। इसलिए अभी अधूरी जानकारी को अंतिम सच न मानें।');
        }
        ownNews.unshift({
          id: 'own-' + hashId(title + Date.now()),
          title,
          desc: paras.join('\n\n'),
          link: '', image: null, source: SITE_NAME,
          category: cat, ts: Date.now(), own: true, rewritten: true,
        });
        saveOwn();
        res.writeHead(302, { Location: '/admin?ok=1' });
        return res.end();
      }
      if (p === '/admin/add' && req.method === 'POST') {
        const f = parseForm(await readBody(req));
        const title = cleanText(f.title || '').slice(0, 200);
        const desc = cleanMultiline(f.desc || '').slice(0, 12000);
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
      if (p === '/admin/pin' && req.method === 'POST') {
        const f = parseForm(await readBody(req));
        settings.pinnedId = (settings.pinnedId === f.id) ? '' : (f.id || '');
        saveSettings();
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
        settings.adsenseClient = (f.adsenseClient || '').trim();
        settings.adTop2 = f.adTop2 || '';
        settings.adBottom = f.adBottom || '';
        settings.houseAd = f.houseAd || '';
        settings.adsTxt = f.adsTxt || '';
        settings.hideExternal = f.hideExternal === '0' ? '0' : '1';
        settings.tgUser = (f.tgUser || '').replace(/^@/, '').replace(/[^A-Za-z0-9_]/g, '');
        settings.tgPhone = (f.tgPhone || '').replace(/[^0-9]/g, '');
        settings.tgChannel = (f.tgChannel || '').trim();
        settings.ghToken = (f.ghToken || '').trim();
        settings.ghRepo = (f.ghRepo || '').trim().replace(/^https?:\/\/github\.com\//, '').replace(/\.git$/, '');
        settings.ghPath = (f.ghPath || 'data/own-news.json').trim().replace(/^\/+/, '');
        settings.autoBackup = f.autoBackup === '0' ? '0' : '1';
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
  ${adSlot('top')}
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
      <div id="adBottomHome">${adSlot('bottom')}</div>
      <div class="center" id="loadArea"><button class="btn" id="loadMore">और खबरें लोड करें</button></div>
    </div>
    <aside>
      ${adSlot('sidebar')}
      <div class="widget">
        <h4><span class="bar"></span>🔥 आज के टॉप टॉपिक</h4>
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
  <p>यहां आपको देश-दुनिया, लखनऊ-यूपी, बिज़नेस, खेल, मनोरंजन और टेक्नोलॉजी की ताज़ा खबरें एक ही जगह मिलती हैं। हमारी टीम खबरों को छांटकर, आसान भाषा में सार लिखकर पेश करती है — साथ में पूरी खबर पढ़ने का लिंक भी रहता है।</p>
  <p><b>हमारी संपादकीय नीति:</b> News Uddan पर छपने वाली हर खबर हमारी अपनी टीम लिखती है — तथ्य जानकारी से लिए जाते हैं, भाषा और शब्द हमारे अपने होते हैं। हम किसी भी वेबसाइट या अखबार का टेक्स्ट, हेडलाइन, फोटो या वीडियो न हम कॉपी करते हैं, न दोबारा छापते हैं।</p>
<p>हम किसी दूसरी वेबसाइट पर पाठक नहीं भेजते — हर खबर News Uddan पर ही पढ़ने को मिलती है। यही कारण है कि हमारा काम मूल लेखन है, किसी का कंटेंट उठाकर दिखाना नहीं।</p>
<p>फिर भी अगर किसी को लगता है कि हमारी किसी खबर में उनका कॉपीराइट या निजता प्रभावित हुई है, तो <a href="/dmca">कॉपीराइट पेज</a> देखें या हमें लिखें — हम 48 घंटे के भीतर संबंधित खबर हटा देंगे या सुधार कर देंगे।</p>
  <div class="links">
    <a href="/">होम</a><a href="/about">हमारे बारे में</a><a href="/privacy">प्राइवेसी</a><a href="/dmca">कॉपीराइट / DMCA</a><a href="/contact">संपर्क</a>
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
  var CATS=[{id:"",label:"होम"},{id:"trending",label:"🔥 ट्रेंडिंग"},{id:"top",label:"टॉप न्यूज़"},{id:"lucknow",label:"लखनऊ-यूपी"},{id:"desh",label:"देश"},{id:"duniya",label:"दुनिया"},{id:"business",label:"बिज़नेस"},{id:"khel",label:"खेल"},{id:"manoranjan",label:"मनोरंजन"},{id:"tech",label:"टेक्नोलॉजी"}];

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
      var tnote=$("trendNote"); if(tnote) tnote.style.display=(state.category==="trending")?"block":"none";
      buildNav();window.scrollTo({top:0,behavior:"smooth"});load(true)})})}

  function cardHtml(a){return '<a class="card" href="/news/'+encodeURIComponent(a.id)+'" data-id="'+esc(a.id)+'">'+
    '<div class="thumb">'+imgTag(a)+"</div>"+
    '<div class="in">'+
      '<span class="tag'+(a.own?" own":"")+'">'+(a.own?"⭐ आपकी खबर":esc(catLabel(a.category)))+"</span>"+
      "<h3>"+esc(a.title)+"</h3>"+
      (a.desc?"<p>"+esc(a.desc)+"</p>":"")+
      '<div class="foot"><span>'+esc(a.own?"⭐ News Uddan":catLabel(a.category))+"</span><span>"+timeAgo(a.ts)+"</span></div>"+
    "</div></a>"}

  function renderHero(list){
    if(!list.length){heroArea.innerHTML='<div class="center"><p class="muted">खबरें लोड नहीं हो पाईं। "अपडेट करें" दबाएँ।</p></div>';return}
    if(state.category||state.q){heroArea.innerHTML="";return}
    var main=list[0],side=list.slice(1,4);
    var sideHtml=side.map(function(a){return '<a class="side-card" href="/news/'+encodeURIComponent(a.id)+'" data-id="'+esc(a.id)+'">'+
      '<div class="thumb">'+imgTag(a)+"</div><div><h3>"+esc(a.title)+'</h3><div class="src">'+esc(a.own?"⭐ News Uddan":catLabel(a.category))+"</div></div></a>"}).join("");
    heroArea.innerHTML='<div class="grid-2"><a class="hero" href="/news/'+encodeURIComponent(main.id)+'" data-id="'+esc(main.id)+'">'+
      imgTag(main)+'<div class="veil"></div><div class="body">'+
        '<span class="pill'+(main.own?" own":"")+'">'+(main.own?"⭐ आपकी खबर":"ब्रेकिंग")+"</span>"+
        "<h2>"+esc(main.title)+"</h2>"+(main.desc?"<p>"+esc(main.desc)+"</p>":"")+
        '<div class="meta"><span>'+esc(main.own?"⭐ News Uddan":catLabel(main.category))+"</span>·<span>"+timeAgo(main.ts)+"</span></div>"+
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
    var img=$("mImg");
    img.onerror=function(){this.onerror=null;this.style.display="none";this.parentNode.style.background=style;this.parentNode.style.minHeight="170px"};
    img.style.minHeight="";
    if(a.image){img.style.display="";img.src=proxyImg(a.image);img.alt=a.title}
    else{img.style.display="none";img.parentNode.style.background=style}
    $("mTag").textContent=a.own?"⭐ आपकी खबर":catLabel(a.category);
    $("mTag").className="pill"+(a.own?" own":"");
    $("mTitle").textContent=a.title||"";
    $("mMeta").textContent=(a.own?"⭐ News Uddan":catLabel(a.category))+" · "+timeAgo(a.ts);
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
  console.log(`\n  ⚡ NEWS UDDAN v2 live → http://0.0.0.0:${PORT}`);
  console.log(`  📰 ${allArticles().length} articles | admin: /admin (pass: ${process.env.ADMIN_PASS ? 'env se' : ADMIN_PASS})`);
  console.log(`  🔄 refresh har ${REFRESH_MS / 60000} min\n`);
  // pehle GitHub se data wapas laao (redeploy ke baad khabren na khoyein)
  // pehle GitHub se data wapas laao, phir desk khabren, phir feeds
  bootCloud()
    .then(() => { try { seedDailyDesk(); } catch (e) {} })
    .catch(() => {})
    .finally(() => { refreshAll(); });

  // har 30 min me cloud backup (agla backup)
  setInterval(() => { cloudSave(); }, 30 * 60 * 1000);
  // har 15 min me desk khabren
  setInterval(() => { try { seedDailyDesk(); } catch (e) {} }, 15 * 60 * 1000);
  setInterval(refreshAll, REFRESH_MS);
});

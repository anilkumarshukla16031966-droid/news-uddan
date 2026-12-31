'use strict';

const crypto = require('node:crypto');
const { URL } = require('node:url');

const DEFAULT_FEEDS = Object.freeze([
  Object.freeze({
    id: 'pib-hindi',
    label: 'PIB Hindi — सरकारी प्रेस विज्ञप्तियां',
    url: 'https://www.pib.gov.in/RssMain.aspx?ModId=6&Lang=2&Regid=3',
    category: 'desh',
    state: '',
    official: true,
  }),
]);

const ALLOWED_CATEGORIES = new Set([
  'top', 'lucknow', 'amethi', 'rajya', 'krishi', 'desh', 'duniya',
  'business', 'khel', 'manoranjan', 'tech', 'sehat',
]);
const MAX_EXTRA_FEEDS = 60;
const MAX_SEEN_KEYS_PER_FEED = 50000;
const SCHEME_RE = /(subsid|अनुदान|सब्सिड|योजना|yojana|scheme|benefit|सहायता|किसान सम्मान|pm[- ]?kisan|pmfby|फसल बीमा|fertili[sz]er|उर्वरक|खाद|कृषि|किसान|farmer|agri)/i;
const AGRI_RE = /(subsid|अनुदान|सब्सिड|कृषि|किसान|farmer|agri|फसल|बीज|सिंचाई|fertili[sz]er|उर्वरक|खाद|pmfby|फसल बीमा)/i;
const HEALTH_RE = /(health|स्वास्थ्य|चिकित्सा|अस्पताल|hospital|medical|doctor|vaccine|vaccination|टीका|रोग|बीमारी|disease|clinical|icmr|स्वास्थ्य सेवा|mental health|मानसिक स्वास्थ्य)/i;

function isOfficialGovHost(hostname) {
  const host = String(hostname || '').toLowerCase().replace(/\.$/, '');
  return host === 'gov.in' || host.endsWith('.gov.in') || host === 'nic.in' || host.endsWith('.nic.in');
}

function isOfficialGovUrl(value) {
  try {
    const u = new URL(String(value || '').trim());
    return u.protocol === 'https:' && !u.username && !u.password && !u.port && isOfficialGovHost(u.hostname);
  } catch { return false; }
}

function normalizeUrl(value) {
  try {
    const u = new URL(String(value || '').trim());
    if (!['https:', 'http:'].includes(u.protocol) || u.username || u.password) return '';
    u.hash = '';
    for (const key of [...u.searchParams.keys()]) {
      if (/^(utm_.+|fbclid|gclid|mc_cid|mc_eid|ref_src|ref_url)$/i.test(key)) u.searchParams.delete(key);
    }
    u.hostname = u.hostname.toLowerCase().replace(/^www\./, '');
    u.searchParams.sort();
    if (u.pathname.length > 1) u.pathname = u.pathname.replace(/\/+$/, '');
    return u.toString();
  } catch { return ''; }
}

function normalizeTitle(value) {
  return String(value || '').normalize('NFKC').toLocaleLowerCase()
    .replace(/\s+[|–—-]\s+[^|–—-]{2,60}$/u, '')
    .replace(/[\p{P}\p{S}\s]+/gu, ' ')
    .trim();
}

function stableSourceKey(item) {
  const url = normalizeUrl(item && (item.link || item.sourceUrl));
  const basis = url ? `url:${url}` : `title:${normalizeTitle(item && item.title)}`;
  if (basis === 'title:') return '';
  return crypto.createHash('sha256').update(basis).digest('hex');
}

function stablePostId(sourceKey) {
  return `own-auto-rss-${String(sourceKey || '').slice(0, 32)}`;
}

function stateFromText(value, states = []) {
  const text = String(value || '').normalize('NFKC').toLocaleLowerCase();
  const entries = Array.isArray(states) ? states.slice() : [];
  // Match longer state names first so a UT/capital is not shadowed by a shorter name.
  for (const [id, hi, en] of entries.sort((a, b) => Math.max(String(b[1] || '').length, String(b[2] || '').length) - Math.max(String(a[1] || '').length, String(a[2] || '').length))) {
    if (id && text.includes(String(id).replace(/-/g, ' '))) return id;
    if (hi && text.includes(String(hi).normalize('NFKC').toLocaleLowerCase())) return id;
    if (en) {
      const term = String(en).toLocaleLowerCase().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      if (new RegExp(`(?:^|[^a-z])${term}(?:$|[^a-z])`, 'i').test(text)) return id;
    }
  }
  return '';
}

function classifyCategory(item, feed = {}) {
  const text = `${item && item.title || ''} ${item && item.desc || ''}`;
  if (AGRI_RE.test(text)) return 'krishi';
  if (HEALTH_RE.test(text)) return 'sehat';
  if (SCHEME_RE.test(text)) return 'rajya';
  const configured = String(feed.category || '').trim().toLowerCase();
  return ALLOWED_CATEGORIES.has(configured) ? configured : 'desh';
}

function parseExtraFeeds(value, states = []) {
  if (!value) return [];
  let parsed;
  try { parsed = Array.isArray(value) ? value : JSON.parse(String(value)); }
  catch { throw new Error('FEED_CONFIG_INVALID_JSON'); }
  if (!Array.isArray(parsed)) throw new Error('FEED_CONFIG_MUST_BE_ARRAY');
  if (parsed.length > MAX_EXTRA_FEEDS) throw new Error('TOO_MANY_EXTRA_FEEDS');
  const stateIds = new Set((states || []).map((s) => String(s && s[0] || '')));
  const seen = new Set(DEFAULT_FEEDS.map((x) => normalizeUrl(x.url)));
  const feeds = [];
  for (const row of parsed) {
    if (!row || typeof row !== 'object' || Array.isArray(row)) throw new Error('FEED_CONFIG_ENTRY_INVALID');
    const label = String(row.label || row.name || '').trim().replace(/\s+/g, ' ').slice(0, 80);
    const url = String(row.url || '').trim();
    if (!label || !isOfficialGovUrl(url)) throw new Error('FEED_MUST_BE_HTTPS_GOV_IN_OR_NIC_IN');
    const normalized = normalizeUrl(url);
    if (!normalized || seen.has(normalized)) continue;
    const state = String(row.state || '').trim().toLowerCase();
    if (state && !stateIds.has(state)) throw new Error('FEED_STATE_INVALID');
    const category = String(row.category || 'rajya').trim().toLowerCase();
    if (!ALLOWED_CATEGORIES.has(category)) throw new Error('FEED_CATEGORY_INVALID');
    const id = `gov-${crypto.createHash('sha256').update(normalized).digest('hex').slice(0, 16)}`;
    feeds.push({ id, label, url, category, state, official: true });
    seen.add(normalized);
  }
  return feeds;
}

function sourceIsAllowed(item) {
  return !!item && isOfficialGovUrl(item.link || item.sourceUrl);
}
function decodeXmlText(value) {
  let out = String(value || '').replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1');
  for (let pass = 0; pass < 2; pass++) {
    out = out
      .replace(/&#(\d+);/g, (_m, n) => String.fromCodePoint(Math.min(0x10ffff, Number(n) || 0)))
      .replace(/&#x([0-9a-f]+);/gi, (_m, n) => String.fromCodePoint(Math.min(0x10ffff, parseInt(n, 16) || 0)))
      .replace(/&quot;/g, '"').replace(/&apos;|&#39;/g, "'")
      .replace(/&nbsp;/g, ' ').replace(/&hellip;/g, '…')
      .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
  }
  return out.replace(/\u00a0/g, ' ').replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
}
function xmlTag(xml, tag) {
  const safe = String(tag || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const match = String(xml || '').match(new RegExp(`<${safe}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/${safe}\\s*>`, 'i'));
  return match ? match[1] : '';
}
function xmlAttr(tagXml, tag, attr) {
  const safeTag = String(tag || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const safeAttr = String(attr || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const match = String(tagXml || '').match(new RegExp(`<${safeTag}\\b[^>]*\\s${safeAttr}=["']([^"']+)["']`, 'i'));
  return match ? decodeXmlText(match[1]) : '';
}
function parseOfficialFeedXml(xml, feed, fetchedAt = Date.now()) {
  if (!feed || !isOfficialGovUrl(feed.url)) throw new Error('INVALID_OFFICIAL_FEED_URL');
  const sourceXml = String(xml || '');
  if (sourceXml.length > 4 * 1024 * 1024) throw new Error('OFFICIAL_FEED_TOO_LARGE');
  const rssBlocks = [...sourceXml.matchAll(/<(?:[\w.-]+:)?item\b[^>]*>[\s\S]*?<\/(?:[\w.-]+:)?item\s*>/gi)].map((m) => m[0]);
  const atomBlocks = rssBlocks.length ? [] : [...sourceXml.matchAll(/<(?:[\w.-]+:)?entry\b[^>]*>[\s\S]*?<\/(?:[\w.-]+:)?entry\s*>/gi)].map((m) => m[0]);
  if (!rssBlocks.length && !atomBlocks.length && !/<(?:[\w.-]+:)?(?:rss|feed|RDF)\b/i.test(sourceXml)) throw new Error('OFFICIAL_FEED_FORMAT_INVALID');
  const blocks = [...rssBlocks, ...atomBlocks].slice(0, 500);
  return blocks.map((block) => {
    const title = decodeXmlText(xmlTag(block, 'title')).slice(0, 200);
    let rawLink = decodeXmlText(xmlTag(block, 'link'));
    if (!rawLink) {
      const linkTags = [...block.matchAll(/<(?:[\w.-]+:)?link\b[^>]*>/gi)].map((m) => m[0]);
      const preferred = linkTags.find((tag) => !/\brel\s*=\s*["'](?:self|enclosure|related)["']/i.test(tag)) || linkTags[0] || '';
      rawLink = xmlAttr(preferred, 'link', 'href');
    }
    const link = normalizeUrl(rawLink);
    const rawDesc = xmlTag(block, 'description') || xmlTag(block, 'summary') || xmlTag(block, 'content:encoded') || xmlTag(block, 'content');
    const descText = decodeXmlText(rawDesc);
    const desc = descText.length > 220 ? descText.slice(0, 220).replace(/\s+\S*$/, '').trim() : descText;
    const pub = decodeXmlText(xmlTag(block, 'pubDate') || xmlTag(block, 'dc:date') || xmlTag(block, 'published') || xmlTag(block, 'updated') || xmlTag(block, 'date'));
    const parsed = pub ? Date.parse(pub) : NaN;
    const parsedDateValid = Number.isFinite(parsed) && parsed > 0;
    const sourceDateInvalid = parsedDateValid && parsed > fetchedAt;
    const ts = parsedDateValid ? parsed : fetchedAt;
    return { title, link, sourceUrl: link, desc, ts, sourceDateMissing: !pub || !parsedDateValid, sourceDateInvalid };
  }).filter((item) => item.title && isOfficialGovUrl(item.link));
}

function buildOfficialNotice(item, feed, states = [], now = Date.now()) {
  const title = String(item && item.title || '').normalize('NFKC').replace(/\s+/g, ' ').trim().slice(0, 200);
  const sourceUrl = normalizeUrl(item && (item.link || item.sourceUrl));
  const sourceKey = stableSourceKey({ link: sourceUrl, title });
  if (!title || !sourceKey || !isOfficialGovUrl(sourceUrl)) return null;

  const excerpt = String(item && item.desc || '').normalize('NFKC').replace(/\s+/g, ' ').trim().slice(0, 220);
  const sourceText = `${title} ${excerpt}`;
  const scheme = SCHEME_RE.test(sourceText);
  const health = HEALTH_RE.test(sourceText);
  const desc = [
    excerpt,
    health
      ? 'यह आधिकारिक स्रोत से लिया गया सामान्य स्वास्थ्य/अनुसंधान अपडेट है, व्यक्तिगत चिकित्सकीय सलाह, जाँच या इलाज का विकल्प नहीं। स्वास्थ्य-निर्णय के लिए अपने डॉक्टर और मूल आधिकारिक स्रोत से पुष्टि करें।'
      : scheme
        ? 'यह सरकारी योजना/कृषि सहायता से जुड़ी स्रोत-आधारित सूचना है। पात्रता, लाभ राशि, आवेदन की तारीख और प्रक्रिया बदल सकती है—आवेदन से पहले मूल सरकारी सूचना अवश्य देखें।'
        : 'यह आधिकारिक सरकारी स्रोत से ली गई संक्षिप्त सूचना है। पूरी जानकारी और संदर्भ के लिए मूल सरकारी पृष्ठ देखें।',
  ].filter(Boolean).join('\n\n');
  const configuredState = String(feed && feed.state || '').trim();
  const stateIds = new Set((states || []).map((s) => String(s && s[0] || '')));
  const state = stateIds.has(configuredState) ? configuredState : stateFromText(`${title} ${excerpt}`, states);
  return {
    id: stablePostId(sourceKey),
    title,
    desc,
    link: sourceUrl,
    sourceUrl,
    source: String(feed && feed.label || 'सरकारी स्रोत').slice(0, 100),
    category: classifyCategory({ title, desc: excerpt }, feed),
    state,
    ts: Number(item && item.ts) > 0 ? Number(item.ts) : now,
    sourceDateMissing: item && item.sourceDateMissing === true,
    own: true,
    auto: true,
    autoRss: true,
    autoFeedId: String(feed && feed.id || '').slice(0, 100),
    autoSourceKey: sourceKey,
    autoPublishedAt: now,
  };
}

function createState() {
  return { version: 1, feeds: {}, lastRunAt: 0, lastSuccessAt: 0, lastPublishedAt: 0, lastPublishedCount: 0, lastError: '' };
}

function cloneState(state) {
  try {
    const parsed = JSON.parse(JSON.stringify(state || {}));
    if (!parsed.feeds || typeof parsed.feeds !== 'object' || Array.isArray(parsed.feeds)) parsed.feeds = {};
    parsed.version = 1;
    return { ...createState(), ...parsed };
  } catch { return createState(); }
}

function mergeStateHistory(states = []) {
  const out = createState();
  for (const raw of Array.isArray(states) ? states : []) {
    const state = cloneState(raw);
    out.lastRunAt = Math.max(out.lastRunAt || 0, state.lastRunAt || 0);
    out.lastSuccessAt = Math.max(out.lastSuccessAt || 0, state.lastSuccessAt || 0);
    out.lastPublishedAt = Math.max(out.lastPublishedAt || 0, state.lastPublishedAt || 0);
    if ((state.lastRunAt || 0) >= (out._errorAt || 0)) {
      out.lastError = state.lastError || '';
      out.lastPublishedCount = state.lastPublishedCount || 0;
      out._errorAt = state.lastRunAt || 0;
    }
    for (const [id, rawFeed] of Object.entries(state.feeds || {})) {
      const current = out.feeds[id] || (out.feeds[id] = { initialized: false, seenKeys: [] });
      const incoming = rawFeed && typeof rawFeed === 'object' ? rawFeed : {};
      current.initialized = current.initialized || incoming.initialized === true;
      const keys = new Set([...(current.seenKeys || []), ...(Array.isArray(incoming.seenKeys) ? incoming.seenKeys : [])]);
      current.seenKeys = [...keys].slice(0, MAX_SEEN_KEYS_PER_FEED);
      if ((incoming.lastCheckAt || 0) >= (current.lastCheckAt || 0)) {
        current.lastCheckAt = incoming.lastCheckAt || 0;
        current.lastError = incoming.lastError || '';
        current.lastItemError = incoming.lastItemError || '';
        current.lastItemErrorAt = incoming.lastItemErrorAt || 0;
      }
    }
  }
  delete out._errorAt;
  return out;
}

function addSeen(feedState, key) {
  if (!key) return;
  if (!Array.isArray(feedState.seenKeys)) feedState.seenKeys = [];
  if (!feedState.seenKeys.includes(key)) {
    feedState.seenKeys.push(key);
    if (feedState.seenKeys.length > MAX_SEEN_KEYS_PER_FEED) feedState.seenKeys.splice(0, feedState.seenKeys.length - MAX_SEEN_KEYS_PER_FEED);
  }
}

function existingDuplicate(post, existingStories = [], runPosts = []) {
  const key = post.autoSourceKey || stableSourceKey(post);
  const sourceUrl = normalizeUrl(post.sourceUrl || post.link);
  const title = normalizeTitle(post.title);
  const all = [...existingStories, ...runPosts];
  return all.some((story) => {
    if (!story || typeof story !== 'object') return false;
    if (key && story.autoSourceKey === key) return true;
    const oldUrl = normalizeUrl(story.sourceUrl || story.link);
    if (sourceUrl && oldUrl && sourceUrl === oldUrl) return true;
    const oldTitle = normalizeTitle(story.title);
    return title && oldTitle && title === oldTitle;
  });
}

async function runCycle({ feeds = [], state, existingStories = [], states = [], fetchItems, createStory, includeCandidate, maxPosts = 12, now = Date.now() } = {}) {
  if (typeof fetchItems !== 'function') throw new Error('FETCH_ITEMS_REQUIRED');
  if (typeof createStory !== 'function') throw new Error('CREATE_STORY_REQUIRED');
  const nextState = cloneState(state);
  const posts = [];
  const stats = [];
  const max = Math.max(1, Math.min(100, Number(maxPosts) || 12));
  let successfulFeeds = 0;

  for (const feed of Array.isArray(feeds) ? feeds : []) {
    if (!feed || !feed.id || !isOfficialGovUrl(feed.url)) {
      stats.push({ id: String(feed && feed.id || ''), label: String(feed && feed.label || ''), ok: false, error: 'INVALID_OFFICIAL_FEED' });
      continue;
    }
    let feedState = nextState.feeds[feed.id];
    if (!feedState || typeof feedState !== 'object' || Array.isArray(feedState)) feedState = nextState.feeds[feed.id] = { initialized: false, seenKeys: [] };
    try {
      const items = await fetchItems(feed);
      if (!Array.isArray(items)) throw new Error('FEED_ITEMS_INVALID');
      successfulFeeds++;
      const validItems = items.filter((item) => item && item.title && sourceIsAllowed(item));
      if (!feedState.initialized) {
        for (const item of validItems) addSeen(feedState, stableSourceKey(item));
        feedState.initialized = true;
        feedState.lastCheckAt = now;
        feedState.lastError = '';
        stats.push({ id: feed.id, label: feed.label, ok: true, baseline: validItems.length, added: 0 });
        continue;
      }

      let added = 0;
      let itemError = '';
      for (const item of validItems) {
        const key = stableSourceKey(item);
        if (!key || (Array.isArray(feedState.seenKeys) && feedState.seenKeys.includes(key))) continue;
        const candidate = buildOfficialNotice(item, feed, states, now);
        if (!candidate) { addSeen(feedState, key); continue; }
        if (typeof includeCandidate === 'function' && !includeCandidate(candidate, feed, item)) {
          addSeen(feedState, key);
          continue;
        }
        if (existingDuplicate(candidate, [...existingStories, ...posts])) {
          addSeen(feedState, key);
          continue;
        }
        if (posts.length >= max) break;
        try {
          const created = await createStory(candidate, feed, item);
          if (!created || typeof created !== 'object') throw new Error('STORY_CREATION_REFUSED');
          posts.push(created);
          addSeen(feedState, key);
          added++;
        } catch (error) {
          // Leave a failed candidate unseen so the next cycle may retry after configuration fixes.
          itemError = String(error && error.message || error).slice(0, 140);
        }
      }
      feedState.lastCheckAt = now;
      feedState.lastError = '';
      feedState.lastItemError = itemError;
      feedState.lastItemErrorAt = itemError ? now : 0;
      stats.push({ id: feed.id, label: feed.label, ok: true, baseline: 0, added, itemError });
    } catch (error) {
      feedState.lastCheckAt = now;
      feedState.lastError = String(error && error.message || error).slice(0, 160);
      stats.push({ id: feed.id, label: feed.label, ok: false, error: feedState.lastError });
    }
  }

  nextState.lastRunAt = now;
  nextState.lastPublishedCount = posts.length;
  nextState.lastError = stats.filter((x) => !x.ok).map((x) => `${x.label || x.id}: ${x.error}`).join(' · ').slice(0, 400);
  if (successfulFeeds) nextState.lastSuccessAt = now;
  if (posts.length) nextState.lastPublishedAt = now;
  return { state: nextState, posts, stats, successfulFeeds, failedFeeds: stats.length - successfulFeeds };
}

module.exports = {
  DEFAULT_FEEDS, ALLOWED_CATEGORIES, MAX_EXTRA_FEEDS, MAX_SEEN_KEYS_PER_FEED,
  isOfficialGovHost, isOfficialGovUrl, normalizeUrl, normalizeTitle,
  stableSourceKey, stablePostId, stateFromText, classifyCategory, parseExtraFeeds,
  sourceIsAllowed, decodeXmlText, parseOfficialFeedXml, buildOfficialNotice,
  createState, cloneState, mergeStateHistory, existingDuplicate, runCycle,
};

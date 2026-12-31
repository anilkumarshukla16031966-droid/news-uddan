'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const publisher = require('./auto-news-publisher');

const states = [
  ['uttar-pradesh', 'उत्तर प्रदेश', 'Uttar Pradesh'],
  ['bihar', 'बिहार', 'Bihar'],
];
const pib = publisher.DEFAULT_FEEDS[0];

function item(n, title = `सरकारी घोषणा ${n}`) {
  return {
    title,
    link: `https://www.pib.gov.in/PressRelease.aspx?PRID=${n}&utm_source=test`,
    desc: 'यह मूल सरकारी स्रोत से आया छोटा विवरण है।',
    ts: Date.UTC(2026, 10, 10),
  };
}

test('only HTTPS government/NIC hosts are eligible, with redirect and port restrictions', () => {
  assert.equal(publisher.isOfficialGovUrl('https://pib.gov.in/release'), true);
  assert.equal(publisher.isOfficialGovUrl('https://www.information.up.gov.in/feed.xml'), true);
  assert.equal(publisher.isOfficialGovUrl('https://dept.nic.in/rss'), true);
  assert.equal(publisher.isOfficialGovUrl('http://pib.gov.in/rss'), false);
  assert.equal(publisher.isOfficialGovUrl('https://pib.gov.in.evil.example/feed'), false);
  assert.equal(publisher.isOfficialGovUrl('https://pib.gov.in:8443/feed'), false);
  assert.equal(publisher.isOfficialGovUrl('https://user:pass@pib.gov.in/feed'), false);
  assert.equal(publisher.isOfficialGovUrl('https://www.who.int/rss'), false);
});

test('RSS and Atom parsing keeps official links, dates, short excerpts, and drops external redirects/content', () => {
  const now = Date.UTC(2026, 11, 12, 12, 0, 0);
  const rss = `<?xml version="1.0"?><rss><channel>
    <item><title><![CDATA[उत्तर प्रदेश में स्वास्थ्य योजना अपडेट]]></title><link>https://pib.gov.in/release.aspx?id=1&amp;utm_source=feed</link><description><![CDATA[<p>सरकारी विवरण &amp; तारीख 12 दिसंबर।</p>]]></description><pubDate>Sat, 12 Dec 2026 11:30:00 +0530</pubDate></item>
    <item><title>बाहरी लिंक</title><link>https://example.com/story</link></item>
    <item><title>बिना लिंक</title><description>न link</description></item>
  </channel></rss>`;
  const parsed = publisher.parseOfficialFeedXml(rss, pib, now);
  assert.equal(parsed.length, 1);
  assert.equal(parsed[0].title, 'उत्तर प्रदेश में स्वास्थ्य योजना अपडेट');
  assert.equal(parsed[0].link, 'https://pib.gov.in/release.aspx?id=1');
  assert.equal(parsed[0].desc, 'सरकारी विवरण & तारीख 12 दिसंबर।');
  assert.equal(parsed[0].ts, Math.min(Date.parse('Sat, 12 Dec 2026 11:30:00 +0530'), now));
  assert.equal(parsed[0].sourceDateMissing, false);

  const atom = `<feed xmlns="http://www.w3.org/2005/Atom"><entry><title>ICMR health research update</title><link rel="self" href="https://www.pib.gov.in/self"/><link rel="alternate" href="https://www.icmr.gov.in/release/2"/><summary>Short research excerpt.</summary><updated>2026-12-12T06:00:00Z</updated></entry></feed>`;
  const atomItems = publisher.parseOfficialFeedXml(atom, { ...pib, url: 'https://www.icmr.gov.in/feed.xml' }, now);
  assert.equal(atomItems.length, 1);
  assert.equal(atomItems[0].link, 'https://icmr.gov.in/release/2');
  assert.equal(atomItems[0].sourceDateMissing, false);
  assert.throws(() => publisher.parseOfficialFeedXml('<rss/>', { url: 'https://example.com/rss' }, now), /INVALID_OFFICIAL_FEED_URL/);
  assert.throws(() => publisher.parseOfficialFeedXml('<html><title>Oops</title></html>', pib, now), /OFFICIAL_FEED_FORMAT_INVALID/);
});

test('future-dated RSS items retain their timestamp and are marked invalid instead of being made current', () => {
  const now = Date.UTC(2026, 11, 12, 12, 0, 0);
  const rss = `<rss><channel><item><title>स्वास्थ्य विभाग की घोषणा</title><link>https://pib.gov.in/release/future</link><description>स्वास्थ्य विभाग ने नागरिकों के लिए नई आधिकारिक जानकारी साझा की है।</description><pubDate>Sun, 13 Dec 2026 12:00:00 +0000</pubDate></item></channel></rss>`;
  const [parsed] = publisher.parseOfficialFeedXml(rss, pib, now);
  assert.equal(parsed.ts, Date.UTC(2026, 11, 13, 12, 0, 0));
  assert.equal(parsed.sourceDateInvalid, true);
  assert.equal(parsed.sourceDateMissing, false);
});

test('extra feed configuration is additive, stable, state-aware and rejects non-government sources', () => {
  const feeds = publisher.parseExtraFeeds([
    { label: 'UP IPRD releases', url: 'https://information.up.gov.in/rss.xml', category: 'rajya', state: 'uttar-pradesh' },
    { label: 'UP IPRD duplicate with tracking', url: 'https://information.up.gov.in/rss.xml?utm_source=x', category: 'rajya', state: 'uttar-pradesh' },
  ], states);
  assert.equal(feeds.length, 1);
  assert.equal(feeds[0].label, 'UP IPRD releases');
  assert.equal(feeds[0].state, 'uttar-pradesh');
  assert.equal(feeds[0].official, true);
  assert.throws(() => publisher.parseExtraFeeds([{ label: 'Google News', url: 'https://news.google.com/rss', category: 'desh' }], states), /HTTPS_GOV_IN_OR_NIC_IN/);
  assert.throws(() => publisher.parseExtraFeeds([{ label: 'Invalid state', url: 'https://info.gov.in/rss', state: 'unknown' }], states), /FEED_STATE_INVALID/);
  assert.throws(() => publisher.parseExtraFeeds('not-json', states), /INVALID_JSON/);
});

test('health, subsidy, and UP tags are classified from source material without adding claims', () => {
  const health = publisher.buildOfficialNotice({ ...item(10, 'ICMR health research in Uttar Pradesh'), sourceDateMissing: true }, pib, states, Date.UTC(2026, 11, 12));
  assert.equal(health.category, 'sehat');
  assert.equal(health.state, 'uttar-pradesh');
  assert.equal(health.autoRss, true);
  assert.equal(health.sourceDateMissing, true);
  assert.ok(health.desc.includes('व्यक्तिगत चिकित्सकीय सलाह'));
  assert.equal(health.title, 'ICMR health research in Uttar Pradesh');
  assert.ok(health.desc.includes('मूल आधिकारिक स्रोत'));

  const subsidy = publisher.buildOfficialNotice({ ...item(11, 'Fertilizer subsidy for farmers'), desc: 'Nutrient-Based Subsidy rates approved.' }, pib, states);
  assert.equal(subsidy.category, 'krishi');
  assert.ok(subsidy.desc.includes('पात्रता'));
  assert.equal(publisher.classifyCategory({ title: 'Health research and hospital update' }), 'sehat');
});

test('first run establishes a no-publish baseline; genuinely new RSS items publish once and remain deduplicated', async () => {
  let current = [item(1)];
  let calls = 0;
  const first = await publisher.runCycle({
    feeds: [pib], state: publisher.createState(), existingStories: [], states,
    fetchItems: async () => current,
    createStory: async (candidate) => { calls++; return candidate; },
    now: 1000,
  });
  assert.equal(first.posts.length, 0);
  assert.equal(calls, 0);
  assert.equal(first.state.feeds[pib.id].initialized, true);
  assert.equal(first.stats[0].baseline, 1);

  current = [item(1), item(2, 'नई सरकारी स्वास्थ्य योजना in Uttar Pradesh')];
  const second = await publisher.runCycle({
    feeds: [pib], state: first.state, existingStories: [], states,
    fetchItems: async () => current,
    createStory: async (candidate) => { calls++; return candidate; },
    now: 2000,
  });
  assert.equal(second.posts.length, 1);
  assert.equal(second.posts[0].id, publisher.stablePostId(publisher.stableSourceKey(item(2, 'नई सरकारी स्वास्थ्य योजना in Uttar Pradesh'))));
  assert.equal(calls, 1);

  const archivedStory = { ...second.posts[0], hidden: true };
  const third = await publisher.runCycle({
    feeds: [pib], state: second.state, existingStories: [archivedStory], states,
    fetchItems: async () => current,
    createStory: async (candidate) => { calls++; return candidate; },
    now: 3000,
  });
  assert.equal(third.posts.length, 0);
  assert.equal(calls, 1);
});

test('candidate filter skips non-health items and records them as seen without discarding health updates', async () => {
  const state = publisher.createState();
  state.feeds[pib.id] = { initialized: true, seenKeys: [] };
  const general = item(41, 'नई आर्थिक नीति की घोषणा');
  const health = item(42, 'स्वास्थ्य विभाग का नया टीकाकरण अभियान');
  let created = 0;
  const result = await publisher.runCycle({
    feeds: [pib], state, states,
    fetchItems: async () => [general, health],
    includeCandidate: (candidate) => candidate.category === 'sehat',
    createStory: async (candidate) => { created++; return candidate; },
    now: Date.UTC(2026, 11, 12),
  });
  assert.equal(result.posts.length, 1);
  assert.equal(result.posts[0].category, 'sehat');
  assert.equal(created, 1);
  const seen = result.state.feeds[pib.id].seenKeys;
  assert.ok(seen.includes(publisher.stableSourceKey(general)));
  assert.ok(seen.includes(publisher.stableSourceKey(health)));
});

test('stable links deduplicate across feed-state loss, tracking parameters, and repeated titles', async () => {
  const story = item(20, 'एक ही आधिकारिक खबर');
  const alreadyPublished = { id: 'manual-story', title: story.title, sourceUrl: 'https://pib.gov.in/PressRelease.aspx?PRID=20&utm_medium=mail', hidden: true };
  const result = await publisher.runCycle({
    feeds: [pib], state: publisher.createState(), existingStories: [alreadyPublished], states,
    fetchItems: async () => [story], createStory: async (candidate) => candidate, now: 1000,
  });
  assert.equal(result.posts.length, 0);
  assert.equal(result.state.feeds[pib.id].initialized, true);
});

test('failed local story creation does not mark a new item as seen and can retry', async () => {
  const firstState = publisher.createState();
  firstState.feeds[pib.id] = { initialized: true, seenKeys: [] };
  const fresh = item(30, 'नई सरकारी रिपोर्ट');
  const failed = await publisher.runCycle({
    feeds: [pib], state: firstState, states,
    fetchItems: async () => [fresh], createStory: async () => { throw new Error('translation unavailable'); }, now: 5000,
  });
  const key = publisher.stableSourceKey(fresh);
  assert.equal(failed.posts.length, 0);
  assert.equal(failed.state.feeds[pib.id].seenKeys.includes(key), false);
  assert.equal(failed.stats[0].itemError, 'translation unavailable');
  assert.equal(failed.state.feeds[pib.id].lastItemError, 'translation unavailable');
  const retried = await publisher.runCycle({
    feeds: [pib], state: failed.state, states,
    fetchItems: async () => [fresh], createStory: async (candidate) => candidate, now: 6000,
  });
  assert.equal(retried.posts.length, 1);
  assert.equal(retried.state.feeds[pib.id].seenKeys.includes(key), true);
  assert.equal(retried.state.feeds[pib.id].lastItemError, '');
});

test('state history merges seen keys across snapshots and caps only the dedupe ledger', () => {
  const older = publisher.createState();
  older.feeds[pib.id] = { initialized: true, seenKeys: ['older-key'], lastCheckAt: 1 };
  const newer = publisher.createState();
  newer.feeds[pib.id] = { initialized: true, seenKeys: ['newer-key'], lastCheckAt: 2 };
  const merged = publisher.mergeStateHistory([newer, older]);
  assert.deepEqual(merged.feeds[pib.id].seenKeys, ['newer-key', 'older-key']);
  const capped = publisher.mergeStateHistory([{ feeds: { x: { initialized: true, seenKeys: Array.from({ length: 51000 }, (_, i) => String(i)) } } }]);
  assert.equal(capped.feeds.x.seenKeys.length, publisher.MAX_SEEN_KEYS_PER_FEED);
});

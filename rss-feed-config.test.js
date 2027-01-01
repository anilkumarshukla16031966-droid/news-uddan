'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { FEEDS } = require('./rss-feed-config');

test('RSS config replaces the three failing TOI categories and keeps Hindi/local coverage', () => {
  assert.equal(FEEDS.length, 17);
  const find = (category, urlPart) => FEEDS.find((feed) => feed.category === category && feed.url.includes(urlPart));

  assert.ok(find('business', 'thehindubusinessline.com/feeder/default.rss'));
  assert.ok(find('khel', 'sportstar.thehindu.com/feeder/default.rss'));
  assert.ok(find('manoranjan', 'thehindu.com/entertainment/feeder/default.rss'));
  assert.ok(FEEDS.some((feed) => feed.category === 'lucknow' && /news\.google\.com\/rss\/search\?q=lucknow/i.test(feed.url)));
  assert.ok(FEEDS.some((feed) => feed.category === 'lucknow' && /%E0%A4%89%E0%A4%A4%E0%A5%8D%E0%A4%A4%E0%A4%B0/i.test(feed.url)));

  const stillFailingToi = FEEDS.filter((feed) => /timesofindia\.indiatimes\.com\/rssfeeds\/(?:1898055|4719148|1081479906)\.cms/i.test(feed.url));
  assert.deepEqual(stillFailingToi, []);
});

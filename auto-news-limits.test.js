'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const limits = require('./auto-news-limits');

const istBeforeMidnight = Date.UTC(2026, 11, 12, 18, 29, 59);
const istAfterMidnight = Date.UTC(2026, 11, 12, 18, 30, 1);

function post(id, autoPublishedAt, overrides = {}) {
  return { id, auto: true, autoRss: true, autoPublishedAt, ts: autoPublishedAt, ...overrides };
}

test('daily automatic-post cap counts by India time and resets at midnight IST', () => {
  assert.equal(limits.istYmd(istBeforeMidnight), '2026-12-12');
  assert.equal(limits.istYmd(istAfterMidnight), '2026-12-13');
  const stories = [
    post('a', istBeforeMidnight - 1000),
    post('b', istBeforeMidnight - 500),
    post('old-day', istBeforeMidnight - 24 * 60 * 60 * 1000),
    post('manual', istBeforeMidnight - 100, { autoRss: false }),
  ];
  assert.equal(limits.countPublishedToday(stories, istBeforeMidnight), 2);
  assert.equal(limits.remainingPostsToday(stories, istBeforeMidnight, 8), 6);
  assert.equal(limits.maxPostsForCycle(stories, istBeforeMidnight, 4, 8), 4);
  assert.equal(limits.maxPostsForCycle(stories, istBeforeMidnight, 20, 2), 0);
  assert.equal(limits.countPublishedToday(stories, istAfterMidnight), 0);
  assert.equal(limits.remainingPostsToday(stories, istAfterMidnight, 8), 8);
});

test('expired automatic posts do not consume the current daily allowance; manual posts never count', () => {
  const now = Date.UTC(2026, 11, 12, 12, 0, 0);
  const expired = post('expired', now - 8 * 24 * 60 * 60 * 1000);
  const manual = { id: 'manual', ts: now, own: true };
  const current = post('current', now);
  assert.equal(limits.countPublishedToday([expired, manual, current], now), 1);
  assert.equal(limits.remainingPostsToday([expired, manual, current], now, 1), 0);
});

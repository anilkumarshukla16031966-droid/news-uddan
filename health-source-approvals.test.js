'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const approvals = require('./health-source-approvals');

const now = Date.UTC(2026, 11, 12, 12, 0, 0);
const feed = {
  id: 'pib-hindi',
  label: 'PIB Hindi',
  url: 'https://www.pib.gov.in/RssMain.aspx?ModId=6&Lang=2&Regid=3',
};
const manifestRow = {
  feedId: feed.id,
  feedUrl: feed.url,
  itemHosts: ['www.pib.gov.in', 'pib.gov.in'],
  contentScope: ['health-update', 'health-awareness'],
  termsUrl: 'https://www.pib.gov.in/content/102_2_Copyright-Policy.aspx?reg=3&lang=1',
  reuseBasis: 'Reviewed the official reuse policy; reuse is limited to attributable government-owned content.',
  reuseConfirmed: true,
  thirdPartyExcluded: true,
  approvedBy: 'Health desk operator',
  approvedAt: '2026-12-01',
  expiresAt: '2027-11-30',
};
const item = {
  title: 'स्वास्थ्य विभाग ने टीकाकरण जागरूकता अभियान जारी किया',
  desc: 'स्वास्थ्य विभाग ने नागरिकों के लिए टीकाकरण जागरूकता अभियान के बारे में आधिकारिक जानकारी जारी की है।',
  link: 'https://www.pib.gov.in/release/health',
};

test('source approval manifest must explicitly cover each configured feed and have current reuse evidence', () => {
  const ready = approvals.validateManifest([manifestRow], [feed], now);
  assert.equal(ready.ready, true);
  assert.deepEqual(ready.missingFeedIds, []);
  assert.equal(approvals.approvalForFeed(ready, feed).feedId, feed.id);

  const missing = approvals.validateManifest([], [feed], now);
  assert.equal(missing.ready, false);
  assert.deepEqual(missing.missingFeedIds, [feed.id]);

  const expired = approvals.validateManifest([{ ...manifestRow, expiresAt: '2026-12-10' }], [feed], now);
  assert.equal(expired.ready, false);
  assert.ok(expired.errors.some((error) => error.startsWith('approval-review-date-invalid:')));

  const mismatched = approvals.validateManifest([{ ...manifestRow, feedUrl: 'https://evil.gov.in/rss' }], [feed], now);
  assert.equal(mismatched.ready, false);
  assert.ok(mismatched.errors.some((error) => error.startsWith('feed-url-mismatch:')));
});

test('a source item must match the approved exact government host and its granted health content scope', () => {
  const status = approvals.validateManifest([manifestRow], [feed], now);
  assert.equal(approvals.isApprovedItem(status, feed, item, 'health-awareness'), true);
  assert.equal(approvals.isApprovedItem(status, feed, item, 'health-update'), true);
  assert.equal(approvals.isApprovedItem(status, feed, item, 'rajya'), false);
  assert.equal(approvals.isApprovedItem(status, feed, { ...item, link: 'https://pib.gov.in.evil.example/health' }, 'health-update'), false);
  assert.equal(approvals.isApprovedItem(status, feed, { ...item, link: 'https://other.gov.in/health' }, 'health-update'), false);
  assert.equal(approvals.isApprovedItem(status, feed, { ...item, link: 'http://www.pib.gov.in/health' }, 'health-update'), false);

  const updatesOnly = approvals.validateManifest([{ ...manifestRow, contentScope: ['health-update'] }], [feed], now);
  assert.equal(approvals.isApprovedItem(updatesOnly, feed, item, 'health-awareness'), false);
  assert.equal(approvals.isApprovedItem(updatesOnly, feed, item, 'health-update'), true);
});

test('missing reuse confirmation, invalid policy URL, or absent human reviewer keeps the map locked', () => {
  for (const row of [
    { ...manifestRow, reuseConfirmed: false },
    { ...manifestRow, thirdPartyExcluded: false },
    { ...manifestRow, termsUrl: 'https://example.com/policy' },
    { ...manifestRow, approvedBy: '' },
    { ...manifestRow, contentScope: ['all-news'] },
  ]) {
    assert.equal(approvals.validateManifest([row], [feed], now).ready, false);
  }
});

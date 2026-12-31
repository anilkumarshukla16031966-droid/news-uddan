'use strict';

const { URL } = require('node:url');
const publisher = require('./auto-news-publisher');

const MAX_APPROVALS = 80;
const MAX_REVIEW_AGE_MS = 366 * 24 * 60 * 60 * 1000;
const CONTENT_SCOPES = new Set(['health-update', 'health-awareness']);

function parseIsoDate(value) {
  const text = String(value || '').trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) return 0;
  const timestamp = Date.parse(`${text}T00:00:00.000Z`);
  if (!Number.isFinite(timestamp) || new Date(timestamp).toISOString().slice(0, 10) !== text) return 0;
  return timestamp;
}

function normalizeItemHost(value) {
  const host = String(value || '').trim().toLowerCase().replace(/\.$/, '');
  if (!host || host.includes('*') || host.includes('/') || host.includes(':') || !publisher.isOfficialGovHost(host)) return '';
  return host;
}

function validateManifest(raw, feeds = [], now = Date.now()) {
  const errors = [];
  const expectedFeeds = Array.isArray(feeds) ? feeds.filter((feed) => feed && feed.id) : [];
  if (!Array.isArray(raw)) {
    return { ready: false, approvals: [], missingFeedIds: expectedFeeds.map((feed) => String(feed.id)), errors: ['manifest-not-array'] };
  }
  if (raw.length > MAX_APPROVALS) errors.push('too-many-approval-entries');

  const expectedById = new Map(expectedFeeds.map((feed) => [String(feed.id), feed]));
  const approvals = [];
  const seen = new Set();

  for (const row of raw.slice(0, MAX_APPROVALS)) {
    if (!row || typeof row !== 'object' || Array.isArray(row)) { errors.push('entry-invalid'); continue; }
    const feedId = String(row.feedId || '').trim();
    if (!feedId || seen.has(feedId)) { errors.push('entry-feed-id-missing-or-duplicate'); continue; }
    seen.add(feedId);
    const feed = expectedById.get(feedId);
    if (!feed) { errors.push('entry-feed-not-configured'); continue; }

    const expectedUrl = publisher.normalizeUrl(feed.url);
    const recordedUrl = publisher.normalizeUrl(row.feedUrl);
    if (!expectedUrl || !recordedUrl || recordedUrl !== expectedUrl) errors.push(`feed-url-mismatch:${feedId}`);

    const itemHosts = [...new Set((Array.isArray(row.itemHosts) ? row.itemHosts : []).map(normalizeItemHost).filter(Boolean))];
    if (!itemHosts.length || itemHosts.length !== (Array.isArray(row.itemHosts) ? new Set(row.itemHosts.map((x) => String(x || '').toLowerCase().replace(/\.$/, ''))).size : 0)) {
      errors.push(`item-hosts-invalid:${feedId}`);
    }

    const contentScope = [...new Set((Array.isArray(row.contentScope) ? row.contentScope : []).map((x) => String(x || '').trim()))];
    if (!contentScope.length || contentScope.some((scope) => !CONTENT_SCOPES.has(scope))) errors.push(`content-scope-invalid:${feedId}`);

    const termsUrl = String(row.termsUrl || '').trim();
    if (!publisher.isOfficialGovUrl(termsUrl)) errors.push(`terms-url-not-official:${feedId}`);
    const reuseBasis = String(row.reuseBasis || '').trim().replace(/\s+/g, ' ');
    if (reuseBasis.length < 30 || reuseBasis.length > 500) errors.push(`reuse-basis-missing:${feedId}`);
    if (row.reuseConfirmed !== true || row.thirdPartyExcluded !== true) errors.push(`reuse-confirmation-missing:${feedId}`);

    const approvedBy = String(row.approvedBy || '').trim().slice(0, 100);
    const approvedAt = parseIsoDate(row.approvedAt);
    const expiresAt = parseIsoDate(row.expiresAt);
    if (approvedBy.length < 3 || !approvedAt || !expiresAt || approvedAt > now || expiresAt <= now ||
        expiresAt <= approvedAt || expiresAt - approvedAt > MAX_REVIEW_AGE_MS || now - approvedAt > MAX_REVIEW_AGE_MS) {
      errors.push(`approval-review-date-invalid:${feedId}`);
    }

    approvals.push({
      feedId,
      feedUrl: expectedUrl,
      itemHosts,
      contentScope: contentScope.filter((scope) => CONTENT_SCOPES.has(scope)),
      termsUrl,
      reuseBasis,
      reuseConfirmed: row.reuseConfirmed === true,
      thirdPartyExcluded: row.thirdPartyExcluded === true,
      approvedBy,
      approvedAt: approvedAt ? new Date(approvedAt).toISOString().slice(0, 10) : '',
      expiresAt: expiresAt ? new Date(expiresAt).toISOString().slice(0, 10) : '',
    });
  }

  const missingFeedIds = expectedFeeds.map((feed) => String(feed.id)).filter((id) => !seen.has(id));
  if (missingFeedIds.length) errors.push('configured-feed-missing-approval');
  const ready = expectedFeeds.length > 0 && raw.length === expectedFeeds.length && missingFeedIds.length === 0 && errors.length === 0;
  return { ready, approvals, missingFeedIds, errors: [...new Set(errors)].slice(0, 80) };
}

function approvalForFeed(manifestStatus, feed) {
  if (!manifestStatus || !Array.isArray(manifestStatus.approvals) || !feed) return null;
  return manifestStatus.approvals.find((row) => row.feedId === String(feed.id) && row.feedUrl === publisher.normalizeUrl(feed.url)) || null;
}

function isApprovedItem(manifestStatus, feed, item, contentType) {
  const approval = approvalForFeed(manifestStatus, feed);
  if (!approval || !item || !CONTENT_SCOPES.has(String(contentType || ''))) return false;
  if (!approval.contentScope.includes(String(contentType))) return false;
  const sourceUrl = String(item.link || item.sourceUrl || '').trim();
  if (!publisher.isOfficialGovUrl(sourceUrl)) return false;
  try {
    const host = new URL(sourceUrl).hostname.toLowerCase().replace(/\.$/, '');
    return approval.itemHosts.includes(host);
  } catch { return false; }
}

module.exports = {
  MAX_APPROVALS,
  MAX_REVIEW_AGE_MS,
  CONTENT_SCOPES,
  parseIsoDate,
  normalizeItemHost,
  validateManifest,
  approvalForFeed,
  isApprovedItem,
};

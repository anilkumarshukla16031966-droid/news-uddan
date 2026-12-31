'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const retention = require('./auto-news-retention');

const DAY = 24 * 60 * 60 * 1000;

test('only bot posts expire at seven days; manual and manually edited posts are kept', () => {
  const now = 2_000_000_000_000;
  const expiredAt = now - retention.AUTO_NEWS_RETENTION_MS;
  const result = retention.filterExpiredAutomaticNews([
    { id: 'rss-old', auto: true, autoRss: true, autoPublishedAt: expiredAt, ts: expiredAt },
    { id: 'legacy-old', auto: true, autoDay: 'old-day', ts: expiredAt - 1 },
    { id: 'manual-old', own: true, ts: expiredAt - 10 * DAY },
    { id: 'edited-auto-old', own: true, auto: true, manuallyEdited: true, ts: expiredAt - 10 * DAY },
    { id: 'rss-fresh', auto: true, autoRss: true, autoPublishedAt: now - 2 * DAY, ts: now - 2 * DAY },
    { id: 'bad-timestamp', auto: true, ts: 0 },
  ], now);

  assert.deepEqual(result.expiredIds.sort(), ['legacy-old', 'rss-old']);
  assert.equal(result.removed, 2);
  assert.deepEqual(result.items.map((item) => item.id), ['manual-old', 'edited-auto-old', 'rss-fresh', 'bad-timestamp']);
});

test('private snapshots are scrubbed of expired auto stories while all manual stories remain', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'news-uddan-retention-'));
  const activeFile = path.join(root, 'own-news.json');
  const backupDir = path.join(root, '.private-backups');
  fs.mkdirSync(backupDir, { recursive: true, mode: 0o700 });
  const now = 2_000_000_000_000;
  const oldAt = now - retention.AUTO_NEWS_RETENTION_MS - 1;
  const oldAuto = { id: 'auto-1', title: 'old automatic', desc: 'REMOVE THIS BODY', auto: true, autoRss: true, autoPublishedAt: oldAt, ts: oldAt };
  const manual = { id: 'manual-1', title: 'keep manual', desc: 'KEEP THIS BODY', ts: oldAt - 30 * DAY };
  const freshAuto = { id: 'auto-2', title: 'fresh automatic', desc: 'KEEP THIS FRESH BODY', auto: true, autoRss: true, autoPublishedAt: now - DAY, ts: now - DAY };
  const state = { seen: { 'source-key-hash': true } };
  fs.writeFileSync(activeFile, JSON.stringify({ items: [oldAuto, manual, freshAuto], autoNewsState: state }), { mode: 0o600 });
  fs.writeFileSync(path.join(backupDir, 'own-news.2026-01-01.json'), JSON.stringify({ items: [oldAuto, manual], autoNewsState: state }), { mode: 0o600 });

  const result = retention.scrubExpiredAutomaticNewsFiles({ activeFile, backupDir, now });
  assert.equal(result.ok, true);
  assert.equal(result.filesChanged, 2);
  assert.equal(result.removed, 2);
  assert.deepEqual(result.expiredIds, ['auto-1']);
  for (const file of [activeFile, path.join(backupDir, 'own-news.2026-01-01.json')]) {
    const doc = JSON.parse(fs.readFileSync(file, 'utf8'));
    assert.deepEqual(doc.items.map((item) => item.id), file === activeFile ? ['manual-1', 'auto-2'] : ['manual-1']);
    assert.equal(JSON.stringify(doc).includes('REMOVE THIS BODY'), false);
    assert.equal(doc.autoNewsState.seen['source-key-hash'], true);
  }
  fs.rmSync(root, { recursive: true, force: true });
});

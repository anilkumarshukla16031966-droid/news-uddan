'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const AUTO_NEWS_RETENTION_MS = 7 * 24 * 60 * 60 * 1000;

function isAutomaticNews(item) {
  return !!item && typeof item === 'object' && item.manuallyEdited !== true &&
    (item.auto === true || item.autoRss === true);
}

function publishedAt(item) {
  const value = Number(item && (item.autoPublishedAt || item.ts || item.publishedAt || 0));
  return Number.isFinite(value) && value > 0 ? value : 0;
}

function isExpiredAutomaticNews(item, now = Date.now()) {
  if (!isAutomaticNews(item)) return false;
  const at = publishedAt(item);
  return at > 0 && Number(now) - at >= AUTO_NEWS_RETENTION_MS;
}

function filterExpiredAutomaticNews(items, now = Date.now()) {
  const kept = [];
  const expiredIds = new Set();
  let removed = 0;
  for (const item of Array.isArray(items) ? items : []) {
    if (isExpiredAutomaticNews(item, now)) {
      removed++;
      if (item && item.id != null && String(item.id)) expiredIds.add(String(item.id));
    } else kept.push(item);
  }
  return { items: kept, expiredIds: [...expiredIds], removed };
}

function safeRewriteJson(file, value) {
  const temp = `${file}.${process.pid}.${crypto.randomBytes(6).toString('hex')}.tmp`;
  try {
    fs.writeFileSync(temp, JSON.stringify(value), { encoding: 'utf8', mode: 0o600, flag: 'wx' });
    fs.renameSync(temp, file);
    try { fs.chmodSync(file, 0o600); } catch {}
  } catch (error) {
    try { fs.unlinkSync(temp); } catch {}
    throw error;
  }
}

function ownNewsFiles(activeFile, backupDir) {
  const files = [];
  if (activeFile && fs.existsSync(activeFile)) files.push(activeFile);
  if (backupDir && fs.existsSync(backupDir)) {
    for (const name of fs.readdirSync(backupDir)) {
      if (name.startsWith('own-news.') && name.endsWith('.json')) files.push(path.join(backupDir, name));
    }
  }
  return [...new Set(files)];
}

// Scrub the expired auto-story text from the active own-news file and every local
// private own-news snapshot, while preserving every manually authored/edited story.
// The separate RSS seen-key ledger remains intact (it contains hashes, not story text).
function scrubExpiredAutomaticNewsFiles({ activeFile, backupDir, now = Date.now() } = {}) {
  const files = ownNewsFiles(activeFile, backupDir);
  const docs = [];
  const errors = [];
  const expiredIds = new Set();

  for (const file of files) {
    try {
      const doc = JSON.parse(fs.readFileSync(file, 'utf8'));
      if (!doc || !Array.isArray(doc.items)) continue;
      docs.push({ file, doc });
      for (const item of doc.items) {
        if (isExpiredAutomaticNews(item, now) && item && item.id != null && String(item.id)) {
          expiredIds.add(String(item.id));
        }
      }
    } catch (error) {
      errors.push({ file, error: String(error && error.message || error).slice(0, 160) });
    }
  }

  let removed = 0;
  let filesChanged = 0;
  for (const { file, doc } of docs) {
    const before = doc.items.length;
    const items = doc.items.filter((item) => {
      if (!isAutomaticNews(item)) return true;
      const idExpired = item && item.id != null && expiredIds.has(String(item.id));
      return !idExpired && !isExpiredAutomaticNews(item, now);
    });
    if (items.length === before) continue;
    removed += before - items.length;
    try {
      safeRewriteJson(file, { ...doc, items });
      filesChanged++;
    } catch (error) {
      errors.push({ file, error: String(error && error.message || error).slice(0, 160) });
    }
  }

  return { filesScanned: files.length, filesChanged, removed, expiredIds: [...expiredIds], errors, ok: errors.length === 0 };
}

module.exports = {
  AUTO_NEWS_RETENTION_MS,
  isAutomaticNews,
  isExpiredAutomaticNews,
  filterExpiredAutomaticNews,
  scrubExpiredAutomaticNewsFiles,
};

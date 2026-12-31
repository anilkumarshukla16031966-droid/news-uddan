'use strict';

const autoNewsRetention = require('./auto-news-retention');

function istYmd(value) {
  const date = value instanceof Date ? value : new Date(Number(value));
  if (!Number.isFinite(date.getTime())) return '';
  const ist = new Date(date.getTime() + (330 + date.getTimezoneOffset()) * 60000);
  return `${ist.getFullYear()}-${String(ist.getMonth() + 1).padStart(2, '0')}-${String(ist.getDate()).padStart(2, '0')}`;
}

function countPublishedToday(items, now = Date.now()) {
  const today = istYmd(now);
  const activeItems = autoNewsRetention.filterExpiredAutomaticNews(items, Number(now)).items;
  return activeItems.filter((item) => item && item.autoRss === true && Number(item.autoPublishedAt) > 0 &&
    istYmd(Number(item.autoPublishedAt)) === today).length;
}

function remainingPostsToday(items, now = Date.now(), maxPerDay = 8) {
  const maximum = Math.max(0, Math.floor(Number(maxPerDay) || 0));
  return Math.max(0, maximum - countPublishedToday(items, now));
}

function maxPostsForCycle(items, now = Date.now(), maxPerRun = 8, maxPerDay = 8) {
  const perRun = Math.max(0, Math.floor(Number(maxPerRun) || 0));
  return Math.min(perRun, remainingPostsToday(items, now, maxPerDay));
}

module.exports = { istYmd, countPublishedToday, remainingPostsToday, maxPostsForCycle };

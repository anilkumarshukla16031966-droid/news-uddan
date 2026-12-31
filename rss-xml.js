'use strict';

function getTag(xml, tag) {
  const safeTag = String(tag).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const re = new RegExp('<' + safeTag + '[^>]*>([\\s\\S]*?)</' + safeTag + '>', 'i');
  const match = String(xml || '').match(re);
  return match ? match[1] : '';
}

module.exports = { getTag };

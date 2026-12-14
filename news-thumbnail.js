'use strict';

function decodeXml(value) {
  return String(value || '')
    .replace(/<!\[CDATA\[/gi, '')
    .replace(/\]\]>/g, '')
    .replace(/&amp;/gi, '&')
    .replace(/&quot;/gi, '"')
    .replace(/&apos;|&#39;/gi, "'")
    .replace(/&#x26;/gi, '&')
    .replace(/&#38;/g, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .trim();
}

function normalizeImageUrl(value) {
  const decoded = decodeXml(value);
  try {
    const url = new URL(decoded);
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) return '';
    return url.toString();
  } catch { return ''; }
}

function getAttribute(attributes, name) {
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const match = String(attributes || '').match(new RegExp(`(?:^|\\s)${escaped}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`, 'i'));
  return match ? (match[1] == null ? match[2] : match[1]) : '';
}

function isImageCandidate(tag, attributes, candidate) {
  if (tag === 'media:thumbnail' || tag === 'itunes:image') return true;
  const type = getAttribute(attributes, 'type').toLowerCase();
  const medium = getAttribute(attributes, 'medium').toLowerCase();
  if (type) return /^image\//.test(type);
  if (medium) return medium === 'image';
  return /\.(?:jpe?g|png|webp|gif|avif|bmp|svg)(?:[?#]|$)/i.test(candidate);
}

function extractFeedImage(block) {
  const xml = String(block || '');
  const candidates = [];
  const tagPattern = /<(media:content|media:thumbnail|enclosure|itunes:image)\b([^>]*?)\/?\s*>/gi;
  for (const match of xml.matchAll(tagPattern)) {
    const tag = match[1].toLowerCase();
    const attrs = match[2] || '';
    const candidate = getAttribute(attrs, 'url') || getAttribute(attrs, 'href') || getAttribute(attrs, 'src');
    if (!candidate || !isImageCandidate(tag, attrs, candidate)) continue;
    candidates.push(candidate);
  }

  // RSS providers often place images in description/content HTML rather than a media tag.
  const contentPattern = /<(description|content:encoded|content)\b[^>]*>([\s\S]*?)<\/\1\s*>/gi;
  for (const content of xml.matchAll(contentPattern)) {
    const html = decodeXml(content[2]);
    const imagePattern = /<(?:img|source)\b[^>]*?\b(?:src|data-src)\s*=\s*(?:"([^"]+)"|'([^']+)')/gi;
    for (const image of html.matchAll(imagePattern)) candidates.push(image[1] == null ? image[2] : image[1]);
  }

  for (const candidate of candidates) {
    const normalized = normalizeImageUrl(candidate);
    if (normalized) return normalized;
  }
  return '';
}

module.exports = { decodeXml, normalizeImageUrl, extractFeedImage };

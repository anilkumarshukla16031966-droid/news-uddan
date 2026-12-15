'use strict';

// Optional private Cloudflare R2 image storage. R2 credentials stay server-side;
// public articles use this app's /media/r2/... proxy rather than a public bucket URL.
const crypto = require('crypto');
const { Readable } = require('stream');

const DEFAULT_MAX_IMAGE_BYTES = 10 * 1024 * 1024;
const ALLOWED_PREFIX_SEGMENT = /^[a-z0-9][a-z0-9._-]{0,62}$/;
const ALLOWED_BUCKET = /^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/;
const ALLOWED_IMAGE = /^([a-f0-9]{32})\.(jpg|png|webp)$/;
const EMPTY_SHA256 = crypto.createHash('sha256').update('').digest('hex');

class R2MediaError extends Error {
  constructor(statusCode, message) { super(message); this.statusCode = statusCode; }
}

function createCloudflareR2MediaStore({ env = process.env, fetchImpl = globalThis.fetch, now = () => new Date() } = {}) {
  function positiveInteger(value, fallback) {
    const n = Number(value);
    return Number.isSafeInteger(n) && n > 0 ? n : fallback;
  }

  function config() {
    const requested = String(env.R2_MEDIA_ENABLED || '0') === '1';
    const accountId = String(env.R2_ACCOUNT_ID || '').trim().toLowerCase();
    const bucket = String(env.R2_BUCKET || '').trim();
    const accessKeyId = String(env.R2_ACCESS_KEY_ID || '').trim();
    const secretAccessKey = String(env.R2_SECRET_ACCESS_KEY || '').trim();
    const rawPrefix = String(env.R2_KEY_PREFIX || 'news-uddan/thumbnails').trim();
    const prefixParts = rawPrefix.split('/').filter(Boolean);
    const maxImageBytes = Math.min(10 * 1024 * 1024, positiveInteger(env.R2_MAX_IMAGE_BYTES, DEFAULT_MAX_IMAGE_BYTES));
    let reason = '';
    if (!requested) reason = 'R2_MEDIA_ENABLED is not 1';
    else if (!/^[a-f0-9]{32}$/.test(accountId)) reason = 'R2_ACCOUNT_ID must be a 32-character Cloudflare account ID';
    else if (!ALLOWED_BUCKET.test(bucket)) reason = 'R2_BUCKET is missing or invalid';
    else if (!accessKeyId || !secretAccessKey) reason = 'R2 S3 credentials are missing';
    else if (!prefixParts.length || prefixParts.some((x) => !ALLOWED_PREFIX_SEGMENT.test(x))) reason = 'R2_KEY_PREFIX contains an invalid path segment';
    else if (typeof fetchImpl !== 'function') reason = 'This Node.js runtime does not provide fetch';
    return {
      requested, enabled: !reason, reason, accountId, bucket, accessKeyId, secretAccessKey,
      prefix: prefixParts.join('/'), maxImageBytes,
      endpoint: accountId ? `https://${accountId}.r2.cloudflarestorage.com` : '',
    };
  }

  function status() {
    const c = config();
    return {
      provider: 'cloudflare-r2', requested: c.requested, enabled: c.enabled,
      persistent: c.enabled, reason: c.reason, maxBytes: c.maxImageBytes,
      freeBytes: null, diskBytes: null, monthlyFreeStorageGB: 10,
      quotaNote: 'R2 का free allowance सीमित है; सीमा से अधिक usage billable हो सकता है।',
      publicBucketRequired: false,
    };
  }

  function requested() { return config().requested; }
  function enabled() { return config().enabled; }

  function imageType(bytes) {
    if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return { mime: 'image/jpeg', ext: 'jpg' };
    if (bytes.length >= 8 && bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) return { mime: 'image/png', ext: 'png' };
    if (bytes.length >= 12 && bytes.toString('ascii', 0, 4) === 'RIFF' && bytes.toString('ascii', 8, 12) === 'WEBP') return { mime: 'image/webp', ext: 'webp' };
    throw new R2MediaError(415, 'Thumbnail must be JPEG, PNG or WebP.');
  }

  async function readLimited(stream, maxBytes) {
    const chunks = [];
    let size = 0;
    for await (const chunk of stream) {
      const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      size += buffer.length;
      if (size > maxBytes) throw new R2MediaError(413, `Image exceeds the ${Math.round(maxBytes / 1024 / 1024)} MB limit.`);
      chunks.push(buffer);
    }
    if (!size) throw new R2MediaError(400, 'Empty image file.');
    return Buffer.concat(chunks, size);
  }

  function objectUrl(c, key) {
    const path = [c.bucket, ...key.split('/')].map((part) => encodeURIComponent(part)).join('/');
    return new URL(`/${path}`, c.endpoint);
  }

  function sign(method, url, body, contentType = '', cacheControl = '') {
    const c = config();
    if (!c.enabled) throw new R2MediaError(503, c.reason || 'R2 image storage is not configured.');
    const date = now();
    const amzDate = date.toISOString().replace(/[:-]|\.\d{3}/g, '');
    const dateStamp = amzDate.slice(0, 8);
    const payloadHash = method === 'GET' || method === 'HEAD'
      ? EMPTY_SHA256
      : crypto.createHash('sha256').update(body || Buffer.alloc(0)).digest('hex');
    const canonical = {
      host: url.host,
      'x-amz-content-sha256': payloadHash,
      'x-amz-date': amzDate,
    };
    if (contentType) canonical['content-type'] = contentType;
    if (cacheControl) canonical['cache-control'] = cacheControl;
    const names = Object.keys(canonical).sort();
    const canonicalHeaders = names.map((name) => `${name}:${String(canonical[name]).trim().replace(/\s+/g, ' ')}\n`).join('');
    const signedHeaders = names.join(';');
    const canonicalRequest = [
      method,
      url.pathname,
      url.search ? url.search.slice(1) : '',
      canonicalHeaders,
      signedHeaders,
      payloadHash,
    ].join('\n');
    const scope = `${dateStamp}/auto/s3/aws4_request`;
    const stringToSign = `AWS4-HMAC-SHA256\n${amzDate}\n${scope}\n${crypto.createHash('sha256').update(canonicalRequest).digest('hex')}`;
    const hmac = (key, value, encoding) => crypto.createHmac('sha256', key).update(value, 'utf8').digest(encoding);
    const dateKey = hmac(`AWS4${c.secretAccessKey}`, dateStamp);
    const regionKey = hmac(dateKey, 'auto');
    const serviceKey = hmac(regionKey, 's3');
    const signingKey = hmac(serviceKey, 'aws4_request');
    const signature = hmac(signingKey, stringToSign, 'hex');
    const headers = {
      'x-amz-date': amzDate,
      'x-amz-content-sha256': payloadHash,
      authorization: `AWS4-HMAC-SHA256 Credential=${c.accessKeyId}/${scope}, SignedHeaders=${signedHeaders}, Signature=${signature}`,
    };
    if (contentType) headers['content-type'] = contentType;
    if (cacheControl) headers['cache-control'] = cacheControl;
    return { headers, payloadHash };
  }

  function requestSignal() {
    return typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function'
      ? AbortSignal.timeout(20_000) : undefined;
  }

  async function putObject(url, bytes, mime) {
    const cacheControl = 'public, max-age=31536000, immutable';
    const { headers } = sign('PUT', url, bytes, mime, cacheControl);
    let response;
    try {
      response = await fetchImpl(url, { method: 'PUT', headers, body: bytes, signal: requestSignal() });
    } catch {
      throw new R2MediaError(502, 'Could not reach Cloudflare R2. Check the host network and R2 endpoint.');
    }
    if (!response.ok) {
      try { await response.arrayBuffer(); } catch {}
      throw new R2MediaError(502, `Cloudflare R2 rejected the upload (HTTP ${response.status}). Check bucket-scoped credentials and configuration.`);
    }
  }

  async function upload(req, kind = 'thumbnail') {
    const c = config();
    if (!c.enabled) throw new R2MediaError(503, c.reason || 'R2 image storage is not configured.');
    if (kind !== 'thumbnail') throw new R2MediaError(400, 'R2 backend is configured for thumbnails only; video upload is not enabled.');
    const contentLength = Number(req.headers && req.headers['content-length'] || 0);
    if (contentLength > c.maxImageBytes) throw new R2MediaError(413, `Image exceeds the ${Math.round(c.maxImageBytes / 1024 / 1024)} MB limit.`);
    const bytes = await readLimited(req, c.maxImageBytes);
    if (contentLength && bytes.length !== contentLength) throw new R2MediaError(400, 'Upload was incomplete. Please retry.');
    const detected = imageType(bytes);
    const id = crypto.randomBytes(16).toString('hex');
    const filename = `${id}.${detected.ext}`;
    const objectKey = `${c.prefix}/${filename}`;
    await putObject(objectUrl(c, objectKey), bytes, detected.mime);
    return {
      id, kind: 'thumbnail', mime: detected.mime, bytes: bytes.length,
      createdAt: Date.now(), url: `/media/r2/${filename}`,
      storage: status(),
    };
  }

  async function send(req, res, filename) {
    if (!['GET', 'HEAD'].includes(req.method)) { res.writeHead(405, { Allow: 'GET, HEAD' }); return res.end(); }
    const match = String(filename || '').match(ALLOWED_IMAGE);
    if (!match) { res.writeHead(404); return res.end('Not found'); }
    const c = config();
    if (!c.enabled) { res.writeHead(404); return res.end('Not found'); }
    const objectKey = `${c.prefix}/${match[1]}.${match[2]}`;
    const url = objectUrl(c, objectKey);
    const { headers } = sign(req.method, url, Buffer.alloc(0));
    let response;
    try {
      response = await fetchImpl(url, { method: req.method, headers, signal: requestSignal() });
    } catch {
      res.writeHead(502, { 'Cache-Control': 'no-store' });
      return res.end('Image storage temporarily unavailable.');
    }
    if (response.status === 404) { res.writeHead(404); return res.end('Not found'); }
    if (!response.ok) {
      try { await response.arrayBuffer(); } catch {}
      res.writeHead(502, { 'Cache-Control': 'no-store' });
      return res.end('Image storage request failed.');
    }
    const mime = response.headers.get('content-type') || (match[2] === 'jpg' ? 'image/jpeg' : `image/${match[2]}`);
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(mime.split(';')[0].trim().toLowerCase())) {
      try { await response.body?.cancel(); } catch {}
      res.writeHead(415, { 'X-Content-Type-Options': 'nosniff' });
      return res.end('Unsupported stored image type.');
    }
    const outHeaders = {
      'Content-Type': mime,
      'X-Content-Type-Options': 'nosniff',
      'Content-Disposition': 'inline',
      'Cache-Control': response.headers.get('cache-control') || 'public, max-age=86400',
    };
    const length = response.headers.get('content-length');
    if (length && /^\d+$/.test(length)) outHeaders['Content-Length'] = length;
    const etag = response.headers.get('etag');
    if (etag) outHeaders.ETag = etag;
    res.writeHead(200, outHeaders);
    if (req.method === 'HEAD' || !response.body) return res.end();
    return Readable.fromWeb(response.body).pipe(res);
  }

  return { status, requested, enabled, upload, send, imageType };
}

const defaultStore = createCloudflareR2MediaStore();
module.exports = { ...defaultStore, createCloudflareR2MediaStore, R2MediaError };

'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { createCloudflareR2MediaStore } = require('./cloudflare-r2-media-store');
const NOW = () => new Date('2026-12-12T12:34:56.000Z');
const secret = 'test-r2-secret-value-never-return-this';
const baseEnv = {
  R2_MEDIA_ENABLED: '1',
  R2_ACCOUNT_ID: 'a'.repeat(32),
  R2_BUCKET: 'news-uddan-media',
  R2_ACCESS_KEY_ID: 'test-access-key',
  R2_SECRET_ACCESS_KEY: secret,
  R2_KEY_PREFIX: 'news-uddan/thumbnails',
  R2_MAX_IMAGE_BYTES: '10485760',
};
const pngBytes = Buffer.from([137,80,78,71,13,10,26,10,0,0,0,1,2,3,4]);

function requestBody(bytes) {
  const { Readable } = require('node:stream');
  const req = Readable.from([bytes]);
  req.headers = { 'content-length': String(bytes.length), 'content-type': 'image/png' };
  return req;
}

test('R2 stays off until enabled and fully configured; status never exposes secrets', async () => {
  const store = createCloudflareR2MediaStore({ env: {}, fetchImpl: async () => { throw new Error('must not fetch'); }, now: NOW });
  assert.equal(store.status().enabled, false);
  assert.equal(store.status().requested, false);
  await assert.rejects(store.upload(requestBody(pngBytes)), (error) => error.statusCode === 503);

  const configured = createCloudflareR2MediaStore({ env: baseEnv, fetchImpl: async () => new Response(null, { status: 200 }), now: NOW });
  assert.equal(configured.status().enabled, true);
  assert.equal(configured.status().provider, 'cloudflare-r2');
  assert.equal(configured.status().monthlyFreeStorageGB, 10);
  assert.equal(JSON.stringify(configured.status()).includes(secret), false);
  assert.equal(JSON.stringify(configured.status()).includes(baseEnv.R2_ACCESS_KEY_ID), false);
});

test('R2 accepts validated thumbnails into a private bucket and serves them through the app proxy', async (t) => {
  const objects = new Map();
  const signedRequests = [];
  const fetchImpl = async (input, init = {}) => {
    const url = new URL(input);
    signedRequests.push({ method: init.method, url: url.href, headers: init.headers || {} });
    assert.match(String(init.headers.authorization || ''), /^AWS4-HMAC-SHA256 Credential=test-access-key\//);
    assert.equal(String(init.headers.authorization || '').includes(secret), false);
    assert.equal(String(init.headers['x-amz-date'] || ''), '20261212T123456Z');
    if (init.method === 'PUT') {
      objects.set(url.pathname, { bytes: Buffer.from(init.body), contentType: init.headers['content-type'], cacheControl: init.headers['cache-control'] });
      return new Response(null, { status: 200 });
    }
    if (init.method === 'GET' || init.method === 'HEAD') {
      const item = objects.get(url.pathname);
      if (!item) return new Response('Not found', { status: 404 });
      return new Response(init.method === 'HEAD' ? null : item.bytes, {
        status: 200,
        headers: {
          'content-type': item.contentType,
          'content-length': String(item.bytes.length),
          'cache-control': item.cacheControl,
          etag: '"test-etag"',
        },
      });
    }
    return new Response('Method not supported', { status: 405 });
  };
  const store = createCloudflareR2MediaStore({ env: baseEnv, fetchImpl, now: NOW });
  const uploaded = await store.upload(requestBody(pngBytes), 'thumbnail');
  assert.equal(uploaded.kind, 'thumbnail');
  assert.equal(uploaded.mime, 'image/png');
  assert.equal(uploaded.bytes, pngBytes.length);
  assert.match(uploaded.url, /^\/media\/r2\/[a-f0-9]{32}\.png$/);
  assert.equal(uploaded.storage.provider, 'cloudflare-r2');
  assert.equal([...objects.values()][0].bytes.equals(pngBytes), true);
  assert.equal([...objects.values()][0].cacheControl, 'public, max-age=31536000, immutable');
  assert.equal([...objects.keys()][0].startsWith('/news-uddan-media/news-uddan/thumbnails/'), true);

  const server = http.createServer((req, res) => store.send(req, res, req.url.split('/').pop()));
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const { port } = server.address();
  const response = await fetch(`http://127.0.0.1:${port}${uploaded.url}`);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('content-type'), 'image/png');
  assert.equal(response.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(Buffer.from(await response.arrayBuffer()).equals(pngBytes), true);
  assert.equal(signedRequests.length, 2);
  assert.equal(signedRequests[1].method, 'GET');
});

test('R2 rejects unsupported files and refuses video uploads', async () => {
  let requests = 0;
  const store = createCloudflareR2MediaStore({
    env: baseEnv,
    fetchImpl: async () => { requests++; return new Response(null, { status: 200 }); },
    now: NOW,
  });
  await assert.rejects(store.upload(requestBody(Buffer.from('not an image'))), (error) => error.statusCode === 415);
  await assert.rejects(store.upload(requestBody(pngBytes), 'video'), (error) => error.statusCode === 400);
  assert.equal(requests, 0);
});

test('R2 misconfiguration fails closed instead of exposing local filesystem paths', async () => {
  const env = { ...baseEnv, R2_SECRET_ACCESS_KEY: '' };
  const store = createCloudflareR2MediaStore({ env, fetchImpl: async () => { throw new Error('must not fetch'); }, now: NOW });
  assert.equal(store.status().enabled, false);
  assert.match(store.status().reason, /credentials are missing/);
  await assert.rejects(store.upload(requestBody(pngBytes)), (error) => error.statusCode === 503);
});

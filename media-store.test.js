'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { Readable } = require('node:stream');

const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'news-uddan-media-test-'));
const mediaDir = path.join(scratch, 'media');
const newsFile = path.join(scratch, 'own-news.json');
fs.writeFileSync(newsFile, JSON.stringify({ items: [{ id:'news-stays', title:'Keep me' }] }));
process.env.MEDIA_ENABLED = '1';
process.env.MEDIA_PERSISTENT_STORAGE_VERIFIED = '1';
process.env.MEDIA_DIR = mediaDir;
process.env.MEDIA_MAX_BYTES = '60';
process.env.MEDIA_MAX_VIDEO_BYTES = '50';
process.env.MEDIA_MAX_IMAGE_BYTES = '20';
process.env.MEDIA_DAILY_VIDEO_LIMIT = '2';
process.env.MEDIA_RESERVE_BYTES = '1';
const media = require('./media-store');

test.after(() => fs.rmSync(scratch, { recursive: true, force: true }));

function requestStream(buffer, contentType) {
  const stream = Readable.from([buffer]);
  stream.headers = { 'content-length': String(buffer.length), 'content-type': contentType };
  return stream;
}
function fakeMp4(size, marker) {
  const b = Buffer.alloc(size, marker || 0x55);
  b.write('ftyp', 4, 'ascii');
  return b;
}

test('Persistent/video storage stays off unless an operator explicitly verifies a persistent mount', () => {
  const unverified = spawnSync(process.execPath, ['-e', `const m=require(${JSON.stringify(path.join(__dirname,'media-store.js'))}); console.log(m.enabled()?'enabled':'disabled')`], {
    encoding: 'utf8',
    env: { ...process.env, MEDIA_ENABLED: '1', MEDIA_PERSISTENT_STORAGE_VERIFIED: '0', MEDIA_EPHEMERAL_THUMBNAILS: '0', MEDIA_DIR: path.join(scratch,'unverified'), MEDIA_MAX_BYTES: '100' },
  });
  assert.equal(unverified.status, 0);
  assert.match(unverified.stdout, /disabled/);
  assert.equal(media.enabled(), true);
});

test('Measured disk capacity and daily cap are reported; quota cleanup removes only old videos', async () => {
  const before = JSON.parse(fs.readFileSync(newsFile, 'utf8'));
  const status = await media.status();
  assert.equal(status.enabled, true);
  assert.equal(status.persistentStorageVerified, true);
  assert.ok(status.diskBytes > 0);
  assert.equal(status.dailyVideoLimit, 2);

  const thumbBytes = Buffer.from([0xff,0xd8,0xff,0x00,0x11,0x22,0x33,0x44,0x55,0x66]);
  const thumbnail = await media.upload(requestStream(thumbBytes, 'image/jpeg'), 'thumbnail');
  const oldVideo = await media.upload(requestStream(fakeMp4(20, 0x41), 'video/mp4'), 'video');
  const newVideo = await media.upload(requestStream(fakeMp4(40, 0x42), 'video/mp4'), 'video');

  const entries = await media.list();
  const oldEntry = entries.find((x) => x.id === oldVideo.id);
  assert.equal(oldEntry.available, false);
  assert.equal(oldEntry.url, '');
  assert.ok(await media.storedFile(thumbnail.id, 'thumbnail'));
  assert.equal(await media.storedFile(oldVideo.id, 'video'), '');
  assert.ok(await media.storedFile(newVideo.id, 'video'));

  const after = await media.status();
  assert.equal(after.videoCount, 1);
  assert.equal(after.thumbnailCount, 1);
  assert.equal(after.videosUploadedToday, 2);
  assert.equal(after.usedBytes, 50);
  assert.deepEqual(JSON.parse(fs.readFileSync(newsFile, 'utf8')), before);

  await assert.rejects(
    media.upload(requestStream(fakeMp4(12, 0x43), 'video/mp4'), 'video'),
    (error) => error.statusCode === 429 && /Daily video/.test(error.message),
  );
  assert.deepEqual(JSON.parse(fs.readFileSync(newsFile, 'utf8')), before);
});

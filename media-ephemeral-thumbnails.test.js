'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'news-uddan-ephemeral-thumb-'));
const mediaDir = path.join(scratch, 'media');

test.after(() => fs.rmSync(scratch, { recursive: true, force: true }));

test('Temporary thumbnail uploads work without R2; persistent/video storage remains disabled', () => {
  const modulePath = path.join(__dirname, 'media-store.js');
  const code = `
    const media = require(${JSON.stringify(modulePath)});
    const { Readable } = require('node:stream');
    const image = Buffer.from([0xff,0xd8,0xff,0x00,0x11,0x22,0x33,0x44]);
    const request = Readable.from([image]);
    request.headers = { 'content-length': String(image.length), 'content-type': 'image/jpeg' };
    (async () => {
      const before = await media.status();
      const uploaded = await media.upload(request, 'thumbnail');
      const storedPath = await media.storedFile(uploaded.id, 'thumbnail');
      let videoStatus = 0;
      try {
        const video = Buffer.alloc(16); video.write('ftyp', 4, 'ascii');
        const stream = Readable.from([video]);
        stream.headers = { 'content-length': String(video.length), 'content-type': 'video/mp4' };
        await media.upload(stream, 'video');
      } catch (error) { videoStatus = error.statusCode || 500; }
      console.log(JSON.stringify({ before, uploaded, storedPath, fileMatches: require('node:fs').readFileSync(storedPath).equals(image), listed: await media.list(), videoStatus, persistentEnabled: media.enabled() }));
    })().catch((error) => { console.error(error); process.exitCode = 1; });
  `;
  const run = spawnSync(process.execPath, ['-e', code], {
    encoding: 'utf8', timeout: 15000,
    env: {
      PATH: process.env.PATH || '/usr/bin:/bin', HOME: process.env.HOME || '/tmp',
      MEDIA_DIR: mediaDir, MEDIA_EPHEMERAL_THUMBNAILS: '1', MEDIA_ENABLED: '0',
      MEDIA_PERSISTENT_STORAGE_VERIFIED: '0', MEDIA_MAX_BYTES: '1048576',
      MEDIA_MAX_IMAGE_BYTES: '1048576', MEDIA_MAX_VIDEO_BYTES: '1048576', MEDIA_RESERVE_BYTES: '1',
    },
  });
  assert.equal(run.status, 0, run.stderr);
  const result = JSON.parse(run.stdout.trim());
  assert.equal(result.before.enabled, true);
  assert.equal(result.before.ephemeral, true);
  assert.equal(result.before.persistentStorageVerified, false);
  assert.equal(result.before.videoUploadsEnabled, false);
  assert.equal(result.uploaded.kind, 'thumbnail');
  assert.match(result.uploaded.url, /^\/media\/[a-f0-9]{32}$/);
  assert.equal(result.fileMatches, true);
  assert.equal(result.listed.length, 1);
  assert.equal(result.videoStatus, 503);
  assert.equal(result.persistentEnabled, false);
});

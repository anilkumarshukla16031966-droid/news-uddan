'use strict';
// News Uddan media storage. Video uploads require verified persistent storage. A separate
// thumbnail-only ephemeral mode is available by default for easy uploads; Render may erase it on restart/redeploy.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { Transform } = require('stream');
const { pipeline } = require('stream/promises');

// The user opted into non-durable thumbnail uploads. This mode never enables video storage.
const EPHEMERAL_THUMBNAILS_REQUESTED = String(process.env.MEDIA_EPHEMERAL_THUMBNAILS || '1') === '1';
// This explicit operator attestation is required because the app cannot infer whether a path is persistent.
const PERSISTENT_STORAGE_VERIFIED = process.env.MEDIA_PERSISTENT_STORAGE_VERIFIED === '1';
const PERSISTENT_MEDIA_REQUESTED = process.env.MEDIA_ENABLED === '1' && PERSISTENT_STORAGE_VERIFIED;
const ROOT = process.env.MEDIA_DIR
  ? path.resolve(process.env.MEDIA_DIR)
  : (EPHEMERAL_THUMBNAILS_REQUESTED && !PERSISTENT_MEDIA_REQUESTED ? path.join(__dirname, 'data', 'media') : '');
function positiveInteger(value, fallback) {
  const n = Number(value);
  return Number.isSafeInteger(n) && n > 0 ? n : fallback;
}
const DEFAULT_MEDIA_QUOTA = EPHEMERAL_THUMBNAILS_REQUESTED && !PERSISTENT_MEDIA_REQUESTED ? 256 * 1024 * 1024 : 0;
const MAX_TOTAL_BYTES = positiveInteger(process.env.MEDIA_MAX_BYTES, DEFAULT_MEDIA_QUOTA);
const MAX_VIDEO_BYTES = positiveInteger(process.env.MEDIA_MAX_VIDEO_BYTES, 150 * 1024 * 1024);
const MAX_IMAGE_BYTES = positiveInteger(process.env.MEDIA_MAX_IMAGE_BYTES, 10 * 1024 * 1024);
const DAILY_VIDEO_LIMIT = Math.min(3, positiveInteger(process.env.MEDIA_DAILY_VIDEO_LIMIT, 3));
const ENABLED = process.env.MEDIA_ENABLED === '1' && !!ROOT && PERSISTENT_STORAGE_VERIFIED;
const EPHEMERAL_THUMBNAILS_ENABLED = EPHEMERAL_THUMBNAILS_REQUESTED
  && !PERSISTENT_MEDIA_REQUESTED && !!ROOT && MAX_TOTAL_BYTES > 0;
const STORAGE_AVAILABLE = MAX_TOTAL_BYTES > 0 && (ENABLED || EPHEMERAL_THUMBNAILS_ENABLED);
const MANIFEST_PATH = ROOT ? path.join(ROOT, 'media-manifest.json') : '';

class MediaError extends Error {
  constructor(statusCode, message) { super(message); this.statusCode = statusCode; }
}

// Serialize media writes so admin uploads and generated videos cannot race quota cleanup.
let mediaWriteQueue = Promise.resolve();
function withMediaWriteLock(task) {
  const next = mediaWriteQueue.then(task, task);
  mediaWriteQueue = next.catch(() => {});
  return next;
}

function istDay(ts = Date.now()) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit',
  }).formatToParts(new Date(ts));
  const p = Object.fromEntries(parts.map((x) => [x.type, x.value]));
  return `${p.year}-${p.month}-${p.day}`;
}
function ensureEnabled(kind = 'video') {
  if (!ROOT) throw new MediaError(503, 'MEDIA_DIR is not set.');
  if (kind === 'thumbnail' && EPHEMERAL_THUMBNAILS_ENABLED) return;
  if (process.env.MEDIA_ENABLED !== '1') throw new MediaError(503, 'Persistent video/media storage is not enabled.');
  if (!PERSISTENT_STORAGE_VERIFIED) throw new MediaError(503, 'Persistent mount, path and capacity must be verified first (MEDIA_PERSISTENT_STORAGE_VERIFIED=1).');
  if (!MAX_TOTAL_BYTES) throw new MediaError(503, 'Set MEDIA_MAX_BYTES before enabling persistent media.');
}
async function ensureDir(kind = 'thumbnail') {
  ensureEnabled(kind);
  await fs.promises.mkdir(ROOT, { recursive: true });
}
async function readManifest(kind = 'thumbnail') {
  await ensureDir(kind);
  try {
    const data = JSON.parse(await fs.promises.readFile(MANIFEST_PATH, 'utf8'));
    return Array.isArray(data.items) ? data.items.filter((x) => x && /^[a-f0-9]{32}$/.test(x.id) && /^[a-f0-9]{32}\.(?:mp4|webm|jpg|png|webp)$/.test(x.filename || '') && ['video','thumbnail'].includes(x.kind)) : [];
  } catch { return []; }
}
async function saveManifest(items) {
  const temp = MANIFEST_PATH + '.' + crypto.randomBytes(6).toString('hex') + '.tmp';
  await fs.promises.writeFile(temp, JSON.stringify({ version: 1, items }, null, 2), { mode: 0o600 });
  await fs.promises.rename(temp, MANIFEST_PATH);
}
async function diskStats() {
  if (!STORAGE_AVAILABLE) return { totalBytes: 0, freeBytes: 0 };
  try {
    const s = await fs.promises.statfs(ROOT);
    const unit = Number(s.bsize || s.frsize || 1);
    return { totalBytes: Number(s.blocks) * unit, freeBytes: Number(s.bavail) * unit };
  } catch { return { totalBytes: 0, freeBytes: 0 }; }
}
async function entryBytes(entry) {
  if (!entry.available) return 0;
  try { return (await fs.promises.stat(path.join(ROOT, entry.filename))).size; }
  catch { return 0; }
}
async function usage(items) {
  let n = 0;
  for (const entry of items) n += await entryBytes(entry);
  return n;
}
function reserveBytes(totalBytes) {
  const configured = Number(process.env.MEDIA_RESERVE_BYTES || 0);
  if (configured > 0) return configured;
  return Math.max(512 * 1024 * 1024, Math.ceil(totalBytes * 0.10));
}
async function pruneOne(items, referencedIds) {
  const videos = items
    .filter((x) => x.available && x.kind === 'video')
    .sort((a, b) => a.createdAt - b.createdAt);
  if (!videos.length) return false;
  // Prefer unreferenced files, but if space is still insufficient the oldest video
  // may be removed. Article JSON is never touched; only files inside MEDIA_DIR are eligible.
  const candidate = videos.find((x) => !referencedIds.has(x.id)) || videos[0];
  try {
    await fs.promises.unlink(path.join(ROOT, candidate.filename));
    candidate.available = false;
    candidate.deletedAt = Date.now();
    await saveManifest(items);
    console.log(`[media] removed oldest video ${candidate.id} to stay within configured storage limits`);
    return true;
  } catch (e) {
    if (e.code === 'ENOENT') {
      candidate.available = false;
      candidate.deletedAt = Date.now();
      await saveManifest(items);
      return true;
    }
    return false;
  }
}
async function makeRoom(items, incomingBytes, referencedIds, pendingOnDisk = false, kind = 'video') {
  if (kind === 'thumbnail' && EPHEMERAL_THUMBNAILS_ENABLED && !ENABLED) {
    const currentUsed = await usage(items);
    if (currentUsed + incomingBytes > MAX_TOTAL_BYTES) {
      throw new MediaError(507, 'Temporary thumbnail storage quota is full; increase MEDIA_MAX_BYTES or remove unused media.');
    }
    return { freedBytes: 0, usedBytes: currentUsed };
  }
  const disk = await diskStats();
  if (!disk.totalBytes) throw new MediaError(503, 'Persistent disk capacity could not be verified; no old video was removed.');
  const reserve = reserveBytes(disk.totalBytes);
  let currentUsed = await usage(items);
  let neededFree = Math.max(0, reserve + (pendingOnDisk ? 0 : incomingBytes) - disk.freeBytes);
  let quotaExcess = Math.max(0, currentUsed + incomingBytes - MAX_TOTAL_BYTES);
  let freed = 0;
  while ((quotaExcess > 0 || neededFree > 0) && await pruneOne(items, referencedIds)) {
    const nextUsed = await usage(items);
    freed += Math.max(0, currentUsed - nextUsed);
    currentUsed = nextUsed;
    quotaExcess = Math.max(0, currentUsed + incomingBytes - MAX_TOTAL_BYTES);
    const latest = await diskStats();
    neededFree = Math.max(0, reserve + (pendingOnDisk ? 0 : incomingBytes) - latest.freeBytes);
  }
  if (currentUsed + incomingBytes > MAX_TOTAL_BYTES) {
    throw new MediaError(507, 'Storage quota is full and no more video files can be safely removed.');
  }
  const after = await diskStats();
  if (after.totalBytes && after.freeBytes < reserve + (pendingOnDisk ? 0 : incomingBytes)) {
    throw new MediaError(507, 'Not enough free disk space; upload stopped to protect the service.');
  }
  return { freedBytes: freed, usedBytes: currentUsed };
}
function detectFile(bytes, kind) {
  if (kind === 'video') {
    if (bytes.length >= 12 && bytes.toString('ascii', 4, 8) === 'ftyp') return { mime: 'video/mp4', ext: '.mp4' };
    if (bytes.length >= 4 && bytes[0] === 0x1a && bytes[1] === 0x45 && bytes[2] === 0xdf && bytes[3] === 0xa3) return { mime: 'video/webm', ext: '.webm' };
    throw new MediaError(415, 'Only MP4 or WebM video files are accepted.');
  }
  if (kind === 'thumbnail') {
    if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return { mime: 'image/jpeg', ext: '.jpg' };
    if (bytes.length >= 8 && bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) return { mime: 'image/png', ext: '.png' };
    if (bytes.length >= 12 && bytes.toString('ascii', 0, 4) === 'RIFF' && bytes.toString('ascii', 8, 12) === 'WEBP') return { mime: 'image/webp', ext: '.webp' };
    throw new MediaError(415, 'Thumbnail must be JPEG, PNG or WebP.');
  }
  throw new MediaError(400, 'Unknown media type.');
}
function publicEntry(x) {
  return { id: x.id, kind: x.kind, mime: x.mime, bytes: x.bytes, createdAt: x.createdAt,
    url: x.available ? `/media/${x.id}` : '', available: !!x.available, deletedAt: x.deletedAt || null };
}

async function uploadUnlocked(req, kind, referencedIds = []) {
  if (!['video', 'thumbnail'].includes(kind)) throw new MediaError(400, 'Choose video or thumbnail.');
  ensureEnabled(kind);
  const maxFile = kind === 'video' ? MAX_VIDEO_BYTES : MAX_IMAGE_BYTES;
  const contentLength = Number(req.headers['content-length'] || 0);
  if (contentLength > maxFile) throw new MediaError(413, `File is larger than the ${Math.round(maxFile / 1024 / 1024)} MB per-file limit.`);
  const items = await readManifest(kind);
  const refs = new Set(referencedIds);
  const dailyCount = items.filter((x) => x.kind === 'video' && istDay(x.createdAt) === istDay()).length;
  if (kind === 'video' && dailyCount >= DAILY_VIDEO_LIMIT) throw new MediaError(429, `Daily video upload limit reached (${DAILY_VIDEO_LIMIT}).`);
  if (contentLength > 0) {
    // Do not prune anything before the uploaded file has passed its type/integrity checks.
    // The configured media quota must leave enough physical headroom for one temporary upload.
    const disk = await diskStats();
    if (disk.totalBytes && disk.freeBytes < contentLength) throw new MediaError(507, 'Not enough free disk space for this upload; no existing media was removed.');
  }

  const id = crypto.randomBytes(16).toString('hex');
  const tempName = `.upload-${id}.tmp`;
  const tempPath = path.join(ROOT, tempName);
  let bytes = 0;
  const limiter = new Transform({
    transform(chunk, enc, cb) {
      bytes += chunk.length;
      if (bytes > maxFile) return cb(new MediaError(413, 'File exceeds the per-file upload limit.'));
      cb(null, chunk);
    },
  });
  try {
    await pipeline(req, limiter, fs.createWriteStream(tempPath, { flags: 'wx', mode: 0o600 }));
    if (!bytes) throw new MediaError(400, 'Empty file.');
    if (contentLength && bytes !== contentLength) throw new MediaError(400, 'Upload was incomplete. Please retry.');
    const fd = await fs.promises.open(tempPath, 'r');
    const head = Buffer.alloc(Math.min(32, bytes));
    await fd.read(head, 0, head.length, 0);
    await fd.close();
    const detected = detectFile(head, kind);
    // The temporary file is already consuming disk space; reserve space check is adjusted.
    await makeRoom(items, bytes, refs, true, kind);
    const filename = `${id}${detected.ext}`;
    const finalPath = path.join(ROOT, filename);
    await fs.promises.rename(tempPath, finalPath);
    const entry = { id, filename, kind, mime: detected.mime, bytes, createdAt: Date.now(), available: true };
    items.push(entry);
    try { await saveManifest(items); }
    catch (e) { try { await fs.promises.unlink(finalPath); } catch {} throw e; }
    return { ...publicEntry(entry), storage: await status() };
  } catch (e) {
    try { await fs.promises.unlink(tempPath); } catch {}
    if (e instanceof MediaError) throw e;
    throw new MediaError(400, `Upload failed: ${String(e.message || e).slice(0, 120)}`);
  }
}


function upload(req, kind, referencedIds = []) {
  return withMediaWriteLock(() => uploadUnlocked(req, kind, referencedIds));
}

// Store a fully rendered MP4/WebM from a temporary path using the same quota,
// daily cap, reserve and video-only eviction rules as admin uploads.
async function storeGeneratedVideo(sourcePath, referencedIds = []) {
  return withMediaWriteLock(async () => {
    ensureEnabled();
    const source = path.resolve(String(sourcePath || ''));
    if (!sourcePath || source === ROOT || source.startsWith(ROOT + path.sep)) {
      throw new MediaError(400, 'Generated video must be staged outside MEDIA_DIR.');
    }
    let st;
    try { st = await fs.promises.stat(source); }
    catch { throw new MediaError(400, 'Generated video file is missing.'); }
    if (!st.isFile() || st.size <= 0) throw new MediaError(400, 'Generated video is empty.');
    if (st.size > MAX_VIDEO_BYTES) throw new MediaError(413, `Generated video exceeds ${Math.round(MAX_VIDEO_BYTES / 1024 / 1024)} MB.`);

    const input = await fs.promises.open(source, 'r');
    const head = Buffer.alloc(Math.min(32, st.size));
    try { await input.read(head, 0, head.length, 0); } finally { await input.close(); }
    const detected = detectFile(head, 'video');

    const items = await readManifest('video');
    const dailyCount = items.filter((x) => x.kind === 'video' && istDay(x.createdAt) === istDay()).length;
    if (dailyCount >= DAILY_VIDEO_LIMIT) throw new MediaError(429, `Daily video limit reached (${DAILY_VIDEO_LIMIT}).`);

    // File is already rendered and header-validated before old videos may be pruned.
    // Only video assets are eligible for cleanup; news and thumbnails are untouched.
    const refs = new Set(referencedIds);
    await makeRoom(items, st.size, refs, false);

    const id = crypto.randomBytes(16).toString('hex');
    const tempPath = path.join(ROOT, `.generated-${id}.tmp`);
    const filename = `${id}${detected.ext}`;
    const finalPath = path.join(ROOT, filename);
    let copiedBytes = 0;
    try {
      await pipeline(
        fs.createReadStream(source),
        new Transform({
          transform(chunk, enc, cb) {
            copiedBytes += chunk.length;
            if (copiedBytes > MAX_VIDEO_BYTES || copiedBytes > st.size) return cb(new MediaError(413, 'Generated video exceeds the configured limit.'));
            cb(null, chunk);
          },
        }),
        fs.createWriteStream(tempPath, { flags: 'wx', mode: 0o600 }),
      );
      const copied = await fs.promises.stat(tempPath);
      if (copied.size !== st.size) throw new MediaError(400, 'Generated video copy is incomplete.');
      await fs.promises.rename(tempPath, finalPath);
      const entry = { id, filename, kind: 'video', mime: detected.mime, bytes: copied.size, createdAt: Date.now(), available: true };
      items.push(entry);
      try { await saveManifest(items); }
      catch (e) { try { await fs.promises.unlink(finalPath); } catch {} throw e; }
      return { ...publicEntry(entry), storage: await status() };
    } catch (e) {
      try { await fs.promises.unlink(tempPath); } catch {}
      if (e instanceof MediaError) throw e;
      throw new MediaError(507, `Could not store generated video: ${String(e.message || e).slice(0, 100)}`);
    }
  });
}


async function storedFile(id, expectedKind) {
  if (!['video','thumbnail'].includes(expectedKind)) return '';
  ensureEnabled(expectedKind);
  if (!/^[a-f0-9]{32}$/.test(String(id || ''))) return '';
  const entry = (await readManifest(expectedKind)).find((x) => x.id === id && x.kind === expectedKind && x.available);
  if (!entry) return '';
  const filePath = path.join(ROOT, entry.filename);
  try { if ((await fs.promises.stat(filePath)).isFile()) return filePath; } catch {}
  return '';
}

async function status() {
  let items = [];
  let disk = { totalBytes: 0, freeBytes: 0 };
  let reason = '';
  const ephemeral = EPHEMERAL_THUMBNAILS_ENABLED && !ENABLED;
  if (!ROOT) reason = 'MEDIA_DIR is not set';
  else if (ephemeral) {
    try {
      await ensureDir('thumbnail');
      disk = await diskStats();
      items = await readManifest('thumbnail');
    } catch (error) { reason = String(error && error.message || 'Temporary thumbnail storage is unavailable').slice(0, 160); }
  } else if (process.env.MEDIA_ENABLED !== '1') reason = 'MEDIA_ENABLED is not 1';
  else if (!PERSISTENT_STORAGE_VERIFIED) reason = 'Persistent storage path/capacity has not been explicitly verified';
  else if (!MAX_TOTAL_BYTES) reason = 'MEDIA_MAX_BYTES is not set';
  else {
    try {
      await ensureDir('video');
      disk = await diskStats();
      if (disk.totalBytes) items = await readManifest('video');
      else reason = 'Disk capacity could not be measured at MEDIA_DIR';
    } catch (error) { reason = String(error && error.message || 'Storage is unavailable').slice(0, 160); }
  }
  const persistentEnabled = ENABLED && MAX_TOTAL_BYTES > 0 && disk.totalBytes > 0;
  const ephemeralEnabled = ephemeral && MAX_TOTAL_BYTES > 0 && !reason;
  const enabled = persistentEnabled || ephemeralEnabled;
  const usedBytes = enabled ? await usage(items) : 0;
  const dailyVideos = items.filter((x) => x.kind === 'video' && istDay(x.createdAt) === istDay()).length;
  return {
    enabled, thumbnailUploadsEnabled: enabled, videoUploadsEnabled: persistentEnabled,
    persistentStorageVerified: PERSISTENT_STORAGE_VERIFIED, ephemeral: ephemeralEnabled,
    warning: ephemeralEnabled ? 'Temporary thumbnail storage: files can disappear after restart or redeploy.' : '',
    reason, mountPath: ROOT || null,
    usedBytes, maxBytes: MAX_TOTAL_BYTES, freeBytes: disk.freeBytes, diskBytes: disk.totalBytes,
    videoCount: items.filter((x) => x.available && x.kind === 'video').length,
    thumbnailCount: items.filter((x) => x.available && x.kind === 'thumbnail').length,
    videosUploadedToday: dailyVideos, dailyVideoLimit: DAILY_VIDEO_LIMIT,
    maxVideoBytes: MAX_VIDEO_BYTES, reserveBytes: reserveBytes(disk.totalBytes),
  };
}
async function list() {
  const items = STORAGE_AVAILABLE ? await readManifest(ENABLED ? 'video' : 'thumbnail') : [];
  return items.slice().sort((a, b) => b.createdAt - a.createdAt).map(publicEntry);
}
async function send(req, res, id) {
  if (!['GET','HEAD'].includes(req.method)) { res.writeHead(405, { Allow: 'GET, HEAD' }); return res.end(); }
  if (!STORAGE_AVAILABLE || !MAX_TOTAL_BYTES) { res.writeHead(404); return res.end('Not found'); }
  if (!/^[a-f0-9]{32}$/.test(id)) { res.writeHead(404); return res.end('Not found'); }
  let entry;
  try { entry = (await readManifest(ENABLED ? 'video' : 'thumbnail')).find((x) => x.id === id && x.available); } catch {}
  if (!entry) { res.writeHead(404); return res.end('Not found'); }
  const filePath = path.join(ROOT, entry.filename);
  let stat;
  try { stat = await fs.promises.stat(filePath); } catch { res.writeHead(404); return res.end('Not found'); }
  const headers = {
    'Content-Type': entry.mime, 'Accept-Ranges': 'bytes', 'X-Content-Type-Options': 'nosniff',
    'Cache-Control': 'public, max-age=86400', 'Content-Disposition': 'inline',
  };
  const range = req.headers.range;
  if (range) {
    const m = String(range).match(/^bytes=(\d*)-(\d*)$/);
    if (!m) { res.writeHead(416, { 'Content-Range': `bytes */${stat.size}` }); return res.end(); }
    let start = m[1] ? Number(m[1]) : Math.max(0, stat.size - Number(m[2]));
    let end = m[2] && m[1] ? Number(m[2]) : stat.size - 1;
    if (start > end || start >= stat.size) { res.writeHead(416, { 'Content-Range': `bytes */${stat.size}` }); return res.end(); }
    end = Math.min(end, stat.size - 1);
    headers['Content-Range'] = `bytes ${start}-${end}/${stat.size}`;
    headers['Content-Length'] = end - start + 1;
    res.writeHead(206, headers);
    if (req.method === 'HEAD') return res.end();
    return fs.createReadStream(filePath, { start, end }).pipe(res);
  }
  headers['Content-Length'] = stat.size;
  res.writeHead(200, headers);
  if (req.method === 'HEAD') return res.end();
  return fs.createReadStream(filePath).pipe(res);
}

module.exports = { MediaError, enabled: () => ENABLED && MAX_TOTAL_BYTES > 0, upload, storeGeneratedVideo, storedFile, status, list, send };

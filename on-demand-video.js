'use strict';

// On-demand, silent caption video builder. Default OFF; requires verified persistent
// media storage, FFmpeg/ffprobe, and a configured Devanagari-capable font.
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { execFile } = require('child_process');
const { promisify } = require('util');
const execFileAsync = promisify(execFile);

function textOnly(value) {
  return String(value || '').replace(/<[^>]*>/g, ' ').replace(/[\t\r\n ]+/g, ' ').trim();
}
function wrapWords(text, max = 42, maxLines = 8) {
  const words = String(text || '').split(/\s+/).filter(Boolean);
  const lines = [];
  let line = '';
  for (const word of words) {
    const next = line ? `${line} ${word}` : word;
    if (Array.from(next).length <= max) line = next;
    else {
      if (line) lines.push(line);
      line = word;
    }
    if (lines.length >= maxLines) break;
  }
  if (line && lines.length < maxLines) lines.push(line);
  if (lines.length === maxLines && words.join(' ').length > lines.join(' ').length) {
    lines[maxLines - 1] = Array.from(lines[maxLines - 1]).slice(0, Math.max(1, max - 1)).join('') + '…';
  }
  return lines.join('\n');
}
function escapeFilterPath(value) {
  return String(value).replace(/\\/g, '\\\\').replace(/:/g, '\\:').replace(/'/g, "\\'").replace(/,/g, '\\,');
}
function configStatus(env = process.env) {
  return {
    enabled: env.ON_DEMAND_VIDEO_ENABLED === '1',
    ffmpeg: String(env.FFMPEG_PATH || 'ffmpeg'),
    ffprobe: String(env.FFPROBE_PATH || 'ffprobe'),
    fontConfigured: !!String(env.VIDEO_FONT_PATH || '').trim(),
  };
}
async function verifyPrerequisites({ mediaStore, env = process.env } = {}) {
  const result = {
    enabled: env.ON_DEMAND_VIDEO_ENABLED === '1', ready: false,
    ffmpegAvailable: false, ffprobeAvailable: false, fontAvailable: false,
    storage: null, dailyLimitReached: false, reason: '',
  };
  if (!result.enabled) { result.reason = 'ON_DEMAND_VIDEO_ENABLED is not 1'; return result; }
  if (!mediaStore || typeof mediaStore.enabled !== 'function' || typeof mediaStore.status !== 'function') {
    result.reason = 'MEDIA_STORE_NOT_READY'; return result;
  }
  try { result.storage = await mediaStore.status(); }
  catch { result.reason = 'MEDIA_STATUS_UNAVAILABLE'; return result; }
  if (!result.storage.enabled || !result.storage.persistentStorageVerified || !result.storage.diskBytes) {
    result.reason = result.storage.reason || 'PERSISTENT_MEDIA_STORAGE_NOT_VERIFIED'; return result;
  }
  if (!result.storage.maxBytes || result.storage.freeBytes <= result.storage.reserveBytes) {
    result.reason = 'MEDIA_DISK_RESERVE_REACHED'; return result;
  }
  result.dailyLimitReached = Number(result.storage.videosUploadedToday || 0) >= Math.min(3, Number(result.storage.dailyVideoLimit || 3));
  if (result.dailyLimitReached) { result.reason = 'DAILY_VIDEO_LIMIT_REACHED'; return result; }
  const fontPath = path.resolve(String(env.VIDEO_FONT_PATH || ''));
  try { result.fontAvailable = !!env.VIDEO_FONT_PATH && fs.statSync(fontPath).isFile(); } catch {}
  if (!result.fontAvailable) { result.reason = 'VIDEO_FONT_NOT_CONFIGURED'; return result; }
  const checkBinary = async (binary) => {
    try {
      const out = await execFileAsync(String(binary), ['-version'], { timeout: 8000, maxBuffer: 256 * 1024 });
      return String(out.stdout || out.stderr || '').split(/\r?\n/, 1)[0].slice(0, 160);
    } catch { return ''; }
  };
  result.ffmpegVersion = await checkBinary(env.FFMPEG_PATH || 'ffmpeg');
  result.ffprobeVersion = await checkBinary(env.FFPROBE_PATH || 'ffprobe');
  result.ffmpegAvailable = !!result.ffmpegVersion;
  result.ffprobeAvailable = !!result.ffprobeVersion;
  if (!result.ffmpegAvailable || !result.ffprobeAvailable) { result.reason = 'FFMPEG_OR_FFPROBE_NOT_AVAILABLE'; return result; }
  result.ready = true;
  return result;
}
async function buildCaptionVideo({ title, desc, thumbnailPath, mediaStore, referencedIds = [], env = process.env } = {}) {
  const preflight = await verifyPrerequisites({ mediaStore, env });
  if (!preflight.ready) throw new Error(preflight.reason || 'VIDEO_PREREQUISITES_NOT_READY');
  if (!mediaStore || typeof mediaStore.enabled !== 'function' || !mediaStore.enabled()) throw new Error('PERSISTENT_MEDIA_STORAGE_NOT_CONFIGURED');
  if (typeof mediaStore.storeGeneratedVideo !== 'function' || typeof mediaStore.status !== 'function') throw new Error('MEDIA_STORE_NOT_READY');
  const storage = await mediaStore.status();
  if (!storage.enabled || !storage.maxBytes) throw new Error('MEDIA_QUOTA_NOT_CONFIGURED');
  if (storage.diskBytes > 0 && storage.freeBytes <= storage.reserveBytes) throw new Error('MEDIA_DISK_RESERVE_REACHED');

  const fontPath = path.resolve(String(env.VIDEO_FONT_PATH || ''));
  if (!env.VIDEO_FONT_PATH || !fs.existsSync(fontPath) || !fs.statSync(fontPath).isFile()) throw new Error('VIDEO_FONT_NOT_CONFIGURED');
  const thumb = path.resolve(String(thumbnailPath || ''));
  if (!thumbnailPath || !fs.existsSync(thumb) || !fs.statSync(thumb).isFile()) throw new Error('THUMBNAIL_REQUIRED');
  const cleanTitle = textOnly(title).slice(0, 200);
  const cleanDesc = textOnly(desc).slice(0, 12000);
  if (!cleanTitle || !cleanDesc) throw new Error('TITLE_AND_SCRIPT_REQUIRED');

  const tmp = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'news-uddan-caption-video-'));
  const output = path.join(tmp, `story-${crypto.randomBytes(5).toString('hex')}.mp4`);
  const caption = path.join(tmp, 'caption.txt');
  try {
    const displayText = `${wrapWords(cleanTitle, 40, 2)}\n\n${wrapWords(cleanDesc.slice(0, 520), 48, 6)}`.slice(0, 1600);
    await fs.promises.writeFile(caption, displayText, { encoding: 'utf8', mode: 0o600, flag: 'wx' });
    const font = escapeFilterPath(fontPath);
    const captionFile = escapeFilterPath(caption);
    const filter = [
      'scale=1280:720:force_original_aspect_ratio=increase',
      'crop=1280:720',
      'drawbox=x=0:y=350:w=1280:h=370:color=black@0.68:t=fill',
      `drawtext=fontfile='${font}':textfile='${captionFile}':expansion=none:fontcolor=white:fontsize=34:line_spacing=12:borderw=1:bordercolor=black:x=64:y=382:fix_bounds=1`,
    ].join(',');
    const ffmpeg = String(env.FFMPEG_PATH || 'ffmpeg');
    const maxBytes = Math.min(150 * 1024 * 1024, Number(env.MEDIA_MAX_VIDEO_BYTES || 150 * 1024 * 1024));
    await execFileAsync(ffmpeg, [
      '-hide_banner','-loglevel','error','-y','-loop','1','-framerate','25','-i',thumb,
      '-vf',filter,'-t','15','-an','-c:v','libx264','-preset','veryfast','-tune','stillimage',
      '-pix_fmt','yuv420p','-movflags','+faststart','-fs',String(maxBytes),output,
    ], { timeout: 180000, maxBuffer: 2 * 1024 * 1024 });

    const stat = await fs.promises.stat(output).catch(() => null);
    if (!stat || !stat.isFile() || stat.size < 1024 || stat.size > maxBytes) throw new Error('FFMPEG_OUTPUT_INVALID_SIZE');
    const fh = await fs.promises.open(output, 'r');
    const header = Buffer.alloc(16);
    try { await fh.read(header, 0, header.length, 0); } finally { await fh.close(); }
    if (header.toString('ascii', 4, 8) !== 'ftyp') throw new Error('FFMPEG_OUTPUT_NOT_MP4');
    const ffprobe = String(env.FFPROBE_PATH || 'ffprobe');
    const probed = await execFileAsync(ffprobe, ['-v','error','-show_entries','format=duration:stream=codec_type','-of','json',output], { timeout: 30000, maxBuffer: 512 * 1024 });
    const parsed = JSON.parse(probed.stdout || '{}');
    const types = new Set((parsed.streams || []).map((x) => x.codec_type));
    if (!(Number(parsed.format && parsed.format.duration) > 0) || !types.has('video')) throw new Error('FFPROBE_DID_NOT_CONFIRM_VIDEO');
    if (types.has('audio')) throw new Error('UNEXPECTED_AUDIO_TRACK');

    // mediaStore enforces actual disk/quota accounting and may prune only old video files.
    // It never deletes article JSON or thumbnail files.
    return await mediaStore.storeGeneratedVideo(output, referencedIds);
  } finally {
    try { await fs.promises.rm(tmp, { recursive: true, force: true }); } catch {}
  }
}

module.exports = { buildCaptionVideo, configStatus, verifyPrerequisites, textOnly, wrapWords, escapeFilterPath };

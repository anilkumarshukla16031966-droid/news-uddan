'use strict';
// Provider-neutral auto-video worker. It stays inert unless every gate is configured.
// No article text is invented: narration is built only from the source item's fields.
const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');
const dns = require('dns').promises;
const net = require('net');
const { execFile } = require('child_process');
const { promisify } = require('util');
const execFileAsync = promisify(execFile);

const TZ = 'Asia/Kolkata';
const DATA_DIR = path.join(__dirname, 'data');
const MAX_DAILY_HARD_CAP = 3;
let timer = null;
let running = false;
let lastEmptyLog = 0;

function envInt(name, fallback, min, max) {
  const n = Number.parseInt(process.env[name] || '', 10);
  return Number.isFinite(n) ? Math.max(min, Math.min(max, n)) : fallback;
}
function listEnv(name) {
  return String(process.env[name] || '').split(',').map((x) => x.trim().toLowerCase()).filter(Boolean);
}
function enabled() {
  return process.env.AUTO_VIDEO_ENABLED === '1' && process.env.AUTO_VIDEO_AUTO_PUBLISH === '1';
}
function textOnly(value) {
  return String(value || '')
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ').replace(/&amp;/gi, '&').replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'").replace(/&lt;/gi, '<').replace(/&gt;/gi, '>')
    .replace(/[\t\r\n ]+/g, ' ').trim();
}
function istParts(date = new Date()) {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }).formatToParts(date);
  const p = Object.fromEntries(parts.map((x) => [x.type, x.value]));
  return { day: `${p.year}-${p.month}-${p.day}`, minutes: Number(p.hour) * 60 + Number(p.minute) };
}
function parseSlots() {
  const raw = process.env.AUTO_VIDEO_SLOTS_IST || '10:00,14:00,18:00';
  return raw.split(',').map((x) => x.trim()).map((x) => {
    const m = x.match(/^(\d{1,2}):(\d{2})$/);
    if (!m) return null;
    const h = Number(m[1]), min = Number(m[2]);
    if (h > 23 || min > 59) return null;
    return { label: `${String(h).padStart(2, '0')}:${String(min).padStart(2, '0')}`, minutes: h * 60 + min };
  }).filter(Boolean).slice(0, MAX_DAILY_HARD_CAP);
}
function hostAllowed(host, allowlist) {
  const h = String(host || '').toLowerCase().replace(/\.$/, '');
  return !!h && allowlist.some((d) => h === d || h.endsWith(`.${d}`));
}
function isPrivateIp(address) {
  const v = net.isIP(address);
  if (v === 4) {
    const n = address.split('.').map(Number);
    return n[0] === 0 || n[0] === 10 || n[0] === 127 || n[0] >= 224 ||
      (n[0] === 169 && n[1] === 254) || (n[0] === 172 && n[1] >= 16 && n[1] <= 31) ||
      (n[0] === 192 && n[1] === 168) || (n[0] === 100 && n[1] >= 64 && n[1] <= 127);
  }
  if (v === 6) {
    const x = address.toLowerCase();
    return x === '::' || x === '::1' || x.startsWith('fc') || x.startsWith('fd') ||
      x.startsWith('fe8') || x.startsWith('fe9') || x.startsWith('fea') || x.startsWith('feb') ||
      x.startsWith('ff') || x.startsWith('::ffff:');
  }
  return true;
}
async function safeHttpsUrl(value, hosts) {
  let u;
  try { u = new URL(String(value || '')); } catch { return null; }
  if (u.protocol !== 'https:' || u.username || u.password || (u.port && u.port !== '443')) return null;
  if (!hostAllowed(u.hostname, hosts)) return null;
  try {
    if (net.isIP(u.hostname)) {
      if (isPrivateIp(u.hostname)) return null;
    } else {
      const addresses = await dns.lookup(u.hostname, { all: true, verbatim: true });
      if (!addresses.length || addresses.some((x) => isPrivateIp(x.address))) return null;
    }
  } catch { return null; }
  return u;
}
function articleLocation(article) {
  const locality = textOnly(article.locality);
  const district = textOnly(article.district);
  const state = textOnly(article.stateName || article.state);
  const category = String(article.category || '').toLowerCase();
  if (category === 'amethi') {
    if (!/amethi/i.test(district || locality) || (state && !/uttar.?pradesh|uttar-pradesh/i.test(state))) return '';
    return [locality, district || 'Amethi', 'Uttar Pradesh'].filter(Boolean).join(' · ');
  }
  if (category === 'rajya' && !state) return '';
  if (category === 'lucknow' && !(locality || district || state)) return 'Lucknow · Uttar Pradesh';
  return [locality, district, state].filter(Boolean).join(' · ');
}
function translatedText(article, lang) {
  const tr = article.translations && article.translations[lang] || {};
  if (lang === 'hi') return { title: textOnly(article.title), desc: textOnly(article.desc) };
  return { title: textOnly(tr.title), desc: textOnly(tr.desc) };
}
function categoryRequirements(article) {
  const category = String(article.category || '').toLowerCase();
  const en = translatedText(article, 'en');
  const aw = translatedText(article, 'aw');
  if (category === 'amethi' && (!en.title || !en.desc || !aw.title || !aw.desc)) return false;
  if ((category === 'rajya' || category === 'krishi') && (!en.title || !en.desc)) return false;
  return true;
}
function articleTimeMs(article) {
  const n = Number(article.ts || article.publishedAt || 0);
  if (!n) return 0;
  return n < 100000000000 ? n * 1000 : n;
}
async function eligible(article, now = Date.now(), mediaStore = null) {
  if (!article || typeof article !== 'object' || article.auto || article.autoVideo) return null;
  const title = textOnly(article.title);
  const desc = textOnly(article.desc);
  if (!title || !desc || !categoryRequirements(article)) return null;
  const ageMs = now - articleTimeMs(article);
  const maxAge = envInt('AUTO_VIDEO_MAX_AGE_HOURS', 24, 1, 72) * 60 * 60 * 1000;
  if (!ageMs || ageMs < -5 * 60 * 1000 || ageMs > maxAge) return null;
  const category = String(article.category || '').toLowerCase();
  const allowedCategories = listEnv('AUTO_VIDEO_CATEGORIES');
  if (!allowedCategories.length || !allowedCategories.includes(category)) return null;
  const location = articleLocation(article);
  if (!location) return null;
  const sourceUrl = article.sourceUrl || article.link;
  const sourceHosts = listEnv('AUTO_VIDEO_SOURCE_HOSTS');
  const source = await safeHttpsUrl(sourceUrl, sourceHosts);
  if (!source) return null;
  if (category === 'krishi') {
    const officialHosts = listEnv('AUTO_VIDEO_OFFICIAL_HOSTS');
    if (!officialHosts.length || !hostAllowed(source.hostname, officialHosts)) return null;
  }
  const imageHosts = listEnv('AUTO_VIDEO_IMAGE_HOSTS');
  let imageUrl = null;
  let localImageId = '';
  const imageValue = String(article.image || '');
  const localMatch = imageValue.match(/^\/media\/([a-f0-9]{32})$/);
  if (localMatch && mediaStore && typeof mediaStore.storedFile === 'function') {
    const storedPath = await mediaStore.storedFile(localMatch[1], 'thumbnail');
    if (!storedPath) return null;
    localImageId = localMatch[1];
  } else {
    imageUrl = await safeHttpsUrl(imageValue, imageHosts);
    if (!imageUrl) return null;
  }
  const sourceAge = articleTimeMs(article);
  const id = String(article.id || crypto.createHash('sha256').update(`${source.href}|${title}`).digest('hex').slice(0, 24));
  return { article, id, title, desc, sourceUrl: source.href, sourceHost: source.hostname, imageUrl: imageUrl ? imageUrl.href : imageValue, imageHost: imageUrl ? imageUrl.hostname : 'local-media', localImageId, location, category, sourceAge };
}
function selectScript(candidate) {
  const lang = String(process.env.AUTO_VIDEO_LANGUAGE || 'hi').toLowerCase();
  if (!['hi', 'en', 'aw'].includes(lang)) throw new Error('AUTO_VIDEO_LANGUAGE must be hi, en or aw.');
  const fields = translatedText(candidate.article, lang);
  if (!fields.title || !fields.desc) throw new Error(`No ${lang} script is available for this story.`);
  const sourceLabel = textOnly(candidate.article.originalSource || candidate.article.publisher || candidate.article.source || candidate.sourceHost).slice(0, 100);
  const maxChars = envInt('AUTO_VIDEO_MAX_SCRIPT_CHARS', 1800, 250, 3000);
  let text = `${fields.title}. ${fields.desc}. समाचार का स्रोत: ${sourceLabel}.`;
  if (text.length > maxChars) text = text.slice(0, maxChars).replace(/\s+\S*$/, '') + '।';
  return { text, lang, sourceLabel };
}
async function downloadImage(candidate, outPath, mediaStore) {
  if (candidate.localImageId) {
    const localPath = await mediaStore.storedFile(candidate.localImageId, 'thumbnail');
    if (!localPath) throw new Error('Location thumbnail is missing from configured media storage.');
    const bytes = await fs.promises.readFile(localPath);
    const jpeg = bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
    const png = bytes.length >= 8 && bytes.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10]));
    const webp = bytes.length >= 12 && bytes.toString('ascii',0,4)==='RIFF' && bytes.toString('ascii',8,12)==='WEBP';
    if (!(jpeg || png || webp)) throw new Error('Uploaded location thumbnail signature is invalid.');
    await fs.promises.writeFile(outPath, bytes, { mode: 0o600, flag: 'wx' });
    return;
  }
  const url = await safeHttpsUrl(candidate.imageUrl, listEnv('AUTO_VIDEO_IMAGE_HOSTS'));
  if (!url || url.hostname !== candidate.imageHost) throw new Error('Source image host validation failed.');
  const response = await fetch(url, {
    method: 'GET', redirect: 'error',
    headers: { 'User-Agent': 'NewsUddanAutoVideo/1.0', Accept: 'image/jpeg,image/png,image/webp' },
    signal: AbortSignal.timeout(15000),
  });
  if (!response.ok) throw new Error(`Thumbnail fetch returned HTTP ${response.status}.`);
  const type = String(response.headers.get('content-type') || '').split(';')[0].toLowerCase();
  const allowedTypes = new Set(['image/jpeg', 'image/png', 'image/webp']);
  if (!allowedTypes.has(type)) throw new Error('Thumbnail must be JPEG, PNG or WebP.');
  const limit = envInt('AUTO_VIDEO_MAX_IMAGE_BYTES', 10485760, 1024, 20971520);
  const len = Number(response.headers.get('content-length') || 0);
  if (len > limit) throw new Error('Thumbnail exceeds configured size.');
  const chunks = [];
  let size = 0;
  for await (const chunk of response.body) {
    size += chunk.length;
    if (size > limit) { try { await response.body.cancel(); } catch {} throw new Error('Thumbnail exceeds configured size.'); }
    chunks.push(Buffer.from(chunk));
  }
  const buf = Buffer.concat(chunks);
  const jpeg = buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff;
  const png = buf.length >= 8 && buf.subarray(0, 8).equals(Buffer.from([137,80,78,71,13,10,26,10]));
  const webp = buf.length >= 12 && buf.toString('ascii',0,4)==='RIFF' && buf.toString('ascii',8,12)==='WEBP';
  if (!(jpeg || png || webp)) throw new Error('Thumbnail file signature is invalid.');
  await fs.promises.writeFile(outPath, buf, { mode: 0o600, flag: 'wx' });
  return type;
}
function loadVoiceProvider() {
  const moduleName = String(process.env.VOICE_PROVIDER_MODULE || '').trim();
  if (!moduleName) throw new Error('Voice provider is not selected/configured.');
  const modulePath = path.isAbsolute(moduleName) ? moduleName : path.resolve(__dirname, moduleName);
  const provider = require(modulePath);
  if (!provider || typeof provider.synthesize !== 'function') throw new Error('Voice adapter must export async synthesize(options).');
  if (provider.ready === false) throw new Error('Voice adapter is a template, not a configured provider.');
  return provider;
}
function isAudioFileHeader(buf) {
  return (buf.length >= 3 && buf.toString('ascii', 0, 3) === 'ID3') ||
    (buf.length >= 12 && buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WAVE') ||
    (buf.length >= 4 && buf.toString('ascii', 0, 4) === 'fLaC') ||
    (buf.length >= 4 && buf.toString('ascii', 0, 4) === 'OggS') ||
    (buf.length >= 2 && buf[0] === 0xff && (buf[1] & 0xe0) === 0xe0);
}
async function synthesize(provider, script, paths) {
  const sample = path.resolve(String(process.env.VOICE_SAMPLE_PATH || ''));
  if (!process.env.VOICE_SAMPLE_PATH || !fs.existsSync(sample) || !fs.statSync(sample).isFile()) throw new Error('Own voice sample is missing; keep it outside the GitHub repository.');
  const projectRoot = path.resolve(__dirname) + path.sep;
  if (sample.startsWith(projectRoot)) throw new Error('Voice sample must be stored outside the code/repository folder.');
  const apiKey = String(process.env.VOICE_API_KEY || '');
  const voiceId = String(process.env.VOICE_ID || '');
  if (!apiKey || !voiceId) throw new Error('VOICE_API_KEY and VOICE_ID must be set in Render Environment.');
  await provider.synthesize({
    text: script.text, language: script.lang, voiceId,
    samplePath: sample, outputPath: paths.audioPath,
    apiKey, // passed to the chosen adapter only; never logged or stored in articles
  });
  const st = await fs.promises.stat(paths.audioPath).catch(() => null);
  if (!st || !st.isFile() || st.size < 1024 || st.size > 30 * 1024 * 1024) throw new Error('Voice provider did not create a valid-size audio file.');
  const fh = await fs.promises.open(paths.audioPath, 'r');
  const head = Buffer.alloc(16);
  try { await fh.read(head, 0, head.length, 0); } finally { await fh.close(); }
  if (!isAudioFileHeader(head)) throw new Error('Voice provider output is not recognized audio.');
}
async function runFfmpeg(imagePath, audioPath, outputPath, maxBytes) {
  const ffmpeg = String(process.env.FFMPEG_PATH || 'ffmpeg');
  const args = [
    '-hide_banner','-loglevel','error','-y',
    '-loop','1','-framerate','25','-i',imagePath,
    '-i',audioPath,
    '-vf','scale=1280:720:force_original_aspect_ratio=decrease,pad=1280:720:(ow-iw)/2:(oh-ih)/2,format=yuv420p',
    '-c:v','libx264','-preset','veryfast','-tune','stillimage',
    '-c:a','aac','-b:a','128k','-shortest','-movflags','+faststart','-fs',String(maxBytes),
    outputPath,
  ];
  await execFileAsync(ffmpeg, args, { timeout: 180000, maxBuffer: 2 * 1024 * 1024 });
  const st = await fs.promises.stat(outputPath).catch(() => null);
  if (!st || !st.isFile() || st.size < 1024 || st.size > maxBytes) throw new Error('FFmpeg did not produce a valid-size MP4.');
  const fh = await fs.promises.open(outputPath, 'r');
  const head = Buffer.alloc(16);
  try { await fh.read(head, 0, head.length, 0); } finally { await fh.close(); }
  if (head.toString('ascii', 4, 8) !== 'ftyp') throw new Error('FFmpeg output is not a valid MP4 container.');
  const ffprobe = String(process.env.FFPROBE_PATH || 'ffprobe');
  const probe = await execFileAsync(ffprobe, ['-v','error','-show_entries','format=duration:stream=codec_type','-of','json',outputPath], { timeout: 30000, maxBuffer: 512 * 1024 });
  const parsed = JSON.parse(probe.stdout || '{}');
  const types = new Set((parsed.streams || []).map((x) => x.codec_type));
  if (!(Number(parsed.format && parsed.format.duration) > 0) || !types.has('video') || !types.has('audio')) {
    throw new Error('ffprobe did not confirm both video and narration audio.');
  }
}
async function storageAlert(mediaStore, phase) {
  const s = await mediaStore.status();
  const pct = s.maxBytes ? (s.usedBytes / s.maxBytes) * 100 : 0;
  const warn = envInt('AUTO_VIDEO_ALERT_WARN_PERCENT', 80, 50, 95);
  const critical = envInt('AUTO_VIDEO_ALERT_CRITICAL_PERCENT', 90, warn + 1, 99);
  const physicalLow = s.diskBytes > 0 && s.freeBytes <= s.reserveBytes;
  if (pct < warn && !physicalLow) return s;
  const level = pct >= critical || physicalLow ? 'CRITICAL' : 'WARNING';
  const message = `[auto-video][storage ${level}] phase=${phase} used=${s.usedBytes}/${s.maxBytes} bytes free=${s.freeBytes} reserve=${s.reserveBytes}; only video files may be pruned, news is untouched.`;
  console.warn(message);
  const hook = String(process.env.AUTO_VIDEO_ALERT_WEBHOOK || '').trim();
  if (hook) {
    try {
      const u = new URL(hook);
      if (u.protocol === 'https:') {
        await fetch(u, { method: 'POST', headers: { 'content-type':'application/json' }, body: JSON.stringify({ text: message }), signal: AbortSignal.timeout(8000) });
      }
    } catch (e) { console.warn('[auto-video] storage alert webhook failed; check Render logs.'); }
  }
  return s;
}
function currentSlot(ownNews, now = new Date()) {
  const { day, minutes } = istParts(now);
  const slots = parseSlots();
  const done = new Set((ownNews || []).filter((a) => a && a.autoVideo && a.autoVideoDate === day).map((a) => Number(a.autoVideoSlot)));
  for (let i = 0; i < slots.length; i++) {
    if (minutes >= slots[i].minutes && !done.has(i)) return { day, slot: i, label: slots[i].label };
  }
  return null;
}
function getVoiceSampleRequirements() {
  return {
    enabled: enabled(),
    hasProviderModule: !!process.env.VOICE_PROVIDER_MODULE,
    hasApiKey: !!process.env.VOICE_API_KEY,
    hasVoiceId: !!process.env.VOICE_ID,
    hasSamplePath: !!process.env.VOICE_SAMPLE_PATH,
    hasSourceAllowlist: listEnv('AUTO_VIDEO_SOURCE_HOSTS').length > 0,
    hasImageAllowlist: listEnv('AUTO_VIDEO_IMAGE_HOSTS').length > 0,
  };
}
async function runOnce(deps) {
  if (!enabled()) return { skipped: true, reason: 'AUTO_VIDEO_ENABLED/AUTO_VIDEO_AUTO_PUBLISH are not both 1.' };
  if (running) return { skipped: true, reason: 'Worker already running.' };
  if (!deps || !deps.mediaStore || !deps.getArticles || !deps.getOwnNews || !deps.publish) return { skipped: true, reason: 'Worker dependencies are incomplete.' };
  if (!deps.mediaStore.enabled()) return { skipped: true, reason: 'Persistent media storage is not enabled with a quota.' };
  const reqs = getVoiceSampleRequirements();
  if (!reqs.hasProviderModule || !reqs.hasApiKey || !reqs.hasVoiceId || !reqs.hasSamplePath || !reqs.hasSourceAllowlist || !reqs.hasImageAllowlist) {
    return { skipped: true, reason: 'Voice sample/provider or source/image allowlist is not configured.' };
  }
  const ownNews = deps.getOwnNews();
  const slot = currentSlot(ownNews);
  if (!slot) return { skipped: true, reason: 'No due publish slot or daily cap already reached.' };
  const cap = Math.min(MAX_DAILY_HARD_CAP, envInt('AUTO_VIDEO_DAILY_LIMIT', 3, 1, MAX_DAILY_HARD_CAP));
  const todayCount = ownNews.filter((a) => a && a.autoVideo && a.autoVideoDate === slot.day).length;
  if (todayCount >= cap) return { skipped: true, reason: 'Daily auto-video cap reached.' };
  const existing = new Set(ownNews.map((a) => String(a.videoSourceId || '')));
  const candidates = [];
  const sourceArticles = [...(deps.getArticles() || []), ...(deps.getOwnNews() || []).filter((a) => a && !a.autoVideo)];
  for (const article of sourceArticles) {
    const c = await eligible(article, Date.now(), deps.mediaStore);
    if (c && !existing.has(c.id)) candidates.push(c);
  }
  candidates.sort((a, b) => b.sourceAge - a.sourceAge);
  const candidate = candidates[0];
  if (!candidate) {
    if (Date.now() - lastEmptyLog > 60 * 60 * 1000) {
      console.log('[auto-video] no eligible source with verified location, allowed publisher and matching thumbnail; no post made.');
      lastEmptyLog = Date.now();
    }
    return { skipped: true, reason: 'No eligible verified source/image candidate.' };
  }

  running = true;
  let workDir = '';
  try {
    workDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'news-uddan-video-'));
    const paths = {
      imagePath: path.join(workDir, 'thumbnail'),
      audioPath: path.join(workDir, 'narration.audio'),
      videoPath: path.join(workDir, 'story.mp4'),
    };
    const storageBefore = await storageAlert(deps.mediaStore, 'before-render');
    if (!storageBefore.enabled || !storageBefore.maxBytes) return { skipped: true, reason: 'Storage quota is not configured.' };
    await downloadImage(candidate, paths.imagePath, deps.mediaStore);
    const script = selectScript(candidate);
    const provider = loadVoiceProvider();
    await synthesize(provider, script, paths);
    const maxVideoBytes = Number(storageBefore.maxVideoBytes || 150 * 1024 * 1024);
    await runFfmpeg(paths.imagePath, paths.audioPath, paths.videoPath, maxVideoBytes);
    const refs = deps.getReferencedMediaIds ? deps.getReferencedMediaIds() : [];
    const stored = await deps.mediaStore.storeGeneratedVideo(paths.videoPath, refs);
    await storageAlert(deps.mediaStore, 'after-store');
    const sourceLabel = textOnly(candidate.article.originalSource || candidate.article.publisher || candidate.article.source || candidate.sourceHost).slice(0, 100);
    const id = 'own-video-' + crypto.createHash('sha256').update(`${candidate.id}|${slot.day}|${slot.slot}`).digest('hex').slice(0, 24);
    const post = {
      id,
      title: candidate.title,
      desc: `${candidate.desc}\n\nस्रोत: ${sourceLabel}\nमूल स्रोत: ${candidate.sourceUrl}\nयह वीडियो उपलब्ध स्रोत-सामग्री पर आधारित है।`,
      link: candidate.sourceUrl,
      image: candidate.article.image,
      videoUrl: stored.url,
      videoSourceId: candidate.id,
      autoVideo: true,
      autoVideoDate: slot.day,
      autoVideoSlot: slot.slot,
      locality: textOnly(candidate.article.locality || ''),
      district: textOnly(candidate.article.district || ''),
      state: candidate.article.state || '',
      sourceUrl: candidate.sourceUrl,
      byline: 'News Uddan Team',
      source: 'News Uddan',
      category: candidate.category,
      ts: Date.now(),
      own: true,
      translations: candidate.article.translations || {},
    };
    const posted = await deps.publish(post);
    if (!posted) return { skipped: true, reason: 'Duplicate article detected; video kept as unreferenced media for video-only cleanup.', videoUrl: stored.url };
    console.log(`[auto-video] published slot ${slot.label} IST for ${candidate.location}; source=${candidate.sourceHost}; media=${stored.id}`);
    return { ok: true, articleId: id, videoUrl: stored.url, slot: slot.label, location: candidate.location };
  } catch (e) {
    const key = String(process.env.VOICE_API_KEY || '');
    let message = String(e && e.message || e).slice(0, 220);
    if (key) message = message.split(key).join('[redacted]');
    console.error('[auto-video] job failed:', message);
    return { ok: false, error: message };
  } finally {
    try { await fs.promises.rm(workDir, { recursive: true, force: true }); } catch {}
    running = false;
  }
}
function start(deps) {
  if (!enabled()) {
    console.log('[auto-video] disabled by default; set AUTO_VIDEO_ENABLED=1 and AUTO_VIDEO_AUTO_PUBLISH=1 only after provider, consent, disk quota and allowlists are verified.');
    return false;
  }
  const reqs = getVoiceSampleRequirements();
  const sample = path.resolve(String(process.env.VOICE_SAMPLE_PATH || ''));
  const projectRoot = path.resolve(__dirname) + path.sep;
  if (!deps || !deps.mediaStore || !deps.mediaStore.enabled()) { console.warn('[auto-video] not started: verified persistent media storage/quota is not enabled.'); return false; }
  if (!reqs.hasProviderModule || !reqs.hasApiKey || !reqs.hasVoiceId || !reqs.hasSamplePath || !reqs.hasSourceAllowlist || !reqs.hasImageAllowlist || !fs.existsSync(sample) || sample.startsWith(projectRoot)) {
    console.warn('[auto-video] not started: provider, own sample outside repo, API env, or source/image allowlist is missing.');
    return false;
  }
  try { loadVoiceProvider(); }
  catch (e) { console.warn('[auto-video] not started:', String(e.message || e).slice(0, 160)); return false; }
  if (timer) return true;
  const pollMs = envInt('AUTO_VIDEO_POLL_MS', 300000, 60000, 3600000);
  timer = setInterval(() => { runOnce(deps).catch((e) => console.error('[auto-video] scheduler error:', String(e.message || e).slice(0, 160))); }, pollMs);
  if (timer.unref) timer.unref();
  console.log(`[auto-video] scheduler ready; up to ${Math.min(3, envInt('AUTO_VIDEO_DAILY_LIMIT', 3, 1, 3))} source-verified videos/day at ${parseSlots().map((x) => x.label).join(', ')} IST; only video files are eligible for cleanup.`);
  return true;
}

module.exports = { start, runOnce, eligible, articleLocation, currentSlot, getVoiceSampleRequirements };

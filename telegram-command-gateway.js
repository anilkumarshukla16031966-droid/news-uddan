'use strict';

const crypto = require('crypto');

const MAX_DRAFT_CHARS = 12000;
function tokenMatches(received, expected) {
  if (typeof received !== 'string' || typeof expected !== 'string' || !received || !expected) return false;
  const a = Buffer.from(received, 'utf8');
  const b = Buffer.from(expected, 'utf8');
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}
function isEnabled(env = process.env) {
  const botToken = String(env.TELEGRAM_BOT_TOKEN || '').trim();
  const secret = String(env.TELEGRAM_WEBHOOK_SECRET || '').trim();
  const allowed = String(env.TELEGRAM_ALLOWED_CHAT_ID || '').split(',').map((x) => x.trim()).filter(Boolean);
  return env.TELEGRAM_ENABLED === '1' && /^\d{5,16}:[A-Za-z0-9_-]{20,100}$/.test(botToken) &&
    /^[A-Za-z0-9_-]{32,256}$/.test(secret) && allowed.length > 0 && allowed.every((x) => /^-?\d{1,20}$/.test(x));
}
function allowedChat(chatId, env = process.env) {
  const allow = String(env.TELEGRAM_ALLOWED_CHAT_ID || '').split(',').map((x) => x.trim()).filter((x) => /^-?\d{1,20}$/.test(x));
  return allow.includes(String(chatId || ''));
}
function commandOf(text) {
  const first = String(text || '').trimStart().split(/\s+/, 1)[0];
  return first.replace(/@[^\s]+$/, '').toLowerCase();
}
function parseDraftText(text) {
  const raw = String(text || '').slice(0, MAX_DRAFT_CHARS);
  const first = raw.trimStart().split(/\s+/, 1)[0];
  const command = first.startsWith('/') ? first.replace(/@[^\s]+$/, '').toLowerCase() : '';
  const rest = command ? raw.trimStart().slice(first.length).replace(/^\s*/, '') : raw.trim();
  const pieces = rest.split(/\n\s*---\s*\n/);
  const header = pieces.shift() || '';
  let body = pieces.join('\n---\n').trim();
  const fields = { title: '', state: '', category: '', consent: false, body };
  const remaining = [];
  for (const line of header.split(/\r?\n/)) {
    const m = line.match(/^\s*(title|headline|शीर्षक|state|राज्य|category|श्रेणी|अनुमति|consent)\s*[:：]\s*(.*)\s*$/i);
    if (!m) { if (line.trim()) remaining.push(line.trim()); continue; }
    const key = m[1].toLowerCase();
    const value = m[2].trim();
    if (['title','headline','शीर्षक'].includes(key)) fields.title = value.slice(0, 200);
    else if (['state','राज्य'].includes(key)) fields.state = value.slice(0, 100);
    else if (['category','श्रेणी'].includes(key)) fields.category = value.slice(0, 100);
    else if (['consent','अनुमति'].includes(key)) fields.consent = /^(yes|y|ha|haan|हाँ|हां|अनुमति है|confirmed|confirm)$/i.test(value);
  }
  if (!body && remaining.length) body = remaining.join('\n').trim();
  fields.body = body.slice(0, MAX_DRAFT_CHARS);
  return { command, fields };
}
function mergeDraft(oldDraft, incoming) {
  const old = oldDraft && typeof oldDraft === 'object' ? oldDraft : {};
  const next = incoming && typeof incoming === 'object' ? incoming : {};
  const joined = [String(old.body || '').trim(), String(next.body || '').trim()].filter(Boolean).join('\n\n').slice(0, MAX_DRAFT_CHARS);
  return {
    title: String(next.title || old.title || '').slice(0, 200),
    state: String(next.state || old.state || '').slice(0, 100),
    category: String(next.category || old.category || '').slice(0, 100),
    consent: next.consent === true || old.consent === true,
    body: joined,
    photoFileId: String(next.photoFileId || old.photoFileId || ''),
    telegramUpdateId: String(next.telegramUpdateId || old.telegramUpdateId || ''),
    draftId: String(next.draftId || old.draftId || crypto.randomUUID()),
  };
}

async function telegramApi(token, method, payload, timeoutMs = 12000) {
  if (!/^\d{5,16}:[A-Za-z0-9_-]{20,100}$/.test(String(token || ''))) throw new Error('Invalid Telegram bot token configuration.');
  if (!/^[A-Za-z]+$/.test(method)) throw new Error('Invalid Telegram method.');
  const url = `https://api.telegram.org/bot${token}/${method}`;
  const response = await fetch(url, {
    method: 'POST', redirect: 'error',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(payload || {}),
    signal: AbortSignal.timeout(timeoutMs),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok || data.ok !== true) throw new Error(`Telegram ${method} failed (HTTP ${response.status}).`);
  return data.result;
}
async function sendTelegramMessage(token, chatId, text) {
  const safe = String(text || '').slice(0, 3500);
  return telegramApi(token, 'sendMessage', { chat_id: chatId, text: safe, disable_web_page_preview: true });
}
async function downloadTelegramPhoto(token, fileId, maxBytes = 10 * 1024 * 1024) {
  if (!fileId || String(fileId).length > 256) throw new Error('Invalid Telegram photo id.');
  const meta = await telegramApi(token, 'getFile', { file_id: fileId });
  const filePath = String(meta && meta.file_path || '');
  const fileSize = Number(meta && meta.file_size || 0);
  if (!filePath || filePath.includes('..') || !/^[A-Za-z0-9_./-]+$/.test(filePath)) throw new Error('Telegram returned an invalid photo path.');
  if (fileSize > maxBytes) throw new Error('Telegram thumbnail exceeds the configured image limit.');
  const url = `https://api.telegram.org/file/bot${token}/${filePath}`;
  const response = await fetch(url, { method: 'GET', redirect: 'error', signal: AbortSignal.timeout(20000) });
  if (!response.ok || !response.body) throw new Error('Telegram photo download failed.');
  const length = Number(response.headers.get('content-length') || 0);
  if (length > maxBytes) throw new Error('Telegram thumbnail exceeds the configured image limit.');
  const chunks = [];
  let size = 0;
  for await (const chunk of response.body) {
    size += chunk.length;
    if (size > maxBytes) { try { await response.body.cancel(); } catch {} throw new Error('Telegram thumbnail exceeds the configured image limit.'); }
    chunks.push(Buffer.from(chunk));
  }
  return { buffer: Buffer.concat(chunks), contentType: String(response.headers.get('content-type') || 'application/octet-stream') };
}

class TelegramCommandGateway {
  constructor({ env = process.env, onPublish, onVideo, sendMessage = sendTelegramMessage, draftStore = null } = {}) {
    this.env = env;
    this.onPublish = onPublish;
    this.onVideo = onVideo;
    this.sendMessage = sendMessage;
    this.drafts = new Map();
    this.draftStore = draftStore;
    this.draftsLoaded = false;
    this.seenUpdates = new Set();
    this.processingUpdates = new Set();
    this.chatQueues = new Map();
  }

  enabled() { return isEnabled(this.env); }

  async handle(update, webhookSecret) {
    if (!this.enabled()) return { status: 503, body: { ok: false, error: 'TELEGRAM_NOT_CONFIGURED' } };
    if (!tokenMatches(String(webhookSecret || ''), String(this.env.TELEGRAM_WEBHOOK_SECRET || ''))) {
      return { status: 401, body: { ok: false, error: 'UNAUTHORIZED' } };
    }
    if (!update || typeof update !== 'object') return { status: 400, body: { ok: false, error: 'INVALID_UPDATE' } };
    const updateId = String(update.update_id || '');
    if (updateId && (this.seenUpdates.has(updateId) || this.processingUpdates.has(updateId))) {
      return { status: 200, body: { ok: true, duplicate: true } };
    }
    if (updateId) this.processingUpdates.add(updateId);
    const message = update.message || update.edited_message;
    const senderId = message && message.from && message.from.id;
    const samePrivateSender = message && message.chat && message.chat.type === 'private' &&
      String(senderId || '') === String(message.chat.id || '') && message.from && message.from.is_bot !== true;
    if (!message || !message.chat || !samePrivateSender || !allowedChat(senderId, this.env)) {
      this.finishUpdate(updateId);
      return { status: 200, body: { ok: true, ignored: true } };
    }
    const chatId = String(message.chat.id);
    let result;
    try { result = await this.runForChat(chatId, async () => {
      await this.loadDrafts();
      const token = String(this.env.TELEGRAM_BOT_TOKEN || '');
      const rawText = String(message.text || message.caption || '');
      const command = commandOf(rawText);
      const photo = Array.isArray(message.photo) && message.photo.length ? message.photo[message.photo.length - 1] : null;
      const existing = this.drafts.get(chatId) || null;
      const parsed = parseDraftText(rawText);
      const incoming = parsed.fields;
      if (photo) incoming.photoFileId = String(photo.file_id || '');

      try {
        if (command === '/cancel') {
          const oldDraft = this.drafts.get(chatId);
          this.drafts.delete(chatId);
          if (!await this.saveDrafts()) { if (oldDraft) this.drafts.set(chatId, oldDraft); throw new Error('TELEGRAM_DRAFT_SAVE_FAILED'); }
          await this.sendMessage(token, chatId, 'Draft cancel kar diya. Koi khabar publish nahi hui.');
        } else if (command === '/draft') {
          const draft = mergeDraft(null, incoming);
          this.drafts.set(chatId, draft);
          if (!await this.saveDrafts()) { this.drafts.delete(chatId); throw new Error('TELEGRAM_DRAFT_SAVE_FAILED'); }
          await this.sendMessage(token, chatId, 'Draft shuru ho gaya. Agle text/photo messages draft mein judenge. Publish tabhi hoga jab tum /publish bhejoge.');
        } else if (command === '/publish' || command === '/video') {
          const draft = mergeDraft(existing, incoming);
          if (updateId) draft.telegramUpdateId = updateId;
          if (!draft.title || !draft.body || !draft.state || !draft.category || draft.consent !== true) {
            throw new Error('Draft incomplete: शीर्षक, पूरा script, राज्य, कैटेगरी और “अनुमति: हाँ” आवश्यक हैं।');
          }
          if (command === '/publish') {
            if (typeof this.onPublish !== 'function') throw new Error('Telegram publishing handler is not wired.');
            const result = await this.onPublish(draft);
            this.drafts.delete(chatId);
            if (!await this.saveDrafts()) { this.drafts.set(chatId, draft); throw new Error('TELEGRAM_DRAFT_SAVE_FAILED'); }
            await this.sendMessage(token, chatId, `Khabar publish ho gayi: ${result.url || result.id}`);
          } else {
            if (typeof this.onVideo !== 'function') throw new Error('On-demand video handler is not wired.');
            const result = await this.onVideo(draft);
            if (result && result.published) {
              this.drafts.delete(chatId);
              if (!await this.saveDrafts()) { this.drafts.set(chatId, draft); throw new Error('TELEGRAM_DRAFT_SAVE_FAILED'); }
            }
            await this.sendMessage(token, chatId, result && result.message || `Video publish ho gaya: ${result && (result.url || result.id) || 'done'}`);
          }
        } else if (existing) {
          const draft = mergeDraft(existing, incoming);
          if (photo && !draft.photoFileId) draft.photoFileId = String(photo.file_id || '');
          this.drafts.set(chatId, draft);
          if (!await this.saveDrafts()) { this.drafts.set(chatId, existing); throw new Error('TELEGRAM_DRAFT_SAVE_FAILED'); }
          await this.sendMessage(token, chatId, photo ? 'Thumbnail draft mein jud gayi. Publish ke liye /publish bhejo.' : 'Text draft mein jud gaya. Publish ke liye /publish bhejo.');
        } else {
          await this.sendMessage(token, chatId, 'Koi post nahi hui. Pehle /draft se draft shuru karo; title, state, category aur “अनुमति: हाँ” bhejo. Phir script/photo bhejo aur sirf publish karna ho to /publish.');
        }
        return { status: 200, body: { ok: true } };
      } catch (error) {
        const messageText = String(error && error.message || 'Request failed').slice(0, 240);
        try { await this.sendMessage(token, chatId, `Publish nahi hua: ${messageText}. Draft safe rakha hai; correction ke baad phir /publish bhejo.`); } catch {}
        return { status: 200, body: { ok: true, rejected: true } };
      }
    }); } finally { this.finishUpdate(updateId); }
    return result;
  }

  async loadDrafts() {
    if (this.draftsLoaded) return;
    this.draftsLoaded = true;
    if (!this.draftStore || typeof this.draftStore.load !== 'function') return;
    const saved = await this.draftStore.load();
    const chats = saved && saved.chats && typeof saved.chats === 'object' ? saved.chats : {};
    for (const [chatId, draft] of Object.entries(chats)) {
      if (allowedChat(chatId, this.env) && draft && typeof draft === 'object') this.drafts.set(String(chatId), mergeDraft(null, draft));
    }
  }

  async saveDrafts() {
    if (!this.draftStore || typeof this.draftStore.save !== 'function') return true;
    const chats = Object.fromEntries(this.drafts.entries());
    try { return (await this.draftStore.save({ chats })) !== false; }
    catch { return false; }
  }

  async runForChat(chatId, task) {
    const previous = this.chatQueues.get(chatId) || Promise.resolve();
    let release;
    const gate = new Promise((resolve) => { release = resolve; });
    const queued = previous.catch(() => {}).then(() => gate);
    this.chatQueues.set(chatId, queued);
    await previous.catch(() => {});
    try { return await task(); }
    finally {
      release();
      if (this.chatQueues.get(chatId) === queued) this.chatQueues.delete(chatId);
    }
  }

  finishUpdate(id) {
    if (!id) return;
    this.processingUpdates.delete(id);
    this.remember(id);
  }

  remember(id) {
    this.seenUpdates.add(id);
    if (this.seenUpdates.size > 1000) this.seenUpdates.delete(this.seenUpdates.values().next().value);
  }
}

module.exports = {
  TelegramCommandGateway, tokenMatches, isEnabled, allowedChat, commandOf,
  parseDraftText, mergeDraft, telegramApi, sendTelegramMessage, downloadTelegramPhoto,
};

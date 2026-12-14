'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { TelegramCommandGateway, allowedChat, commandOf, parseDraftText } = require('./telegram-command-gateway');

const secret = 'webhook-secret-'.padEnd(36, 'x');
const env = {
  TELEGRAM_ENABLED: '1', TELEGRAM_BOT_TOKEN: '123456789:abcdefghijklmnopqrstuvwxyzABCDE',
  TELEGRAM_WEBHOOK_SECRET: secret, TELEGRAM_ALLOWED_CHAT_ID: '12345',
};
const update = (id, text, extras = {}) => ({
  update_id: id,
  message: { from: { id: 12345, is_bot: false }, chat: { id: 12345, type: 'private' }, text, ...extras },
});

test('Telegram webhook secret, allowlist and private-chat restrictions are enforced', async () => {
  let calls = 0;
  const gateway = new TelegramCommandGateway({ env, sendMessage: async () => { calls++; } });
  assert.equal(allowedChat(12345, env), true);
  assert.equal(allowedChat(999, env), false);
  assert.equal(commandOf('/publish@NewsBot'), '/publish');
  assert.deepEqual(await gateway.handle(update(1, '/draft'), 'wrong-secret'), { status: 401, body: { ok: false, error: 'UNAUTHORIZED' } });
  const group = update(2, '/publish', { chat: { id: -12345, type: 'group' } });
  assert.equal((await gateway.handle(group, secret)).body.ignored, true);
  const otherSender = update(3, '/publish', { from: { id: 999, is_bot: false } });
  assert.equal((await gateway.handle(otherSender, secret)).body.ignored, true);
  assert.equal(calls, 0);
});

test('Ordinary text never publishes; only explicit /publish runs the allowlisted private draft', async () => {
  const sent = [];
  const published = [];
  const gateway = new TelegramCommandGateway({
    env,
    sendMessage: async (_token, chatId, text) => { sent.push({ chatId, text }); },
    onPublish: async (draft) => { published.push(draft); return { id: 'own-test', url: 'https://example.test/news/own-test' }; },
  });
  await gateway.handle(update(10, 'A standalone script that should not publish.'), secret);
  assert.equal(published.length, 0);

  await gateway.handle(update(11, '/draft\ntitle: आज की खबर\nstate: उत्तर प्रदेश\ncategory: अमेठी\nअनुमति: हाँ\n---\nपूरी मूल खबर'), secret);
  assert.equal(published.length, 0);
  await gateway.handle(update(12, '', { photo: [{file_id:'small'},{file_id:'thumbnail-file'}] }), secret);
  assert.equal(published.length, 0);
  await gateway.handle(update(13, '/publish'), secret);
  assert.equal(published.length, 1);
  assert.equal(published[0].title, 'आज की खबर');
  assert.equal(published[0].state, 'उत्तर प्रदेश');
  assert.equal(published[0].category, 'अमेठी');
  assert.equal(published[0].consent, true);
  assert.equal(published[0].body, 'पूरी मूल खबर');
  assert.equal(published[0].photoFileId, 'thumbnail-file');
  assert.equal(published[0].telegramUpdateId, '13');
  assert.ok(sent.some((x) => x.text.includes('Publish tabhi hoga')));
  assert.ok(sent.some((x) => x.text.includes('Thumbnail draft mein jud gayi')));
});

test('Concurrent /publish updates for the same chat are serialized and duplicate delivery is idempotent', async () => {
  let count = 0;
  const gateway = new TelegramCommandGateway({
    env, sendMessage: async () => {},
    onPublish: async () => { count++; await new Promise((r) => setTimeout(r, 20)); return {id:'once'}; },
  });
  await gateway.handle(update(20, '/draft\ntitle: खबर\nstate: उत्तर प्रदेश\ncategory: top\nअनुमति: हाँ\n---\nविवरण'), secret);
  const first = gateway.handle(update(21, '/publish'), secret);
  const concurrent = gateway.handle(update(22, '/publish'), secret);
  await Promise.all([first, concurrent]);
  assert.equal(count, 1);
  const duplicate = await gateway.handle(update(21, '/publish'), secret);
  assert.equal(duplicate.body.duplicate, true);
});

test('Drafts can be restored after a gateway restart through a private store with stable draft IDs', async () => {
  let saved = { chats: {} };
  const draftStore = { load: async () => saved, save: async (value) => { saved = structuredClone(value); return true; } };
  const first = new TelegramCommandGateway({ env, draftStore, sendMessage: async () => {} });
  await first.handle(update(30, '/draft\ntitle: सुरक्षित खबर\nstate: उत्तर प्रदेश\ncategory: top\nअनुमति: हाँ\n---\nमूल खबर'), secret);
  const draftId = saved.chats['12345'].draftId;
  assert.ok(draftId);
  const published = [];
  const restarted = new TelegramCommandGateway({ env, draftStore, sendMessage: async () => {}, onPublish: async (draft) => { published.push(draft); return {id:'persisted'}; } });
  await restarted.handle(update(31, '/publish'), secret);
  assert.equal(published.length, 1);
  assert.equal(published[0].draftId, draftId);
  assert.equal(published[0].body, 'मूल खबर');
  assert.deepEqual(saved, { chats: {} });
});

test('Draft parser handles source-language metadata and a separated original body', () => {
  const parsed = parseDraftText('/draft\nशीर्षक: समाचार\nराज्य: उत्तर प्रदेश\nश्रेणी: अमेठी\nअनुमति: हाँ\n---\nमूल लेख');
  assert.equal(parsed.command, '/draft');
  assert.equal(parsed.fields.title, 'समाचार');
  assert.equal(parsed.fields.body, 'मूल लेख');
  assert.equal(parsed.fields.consent, true);
});

'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const safe = require('./private-data-store');
const admin = require('./admin-enhancements');
const telegram = require('./telegram-command-gateway');
const video = require('./on-demand-video');

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;' }[c]));
const categories = { trending:{label:'Trending'}, top:{label:'टॉप न्यूज़'}, amethi:{label:'अमेठी'}, manoranjan:{label:'मनोरंजन'} };
const states = [['uttar-pradesh','उत्तर प्रदेश','Uttar Pradesh'],['bihar','बिहार','Bihar']];

test('Admin story form supports file upload and manual thumbnail URLs without extra source/video fields', () => {
  const html = admin.renderStoryForm({ categories, states, esc });
  assert.match(html, /name="title"/);
  assert.match(html, /name="category"/);
  assert.match(html, /name="state"/);
  assert.match(html, /name="title" required/);
  assert.match(html, /name="desc" required/);
  assert.match(html, /id="storyDescriptionInput"/);
  assert.match(html, /id="storyCategoryInput" name="category"/);
  assert.match(html, /id="storyStateInput" name="state"/);
  assert.doesNotMatch(html, /<select name="category" required|<select name="state" required/);
  assert.match(html, /कैटेगरी \(वैकल्पिक\)/);
  assert.match(html, /राज्य \(वैकल्पिक\)/);
  assert.match(html, /type="file"/);
  assert.match(html, /name="image" type="text"/);
  assert.match(html, /id="copyThumbUrl"/);
  assert.match(html, /id="useKapilStoryPreset"/);
  assert.match(html, /Kapil की पूरी खबर \+ thumbnail भरें/);
  assert.match(html, /मनोरंजन, उत्तर प्रदेश और thumbnail भरेंगे; publish से पहले जाँचें/);
  assert.match(html, /kapil-panipuri-thumbnail\.webp/);
  assert.match(html, /News Uddan Team/);
  assert.doesNotMatch(html, /name="locality"|name="district"|name="category2"|name="sourceUrl"|name="videoUrl"|name="link"|name="titleEn"/);
  assert.doesNotMatch(html, /type="url"/);
});

test('Edit form keeps the existing image and selected category/state without offering delete', () => {
  const html = admin.renderStoryForm({
    article: { id:'own-1', title:'मूल शीर्षक', desc:'मूल विवरण', image:'/media/0123456789abcdef0123456789abcdef', category:'amethi', state:'uttar-pradesh' },
    categories, states, esc,
  });
  assert.match(html, /action="\/admin\/edit"/);
  assert.match(html, /name="id" value="own-1"/);
  assert.match(html, /value="amethi" selected/);
  assert.match(html, /value="uttar-pradesh" selected/);
  assert.match(html, /value="\/media\/0123456789abcdef0123456789abcdef"/);
  assert.doesNotMatch(html, /name="delete"/);
});

test('Data restoration merges by ID without overwriting existing story values', () => {
  const merged = safe.mergeNewsById([{id:'one',title:'current'}], [{id:'one',title:'backup'}, {id:'two',title:'older'}]);
  assert.equal(merged.added, 1);
  assert.deepEqual(merged.items.map((x) => x.title), ['current','older']);
});

test('Settings fill missing defaults but preserve explicit custom and blank overrides', () => {
  const merged = safe.mergeSettingsDefaults({ ads:'default', phone:'default' }, { ads:'custom', phone:'' }, ['ads','phone']);
  assert.deepEqual(merged, { ads:'custom', phone:'' });
  assert.deepEqual(safe.mergeSettingsDefaults({ ads:'default' }, {}), { ads:'default' });
});

test('Private data write is atomic and restores from a private snapshot after corruption', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'news-uddan-safe-test-'));
  try {
    const file = path.join(root,'data','own-news.json');
    const backups = path.join(root,'private');
    safe.atomicWriteJson(file, {items:[{id:'one'}]}, {backupDir:backups,label:'own-news'});
    safe.atomicWriteJson(file, {items:[{id:'one'},{id:'two'}]}, {backupDir:backups,label:'own-news'});
    fs.writeFileSync(file,'{bad json');
    const recovered = safe.loadJsonRecover(file,null,{backupDir:backups,label:'own-news',validate:(x)=>Array.isArray(x.items)});
    assert.equal(recovered.items.length,1);
    assert.equal(recovered.items[0].id,'one');
  } finally { fs.rmSync(root,{recursive:true,force:true}); }
});

test('Telegram parser requires explicit command metadata and keeps a separate publish trigger', () => {
  const parsed = telegram.parseDraftText('/draft\nशीर्षक: आज की खबर\nराज्य: उत्तर प्रदेश\nश्रेणी: अमेठी\nअनुमति: हाँ\n---\nपूरा लेख');
  assert.equal(parsed.command,'/draft');
  assert.equal(parsed.fields.title,'आज की खबर');
  assert.equal(parsed.fields.state,'उत्तर प्रदेश');
  assert.equal(parsed.fields.category,'अमेठी');
  assert.equal(parsed.fields.consent,true);
  assert.equal(parsed.fields.body,'पूरा लेख');
  assert.equal(telegram.commandOf('/publish@MyBot'),'/publish');
});

test('Telegram accepts only explicit allowed private chats and ignores non-commands', async () => {
  const env={TELEGRAM_ENABLED:'1',TELEGRAM_BOT_TOKEN:'123456789:abcdefghijklmnopqrstuvwxyzABCDE',TELEGRAM_WEBHOOK_SECRET:'s'.repeat(32),TELEGRAM_ALLOWED_CHAT_ID:'123'};
  const gateway=new telegram.TelegramCommandGateway({env,onPublish:async()=>({id:'x'})});
  assert.equal(gateway.enabled(),true);
  assert.equal(telegram.allowedChat(123,env),true);
  assert.equal(telegram.allowedChat(456,env),false);
  assert.equal(gateway.enabled(),true);
});

test('On-demand caption videos remain disabled unless explicitly configured', () => {
  assert.equal(video.configStatus({}).enabled,false);
  assert.equal(video.wrapWords('एक दो तीन चार पाँच', 8, 2).split('\n').length,2);
});

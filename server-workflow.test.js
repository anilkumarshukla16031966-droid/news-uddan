'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const http = require('node:http');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const root = __dirname;
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'news-uddan-admin-workflow-'));
const dataDir = path.join(scratch, 'data');
const mediaDir = path.join(scratch, 'verified-test-media');
fs.mkdirSync(dataDir, { recursive: true });
const originalStory = {
  id: 'own-sentinel', title: 'मौजूदा खबर सुरक्षित', desc: 'यह पहले से मौजूद मूल खबर है।',
  category: 'lucknow', categories: ['lucknow'], state: 'uttar-pradesh', district: 'Lucknow',
  image: null, translations: { en:{title:'Legacy translation',desc:'Old translated text'}, aw:{title:'पुरानी अवधी',desc:'पुराना अनुवाद'} }, originalLanguage: 'hi', readerLanguages: ['hi','en','aw'],
  byline: 'News Uddan Team', source: 'News Uddan', ts: 1700000000000, own: true,
};
const expiredAutoAt = Date.now() - 8 * 24 * 60 * 60 * 1000;
const expiredAutoStory = { id: 'own-auto-expired-fixture', title: 'EXPIRED_AUTOMATIC_BODY', desc: 'REMOVE AFTER SEVEN DAYS', ts: expiredAutoAt, auto: true, autoRss: true, autoPublishedAt: expiredAutoAt };
const editedAutoStory = { id: 'own-auto-edited-fixture', title: 'MANUALLY_EDITED_AUTO_BODY', desc: 'KEEP MANUALLY EDITED STORY', ts: expiredAutoAt, auto: true, autoRss: true, autoPublishedAt: expiredAutoAt, manuallyEdited: true };
const privateBackupDir = path.join(dataDir, '.private-backups');
fs.mkdirSync(privateBackupDir, { recursive: true });
fs.writeFileSync(path.join(dataDir, 'own-news.json'), JSON.stringify({ items: [originalStory, expiredAutoStory, editedAutoStory] }));
fs.writeFileSync(path.join(privateBackupDir, 'own-news.test-snapshot.json'), JSON.stringify({ items: [originalStory, expiredAutoStory, editedAutoStory] }), { mode: 0o600 });
fs.writeFileSync(path.join(dataDir, 'settings.json'), JSON.stringify({
  adsenseHead: '<script>custom-head</script>', autoNews: '1',
}));
fs.writeFileSync(path.join(dataDir, 'analytics.json'), JSON.stringify({ totalViews: 7, days: {}, since: 1700000000000 }));
const rssFixtureTime = Date.now() - 60_000;
const rssVolumeFixtures = Array.from({ length: 65 }, (_, index) => ({
  id: `rss-volume-${index + 1}`,
  title: `देश की खबर संख्या ${index + 1} में नया फैसला`,
  desc: `RSS परीक्षण शीर्षक संख्या ${index + 1} का छोटा विवरण।`,
  link: `https://example.test/news/item-${index + 1}`,
  image: null, source: 'Hindi National Feed', category: 'top',
  ts: rssFixtureTime - 10 * 60_000 - index * 60_000, own: false,
}));
const olderBusinessRssFixture = {
  id: 'rss-business-after-global-volume-fixture',
  title: 'निवेशकों के लिए नया नियम जारी हुआ',
  desc: 'यह बिजनेस feed का अलग, मूल विवरण है।',
  link: 'https://business.example/news/rules', image: null,
  source: 'Example Business RSS', category: 'business',
  ts: rssFixtureTime - 2 * 60 * 60_000, own: false,
};
fs.writeFileSync(path.join(dataDir, 'articles.json'), JSON.stringify({
  lastUpdated: rssFixtureTime,
  articles: [{
    id: 'rss-thumbnail-fixture', title: 'लखनऊ में नई सड़क परियोजना शुरू',
    desc: 'नगर में सड़क निर्माण की परियोजना शुरू हुई।', link: 'https://source.example/news/road-project',
    image: 'https://images.example/test/road-project.jpg', source: 'Example Hindi Feed',
    category: 'lucknow', ts: rssFixtureTime, own: false,
  }, {
    id: 'rss-thumbnail-duplicate-fixture', title: 'लखनऊ में नई सड़क परियोजना शुरू',
    desc: 'दूसरे feed ने वही headline दी।', link: 'https://duplicate.example/news/road-project', image: null,
    source: 'Duplicate Hindi Feed', category: 'top', ts: rssFixtureTime - 60_000, own: false,
  }, ...rssVolumeFixtures, olderBusinessRssFixture, {
    id: 'rss-expired-fixture', title: 'EXPIRED_WIRE_BODY', desc: 'REMOVE AFTER SEVEN DAYS',
    link: 'https://source.example/news/old', image: null, source: 'Example Hindi Feed',
    category: 'top', ts: Date.now() - 8 * 24 * 60 * 60 * 1000, own: false,
  }],
}));

let child;
let baseUrl;
let cookie = '';
let childOutput = '';

test.before(async () => {
  const env = {
    PATH: process.env.PATH || '/usr/bin:/bin', HOME: process.env.HOME || '/tmp',
    PORT: '0', NODE_ENV: 'test', ADMIN_PASS: 'workflow-test-password',
    DATA_DIR: dataDir, PRIVATE_BACKUP_DIR: path.join(dataDir, '.private-backups'),
    SITE_URL: 'http://127.0.0.1', NEWS_UDDAN_TEST_MODE: '1',
    AUTO_NEWS_FORCE_ON: '0', AUTO_NEWS_ENABLED: '0', AUTO_PUBLISH_ENABLED: '0', AUTO_TRANSLATION_ENABLED: '0',
    TELEGRAM_ENABLED: '0', ON_DEMAND_VIDEO_ENABLED: '0',
    MEDIA_ENABLED: '1', MEDIA_PERSISTENT_STORAGE_VERIFIED: '1', MEDIA_DIR: mediaDir,
    MEDIA_MAX_BYTES: '50000000', MEDIA_MAX_IMAGE_BYTES: '10485760', MEDIA_MAX_VIDEO_BYTES: '1000000',
    MEDIA_DAILY_VIDEO_LIMIT: '3', MEDIA_RESERVE_BYTES: '1',
  };
  child = spawn(process.execPath, [path.join(root, 'server.js')], { cwd: root, env, stdio: ['ignore', 'pipe', 'pipe'] });
  await new Promise((resolve, reject) => {
    let settled = false;
    const timer = setTimeout(() => { if (!settled) { settled = true; reject(new Error(`server startup timeout: ${childOutput}`)); } }, 12000);
    const collect = (chunk) => {
      childOutput += chunk.toString();
      const match = childOutput.match(/NEWS UDDAN v2 live → http:\/\/0\.0\.0\.0:(\d+)/);
      if (match && !settled) { settled = true; clearTimeout(timer); baseUrl = `http://127.0.0.1:${match[1]}`; resolve(); }
    };
    child.stdout.on('data', collect);
    child.stderr.on('data', collect);
    child.on('error', (e) => { if (!settled) { settled = true; clearTimeout(timer); reject(e); } });
    child.on('exit', (code) => { if (!settled) { settled = true; clearTimeout(timer); reject(new Error(`server exited ${code}: ${childOutput}`)); } });
  });
  const login = await fetch(`${baseUrl}/admin/login`, {
    method: 'POST', redirect: 'manual',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ pass: 'workflow-test-password' }),
  });
  assert.equal(login.status, 302);
  cookie = String(login.headers.get('set-cookie') || '').split(';')[0];
  assert.match(cookie, /^uddan_admin=/);
});

test.after(async () => {
  if (child && child.exitCode == null) {
    child.kill('SIGTERM');
    await new Promise((resolve) => child.once('exit', resolve));
  }
  fs.rmSync(scratch, { recursive: true, force: true });
});

function adminFetch(urlPath, options = {}) {
  const headers = { ...(options.headers || {}), cookie };
  return fetch(`${baseUrl}${urlPath}`, { ...options, headers, redirect: options.redirect || 'manual' });
}
function readOwnNews() {
  return JSON.parse(fs.readFileSync(path.join(dataDir, 'own-news.json'), 'utf8')).items;
}
function form(values) { return new URLSearchParams(values); }

test('seven-day retention removes only expired bot stories from public/local backups and keeps manual and manually edited posts', async () => {
  const items = readOwnNews();
  assert.equal(items.some((item) => item.id === 'own-sentinel'), true);
  assert.equal(items.some((item) => item.id === 'own-auto-expired-fixture'), false);
  assert.equal(items.some((item) => item.id === 'own-auto-edited-fixture' && item.manuallyEdited === true), true);
  const snapshotText = fs.readFileSync(path.join(privateBackupDir, 'own-news.test-snapshot.json'), 'utf8');
  assert.equal(snapshotText.includes('EXPIRED_AUTOMATIC_BODY'), false);
  assert.equal(snapshotText.includes('own-sentinel'), true);
  assert.equal(snapshotText.includes('KEEP MANUALLY EDITED STORY'), true);
  const api = await (await fetch(`${baseUrl}/api/news?perPage=60`)).json();
  assert.equal(api.articles.some((item) => item.id === 'own-auto-expired-fixture'), false);
  assert.equal(api.articles.some((item) => item.id === 'own-auto-edited-fixture'), true);
  assert.equal(api.articles.some((item) => item.sourceUrl === 'https://source.example/news/old'), false);
  const rssWire = api.articles.find((item) => item.sourceUrl === 'https://source.example/news/road-project');
  assert.ok(rssWire);
  assert.equal(rssWire.image, 'https://images.example/test/road-project.jpg');
});

test('Admin authentication and readiness report fail-closed translation plus verified test storage', async () => {
  const unauthorized = await fetch(`${baseUrl}/api/admin/readiness`);
  assert.equal(unauthorized.status, 401);
  const response = await adminFetch('/api/admin/readiness');
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.equal(body.translationEnabled, false);
  assert.equal(body.translationReady, false);
  assert.equal(body.dataWriteSafe, true);
  assert.equal(body.settingsWriteSafe, true);
  assert.equal(body.telegramConfigured, false);
  assert.equal(body.ads.placementConfigured, false);
  assert.equal(body.ads.sidebarConfigured, false);
  assert.equal(body.ads.sidebarSource, 'house-empty');
  assert.equal(body.ads.sidebarWidth, null);
  assert.equal(body.ads.adsTxtConfigured, true);
  assert.equal(body.ads.deliveryVerified, false);
  assert.equal(body.storage.enabled, true);
  assert.ok(body.storage.diskBytes > 0);
  assert.equal(body.onDemandVideo.enabled, false);
  const adsTxt = await (await fetch(`${baseUrl}/ads.txt`)).text();
  assert.match(adsTxt, /google\.com, pub-6420078192014556, DIRECT, f08c47fec0942fa0/);
});

test('RSS wire shows original headline/snippet and publisher link, deduplicates headlines, and retains channels beyond global volume', async () => {
  const response = await fetch(`${baseUrl}/api/news?perPage=60`);
  assert.equal(response.status, 200);
  const body = await response.json();
  const wire = body.articles.find((item) => item.id.startsWith('wire-') && item.image === 'https://images.example/test/road-project.jpg');
  assert.ok(wire);
  assert.equal(wire.title, 'लखनऊ में नई सड़क परियोजना शुरू');
  assert.equal(wire.desc, 'नगर में सड़क निर्माण की परियोजना शुरू हुई।');
  assert.equal(wire.sourceName, 'Example Hindi Feed');
  assert.equal(wire.sourceUrl, 'https://source.example/news/road-project');
  assert.equal(body.articles.filter((item) => item.id.startsWith('wire-') && item.title === wire.title).length, 1);
  const articleHtml = await (await fetch(`${baseUrl}/news/${encodeURIComponent(wire.id)}`)).text();
  assert.match(articleHtml, /class="story-cover"/);
  assert.ok(articleHtml.includes('source.example/news/road-project'));
  assert.ok(articleHtml.includes('Example Hindi Feed'));
  assert.ok(articleHtml.includes('नगर में सड़क निर्माण की परियोजना शुरू हुई।'));
  assert.match(articleHtml, /मूल खबर पढ़ें/);
  assert.doesNotMatch(articleHtml, /News Uddan का आकलन|आधिकारिक रूप से मिलान अभी बाकी/);
  assert.ok(articleHtml.includes('/imgproxy?u=https%3A%2F%2Fimages.example%2Ftest%2Froad-project.jpg'));

  const business = await (await fetch(`${baseUrl}/api/news?category=business&perPage=60`)).json();
  assert.ok(business.articles.some((item) => item.wire && item.title === olderBusinessRssFixture.title),
    'a real RSS channel must not be hidden when higher-volume channels reach a global cap');

  const fixtureBytes = Buffer.from([0xff, 0xd8, 0xff, 0xd9]);
  const imageFixture = http.createServer((_req, res) => {
    res.writeHead(200, { 'Content-Type': 'image/jpeg', 'Content-Length': fixtureBytes.length });
    res.end(fixtureBytes);
  });
  await new Promise((resolve) => imageFixture.listen(0, '127.0.0.1', resolve));
  try {
    const fixtureUrl = `http://127.0.0.1:${imageFixture.address().port}/fixture.jpg`;
    const proxied = await fetch(`${baseUrl}/imgproxy?u=${encodeURIComponent(fixtureUrl)}`);
    assert.equal(proxied.status, 200);
    assert.ok(String(proxied.headers.get('content-type')).startsWith('image/jpeg'));
    assert.deepEqual(Buffer.from(await proxied.arrayBuffer()), fixtureBytes);
  } finally {
    await new Promise((resolve, reject) => imageFixture.close((error) => error ? reject(error) : resolve()));
  }

  const noImagePage = await (await fetch(`${baseUrl}/news/own-sentinel`)).text();
  assert.match(noImagePage, /class="story-cover"/);
  const homeHtml = await (await fetch(`${baseUrl}/`)).text();
  assert.ok(!homeHtml.includes('atOptions ='));
  assert.ok(!homeHtml.includes('data-ad-slot='));
  const homeScript = [...homeHtml.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((x) => x[1]).find((x) => x.includes('function imgTag'));
  assert.ok(homeScript);
  assert.doesNotThrow(() => new Function(homeScript));
  assert.match(homeScript, /ph-brand/);
  assert.match(homeHtml, /\.hero \.veil\{[^}]*z-index:2/);
  assert.match(homeHtml, /\.hero \.body\{[^}]*z-index:3/);
});

test('Provider banner code renders directly in page body and duplicate unit keys run once per page', async () => {
  const topBanner = '<script>atOptions = {\'key\':\'test-top-728\',\'format\':\'iframe\',\'height\':90,\'width\':728,\'params\':{}};</script><script src="https://ads.example/22/test-top-728"></script>';
  const mobileBanner = '<script>atOptions = {\'key\':\'test-mobile-320\',\'format\':\'iframe\',\'height\':50,\'width\':320,\'params\':{}};</script><script src="https://ads.example/22/test-mobile-320"></script>';
  const saved = await adminFetch('/admin/ads', {
    method:'POST', headers:{'content-type':'application/x-www-form-urlencoded'},
    body:form({adTop:topBanner,adMiddle:mobileBanner,adBottom:mobileBanner,adsenseHead:'<script>custom-head</script>',adsenseClient:'ca-pub-6420078192014556',tgUser:'UddanAad',tgPhone:'919628735293'}),
  });
  assert.equal(saved.status, 302);

  const html = await (await fetch(`${baseUrl}/`)).text();
  assert.ok(html.includes(`<div class="adbox ad-top"><div class="lbl">विज्ञापन</div>${topBanner}</div>`));
  assert.ok(html.includes(`<div class="adbox ad-middle"><div class="lbl">विज्ञापन</div>${mobileBanner}</div>`));
  assert.equal((html.match(/'key':'test-top-728'/g) || []).length, 1);
  assert.equal((html.match(/'key':'test-mobile-320'/g) || []).length, 1);
  assert.ok(html.includes('<div class="adbox ad-sidebar"')); // duplicate slot uses the house fallback
  assert.ok(!html.includes('iframe srcdoc='));
  assert.match(html, /\.adbox\.ad-sidebar\{[^}]*padding-left:0[^}]*padding-right:0/);

  const article = await (await fetch(`${baseUrl}/news/own-sentinel`)).text();
  assert.equal((article.match(/'key':'test-top-728'/g) || []).length, 1);
  assert.equal((article.match(/'key':'test-mobile-320'/g) || []).length, 1);
  assert.ok(!article.includes('iframe srcdoc='));
});

test('Telegram webhook is wired but refuses requests until credentials and allowlist are configured', async () => {
  const method = await fetch(`${baseUrl}/telegram/webhook`);
  assert.equal(method.status, 405);
  const disabled = await fetch(`${baseUrl}/telegram/webhook`, {
    method:'POST', headers:{'content-type':'application/json'}, body:JSON.stringify({update_id:1}),
  });
  assert.equal(disabled.status, 503);
  assert.equal((await disabled.json()).error, 'TELEGRAM_NOT_CONFIGURED');
});

test('Search sits above Edit controls; saved provider code stays in the placement fields', async () => {
  const response = await adminFetch('/admin?edit=own-sentinel');
  assert.equal(response.status, 200);
  const html = await response.text();
  const adminScript = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((x) => x[1]).find((x) => x.includes('storyThumbFile'));
  assert.ok(adminScript);
  assert.doesNotThrow(() => new Function(adminScript));
  assert.ok(html.indexOf('id="ownNewsSearch"') < html.indexOf('href="/admin?edit=own-sentinel#storyForm"'));
  assert.match(html, /name="id" value="own-sentinel"/);
  assert.ok(html.includes('&lt;script&gt;custom-head&lt;/script&gt;</textarea>'));
  assert.match(html, /name="adsenseClient" value="ca-pub-6420078192014556"/);
  assert.match(html, /name="tgUser" value="UddanAad"/);
  assert.match(html, /name="tgPhone" value="919628735293"/);
  assert.ok(html.includes('test-top-728'));
  assert.ok(html.includes('test-mobile-320'));
  assert.ok(html.includes('एक नाम, दो ठेले और कपिल की पानीपुरी'));
  assert.ok(html.includes('categoryInput.value=\'manoranjan\''));
  assert.ok(html.includes('stateInput.value=\'uttar-pradesh\''));
  assert.ok(html.includes('अमेठी ज़िले के भोये गाँव में कपिल'));
  assert.ok(html.includes('डबल-लॉगिन वाली बेईमानी'));
  assert.ok(html.includes('भोये से गुजरें, तो कपिल की पानीपुरी'));
  assert.ok(html.includes('/images/kapil-panipuri-thumbnail.webp'));
  const articleHtml = await (await fetch(`${baseUrl}/news/own-sentinel`)).text();
  assert.ok(articleHtml.includes('atOptions ='));
  assert.ok(articleHtml.includes('https://ads.example/22/test-top-728'));
  assert.ok(!articleHtml.includes('iframe srcdoc='));
});

test('Admin settings save persists explicit overrides and intentional blanks', async () => {
  const response = await adminFetch('/admin/ads', {
    method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: form({ adsenseHead: '', adsenseClient: 'ca-pub-custom', adTop: '', adBottom: 'custom-mobile', tgUser: '@UddanEditor', tgPhone: '919000000000', autoNews: '1' }),
  });
  assert.equal(response.status, 302);
  assert.equal(response.headers.get('location'), '/admin?ok=1');
  const saved = JSON.parse(fs.readFileSync(path.join(dataDir, 'settings.json'), 'utf8'));
  assert.equal(saved.adsenseHead, '');
  assert.equal(saved.adsenseClient, 'ca-pub-custom');
  assert.equal(saved.adTop, '');
  assert.equal(saved.adBottom, 'custom-mobile');
  assert.equal(saved.tgUser, 'UddanEditor');
  assert.equal(saved.tgPhone, '919000000000');
  assert.equal(saved.autoNews, '0');

  const googleUnit = '<ins class="adsbygoogle" style="display:block" data-ad-client="ca-pub-test" data-ad-slot="1234567890"></ins><script>(adsbygoogle = window.adsbygoogle || []).push({});</script>';
  const sidebarUnit = '<script>atOptions = {\'key\':\'test-side\',\'format\':\'iframe\',\'height\':250,\'width\':300,\'params\':{}};</script><script src="https://ads.example/sidebar.js"></script>';
  const googleSave = await adminFetch('/admin/ads', {
    method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: form({ adTop: googleUnit, adSidebar: sidebarUnit, adsenseClient: 'ca-pub-test', adsTxt: 'google.com, pub-test, DIRECT, f08c47fec0942fa0' }),
  });
  assert.equal(googleSave.headers.get('location'), '/admin?ok=1');
  const articleHtml = await (await fetch(`${baseUrl}/news/own-sentinel`)).text();
  assert.ok(articleHtml.includes('<div class="adbox ad-top"><div class="lbl">विज्ञापन</div><ins class="adsbygoogle"'));
  assert.ok(articleHtml.includes('(adsbygoogle = window.adsbygoogle || []).push({});'));
  assert.ok(!articleHtml.includes('iframe srcdoc='));

  const homeAfterAdSave = await (await fetch(`${baseUrl}/`)).text();
  const sidebarStart = homeAfterAdSave.indexOf('<div class="adbox ad-sidebar"');
  const frameStart = homeAfterAdSave.indexOf('<iframe ', sidebarStart);
  const frameEnd = homeAfterAdSave.indexOf('</iframe>', frameStart) + '</iframe>'.length;
  const sidebarFrame = homeAfterAdSave.slice(frameStart, frameEnd);
  assert.ok(sidebarFrame.includes('test-side'));
  assert.ok(sidebarFrame.includes('width:min(100%,300px)'));
  assert.ok(sidebarFrame.includes('height:250px'));

  const oversizedSidebar = '<script>atOptions = {\'key\':\'wrong-728\',\'format\':\'iframe\',\'height\':90,\'width\':728,\'params\':{}};</script><script src="https://ads.example/22/wrong-728"></script>';
  const fittingMobile = '<script>atOptions = {\'key\':\'fit-320\',\'format\':\'iframe\',\'height\':50,\'width\':320,\'params\':{}};</script><script src="https://ads.example/22/fit-320"></script>';
  const oversizedSave = await adminFetch('/admin/ads', {
    method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: form({ adSidebar: oversizedSidebar, adMiddle: fittingMobile }),
  });
  assert.equal(oversizedSave.headers.get('location'), '/admin?ok=1');
  const homeAfterOversizedSave = await (await fetch(`${baseUrl}/`)).text();
  const oversizedSlotStart = homeAfterOversizedSave.indexOf('<div class="adbox ad-sidebar"');
  const firstWidgetStart = homeAfterOversizedSave.indexOf('<div class="widget">', oversizedSlotStart);
  const sidebarMarkup = homeAfterOversizedSave.slice(oversizedSlotStart, firstWidgetStart);
  const middleSlotStart = homeAfterOversizedSave.indexOf('<div class="adbox ad-middle"');
  assert.notEqual(oversizedSlotStart, -1);
  assert.notEqual(middleSlotStart, -1);
  assert.ok(!sidebarMarkup.includes('fit-320'));
  assert.ok(!sidebarMarkup.includes('wrong-728'));
  assert.equal((homeAfterOversizedSave.match(/'key':'fit-320'/g) || []).length, 1);
  assert.ok(homeAfterOversizedSave.indexOf("'key':'fit-320'") > middleSlotStart);
  const readiness = await (await adminFetch('/api/admin/readiness')).json();
  assert.equal(readiness.ads.sidebarConfigured, false);
  assert.equal(readiness.ads.sidebarCodeProvided, true);
  assert.equal(readiness.ads.sidebarSource, 'adMiddle-after-oversize');

  const loaderOnly = '<script async src="https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js?client=ca-pub-test" crossorigin="anonymous"></script>';
  const loaderSave = await adminFetch('/admin/ads', {
    method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: form({ adsenseHead: '', adTop: loaderOnly, adMiddle: '', adBottom: '', adInArticle: '', adSidebar: '' }),
  });
  assert.equal(loaderSave.headers.get('location'), '/admin?ok=1');
  const loaderOnlyArticle = await (await fetch(`${baseUrl}/news/own-sentinel`)).text();
  assert.ok(!loaderOnlyArticle.includes('adsbygoogle.js?client=ca-pub-test'));
  assert.ok(!loaderOnlyArticle.includes('data-ad-slot='));
});

test('Hindi story creation appends without losing older news; non-Hindi story blocks if translation is not configured', async () => {
  const created = await adminFetch('/admin/add', {
    method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: form({ title: 'नई सुरक्षित खबर', desc: 'यह नई खबर मूल भाषा में पूरी सुरक्षित रहेगी।', category: 'top', state: 'uttar-pradesh', image: '' }),
  });
  assert.equal(created.status, 302);
  assert.equal(created.headers.get('location'), '/admin?ok=1');
  let items = readOwnNews();
  assert.equal(items.length, 3);
  assert.equal(items.some((x) => x.id === 'own-sentinel' && x.title === originalStory.title), true);
  const newStory = items.find((x) => x.title === 'नई सुरक्षित खबर');
  assert.ok(newStory);
  assert.equal(newStory.desc, 'यह नई खबर मूल भाषा में पूरी सुरक्षित रहेगी।');
  assert.equal(newStory.originalLanguage, 'hi');
  assert.deepEqual(newStory.readerLanguages, ['hi']);
  assert.equal(newStory.byline, 'News Uddan Team');
  const privateBackupDir = path.join(dataDir, '.private-backups');
  const backupNames = fs.readdirSync(privateBackupDir).filter((name) => name.startsWith('own-news.'));
  assert.ok(backupNames.length > 0);
  assert.equal(fs.statSync(path.join(privateBackupDir, backupNames[0])).mode & 0o777, 0o600);
  assert.equal((await fetch(`${baseUrl}/data/.private-backups/${backupNames[0]}`, { redirect:'manual' })).status, 302);

  const blocked = await adminFetch('/admin/add', {
    method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: form({ title: 'An English source headline', desc: 'The original English reporting text.', category: 'top', state: 'Bihar', image: '' }),
  });
  assert.equal(blocked.status, 302);
  assert.match(blocked.headers.get('location'), /err=translations/);
  items = readOwnNews();
  assert.equal(items.length, 3);
  assert.equal(items.some((x) => x.title === 'An English source headline'), false);
});

test('Thumbnail upload is authenticated; editing changes only the selected story and removal does not delete the file/news', async () => {
  const unauthorized = await fetch(`${baseUrl}/admin/media/upload?kind=thumbnail`, {
    method: 'POST', headers: { 'content-type': 'image/jpeg' }, body: Buffer.from([0xff,0xd8,0xff,0x00]), redirect: 'manual',
  });
  assert.equal(unauthorized.status, 302);

  const imageBytes = Buffer.from([0xff,0xd8,0xff,0x00,0x11,0x22]);
  const upload = await adminFetch('/admin/media/upload?kind=thumbnail', {
    method: 'POST', headers: { 'content-type': 'image/jpeg' }, body: imageBytes,
  });
  assert.equal(upload.status, 201);
  const media = await upload.json();
  assert.equal(media.ok, true);
  assert.match(media.url, /^\/media\/[a-f0-9]{32}$/);
  const mediaResponse = await fetch(`${baseUrl}${media.url}`);
  assert.equal(mediaResponse.status, 200);
  assert.deepEqual(Buffer.from(await mediaResponse.arrayBuffer()), imageBytes);

  const update = await adminFetch('/admin/edit', {
    method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: form({ id: 'own-sentinel', title: 'चुनी हुई खबर संपादित', desc: 'चुनी हुई खबर का मूल पाठ अपडेट हुआ।', category: 'amethi', state: 'उत्तर प्रदेश', image: media.url }),
  });
  assert.equal(update.status, 302);
  assert.equal(update.headers.get('location'), '/admin?ok=1');
  let items = readOwnNews();
  assert.equal(items.length, 3);
  const edited = items.find((x) => x.id === 'own-sentinel');
  assert.equal(edited.title, 'चुनी हुई खबर संपादित');
  assert.equal(edited.image, media.url);
  assert.deepEqual(edited.translations, {});
  assert.equal(edited.byline, 'News Uddan Team');
  assert.ok(items.some((x) => x.title === 'नई सुरक्षित खबर'));

  const removedReference = await adminFetch('/admin/edit', {
    method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: form({ id: 'own-sentinel', title: edited.title, desc: edited.desc, category: 'amethi', state: 'उत्तर प्रदेश', image: '' }),
  });
  assert.equal(removedReference.status, 302);
  items = readOwnNews();
  assert.equal(items.find((x) => x.id === 'own-sentinel').image, null);
  assert.equal(items.length, 3);
  assert.equal((await fetch(`${baseUrl}${media.url}`)).status, 200);

  const deletion = await adminFetch('/admin/delete', {
    method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: form({ id: 'own-sentinel' }),
  });
  assert.equal(deletion.headers.get('location'), '/admin?ok=archived#ownNewsCard');
  let archived = readOwnNews();
  assert.equal(archived.length, 3);
  assert.equal(archived.find((x) => x.id === 'own-sentinel').hidden, true);
  assert.equal(archived.some((x) => x.id === 'own-sentinel'), true);
  const publicApi = await (await fetch(`${baseUrl}/api/news`)).json();
  assert.equal(publicApi.articles.some((x) => x.id === 'own-sentinel'), false);

  const restore = await adminFetch('/admin/restore-story', {
    method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: form({ id: 'own-sentinel' }),
  });
  assert.equal(restore.headers.get('location'), '/admin?ok=restored#ownNewsCard');
  archived = readOwnNews();
  assert.equal(archived.length, 3);
  assert.equal(archived.find((x) => x.id === 'own-sentinel').hidden, undefined);
  const restoredApi = await (await fetch(`${baseUrl}/api/news`)).json();
  assert.equal(restoredApi.articles.some((x) => x.id === 'own-sentinel'), true);
});

test('Legacy template scheduler stays disabled and exposes no recycled template slots even when old settings say autoNews=1', async () => {
  const status = await adminFetch('/admin/auto');
  assert.equal(status.status, 200);
  const body = await status.json();
  assert.equal(body.auto, false);
  assert.equal(body.legacyTemplatesEnabled, false);
  assert.equal(body.total, 0);
  assert.deepEqual(body.slots, []);
  assert.deepEqual(body.legacyTemplateSlots, []);
  const before = readOwnNews().length;
  const fill = await adminFetch('/admin/autofill');
  assert.match(fill.headers.get('location'), /ok=auto0/);
  assert.equal(readOwnNews().length, before);
});

test('Admin accepts blank category and state without applying defaults, while keeping title and description required', async () => {
  const page = await (await adminFetch('/admin')).text();
  assert.match(page, /कैटेगरी \(वैकल्पिक\)/);
  assert.match(page, /राज्य \(वैकल्पिक\)/);
  assert.doesNotMatch(page, /<select name="category" required|<select name="state" required/);

  const created = await adminFetch('/admin/add', {
    method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: form({ title: 'बिना श्रेणी और राज्य की खबर', desc: 'यह हिन्दी खबर दोनों चयन खाली रखकर सेव की गई।', category: '', state: '', image: '' }),
  });
  assert.equal(created.status, 302);
  assert.equal(created.headers.get('location'), '/admin?ok=1');
  const story = readOwnNews().find((item) => item.title === 'बिना श्रेणी और राज्य की खबर');
  assert.ok(story);
  assert.equal(story.category, '');
  assert.deepEqual(story.categories, []);
  assert.equal(story.state, '');

  const api = await (await fetch(`${baseUrl}/api/news`)).json();
  const visible = api.articles.find((item) => item.title === 'बिना श्रेणी और राज्य की खबर');
  assert.ok(visible);
  assert.equal(visible.category, '');
  assert.deepEqual(visible.categories, []);
  assert.equal(visible.state, '');
});

test('Compressed Kapil thumbnail is served as WebP and can be attached by its site URL without storage credentials', async () => {
  const asset = await fetch(`${baseUrl}/images/kapil-panipuri-thumbnail.webp`);
  assert.equal(asset.status, 200);
  assert.equal(asset.headers.get('content-type'), 'image/webp');
  const assetBytes = Buffer.from(await asset.arrayBuffer());
  assert.ok(assetBytes.length < 200_000);

  const imagePath = '/images/kapil-panipuri-thumbnail.webp';
  const created = await adminFetch('/admin/add', {
    method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: form({
      title: 'एक नाम, दो ठेले और कपिल की पानीपुरी — भोये की मज़ेदार कहानी',
      desc: [
        'अमेठी ज़िले के भोये गाँव में कपिल और उनके पिताजी पानीपुरी बेचते हैं। दोनों के अपने-अपने ठेले हैं और दोनों ठेलों का नाम भी एक ही है। उनके ठेले अलग-अलग जगहों पर लगते हैं। यही बात एक दिन कपिल के दोस्त ने देखी।',
        'दोस्त ने कपिल को हँसी-मज़ाक में छेड़ते हुए कहा, “कपिल, तुम और तुम्हारे पिताजी एक ही वेबसाइट के दो लॉगिन हो क्या? ठेले अलग-अलग जगहों पर हैं, लेकिन नाम एक ही! यह तो डबल-लॉगिन वाली बेईमानी है—ऐसा नहीं चलेगा!”',
        'दोस्त की बात सुनकर कपिल भी हँस पड़े। यह दोस्तों के बीच की हल्की-फुल्की मज़ाकिया चुटकी थी। असलियत यह है कि कपिल और उनके पिताजी अपने-अपने ठेले पर मेहनत करते हैं।',
        'भोये में कई लोग कपिल की पानीपुरी खाना पसंद करते हैं। इसकी खासियत पानी के चार अलग-अलग स्वाद हैं—सामान्य जलजीरा, बहुत तीखा, तीखा-खट्टा और मीठा। यानी जलजीरा पसंद करने वालों, तीखा खाने वालों और मीठा स्वाद चाहने वालों—सबके लिए एक विकल्प है।',
        'कपिल और उनके पिताजी की कहानी में मेहनत, स्वाद और दोस्ती की प्यारी-सी हँसी शामिल है। दोनों को उनकी मेहनत और पानीपुरी के लिए ढेरों शुभकामनाएँ। चारों स्वादों में अपना पसंदीदा पानी चुनें।',
        'अगर आप भोये से गुजरें, तो कपिल की पानीपुरी ज़रूर ट्राय करें!',
      ].join('\n\n'),
      category: 'manoranjan', state: 'uttar-pradesh', image: imagePath,
    }),
  });
  assert.equal(created.headers.get('location'), '/admin?ok=1');
  const story = readOwnNews().find((item) => item.title.startsWith('एक नाम, दो ठेले'));
  assert.ok(story);
  assert.equal(story.image, imagePath);
  assert.equal(story.category, 'manoranjan');
  assert.deepEqual(story.categories, ['manoranjan']);
  assert.equal(story.state, 'uttar-pradesh');
  assert.ok(story.desc.includes('डबल-लॉगिन वाली बेईमानी'));
  const article = await (await fetch(`${baseUrl}/news/${encodeURIComponent(story.id)}`)).text();
  assert.ok(article.includes(`<img src="${imagePath}"`));
});

test('Admin can pause RSS publishing with one request-body read and cannot re-enable before prerequisites are ready', async () => {
  const beforePosts = readOwnNews();
  const paused = await adminFetch('/admin/auto/toggle', {
    method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: form({ enabled: '0' }),
  });
  assert.equal(paused.status, 302);
  assert.equal(paused.headers.get('location'), '/admin?ok=auto-paused#autoNewsPanel');
  assert.equal(JSON.parse(fs.readFileSync(path.join(dataDir, 'settings.json'), 'utf8')).autoRssEnabled, '0');
  assert.deepEqual(readOwnNews(), beforePosts);

  const blockedEnable = await adminFetch('/admin/auto/toggle', {
    method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: form({ enabled: '1' }),
  });
  assert.equal(blockedEnable.headers.get('location'), '/admin?err=auto-not-ready#autoNewsPanel');
  assert.equal(JSON.parse(fs.readFileSync(path.join(dataDir, 'settings.json'), 'utf8')).autoRssEnabled, '0');
  assert.deepEqual(readOwnNews(), beforePosts);
});

test('Admin automation status keeps source-backed autopost locked and reports the seven-day wait-for-source policy', async () => {
  const response = await adminFetch('/admin/auto');
  assert.equal(response.status, 200);
  const status = await response.json();
  assert.equal(status.enabled, false);
  assert.equal(status.legacyTemplatesEnabled, false);
  assert.equal(status.autoPublishHardDisabled, true);
  assert.equal(status.autoPublishLockReason, 'source-map-operator-attestation-required');
  assert.equal(status.sourceMapApprovalAttested, false);
  assert.equal(status.sourceApprovalManifestReady, false);
  assert.equal(status.approvedFeedCount, 0);
  assert.equal(status.persistentStorageAttested, false);
  assert.equal(status.durableStorageReady, false);
  assert.equal(status.retentionDays, 7);
  assert.equal(status.manualStoriesExpire, false);
  assert.equal(status.fallbackBehavior, 'wait-for-verified-source');
});

test('Official health RSS source addition is additive, deduplicated, and leaves posts/settings untouched', async () => {
  const settingsPath = path.join(dataDir, 'settings.json');
  const settingsBefore = fs.readFileSync(settingsPath);
  const postsBefore = readOwnNews();
  const added = await adminFetch('/admin/auto/sources/add', {
    method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: form({ label: 'Test department RSS', url: 'https://press.example.gov.in/feed.xml', state: 'uttar-pradesh', category: 'sehat' }),
  });
  assert.equal(added.status, 302);
  assert.equal(added.headers.get('location'), '/admin?ok=source-added#autoNewsPanel');
  const sources = JSON.parse(fs.readFileSync(path.join(dataDir, 'auto-news-sources.json'), 'utf8'));
  assert.equal(sources.length, 1);
  assert.equal(sources[0].url, 'https://press.example.gov.in/feed.xml');
  assert.deepEqual(readOwnNews(), postsBefore);
  assert.deepEqual(fs.readFileSync(settingsPath), settingsBefore);

  const duplicate = await adminFetch('/admin/auto/sources/add', {
    method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: form({ label: 'Duplicate feed', url: 'https://press.example.gov.in/feed.xml?utm_source=test', state: 'uttar-pradesh', category: 'sehat' }),
  });
  assert.equal(duplicate.headers.get('location'), '/admin?err=source-duplicate#autoNewsPanel');
  assert.equal(JSON.parse(fs.readFileSync(path.join(dataDir, 'auto-news-sources.json'), 'utf8')).length, 1);
  assert.deepEqual(readOwnNews(), postsBefore);
  assert.deepEqual(fs.readFileSync(settingsPath), settingsBefore);
});

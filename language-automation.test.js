'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const lang = require('./language-automation');

const fakeTranslate = async ({ text, targetLanguage }) => `${targetLanguage}:${text}`;

test('User-selected reader policy preserves source and adds Hindi only', () => {
  assert.equal(lang.resolveOriginalLanguage({ state: 'uttar-pradesh', district: 'Amethi' }), 'hi');
  assert.deepEqual(lang.requiredTranslationTargets('hi'), []);
  assert.deepEqual(lang.requiredTranslationTargets('mr'), ['hi']);
  assert.deepEqual(lang.requiredTranslationTargets('en'), ['hi']);
});

test('Hindi source remains unchanged and needs no translation', async () => {
  const result = await lang.ensureTranslations({
    title: 'शीर्षक', desc: 'विवरण', originalLanguage: 'hi', translations: {},
  }, { translate: fakeTranslate, requireAll: true });
  assert.equal(result.title, 'शीर्षक');
  assert.deepEqual(result.translations, {});
  assert.deepEqual(result.readerLanguages, ['hi']);
});

test('A non-Hindi source keeps its original and receives a Hindi reader translation', async () => {
  const result = await lang.ensureTranslations({
    title: 'A story', desc: 'The original text.', originalLanguage: 'en', translations: {},
  }, { translate: fakeTranslate, requireAll: true });
  assert.equal(result.title, 'A story');
  assert.equal(result.translations.hi.title, 'hi:A story');
  assert.deepEqual(result.readerLanguages, ['en', 'hi']);
});

test('Translation adapter template is disabled and must pass the explicit ready contract', () => {
  assert.equal(lang.loadTranslationAdapter({ AUTO_TRANSLATION_ENABLED: '0', TRANSLATION_PROVIDER_MODULE: './translation-provider.example.js' }), null);
  assert.throws(() => lang.loadTranslationAdapter({ AUTO_TRANSLATION_ENABLED: '1', TRANSLATION_PROVIDER_MODULE: './translation-provider.example.js' }), /TRANSLATION_PROVIDER_NOT_READY/);
});

test('Missing translation provider blocks a non-Hindi post instead of publishing untranslated content', async () => {
  await assert.rejects(lang.ensureTranslations({
    title: 'A story', desc: 'Body', originalLanguage: 'en', translations: {},
  }, { requireAll: true }), /TRANSLATIONS_NOT_READY/);
});

test('Awadhi is not added unless explicitly requested', async () => {
  const base = { title: 'खबर', desc: 'विवरण', originalLanguage: 'hi', translations: {} };
  const noAwadhi = await lang.ensureTranslations(base, { translate: fakeTranslate, requireAll: true });
  const withAwadhi = await lang.ensureTranslations(base, { translate: fakeTranslate, requireAll: true, awadhiRequested: true });
  assert.equal(Object.hasOwn(noAwadhi.translations, 'aw'), false);
  assert.equal(Object.hasOwn(withAwadhi.translations, 'aw'), true);
});

test('Script detector identifies common scripts but provider can override ambiguous Latin text', async () => {
  assert.equal(lang.detectScriptLanguage('தமிழ் செய்தி'), 'ta');
  assert.equal(lang.detectScriptLanguage('খবরের শিরোনাম'), 'bn');
  assert.equal(lang.detectScriptLanguage('Aaj ki khabar'), 'en');
  assert.equal(await lang.detectOriginalLanguage('Namaste', { detect: async () => 'hi' }), 'hi');
  assert.equal(lang.detectScriptLanguage('12345'), '');
});

test('Category list and existing reader translations remain intact for legacy stories', () => {
  const a = { category: 'amethi', categories: ['amethi', 'manoranjan'], originalLanguage: 'hi', title: 'शीर्षक', desc: 'विवरण', translations: { en: { title: 'Title', desc: 'Body' } } };
  assert.deepEqual(lang.categoriesOf(a), ['amethi', 'manoranjan']);
  assert.deepEqual(lang.languageEntries(a).map((x) => x.id), ['hi', 'en']);
});

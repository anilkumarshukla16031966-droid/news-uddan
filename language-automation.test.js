'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const lang = require('./language-automation');

const fakeTranslate = async ({ text, targetLanguage }) => `${targetLanguage}:${text}`;

test('Lucknow and Amethi default to Hindi; English is a reader translation', () => {
  assert.equal(lang.resolveOriginalLanguage({ state: 'uttar-pradesh', district: 'Amethi' }), 'hi');
  assert.deepEqual(lang.requiredTranslationTargets('hi'), ['en']);
  assert.deepEqual(lang.requiredTranslationTargets('hi', true), ['en', 'aw']);
});

test('Hindi source is not replaced by a separate English story', async () => {
  const result = await lang.ensureTranslations({
    title: 'शीर्षक', desc: 'विवरण', originalLanguage: 'hi', translations: {},
  }, { translate: fakeTranslate, requireAll: true });
  assert.equal(result.title, 'शीर्षक');
  assert.equal(result.translations.en.title, 'en:शीर्षक');
  assert.deepEqual(result.readerLanguages, ['hi', 'en']);
});

test('State-language stories receive Hindi and English reader translations', async () => {
  const originalLanguage = lang.resolveOriginalLanguage({ state: 'maharashtra' });
  assert.equal(originalLanguage, 'mr');
  const result = await lang.ensureTranslations({
    title: 'मूळ शीर्षक', desc: 'मूळ विवरण', originalLanguage, translations: {},
  }, { translate: fakeTranslate, requireAll: true });
  assert.equal(result.translations.hi.title, 'hi:मूळ शीर्षक');
  assert.equal(result.translations.en.title, 'en:मूळ शीर्षक');
});

test('Awadhi is not added unless requested', async () => {
  const base = { title: 'खबर', desc: 'विवरण', originalLanguage: 'hi', translations: {} };
  const noAwadhi = await lang.ensureTranslations(base, { translate: fakeTranslate, requireAll: true });
  const withAwadhi = await lang.ensureTranslations(base, { translate: fakeTranslate, requireAll: true, awadhiRequested: true });
  assert.equal(Object.hasOwn(noAwadhi.translations, 'aw'), false);
  assert.equal(Object.hasOwn(withAwadhi.translations, 'aw'), true);
});

test('Ambiguous states require an explicit source language; English-only source is rejected', () => {
  assert.throws(() => lang.resolveOriginalLanguage({ state: 'meghalaya' }), /SOURCE_LANGUAGE_REQUIRED/);
  assert.equal(lang.resolveOriginalLanguage({ state: 'meghalaya', sourceLanguage: 'kha' }), 'kha');
  assert.throws(() => lang.resolveOriginalLanguage({ state: 'maharashtra', sourceLanguage: 'en' }), /ENGLISH_IS_READER_TRANSLATION_ONLY/);
});

test('Multi-category story stays one record; language selector includes available versions only', () => {
  const a = { category: 'amethi', categories: ['amethi', 'manoranjan'], originalLanguage: 'hi', title: 'शीर्षक', desc: 'विवरण', translations: { en: { title: 'Title', desc: 'Body' }, aw: { title: 'अवधी', desc: 'विवरण' } } };
  assert.deepEqual(lang.categoriesOf(a), ['amethi', 'manoranjan']);
  assert.deepEqual(lang.languageEntries(a).map((x) => x.id), ['hi', 'en', 'aw']);
});

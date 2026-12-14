'use strict';

// Additive language helpers for the new build. The original source project is untouched.
// Defaults should be reviewed against the chosen translation provider and editorial policy.
const STATE_SOURCE_LANGUAGE = Object.freeze({
  'andhra-pradesh': 'te', 'arunachal-pradesh': null, 'assam': 'as', 'bihar': 'hi',
  'chhattisgarh': 'hne', 'goa': 'kok', 'gujarat': 'gu', 'haryana': 'hi',
  'himachal-pradesh': 'hi', 'jharkhand': null, 'karnataka': 'kn', 'kerala': 'ml',
  'madhya-pradesh': 'hi', 'maharashtra': 'mr', 'manipur': 'mni', 'meghalaya': null,
  'mizoram': 'lus', 'nagaland': null, 'odisha': 'or', 'punjab': 'pa', 'rajasthan': 'hi',
  'sikkim': 'ne', 'tamil-nadu': 'ta', 'telangana': 'te', 'tripura': 'bn',
  'uttar-pradesh': 'hi', 'uttarakhand': 'hi', 'west-bengal': 'bn',
  'andaman-nicobar': null, 'chandigarh': 'pa', 'dadra-nagar-haveli-daman-diu': 'gu',
  'delhi': 'hi', 'jammu-kashmir': null, 'ladakh': null, 'lakshadweep': 'ml', 'puducherry': 'ta',
});

const LANGUAGE_META = Object.freeze({
  hi: { label: 'हिन्दी', htmlLang: 'hi' }, en: { label: 'English', htmlLang: 'en' },
  aw: { label: 'अवधी', htmlLang: 'awa' }, as: { label: 'असमिया', htmlLang: 'as' },
  bn: { label: 'बांग्ला', htmlLang: 'bn' }, gu: { label: 'गुजराती', htmlLang: 'gu' },
  hne: { label: 'छत्तीसगढ़ी', htmlLang: 'hne' }, kn: { label: 'कन्नड़', htmlLang: 'kn' },
  kok: { label: 'कोंकणी', htmlLang: 'kok' }, ml: { label: 'मलयालम', htmlLang: 'ml' },
  mni: { label: 'मैतेई / मणिपुरी', htmlLang: 'mni' }, mr: { label: 'मराठी', htmlLang: 'mr' },
  ne: { label: 'नेपाली', htmlLang: 'ne' }, or: { label: 'ओड़िया', htmlLang: 'or' },
  pa: { label: 'पंजाबी', htmlLang: 'pa' }, ta: { label: 'तमिल', htmlLang: 'ta' },
  te: { label: 'तेलुगु', htmlLang: 'te' }, lus: { label: 'मिज़ो', htmlLang: 'lus' },
});

const ALLOWED_CATEGORIES = new Set([
  'trending', 'top', 'lucknow', 'amethi', 'rajya', 'krishi', 'desh', 'duniya',
  'business', 'khel', 'manoranjan', 'tech',
]);

function cleanSlug(value) {
  return String(value || '').normalize('NFKC').trim().toLowerCase()
    .replace(/&/g, 'and').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
}
function languageCode(value) {
  const base = String(value || '').trim().toLowerCase().replace(/_/g, '-').split('-')[0];
  if (!/^[a-z]{2,3}$/.test(base)) return '';
  return base === 'awa' ? 'aw' : base;
}
function resolveOriginalLanguage({ state = '', district = '', locality = '', sourceLanguage = '' } = {}) {
  const st = cleanSlug(state);
  const dist = cleanSlug(district);
  const loc = cleanSlug(locality);
  const isUpLocal = st === 'uttar-pradesh' || st === 'up' || dist === 'amethi' || dist === 'lucknow' || loc.includes('lucknow');
  const mappedLanguage = st ? STATE_SOURCE_LANGUAGE[st] : 'hi';
  const language = isUpLocal ? 'hi' : (languageCode(sourceLanguage) || mappedLanguage || '');
  if (!language) throw new Error('SOURCE_LANGUAGE_REQUIRED');
  if (language === 'en') throw new Error('ENGLISH_IS_READER_TRANSLATION_ONLY');
  return language;
}
function requiredTranslationTargets(originalLanguage, awadhiRequested = false) {
  const source = languageCode(originalLanguage);
  if (!source || source === 'en') throw new Error('INVALID_ORIGINAL_LANGUAGE');
  const targets = source === 'hi' ? ['en'] : ['hi', 'en'];
  if (awadhiRequested === true && source !== 'aw') targets.push('aw');
  return [...new Set(targets)];
}
function categoriesOf(article = {}) {
  const raw = Array.isArray(article.categories) ? article.categories : [article.category];
  const values = raw.map(cleanSlug).filter((x) => ALLOWED_CATEGORIES.has(x));
  if (article.category && ALLOWED_CATEGORIES.has(cleanSlug(article.category)) && !values.includes(cleanSlug(article.category))) values.unshift(cleanSlug(article.category));
  return [...new Set(values)];
}
function sanitizeTranslations(value, originalLanguage = 'hi') {
  const input = value && typeof value === 'object' && !Array.isArray(value) ? value : {};
  const output = {};
  for (const [rawCode, item] of Object.entries(input).slice(0, 12)) {
    const code = languageCode(rawCode);
    if (!code || code === languageCode(originalLanguage) || !item || typeof item !== 'object') continue;
    const title = String(item.title || '').trim().slice(0, 200);
    const desc = String(item.desc || '').trim().slice(0, 12000);
    if (title && desc) output[code] = { title, desc };
  }
  return output;
}
function languageEntries(article = {}) {
  const source = languageCode(article.originalLanguage) || 'hi';
  const sourceMeta = LANGUAGE_META[source] || { label: source.toUpperCase(), htmlLang: source };
  const entries = [{ id: source, htmlLang: sourceMeta.htmlLang, label: sourceMeta.label, title: article.title || '', desc: article.desc || '' }];
  const translations = sanitizeTranslations(article.translations, source);
  for (const [code, item] of Object.entries(translations)) {
    const meta = LANGUAGE_META[code] || { label: code.toUpperCase(), htmlLang: code };
    entries.push({ id: code, htmlLang: meta.htmlLang, label: meta.label, title: item.title, desc: item.desc });
  }
  return entries;
}
function loadTranslator(env = process.env) {
  if (String(env.AUTO_TRANSLATION_ENABLED || '0') !== '1') return null;
  const moduleName = String(env.TRANSLATION_PROVIDER_MODULE || '').trim();
  if (!moduleName) throw new Error('TRANSLATION_PROVIDER_NOT_CONFIGURED');
  const path = require('node:path');
  const modulePath = path.isAbsolute(moduleName) ? moduleName : path.resolve(__dirname, moduleName);
  const adapter = require(modulePath);
  if (!adapter || adapter.ready !== true || typeof adapter.translate !== 'function') throw new Error('TRANSLATION_PROVIDER_NOT_READY');
  return adapter.translate;
}
async function ensureTranslations(article, { translate, requireAll = false, awadhiRequested = false } = {}) {
  const source = languageCode(article.originalLanguage) || 'hi';
  const targets = requiredTranslationTargets(source, awadhiRequested);
  const translations = sanitizeTranslations(article.translations, source);
  const missing = targets.filter((code) => !translations[code]);
  if (missing.length && typeof translate === 'function') {
    for (const code of missing) {
      const title = await translate({ text: article.title, sourceLanguage: source, targetLanguage: code, context: 'headline' });
      const desc = await translate({ text: article.desc, sourceLanguage: source, targetLanguage: code, context: 'article' });
      const cleanTitle = String(title || '').trim().slice(0, 200);
      const cleanDesc = String(desc || '').trim().slice(0, 12000);
      if (!cleanTitle || !cleanDesc) throw new Error(`TRANSLATION_EMPTY_${code.toUpperCase()}`);
      translations[code] = { title: cleanTitle, desc: cleanDesc };
    }
  }
  if (requireAll) {
    const stillMissing = targets.filter((code) => !translations[code]);
    if (stillMissing.length) throw new Error('TRANSLATIONS_NOT_READY');
  }
  return { ...article, originalLanguage: source, translations, readerLanguages: [source, ...Object.keys(translations)] };
}

module.exports = {
  STATE_SOURCE_LANGUAGE, LANGUAGE_META, ALLOWED_CATEGORIES, cleanSlug, languageCode,
  resolveOriginalLanguage, requiredTranslationTargets, categoriesOf,
  sanitizeTranslations, languageEntries, loadTranslator, ensureTranslations,
};

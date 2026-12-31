'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const provider = require('./health-ai-provider');

const env = {
  NODE_ENV: 'test',
  HEALTH_AI_BASE_URL: 'https://api.example.ai/v1',
  HEALTH_AI_API_KEY: 'unit-test-secret',
  HEALTH_AI_MODEL: 'test-health-model',
};
const now = Date.UTC(2026, 11, 12, 12, 0, 0);
const source = {
  title: 'स्वास्थ्य विभाग ने जागरूकता अभियान जारी किया',
  desc: 'स्वास्थ्य विभाग ने अभियान के तहत नागरिकों को हाथ स्वच्छ रखने और बुखार होने पर नजदीकी स्वास्थ्य केंद्र से सलाह लेने की जानकारी दी।',
  link: 'https://health.gov.in/releases/health-awareness',
  ts: now - 60 * 60 * 1000,
  sourceDateMissing: false,
};
const feed = { id: 'health-feed', label: 'राज्य स्वास्थ्य विभाग', state: 'uttar-pradesh' };
const candidate = { ...source, sourceUrl: source.link, category: 'sehat', state: feed.state };
const generated = {
  publishable: true,
  title: 'स्वास्थ्य विभाग का जागरूकता अभियान जारी',
  body: 'स्वास्थ्य विभाग ने अभियान के तहत नागरिकों को हाथ स्वच्छ रखने और बुखार होने पर नजदीकी स्वास्थ्य केंद्र से सलाह लेने की जानकारी दी।',
  evidenceQuotes: ['नागरिकों को हाथ स्वच्छ रखने'],
};

function fakeFetch(content = generated, inspectRequest = () => {}) {
  return async (url, options) => {
    inspectRequest({ url, options });
    return {
      ok: true,
      status: 200,
      json: async () => ({ choices: [{ message: { content: JSON.stringify(content) } }] }),
      requestUrl: url,
      requestOptions: options,
    };
  };
}

test('OpenAI-compatible provider stays unready without an HTTPS endpoint, key, and model', () => {
  assert.equal(provider.isReady({}), false);
  assert.equal(provider.isReady({ ...env, HEALTH_AI_API_KEY: '' }), false);
  assert.equal(provider.isReady({ ...env, HEALTH_AI_MODEL: '' }), false);
  assert.equal(provider.isReady({ ...env, HEALTH_AI_BASE_URL: 'http://api.example.ai/v1', NODE_ENV: 'production' }), false);
  assert.equal(provider.isReady(env), true);
});

test('only HTTPS government/NIC source item URLs are accepted for health auto-writing', () => {
  assert.equal(provider.isOfficialSourceUrl(source.link), true);
  assert.equal(provider.isOfficialSourceUrl('http://health.gov.in/release'), false);
  assert.equal(provider.isOfficialSourceUrl('https://who.int/health'), false);
  assert.equal(provider.isOfficialSourceUrl('https://gov.in.attacker.example/health'), false);
});

test('AI output is generated from a fresh source excerpt and returned with its source and type', async () => {
  let request;
  const result = await provider.generateHealthArticle({
    item: source, feed, candidate, now, env, fetchImpl: fakeFetch(generated, (value) => { request = value; }),
  });
  assert.equal(request.url, 'https://api.example.ai/v1/chat/completions');
  assert.equal(request.options.redirect, 'error');
  assert.equal(result.title, generated.title);
  assert.equal(result.body, generated.body);
  assert.equal(result.contentType, 'health-awareness');
  assert.deepEqual(result.evidenceQuotes, generated.evidenceQuotes);
  assert.equal(result.sourceUrl, source.link);
  assert.equal(result.sourcePublishedAt, new Date(source.ts).toISOString().slice(0, 10));
});

test('AI must include exact source evidence in the public body and cannot add unsupported medical terms', () => {
  const input = provider.sourceInput({ item: source, feed, candidate, now });
  assert.throws(() => provider.validateArticle({
    ...generated, evidenceQuotes: ['नया असमर्थित दावा'],
  }, input), /HEALTH_AI_EVIDENCE_NOT_IN_SOURCE/);
  assert.throws(() => provider.validateArticle({
    ...generated, body: `${generated.body}\n\nयह बुखार मलेरिया का लक्षण है।`,
  }, input), /HEALTH_AI_UNSUPPORTED_SOURCE_TERMS/);
});

test('unsupported numeric claims, external links, and dosage instructions fail closed', () => {
  const input = provider.sourceInput({ item: source, feed, candidate, now });
  assert.throws(() => provider.validateArticle({
    ...generated, body: `${generated.body} इसे 2 दिन में ठीक करने का दावा है।`,
  }, input), /HEALTH_AI_UNSUPPORTED_NUMBER/);
  assert.throws(() => provider.validateArticle({
    ...generated, body: `${generated.body} इसे २ दिन में ठीक करने का दावा है।`,
  }, input), /HEALTH_AI_UNSUPPORTED_NUMBER/);
  const sourceWithDose = { ...input, excerpt: `${input.excerpt} 100 mg` };
  assert.throws(() => provider.validateArticle({
    ...generated, body: `${generated.body} 100 mg`,
  }, sourceWithDose), /HEALTH_AI_DOSAGE_NOT_ALLOWED/);
  assert.throws(() => provider.validateArticle({
    ...generated, body: `${generated.body} https://example.com`,
  }, input), /HEALTH_AI_UNSAFE_MARKUP_OR_LINK/);
  assert.throws(() => provider.validateArticle({
    ...generated, body: `<a href="https://example.com">${generated.body}</a>`,
  }, input), /HEALTH_AI_UNSAFE_MARKUP_OR_LINK/);
  assert.throws(() => provider.validateArticle({
    ...generated, body: `${generated.body} दवा की खुराक लें।`,
  }, input), /HEALTH_AI_DIRECT_TREATMENT_INSTRUCTION/);
});

test('stale, undated, too-thin or non-official health sources are rejected before calling the provider', async () => {
  let calls = 0;
  const fetchImpl = async () => { calls++; return fakeFetch()(); };
  await assert.rejects(provider.generateHealthArticle({
    item: { ...source, sourceDateMissing: true }, feed, candidate, now, env, fetchImpl,
  }), /HEALTH_SOURCE_DATE_NOT_FRESH/);
  await assert.rejects(provider.generateHealthArticle({
    item: { ...source, ts: now - provider.MAX_SOURCE_AGE_MS - 1 }, feed, candidate, now, env, fetchImpl,
  }), /HEALTH_SOURCE_DATE_NOT_FRESH/);
  await assert.rejects(provider.generateHealthArticle({
    item: { ...source, desc: 'too short' }, feed, candidate, now, env, fetchImpl,
  }), /HEALTH_SOURCE_TOO_THIN/);
  await assert.rejects(provider.generateHealthArticle({
    item: { ...source, title: 'सरकार ने नागरिकों को नई जानकारी दी', desc: 'सरकार ने नागरिकों के लिए नई आधिकारिक जानकारी साझा की है।' },
    feed, candidate, now, env, fetchImpl,
  }), /HEALTH_SOURCE_NOT_HEALTH_RELATED/);
  await assert.rejects(provider.generateHealthArticle({
    item: { ...source, link: 'https://who.int/health' }, feed, candidate, now, env, fetchImpl,
  }), /HEALTH_SOURCE_URL_NOT_APPROVED_HOST/);
  assert.equal(calls, 0);
});

test('non-publishable or malformed provider responses are refused', async () => {
  await assert.rejects(provider.generateHealthArticle({
    item: source, feed, candidate, now, env,
    fetchImpl: fakeFetch({ publishable: false, reason: 'insufficient source' }),
  }), /HEALTH_AI_REJECTED_SOURCE/);
  await assert.rejects(provider.generateHealthArticle({
    item: source, feed, candidate, now, env,
    fetchImpl: async () => ({ ok: true, status: 200, json: async () => ({ choices: [{ message: { content: 'not json' } }] }) }),
  }), /HEALTH_AI_RESPONSE_NOT_JSON/);
});

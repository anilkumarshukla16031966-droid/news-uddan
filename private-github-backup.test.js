'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const backup = require('./private-github-backup');

test('GitHub backup requires explicit private-only flags, secret, safe repo and path', () => {
  const base = { enabled:true, privateOnly:true, token:'environment-secret', repo:'owner/private-archive', contentPath:'private/own-news.json' };
  assert.equal(backup.canAttemptPrivateBackup(base), true);
  assert.equal(backup.canAttemptPrivateBackup({ ...base, privateOnly:false }), false);
  assert.equal(backup.canAttemptPrivateBackup({ ...base, enabled:false }), false);
  assert.equal(backup.canAttemptPrivateBackup({ ...base, repo:'public/../news' }), false);
  assert.equal(backup.canAttemptPrivateBackup({ ...base, contentPath:'../../public/data/own-news.json' }), false);
  assert.equal(backup.canAttemptPrivateBackup({ ...base, contentPath:'/data/own-news.json' }), false);
});

test('Only an API response with private=true proves repository privacy', () => {
  assert.equal(backup.isPrivateRepositoryResponse({ private:true }), true);
  assert.equal(backup.isPrivateRepositoryResponse({ private:false }), false);
  assert.equal(backup.isPrivateRepositoryResponse({}), false);
});

test('Concurrent repository privacy checks are shared only for the same repository', async () => {
  const calls = [];
  const pending = new Map();
  const verify = backup.createRepositoryPrivacyVerifier((repo) => new Promise((resolve) => {
    calls.push(repo);
    pending.set(repo.toLowerCase(), resolve);
  }));

  const firstA = verify('owner-a/private-a');
  const secondA = verify('owner-a/private-a');
  const firstB = verify('owner-b/public-b');
  await new Promise((resolve) => setImmediate(resolve));

  assert.deepEqual(calls.sort(), ['owner-a/private-a', 'owner-b/public-b']);
  pending.get('owner-b/public-b')({ ok: true, data: { private: false } });
  pending.get('owner-a/private-a')({ ok: true, data: { private: true } });
  assert.equal(await firstA, true);
  assert.equal(await secondA, true);
  assert.equal(await firstB, false);
});

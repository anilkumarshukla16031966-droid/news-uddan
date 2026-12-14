'use strict';

function validRepositoryName(value) {
  const repo = String(value || '').trim();
  return /^[A-Za-z0-9_.-]{1,39}\/[A-Za-z0-9_.-]{1,100}$/.test(repo) && !repo.includes('..');
}
function validContentPath(value) {
  const raw = String(value || '').trim();
  if (!raw || raw.length > 500 || raw.startsWith('/') || raw.startsWith('\\') || /[?#\\\u0000-\u001f]/.test(raw)) return false;
  const parts = raw.split('/');
  return parts.length > 0 && parts.every((part) => /^[A-Za-z0-9_.-]+$/.test(part) && part !== '.' && part !== '..' && !part.endsWith('.'));
}
function isPrivateRepositoryResponse(value) {
  return !!value && typeof value === 'object' && value.private === true;
}
function canAttemptPrivateBackup({ enabled, privateOnly, token, repo, contentPath } = {}) {
  return enabled === true && privateOnly === true && !!String(token || '').trim() &&
    validRepositoryName(repo) && validContentPath(contentPath);
}

// Coalesce only checks for the same repository. A privacy result for one repo must
// never be reused for a concurrently selected, different repository.
function createRepositoryPrivacyVerifier(checkRepository) {
  if (typeof checkRepository !== 'function') throw new TypeError('checkRepository must be a function');
  const inFlight = new Map();
  return function verifyRepositoryPrivacy(repositoryName) {
    const repo = String(repositoryName || '').trim();
    if (!validRepositoryName(repo)) return Promise.resolve(false);
    const key = repo.toLowerCase();
    if (inFlight.has(key)) return inFlight.get(key);
    let check;
    check = Promise.resolve()
      .then(() => checkRepository(repo))
      .then((response) => isPrivateRepositoryResponse(response && response.data))
      .finally(() => {
        if (inFlight.get(key) === check) inFlight.delete(key);
      });
    inFlight.set(key, check);
    return check;
  };
}

module.exports = {
  validRepositoryName,
  validContentPath,
  isPrivateRepositoryResponse,
  canAttemptPrivateBackup,
  createRepositoryPrivacyVerifier,
};

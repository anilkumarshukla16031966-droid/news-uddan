'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

function ensurePrivateDir(dir) {
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  try { fs.chmodSync(dir, 0o700); } catch {}
}
function stamp() {
  return new Date().toISOString().replace(/[:.]/g, '-');
}
function backupFiles(file, backupDir, label, keep = 12) {
  if (!fs.existsSync(file)) return null;
  ensurePrivateDir(backupDir);
  const name = `${String(label || path.basename(file)).replace(/[^a-z0-9_-]/gi, '-')}.${stamp()}.${crypto.randomBytes(3).toString('hex')}.json`;
  const target = path.join(backupDir, name);
  fs.copyFileSync(file, target, fs.constants.COPYFILE_EXCL);
  try { fs.chmodSync(target, 0o600); } catch {}
  const prefix = `${String(label || path.basename(file)).replace(/[^a-z0-9_-]/gi, '-')}.`;
  const entries = fs.readdirSync(backupDir)
    .filter((x) => x.startsWith(prefix) && x.endsWith('.json'))
    .map((x) => ({ name: x, time: fs.statSync(path.join(backupDir, x)).mtimeMs }))
    .sort((a, b) => b.time - a.time);
  for (const old of entries.slice(Math.max(1, keep))) {
    try { fs.unlinkSync(path.join(backupDir, old.name)); } catch {}
  }
  return target;
}
function atomicWriteJson(file, value, { backupDir, label, keep = 12 } = {}) {
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  if (backupDir) backupFiles(file, backupDir, label || path.basename(file), keep);
  const temp = `${file}.${process.pid}.${crypto.randomBytes(6).toString('hex')}.tmp`;
  try {
    fs.writeFileSync(temp, JSON.stringify(value), { encoding: 'utf8', mode: 0o600, flag: 'wx' });
    fs.renameSync(temp, file);
    try { fs.chmodSync(file, 0o600); } catch {}
  } catch (error) {
    try { fs.unlinkSync(temp); } catch {}
    throw error;
  }
}
function isValidJsonFile(file, validate) {
  try {
    const value = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (typeof validate === 'function' && !validate(value)) return null;
    return value;
  } catch { return null; }
}
function loadJsonRecover(file, fallback, { backupDir, label, validate } = {}) {
  if (fs.existsSync(file)) {
    const current = isValidJsonFile(file, validate);
    if (current !== null) return current;
  }
  if (backupDir && fs.existsSync(backupDir)) {
    const prefix = `${String(label || path.basename(file)).replace(/[^a-z0-9_-]/gi, '-')}.`;
    const candidates = fs.readdirSync(backupDir)
      .filter((x) => x.startsWith(prefix) && x.endsWith('.json'))
      .map((x) => ({ file: path.join(backupDir, x), time: fs.statSync(path.join(backupDir, x)).mtimeMs }))
      .sort((a, b) => b.time - a.time);
    for (const candidate of candidates) {
      const restored = isValidJsonFile(candidate.file, validate);
      if (restored === null) continue;
      fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
      const temp = `${file}.${process.pid}.${crypto.randomBytes(6).toString('hex')}.restore`;
      fs.copyFileSync(candidate.file, temp);
      fs.renameSync(temp, file);
      try { fs.chmodSync(file, 0o600); } catch {}
      return restored;
    }
  }
  return fallback;
}
function mergeNewsById(current, incoming) {
  const out = Array.isArray(current) ? current.slice() : [];
  const seen = new Set(out.filter((x) => x && x.id).map((x) => String(x.id)));
  let added = 0;
  for (const item of Array.isArray(incoming) ? incoming : []) {
    if (!item || typeof item !== 'object' || !item.id || seen.has(String(item.id))) continue;
    out.push(item);
    seen.add(String(item.id));
    added++;
  }
  out.sort((a, b) => Number(b && b.ts || 0) - Number(a && a.ts || 0));
  return { items: out, added };
}
function mergeSettingsDefaults(defaults, saved, refillKeys = []) {
  const source = saved && typeof saved === 'object' && !Array.isArray(saved) ? saved : {};
  const out = { ...defaults, ...source };
  // Defaults fill absent/null properties only. An intentionally saved blank/custom
  // value remains an override (for example, turning off an ad slot).
  for (const key of refillKeys) {
    if ((!Object.prototype.hasOwnProperty.call(source, key) || source[key] == null) && defaults[key] != null) {
      out[key] = defaults[key];
    }
  }
  return out;
}

module.exports = { backupFiles, atomicWriteJson, loadJsonRecover, mergeNewsById, mergeSettingsDefaults };

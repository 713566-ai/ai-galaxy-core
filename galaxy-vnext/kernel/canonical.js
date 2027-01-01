'use strict';

const crypto = require('crypto');

function isPlainObject(v) {
  return v !== null && typeof v === 'object' && !Array.isArray(v);
}

function canonicalize(value) {
  if (value === null) return null;
  if (Array.isArray(value)) return value.map(canonicalize);
  if (isPlainObject(value)) {
    const out = {};
    for (const key of Object.keys(value).sort()) {
      const v = value[key];
      if (v === undefined) continue;
      out[key] = canonicalize(v);
    }
    return out;
  }
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) throw new Error('non-finite number in canonicalize');
    return value;
  }
  if (typeof value === 'string' || typeof value === 'boolean') return value;
  throw new Error(`unsupported type in canonicalize: ${typeof value}`);
}

function writeCanonical(value, out) {
  if (value === null) { out.push('null'); return; }
  if (Array.isArray(value)) {
    out.push('[');
    for (let i = 0; i < value.length; i++) {
      if (i) out.push(',');
      writeCanonical(value[i], out);
    }
    out.push(']');
    return;
  }
  if (isPlainObject(value)) {
    out.push('{');
    let first = true;
    for (const key of Object.keys(value).sort()) {
      const v = value[key];
      if (v === undefined) continue;
      if (!first) out.push(',');
      first = false;
      out.push(JSON.stringify(key), ':');
      writeCanonical(v, out);
    }
    out.push('}');
    return;
  }
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) throw new Error('non-finite number in canonicalize');
    out.push(String(value));
    return;
  }
  if (typeof value === 'string' || typeof value === 'boolean') {
    out.push(JSON.stringify(value));
    return;
  }
  throw new Error(`unsupported type in canonicalize: ${typeof value}`);
}

// Direct serializer produces byte-identical output to JSON.stringify(canonicalize(value))
// without allocating an intermediate deep copy of large domain states.
function canonicalJSON(value) {
  const out = [];
  writeCanonical(value, out);
  return out.join('');
}

function sha256hex(input) {
  return crypto.createHash('sha256').update(input).digest('hex');
}

function hashObject(value) {
  return sha256hex(canonicalJSON(value));
}

function deepClone(value) {
  return JSON.parse(JSON.stringify(value));
}

module.exports = { canonicalize, canonicalJSON, sha256hex, hashObject, deepClone };

'use strict';

const crypto = require('crypto');

function ulidLike() {
  // Simple deterministic-friendly unique-ish ID generator fallback; real uniqueness comes from caller context.
  return crypto.randomBytes(16).toString('hex');
}

function makeId(prefix = '') {
  const id = ulidLike();
  return prefix ? `${prefix}_${id}` : id;
}

module.exports = { makeId };

'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const ID_PATTERN = /^[a-f0-9]{64}$/;
const MAX_PROFILE_ITEMS = 64;

function publicKeyDer(key) {
  const publicKey = key && key.type === 'public' ? key : crypto.createPublicKey(key);
  return publicKey.export({ type: 'spki', format: 'der' });
}
function nodeIdFor(publicKey) {
  return crypto.createHash('sha256').update(publicKeyDer(publicKey)).digest('hex');
}
function normalizeList(value, field) {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length > MAX_PROFILE_ITEMS ||
      value.some((item) => typeof item !== 'string' || !item.trim() || item.length > 96)) {
    throw new TypeError(field + ' must be an array of at most 64 non-empty strings');
  }
  return [...new Set(value)].sort();
}
function normalizeProfile(profile = {}) {
  if (!profile || typeof profile !== 'object' || Array.isArray(profile)) {
    throw new TypeError('node profile must be an object');
  }
  const capabilities = normalizeList(profile.capabilities, 'capabilities');
  const roles = normalizeList(profile.roles, 'roles');
  const services = normalizeList(profile.services, 'services');
  return Object.freeze({
    capabilities: Object.freeze(capabilities),
    roles: Object.freeze(roles),
    services: Object.freeze(services),
    protocolVersion: typeof profile.protocolVersion === 'string' ? profile.protocolVersion.slice(0, 64) : 'galaxy-net/1',
    softwareVersion: typeof profile.softwareVersion === 'string' ? profile.softwareVersion.slice(0, 64) : '1.0.0',
  });
}

class NodeIdentity {
  constructor(privateKey, publicKey, profile = {}) {
    this.privateKey = privateKey;
    this.publicKey = publicKey;
    this.publicKeyPem = publicKey.export({ type: 'spki', format: 'pem' }).toString();
    this.id = nodeIdFor(publicKey);
    this.nodeId = this.id;
    this.profile = normalizeProfile(profile);
    Object.freeze(this);
  }

  static create(options = {}) {
    const pair = crypto.generateKeyPairSync('ed25519');
    return new NodeIdentity(pair.privateKey, pair.publicKey, options.profile || options);
  }

  static loadOrCreate(filePath, options = {}) {
    if (typeof filePath !== 'string' || !filePath.trim()) {
      return NodeIdentity.create(options);
    }
    const target = path.resolve(filePath);
    fs.mkdirSync(path.dirname(target), { recursive: true, mode: 0o700 });
    if (fs.existsSync(target)) {
      const stat = fs.lstatSync(target);
      if (!stat.isFile() || stat.isSymbolicLink()) throw new Error('identity path must be a regular non-symlink file');
      try { fs.chmodSync(target, 0o600); } catch (_) {}
      const stored = JSON.parse(fs.readFileSync(target, 'utf8'));
      if (!stored || stored.version !== 1 || stored.algorithm !== 'Ed25519' ||
          typeof stored.privateKeyPem !== 'string' || typeof stored.publicKeyPem !== 'string') {
        throw new Error('invalid persisted Galaxy Network identity');
      }
      const privateKey = crypto.createPrivateKey(stored.privateKeyPem);
      const publicKey = crypto.createPublicKey(stored.publicKeyPem);
      if (!publicKeyDer(crypto.createPublicKey(privateKey)).equals(publicKeyDer(publicKey))) {
        throw new Error('persisted Galaxy Network keypair mismatch');
      }
      const identity = new NodeIdentity(privateKey, publicKey, stored.profile || {});
      if (stored.id !== identity.id) throw new Error('persisted Galaxy Network identity ID mismatch');
      return identity;
    }
    const identity = NodeIdentity.create(options);
    const document = JSON.stringify({
      version: 1,
      algorithm: 'Ed25519',
      id: identity.id,
      privateKeyPem: identity.privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
      publicKeyPem: identity.publicKeyPem,
      profile: identity.profile,
    }, null, 2);
    const temporary = target + '.' + process.pid + '.' + crypto.randomBytes(6).toString('hex') + '.tmp';
    const fd = fs.openSync(temporary, 'wx', 0o600);
    try {
      fs.writeFileSync(fd, document, 'utf8');
      fs.fsyncSync(fd);
    } finally {
      fs.closeSync(fd);
    }
    try {
      fs.renameSync(temporary, target);
    } catch (error) {
      try { fs.unlinkSync(temporary); } catch (_) {}
      if (!fs.existsSync(target)) throw error;
      return NodeIdentity.loadOrCreate(target);
    }
    try { fs.chmodSync(target, 0o600); } catch (_) {}
    return identity;
  }

  sign(value) {
    return crypto.sign(null, Buffer.from(canonical(value)), this.privateKey).toString('base64');
  }

  createAdvertisement(options = {}) {
    const now = Number.isSafeInteger(options.now) ? options.now : Date.now();
    const ttlMs = Number.isSafeInteger(options.ttlMs)
      ? Math.max(5000, Math.min(options.ttlMs, 5 * 60_000)) : 60_000;
    const capabilities = options.capabilities === undefined
      ? this.profile.capabilities.slice() : normalizeList(options.capabilities, 'capabilities');
    const roles = options.roles === undefined
      ? this.profile.roles.slice() : normalizeList(options.roles, 'roles');
    const profile = Object.freeze({
      ...this.profile,
      capabilities: Object.freeze(capabilities.slice()),
      roles: Object.freeze(roles.slice()),
    });
    const payload = {
      protocol: 'galaxy-net/1',
      nodeId: this.id,
      publicKeyPem: this.publicKeyPem,
      host: typeof options.host === 'string' ? options.host : '127.0.0.1',
      port: Number.isInteger(options.port) && options.port >= 0 && options.port <= 65535 ? options.port : 0,
      capabilities,
      roles,
      profile,
      issuedAt: now,
      expiresAt: now + ttlMs,
      nonce: crypto.randomBytes(16).toString('hex'),
    };
    return Object.freeze({ ...payload, signature: this.sign(payload) });
  }

  static verifyIdentity(record) {
    if (!record || typeof record !== 'object' || typeof record.publicKeyPem !== 'string') return false;
    try {
      const publicKey = crypto.createPublicKey(record.publicKeyPem);
      const id = nodeIdFor(publicKey);
      return ID_PATTERN.test(record.id || record.nodeId || '') &&
        (record.id || record.nodeId) === id;
    } catch (_) {
      return false;
    }
  }

  static verifyAdvertisement(advertisement, options = {}) {
    if (!advertisement || typeof advertisement !== 'object' || Array.isArray(advertisement)) return false;
    const { signature, ...payload } = advertisement;
    if (payload.protocol !== 'galaxy-net/1' ||
        typeof signature !== 'string' ||
        typeof payload.host !== 'string' ||
        !Number.isInteger(payload.port) || payload.port < 0 || payload.port > 65535 ||
        !Array.isArray(payload.capabilities) || payload.capabilities.length > MAX_PROFILE_ITEMS ||
        !Array.isArray(payload.roles) || payload.roles.length > MAX_PROFILE_ITEMS ||
        !payload.profile || typeof payload.profile !== 'object' || Array.isArray(payload.profile) ||
        typeof payload.nonce !== 'string' || !/^[a-f0-9]{32}$/.test(payload.nonce) ||
        !NodeIdentity.verifyIdentity({
          id: payload.nodeId, publicKeyPem: payload.publicKeyPem,
        })) return false;
    if (!Number.isSafeInteger(payload.issuedAt) || !Number.isSafeInteger(payload.expiresAt) ||
        payload.expiresAt <= payload.issuedAt) return false;
    const now = Number.isSafeInteger(options.now) ? options.now : Date.now();
    if (payload.issuedAt > now + 30_000 || payload.expiresAt <= now ||
        payload.expiresAt - payload.issuedAt > 5 * 60_000) return false;
    try {
      return crypto.verify(null, Buffer.from(canonical(payload)),
        crypto.createPublicKey(payload.publicKeyPem), Buffer.from(signature, 'base64'));
    } catch (_) {
      return false;
    }
  }
}

function canonical(value) {
  if (Array.isArray(value)) return '[' + value.map(canonical).join(',') + ']';
  if (value && typeof value === 'object') {
    return '{' + Object.keys(value).sort().map((key) =>
      JSON.stringify(key) + ':' + canonical(value[key])
    ).join(',') + '}';
  }
  return JSON.stringify(value);
}

module.exports = { NodeIdentity, normalizeProfile, canonical, nodeIdFor };

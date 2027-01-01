'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { NodeIdentity } = require('./nodeIdentity');

const MAX_NODES = 4096;
const MAX_FILE_BYTES = 8 * 1024 * 1024;

function clone(value) { return JSON.parse(JSON.stringify(value)); }
function validateNode(record) {
  if (!record || typeof record !== 'object' || Array.isArray(record) ||
      !NodeIdentity.verifyIdentity(record) ||
      typeof record.host !== 'string' ||
      !Number.isInteger(record.port) || record.port < 1 || record.port > 65535 ||
      !Number.isSafeInteger(record.expiresAt) ||
      !Array.isArray(record.capabilities) || record.capabilities.length > 64 ||
      record.authenticated !== true) {
    throw Object.assign(new Error('node registry record failed identity/schema validation'), {
      code: 'galaxy_net.registry_invalid_record',
    });
  }
  return {
    nodeId: record.id || record.nodeId,
    id: record.id || record.nodeId,
    publicKeyPem: record.publicKeyPem,
    host: record.host,
    port: record.port,
    capabilities: [...new Set(record.capabilities)].sort(),
    roles: Array.isArray(record.roles) ? [...new Set(record.roles)].sort() : [],
    profile: record.profile && typeof record.profile === 'object' ? clone(record.profile) : {},
    issuedAt: Number.isSafeInteger(record.issuedAt) ? record.issuedAt : Date.now(),
    expiresAt: record.expiresAt,
    firstSeenAt: Number.isSafeInteger(record.firstSeenAt) ? record.firstSeenAt : Date.now(),
    lastSeenAt: Number.isSafeInteger(record.lastSeenAt) ? record.lastSeenAt : Date.now(),
    authenticated: record.authenticated === true,
  };
}

class NodeRegistry {
  constructor(options = {}) {
    this.filePath = options.filePath ? path.resolve(options.filePath) : null;
    this.maxNodes = Number.isInteger(options.maxNodes)
      ? Math.max(1, Math.min(options.maxNodes, MAX_NODES)) : MAX_NODES;
    this.nodes = new Map();
    if (this.filePath) this._load();
  }

  _load() {
    fs.mkdirSync(path.dirname(this.filePath), { recursive: true, mode: 0o700 });
    if (!fs.existsSync(this.filePath)) return;
    const stat = fs.lstatSync(this.filePath);
    if (!stat.isFile() || stat.isSymbolicLink() || stat.size > MAX_FILE_BYTES) {
      throw new Error('node registry file is not a bounded regular file');
    }
    const document = JSON.parse(fs.readFileSync(this.filePath, 'utf8'));
    if (!document || document.version !== 1 || !Array.isArray(document.nodes) ||
        document.nodes.length > this.maxNodes || typeof document.checksum !== 'string') {
      throw new Error('invalid persistent node registry');
    }
    const expected = digest({ version: document.version, nodes: document.nodes });
    if (expected !== document.checksum) throw new Error('node registry checksum mismatch');
    const loaded = new Map();
    for (const raw of document.nodes) {
      const record = validateNode(raw);
      if (loaded.has(record.nodeId)) throw new Error('duplicate node identity in registry');
      loaded.set(record.nodeId, record);
    }
    this.nodes = loaded;
  }

  _persist() {
    if (!this.filePath) return;
    const nodes = [...this.nodes.values()].sort((a, b) => a.nodeId.localeCompare(b.nodeId));
    const body = { version: 1, nodes };
    const document = JSON.stringify({ ...body, checksum: digest(body) }, null, 2);
    if (Buffer.byteLength(document, 'utf8') > MAX_FILE_BYTES) throw new Error('node registry size limit exceeded');
    const temporary = this.filePath + '.' + process.pid + '.' + crypto.randomBytes(6).toString('hex') + '.tmp';
    const fd = fs.openSync(temporary, 'wx', 0o600);
    try {
      fs.writeFileSync(fd, document, 'utf8');
      fs.fsyncSync(fd);
    } finally {
      fs.closeSync(fd);
    }
    try {
      fs.renameSync(temporary, this.filePath);
      try { fs.chmodSync(this.filePath, 0o600); } catch (_) {}
    } catch (error) {
      try { fs.unlinkSync(temporary); } catch (_) {}
      throw error;
    }
  }

  // Call only after the peer's signed SecureChannel handshake has completed.
  register(record) {
    const normalized = validateNode(record);
    const existing = this.nodes.get(normalized.nodeId);
    if (existing && existing.publicKeyPem !== normalized.publicKeyPem) {
      throw Object.assign(new Error('node identity key changed without re-enrollment'), {
        code: 'galaxy_net.registry_identity_conflict',
      });
    }
    if (!existing && this.nodes.size >= this.maxNodes) {
      throw Object.assign(new Error('node registry capacity reached'), { code: 'galaxy_net.registry_full' });
    }
    normalized.firstSeenAt = existing ? existing.firstSeenAt : normalized.firstSeenAt;
    this.nodes.set(normalized.nodeId, normalized);
    this._persist();
    return clone(normalized);
  }

  find(nodeId) {
    const record = this.nodes.get(String(nodeId));
    if (!record) return null;
    if (record.expiresAt <= Date.now()) {
      this.nodes.delete(record.nodeId);
      this._persist();
      return null;
    }
    return clone(record);
  }

  update(nodeId, patch) {
    const current = this.nodes.get(String(nodeId));
    if (!current) return null;
    if (!patch || typeof patch !== 'object' || Array.isArray(patch) ||
        Object.keys(patch).some((key) => !['host', 'port', 'capabilities', 'roles', 'profile', 'expiresAt', 'lastSeenAt', 'authenticated'].includes(key))) {
      throw new TypeError('node registry update contains unsupported fields');
    }
    const next = validateNode({ ...current, ...patch, id: current.nodeId, nodeId: current.nodeId,
      publicKeyPem: current.publicKeyPem });
    if (next.nodeId !== current.nodeId || next.publicKeyPem !== current.publicKeyPem) {
      throw new Error('node identity is immutable in registry updates');
    }
    next.firstSeenAt = current.firstSeenAt;
    this.nodes.set(next.nodeId, next);
    this._persist();
    return clone(next);
  }

  remove(nodeId) {
    const removed = this.nodes.delete(String(nodeId));
    if (removed) this._persist();
    return removed;
  }

  list() {
    return [...this.nodes.values()]
      .filter((record) => record.expiresAt > Date.now())
      .sort((a, b) => a.nodeId.localeCompare(b.nodeId))
      .map(clone);
  }

  close() { this._persist(); }
}

function digest(value) {
  return crypto.createHash('sha256').update(JSON.stringify(value)).digest('hex');
}

module.exports = { NodeRegistry, validateNode };

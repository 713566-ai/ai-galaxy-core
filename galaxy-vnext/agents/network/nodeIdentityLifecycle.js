'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { canonical, nodeIdFor } = require('./nodeIdentity');

const ENROLL_CONTEXT = 'galnet-identity-enroll-v1';
const NODE_PROOF_CONTEXT = 'galnet-identity-node-proof-v1';
const ROTATE_CONTEXT = 'galnet-identity-rotate-v1';
const TRANSITION_CONTEXT = 'galnet-identity-transition-v1';
const RECOVER_CONTEXT = 'galnet-identity-recover-v1';
const REVOKE_CONTEXT = 'galnet-identity-revoke-v1';
const MAX_IDENTITY_TTL_MS = 365 * 24 * 60 * 60 * 1000;
const MAX_EVENTS = 50_000;
const MAX_STORE_BYTES = 8 * 1024 * 1024;
const ZERO_HASH = '0'.repeat(64);

function fingerprint(publicKeyPem) {
  const key = publicKeyPem && publicKeyPem.type === 'public'
    ? publicKeyPem : crypto.createPublicKey(publicKeyPem);
  return 'sha256:' + crypto.createHash('sha256')
    .update(key.export({ type: 'spki', format: 'der' })).digest('hex');
}
function signLifecyclePayload(privateKey, context, payload) {
  return crypto.sign(null, Buffer.from(canonical({ context, payload })), privateKey).toString('base64');
}
function verifyLifecyclePayload(publicKeyPem, context, payload, signature) {
  try {
    return crypto.verify(null, Buffer.from(canonical({ context, payload })),
      crypto.createPublicKey(publicKeyPem), Buffer.from(signature, 'base64'));
  } catch (_) { return false; }
}
function clone(value) { return JSON.parse(JSON.stringify(value)); }
function validNonce(value) { return typeof value === 'string' && /^[a-f0-9]{32,128}$/i.test(value); }
function validTimes(payload, requireUnexpired = true) {
  const issuedAt = Date.parse(payload.issuedAt);
  const expiresAt = Date.parse(payload.expiresAt);
  return Number.isFinite(issuedAt) && Number.isFinite(expiresAt) &&
    issuedAt <= Date.now() + 30_000 && (!requireUnexpired || expiresAt > Date.now()) &&
    expiresAt > issuedAt && expiresAt - issuedAt <= MAX_IDENTITY_TTL_MS;
}
function digest(value) { return crypto.createHash('sha256').update(value).digest('hex'); }

class NodeIdentityLifecycle {
  constructor(options = {}) {
    if (!options.filePath || !options.identity ||
        typeof options.ownerPublicKeyPem !== 'string') {
      throw new TypeError('filePath, node identity and bound owner public key are required');
    }
    this.filePath = path.resolve(options.filePath);
    this.identity = options.identity;
    this.ownerPublicKeyPem = options.ownerPublicKeyPem;
    this.ownerKeyFingerprint = fingerprint(options.ownerPublicKeyPem);
    this.records = new Map();
    this.events = [];
    this.sequence = 0;
    this.ownerSequence = 0;
    this.headHash = ZERO_HASH;
    fs.mkdirSync(path.dirname(this.filePath), { recursive: true, mode: 0o700 });
    this._load();
    const current = this.records.get(this.identity.id);
    if (current && !['active', 'revoked'].includes(current.status)) {
      throw new Error('provided node identity is not the active lifecycle identity');
    }
  }

  _verifyOwner(context, payload, signature) {
    return verifyLifecyclePayload(this.ownerPublicKeyPem, context, payload, signature);
  }

  _verifyNode(publicKeyPem, context, payload, signature) {
    return verifyLifecyclePayload(publicKeyPem, context, payload, signature);
  }

  _validateIdentityBinding(nodeId, publicKeyPem) {
    try { return typeof nodeId === 'string' && nodeId === nodeIdFor(crypto.createPublicKey(publicKeyPem)); }
    catch (_) { return false; }
  }

  _applyEvent(event) {
    const data = event.data;
    if (!data || typeof data !== 'object' || !data.payload) throw new Error('invalid identity lifecycle event');
    const payload = data.payload;
    if (!Number.isSafeInteger(payload.sequence) || payload.sequence <= this.ownerSequence ||
        payload.ownerKeyFingerprint !== this.ownerKeyFingerprint || !validNonce(payload.nonce) ||
        !validTimes(payload, false)) throw new Error('identity lifecycle sequence, owner binding or time invalid');

    if (event.type === 'identity.enrolled') {
      if (payload.schemaVersion !== 'galnet-identity-enroll-v1' ||
          !this._validateIdentityBinding(payload.nodeId, payload.publicKeyPem) ||
          !this._verifyOwner(ENROLL_CONTEXT, payload, data.ownerSignature) ||
          !this._verifyNode(payload.publicKeyPem, NODE_PROOF_CONTEXT, payload, data.nodeSignature) ||
          this.records.has(payload.nodeId)) throw new Error('identity enrollment proof invalid');
      this.records.set(payload.nodeId, {
        nodeId: payload.nodeId, publicKeyPem: payload.publicKeyPem,
        profile: payload.profile || {}, ownerKeyFingerprint: this.ownerKeyFingerprint,
        status: 'active', sequence: payload.sequence, issuedAt: payload.issuedAt,
        expiresAt: payload.expiresAt,
      });
    } else if (event.type === 'identity.rotated' || event.type === 'identity.recovered') {
      const oldRecord = this.records.get(payload.oldNodeId);
      if (!oldRecord ||
          (event.type === 'identity.rotated' && oldRecord.status !== 'active') ||
          (event.type === 'identity.recovered' && !['active', 'revoked'].includes(oldRecord.status)) ||
          this.records.has(payload.newNodeId) ||
          payload.schemaVersion !== (event.type === 'identity.rotated' ? 'galnet-identity-rotate-v1' : 'galnet-identity-recover-v1') ||
          !this._validateIdentityBinding(payload.newNodeId, payload.newPublicKeyPem) ||
          !this._verifyOwner(event.type === 'identity.rotated' ? ROTATE_CONTEXT : RECOVER_CONTEXT, payload, data.ownerSignature) ||
          !this._verifyNode(payload.newPublicKeyPem, NODE_PROOF_CONTEXT, payload, data.newKeySignature)) {
        throw new Error('identity transition proof invalid');
      }
      if (event.type === 'identity.rotated' &&
          !this._verifyNode(oldRecord.publicKeyPem, TRANSITION_CONTEXT, payload, data.oldKeySignature)) {
        throw new Error('old identity key transition proof invalid');
      }
      oldRecord.status = event.type === 'identity.rotated' ? 'rotated' : 'recovered';
      oldRecord.successorNodeId = payload.newNodeId;
      this.records.set(payload.newNodeId, {
        nodeId: payload.newNodeId, publicKeyPem: payload.newPublicKeyPem,
        profile: payload.profile || {}, ownerKeyFingerprint: this.ownerKeyFingerprint,
        status: 'active', sequence: payload.sequence, issuedAt: payload.issuedAt,
        expiresAt: payload.expiresAt,
      });
    } else if (event.type === 'identity.revoked') {
      const record = this.records.get(payload.nodeId);
      if (payload.schemaVersion !== 'galnet-identity-revoke-v1' || !record || record.status !== 'active' ||
          !this._verifyOwner(REVOKE_CONTEXT, payload, data.ownerSignature)) {
        throw new Error('identity revocation proof invalid');
      }
      record.status = 'revoked';
      record.revokedAt = payload.issuedAt;
      record.revocationReason = payload.reason;
    } else {
      throw new Error('unknown identity lifecycle event type');
    }
    this.ownerSequence = payload.sequence;
  }

  _persist(nextEvents, nextSequence, nextHeadHash) {
    const document = JSON.stringify({
      version: 1, ownerKeyFingerprint: this.ownerKeyFingerprint,
      sequence: nextSequence, headHash: nextHeadHash, events: nextEvents,
    }, null, 2);
    if (Buffer.byteLength(document, 'utf8') > MAX_STORE_BYTES) throw new Error('identity lifecycle store size limit reached');
    const temporary = this.filePath + '.' + process.pid + '.' + crypto.randomBytes(6).toString('hex') + '.tmp';
    const fd = fs.openSync(temporary, 'wx', 0o600);
    try { fs.writeFileSync(fd, document, 'utf8'); fs.fsyncSync(fd); }
    finally { fs.closeSync(fd); }
    try {
      fs.renameSync(temporary, this.filePath);
      try { fs.chmodSync(this.filePath, 0o600); } catch (_) {}
    } catch (error) {
      try { fs.unlinkSync(temporary); } catch (_) {}
      throw error;
    }
  }

  _append(type, data) {
    if (this.events.length >= MAX_EVENTS) throw new Error('identity lifecycle event limit reached');
    const body = {
      sequence: this.sequence + 1,
      type,
      at: new Date().toISOString(),
      data: clone(data),
      previousHash: this.headHash,
    };
    const event = { ...body, entryHash: digest(this.headHash + canonical(body)) };
    const nextEvents = [...this.events, event];
    this._persist(nextEvents, event.sequence, event.entryHash);
    this.events = nextEvents;
    this.sequence = event.sequence;
    this.headHash = event.entryHash;
    this._applyEvent(event);
    return clone(event);
  }

  _load() {
    if (!fs.existsSync(this.filePath)) return;
    const stat = fs.lstatSync(this.filePath);
    if (!stat.isFile() || stat.isSymbolicLink() || stat.size > MAX_STORE_BYTES) {
      throw new Error('identity lifecycle store must be a bounded regular file');
    }
    const document = JSON.parse(fs.readFileSync(this.filePath, 'utf8'));
    if (!document || document.version !== 1 ||
        !Array.isArray(document.events) || document.events.length > MAX_EVENTS) {
      throw new Error('invalid identity lifecycle store');
    }
    if (document.ownerKeyFingerprint !== this.ownerKeyFingerprint) {
      throw new Error('identity lifecycle owner key fingerprint mismatch');
    }
    let previousHash = ZERO_HASH;
    let sequence = 0;
    for (const event of document.events) {
      if (!event || event.sequence !== sequence + 1 || event.previousHash !== previousHash ||
          typeof event.entryHash !== 'string') throw new Error('identity lifecycle audit chain link invalid');
      const { entryHash, ...body } = event;
      if (digest(previousHash + canonical(body)) !== entryHash) {
        throw new Error('identity lifecycle audit chain hash mismatch');
      }
      this._applyEvent(event);
      previousHash = entryHash;
      sequence = event.sequence;
    }
    if (document.sequence !== sequence || document.headHash !== previousHash) {
      throw new Error('identity lifecycle audit chain head mismatch');
    }
    this.events = document.events;
    this.sequence = sequence;
    this.headHash = previousHash;
  }

  enroll(options = {}) {
    if (this.records.size || this.records.has(this.identity.id)) {
      return { accepted: false, reason: 'identity_already_enrolled' };
    }
    const payload = {
      schemaVersion: 'galnet-identity-enroll-v1',
      nodeId: this.identity.id,
      publicKeyPem: this.identity.publicKeyPem,
      profile: this.identity.profile,
      ownerKeyFingerprint: this.ownerKeyFingerprint,
      sequence: options.sequence,
      issuedAt: options.issuedAt || new Date().toISOString(),
      expiresAt: options.expiresAt || new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString(),
      nonce: options.nonce,
    };
    if (!Number.isSafeInteger(payload.sequence) || payload.sequence <= this.ownerSequence || !validNonce(payload.nonce) ||
        !validTimes(payload) || !this._verifyOwner(ENROLL_CONTEXT, payload, options.ownerSignature) ||
        !this._verifyNode(payload.publicKeyPem, NODE_PROOF_CONTEXT, payload, options.nodeSignature)) {
      return { accepted: false, reason: 'enrollment_proof_invalid' };
    }
    this._append('identity.enrolled', {
      payload, ownerSignature: options.ownerSignature, nodeSignature: options.nodeSignature,
    });
    return { accepted: true, nodeId: this.identity.id, status: 'active', sequence: payload.sequence };
  }

  rotate(newIdentity, options = {}) {
    if (!this.records.get(this.identity.id) || this.records.get(this.identity.id).status !== 'active') {
      return { accepted: false, reason: 'identity_not_active' };
    }
    const payload = {
      schemaVersion: 'galnet-identity-rotate-v1',
      oldNodeId: this.identity.id,
      newNodeId: newIdentity && newIdentity.id,
      newPublicKeyPem: newIdentity && newIdentity.publicKeyPem,
      profile: newIdentity && newIdentity.profile,
      ownerKeyFingerprint: this.ownerKeyFingerprint,
      sequence: options.sequence,
      issuedAt: options.issuedAt || new Date().toISOString(),
      expiresAt: options.expiresAt || new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString(),
      nonce: options.nonce,
    };
    if (!newIdentity || newIdentity.id === this.identity.id || !Number.isSafeInteger(payload.sequence) || payload.sequence <= this.ownerSequence || !validNonce(payload.nonce) ||
        !validTimes(payload) || !this._verifyOwner(ROTATE_CONTEXT, payload, options.ownerSignature) ||
        !this._verifyNode(this.identity.publicKeyPem, TRANSITION_CONTEXT, payload, options.oldKeySignature) ||
        !this._verifyNode(newIdentity.publicKeyPem, NODE_PROOF_CONTEXT, payload, options.newKeySignature)) {
      return { accepted: false, reason: 'rotation_proof_invalid' };
    }
    this._append('identity.rotated', {
      payload, ownerSignature: options.ownerSignature,
      oldKeySignature: options.oldKeySignature, newKeySignature: options.newKeySignature,
    });
    this.identity = newIdentity;
    return { accepted: true, previousNodeId: payload.oldNodeId, nodeId: payload.newNodeId, status: 'active' };
  }

  recover(newIdentity, options = {}) {
    const oldRecord = this.records.get(this.identity.id);
    if (!oldRecord || !['active', 'revoked'].includes(oldRecord.status)) {
      return { accepted: false, reason: 'identity_not_recoverable' };
    }
    const payload = {
      schemaVersion: 'galnet-identity-recover-v1',
      oldNodeId: this.identity.id,
      newNodeId: newIdentity && newIdentity.id,
      newPublicKeyPem: newIdentity && newIdentity.publicKeyPem,
      profile: newIdentity && newIdentity.profile,
      ownerKeyFingerprint: this.ownerKeyFingerprint,
      sequence: options.sequence,
      issuedAt: options.issuedAt || new Date().toISOString(),
      expiresAt: options.expiresAt || new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString(),
      nonce: options.nonce,
    };
    if (!newIdentity || newIdentity.id === this.identity.id || !Number.isSafeInteger(payload.sequence) || payload.sequence <= this.ownerSequence || !validNonce(payload.nonce) ||
        !validTimes(payload) || !this._verifyOwner(RECOVER_CONTEXT, payload, options.ownerSignature) ||
        !this._verifyNode(newIdentity.publicKeyPem, NODE_PROOF_CONTEXT, payload, options.newKeySignature)) {
      return { accepted: false, reason: 'recovery_proof_invalid' };
    }
    this._append('identity.recovered', {
      payload, ownerSignature: options.ownerSignature, newKeySignature: options.newKeySignature,
    });
    this.identity = newIdentity;
    return { accepted: true, previousNodeId: payload.oldNodeId, nodeId: payload.newNodeId, status: 'active' };
  }

  revoke(options = {}) {
    const payload = {
      schemaVersion: 'galnet-identity-revoke-v1',
      nodeId: options.nodeId || this.identity.id,
      ownerKeyFingerprint: this.ownerKeyFingerprint,
      sequence: options.sequence,
      reason: typeof options.reason === 'string' ? options.reason.slice(0, 512) : '',
      issuedAt: options.issuedAt || new Date().toISOString(),
      expiresAt: options.expiresAt || new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString(),
      nonce: options.nonce,
    };
    const record = this.records.get(payload.nodeId);
    if (!record || record.status !== 'active' || !payload.reason.trim() ||
        !Number.isSafeInteger(payload.sequence) || payload.sequence <= this.ownerSequence || !validNonce(payload.nonce) ||
        !validTimes(payload) || !this._verifyOwner(REVOKE_CONTEXT, payload, options.ownerSignature)) {
      return { accepted: false, reason: 'revocation_proof_invalid' };
    }
    this._append('identity.revoked', { payload, ownerSignature: options.ownerSignature });
    return { accepted: true, nodeId: payload.nodeId, status: 'revoked', sequence: payload.sequence };
  }

  resolve(nodeId) {
    const record = this.records.get(String(nodeId));
    if (!record) return { found: false, nodeId: String(nodeId), status: 'unknown' };
    if (record.status === 'active' && Date.parse(record.expiresAt) <= Date.now()) {
      return { found: true, nodeId: record.nodeId, status: 'expired', record: clone(record) };
    }
    return { found: true, nodeId: record.nodeId, status: record.status,
      successorNodeId: record.successorNodeId || null, record: clone(record) };
  }

  status() {
    return { nodeId: this.identity.id, status: this.resolve(this.identity.id).status,
      ownerKeyFingerprint: this.ownerKeyFingerprint, sequence: this.sequence,
      ownerSequence: this.ownerSequence, headHash: this.headHash };
  }
}

module.exports = {
  NodeIdentityLifecycle,
  IDENTITY_ENROLL_CONTEXT: ENROLL_CONTEXT,
  IDENTITY_NODE_PROOF_CONTEXT: NODE_PROOF_CONTEXT,
  IDENTITY_ROTATE_CONTEXT: ROTATE_CONTEXT,
  IDENTITY_TRANSITION_CONTEXT: TRANSITION_CONTEXT,
  IDENTITY_RECOVER_CONTEXT: RECOVER_CONTEXT,
  IDENTITY_REVOKE_CONTEXT: REVOKE_CONTEXT,
  identityKeyFingerprint: fingerprint,
  signIdentityLifecyclePayload: signLifecyclePayload,
};

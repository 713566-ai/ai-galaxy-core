'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { canonical } = require('./nodeIdentity');
const { consentKeyFingerprint } = require('./nodeConsentStore');

const REVOKE_CONTEXT = 'galnet-consent-revoke-v1';
const ZERO_HASH = '0'.repeat(64);
const MAX_ENTRIES = 50_000;
const MAX_BYTES = 8 * 1024 * 1024;

function clone(value) { return JSON.parse(JSON.stringify(value)); }
function digest(value) { return crypto.createHash('sha256').update(value).digest('hex'); }
function verify(publicKeyPem, payload, signature) {
  try {
    return crypto.verify(null, Buffer.from(canonical({ context: REVOKE_CONTEXT, payload })),
      crypto.createPublicKey(publicKeyPem), Buffer.from(signature, 'base64'));
  } catch (_) { return false; }
}

class ConsentRevocationLedger {
  constructor(options = {}) {
    if (!options.filePath || typeof options.ownerKeyResolver !== 'function') {
      throw new TypeError('filePath and ownerKeyResolver are required for distributed revocation verification');
    }
    this.filePath = path.resolve(options.filePath);
    this.ownerKeyResolver = options.ownerKeyResolver;
    this.entries = [];
    this.latest = new Map();
    this.conflicts = new Map();
    this.headHash = ZERO_HASH;
    fs.mkdirSync(path.dirname(this.filePath), { recursive: true, mode: 0o700 });
    this._load();
  }

  _verify(revocation) {
    if (!revocation || typeof revocation !== 'object' || Array.isArray(revocation) ||
        revocation.schemaVersion !== 'galnet-consent-revoke-v1' ||
        typeof revocation.nodeId !== 'string' || !/^[a-f0-9]{64}$/.test(revocation.nodeId) ||
        typeof revocation.revocationId !== 'string' || !/^cr-[a-f0-9]{32,64}$/i.test(revocation.revocationId) ||
        typeof revocation.grantId !== 'string' || !/^cg-[a-f0-9]{32,64}$/i.test(revocation.grantId) ||
        !Number.isSafeInteger(revocation.sequence) || revocation.sequence < 1 ||
        typeof revocation.ownerKeyFingerprint !== 'string' ||
        typeof revocation.reason !== 'string' || !revocation.reason.trim() || revocation.reason.length > 512 ||
        typeof revocation.nonce !== 'string' || !/^[a-f0-9]{32,128}$/i.test(revocation.nonce) ||
        !Number.isFinite(Date.parse(revocation.effectiveAt)) ||
        !revocation.signature || revocation.signature.alg !== 'Ed25519' ||
        revocation.signature.context !== REVOKE_CONTEXT || typeof revocation.signature.value !== 'string') {
      return { valid: false, reason: 'revocation_schema_invalid' };
    }
    let ownerKey;
    try { ownerKey = this.ownerKeyResolver(revocation.nodeId); } catch (_) {}
    if (typeof ownerKey !== 'string') return { valid: false, reason: 'owner_key_unavailable' };
    let fingerprint;
    try { fingerprint = consentKeyFingerprint(ownerKey); } catch (_) {}
    if (fingerprint !== revocation.ownerKeyFingerprint) {
      return { valid: false, reason: 'owner_key_binding_mismatch' };
    }
    const { signature, ...payload } = revocation;
    if (!verify(ownerKey, payload, signature.value)) {
      return { valid: false, reason: 'owner_signature_invalid' };
    }
    return { valid: true };
  }

  _append(type, data) {
    if (this.entries.length >= MAX_ENTRIES) throw new Error('revocation ledger entry limit reached');
    const body = {
      sequence: this.entries.length + 1,
      type, at: Date.now(), data: clone(data), previousHash: this.headHash,
    };
    const entry = { ...body, entryHash: digest(this.headHash + canonical(body)) };
    const next = [...this.entries, entry];
    const document = JSON.stringify({ version: 1, sequence: entry.sequence,
      headHash: entry.entryHash, entries: next }, null, 2);
    if (Buffer.byteLength(document, 'utf8') > MAX_BYTES) throw new Error('revocation ledger size limit reached');
    const temporary = this.filePath + '.' + process.pid + '.' + crypto.randomBytes(6).toString('hex') + '.tmp';
    const fd = fs.openSync(temporary, 'wx', 0o600);
    try { fs.writeFileSync(fd, document, 'utf8'); fs.fsyncSync(fd); }
    finally { fs.closeSync(fd); }
    try { fs.renameSync(temporary, this.filePath); }
    catch (error) { try { fs.unlinkSync(temporary); } catch (_) {} throw error; }
    try { fs.chmodSync(this.filePath, 0o600); } catch (_) {}
    this.entries = next;
    this.headHash = entry.entryHash;
    return clone(entry);
  }

  _apply(entry, persist = false) {
    const revocation = entry.data;
    if (entry.type === 'revocation.accepted') {
      const verified = this._verify(revocation);
      if (!verified.valid) throw new Error('persisted revocation signature invalid: ' + verified.reason);
      const current = this.latest.get(revocation.nodeId);
      if (current && revocation.sequence <= current.sequence) throw new Error('revocation owner sequence is not monotonic');
      this.latest.set(revocation.nodeId, clone(revocation));
    } else if (entry.type === 'revocation.conflict') {
      const current = this.latest.get(revocation.nodeId);
      if (!current || current.sequence !== revocation.sequence ||
          !Array.isArray(revocation.revocationIds) || revocation.revocationIds.length < 2 ||
          !revocation.revocationIds.includes(current.revocationId)) {
        throw new Error('revocation conflict has no matching accepted sequence');
      }
      if (revocation.candidate) {
        const verified = this._verify(revocation.candidate);
        if (!verified.valid || revocation.candidate.nodeId !== revocation.nodeId ||
            revocation.candidate.sequence !== revocation.sequence ||
            !revocation.revocationIds.includes(revocation.candidate.revocationId)) {
          throw new Error('persisted revocation conflict candidate is invalid');
        }
      }
      this.conflicts.set(revocation.nodeId, new Set(revocation.revocationIds));
    } else {
      throw new Error('unknown revocation ledger event');
    }
  }

  _load() {
    if (!fs.existsSync(this.filePath)) return;
    const stat = fs.lstatSync(this.filePath);
    if (!stat.isFile() || stat.isSymbolicLink() || stat.size > MAX_BYTES) {
      throw new Error('revocation ledger must be a bounded regular file');
    }
    const doc = JSON.parse(fs.readFileSync(this.filePath, 'utf8'));
    if (!doc || doc.version !== 1 || !Array.isArray(doc.entries) || doc.entries.length > MAX_ENTRIES) {
      throw new Error('invalid revocation ledger document');
    }
    let previousHash = ZERO_HASH;
    for (let i = 0; i < doc.entries.length; i++) {
      const entry = doc.entries[i];
      if (!entry || entry.sequence !== i + 1 || entry.previousHash !== previousHash) {
        throw new Error('revocation ledger chain sequence/link mismatch');
      }
      const { entryHash, ...body } = entry;
      if (entryHash !== digest(previousHash + canonical(body))) throw new Error('revocation ledger hash mismatch');
      this._apply(entry);
      previousHash = entryHash;
    }
    if (doc.sequence !== doc.entries.length || doc.headHash !== previousHash) {
      throw new Error('revocation ledger head mismatch');
    }
    this.entries = doc.entries;
    this.headHash = previousHash;
  }

  accept(revocation) {
    const verified = this._verify(revocation);
    if (!verified.valid) return { accepted: false, reason: verified.reason };
    const current = this.latest.get(revocation.nodeId);
    if (current && revocation.sequence < current.sequence) {
      return { accepted: false, reason: 'stale_owner_sequence' };
    }
    if (current && revocation.sequence === current.sequence) {
      if (current.revocationId === revocation.revocationId) {
        return { accepted: true, duplicate: true, status: this.status(revocation.nodeId) };
      }
      const ids = new Set([current.revocationId, revocation.revocationId,
        ...(this.conflicts.get(revocation.nodeId) || [])]);
      if (!this.conflicts.has(revocation.nodeId) ||
          !this.conflicts.get(revocation.nodeId).has(revocation.revocationId)) {
        this._append('revocation.conflict', {
          nodeId: revocation.nodeId, sequence: revocation.sequence,
          revocationIds: [...ids].sort(), candidate: clone(revocation),
        });
        this.conflicts.set(revocation.nodeId, ids);
      }
      return { accepted: false, reason: 'owner_sequence_conflict', status: 'conflicted' };
    }
    this._append('revocation.accepted', revocation);
    this.latest.set(revocation.nodeId, clone(revocation));
    return { accepted: true, duplicate: false, status: 'revoked' };
  }

  isRevoked(nodeId) { return this.latest.has(String(nodeId)); }
  isConflicted(nodeId) { return this.conflicts.has(String(nodeId)); }
  status(nodeId) {
    const id = String(nodeId);
    if (this.conflicts.has(id)) return { nodeId: id, status: 'conflicted',
      sequence: this.latest.get(id)?.sequence || null,
      revocationIds: [...this.conflicts.get(id)].sort() };
    const revocation = this.latest.get(id);
    return revocation ? { nodeId: id, status: 'revoked', sequence: revocation.sequence,
      revocationId: revocation.revocationId } : { nodeId: id, status: 'unknown' };
  }
  exportEntries(afterSequence = 0) {
    if (!Number.isSafeInteger(afterSequence) || afterSequence < 0) throw new TypeError('afterSequence must be non-negative');
    return this.entries.slice(afterSequence).map(clone);
  }

  exportSyncPage(afterSequence = 0, limit = 12) {
    if (!Number.isSafeInteger(afterSequence) || afterSequence < 0 ||
        !Number.isSafeInteger(limit) || limit < 1 || limit > 32) {
      throw new TypeError('invalid revocation sync cursor or page limit');
    }
    const page = this.entries.slice(afterSequence, afterSequence + limit);
    const records = [];
    for (const entry of page) {
      if (entry.type === 'revocation.accepted') {
        records.push({ type: 'revocation', revocation: clone(entry.data) });
      } else if (entry.type === 'revocation.conflict' && entry.data.candidate) {
        records.push({ type: 'conflict', revocation: clone(entry.data.candidate) });
      }
    }
    return {
      cursor: afterSequence,
      nextCursor: afterSequence + page.length,
      done: afterSequence + page.length >= this.entries.length,
      records,
    };
  }
  health() { return { entries: this.entries.length, headHash: this.headHash,
    revokedNodes: this.latest.size, conflictedNodes: this.conflicts.size }; }
}

module.exports = { ConsentRevocationLedger, CONSENT_REVOCATION_CONTEXT: REVOKE_CONTEXT };

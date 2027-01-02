'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { canonical } = require('./nodeIdentity');

const GRANT_CONTEXT = 'galnet-consent-grant-v1';
const REVOKE_CONTEXT = 'galnet-consent-revoke-v1';
const MAX_GRANT_TTL_MS = 30 * 24 * 60 * 60 * 1000;
const MAX_ENTRIES = 100_000;
const MAX_STORE_BYTES = 16 * 1024 * 1024;

function fingerprint(publicKeyPem) {
  const key = publicKeyPem && publicKeyPem.type === 'public'
    ? publicKeyPem : crypto.createPublicKey(publicKeyPem);
  return 'sha256:' + crypto.createHash('sha256')
    .update(key.export({ type: 'spki', format: 'der' })).digest('hex');
}
function digest(value) {
  return crypto.createHash('sha256').update(value).digest('hex');
}
function signPayload(privateKey, context, payload) {
  return crypto.sign(null, Buffer.from(canonical({ context, payload })), privateKey).toString('base64');
}
function verifyPayload(publicKeyPem, context, payload, signature) {
  try {
    return crypto.verify(null, Buffer.from(canonical({ context, payload })),
      crypto.createPublicKey(publicKeyPem), Buffer.from(signature, 'base64'));
  } catch (_) { return false; }
}
function plainObject(value) {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value));
}
function clone(value) { return JSON.parse(JSON.stringify(value)); }
function validNonce(value) {
  return typeof value === 'string' && /^[a-f0-9]{32,128}$/i.test(value);
}
function validDutyWindow(window) {
  if (window === undefined || window === null) return true;
  if (!plainObject(window) || typeof window.timezone !== 'string' ||
      typeof window.hours !== 'string' || !/^([01]\d|2[0-3]):[0-5]\d-(?:([01]\d|2[0-3]):[0-5]\d|24:00)$/.test(window.hours)) return false;
  try {
    new Intl.DateTimeFormat('en-GB', { timeZone: window.timezone }).format(new Date());
    return true;
  } catch (_) { return false; }
}
function withinDutyWindow(window, now) {
  if (!validDutyWindow(window)) return false;
  if (window === undefined || window === null) return true;
  try {
    const parts = new Intl.DateTimeFormat('en-GB', {
      timeZone: window.timezone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
    }).formatToParts(new Date(now));
    const hour = Number(parts.find((part) => part.type === 'hour')?.value);
    const minute = Number(parts.find((part) => part.type === 'minute')?.value);
    if (!Number.isInteger(hour) || !Number.isInteger(minute)) return false;
    const [startText, endText] = window.hours.split('-');
    const toMinutes = (value) => value === '24:00' ? 1440 :
      Number(value.slice(0, 2)) * 60 + Number(value.slice(3, 5));
    const start = toMinutes(startText);
    const end = toMinutes(endText);
    const current = hour * 60 + minute;
    return start === end ? false : start < end
      ? current >= start && current < end
      : current >= start || current < end;
  } catch (_) { return false; }
}

class NodeConsentStore {
  constructor(options = {}) {
    if (!options.filePath || typeof options.nodeId !== 'string' || !/^[a-f0-9]{64}$/.test(options.nodeId)) {
      throw new TypeError('filePath and a valid nodeId are required');
    }
    this.filePath = path.resolve(options.filePath);
    this.nodeId = options.nodeId;
    this.ownerPublicKeyPem = typeof options.ownerPublicKeyPem === 'string' ? options.ownerPublicKeyPem : null;
    this.identityLifecycle = options.identityLifecycle || null;
    this.ownerKeyFingerprint = this.ownerPublicKeyPem ? fingerprint(this.ownerPublicKeyPem) : null;
    if (this.identityLifecycle && (!this.ownerKeyFingerprint ||
        this.identityLifecycle.ownerKeyFingerprint !== this.ownerKeyFingerprint)) {
      throw new Error('consent owner key does not match node identity lifecycle owner binding');
    }
    this.entries = [];
    this.grants = new Map();
    this.revoked = new Set();
    this.sequence = 0;
    this.ownerSequence = 0;
    this.headHash = '0'.repeat(64);
    fs.mkdirSync(path.dirname(this.filePath), { recursive: true, mode: 0o700 });
    this._load();
  }

  _load() {
    if (!fs.existsSync(this.filePath)) return;
    const stat = fs.lstatSync(this.filePath);
    if (!stat.isFile() || stat.isSymbolicLink() || stat.size > MAX_STORE_BYTES) {
      throw new Error('consent store must be a bounded regular file');
    }
    const document = JSON.parse(fs.readFileSync(this.filePath, 'utf8'));
    if (!document || document.version !== 1 || document.nodeId !== this.nodeId ||
        !Array.isArray(document.entries) || document.entries.length > MAX_ENTRIES) {
      throw new Error('invalid consent store document');
    }
    let previousHash = '0'.repeat(64);
    let previousSequence = 0;
    for (const raw of document.entries) {
      if (!plainObject(raw) || raw.sequence !== previousSequence + 1 ||
          raw.previousHash !== previousHash || typeof raw.entryHash !== 'string') {
        throw new Error('consent audit chain sequence/link mismatch');
      }
      const { entryHash, ...body } = raw;
      const expected = digest(previousHash + canonical(body));
      if (entryHash !== expected) throw new Error('consent audit chain hash mismatch');
      this._replayEntry(raw);
      previousHash = entryHash;
      previousSequence = raw.sequence;
    }
    if (document.sequence !== previousSequence || document.headHash !== previousHash) {
      throw new Error('consent store head does not match audit chain');
    }
    this.entries = document.entries;
    this.sequence = previousSequence;
    this.headHash = previousHash;
  }

  _replayEntry(entry) {
    const data = entry.data;
    if (!plainObject(data)) throw new Error('invalid consent audit entry data');
    if (entry.type === 'grant.accepted') {
      if (!Number.isSafeInteger(data.sequence) || data.sequence <= this.ownerSequence ||
          (this.ownerPublicKeyPem && !this._verifyGrant(data))) throw new Error('persisted consent grant sequence/signature is invalid');
      this.ownerSequence = data.sequence;
      this.grants.set(data.grantId, data);
    } else if (entry.type === 'grant.revoked') {
      if (!Number.isSafeInteger(data.sequence) || data.sequence <= this.ownerSequence ||
          (this.ownerPublicKeyPem && !this._verifyRevocation(data))) throw new Error('persisted consent revocation sequence/signature is invalid');
      this.ownerSequence = data.sequence;
      this.revoked.add(data.grantId);
    }
  }

  _append(type, data) {
    if (this.entries.length >= MAX_ENTRIES) throw new Error('consent audit entry limit reached');
    const body = {
      sequence: this.sequence + 1,
      type,
      nodeId: this.nodeId,
      at: Date.now(),
      data: clone(data),
      previousHash: this.headHash,
    };
    const entry = { ...body, entryHash: digest(this.headHash + canonical(body)) };
    const nextEntries = [...this.entries, entry];
    const document = JSON.stringify({
      version: 1, nodeId: this.nodeId, sequence: entry.sequence,
      headHash: entry.entryHash, entries: nextEntries,
    }, null, 2);
    if (Buffer.byteLength(document, 'utf8') > MAX_STORE_BYTES) throw new Error('consent store size limit reached');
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
    this.entries = nextEntries;
    this.sequence = entry.sequence;
    this.headHash = entry.entryHash;
    return { ...entry };
  }

  _nodeIdentityActive() {
    if (!this.identityLifecycle) return true;
    if (typeof this.identityLifecycle.resolve !== 'function') return false;
    return this.identityLifecycle.resolve(this.nodeId).status === 'active';
  }

  _verifyGrant(grant) {
    if (!this.ownerPublicKeyPem || !plainObject(grant) || grant.schemaVersion !== 'galnet-consent-grant-v1' ||
        grant.nodeId !== this.nodeId || grant.ownerKeyFingerprint !== this.ownerKeyFingerprint ||
        !plainObject(grant.signature) || grant.signature.alg !== 'Ed25519' ||
        grant.signature.context !== GRANT_CONTEXT || typeof grant.signature.value !== 'string') return false;
    const { signature, ...payload } = grant;
    return verifyPayload(this.ownerPublicKeyPem, GRANT_CONTEXT, payload, signature.value);
  }

  _verifyRevocation(revocation) {
    if (!this.ownerPublicKeyPem || !plainObject(revocation) ||
        revocation.schemaVersion !== 'galnet-consent-revoke-v1' ||
        revocation.nodeId !== this.nodeId || revocation.ownerKeyFingerprint !== this.ownerKeyFingerprint ||
        !plainObject(revocation.signature) || revocation.signature.alg !== 'Ed25519' ||
        revocation.signature.context !== REVOKE_CONTEXT || typeof revocation.signature.value !== 'string') return false;
    const { signature, ...payload } = revocation;
    return verifyPayload(this.ownerPublicKeyPem, REVOKE_CONTEXT, payload, signature.value);
  }

  applyGrant(grant) {
    if (!this._nodeIdentityActive()) return { accepted: false, reason: 'node_identity_not_active' };
    if (!this._verifyGrant(grant)) return { accepted: false, reason: 'owner_signature_or_binding_invalid' };
    if (typeof grant.grantId !== 'string' || !/^cg-[a-f0-9]{32,64}$/i.test(grant.grantId) ||
        !Number.isSafeInteger(grant.sequence) || grant.sequence <= this.ownerSequence ||
        !Array.isArray(grant.roles) || grant.roles.length < 1 || grant.roles.length > 32 ||
        !validNonce(grant.nonce) || typeof grant.policyVersion !== 'string' ||
        typeof grant.validFrom !== 'string' || typeof grant.expiresAt !== 'string') {
      return { accepted: false, reason: 'grant_schema_invalid' };
    }
    const validFrom = Date.parse(grant.validFrom);
    const expiresAt = Date.parse(grant.expiresAt);
    if (!Number.isFinite(validFrom) || !Number.isFinite(expiresAt) ||
        validFrom > Date.now() + 30_000 || expiresAt <= Date.now() ||
        expiresAt <= validFrom || expiresAt - validFrom > MAX_GRANT_TTL_MS) {
      return { accepted: false, reason: 'grant_time_invalid' };
    }
    if (this.grants.has(grant.grantId) || this.revoked.has(grant.grantId)) {
      return { accepted: false, reason: 'grant_id_replay' };
    }
    for (const role of grant.roles) {
      if (!plainObject(role) || typeof role.role !== 'string' || !role.role.trim() ||
          !['p2p/mesh', 'vpn', 'onion'].includes(role.mode) ||
          (role.allowedDestinations !== undefined && (!Array.isArray(role.allowedDestinations) ||
            role.allowedDestinations.some((item) => typeof item !== 'string' || !item.trim()))) ||
          (role.allowedSegments !== undefined && (!Array.isArray(role.allowedSegments) ||
            role.allowedSegments.some((item) => typeof item !== 'string' || !item.trim()))) ||
          !Array.isArray(role.dataClasses) || role.dataClasses.length < 1 ||
          role.dataClasses.some((item) => typeof item !== 'string' || !item.trim()) ||
          (role.role === 'mesh-relay' && (!Array.isArray(role.allowedDestinations) ||
            role.allowedDestinations.length < 1)) ||
          (role.role === 'onion-relay' && (!Array.isArray(role.allowedDestinations) ||
            role.allowedDestinations.length < 1)) ||
          (role.role === 'vpn-gateway' && (!Array.isArray(role.allowedDestinations) ||
            role.allowedDestinations.length < 1)) ||
          (role.role === 'vpn-gateway' && (!Array.isArray(role.allowedSegments) ||
            role.allowedSegments.length < 1 || typeof role.egressPolicy !== 'string')) ||
          (role.egressPolicy !== undefined && (typeof role.egressPolicy !== 'string' || role.egressPolicy.length > 128)) ||
          (role.dutyWindow !== undefined && !validDutyWindow(role.dutyWindow)) ||
          (role.quotas !== undefined && !plainObject(role.quotas))) {
        return { accepted: false, reason: 'role_scope_invalid' };
      }
    }
    const acceptedGrant = clone(grant);
    this._append('grant.accepted', acceptedGrant);
    this.ownerSequence = acceptedGrant.sequence;
    this.grants.set(acceptedGrant.grantId, acceptedGrant);
    return { accepted: true, grantId: grant.grantId, sequence: grant.sequence };
  }

  revoke(revocation) {
    if (!this._verifyRevocation(revocation)) return { accepted: false, reason: 'owner_signature_or_binding_invalid' };
    if (typeof revocation.revocationId !== 'string' || !/^cr-[a-f0-9]{32,64}$/i.test(revocation.revocationId) ||
        typeof revocation.grantId !== 'string' || !this.grants.has(revocation.grantId) ||
        !Number.isSafeInteger(revocation.sequence) || revocation.sequence <= this.ownerSequence ||
        !validNonce(revocation.nonce) || typeof revocation.reason !== 'string' ||
        !revocation.reason.trim() || !Number.isFinite(Date.parse(revocation.effectiveAt))) {
      return { accepted: false, reason: 'revocation_schema_invalid' };
    }
    const acceptedRevocation = clone(revocation);
    this._append('grant.revoked', acceptedRevocation);
    this.ownerSequence = acceptedRevocation.sequence;
    this.revoked.add(acceptedRevocation.grantId);
    return { accepted: true, grantId: revocation.grantId, sequence: revocation.sequence };
  }

  authorize(request = {}) {
    const deny = (reason) => {
      this._append('admission.denied', {
        role: request.role || null, mode: request.mode || null,
        destination: request.destination || null, dataClass: request.dataClass || null, reason,
      });
      return { allowed: false, reason };
    };
    if (!this.ownerPublicKeyPem) return deny('owner_key_not_bound');
    if (!this._nodeIdentityActive()) return deny('node_identity_not_active');
    if (typeof request.role !== 'string' || typeof request.mode !== 'string') return deny('request_schema_invalid');
    const now = Number.isSafeInteger(request.now) ? request.now : Date.now();
    for (const grant of this.grants.values()) {
      if (this.revoked.has(grant.grantId)) continue;
      const validFrom = Date.parse(grant.validFrom);
      const expiresAt = Date.parse(grant.expiresAt);
      if (now < validFrom || now >= expiresAt) continue;
      const role = grant.roles.find((item) => item.role === request.role && item.mode === request.mode);
      if (!role) continue;
      if (Array.isArray(role.allowedDestinations) &&
          !role.allowedDestinations.includes(request.destination)) continue;
      if (Array.isArray(role.allowedSegments) &&
          !role.allowedSegments.includes(request.segment)) continue;
      if (role.egressPolicy === 'deny-all-except-declared-segments' &&
          (!Array.isArray(role.allowedSegments) || !role.allowedSegments.includes(request.segment))) continue;
      if (Array.isArray(role.dataClasses) && !role.dataClasses.includes(request.dataClass)) continue;
      if (!withinDutyWindow(role.dutyWindow, now)) continue;
      if (role.quotas) {
        const usage = request.usage;
        if (!plainObject(usage)) return deny('quota_usage_unavailable');
        if (Number.isFinite(role.quotas.maxSessions) &&
            (!Number.isFinite(usage.activeSessions) || usage.activeSessions >= role.quotas.maxSessions)) continue;
        if (Number.isFinite(role.quotas.maxBandwidthBps) &&
            (!Number.isFinite(usage.bandwidthBps) || usage.bandwidthBps > role.quotas.maxBandwidthBps)) continue;
        if (Number.isFinite(role.quotas.maxBytesPerDay) &&
            (!Number.isFinite(usage.bytesToday) || usage.bytesToday > role.quotas.maxBytesPerDay)) continue;
      }
      this._append('admission.allowed', {
        grantId: grant.grantId, role: request.role, mode: request.mode,
        destination: request.destination || null, dataClass: request.dataClass || null,
      });
      return { allowed: true, grantId: grant.grantId, expiresAt: grant.expiresAt };
    }
    return deny('no_matching_valid_grant');
  }

  hasValidRole(roleName, mode, now = Date.now()) {
    if (!this.ownerPublicKeyPem || !this._nodeIdentityActive() ||
        typeof roleName !== 'string' || typeof mode !== 'string') return false;
    for (const grant of this.grants.values()) {
      if (this.revoked.has(grant.grantId)) continue;
      if (now < Date.parse(grant.validFrom) || now >= Date.parse(grant.expiresAt)) continue;
      if (grant.roles.some((role) => role.role === roleName && role.mode === mode &&
          withinDutyWindow(role.dutyWindow, now))) return true;
    }
    return false;
  }

  listGrants() {
    return [...this.grants.values()].map((grant) => clone({
      ...grant, revoked: this.revoked.has(grant.grantId),
    })).sort((a, b) => a.sequence - b.sequence);
  }

  status() {
    return {
      nodeId: this.nodeId,
      ownerBound: Boolean(this.ownerPublicKeyPem),
      grantCount: this.grants.size,
      revokedCount: this.revoked.size,
      sequence: this.sequence,
      ownerSequence: this.ownerSequence,
      headHash: this.headHash,
    };
  }

  close() {}
}

module.exports = {
  NodeConsentStore,
  CONSENT_GRANT_CONTEXT: GRANT_CONTEXT,
  CONSENT_REVOKE_CONTEXT: REVOKE_CONTEXT,
  consentKeyFingerprint: fingerprint,
  signConsentPayload: signPayload,
};

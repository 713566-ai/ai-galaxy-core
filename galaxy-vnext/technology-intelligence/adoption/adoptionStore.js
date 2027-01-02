'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { validateAdoptionRecord } = require('./adoptionSchema');

const STORE_VERSION = 2;
const HARD_MAX_ADOPTIONS = 5000;
const MAX_AUDIT_ENTRIES = 500;
const MAX_STORE_BYTES = 16 * 1024 * 1024;

function digest(value) {
  return crypto.createHash('sha256').update(value).digest('hex');
}

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

class AdoptionStore {
  constructor(storePath, maxAdoptions = 200, options = {}) {
    if (typeof storePath !== 'string' || !path.isAbsolute(storePath)) {
      throw new TypeError('adoption store path must be absolute');
    }
    this.storePath = path.resolve(storePath);
    this.maxAdoptions = Math.max(1, Math.min(HARD_MAX_ADOPTIONS, Number(maxAdoptions) || 200));
    this.fs = options.fs || fs;
    this._adoptions = new Map();
    this._approvalAudit = [];
    this._lastPersistedAdoptions = new Map();
    this._lastPersistedAudit = [];
    this._corruptedCount = 0;
    this._loaded = false;
    this._integrityStatus = 'not_loaded';
  }

  _cloneMap(source) {
    return new Map(Array.from(source, ([id, rec]) => [id, clone(rec)]));
  }

  _ensureLoaded() {
    if (!this._loaded) this.load();
  }

  _isValidAuditEntry(entry) {
    return Boolean(entry && typeof entry === 'object' && !Array.isArray(entry) &&
      typeof entry.at === 'string' && Number.isFinite(Date.parse(entry.at)) &&
      typeof entry.action === 'string' && entry.action.length > 0 &&
      typeof entry.adoptionId === 'string' && entry.adoptionId.length > 0);
  }

  load() {
    this._adoptions.clear();
    this._approvalAudit = [];
    this._lastPersistedAdoptions.clear();
    this._lastPersistedAudit = [];
    this._corruptedCount = 0;

    if (!this.fs.existsSync(this.storePath)) {
      this._loaded = true;
      this._integrityStatus = 'empty';
      return { loaded: 0, corrupted: 0 };
    }

    let parsed;
    try {
      const { O_RDONLY, O_NONBLOCK } = this.fs.constants;
      const fd = this.fs.openSync(this.storePath, O_RDONLY | O_NONBLOCK);
      let raw;
      try {
        if (!this.fs.fstatSync(fd).isFile()) throw new Error('adoption_store_not_regular_file');
        const size = this.fs.fstatSync(fd).size;
        if (size > MAX_STORE_BYTES) throw new Error('adoption_store_too_large');
        raw = this.fs.readFileSync(fd, 'utf8');
      } finally {
        this.fs.closeSync(fd);
      }
      parsed = JSON.parse(raw);
    } catch (_) {
      this._corruptedCount = 1;
      this._loaded = true;
      this._integrityStatus = 'corrupt';
      return { loaded: 0, corrupted: this._corruptedCount };
    }

    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed) ||
        ![1, STORE_VERSION].includes(parsed.version) ||
        !Array.isArray(parsed.adoptions) || !Array.isArray(parsed.approvalAudit)) {
      this._corruptedCount = 1;
      this._loaded = true;
      this._integrityStatus = 'corrupt';
      return { loaded: 0, corrupted: this._corruptedCount };
    }

    if (parsed.version === STORE_VERSION) {
      const expected = digest(JSON.stringify({
        adoptions: parsed.adoptions,
        approvalAudit: parsed.approvalAudit,
      }));
      if (typeof parsed.integrityDigest !== 'string' || expected !== parsed.integrityDigest) {
        this._corruptedCount = 1;
        this._loaded = true;
        this._integrityStatus = 'corrupt';
        return { loaded: 0, corrupted: this._corruptedCount };
      }
    }

    for (const rec of parsed.adoptions) {
      if (!validateAdoptionRecord(rec).valid || this._adoptions.has(rec.adoptionId)) {
        this._corruptedCount += 1;
        continue;
      }
      this._adoptions.set(rec.adoptionId, clone(rec));
    }

    for (const entry of parsed.approvalAudit.slice(-MAX_AUDIT_ENTRIES)) {
      if (!this._isValidAuditEntry(entry)) {
        this._corruptedCount += 1;
        continue;
      }
      this._approvalAudit.push(clone(entry));
    }

    this._enforceLimit();
    this._lastPersistedAdoptions = this._cloneMap(this._adoptions);
    this._lastPersistedAudit = clone(this._approvalAudit);
    this._integrityStatus = this._corruptedCount > 0
      ? 'verified_with_invalid_records'
      : (parsed.version === 1 ? 'verified_legacy' : 'verified');
    this._loaded = true;
    return { loaded: this._adoptions.size, corrupted: this._corruptedCount };
  }

  _enforceLimit() {
    if (this._adoptions.size <= this.maxAdoptions) return;
    const keep = Array.from(this._adoptions.values())
      .sort((a, b) =>
        (Date.parse(b.updatedAt || '') || 0) - (Date.parse(a.updatedAt || '') || 0) ||
        a.adoptionId.localeCompare(b.adoptionId))
      .slice(0, this.maxAdoptions);
    this._adoptions.clear();
    for (const rec of keep) this._adoptions.set(rec.adoptionId, rec);
  }

  get(id) {
    this._ensureLoaded();
    const rec = this._adoptions.get(String(id || ''));
    return rec ? clone(rec) : null;
  }

  set(rec) {
    this._ensureLoaded();
    if (!validateAdoptionRecord(rec).valid) return false;
    this._adoptions.set(rec.adoptionId, clone(rec));
    this._enforceLimit();
    return true;
  }

  appendAudit(entry) {
    this._ensureLoaded();
    if (!this._isValidAuditEntry(entry)) return false;
    this._approvalAudit.push(clone(entry));
    if (this._approvalAudit.length > MAX_AUDIT_ENTRIES) {
      this._approvalAudit = this._approvalAudit.slice(-MAX_AUDIT_ENTRIES);
    }
    return true;
  }

  getAuditLog() {
    this._ensureLoaded();
    return clone(this._approvalAudit);
  }

  list(options = {}) {
    this._ensureLoaded();
    let out = Array.from(this._adoptions.values());
    if (options.status) out = out.filter((a) => a.status === options.status);
    if (options.proposalId) out = out.filter((a) => a.proposalId === options.proposalId);
    out.sort((a, b) => a.adoptionId.localeCompare(b.adoptionId));
    const limit = Number.isFinite(Number(options.limit)) && Number(options.limit) > 0
      ? Math.min(this.maxAdoptions, Math.floor(Number(options.limit)))
      : out.length;
    return out.slice(0, limit).map(clone);
  }

  save() {
    this._ensureLoaded();
    const dir = path.dirname(this.storePath);
    const temporary = this.storePath + '.' + process.pid + '.' +
      crypto.randomBytes(8).toString('hex') + '.tmp';
    let fd;
    let renamed = false;
    try {
      this.fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
      const adoptions = Array.from(this._adoptions.values())
        .sort((a, b) => a.adoptionId.localeCompare(b.adoptionId));
      const approvalAudit = this._approvalAudit.slice(-MAX_AUDIT_ENTRIES);
      const document = {
        version: STORE_VERSION,
        updatedAt: new Date().toISOString(),
        integrityDigest: digest(JSON.stringify({ adoptions, approvalAudit })),
        adoptions,
        approvalAudit,
      };
      const payload = JSON.stringify(document, null, 2);
      if (Buffer.byteLength(payload, 'utf8') > MAX_STORE_BYTES) {
        throw new RangeError('adoption store payload exceeds ' + MAX_STORE_BYTES + ' bytes');
      }

      fd = this.fs.openSync(temporary, 'wx', 0o600);
      this.fs.writeFileSync(fd, payload, 'utf8');
      this.fs.fsyncSync(fd);
      this.fs.closeSync(fd);
      fd = undefined;
      this.fs.renameSync(temporary, this.storePath);
      renamed = true;
      const dirFd = this.fs.openSync(dir, 'r');
      try {
        this.fs.fsyncSync(dirFd);
      } finally {
        this.fs.closeSync(dirFd);
      }
      this._lastPersistedAdoptions = this._cloneMap(this._adoptions);
      this._lastPersistedAudit = clone(this._approvalAudit);
      this._integrityStatus = 'verified';
    } catch (error) {
      if (fd !== undefined) {
        try { this.fs.closeSync(fd); } catch (_) {}
      }
      try { this.fs.unlinkSync(temporary); } catch (_) {}
      if (renamed) {
        this._lastPersistedAdoptions = this._cloneMap(this._adoptions);
        this._lastPersistedAudit = clone(this._approvalAudit);
        this._integrityStatus = 'durability_unconfirmed';
      } else {
        this._adoptions = this._cloneMap(this._lastPersistedAdoptions);
        this._approvalAudit = clone(this._lastPersistedAudit);
      }
      throw error;
    }
  }

  stats() {
    this._ensureLoaded();
    return {
      storePath: this.storePath,
      totalAdoptions: this._adoptions.size,
      maxAdoptions: this.maxAdoptions,
      auditEntries: this._approvalAudit.length,
      corruptedSkipped: this._corruptedCount,
      integrityStatus: this._integrityStatus,
    };
  }
}

module.exports = {
  AdoptionStore,
  STORE_VERSION,
  HARD_MAX_ADOPTIONS,
  MAX_AUDIT_ENTRIES,
  MAX_STORE_BYTES,
};

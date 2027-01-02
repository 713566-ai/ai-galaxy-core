'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { validateKnowledgeRecord } = require('./knowledgeSchema');

const STORE_VERSION = 2;
const HARD_MAX_ENTRIES = 5000;
const MAX_STORE_BYTES = 32 * 1024 * 1024;

function digest(value) {
  return crypto.createHash('sha256').update(value).digest('hex');
}

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

class KnowledgeStore {
  constructor(storePath, maxEntries = 500, index = null, options = {}) {
    if (typeof storePath !== 'string' || !path.isAbsolute(storePath)) {
      throw new TypeError('Knowledge Store path must be absolute');
    }
    this.storePath = path.resolve(storePath);
    this.maxEntries = Math.max(1, Math.min(HARD_MAX_ENTRIES, Number(maxEntries) || 500));
    this._records = new Map();
    this._lastPersistedRecords = new Map();
    this._corruptedCount = 0;
    this._loaded = false;
    this._index = index;
    this.fs = options.fs || fs;
    this._integrityStatus = 'not_loaded';
  }

  _cloneMap(source) {
    return new Map(Array.from(source, ([id, record]) => [id, clone(record)]));
  }

  _ensureLoaded() {
    if (!this._loaded) this.load();
  }

  load() {
    this._records.clear();
    this._lastPersistedRecords.clear();
    this._corruptedCount = 0;
    if (!this.fs.existsSync(this.storePath)) {
      this._loaded = true;
      this._integrityStatus = 'empty';
      if (this._index) this._index.rebuild(this._records);
      return { loaded: 0, corrupted: 0 };
    }

    let parsed;
    try {
      const { O_RDONLY, O_NONBLOCK } = this.fs.constants;
      const fd = this.fs.openSync(this.storePath, O_RDONLY | O_NONBLOCK);
      let raw;
      try {
        if (!this.fs.fstatSync(fd).isFile()) throw new Error('knowledge_store_not_regular_file');
        const size = this.fs.fstatSync(fd).size;
        if (size > MAX_STORE_BYTES) throw new Error('knowledge_store_too_large');
        raw = this.fs.readFileSync(fd, 'utf8');
      } finally {
        this.fs.closeSync(fd);
      }
      parsed = JSON.parse(raw);
    } catch (_) {
      this._corruptedCount = 1;
      this._loaded = true;
      this._integrityStatus = 'corrupt';
      if (this._index) this._index.rebuild(this._records);
      return { loaded: 0, corrupted: this._corruptedCount };
    }

    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed) ||
        ![1, STORE_VERSION].includes(parsed.version) || !Array.isArray(parsed.records)) {
      this._corruptedCount = 1;
      this._loaded = true;
      this._integrityStatus = 'corrupt';
      if (this._index) this._index.rebuild(this._records);
      return { loaded: 0, corrupted: this._corruptedCount };
    }

    if (parsed.version === STORE_VERSION) {
      if (typeof parsed.integrityDigest !== 'string' ||
          digest(JSON.stringify(parsed.records)) !== parsed.integrityDigest) {
        this._corruptedCount = 1;
        this._loaded = true;
        this._integrityStatus = 'corrupt';
        if (this._index) this._index.rebuild(this._records);
        return { loaded: 0, corrupted: this._corruptedCount };
      }
    }

    for (const rec of parsed.records) {
      const check = validateKnowledgeRecord(rec);
      if (!check.valid || this._records.has(rec.id)) {
        this._corruptedCount += 1;
        continue;
      }
      this._records.set(rec.id, clone(rec));
    }

    this._enforceLimit();
    this._lastPersistedRecords = this._cloneMap(this._records);
    this._loaded = true;
    this._integrityStatus = this._corruptedCount > 0
      ? 'verified_with_invalid_records'
      : (parsed.version === 1 ? 'verified_legacy' : 'verified');
    if (this._index) this._index.rebuild(this._records);
    return { loaded: this._records.size, corrupted: this._corruptedCount };
  }

  _enforceLimit() {
    if (this._records.size <= this.maxEntries) return;
    const sorted = Array.from(this._records.values()).sort((a, b) => {
      const ta = Date.parse(a.updatedAt || '') || 0;
      const tb = Date.parse(b.updatedAt || '') || 0;
      return (tb - ta) || a.id.localeCompare(b.id);
    });
    const keep = sorted.slice(0, this.maxEntries);
    this._records.clear();
    for (const rec of keep) this._records.set(rec.id, rec);
  }

  get(id) {
    this._ensureLoaded();
    const rec = this._records.get(String(id || ''));
    return rec ? clone(rec) : null;
  }

  findDuplicateId(candidate) {
    this._ensureLoaded();
    if (this._records.has(candidate.id)) return candidate.id;
    if (this._index && candidate.url) {
      const byUrl = this._index.findIdByUrl(candidate.url);
      if (byUrl && this._records.has(byUrl)) return byUrl;
    }
    const normUrl = String(candidate.url || '').toLowerCase();
    for (const rec of this._records.values()) {
      if (rec.url && rec.url.toLowerCase() === normUrl) return rec.id;
      if (rec.source === candidate.source && rec.externalId === candidate.externalId) return rec.id;
    }
    return null;
  }

  set(record) {
    this._ensureLoaded();
    const check = validateKnowledgeRecord(record);
    if (!check.valid) return false;
    this._records.set(record.id, clone(record));
    this._enforceLimit();
    if (this._index) this._index.rebuild(this._records);
    return true;
  }

  values() {
    this._ensureLoaded();
    return Array.from(this._records.values()).map(clone);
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
      const records = Array.from(this._records.values()).sort((a, b) => a.id.localeCompare(b.id));
      const payload = JSON.stringify({
        version: STORE_VERSION,
        updatedAt: new Date().toISOString(),
        integrityDigest: digest(JSON.stringify(records)),
        records,
      }, null, 2);
      if (Buffer.byteLength(payload, 'utf8') > MAX_STORE_BYTES) {
        throw new RangeError('Knowledge Store payload exceeds ' + MAX_STORE_BYTES + ' bytes');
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
      this._lastPersistedRecords = this._cloneMap(this._records);
      this._integrityStatus = 'verified';
    } catch (error) {
      if (fd !== undefined) {
        try { this.fs.closeSync(fd); } catch (_) {}
      }
      try { this.fs.unlinkSync(temporary); } catch (_) {}
      if (renamed) {
        this._lastPersistedRecords = this._cloneMap(this._records);
        this._integrityStatus = 'durability_unconfirmed';
      } else {
        this._records = this._cloneMap(this._lastPersistedRecords);
      }
      if (this._index) this._index.rebuild(this._records);
      throw error;
    }
  }

  stats() {
    this._ensureLoaded();
    return {
      storePath: this.storePath,
      totalEntries: this._records.size,
      maxEntries: this.maxEntries,
      corruptedSkipped: this._corruptedCount,
      integrityStatus: this._integrityStatus,
    };
  }
}

module.exports = { KnowledgeStore, STORE_VERSION, HARD_MAX_ENTRIES, MAX_STORE_BYTES };

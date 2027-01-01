'use strict';

const fs = require('fs');
const path = require('path');
const { validateKnowledgeRecord } = require('./knowledgeSchema');

class KnowledgeStore {
  constructor(storePath, maxEntries = 500, index = null) {
    this.storePath = storePath;
    this.maxEntries = Math.max(1, Number(maxEntries) || 500);
    this._records = new Map();
    this._corruptedCount = 0;
    this._loaded = false;
    this._index = index;
  }

  _ensureLoaded() {
    if (!this._loaded) this.load();
  }

  load() {
    this._records.clear();
    this._corruptedCount = 0;
    if (!fs.existsSync(this.storePath)) {
      this._loaded = true;
      if (this._index) this._index.rebuild(this._records);
      return { loaded: 0, corrupted: 0 };
    }

    let parsed;
    try {
      const raw = fs.readFileSync(this.storePath, 'utf8');
      parsed = JSON.parse(raw);
    } catch (_) {
      this._corruptedCount += 1;
      this._loaded = true;
      if (this._index) this._index.rebuild(this._records);
      return { loaded: 0, corrupted: this._corruptedCount };
    }

    const list = parsed && Array.isArray(parsed.records) ? parsed.records : [];
    if (!parsed || !Array.isArray(parsed.records)) this._corruptedCount += 1;

    for (const rec of list) {
      const check = validateKnowledgeRecord(rec);
      if (!check.valid) {
        this._corruptedCount += 1;
        continue;
      }
      this._records.set(rec.id, rec);
    }

    this._enforceLimit();
    this._loaded = true;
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
    return this._records.get(String(id || '')) || null;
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
    this._records.set(record.id, record);
    this._enforceLimit();
    if (this._index) this._index.rebuild(this._records);
    return true;
  }

  values() {
    this._ensureLoaded();
    return Array.from(this._records.values());
  }

  save() {
    this._ensureLoaded();
    const dir = path.dirname(this.storePath);
    fs.mkdirSync(dir, { recursive: true });
    const payload = JSON.stringify({
      version: 1,
      updatedAt: new Date().toISOString(),
      records: Array.from(this._records.values()).sort((a, b) => a.id.localeCompare(b.id)),
    }, null, 2);
    const tmp = `${this.storePath}.${process.pid}.tmp`;
    try {
      fs.writeFileSync(tmp, payload, 'utf8');
      fs.renameSync(tmp, this.storePath);
    } catch (error) {
      try {
        fs.unlinkSync(tmp);
      } catch (cleanupError) {
        if (cleanupError.code !== 'ENOENT') {
          try {
            error.cleanupError = cleanupError;
          } catch (_) {
            // Preserve the original persistence error even if it cannot be annotated.
          }
        }
      }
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
    };
  }
}

module.exports = { KnowledgeStore };

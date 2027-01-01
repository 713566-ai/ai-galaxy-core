'use strict';

const fs = require('fs');
const path = require('path');

class DiscoveryStore {
  constructor(storePath, maxEntries = 200) {
    this.storePath = storePath;
    this.maxEntries = Math.max(1, Number(maxEntries) || 200);
    this._records = new Map();
    this._corruptedCount = 0;
    this._loaded = false;
  }

  _isValidRecord(rec) {
    return Boolean(
      rec &&
      typeof rec === 'object' &&
      typeof rec.id === 'string' &&
      rec.id.length > 0 &&
      typeof rec.url === 'string' &&
      rec.url.startsWith('https://') &&
      typeof rec.status === 'string'
    );
  }

  load() {
    this._records.clear();
    this._corruptedCount = 0;
    if (!fs.existsSync(this.storePath)) {
      this._loaded = true;
      return { loaded: 0, corrupted: 0 };
    }
    let parsed;
    try {
      const raw = fs.readFileSync(this.storePath, 'utf8');
      parsed = JSON.parse(raw);
    } catch (_) {
      this._corruptedCount += 1;
      this._loaded = true;
      return { loaded: 0, corrupted: this._corruptedCount };
    }

    const list = parsed && Array.isArray(parsed.records) ? parsed.records : [];
    if (!parsed || !Array.isArray(parsed.records)) this._corruptedCount += 1;

    for (const rec of list) {
      if (!this._isValidRecord(rec)) {
        this._corruptedCount += 1;
        continue;
      }
      this._records.set(rec.id, rec);
    }
    this._enforceLimit();
    this._loaded = true;
    return { loaded: this._records.size, corrupted: this._corruptedCount };
  }

  _ensureLoaded() {
    if (!this._loaded) this.load();
  }

  _enforceLimit() {
    if (this._records.size <= this.maxEntries) return;
    const sorted = Array.from(this._records.values()).sort((a, b) => {
      const sa = (a.relevance && a.relevance.total) || 0;
      const sb = (b.relevance && b.relevance.total) || 0;
      return (sb - sa) || a.id.localeCompare(b.id);
    });
    const keep = sorted.slice(0, this.maxEntries);
    this._records.clear();
    for (const rec of keep) this._records.set(rec.id, rec);
  }

  getMap() {
    this._ensureLoaded();
    return this._records;
  }

  upsertMany(items = []) {
    this._ensureLoaded();
    let inserted = 0;
    let updated = 0;
    for (const item of items) {
      if (!this._isValidRecord(item)) continue;
      const existing = this._records.get(item.id);
      if (existing) {
        const mergedCategories = Array.from(new Set([...(existing.categories || []), ...(item.categories || [])])).sort();
        const mergedQueries = Array.from(new Set([...(existing.matchedQueries || []), ...(item.matchedQueries || [])])).slice(0, 12);
        this._records.set(item.id, {
          ...existing,
          ...item,
          categories: mergedCategories,
          matchedQueries: mergedQueries,
          status: existing.status || item.status || 'discovered',
        });
        updated += 1;
      } else {
        this._records.set(item.id, item);
        inserted += 1;
      }
    }
    this._enforceLimit();
    this.save();
    return { inserted, updated, total: this._records.size };
  }

  query(options = {}) {
    this._ensureLoaded();
    let list = Array.from(this._records.values());
    if (options.category) {
      const cat = String(options.category).toLowerCase();
      list = list.filter(r => Array.isArray(r.categories) && r.categories.includes(cat));
    }
    if (options.status) {
      const st = String(options.status).toLowerCase();
      list = list.filter(r => r.status === st);
    }
    if (Number.isFinite(Number(options.minScore))) {
      const min = Number(options.minScore);
      list = list.filter(r => ((r.relevance && r.relevance.total) || 0) >= min);
    }
    list.sort((a, b) => {
      const sa = (a.relevance && a.relevance.total) || 0;
      const sb = (b.relevance && b.relevance.total) || 0;
      return (sb - sa) || a.id.localeCompare(b.id);
    });
    const limit = Number.isFinite(Number(options.limit)) && Number(options.limit) > 0
      ? Math.min(this.maxEntries, Math.floor(Number(options.limit)))
      : list.length;
    return list.slice(0, limit);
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

module.exports = { DiscoveryStore };

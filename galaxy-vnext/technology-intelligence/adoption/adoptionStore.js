'use strict';

const fs = require('fs');
const path = require('path');
const { validateAdoptionRecord } = require('./adoptionSchema');

class AdoptionStore {
  constructor(storePath, maxAdoptions = 200) {
    this.storePath = storePath;
    this.maxAdoptions = Math.max(1, Number(maxAdoptions) || 200);
    this._adoptions = new Map();
    this._approvalAudit = [];
    this._corruptedCount = 0;
    this._loaded = false;
  }

  _ensureLoaded() {
    if (!this._loaded) this.load();
  }

  load() {
    this._adoptions.clear();
    this._approvalAudit = [];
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

    const list = parsed && Array.isArray(parsed.adoptions) ? parsed.adoptions : [];
    if (!parsed || !Array.isArray(parsed.adoptions)) this._corruptedCount += 1;

    for (const rec of list) {
      if (!validateAdoptionRecord(rec).valid) {
        this._corruptedCount += 1;
        continue;
      }
      this._adoptions.set(rec.adoptionId, rec);
    }

    if (parsed && Array.isArray(parsed.approvalAudit)) {
      this._approvalAudit = parsed.approvalAudit.filter(e => e && typeof e === 'object').slice(-500);
    }

    this._enforceLimit();
    this._loaded = true;
    return { loaded: this._adoptions.size, corrupted: this._corruptedCount };
  }

  _enforceLimit() {
    if (this._adoptions.size <= this.maxAdoptions) return;
    const keep = Array.from(this._adoptions.values())
      .sort((a, b) => (Date.parse(b.updatedAt || '') || 0) - (Date.parse(a.updatedAt || '') || 0) || a.adoptionId.localeCompare(b.adoptionId))
      .slice(0, this.maxAdoptions);
    this._adoptions.clear();
    for (const rec of keep) this._adoptions.set(rec.adoptionId, rec);
  }

  get(id) {
    this._ensureLoaded();
    return this._adoptions.get(String(id || '')) || null;
  }

  set(rec) {
    this._ensureLoaded();
    if (!validateAdoptionRecord(rec).valid) return false;
    this._adoptions.set(rec.adoptionId, rec);
    this._enforceLimit();
    return true;
  }

  appendAudit(entry) {
    this._ensureLoaded();
    this._approvalAudit.push(entry);
    if (this._approvalAudit.length > 500) {
      this._approvalAudit = this._approvalAudit.slice(-500);
    }
  }

  getAuditLog() {
    this._ensureLoaded();
    return [...this._approvalAudit];
  }

  list(options = {}) {
    this._ensureLoaded();
    let out = Array.from(this._adoptions.values());
    if (options.status) out = out.filter(a => a.status === options.status);
    if (options.proposalId) out = out.filter(a => a.proposalId === options.proposalId);
    out.sort((a, b) => a.adoptionId.localeCompare(b.adoptionId));
    const limit = Number.isFinite(Number(options.limit)) && Number(options.limit) > 0
      ? Math.min(this.maxAdoptions, Math.floor(Number(options.limit)))
      : out.length;
    return out.slice(0, limit);
  }

  save() {
    this._ensureLoaded();
    const dir = path.dirname(this.storePath);
    fs.mkdirSync(dir, { recursive: true });
    const payload = JSON.stringify({
      version: 1,
      updatedAt: new Date().toISOString(),
      adoptions: Array.from(this._adoptions.values()).sort((a, b) => a.adoptionId.localeCompare(b.adoptionId)),
      approvalAudit: this._approvalAudit,
    }, null, 2);
    const tmp = `${this.storePath}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, payload, 'utf8');
    fs.renameSync(tmp, this.storePath);
  }

  stats() {
    this._ensureLoaded();
    return {
      storePath: this.storePath,
      totalAdoptions: this._adoptions.size,
      maxAdoptions: this.maxAdoptions,
      auditEntries: this._approvalAudit.length,
      corruptedSkipped: this._corruptedCount,
    };
  }
}

module.exports = { AdoptionStore };

'use strict';

const fs = require('fs');
const path = require('path');
const { validateProposal } = require('./sandboxSchema');

class SandboxStore {
  constructor(storePath, maxProposals = 200) {
    this.storePath = storePath;
    this.maxProposals = Math.max(1, Number(maxProposals) || 200);
    this._proposals = new Map();
    this._corruptedCount = 0;
    this._loaded = false;
  }

  _ensureLoaded() {
    if (!this._loaded) this.load();
  }

  load() {
    this._proposals.clear();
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

    const list = parsed && Array.isArray(parsed.proposals) ? parsed.proposals : [];
    if (!parsed || !Array.isArray(parsed.proposals)) this._corruptedCount += 1;

    for (const p of list) {
      const check = validateProposal(p);
      if (!check.valid) {
        this._corruptedCount += 1;
        continue;
      }
      this._proposals.set(p.id, p);
    }

    this._enforceLimit();
    this._loaded = true;
    return { loaded: this._proposals.size, corrupted: this._corruptedCount };
  }

  _enforceLimit() {
    if (this._proposals.size <= this.maxProposals) return;
    const sorted = Array.from(this._proposals.values()).sort((a, b) => {
      const ta = Date.parse(a.updatedAt || '') || 0;
      const tb = Date.parse(b.updatedAt || '') || 0;
      return (tb - ta) || a.id.localeCompare(b.id);
    });
    const keep = sorted.slice(0, this.maxProposals);
    this._proposals.clear();
    for (const p of keep) this._proposals.set(p.id, p);
  }

  get(id) {
    this._ensureLoaded();
    return this._proposals.get(String(id || '')) || null;
  }

  findDuplicate(knowledgeId, targetSubsystem) {
    this._ensureLoaded();
    const normTarget = String(targetSubsystem || '').toLowerCase();
    for (const p of this._proposals.values()) {
      if (p.knowledgeId === knowledgeId && String(p.targetSubsystem || '').toLowerCase() === normTarget && p.status !== 'archived' && p.status !== 'rejected') {
        return p;
      }
    }
    return null;
  }

  set(proposal) {
    this._ensureLoaded();
    const check = validateProposal(proposal);
    if (!check.valid) return false;
    this._proposals.set(proposal.id, proposal);
    this._enforceLimit();
    return true;
  }

  list(options = {}) {
    this._ensureLoaded();
    let out = Array.from(this._proposals.values());
    if (options.status) {
      out = out.filter(p => p.status === options.status);
    }
    if (options.knowledgeId) {
      out = out.filter(p => p.knowledgeId === options.knowledgeId);
    }
    out.sort((a, b) => a.id.localeCompare(b.id));
    const limit = Number.isFinite(Number(options.limit)) && Number(options.limit) > 0
      ? Math.min(this.maxProposals, Math.floor(Number(options.limit)))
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
      proposals: Array.from(this._proposals.values()).sort((a, b) => a.id.localeCompare(b.id)),
    }, null, 2);
    const tmp = `${this.storePath}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, payload, 'utf8');
    fs.renameSync(tmp, this.storePath);
  }

  stats() {
    this._ensureLoaded();
    return {
      storePath: this.storePath,
      totalProposals: this._proposals.size,
      maxProposals: this.maxProposals,
      corruptedSkipped: this._corruptedCount,
    };
  }
}

module.exports = { SandboxStore };

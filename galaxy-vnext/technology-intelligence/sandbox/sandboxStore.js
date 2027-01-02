'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { validateProposal } = require('./sandboxSchema');

const STORE_VERSION = 2;
const HARD_MAX_PROPOSALS = 5000;

function digest(value) {
  return crypto.createHash('sha256').update(value).digest('hex');
}

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

class SandboxStore {
  constructor(storePath, maxProposals = 200, options = {}) {
    if (typeof storePath !== 'string' || !path.isAbsolute(storePath)) {
      throw new TypeError('sandbox store path must be absolute');
    }
    this.storePath = path.resolve(storePath);
    this.maxProposals = Math.max(1, Math.min(
      HARD_MAX_PROPOSALS,
      Number(maxProposals) || 200,
    ));
    this.fs = options.fs || fs;
    this._proposals = new Map();
    this._lastPersistedProposals = new Map();
    this._corruptedCount = 0;
    this._loaded = false;
    this._integrityStatus = 'not_loaded';
  }

  _cloneMap(source) {
    return new Map(Array.from(source, ([id, proposal]) => [id, clone(proposal)]));
  }

  _ensureLoaded() {
    if (!this._loaded) this.load();
  }

  load() {
    this._proposals.clear();
    this._lastPersistedProposals.clear();
    this._corruptedCount = 0;

    if (!this.fs.existsSync(this.storePath)) {
      this._loaded = true;
      this._integrityStatus = 'empty';
      return { loaded: 0, corrupted: 0 };
    }

    try {
      const parsed = JSON.parse(this.fs.readFileSync(this.storePath, 'utf8'));
      if (!parsed || ![1, STORE_VERSION].includes(parsed.version) ||
          !Array.isArray(parsed.proposals)) {
        throw new Error('sandbox store envelope is invalid');
      }
      if (parsed.version === STORE_VERSION) {
        if (typeof parsed.integrityDigest !== 'string' ||
            digest(JSON.stringify(parsed.proposals)) !== parsed.integrityDigest) {
          this._corruptedCount = 1;
          this._integrityStatus = 'corrupt';
          this._loaded = true;
          return { loaded: 0, corrupted: this._corruptedCount };
        }
      }

      for (const proposal of parsed.proposals) {
        const check = validateProposal(proposal);
        if (!check.valid || this._proposals.has(proposal.id)) {
          this._corruptedCount += 1;
          continue;
        }
        this._proposals.set(proposal.id, clone(proposal));
      }

      this._enforceLimit();
      this._lastPersistedProposals = this._cloneMap(this._proposals);
      this._integrityStatus = this._corruptedCount > 0
        ? 'verified_with_invalid_records'
        : (parsed.version === 1 ? 'verified_legacy' : 'verified');
    } catch (_) {
      this._proposals.clear();
      this._lastPersistedProposals.clear();
      this._corruptedCount = Math.max(1, this._corruptedCount);
      this._integrityStatus = 'corrupt';
    }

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
    for (const proposal of keep) this._proposals.set(proposal.id, proposal);
  }

  get(id) {
    this._ensureLoaded();
    const proposal = this._proposals.get(String(id || ''));
    return proposal ? clone(proposal) : null;
  }

  findDuplicate(knowledgeId, targetSubsystem) {
    this._ensureLoaded();
    const normTarget = String(targetSubsystem || '').toLowerCase();
    for (const proposal of this._proposals.values()) {
      if (proposal.knowledgeId === knowledgeId &&
          String(proposal.targetSubsystem || '').toLowerCase() === normTarget &&
          proposal.status !== 'archived' && proposal.status !== 'rejected') {
        return clone(proposal);
      }
    }
    return null;
  }

  set(proposal) {
    this._ensureLoaded();
    const check = validateProposal(proposal);
    if (!check.valid) return false;
    this._proposals.set(proposal.id, clone(proposal));
    this._enforceLimit();
    return true;
  }

  list(options = {}) {
    this._ensureLoaded();
    let out = Array.from(this._proposals.values());
    if (options.status) out = out.filter((proposal) => proposal.status === options.status);
    if (options.knowledgeId) out = out.filter((proposal) => proposal.knowledgeId === options.knowledgeId);
    out.sort((a, b) => a.id.localeCompare(b.id));
    const limit = Number.isFinite(Number(options.limit)) && Number(options.limit) > 0
      ? Math.min(this.maxProposals, Math.floor(Number(options.limit)))
      : out.length;
    return out.slice(0, limit).map(clone);
  }

  save() {
    this._ensureLoaded();
    const directory = path.dirname(this.storePath);
    this.fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
    const proposals = Array.from(this._proposals.values())
      .sort((a, b) => a.id.localeCompare(b.id));
    const payload = JSON.stringify({
      version: STORE_VERSION,
      updatedAt: new Date().toISOString(),
      integrityDigest: digest(JSON.stringify(proposals)),
      proposals,
    }, null, 2);
    const temporary = this.storePath + '.' + process.pid + '.' +
      crypto.randomBytes(8).toString('hex') + '.tmp';
    let fd;
    let renamed = false;
    try {
      fd = this.fs.openSync(temporary, 'wx', 0o600);
      this.fs.writeFileSync(fd, payload, 'utf8');
      this.fs.fsyncSync(fd);
      this.fs.closeSync(fd);
      fd = undefined;
      this.fs.renameSync(temporary, this.storePath);
      renamed = true;
      const directoryFd = this.fs.openSync(directory, 'r');
      try {
        this.fs.fsyncSync(directoryFd);
      } finally {
        this.fs.closeSync(directoryFd);
      }
      this._lastPersistedProposals = this._cloneMap(this._proposals);
      this._integrityStatus = 'verified';
    } catch (error) {
      if (fd !== undefined) {
        try { this.fs.closeSync(fd); } catch (_) {}
      }
      try { this.fs.unlinkSync(temporary); } catch (_) {}
      if (renamed) {
        // Rename committed the new file; retain matching memory but expose that
        // directory durability could not be confirmed.
        this._lastPersistedProposals = this._cloneMap(this._proposals);
        this._integrityStatus = 'durability_unconfirmed';
      } else {
        this._proposals = this._cloneMap(this._lastPersistedProposals);
      }
      throw error;
    }
  }

  stats() {
    this._ensureLoaded();
    return {
      storePath: this.storePath,
      totalProposals: this._proposals.size,
      maxProposals: this.maxProposals,
      corruptedSkipped: this._corruptedCount,
      integrityStatus: this._integrityStatus,
    };
  }
}

module.exports = { SandboxStore, STORE_VERSION, HARD_MAX_PROPOSALS };

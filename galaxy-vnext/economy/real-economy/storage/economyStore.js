'use strict';

const fs = require('fs');
const path = require('path');
const { err } = require('../../../kernel/errors');
const { validateBusinessProject } = require('../contracts/businessSchema');
const { validateBudget } = require('../contracts/budgetSchema');
const { validateLedgerEntry } = require('../contracts/ledgerSchema');

class EconomyStore {
  constructor(config, deps = {}) {
    this.config = config;
    this._fs = deps.fsAdapter || fs;
    this.paths = {
      projects: path.join(config.dataDir, 'business-projects.json'),
      budgets: path.join(config.dataDir, 'budgets.json'),
      ledger: path.join(config.dataDir, 'ledger.json'),
      state: path.join(config.dataDir, 'economy-state.json'),
    };
    this._projects = new Map();
    this._budgets = new Map();
    this._ledger = [];
    this._idempotencyKeys = new Set();
    this._operationIds = new Set();
    this._corruptedCount = 0;
    this._loaded = false;
  }

  _ensureLoaded() {
    if (!this._loaded) this.load();
  }

  _readJsonSafe(filePath, defaultObj) {
    if (!this._fs.existsSync(filePath)) return { data: defaultObj, corrupted: false };
    try {
      const raw = this._fs.readFileSync(filePath, 'utf8');
      if (Buffer.byteLength(raw, 'utf8') > this.config.maxFileBytes) {
        this._corruptedCount += 1;
        return { data: defaultObj, corrupted: true };
      }
      const parsed = JSON.parse(raw);
      if (!parsed || typeof parsed !== 'object') {
        this._corruptedCount += 1;
        return { data: defaultObj, corrupted: true };
      }
      return { data: parsed, corrupted: false };
    } catch (_) {
      this._corruptedCount += 1;
      return { data: defaultObj, corrupted: true };
    }
  }

  _writeJsonAtomic(filePath, obj) {
    const payload = JSON.stringify(obj, null, 2);
    const bytes = Buffer.byteLength(payload, 'utf8');
    if (bytes > this.config.maxFileBytes) {
      throw err('limit.exceeded', `storage file exceeds maxFileBytes (${this.config.maxFileBytes})`);
    }
    const dir = path.dirname(filePath);
    this._fs.mkdirSync(dir, { recursive: true });
    const tmp = `${filePath}.${process.pid}.tmp`;
    try {
      this._fs.writeFileSync(tmp, payload, 'utf8');
      this._fs.renameSync(tmp, filePath);
    } catch (e) {
      try {
        if (this._fs.existsSync(tmp)) this._fs.unlinkSync(tmp);
      } catch (_) {}
      if (e && (e.code === 'ENOSPC' || e.code === 'EIO')) {
        throw err('io.storage_error', `storage write failed (${e.code}): ${e.message}`, { code: e.code });
      }
      throw err('io.storage_error', `storage write failed: ${e.message}`);
    }
  }

  load() {
    this._projects.clear();
    this._budgets.clear();
    this._ledger = [];
    this._idempotencyKeys.clear();
    this._operationIds.clear();
    this._corruptedCount = 0;

    const pRes = this._readJsonSafe(this.paths.projects, { version: 1, projects: [] });
    const pList = Array.isArray(pRes.data.projects) ? pRes.data.projects : [];
    for (const p of pList) {
      if (!validateBusinessProject(p).valid) {
        this._corruptedCount += 1;
        continue;
      }
      this._projects.set(p.id, p);
    }

    const bRes = this._readJsonSafe(this.paths.budgets, { version: 1, budgets: [] });
    const bList = Array.isArray(bRes.data.budgets) ? bRes.data.budgets : [];
    for (const b of bList) {
      if (!validateBudget(b).valid) {
        this._corruptedCount += 1;
        continue;
      }
      this._budgets.set(b.id, b);
    }

    const lRes = this._readJsonSafe(this.paths.ledger, { version: 1, entries: [] });
    const lList = Array.isArray(lRes.data.entries) ? lRes.data.entries : [];
    for (const e of lList) {
      if (!validateLedgerEntry(e).valid) {
        this._corruptedCount += 1;
        continue;
      }
      this._ledger.push(e);
      if (e.idempotencyKey) this._idempotencyKeys.add(e.idempotencyKey);
      if (e.operationId) this._operationIds.add(e.operationId);
    }

    // Also load persisted idempotency keys from economy-state.json if present
    const sRes = this._readJsonSafe(this.paths.state, { version: 1, idempotencyKeys: [] });
    if (Array.isArray(sRes.data.idempotencyKeys)) {
      for (const k of sRes.data.idempotencyKeys) {
        if (typeof k === 'string') this._idempotencyKeys.add(k);
      }
    }

    this._loaded = true;
    return {
      projects: this._projects.size,
      budgets: this._budgets.size,
      ledgerEntries: this._ledger.length,
      corrupted: this._corruptedCount,
    };
  }

  saveAll() {
    this._ensureLoaded();
    const nowIso = new Date().toISOString();
    this._writeJsonAtomic(this.paths.projects, {
      version: 1,
      updatedAt: nowIso,
      projects: Array.from(this._projects.values()).sort((a, b) => a.id.localeCompare(b.id)),
    });
    this._writeJsonAtomic(this.paths.budgets, {
      version: 1,
      updatedAt: nowIso,
      budgets: Array.from(this._budgets.values()).sort((a, b) => a.id.localeCompare(b.id)),
    });
    this._writeJsonAtomic(this.paths.ledger, {
      version: 1,
      updatedAt: nowIso,
      entries: this._ledger,
    });
    this._writeJsonAtomic(this.paths.state, {
      version: 1,
      mode: this.config.mode,
      updatedAt: nowIso,
      idempotencyKeys: Array.from(this._idempotencyKeys).slice(-5000),
      counts: {
        projects: this._projects.size,
        budgets: this._budgets.size,
        ledgerEntries: this._ledger.length,
      },
    });
  }

  hasIdempotencyKey(key) {
    this._ensureLoaded();
    return Boolean(key && this._idempotencyKeys.has(key));
  }

  registerIdempotencyKey(key) {
    this._ensureLoaded();
    if (key) this._idempotencyKeys.add(key);
  }

  hasOperationId(opId) {
    this._ensureLoaded();
    return Boolean(opId && this._operationIds.has(opId));
  }

  getProject(id) {
    this._ensureLoaded();
    return this._projects.get(String(id || '')) || null;
  }

  setProject(proj) {
    this._ensureLoaded();
    if (!validateBusinessProject(proj).valid) return false;
    if (!this._projects.has(proj.id) && this._projects.size >= this.config.maxProjects) {
      throw err('limit.exceeded', `maxProjects (${this.config.maxProjects}) reached`);
    }
    this._projects.set(proj.id, proj);
    return true;
  }

  listProjects() {
    this._ensureLoaded();
    return Array.from(this._projects.values()).sort((a, b) => a.id.localeCompare(b.id));
  }

  getBudget(id) {
    this._ensureLoaded();
    return this._budgets.get(String(id || '')) || null;
  }

  getBudgetByProject(projectId) {
    this._ensureLoaded();
    for (const b of this._budgets.values()) {
      if (b.projectId === projectId) return b;
    }
    return null;
  }

  setBudget(budget) {
    this._ensureLoaded();
    if (!validateBudget(budget).valid) return false;
    if (!this._budgets.has(budget.id) && this._budgets.size >= this.config.maxBudgets) {
      throw err('limit.exceeded', `maxBudgets (${this.config.maxBudgets}) reached`);
    }
    this._budgets.set(budget.id, budget);
    return true;
  }

  appendLedgerEntry(entry) {
    this._ensureLoaded();
    if (!validateLedgerEntry(entry).valid) return false;
    if (this._ledger.length >= this.config.maxLedgerEntries) {
      throw err('limit.exceeded', `maxLedgerEntries (${this.config.maxLedgerEntries}) reached`);
    }
    this._ledger.push(entry);
    if (entry.idempotencyKey) this._idempotencyKeys.add(entry.idempotencyKey);
    if (entry.operationId) this._operationIds.add(entry.operationId);
    return true;
  }

  findLedgerByIdempotencyKey(key) {
    this._ensureLoaded();
    if (!key) return null;
    return this._ledger.find(e => e.idempotencyKey === key) || null;
  }

  listLedgerEntries() {
    this._ensureLoaded();
    return [...this._ledger];
  }

  stats() {
    this._ensureLoaded();
    return {
      projectsCount: this._projects.size,
      budgetsCount: this._budgets.size,
      ledgerCount: this._ledger.length,
      corruptedSkipped: this._corruptedCount,
      maxProjects: this.config.maxProjects,
      maxBudgets: this.config.maxBudgets,
      maxLedgerEntries: this.config.maxLedgerEntries,
    };
  }
}

module.exports = { EconomyStore };

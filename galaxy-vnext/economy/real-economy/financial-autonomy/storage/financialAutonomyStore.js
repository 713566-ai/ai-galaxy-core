'use strict';

const fs = require('fs');
const path = require('path');
const { err } = require('../../../../kernel/errors');
const { validateTreasuryAccount } = require('../contracts/treasurySchema');
const { validateAutonomousBudget } = require('../contracts/budgetSchema');
const { validatePermissionGrant } = require('../contracts/permissionSchema');
const { validateExecutionTx } = require('../contracts/transactionSchema');
const { validateFinancialEvidence } = require('../contracts/evidenceSchema');

const FA_STORE_FILES = Object.freeze({
  treasury: 'treasury.json',
  capital: 'capital.json',
  accounts: 'accounts.json',
  allocations: 'allocations.json',
  budgets: 'budgets.json',
  permissions: 'permissions.json',
  transactions: 'transactions.json',
  financialEvidence: 'financial-evidence.json',
  reconciliation: 'reconciliation.json',
  riskEvents: 'risk-events.json',
  financialPlans: 'financial-plans.json',
  reinvestmentPlans: 'reinvestment-plans.json',
  auditEvents: 'audit-events.json',
});

class FinancialAutonomyStore {
  constructor(config, deps = {}) {
    this.config = config;
    this.fs = deps.fsAdapter || fs;
    this._loaded = false;
    this._corruptedSkipped = 0;
    this._data = {
      treasury: { ledgerRefs: [], state: {} },
      capital: {},
      accounts: new Map(),
      allocations: new Map(),
      budgets: new Map(),
      permissions: new Map(),
      transactions: new Map(),
      financialEvidence: new Map(),
      reconciliation: new Map(),
      riskEvents: [],
      financialPlans: new Map(),
      reinvestmentPlans: new Map(),
      auditEvents: [],
    };
  }

  _filePath(key) {
    return path.join(this.config.dataDir, FA_STORE_FILES[key]);
  }

  _loadJsonObj(key) {
    const fp = this._filePath(key);
    if (!this.fs.existsSync(fp)) return null;
    try {
      return JSON.parse(this.fs.readFileSync(fp, 'utf8'));
    } catch (_) {
      this._corruptedSkipped += 1;
      return null;
    }
  }

  _loadArray(key, validator) {
    const parsed = this._loadJsonObj(key);
    if (!parsed) return [];
    if (!Array.isArray(parsed.records)) {
      this._corruptedSkipped += 1;
      return [];
    }
    const out = [];
    for (const r of parsed.records) {
      try {
        if (validator) validator(r);
        out.push(r);
      } catch (_) {
        this._corruptedSkipped += 1;
      }
    }
    return out;
  }

  load() {
    this._corruptedSkipped = 0;
    for (const v of Object.values(this._data)) {
      if (v instanceof Map) v.clear();
    }
    this._data.riskEvents = [];
    this._data.auditEvents = [];

    const tr = this._loadJsonObj('treasury');
    this._data.treasury = tr && typeof tr.data === 'object' ? tr.data : { ledgerRefs: [], state: {} };
    const cap = this._loadJsonObj('capital');
    this._data.capital = cap && typeof cap.data === 'object' ? cap.data : {};

    const capMax = this.config.maxEntriesPerCollection;
    for (const a of this._loadArray('accounts', validateTreasuryAccount).slice(0, capMax)) this._data.accounts.set(a.accountId, a);
    for (const al of this._loadArray('allocations').slice(0, capMax)) if (al && al.allocationId) this._data.allocations.set(al.allocationId, al);
    for (const b of this._loadArray('budgets', validateAutonomousBudget).slice(0, capMax)) this._data.budgets.set(b.budgetId, b);
    for (const p of this._loadArray('permissions', validatePermissionGrant).slice(0, capMax)) this._data.permissions.set(p.grantId, p);
    for (const tx of this._loadArray('transactions', validateExecutionTx).slice(0, capMax)) this._data.transactions.set(tx.txId, tx);
    for (const ev of this._loadArray('financialEvidence', validateFinancialEvidence).slice(0, capMax)) this._data.financialEvidence.set(ev.evidenceId, ev);
    for (const rc of this._loadArray('reconciliation').slice(0, capMax)) if (rc && rc.reconciliationId) this._data.reconciliation.set(rc.reconciliationId, rc);
    this._data.riskEvents = this._loadArray('riskEvents').slice(-capMax);
    for (const fp of this._loadArray('financialPlans').slice(0, capMax)) if (fp && fp.planId) this._data.financialPlans.set(fp.planId, fp);
    for (const rp of this._loadArray('reinvestmentPlans').slice(0, capMax)) if (rp && rp.planId) this._data.reinvestmentPlans.set(rp.planId, rp);
    this._data.auditEvents = this._loadArray('auditEvents').slice(-capMax);

    this._loaded = true;
    return this.stats();
  }

  _ensureLoaded() { if (!this._loaded) this.load(); }

  _writeAtomic(key, body) {
    const fp = this._filePath(key);
    this.fs.mkdirSync(path.dirname(fp), { recursive: true });
    const payload = JSON.stringify(body, null, 2);
    if (Buffer.byteLength(payload, 'utf8') > this.config.maxStoreFileBytes) {
      throw err('limit.exceeded', `financial-autonomy store ${FA_STORE_FILES[key]} exceeds maxStoreFileBytes`);
    }
    const tmp = `${fp}.${process.pid}.tmp`;
    try {
      this.fs.writeFileSync(tmp, payload, 'utf8');
      this.fs.renameSync(tmp, fp);
    } catch (e) {
      try { if (this.fs.existsSync(tmp)) this.fs.unlinkSync(tmp); } catch (_) {}
      throw err('storage.write_failed', `failed to persist ${FA_STORE_FILES[key]}: ${e.message}`);
    }
  }

  _saveMap(key, idField) {
    const records = Array.from(this._data[key].values()).sort((a, b) => String(a[idField]).localeCompare(String(b[idField])));
    this._writeAtomic(key, { version: 1, records });
  }

  saveTreasuryState(data) { this._ensureLoaded(); this._data.treasury = data; this._writeAtomic('treasury', { version: 1, data }); }
  getTreasuryState() { this._ensureLoaded(); return this._data.treasury; }

  saveCapitalState(data) { this._ensureLoaded(); this._data.capital = data; this._writeAtomic('capital', { version: 1, data }); }
  getCapitalState() { this._ensureLoaded(); return this._data.capital; }

  upsertAccount(a) { this._ensureLoaded(); validateTreasuryAccount(a); this._data.accounts.set(a.accountId, a); this._saveMap('accounts', 'accountId'); return a; }
  getAccount(id) { this._ensureLoaded(); return this._data.accounts.get(id) || null; }
  listAccounts() { this._ensureLoaded(); return Array.from(this._data.accounts.values()).sort((a, b) => a.accountId.localeCompare(b.accountId)); }

  upsertAllocation(al) { this._ensureLoaded(); this._data.allocations.set(al.allocationId, al); this._saveMap('allocations', 'allocationId'); return al; }
  listAllocations() { this._ensureLoaded(); return Array.from(this._data.allocations.values()).sort((a, b) => a.allocationId.localeCompare(b.allocationId)); }

  upsertBudget(b) { this._ensureLoaded(); validateAutonomousBudget(b); this._data.budgets.set(b.budgetId, b); this._saveMap('budgets', 'budgetId'); return b; }
  getBudget(id) { this._ensureLoaded(); return this._data.budgets.get(id) || null; }
  listBudgets() { this._ensureLoaded(); return Array.from(this._data.budgets.values()).sort((a, b) => a.budgetId.localeCompare(b.budgetId)); }

  upsertPermission(p) { this._ensureLoaded(); validatePermissionGrant(p); this._data.permissions.set(p.grantId, p); this._saveMap('permissions', 'grantId'); return p; }
  getPermission(id) { this._ensureLoaded(); return this._data.permissions.get(id) || null; }
  listPermissions() { this._ensureLoaded(); return Array.from(this._data.permissions.values()); }

  upsertTransaction(tx) { this._ensureLoaded(); validateExecutionTx(tx); this._data.transactions.set(tx.txId, tx); this._saveMap('transactions', 'txId'); return tx; }
  getTransaction(id) { this._ensureLoaded(); return this._data.transactions.get(id) || null; }
  listTransactions() { this._ensureLoaded(); return Array.from(this._data.transactions.values()).sort((a, b) => a.txId.localeCompare(b.txId)); }

  upsertEvidence(ev) { this._ensureLoaded(); validateFinancialEvidence(ev); this._data.financialEvidence.set(ev.evidenceId, ev); this._saveMap('financialEvidence', 'evidenceId'); return ev; }
  listEvidence() { this._ensureLoaded(); return Array.from(this._data.financialEvidence.values()).sort((a, b) => a.evidenceId.localeCompare(b.evidenceId)); }

  upsertReconciliation(rc) { this._ensureLoaded(); this._data.reconciliation.set(rc.reconciliationId, rc); this._saveMap('reconciliation', 'reconciliationId'); return rc; }
  listReconciliations() { this._ensureLoaded(); return Array.from(this._data.reconciliation.values()); }

  appendRiskEvent(evt) {
    this._ensureLoaded();
    this._data.riskEvents.push(evt);
    this._data.riskEvents = this._data.riskEvents.slice(-this.config.maxEntriesPerCollection);
    this._writeAtomic('riskEvents', { version: 1, records: this._data.riskEvents });
    return evt;
  }
  listRiskEvents() { this._ensureLoaded(); return [...this._data.riskEvents]; }

  upsertFinancialPlan(fp) { this._ensureLoaded(); this._data.financialPlans.set(fp.planId, fp); this._saveMap('financialPlans', 'planId'); return fp; }
  listFinancialPlans() { this._ensureLoaded(); return Array.from(this._data.financialPlans.values()); }

  upsertReinvestmentPlan(rp) { this._ensureLoaded(); this._data.reinvestmentPlans.set(rp.planId, rp); this._saveMap('reinvestmentPlans', 'planId'); return rp; }
  listReinvestmentPlans() { this._ensureLoaded(); return Array.from(this._data.reinvestmentPlans.values()); }

  appendAuditEvent(evt) {
    this._ensureLoaded();
    const record = {
      auditId: evt.auditId || `fa_aud_${this._data.auditEvents.length + 1}`,
      timestamp: evt.timestamp || new Date().toISOString(),
      kind: evt.kind,
      details: evt.details || {},
    };
    this._data.auditEvents.push(record);
    this._data.auditEvents = this._data.auditEvents.slice(-this.config.maxEntriesPerCollection);
    this._writeAtomic('auditEvents', { version: 1, records: this._data.auditEvents });
    return record;
  }
  listAuditEvents() { this._ensureLoaded(); return [...this._data.auditEvents]; }

  stats() {
    this._ensureLoaded();
    return {
      accountsCount: this._data.accounts.size,
      allocationsCount: this._data.allocations.size,
      budgetsCount: this._data.budgets.size,
      permissionsCount: this._data.permissions.size,
      transactionsCount: this._data.transactions.size,
      evidenceCount: this._data.financialEvidence.size,
      reconciliationCount: this._data.reconciliation.size,
      riskEventsCount: this._data.riskEvents.length,
      financialPlansCount: this._data.financialPlans.size,
      reinvestmentPlansCount: this._data.reinvestmentPlans.size,
      auditEventsCount: this._data.auditEvents.length,
      corruptedSkipped: this._corruptedSkipped,
    };
  }
}

module.exports = { FinancialAutonomyStore, FA_STORE_FILES };

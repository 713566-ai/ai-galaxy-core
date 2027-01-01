'use strict';

const fs = require('fs');
const path = require('path');
const { err } = require('../../../../kernel/errors');
const { redactSecrets } = require('../../financial-gateway/security/credentialManager');
const { assertNoPciSensitiveData, validateGlobalAccount, validateTokenizedCard } = require('../contracts/platformSchema');

const GP_STORE_FILES = Object.freeze({
  accounts: 'accounts.json',
  statements: 'statements.json',
  cards: 'cards.json',
  cardTransactions: 'card-transactions.json',
  paymentIntents: 'payment-intents.json',
  complianceCases: 'compliance-cases.json',
  developerClients: 'developer-clients.json',
  auditLog: 'audit-log.json',
});

class GlobalPlatformStore {
  constructor(config, deps = {}) {
    this.config = config;
    this.fs = deps.fsAdapter || fs;
    this._loaded = false;
    this._corruptedSkipped = 0;
    this._data = {
      accounts: new Map(),
      statements: [],
      cards: new Map(),
      cardTransactions: [],
      paymentIntents: new Map(),
      complianceCases: new Map(),
      developerClients: new Map(),
      auditLog: [],
    };
  }

  _filePath(k) { return path.join(this.config.dataDir, GP_STORE_FILES[k]); }

  _loadArr(k, validator = null) {
    const fp = this._filePath(k);
    if (!this.fs.existsSync(fp)) return [];
    try {
      const p = JSON.parse(this.fs.readFileSync(fp, 'utf8'));
      if (!p || !Array.isArray(p.records)) { this._corruptedSkipped += 1; return []; }
      const out = [];
      for (const r of p.records) {
        try {
          if (validator) validator(r);
          out.push(r);
        } catch (_) { this._corruptedSkipped += 1; }
      }
      return out;
    } catch (_) {
      this._corruptedSkipped += 1;
      return [];
    }
  }

  load() {
    this._corruptedSkipped = 0;
    for (const v of Object.values(this._data)) if (v instanceof Map) v.clear();
    for (const a of this._loadArr('accounts', validateGlobalAccount)) this._data.accounts.set(a.accountId, a);
    for (const c of this._loadArr('cards', validateTokenizedCard)) this._data.cards.set(c.cardId, c);
    for (const pi of this._loadArr('paymentIntents')) if (pi && pi.intentId) this._data.paymentIntents.set(pi.intentId, pi);
    for (const cc of this._loadArr('complianceCases')) if (cc && cc.caseId) this._data.complianceCases.set(cc.caseId, cc);
    for (const dc of this._loadArr('developerClients')) if (dc && dc.clientId) this._data.developerClients.set(dc.clientId, dc);
    this._data.statements = this._loadArr('statements').slice(-1000);
    this._data.cardTransactions = this._loadArr('cardTransactions').slice(-1000);
    this._data.auditLog = this._loadArr('auditLog').slice(-1000);
    this._loaded = true;
    return this.stats();
  }

  _ensureLoaded() { if (!this._loaded) this.load(); }

  _writeAtomic(k, records) {
    assertNoPciSensitiveData(records);
    const fp = this._filePath(k);
    this.fs.mkdirSync(path.dirname(fp), { recursive: true });
    const safeRecords = redactSecrets(records);
    const payload = JSON.stringify({ version: 1, records: safeRecords }, null, 2);
    if (Buffer.byteLength(payload, 'utf8') > this.config.maxStoreFileBytes) {
      throw err('limit.exceeded', `global-platform store ${GP_STORE_FILES[k]} exceeds maxStoreFileBytes`);
    }
    const tmp = `${fp}.${process.pid}.tmp`;
    try {
      this.fs.writeFileSync(tmp, payload, 'utf8');
      this.fs.renameSync(tmp, fp);
    } catch (e) {
      try { if (this.fs.existsSync(tmp)) this.fs.unlinkSync(tmp); } catch (_) {}
      throw err('storage.write_failed', `failed to persist ${GP_STORE_FILES[k]}: ${e.message}`);
    }
  }

  _saveMap(k, idField) {
    const records = Array.from(this._data[k].values()).sort((a, b) => String(a[idField]).localeCompare(String(b[idField])));
    this._writeAtomic(k, records);
  }

  upsertAccount(a) { this._ensureLoaded(); validateGlobalAccount(a); this._data.accounts.set(a.accountId, a); this._saveMap('accounts', 'accountId'); return a; }
  getAccount(id) { this._ensureLoaded(); return this._data.accounts.get(id) || null; }
  listAccounts() { this._ensureLoaded(); return Array.from(this._data.accounts.values()); }

  appendStatement(st) { this._ensureLoaded(); this._data.statements.push(st); this._data.statements = this._data.statements.slice(-1000); this._writeAtomic('statements', this._data.statements); return st; }
  listStatements(accountId = null) { this._ensureLoaded(); return accountId ? this._data.statements.filter(s => s.accountId === accountId) : [...this._data.statements]; }

  upsertCard(c) { this._ensureLoaded(); validateTokenizedCard(c); this._data.cards.set(c.cardId, c); this._saveMap('cards', 'cardId'); return c; }
  getCard(id) { this._ensureLoaded(); return this._data.cards.get(id) || null; }
  listCards(accountId = null) { this._ensureLoaded(); const all = Array.from(this._data.cards.values()); return accountId ? all.filter(c => c.accountId === accountId) : all; }

  appendCardTx(tx) { this._ensureLoaded(); assertNoPciSensitiveData(tx); this._data.cardTransactions.push(tx); this._data.cardTransactions = this._data.cardTransactions.slice(-1000); this._writeAtomic('cardTransactions', this._data.cardTransactions); return tx; }
  listCardTx(cardId = null) { this._ensureLoaded(); return cardId ? this._data.cardTransactions.filter(t => t.cardId === cardId) : [...this._data.cardTransactions]; }

  upsertPaymentIntent(pi) { this._ensureLoaded(); this._data.paymentIntents.set(pi.intentId, pi); this._saveMap('paymentIntents', 'intentId'); return pi; }
  getPaymentIntent(id) { this._ensureLoaded(); return this._data.paymentIntents.get(id) || null; }
  listPaymentIntents() { this._ensureLoaded(); return Array.from(this._data.paymentIntents.values()); }

  upsertComplianceCase(c) { this._ensureLoaded(); this._data.complianceCases.set(c.caseId, c); this._saveMap('complianceCases', 'caseId'); return c; }
  getComplianceCase(id) { this._ensureLoaded(); return this._data.complianceCases.get(id) || null; }
  listComplianceCases() { this._ensureLoaded(); return Array.from(this._data.complianceCases.values()); }

  upsertDeveloperClient(dc) { this._ensureLoaded(); this._data.developerClients.set(dc.clientId, dc); this._saveMap('developerClients', 'clientId'); return dc; }
  getDeveloperClient(id) { this._ensureLoaded(); return this._data.developerClients.get(id) || null; }
  listDeveloperClients() { this._ensureLoaded(); return Array.from(this._data.developerClients.values()); }

  appendAudit(evt) {
    this._ensureLoaded();
    const rec = { auditId: `gpa_${this._data.auditLog.length + 1}`, timestamp: new Date().toISOString(), ...evt };
    this._data.auditLog.push(rec);
    this._data.auditLog = this._data.auditLog.slice(-1000);
    this._writeAtomic('auditLog', this._data.auditLog);
    return rec;
  }

  stats() {
    this._ensureLoaded();
    return {
      accountsCount: this._data.accounts.size,
      cardsCount: this._data.cards.size,
      paymentIntentsCount: this._data.paymentIntents.size,
      complianceCasesCount: this._data.complianceCases.size,
      developerClientsCount: this._data.developerClients.size,
      corruptedSkipped: this._corruptedSkipped,
    };
  }
}

module.exports = { GlobalPlatformStore, GP_STORE_FILES };

'use strict';

const fs = require('fs');
const path = require('path');
const { err } = require('../../../../kernel/errors');
const { validateGatewayOperation } = require('../contracts/financialSchema');
const { redactSecrets } = require('../security/credentialManager');

const GW_STORE_FILES = Object.freeze({
  operations: 'operations.json',
  events: 'normalized-events.json',
  reconciliations: 'reconciliations.json',
  audit: 'audit-log.json',
});

class GatewayStore {
  constructor(config, deps = {}) {
    this.config = config;
    this.fs = deps.fsAdapter || fs;
    this._loaded = false;
    this._corruptedSkipped = 0;
    this._data = {
      operations: new Map(),
      events: [],
      reconciliations: [],
      audit: [],
    };
  }

  _filePath(k) { return path.join(this.config.dataDir, GW_STORE_FILES[k]); }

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
    this._data.operations.clear();
    for (const op of this._loadArr('operations', validateGatewayOperation)) {
      this._data.operations.set(op.operationId, op);
    }
    this._data.events = this._loadArr('events').slice(-500);
    this._data.reconciliations = this._loadArr('reconciliations').slice(-500);
    this._data.audit = this._loadArr('audit').slice(-500);
    this._loaded = true;
    return this.stats();
  }

  _ensureLoaded() { if (!this._loaded) this.load(); }

  _writeAtomic(k, records) {
    const fp = this._filePath(k);
    this.fs.mkdirSync(path.dirname(fp), { recursive: true });
    const safeRecords = redactSecrets(records);
    const payload = JSON.stringify({ version: 1, records: safeRecords }, null, 2);
    if (Buffer.byteLength(payload, 'utf8') > this.config.maxStoreFileBytes) {
      throw err('limit.exceeded', `gateway store ${GW_STORE_FILES[k]} exceeds maxStoreFileBytes`);
    }
    const tmp = `${fp}.${process.pid}.tmp`;
    try {
      this.fs.writeFileSync(tmp, payload, 'utf8');
      this.fs.renameSync(tmp, fp);
    } catch (e) {
      try { if (this.fs.existsSync(tmp)) this.fs.unlinkSync(tmp); } catch (_) {}
      throw err('storage.write_failed', `failed to persist ${GW_STORE_FILES[k]}: ${e.message}`);
    }
  }

  upsertOperation(op) {
    this._ensureLoaded();
    validateGatewayOperation(op);
    this._data.operations.set(op.operationId, op);
    this._writeAtomic('operations', Array.from(this._data.operations.values()).sort((a, b) => a.operationId.localeCompare(b.operationId)));
    return op;
  }
  getOperation(id) { this._ensureLoaded(); return this._data.operations.get(id) || null; }
  listOperations() { this._ensureLoaded(); return Array.from(this._data.operations.values()); }

  appendEvent(evt) {
    this._ensureLoaded();
    this._data.events.push(evt);
    this._data.events = this._data.events.slice(-500);
    this._writeAtomic('events', this._data.events);
    return evt;
  }
  listEvents() { this._ensureLoaded(); return [...this._data.events]; }

  appendReconciliation(rec) {
    this._ensureLoaded();
    this._data.reconciliations.push(rec);
    this._data.reconciliations = this._data.reconciliations.slice(-500);
    this._writeAtomic('reconciliations', this._data.reconciliations);
    return rec;
  }

  appendAudit(entry) {
    this._ensureLoaded();
    this._data.audit.push({ auditId: `gwa_${this._data.audit.length + 1}`, ...entry });
    this._data.audit = this._data.audit.slice(-500);
    this._writeAtomic('audit', this._data.audit);
    return entry;
  }
  listAudit() { this._ensureLoaded(); return [...this._data.audit]; }

  stats() {
    this._ensureLoaded();
    return {
      operationsCount: this._data.operations.size,
      eventsCount: this._data.events.length,
      reconciliationsCount: this._data.reconciliations.length,
      auditCount: this._data.audit.length,
      corruptedSkipped: this._corruptedSkipped,
    };
  }
}

module.exports = { GatewayStore, GW_STORE_FILES };

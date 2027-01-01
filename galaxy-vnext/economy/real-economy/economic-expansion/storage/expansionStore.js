'use strict';

const fs = require('fs');
const path = require('path');
const { err } = require('../../../../kernel/errors');
const { validateOpportunity, validateExpandedVenture } = require('../contracts/expansionSchema');

const EXP_STORE_FILES = Object.freeze({
  opportunities: 'opportunities.json',
  ventures: 'ventures.json',
  networkLinks: 'network-links.json',
  markets: 'markets.json',
  allocations: 'capital-allocations.json',
  cycles: 'cycles.json',
  auditEvents: 'audit-events.json',
});

class ExpansionStore {
  constructor(config, deps = {}) {
    this.config = config;
    this.fs = deps.fsAdapter || fs;
    this._loaded = false;
    this._corruptedSkipped = 0;
    this._data = {
      opportunities: new Map(),
      ventures: new Map(),
      networkLinks: new Map(),
      markets: new Map(),
      allocations: new Map(),
      cycles: [],
      auditEvents: [],
    };
  }

  _filePath(key) {
    return path.join(this.config.dataDir, EXP_STORE_FILES[key]);
  }

  _loadArr(key, validator = null) {
    const fp = this._filePath(key);
    if (!this.fs.existsSync(fp)) return [];
    let parsed;
    try {
      parsed = JSON.parse(this.fs.readFileSync(fp, 'utf8'));
    } catch (_) {
      this._corruptedSkipped += 1;
      return [];
    }
    if (!parsed || !Array.isArray(parsed.records)) {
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
    this._data.opportunities.clear();
    this._data.ventures.clear();
    this._data.networkLinks.clear();
    this._data.markets.clear();
    this._data.allocations.clear();
    this._data.cycles = [];
    this._data.auditEvents = [];

    const max = this.config.maxEntriesPerCollection;
    for (const o of this._loadArr('opportunities', validateOpportunity).slice(0, max)) this._data.opportunities.set(o.opportunityId, o);
    for (const v of this._loadArr('ventures', validateExpandedVenture).slice(0, max)) this._data.ventures.set(v.ventureId, v);
    for (const l of this._loadArr('networkLinks').slice(0, max)) if (l && l.linkId) this._data.networkLinks.set(l.linkId, l);
    for (const m of this._loadArr('markets').slice(0, max)) if (m && m.marketId) this._data.markets.set(m.marketId, m);
    for (const a of this._loadArr('allocations').slice(0, max)) if (a && a.allocationId) this._data.allocations.set(a.allocationId, a);
    this._data.cycles = this._loadArr('cycles').slice(-max);
    this._data.auditEvents = this._loadArr('auditEvents').slice(-max);

    this._loaded = true;
    return this.stats();
  }

  _ensureLoaded() { if (!this._loaded) this.load(); }

  _writeAtomic(key, body) {
    const fp = this._filePath(key);
    this.fs.mkdirSync(path.dirname(fp), { recursive: true });
    const payload = JSON.stringify(body, null, 2);
    if (Buffer.byteLength(payload, 'utf8') > this.config.maxStoreFileBytes) {
      throw err('limit.exceeded', `store file ${EXP_STORE_FILES[key]} exceeds maxStoreFileBytes`);
    }
    const tmp = `${fp}.${process.pid}.tmp`;
    try {
      this.fs.writeFileSync(tmp, payload, 'utf8');
      this.fs.renameSync(tmp, fp);
    } catch (e) {
      try { if (this.fs.existsSync(tmp)) this.fs.unlinkSync(tmp); } catch (_) {}
      throw err('storage.write_failed', `failed to persist ${EXP_STORE_FILES[key]}: ${e.message}`);
    }
  }

  _saveMap(key, idField) {
    const records = Array.from(this._data[key].values()).sort((a, b) => String(a[idField]).localeCompare(String(b[idField])));
    this._writeAtomic(key, { version: 1, records });
  }

  upsertOpportunity(o) { this._ensureLoaded(); validateOpportunity(o); this._data.opportunities.set(o.opportunityId, o); this._saveMap('opportunities', 'opportunityId'); return o; }
  getOpportunity(id) { this._ensureLoaded(); return this._data.opportunities.get(id) || null; }
  listOpportunities() { this._ensureLoaded(); return Array.from(this._data.opportunities.values()).sort((a, b) => a.opportunityId.localeCompare(b.opportunityId)); }

  upsertVenture(v) { this._ensureLoaded(); validateExpandedVenture(v); this._data.ventures.set(v.ventureId, v); this._saveMap('ventures', 'ventureId'); return v; }
  getVenture(id) { this._ensureLoaded(); return this._data.ventures.get(id) || null; }
  listVentures() { this._ensureLoaded(); return Array.from(this._data.ventures.values()).sort((a, b) => a.ventureId.localeCompare(b.ventureId)); }

  upsertNetworkLink(l) { this._ensureLoaded(); this._data.networkLinks.set(l.linkId, l); this._saveMap('networkLinks', 'linkId'); return l; }
  listNetworkLinks() { this._ensureLoaded(); return Array.from(this._data.networkLinks.values()).sort((a, b) => a.linkId.localeCompare(b.linkId)); }

  upsertMarket(m) { this._ensureLoaded(); this._data.markets.set(m.marketId, m); this._saveMap('markets', 'marketId'); return m; }
  listMarkets() { this._ensureLoaded(); return Array.from(this._data.markets.values()).sort((a, b) => a.marketId.localeCompare(b.marketId)); }

  upsertAllocation(a) { this._ensureLoaded(); this._data.allocations.set(a.allocationId, a); this._saveMap('allocations', 'allocationId'); return a; }
  listAllocations() { this._ensureLoaded(); return Array.from(this._data.allocations.values()).sort((a, b) => a.allocationId.localeCompare(b.allocationId)); }

  appendCycle(c) {
    this._ensureLoaded();
    this._data.cycles.push(c);
    this._data.cycles = this._data.cycles.slice(-this.config.maxEntriesPerCollection);
    this._writeAtomic('cycles', { version: 1, records: this._data.cycles });
    return c;
  }
  listCycles() { this._ensureLoaded(); return [...this._data.cycles]; }

  appendAuditEvent(evt) {
    this._ensureLoaded();
    const rec = {
      auditId: evt.auditId || `exp_aud_${this._data.auditEvents.length + 1}`,
      timestamp: evt.timestamp || new Date().toISOString(),
      kind: evt.kind,
      details: evt.details || {},
    };
    this._data.auditEvents.push(rec);
    this._data.auditEvents = this._data.auditEvents.slice(-this.config.maxEntriesPerCollection);
    this._writeAtomic('auditEvents', { version: 1, records: this._data.auditEvents });
    return rec;
  }

  stats() {
    this._ensureLoaded();
    return {
      opportunitiesCount: this._data.opportunities.size,
      venturesCount: this._data.ventures.size,
      networkLinksCount: this._data.networkLinks.size,
      marketsCount: this._data.markets.size,
      allocationsCount: this._data.allocations.size,
      cyclesCount: this._data.cycles.length,
      corruptedSkipped: this._corruptedSkipped,
    };
  }
}

module.exports = { ExpansionStore, EXP_STORE_FILES };

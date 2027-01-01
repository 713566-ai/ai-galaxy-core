'use strict';

const fs = require('fs');
const path = require('path');
const { err } = require('../../../../kernel/errors');

const IS_STORE_FILES = Object.freeze({
  regions: 'regions.json',
  systems: 'systems.json',
  jumpGates: 'jump-gates.json',
  contracts: 'trade-contracts.json',
  corporations: 'corporations.json',
  colonies: 'colonies.json',
  events: 'interstellar-events.json',
});

class InterstellarStore {
  constructor(config, deps = {}) {
    this.config = config;
    this.fs = deps.fsAdapter || fs;
    this._loaded = false;
    this._corruptedSkipped = 0;
    this._data = {
      regions: new Map(),
      systems: new Map(),
      jumpGates: new Map(),
      contracts: new Map(),
      corporations: new Map(),
      colonies: new Map(),
      events: [],
    };
  }

  _filePath(k) { return path.join(this.config.dataDir, IS_STORE_FILES[k]); }

  _loadArr(k) {
    const fp = this._filePath(k);
    if (!this.fs.existsSync(fp)) return [];
    try {
      const p = JSON.parse(this.fs.readFileSync(fp, 'utf8'));
      if (!p || !Array.isArray(p.records)) { this._corruptedSkipped += 1; return []; }
      return p.records;
    } catch (_) {
      this._corruptedSkipped += 1;
      return [];
    }
  }

  load() {
    this._corruptedSkipped = 0;
    for (const v of Object.values(this._data)) if (v instanceof Map) v.clear();
    this._data.events = [];
    for (const r of this._loadArr('regions')) if (r && r.regionId) this._data.regions.set(r.regionId, r);
    for (const s of this._loadArr('systems')) if (s && s.systemId) this._data.systems.set(s.systemId, s);
    for (const g of this._loadArr('jumpGates')) if (g && g.gateId) this._data.jumpGates.set(g.gateId, g);
    for (const c of this._loadArr('contracts')) if (c && c.contractId) this._data.contracts.set(c.contractId, c);
    for (const corp of this._loadArr('corporations')) if (corp && corp.corporationId) this._data.corporations.set(corp.corporationId, corp);
    for (const col of this._loadArr('colonies')) if (col && col.colonyId) this._data.colonies.set(col.colonyId, col);
    this._data.events = this._loadArr('events').slice(-500);
    this._loaded = true;
    return this.stats();
  }

  _ensureLoaded() { if (!this._loaded) this.load(); }

  _writeAtomic(k, records) {
    const fp = this._filePath(k);
    this.fs.mkdirSync(path.dirname(fp), { recursive: true });
    const payload = JSON.stringify({ version: 1, records }, null, 2);
    if (Buffer.byteLength(payload, 'utf8') > this.config.maxStoreFileBytes) {
      throw err('limit.exceeded', `interstellar store ${IS_STORE_FILES[k]} exceeds maxStoreFileBytes`);
    }
    const tmp = `${fp}.${process.pid}.tmp`;
    try {
      this.fs.writeFileSync(tmp, payload, 'utf8');
      this.fs.renameSync(tmp, fp);
    } catch (e) {
      try { if (this.fs.existsSync(tmp)) this.fs.unlinkSync(tmp); } catch (_) {}
      throw err('storage.write_failed', `failed to persist ${IS_STORE_FILES[k]}: ${e.message}`);
    }
  }

  _saveMap(k, idField) {
    const records = Array.from(this._data[k].values()).sort((a, b) => String(a[idField]).localeCompare(String(b[idField])));
    this._writeAtomic(k, records);
  }

  upsertRegion(r) { this._ensureLoaded(); this._data.regions.set(r.regionId, r); this._saveMap('regions', 'regionId'); return r; }
  getRegion(id) { this._ensureLoaded(); return this._data.regions.get(id) || null; }
  listRegions() { this._ensureLoaded(); return Array.from(this._data.regions.values()); }

  upsertSystem(s) { this._ensureLoaded(); this._data.systems.set(s.systemId, s); this._saveMap('systems', 'systemId'); return s; }
  getSystem(id) { this._ensureLoaded(); return this._data.systems.get(id) || null; }
  listSystems() { this._ensureLoaded(); return Array.from(this._data.systems.values()); }

  upsertJumpGate(g) { this._ensureLoaded(); this._data.jumpGates.set(g.gateId, g); this._saveMap('jumpGates', 'gateId'); return g; }
  listJumpGates() { this._ensureLoaded(); return Array.from(this._data.jumpGates.values()); }

  upsertContract(c) { this._ensureLoaded(); this._data.contracts.set(c.contractId, c); this._saveMap('contracts', 'contractId'); return c; }
  getContract(id) { this._ensureLoaded(); return this._data.contracts.get(id) || null; }
  listContracts() { this._ensureLoaded(); return Array.from(this._data.contracts.values()); }

  upsertCorporation(c) { this._ensureLoaded(); this._data.corporations.set(c.corporationId, c); this._saveMap('corporations', 'corporationId'); return c; }
  getCorporation(id) { this._ensureLoaded(); return this._data.corporations.get(id) || null; }
  listCorporations() { this._ensureLoaded(); return Array.from(this._data.corporations.values()); }

  upsertColony(c) { this._ensureLoaded(); this._data.colonies.set(c.colonyId, c); this._saveMap('colonies', 'colonyId'); return c; }
  getColony(id) { this._ensureLoaded(); return this._data.colonies.get(id) || null; }
  listColonies() { this._ensureLoaded(); return Array.from(this._data.colonies.values()); }

  appendEvent(evt) {
    this._ensureLoaded();
    const rec = { eventId: evt.eventId || `isevt_${this._data.events.length + 1}`, timestamp: evt.timestamp || new Date().toISOString(), ...evt };
    this._data.events.push(rec);
    this._data.events = this._data.events.slice(-500);
    this._writeAtomic('events', this._data.events);
    return rec;
  }

  stats() {
    this._ensureLoaded();
    return {
      regionsCount: this._data.regions.size,
      systemsCount: this._data.systems.size,
      jumpGatesCount: this._data.jumpGates.size,
      contractsCount: this._data.contracts.size,
      corporationsCount: this._data.corporations.size,
      coloniesCount: this._data.colonies.size,
      eventsCount: this._data.events.length,
      corruptedSkipped: this._corruptedSkipped,
    };
  }
}

module.exports = { InterstellarStore, IS_STORE_FILES };

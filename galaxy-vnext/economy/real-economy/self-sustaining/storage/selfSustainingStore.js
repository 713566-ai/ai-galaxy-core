'use strict';

const fs = require('fs');
const path = require('path');
const { err } = require('../../../../kernel/errors');
const { validateDepartment } = require('../contracts/organizationSchema');
const { validateVenture } = require('../contracts/ventureSchema');

const SS_STORE_FILES = Object.freeze({
  organization: 'organization.json',
  departments: 'departments.json',
  ventures: 'ventures.json',
  portfolio: 'portfolio.json',
  resourceAllocations: 'resource-allocations.json',
  operatingProcesses: 'operating-processes.json',
  performance: 'performance.json',
  reinvestment: 'reinvestment.json',
  scalingDecisions: 'scaling-decisions.json',
  restructuring: 'restructuring.json',
  coordinationEvents: 'coordination-events.json',
  resilienceReports: 'resilience-reports.json',
  auditEvents: 'audit-events.json',
});

class SelfSustainingStore {
  constructor(config, deps = {}) {
    this.config = config;
    this.fs = deps.fsAdapter || fs;
    this._loaded = false;
    this._corruptedSkipped = 0;
    this._data = {
      organization: null,
      departments: new Map(),
      ventures: new Map(),
      portfolio: null,
      resourceAllocations: new Map(),
      operatingProcesses: new Map(),
      performance: new Map(),
      reinvestment: new Map(),
      scalingDecisions: new Map(),
      restructuring: new Map(),
      coordinationEvents: [],
      resilienceReports: [],
      auditEvents: [],
    };
  }

  _filePath(key) {
    return path.join(this.config.dataDir, SS_STORE_FILES[key]);
  }

  _loadObj(key) {
    const fp = this._filePath(key);
    if (!this.fs.existsSync(fp)) return null;
    try {
      return JSON.parse(this.fs.readFileSync(fp, 'utf8'));
    } catch (_) {
      this._corruptedSkipped += 1;
      return null;
    }
  }

  _loadArr(key, validator = null) {
    const parsed = this._loadObj(key);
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
    this._data.coordinationEvents = [];
    this._data.resilienceReports = [];
    this._data.auditEvents = [];

    const org = this._loadObj('organization');
    this._data.organization = org && org.data ? org.data : null;
    const port = this._loadObj('portfolio');
    this._data.portfolio = port && port.data ? port.data : null;

    const max = this.config.maxEntriesPerCollection;
    for (const d of this._loadArr('departments', validateDepartment).slice(0, this.config.maxDepartments)) this._data.departments.set(d.departmentId, d);
    for (const v of this._loadArr('ventures', validateVenture).slice(0, this.config.maxVentures)) this._data.ventures.set(v.ventureId, v);
    for (const a of this._loadArr('resourceAllocations').slice(0, max)) if (a && a.allocationId) this._data.resourceAllocations.set(a.allocationId, a);
    for (const p of this._loadArr('operatingProcesses').slice(0, max)) if (p && p.processId) this._data.operatingProcesses.set(p.processId, p);
    for (const pf of this._loadArr('performance').slice(0, max)) if (pf && pf.perfId) this._data.performance.set(pf.perfId, pf);
    for (const ri of this._loadArr('reinvestment').slice(0, max)) if (ri && ri.reinvestmentId) this._data.reinvestment.set(ri.reinvestmentId, ri);
    for (const sc of this._loadArr('scalingDecisions').slice(0, max)) if (sc && sc.decisionId) this._data.scalingDecisions.set(sc.decisionId, sc);
    for (const rs of this._loadArr('restructuring').slice(0, max)) if (rs && rs.restructuringId) this._data.restructuring.set(rs.restructuringId, rs);

    this._data.coordinationEvents = this._loadArr('coordinationEvents').slice(-max);
    this._data.resilienceReports = this._loadArr('resilienceReports').slice(-max);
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
      throw err('limit.exceeded', `store file ${SS_STORE_FILES[key]} exceeds maxStoreFileBytes`);
    }
    const tmp = `${fp}.${process.pid}.tmp`;
    try {
      this.fs.writeFileSync(tmp, payload, 'utf8');
      this.fs.renameSync(tmp, fp);
    } catch (e) {
      try { if (this.fs.existsSync(tmp)) this.fs.unlinkSync(tmp); } catch (_) {}
      throw err('storage.write_failed', `failed to persist ${SS_STORE_FILES[key]}: ${e.message}`);
    }
  }

  _saveMap(key, idField) {
    const records = Array.from(this._data[key].values()).sort((a, b) => String(a[idField]).localeCompare(String(b[idField])));
    this._writeAtomic(key, { version: 1, records });
  }

  saveOrganization(data) { this._ensureLoaded(); this._data.organization = data; this._writeAtomic('organization', { version: 1, data }); return data; }
  getOrganization() { this._ensureLoaded(); return this._data.organization; }

  savePortfolio(data) { this._ensureLoaded(); this._data.portfolio = data; this._writeAtomic('portfolio', { version: 1, data }); return data; }
  getPortfolio() { this._ensureLoaded(); return this._data.portfolio; }

  upsertDepartment(d) { this._ensureLoaded(); validateDepartment(d); this._data.departments.set(d.departmentId, d); this._saveMap('departments', 'departmentId'); return d; }
  getDepartment(id) { this._ensureLoaded(); return this._data.departments.get(id) || null; }
  listDepartments() { this._ensureLoaded(); return Array.from(this._data.departments.values()).sort((a, b) => a.departmentId.localeCompare(b.departmentId)); }

  upsertVenture(v) { this._ensureLoaded(); validateVenture(v); this._data.ventures.set(v.ventureId, v); this._saveMap('ventures', 'ventureId'); return v; }
  getVenture(id) { this._ensureLoaded(); return this._data.ventures.get(id) || null; }
  listVentures() { this._ensureLoaded(); return Array.from(this._data.ventures.values()).sort((a, b) => a.ventureId.localeCompare(b.ventureId)); }

  upsertResourceAllocation(a) { this._ensureLoaded(); this._data.resourceAllocations.set(a.allocationId, a); this._saveMap('resourceAllocations', 'allocationId'); return a; }
  listResourceAllocations() { this._ensureLoaded(); return Array.from(this._data.resourceAllocations.values()).sort((a, b) => a.allocationId.localeCompare(b.allocationId)); }

  upsertOperatingProcess(p) { this._ensureLoaded(); this._data.operatingProcesses.set(p.processId, p); this._saveMap('operatingProcesses', 'processId'); return p; }
  getOperatingProcess(id) { this._ensureLoaded(); return this._data.operatingProcesses.get(id) || null; }
  listOperatingProcesses() { this._ensureLoaded(); return Array.from(this._data.operatingProcesses.values()).sort((a, b) => a.processId.localeCompare(b.processId)); }

  upsertPerformance(pf) { this._ensureLoaded(); this._data.performance.set(pf.perfId, pf); this._saveMap('performance', 'perfId'); return pf; }
  listPerformance() { this._ensureLoaded(); return Array.from(this._data.performance.values()); }

  upsertReinvestment(ri) { this._ensureLoaded(); this._data.reinvestment.set(ri.reinvestmentId, ri); this._saveMap('reinvestment', 'reinvestmentId'); return ri; }
  listReinvestment() { this._ensureLoaded(); return Array.from(this._data.reinvestment.values()); }

  upsertScalingDecision(sc) { this._ensureLoaded(); this._data.scalingDecisions.set(sc.decisionId, sc); this._saveMap('scalingDecisions', 'decisionId'); return sc; }
  listScalingDecisions() { this._ensureLoaded(); return Array.from(this._data.scalingDecisions.values()); }

  upsertRestructuring(rs) { this._ensureLoaded(); this._data.restructuring.set(rs.restructuringId, rs); this._saveMap('restructuring', 'restructuringId'); return rs; }
  listRestructuring() { this._ensureLoaded(); return Array.from(this._data.restructuring.values()); }

  appendCoordinationEvent(evt) {
    this._ensureLoaded();
    this._data.coordinationEvents.push(evt);
    this._data.coordinationEvents = this._data.coordinationEvents.slice(-this.config.maxEntriesPerCollection);
    this._writeAtomic('coordinationEvents', { version: 1, records: this._data.coordinationEvents });
    return evt;
  }
  listCoordinationEvents() { this._ensureLoaded(); return [...this._data.coordinationEvents]; }

  appendResilienceReport(rep) {
    this._ensureLoaded();
    this._data.resilienceReports.push(rep);
    this._data.resilienceReports = this._data.resilienceReports.slice(-this.config.maxEntriesPerCollection);
    this._writeAtomic('resilienceReports', { version: 1, records: this._data.resilienceReports });
    return rep;
  }
  listResilienceReports() { this._ensureLoaded(); return [...this._data.resilienceReports]; }

  appendAuditEvent(evt) {
    this._ensureLoaded();
    const rec = {
      auditId: evt.auditId || `ss_aud_${this._data.auditEvents.length + 1}`,
      timestamp: evt.timestamp || new Date().toISOString(),
      kind: evt.kind,
      details: evt.details || {},
    };
    this._data.auditEvents.push(rec);
    this._data.auditEvents = this._data.auditEvents.slice(-this.config.maxEntriesPerCollection);
    this._writeAtomic('auditEvents', { version: 1, records: this._data.auditEvents });
    return rec;
  }
  listAuditEvents() { this._ensureLoaded(); return [...this._data.auditEvents]; }

  stats() {
    this._ensureLoaded();
    return {
      hasOrganization: Boolean(this._data.organization),
      departmentsCount: this._data.departments.size,
      venturesCount: this._data.ventures.size,
      allocationsCount: this._data.resourceAllocations.size,
      processesCount: this._data.operatingProcesses.size,
      auditEventsCount: this._data.auditEvents.length,
      corruptedSkipped: this._corruptedSkipped,
    };
  }
}

module.exports = { SelfSustainingStore, SS_STORE_FILES };

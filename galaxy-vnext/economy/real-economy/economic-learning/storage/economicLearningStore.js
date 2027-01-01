'use strict';

const fs = require('fs');
const path = require('path');
const { err } = require('../../../../kernel/errors');
const { validateExperienceRecord, validateLearnedStrategy } = require('../contracts/learningSchema');

const EL_STORE_FILES = Object.freeze({
  experiences: 'experiences.json',
  strategies: 'learned-strategies.json',
  predictions: 'predictions.json',
  adaptations: 'adaptations.json',
  cycles: 'improvement-cycles.json',
  auditEvents: 'audit-events.json',
});

class EconomicLearningStore {
  constructor(config, deps = {}) {
    this.config = config;
    this.fs = deps.fsAdapter || fs;
    this._loaded = false;
    this._corruptedSkipped = 0;
    this._data = {
      experiences: new Map(),
      strategies: new Map(),
      predictions: [],
      adaptations: new Map(),
      cycles: [],
      auditEvents: [],
    };
  }

  _filePath(key) {
    return path.join(this.config.dataDir, EL_STORE_FILES[key]);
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
    this._data.experiences.clear();
    this._data.strategies.clear();
    this._data.adaptations.clear();
    this._data.predictions = [];
    this._data.cycles = [];
    this._data.auditEvents = [];

    const max = this.config.maxEntriesPerCollection;
    for (const e of this._loadArr('experiences', validateExperienceRecord).slice(-max)) {
      this._data.experiences.set(e.experienceId, e);
    }
    for (const s of this._loadArr('strategies', validateLearnedStrategy).slice(0, max)) {
      this._data.strategies.set(s.strategyId, s);
    }
    for (const a of this._loadArr('adaptations').slice(-max)) {
      if (a && a.adaptationId) this._data.adaptations.set(a.adaptationId, a);
    }
    this._data.predictions = this._loadArr('predictions').slice(-max);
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
      throw err('limit.exceeded', `store file ${EL_STORE_FILES[key]} exceeds maxStoreFileBytes`);
    }
    const tmp = `${fp}.${process.pid}.tmp`;
    try {
      this.fs.writeFileSync(tmp, payload, 'utf8');
      this.fs.renameSync(tmp, fp);
    } catch (e) {
      try { if (this.fs.existsSync(tmp)) this.fs.unlinkSync(tmp); } catch (_) {}
      throw err('storage.write_failed', `failed to persist ${EL_STORE_FILES[key]}: ${e.message}`);
    }
  }

  _saveMap(key, idField) {
    const records = Array.from(this._data[key].values()).sort((a, b) => String(a[idField]).localeCompare(String(b[idField])));
    this._writeAtomic(key, { version: 1, records });
  }

  upsertExperience(exp) {
    this._ensureLoaded();
    validateExperienceRecord(exp);
    this._data.experiences.set(exp.experienceId, exp);
    this._saveMap('experiences', 'experienceId');
    return exp;
  }
  getExperience(id) { this._ensureLoaded(); return this._data.experiences.get(id) || null; }
  listExperiences() { this._ensureLoaded(); return Array.from(this._data.experiences.values()).sort((a, b) => a.experienceId.localeCompare(b.experienceId)); }

  upsertStrategy(st) {
    this._ensureLoaded();
    validateLearnedStrategy(st);
    this._data.strategies.set(st.strategyId, st);
    this._saveMap('strategies', 'strategyId');
    return st;
  }
  getStrategy(id) { this._ensureLoaded(); return this._data.strategies.get(id) || null; }
  listStrategies() { this._ensureLoaded(); return Array.from(this._data.strategies.values()).sort((a, b) => a.strategyId.localeCompare(b.strategyId)); }

  upsertAdaptation(ad) {
    this._ensureLoaded();
    this._data.adaptations.set(ad.adaptationId, ad);
    this._saveMap('adaptations', 'adaptationId');
    return ad;
  }
  listAdaptations() { this._ensureLoaded(); return Array.from(this._data.adaptations.values()).sort((a, b) => a.adaptationId.localeCompare(b.adaptationId)); }

  appendPrediction(pred) {
    this._ensureLoaded();
    this._data.predictions.push(pred);
    this._data.predictions = this._data.predictions.slice(-this.config.maxEntriesPerCollection);
    this._writeAtomic('predictions', { version: 1, records: this._data.predictions });
    return pred;
  }
  listPredictions() { this._ensureLoaded(); return [...this._data.predictions]; }

  appendCycle(cyc) {
    this._ensureLoaded();
    this._data.cycles.push(cyc);
    this._data.cycles = this._data.cycles.slice(-this.config.maxEntriesPerCollection);
    this._writeAtomic('cycles', { version: 1, records: this._data.cycles });
    return cyc;
  }
  listCycles() { this._ensureLoaded(); return [...this._data.cycles]; }

  appendAuditEvent(evt) {
    this._ensureLoaded();
    const rec = {
      auditId: evt.auditId || `el_aud_${this._data.auditEvents.length + 1}`,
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
      experiencesCount: this._data.experiences.size,
      strategiesCount: this._data.strategies.size,
      adaptationsCount: this._data.adaptations.size,
      predictionsCount: this._data.predictions.length,
      cyclesCount: this._data.cycles.length,
      corruptedSkipped: this._corruptedSkipped,
    };
  }
}

module.exports = { EconomicLearningStore, EL_STORE_FILES };

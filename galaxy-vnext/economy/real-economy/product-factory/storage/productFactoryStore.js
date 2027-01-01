'use strict';

const fs = require('fs');
const path = require('path');
const { err } = require('../../../../kernel/errors');
const { validateProduct } = require('../contracts/productSchema');
const { validateSpecification } = require('../contracts/requirementSchema');
const { validateEngineeringTask, validateBuild } = require('../contracts/buildSchema');
const { validateArtifact } = require('../contracts/artifactSchema');
const { validateQualityReport } = require('../contracts/qualitySchema');

const STORE_FILES = Object.freeze({
  products: 'products.json',
  specifications: 'specifications.json',
  tasks: 'engineering-tasks.json',
  builds: 'builds.json',
  artifacts: 'artifacts.json',
  qualityReports: 'quality-reports.json',
  history: 'production-history.json',
});

class ProductFactoryStore {
  constructor(config, deps = {}) {
    this.config = config;
    this.fs = deps.fsAdapter || fs;
    this._loaded = false;
    this._corruptedSkipped = 0;
    this._data = {
      products: new Map(),
      specifications: new Map(),
      tasks: new Map(),
      builds: new Map(),
      artifacts: new Map(),
      qualityReports: new Map(),
      history: [],
    };
  }

  _filePath(key) {
    return path.join(this.config.dataDir, STORE_FILES[key]);
  }

  _loadJsonArray(key, validator) {
    const fp = this._filePath(key);
    if (!this.fs.existsSync(fp)) return [];
    let parsed;
    try {
      const raw = this.fs.readFileSync(fp, 'utf8');
      parsed = JSON.parse(raw);
    } catch (_) {
      this._corruptedSkipped += 1;
      return [];
    }
    if (!parsed || !Array.isArray(parsed.records)) {
      this._corruptedSkipped += 1;
      return [];
    }
    const valid = [];
    for (const rec of parsed.records) {
      try {
        if (validator) validator(rec);
        valid.push(rec);
      } catch (_) {
        this._corruptedSkipped += 1;
      }
    }
    return valid;
  }

  load() {
    this._corruptedSkipped = 0;
    this._data.products.clear();
    this._data.specifications.clear();
    this._data.tasks.clear();
    this._data.builds.clear();
    this._data.artifacts.clear();
    this._data.qualityReports.clear();
    this._data.history = [];

    for (const p of this._loadJsonArray('products', validateProduct).slice(0, this.config.maxProducts)) {
      this._data.products.set(p.productId, p);
    }
    for (const s of this._loadJsonArray('specifications', validateSpecification).slice(0, this.config.maxSpecifications)) {
      this._data.specifications.set(s.productId, s);
    }
    for (const t of this._loadJsonArray('tasks', validateEngineeringTask).slice(0, this.config.maxTasks)) {
      this._data.tasks.set(t.taskId, t);
    }
    for (const b of this._loadJsonArray('builds', validateBuild).slice(0, this.config.maxBuilds)) {
      this._data.builds.set(b.buildId, b);
    }
    for (const a of this._loadJsonArray('artifacts', validateArtifact).slice(0, this.config.maxArtifacts)) {
      this._data.artifacts.set(a.artifactId, a);
    }
    for (const q of this._loadJsonArray('qualityReports', validateQualityReport).slice(0, this.config.maxQualityReports)) {
      this._data.qualityReports.set(q.reportId, q);
    }
    const hist = this._loadJsonArray('history', h => {
      if (!h || typeof h !== 'object' || typeof h.eventId !== 'string') throw new Error('invalid history');
    });
    this._data.history = hist.slice(-this.config.maxHistory);
    this._loaded = true;
    return this.stats();
  }

  _ensureLoaded() {
    if (!this._loaded) this.load();
  }

  _writeAtomic(key, records) {
    const fp = this._filePath(key);
    this.fs.mkdirSync(path.dirname(fp), { recursive: true });
    const payload = JSON.stringify({
      version: 1,
      records,
    }, null, 2);
    const bytes = Buffer.byteLength(payload, 'utf8');
    if (bytes > this.config.maxStoreFileBytes) {
      throw err('limit.exceeded', `store file ${STORE_FILES[key]} size (${bytes}) exceeds maxStoreFileBytes`);
    }
    const tmp = `${fp}.${process.pid}.tmp`;
    try {
      this.fs.writeFileSync(tmp, payload, 'utf8');
      this.fs.renameSync(tmp, fp);
    } catch (e) {
      try { if (this.fs.existsSync(tmp)) this.fs.unlinkSync(tmp); } catch (_) {}
      throw err('storage.write_failed', `failed to persist ${STORE_FILES[key]}: ${e.message}`, { code: e.code });
    }
  }

  saveAll() {
    this._ensureLoaded();
    this._writeAtomic('products', Array.from(this._data.products.values()).sort((a, b) => a.productId.localeCompare(b.productId)));
    this._writeAtomic('specifications', Array.from(this._data.specifications.values()).sort((a, b) => a.productId.localeCompare(b.productId)));
    this._writeAtomic('tasks', Array.from(this._data.tasks.values()).sort((a, b) => a.taskId.localeCompare(b.taskId)));
    this._writeAtomic('builds', Array.from(this._data.builds.values()).sort((a, b) => a.buildId.localeCompare(b.buildId)));
    this._writeAtomic('artifacts', Array.from(this._data.artifacts.values()).sort((a, b) => a.artifactId.localeCompare(b.artifactId)));
    this._writeAtomic('qualityReports', Array.from(this._data.qualityReports.values()).sort((a, b) => a.reportId.localeCompare(b.reportId)));
    this._writeAtomic('history', this._data.history);
  }

  upsertProduct(prod) {
    this._ensureLoaded();
    validateProduct(prod);
    if (!this._data.products.has(prod.productId) && this._data.products.size >= this.config.maxProducts) {
      throw err('limit.exceeded', 'maxProducts limit reached');
    }
    this._data.products.set(prod.productId, prod);
    this._writeAtomic('products', Array.from(this._data.products.values()).sort((a, b) => a.productId.localeCompare(b.productId)));
    return prod;
  }

  getProduct(productId) { this._ensureLoaded(); return this._data.products.get(productId) || null; }
  listProducts() { this._ensureLoaded(); return Array.from(this._data.products.values()).sort((a, b) => a.productId.localeCompare(b.productId)); }

  upsertSpecification(spec) {
    this._ensureLoaded();
    validateSpecification(spec);
    if (!this._data.specifications.has(spec.productId) && this._data.specifications.size >= this.config.maxSpecifications) {
      throw err('limit.exceeded', 'maxSpecifications limit reached');
    }
    this._data.specifications.set(spec.productId, spec);
    this._writeAtomic('specifications', Array.from(this._data.specifications.values()).sort((a, b) => a.productId.localeCompare(b.productId)));
    return spec;
  }

  getSpecification(productId) { this._ensureLoaded(); return this._data.specifications.get(productId) || null; }

  upsertTask(task) {
    this._ensureLoaded();
    validateEngineeringTask(task);
    if (!this._data.tasks.has(task.taskId) && this._data.tasks.size >= this.config.maxTasks) {
      throw err('limit.exceeded', 'maxTasks limit reached');
    }
    this._data.tasks.set(task.taskId, task);
    this._writeAtomic('tasks', Array.from(this._data.tasks.values()).sort((a, b) => a.taskId.localeCompare(b.taskId)));
    return task;
  }

  listTasks(productId = null) {
    this._ensureLoaded();
    let arr = Array.from(this._data.tasks.values());
    if (productId) arr = arr.filter(t => t.productId === productId);
    return arr.sort((a, b) => a.taskId.localeCompare(b.taskId));
  }

  upsertBuild(build) {
    this._ensureLoaded();
    validateBuild(build);
    if (!this._data.builds.has(build.buildId) && this._data.builds.size >= this.config.maxBuilds) {
      throw err('limit.exceeded', 'maxBuilds limit reached');
    }
    this._data.builds.set(build.buildId, build);
    this._writeAtomic('builds', Array.from(this._data.builds.values()).sort((a, b) => a.buildId.localeCompare(b.buildId)));
    return build;
  }

  getBuild(buildId) { this._ensureLoaded(); return this._data.builds.get(buildId) || null; }
  listBuilds(productId = null) {
    this._ensureLoaded();
    let arr = Array.from(this._data.builds.values());
    if (productId) arr = arr.filter(b => b.productId === productId);
    return arr.sort((a, b) => a.buildId.localeCompare(b.buildId));
  }

  upsertArtifact(art) {
    this._ensureLoaded();
    validateArtifact(art);
    if (!this._data.artifacts.has(art.artifactId) && this._data.artifacts.size >= this.config.maxArtifacts) {
      throw err('limit.exceeded', 'maxArtifacts limit reached');
    }
    this._data.artifacts.set(art.artifactId, art);
    this._writeAtomic('artifacts', Array.from(this._data.artifacts.values()).sort((a, b) => a.artifactId.localeCompare(b.artifactId)));
    return art;
  }

  listArtifacts(productId = null) {
    this._ensureLoaded();
    let arr = Array.from(this._data.artifacts.values());
    if (productId) arr = arr.filter(a => a.productId === productId);
    return arr.sort((a, b) => a.artifactId.localeCompare(b.artifactId));
  }

  upsertQualityReport(rep) {
    this._ensureLoaded();
    validateQualityReport(rep);
    if (!this._data.qualityReports.has(rep.reportId) && this._data.qualityReports.size >= this.config.maxQualityReports) {
      throw err('limit.exceeded', 'maxQualityReports limit reached');
    }
    this._data.qualityReports.set(rep.reportId, rep);
    this._writeAtomic('qualityReports', Array.from(this._data.qualityReports.values()).sort((a, b) => a.reportId.localeCompare(b.reportId)));
    return rep;
  }

  listQualityReports(productId = null) {
    this._ensureLoaded();
    let arr = Array.from(this._data.qualityReports.values());
    if (productId) arr = arr.filter(r => r.productId === productId);
    return arr.sort((a, b) => a.reportId.localeCompare(b.reportId));
  }

  appendHistory(event) {
    this._ensureLoaded();
    const entry = {
      eventId: event.eventId || `pf_evt_${this._data.history.length + 1}`,
      timestamp: event.timestamp || new Date().toISOString(),
      productId: event.productId || null,
      kind: event.kind,
      details: event.details || {},
    };
    this._data.history.push(entry);
    if (this._data.history.length > this.config.maxHistory) {
      this._data.history = this._data.history.slice(-this.config.maxHistory);
    }
    this._writeAtomic('history', this._data.history);
    return entry;
  }

  listHistory(productId = null) {
    this._ensureLoaded();
    return productId ? this._data.history.filter(h => h.productId === productId) : [...this._data.history];
  }

  stats() {
    this._ensureLoaded();
    return {
      productsCount: this._data.products.size,
      specificationsCount: this._data.specifications.size,
      tasksCount: this._data.tasks.size,
      buildsCount: this._data.builds.size,
      artifactsCount: this._data.artifacts.size,
      qualityReportsCount: this._data.qualityReports.size,
      historyCount: this._data.history.length,
      corruptedSkipped: this._corruptedSkipped,
    };
  }
}

module.exports = { ProductFactoryStore, STORE_FILES };

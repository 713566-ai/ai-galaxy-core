'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

class EvaluationStore {
  constructor(storePath, maxHistoryPerTech = 30) {
    this.storePath = storePath;
    this.maxHistoryPerTech = Math.max(5, Number(maxHistoryPerTech) || 30);
    this._reportsById = new Map();
    this._historyByTech = new Map(); // techId -> [reportId, ...]
    this._loaded = false;
    this._corruptedCount = 0;
  }

  _ensureLoaded() {
    if (!this._loaded) this.load();
  }

  load() {
    this._reportsById.clear();
    this._historyByTech.clear();
    this._corruptedCount = 0;
    if (!fs.existsSync(this.storePath)) {
      this._loaded = true;
      return { loaded: 0, corrupted: 0 };
    }
    try {
      const parsed = JSON.parse(fs.readFileSync(this.storePath, 'utf8'));
      const reports = parsed && Array.isArray(parsed.reports) ? parsed.reports : [];
      if (!parsed || !Array.isArray(parsed.reports)) this._corruptedCount += 1;
      for (const rep of reports) {
        if (!rep || typeof rep.evaluationId !== 'string' || typeof rep.technologyId !== 'string') {
          this._corruptedCount += 1;
          continue;
        }
        this._putReport(rep);
      }
    } catch (_) {
      this._corruptedCount += 1;
    }
    this._loaded = true;
    return { loaded: this._reportsById.size, corrupted: this._corruptedCount };
  }

  _putReport(report) {
    this._reportsById.set(report.evaluationId, report);
    if (!this._historyByTech.has(report.technologyId)) {
      this._historyByTech.set(report.technologyId, []);
    }
    const list = this._historyByTech.get(report.technologyId);
    if (!list.includes(report.evaluationId)) {
      list.push(report.evaluationId);
      if (list.length > this.maxHistoryPerTech) {
        const droppedId = list.shift();
        this._reportsById.delete(droppedId);
      }
    }
  }

  appendReport(report, options = {}) {
    this._ensureLoaded();
    this._putReport(report);
    if (options.autoSave !== false) this.save();
    return report;
  }

  getReport(evaluationId) {
    this._ensureLoaded();
    return this._reportsById.get(String(evaluationId || '')) || null;
  }

  getHistoryForTechnology(techId) {
    this._ensureLoaded();
    const ids = this._historyByTech.get(String(techId || '')) || [];
    return ids.map(id => this._reportsById.get(id)).filter(Boolean);
  }

  getLatestForTechnology(techId) {
    const hist = this.getHistoryForTechnology(techId);
    return hist.length > 0 ? hist[hist.length - 1] : null;
  }

  findCached(techId, inputFingerprint, scoringVersion) {
    const latest = this.getLatestForTechnology(techId);
    if (!latest) return null;
    if (latest.inputFingerprint === inputFingerprint && latest.scoringVersion === scoringVersion) {
      return latest;
    }
    return null;
  }

  save() {
    this._ensureLoaded();
    fs.mkdirSync(path.dirname(this.storePath), { recursive: true });
    const reports = Array.from(this._reportsById.values()).sort((a, b) => a.evaluatedAt.localeCompare(b.evaluatedAt));
    const digest = crypto.createHash('sha256').update(JSON.stringify(reports.map(r => r.evaluationId))).digest('hex');
    const payload = JSON.stringify({
      version: 1,
      updatedAt: new Date().toISOString(),
      integrityDigest: digest,
      reports,
    }, null, 2);
    const tmp = `${this.storePath}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, payload, 'utf8');
    fs.renameSync(tmp, this.storePath);
  }

  stats() {
    this._ensureLoaded();
    return {
      storePath: this.storePath,
      totalReports: this._reportsById.size,
      trackedTechnologies: this._historyByTech.size,
      corruptedSkipped: this._corruptedCount,
    };
  }
}

module.exports = { EvaluationStore };

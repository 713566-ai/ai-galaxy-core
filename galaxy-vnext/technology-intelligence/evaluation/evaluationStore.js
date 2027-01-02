'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const STORE_VERSION = 2;
const HARD_MAX_REPORTS = 50000;

function digest(value) {
  return crypto.createHash('sha256').update(value).digest('hex');
}

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

class EvaluationStore {
  constructor(storePath, maxHistoryPerTech = 30, options = {}) {
    if (typeof storePath !== 'string' || !path.isAbsolute(storePath)) {
      throw new TypeError('evaluation store path must be absolute');
    }
    this.storePath = path.resolve(storePath);
    this.maxHistoryPerTech = Math.max(5, Math.min(200, Number(maxHistoryPerTech) || 30));
    const requestedMaxReports = Number(options.maxReports);
    this.maxReports = Number.isSafeInteger(requestedMaxReports) && requestedMaxReports > 0
      ? Math.min(HARD_MAX_REPORTS, requestedMaxReports)
      : Math.min(HARD_MAX_REPORTS, Math.max(100, this.maxHistoryPerTech * 256));
    this.fs = options.fs || fs;
    this._reportsById = new Map();
    this._historyByTech = new Map();
    this._loaded = false;
    this._corruptedCount = 0;
    this._integrityStatus = 'not_loaded';
  }

  _ensureLoaded() {
    if (!this._loaded) this.load();
  }

  _isValidReport(report) {
    return Boolean(report && typeof report === 'object' && !Array.isArray(report) &&
      typeof report.evaluationId === 'string' && report.evaluationId.length > 0 &&
      typeof report.technologyId === 'string' && report.technologyId.length > 0 &&
      typeof report.evaluatedAt === 'string' && Number.isFinite(Date.parse(report.evaluatedAt)) &&
      typeof report.scoringVersion === 'string' && report.scoringVersion.length > 0 &&
      typeof report.inputFingerprint === 'string' && /^[a-f0-9]{16,64}$/i.test(report.inputFingerprint));
  }

  load() {
    this._reportsById.clear();
    this._historyByTech.clear();
    this._corruptedCount = 0;

    if (!this.fs.existsSync(this.storePath)) {
      this._loaded = true;
      this._integrityStatus = 'empty';
      return { loaded: 0, corrupted: 0 };
    }

    try {
      const parsed = JSON.parse(this.fs.readFileSync(this.storePath, 'utf8'));
      if (!parsed || ![1, STORE_VERSION].includes(parsed.version) ||
          !Array.isArray(parsed.reports) || typeof parsed.integrityDigest !== 'string') {
        throw new Error('evaluation store envelope is invalid');
      }

      const expectedDigest = parsed.version === 1
        ? digest(JSON.stringify(parsed.reports.map((report) => report && report.evaluationId)))
        : digest(JSON.stringify(parsed.reports));
      if (expectedDigest !== parsed.integrityDigest) {
        this._corruptedCount = 1;
        this._integrityStatus = 'corrupt';
        this._loaded = true;
        return { loaded: 0, corrupted: this._corruptedCount };
      }

      let reports = parsed.reports;
      if (reports.length > this.maxReports) {
        this._corruptedCount += reports.length - this.maxReports;
        reports = reports.slice(-this.maxReports);
      }

      for (const report of reports) {
        if (!this._isValidReport(report) || this._reportsById.has(report.evaluationId)) {
          this._corruptedCount += 1;
          continue;
        }
        this._putReport(report);
      }

      this._integrityStatus = this._corruptedCount > 0
        ? 'verified_with_invalid_records'
        : (parsed.version === 1 ? 'verified_legacy' : 'verified');
    } catch (_) {
      this._reportsById.clear();
      this._historyByTech.clear();
      this._corruptedCount = Math.max(1, this._corruptedCount);
      this._integrityStatus = 'corrupt';
    }

    this._loaded = true;
    return { loaded: this._reportsById.size, corrupted: this._corruptedCount };
  }

  _removeReport(evaluationId) {
    const report = this._reportsById.get(evaluationId);
    if (!report) return;
    this._reportsById.delete(evaluationId);
    const history = this._historyByTech.get(report.technologyId);
    if (!history) return;
    const index = history.indexOf(evaluationId);
    if (index >= 0) history.splice(index, 1);
    if (history.length === 0) this._historyByTech.delete(report.technologyId);
  }

  _putReport(report) {
    if (!this._isValidReport(report)) {
      throw new TypeError('evaluation report is invalid');
    }

    const existing = this._reportsById.get(report.evaluationId);
    if (existing && existing.technologyId !== report.technologyId) {
      throw new Error('evaluationId is already assigned to another technology');
    }
    if (existing) this._removeReport(report.evaluationId);

    this._reportsById.set(report.evaluationId, report);
    if (!this._historyByTech.has(report.technologyId)) {
      this._historyByTech.set(report.technologyId, []);
    }
    const list = this._historyByTech.get(report.technologyId);
    list.push(report.evaluationId);

    while (list.length > this.maxHistoryPerTech) {
      this._removeReport(list[0]);
    }
    while (this._reportsById.size > this.maxReports) {
      const oldest = Array.from(this._reportsById.values())
        .sort((a, b) => a.evaluatedAt.localeCompare(b.evaluatedAt) ||
          a.evaluationId.localeCompare(b.evaluationId))[0];
      if (!oldest) break;
      this._removeReport(oldest.evaluationId);
    }
  }

  appendReport(report, options = {}) {
    this._ensureLoaded();
    const reportsBefore = new Map(this._reportsById);
    const historyBefore = new Map(Array.from(this._historyByTech, ([key, ids]) => [key, ids.slice()]));
    try {
      const storedReport = clone(report);
      this._putReport(storedReport);
      if (options.autoSave !== false) this.save();
      return clone(storedReport);
    } catch (error) {
      this._reportsById = reportsBefore;
      this._historyByTech = historyBefore;
      throw error;
    }
  }

  getReport(evaluationId) {
    this._ensureLoaded();
    const report = this._reportsById.get(String(evaluationId || ''));
    return report ? clone(report) : null;
  }

  getHistoryForTechnology(techId) {
    this._ensureLoaded();
    const ids = this._historyByTech.get(String(techId || '')) || [];
    return ids.map((id) => this._reportsById.get(id)).filter(Boolean).map(clone);
  }

  getLatestForTechnology(techId) {
    const history = this.getHistoryForTechnology(techId);
    return history.length > 0 ? history[history.length - 1] : null;
  }

  findCached(techId, inputFingerprint, scoringVersion) {
    const latest = this.getLatestForTechnology(techId);
    if (!latest) return null;
    if (latest.inputFingerprint === inputFingerprint && latest.scoringVersion === scoringVersion) {
      return clone(latest);
    }
    return null;
  }

  save() {
    this._ensureLoaded();
    const directory = path.dirname(this.storePath);
    this.fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
    const reports = Array.from(this._reportsById.values()).sort((a, b) =>
      a.evaluatedAt.localeCompare(b.evaluatedAt) || a.evaluationId.localeCompare(b.evaluationId));
    const payloadObject = {
      version: STORE_VERSION,
      updatedAt: new Date().toISOString(),
      integrityDigest: digest(JSON.stringify(reports)),
      reports,
    };
    const payload = JSON.stringify(payloadObject, null, 2);
    const temporary = this.storePath + '.' + process.pid + '.' +
      crypto.randomBytes(8).toString('hex') + '.tmp';
    let fd;
    try {
      fd = this.fs.openSync(temporary, 'wx', 0o600);
      this.fs.writeFileSync(fd, payload, 'utf8');
      this.fs.fsyncSync(fd);
      this.fs.closeSync(fd);
      fd = undefined;
      this.fs.renameSync(temporary, this.storePath);
      const directoryFd = this.fs.openSync(directory, 'r');
      try {
        this.fs.fsyncSync(directoryFd);
      } finally {
        this.fs.closeSync(directoryFd);
      }
      this._integrityStatus = 'verified';
    } catch (error) {
      if (fd !== undefined) {
        try { this.fs.closeSync(fd); } catch (_) {}
      }
      try { this.fs.unlinkSync(temporary); } catch (_) {}
      throw error;
    }
  }

  stats() {
    this._ensureLoaded();
    return {
      storePath: this.storePath,
      totalReports: this._reportsById.size,
      trackedTechnologies: this._historyByTech.size,
      corruptedSkipped: this._corruptedCount,
      integrityStatus: this._integrityStatus,
      maxReports: this.maxReports,
    };
  }
}

module.exports = { EvaluationStore, STORE_VERSION, HARD_MAX_REPORTS };

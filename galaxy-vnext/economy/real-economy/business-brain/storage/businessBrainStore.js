'use strict';

const fs = require('fs');
const path = require('path');
const { err } = require('../../../../kernel/errors');
const { validateBusinessGoal } = require('../contracts/businessGoalSchema');
const { validateOpportunity, validateBusinessIdea } = require('../contracts/opportunitySchema');
const { validateBusinessPlan } = require('../contracts/businessPlanSchema');
const { validateDecision } = require('../contracts/strategySchema');
const { validateExperience } = require('../contracts/learningSchema');

class BusinessBrainStore {
  constructor(config, deps = {}) {
    this.config = config;
    this._fs = deps.fsAdapter || fs;
    this.paths = {
      goals: path.join(config.dataDir, 'goals.json'),
      opportunities: path.join(config.dataDir, 'opportunities.json'),
      ideas: path.join(config.dataDir, 'business-ideas.json'),
      plans: path.join(config.dataDir, 'business-plans.json'),
      decisions: path.join(config.dataDir, 'decisions.json'),
      experiences: path.join(config.dataDir, 'experiences.json'),
      strategyHistory: path.join(config.dataDir, 'strategy-history.json'),
    };
    this._goals = new Map();
    this._opportunities = new Map();
    this._ideas = new Map();
    this._plans = new Map();
    this._decisions = new Map();
    this._experiences = new Map();
    this._strategyHistory = [];
    this._corruptedCount = 0;
    this._loaded = false;
  }

  _ensureLoaded() {
    if (!this._loaded) this.load();
  }

  _readJsonSafe(filePath, defaultObj) {
    if (!this._fs.existsSync(filePath)) return { data: defaultObj, corrupted: false };
    try {
      const raw = this._fs.readFileSync(filePath, 'utf8');
      if (Buffer.byteLength(raw, 'utf8') > this.config.maxFileBytes) {
        this._corruptedCount += 1;
        return { data: defaultObj, corrupted: true };
      }
      const parsed = JSON.parse(raw);
      if (!parsed || typeof parsed !== 'object') {
        this._corruptedCount += 1;
        return { data: defaultObj, corrupted: true };
      }
      return { data: parsed, corrupted: false };
    } catch (_) {
      this._corruptedCount += 1;
      return { data: defaultObj, corrupted: true };
    }
  }

  _writeJsonAtomic(filePath, obj) {
    const payload = JSON.stringify(obj, null, 2);
    if (Buffer.byteLength(payload, 'utf8') > this.config.maxFileBytes) {
      throw err('limit.exceeded', `storage file exceeds maxFileBytes (${this.config.maxFileBytes})`);
    }
    const dir = path.dirname(filePath);
    this._fs.mkdirSync(dir, { recursive: true });
    const tmp = `${filePath}.${process.pid}.tmp`;
    try {
      this._fs.writeFileSync(tmp, payload, 'utf8');
      this._fs.renameSync(tmp, filePath);
    } catch (e) {
      try { if (this._fs.existsSync(tmp)) this._fs.unlinkSync(tmp); } catch (_) {}
      if (e && (e.code === 'ENOSPC' || e.code === 'EIO')) {
        throw err('io.storage_error', `storage write failed (${e.code}): ${e.message}`, { code: e.code });
      }
      throw err('io.storage_error', `storage write failed: ${e.message}`);
    }
  }

  _loadCollection(filePath, key, targetMap, validator) {
    const res = this._readJsonSafe(filePath, { version: 1, [key]: [] });
    const list = Array.isArray(res.data[key]) ? res.data[key] : [];
    for (const item of list) {
      if (!validator(item).valid) {
        this._corruptedCount += 1;
        continue;
      }
      targetMap.set(item.id, item);
    }
  }

  load() {
    this._goals.clear();
    this._opportunities.clear();
    this._ideas.clear();
    this._plans.clear();
    this._decisions.clear();
    this._experiences.clear();
    this._strategyHistory = [];
    this._corruptedCount = 0;

    this._loadCollection(this.paths.goals, 'goals', this._goals, validateBusinessGoal);
    this._loadCollection(this.paths.opportunities, 'opportunities', this._opportunities, validateOpportunity);
    this._loadCollection(this.paths.ideas, 'ideas', this._ideas, validateBusinessIdea);
    this._loadCollection(this.paths.plans, 'plans', this._plans, validateBusinessPlan);
    this._loadCollection(this.paths.decisions, 'decisions', this._decisions, validateDecision);
    this._loadCollection(this.paths.experiences, 'experiences', this._experiences, validateExperience);

    const shRes = this._readJsonSafe(this.paths.strategyHistory, { version: 1, history: [] });
    if (Array.isArray(shRes.data.history)) {
      this._strategyHistory = shRes.data.history.filter(h => h && typeof h === 'object').slice(-this.config.maxStrategyHistory);
    }

    this._loaded = true;
    return {
      goals: this._goals.size,
      opportunities: this._opportunities.size,
      ideas: this._ideas.size,
      plans: this._plans.size,
      decisions: this._decisions.size,
      experiences: this._experiences.size,
      corrupted: this._corruptedCount,
    };
  }

  saveAll() {
    this._ensureLoaded();
    const nowIso = new Date().toISOString();
    const sortMap = m => Array.from(m.values()).sort((a, b) => a.id.localeCompare(b.id));
    this._writeJsonAtomic(this.paths.goals, { version: 1, updatedAt: nowIso, goals: sortMap(this._goals) });
    this._writeJsonAtomic(this.paths.opportunities, { version: 1, updatedAt: nowIso, opportunities: sortMap(this._opportunities) });
    this._writeJsonAtomic(this.paths.ideas, { version: 1, updatedAt: nowIso, ideas: sortMap(this._ideas) });
    this._writeJsonAtomic(this.paths.plans, { version: 1, updatedAt: nowIso, plans: sortMap(this._plans) });
    this._writeJsonAtomic(this.paths.decisions, { version: 1, updatedAt: nowIso, decisions: sortMap(this._decisions) });
    this._writeJsonAtomic(this.paths.experiences, { version: 1, updatedAt: nowIso, experiences: sortMap(this._experiences) });
    this._writeJsonAtomic(this.paths.strategyHistory, { version: 1, updatedAt: nowIso, history: this._strategyHistory });
  }

  _setBounded(map, item, maxLimit, validator) {
    this._ensureLoaded();
    if (!validator(item).valid) return false;
    if (!map.has(item.id) && map.size >= maxLimit) {
      throw err('limit.exceeded', `collection limit (${maxLimit}) reached`);
    }
    map.set(item.id, item);
    return true;
  }

  getGoal(id) { this._ensureLoaded(); return this._goals.get(id) || null; }
  setGoal(g) { return this._setBounded(this._goals, g, this.config.maxGoals, validateBusinessGoal); }
  listGoals() { this._ensureLoaded(); return Array.from(this._goals.values()).sort((a, b) => a.id.localeCompare(b.id)); }

  getOpportunity(id) { this._ensureLoaded(); return this._opportunities.get(id) || null; }
  setOpportunity(o) { return this._setBounded(this._opportunities, o, this.config.maxOpportunities, validateOpportunity); }
  listOpportunities() { this._ensureLoaded(); return Array.from(this._opportunities.values()).sort((a, b) => a.id.localeCompare(b.id)); }

  getIdea(id) { this._ensureLoaded(); return this._ideas.get(id) || null; }
  setIdea(i) { return this._setBounded(this._ideas, i, this.config.maxIdeas, validateBusinessIdea); }
  listIdeas() { this._ensureLoaded(); return Array.from(this._ideas.values()).sort((a, b) => a.id.localeCompare(b.id)); }

  getPlan(id) { this._ensureLoaded(); return this._plans.get(id) || null; }
  setPlan(p) { return this._setBounded(this._plans, p, this.config.maxPlans, validateBusinessPlan); }
  listPlans() { this._ensureLoaded(); return Array.from(this._plans.values()).sort((a, b) => a.id.localeCompare(b.id)); }

  getDecision(id) { this._ensureLoaded(); return this._decisions.get(id) || null; }
  setDecision(d) { return this._setBounded(this._decisions, d, this.config.maxDecisions, validateDecision); }
  listDecisions() { this._ensureLoaded(); return Array.from(this._decisions.values()).sort((a, b) => a.id.localeCompare(b.id)); }

  getExperience(id) { this._ensureLoaded(); return this._experiences.get(id) || null; }
  setExperience(e) { return this._setBounded(this._experiences, e, this.config.maxExperiences, validateExperience); }
  listExperiences() { this._ensureLoaded(); return Array.from(this._experiences.values()).sort((a, b) => a.id.localeCompare(b.id)); }

  appendStrategyHistory(entry) {
    this._ensureLoaded();
    this._strategyHistory.push(entry);
    if (this._strategyHistory.length > this.config.maxStrategyHistory) {
      this._strategyHistory = this._strategyHistory.slice(-this.config.maxStrategyHistory);
    }
  }
  listStrategyHistory() { this._ensureLoaded(); return [...this._strategyHistory]; }

  stats() {
    this._ensureLoaded();
    return {
      goals: this._goals.size,
      opportunities: this._opportunities.size,
      ideas: this._ideas.size,
      plans: this._plans.size,
      decisions: this._decisions.size,
      experiences: this._experiences.size,
      strategyHistory: this._strategyHistory.length,
      corruptedSkipped: this._corruptedCount,
    };
  }
}

module.exports = { BusinessBrainStore };

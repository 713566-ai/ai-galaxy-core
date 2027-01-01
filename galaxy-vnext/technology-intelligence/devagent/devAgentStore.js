'use strict';

const fs = require('fs');
const path = require('path');
const { validateEngineeringTask, validateChangeProposal } = require('./devAgentIntegrationSchema');

// Hard upper bounds keep caller configuration and on-disk state from bypassing
// the store's collection and memory limits.
const MAX_CONFIGURED_TASKS = 10000;
const MAX_CONFIGURED_PROPOSALS = 10000;
const MAX_STORE_BYTES = 16 * 1024 * 1024;
const MAX_SERIALIZATION_NODES = 1000000;

class DevAgentStore {
  constructor(storePath, maxTasks = 200, maxProposals = 200) {
    this.storePath = storePath;
    this.maxTasks = DevAgentStore._validateBound('maxTasks', maxTasks, MAX_CONFIGURED_TASKS);
    this.maxProposals = DevAgentStore._validateBound('maxProposals', maxProposals, MAX_CONFIGURED_PROPOSALS);
    this._tasks = new Map();
    this._proposals = new Map();
    this._corruptedCount = 0;
    this._loaded = false;
  }

  static _validateBound(name, value, maximum) {
    if (!Number.isSafeInteger(value) || value < 1 || value > maximum) {
      throw new RangeError(`${name} must be an integer between 1 and ${maximum}`);
    }
    return value;
  }

  _ensureLoaded() {
    if (!this._loaded) this.load();
  }

  load() {
    this._tasks.clear();
    this._proposals.clear();
    this._corruptedCount = 0;

    if (!fs.existsSync(this.storePath)) {
      this._loaded = true;
      return { loadedTasks: 0, loadedProposals: 0, corrupted: 0 };
    }

    let parsed;
    try {
      const { O_RDONLY, O_NONBLOCK } = fs.constants;
      if (!Number.isInteger(O_RDONLY) || !Number.isInteger(O_NONBLOCK)) {
        throw new Error('nonblocking file flags unavailable');
      }
      const fd = fs.openSync(this.storePath, O_RDONLY | O_NONBLOCK);
      let raw;
      try {
        if (!fs.fstatSync(fd).isFile()) throw new Error('devagent_store_not_regular_file');
        const chunks = [];
        let total = 0;
        const buffer = Buffer.alloc(64 * 1024);
        while (true) {
          const remaining = MAX_STORE_BYTES + 1 - total;
          const count = fs.readSync(fd, buffer, 0, Math.min(buffer.length, remaining), null);
          if (count === 0) break;
          chunks.push(Buffer.from(buffer.subarray(0, count)));
          total += count;
          if (total > MAX_STORE_BYTES) throw new Error('devagent_store_too_large');
        }
        raw = Buffer.concat(chunks, total).toString('utf8');
      } finally {
        fs.closeSync(fd);
      }
      parsed = JSON.parse(raw);
    } catch (_) {
      this._corruptedCount += 1;
      this._loaded = true;
      return { loadedTasks: 0, loadedProposals: 0, corrupted: this._corruptedCount };
    }

    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)
      || !Array.isArray(parsed.tasks) || !Array.isArray(parsed.proposals)) {
      this._corruptedCount += 1;
      this._loaded = true;
      return { loadedTasks: 0, loadedProposals: 0, corrupted: this._corruptedCount };
    }
    const tasks = parsed.tasks;
    const proposals = parsed.proposals;

    for (const t of tasks) {
      if (!validateEngineeringTask(t).valid) {
        this._corruptedCount += 1;
        continue;
      }
      this._tasks.set(t.taskId, t);
    }
    for (const p of proposals) {
      if (!validateChangeProposal(p).valid) {
        this._corruptedCount += 1;
        continue;
      }
      this._proposals.set(p.proposalId, p);
    }

    this._enforceLimits();
    this._loaded = true;
    return {
      loadedTasks: this._tasks.size,
      loadedProposals: this._proposals.size,
      corrupted: this._corruptedCount,
    };
  }

  _enforceLimits() {
    if (this._tasks.size > this.maxTasks) {
      const keep = Array.from(this._tasks.values())
        .sort((a, b) => (Date.parse(b.updatedAt || '') || 0) - (Date.parse(a.updatedAt || '') || 0) || a.taskId.localeCompare(b.taskId))
        .slice(0, this.maxTasks);
      this._tasks.clear();
      for (const t of keep) this._tasks.set(t.taskId, t);
    }
    if (this._proposals.size > this.maxProposals) {
      const keep = Array.from(this._proposals.values())
        .sort((a, b) => (Date.parse(b.updatedAt || '') || 0) - (Date.parse(a.updatedAt || '') || 0) || a.proposalId.localeCompare(b.proposalId))
        .slice(0, this.maxProposals);
      this._proposals.clear();
      for (const p of keep) this._proposals.set(p.proposalId, p);
    }
  }

  getTask(taskId) {
    this._ensureLoaded();
    return this._tasks.get(String(taskId || '')) || null;
  }

  setTask(task) {
    this._ensureLoaded();
    if (!validateEngineeringTask(task).valid) return false;
    this._tasks.set(task.taskId, task);
    this._enforceLimits();
    return true;
  }

  listTasks(options = {}) {
    this._ensureLoaded();
    let list = Array.from(this._tasks.values());
    if (options.status) list = list.filter(t => t.status === options.status);
    if (options.knowledgeId) list = list.filter(t => t.knowledgeId === options.knowledgeId);
    list.sort((a, b) => a.taskId.localeCompare(b.taskId));
    const limit = Number.isFinite(Number(options.limit)) && Number(options.limit) > 0
      ? Math.min(this.maxTasks, Math.floor(Number(options.limit)))
      : list.length;
    return list.slice(0, limit);
  }

  getProposal(proposalId) {
    this._ensureLoaded();
    return this._proposals.get(String(proposalId || '')) || null;
  }

  setProposal(proposal) {
    this._ensureLoaded();
    if (!validateChangeProposal(proposal).valid) return false;
    this._proposals.set(proposal.proposalId, proposal);
    this._enforceLimits();
    return true;
  }

  listProposals(options = {}) {
    this._ensureLoaded();
    let list = Array.from(this._proposals.values());
    if (options.status) list = list.filter(p => p.status === options.status);
    if (options.engineeringTaskId) list = list.filter(p => p.engineeringTaskId === options.engineeringTaskId);
    list.sort((a, b) => a.proposalId.localeCompare(b.proposalId));
    const limit = Number.isFinite(Number(options.limit)) && Number(options.limit) > 0
      ? Math.min(this.maxProposals, Math.floor(Number(options.limit)))
      : list.length;
    return list.slice(0, limit);
  }

  save() {
    this._ensureLoaded();
    const dir = path.dirname(this.storePath);
    fs.mkdirSync(dir, { recursive: true });
    const document = {
      version: 1,
      updatedAt: new Date().toISOString(),
      tasks: Array.from(this._tasks.values()).sort((a, b) => a.taskId.localeCompare(b.taskId)),
      proposals: Array.from(this._proposals.values()).sort((a, b) => a.proposalId.localeCompare(b.proposalId)),
    };
    this._assertSerializationBudget(document);
    const payload = JSON.stringify(document, null, 2);
    if (Buffer.byteLength(payload, 'utf8') > MAX_STORE_BYTES) {
      throw new RangeError(`devagent store payload exceeds ${MAX_STORE_BYTES} bytes`);
    }
    const tmp = `${this.storePath}.${process.pid}.tmp`;
    try {
      fs.writeFileSync(tmp, payload, 'utf8');
      fs.renameSync(tmp, this.storePath);
    } catch (error) {
      try { fs.unlinkSync(tmp); } catch (cleanupError) {
        if (cleanupError.code !== 'ENOENT') error.cleanupError = cleanupError;
      }
      throw error;
    }
  }

  _assertSerializationBudget(value) {
    let budget = 0;
    let nodes = 0;
    const seen = new Set();
    const add = amount => {
      budget += amount;
      if (budget > MAX_STORE_BYTES) throw new RangeError(`devagent store serialization budget exceeds ${MAX_STORE_BYTES} bytes`);
    };
    const visit = (item, depth) => {
      nodes += 1;
      if (nodes > MAX_SERIALIZATION_NODES) throw new RangeError('devagent store serialization node budget exceeded');
      add(32 + depth * 2);
      if (typeof item === 'string') {
        add(item.length * 6);
      } else if (item === null || typeof item === 'number' || typeof item === 'boolean' || item === undefined) {
        return;
      } else if (typeof item === 'object') {
        if (seen.has(item)) throw new TypeError('devagent store cannot serialize cyclic state');
        seen.add(item);
        if (Array.isArray(item)) {
          if (item.length > MAX_SERIALIZATION_NODES) throw new RangeError('devagent store array budget exceeded');
          for (let i = 0; i < item.length; i += 1) visit(item[i], depth + 1);
        } else {
          for (const key in item) {
            if (!Object.prototype.hasOwnProperty.call(item, key)) continue;
            add(key.length * 6);
            visit(item[key], depth + 1);
          }
        }
        seen.delete(item);
      } else {
        throw new TypeError('devagent store contains a non-JSON value');
      }
    };
    visit(value, 0);
  }

  stats() {
    this._ensureLoaded();
    return {
      storePath: this.storePath,
      totalTasks: this._tasks.size,
      maxTasks: this.maxTasks,
      totalProposals: this._proposals.size,
      maxProposals: this.maxProposals,
      corruptedSkipped: this._corruptedCount,
    };
  }
}

DevAgentStore.MAX_CONFIGURED_TASKS = MAX_CONFIGURED_TASKS;
DevAgentStore.MAX_CONFIGURED_PROPOSALS = MAX_CONFIGURED_PROPOSALS;
DevAgentStore.MAX_STORE_BYTES = MAX_STORE_BYTES;

module.exports = { DevAgentStore };

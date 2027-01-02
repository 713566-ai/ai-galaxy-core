'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { validateEngineeringTask, validateChangeProposal } = require('./devAgentIntegrationSchema');

// Hard upper bounds keep caller configuration and on-disk state from bypassing
// the store's collection and memory limits.
const MAX_CONFIGURED_TASKS = 10000;
const MAX_CONFIGURED_PROPOSALS = 10000;
const MAX_STORE_BYTES = 16 * 1024 * 1024;
const MAX_SERIALIZATION_NODES = 1000000;
const STORE_VERSION = 2;

function digest(value) {
  return crypto.createHash('sha256').update(value).digest('hex');
}

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

class DevAgentStore {
  constructor(storePath, maxTasks = 200, maxProposals = 200, options = {}) {
    if (typeof storePath !== 'string' || !path.isAbsolute(storePath)) {
      throw new TypeError('DevAgent store path must be absolute');
    }
    this.storePath = path.resolve(storePath);
    this.maxTasks = DevAgentStore._validateBound('maxTasks', maxTasks, MAX_CONFIGURED_TASKS);
    this.maxProposals = DevAgentStore._validateBound('maxProposals', maxProposals, MAX_CONFIGURED_PROPOSALS);
    this.fs = options.fs || fs;
    this._tasks = new Map();
    this._proposals = new Map();
    this._lastPersistedTasks = new Map();
    this._lastPersistedProposals = new Map();
    this._corruptedCount = 0;
    this._loaded = false;
    this._integrityStatus = 'not_loaded';
  }

  static _validateBound(name, value, maximum) {
    if (!Number.isSafeInteger(value) || value < 1 || value > maximum) {
      throw new RangeError(name + ' must be an integer between 1 and ' + maximum);
    }
    return value;
  }

  _cloneMap(source) {
    return new Map(Array.from(source, ([id, value]) => [id, clone(value)]));
  }

  _ensureLoaded() {
    if (!this._loaded) this.load();
  }

  load() {
    this._tasks.clear();
    this._proposals.clear();
    this._lastPersistedTasks.clear();
    this._lastPersistedProposals.clear();
    this._corruptedCount = 0;

    if (!this.fs.existsSync(this.storePath)) {
      this._loaded = true;
      this._integrityStatus = 'empty';
      return { loadedTasks: 0, loadedProposals: 0, corrupted: 0 };
    }

    let parsed;
    try {
      const { O_RDONLY, O_NONBLOCK } = this.fs.constants;
      if (!Number.isInteger(O_RDONLY) || !Number.isInteger(O_NONBLOCK)) {
        throw new Error('nonblocking file flags unavailable');
      }
      const fd = this.fs.openSync(this.storePath, O_RDONLY | O_NONBLOCK);
      let raw;
      try {
        if (!this.fs.fstatSync(fd).isFile()) throw new Error('devagent_store_not_regular_file');
        const chunks = [];
        let total = 0;
        const buffer = Buffer.alloc(64 * 1024);
        while (true) {
          const remaining = MAX_STORE_BYTES + 1 - total;
          const count = this.fs.readSync(fd, buffer, 0, Math.min(buffer.length, remaining), null);
          if (count === 0) break;
          chunks.push(Buffer.from(buffer.subarray(0, count)));
          total += count;
          if (total > MAX_STORE_BYTES) throw new Error('devagent_store_too_large');
        }
        raw = Buffer.concat(chunks, total).toString('utf8');
      } finally {
        this.fs.closeSync(fd);
      }
      parsed = JSON.parse(raw);
    } catch (_) {
      this._corruptedCount += 1;
      this._loaded = true;
      this._integrityStatus = 'corrupt';
      return { loadedTasks: 0, loadedProposals: 0, corrupted: this._corruptedCount };
    }

    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed) ||
        ![1, STORE_VERSION].includes(parsed.version) ||
        !Array.isArray(parsed.tasks) || !Array.isArray(parsed.proposals)) {
      this._corruptedCount += 1;
      this._loaded = true;
      this._integrityStatus = 'corrupt';
      return { loadedTasks: 0, loadedProposals: 0, corrupted: this._corruptedCount };
    }

    if (parsed.version === STORE_VERSION) {
      const digestInput = JSON.stringify({ tasks: parsed.tasks, proposals: parsed.proposals });
      if (typeof parsed.integrityDigest !== 'string' || digest(digestInput) !== parsed.integrityDigest) {
        this._corruptedCount += 1;
        this._loaded = true;
        this._integrityStatus = 'corrupt';
        return { loadedTasks: 0, loadedProposals: 0, corrupted: this._corruptedCount };
      }
    }

    for (const task of parsed.tasks) {
      if (!validateEngineeringTask(task).valid || this._tasks.has(task.taskId)) {
        this._corruptedCount += 1;
        continue;
      }
      this._tasks.set(task.taskId, clone(task));
    }
    for (const proposal of parsed.proposals) {
      if (!validateChangeProposal(proposal).valid || this._proposals.has(proposal.proposalId)) {
        this._corruptedCount += 1;
        continue;
      }
      this._proposals.set(proposal.proposalId, clone(proposal));
    }

    this._enforceLimits();
    this._lastPersistedTasks = this._cloneMap(this._tasks);
    this._lastPersistedProposals = this._cloneMap(this._proposals);
    this._integrityStatus = this._corruptedCount > 0
      ? 'verified_with_invalid_records'
      : (parsed.version === 1 ? 'verified_legacy' : 'verified');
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
      for (const task of keep) this._tasks.set(task.taskId, task);
    }
    if (this._proposals.size > this.maxProposals) {
      const keep = Array.from(this._proposals.values())
        .sort((a, b) => (Date.parse(b.updatedAt || '') || 0) - (Date.parse(a.updatedAt || '') || 0) || a.proposalId.localeCompare(b.proposalId))
        .slice(0, this.maxProposals);
      this._proposals.clear();
      for (const proposal of keep) this._proposals.set(proposal.proposalId, proposal);
    }
  }

  getTask(taskId) {
    this._ensureLoaded();
    const task = this._tasks.get(String(taskId || ''));
    return task ? clone(task) : null;
  }

  setTask(task) {
    this._ensureLoaded();
    if (!validateEngineeringTask(task).valid) return false;
    this._tasks.set(task.taskId, clone(task));
    this._enforceLimits();
    return true;
  }

  listTasks(options = {}) {
    this._ensureLoaded();
    let list = Array.from(this._tasks.values());
    if (options.status) list = list.filter((task) => task.status === options.status);
    if (options.knowledgeId) list = list.filter((task) => task.knowledgeId === options.knowledgeId);
    list.sort((a, b) => a.taskId.localeCompare(b.taskId));
    const limit = Number.isFinite(Number(options.limit)) && Number(options.limit) > 0
      ? Math.min(this.maxTasks, Math.floor(Number(options.limit)))
      : list.length;
    return list.slice(0, limit).map(clone);
  }

  getProposal(proposalId) {
    this._ensureLoaded();
    const proposal = this._proposals.get(String(proposalId || ''));
    return proposal ? clone(proposal) : null;
  }

  setProposal(proposal) {
    this._ensureLoaded();
    if (!validateChangeProposal(proposal).valid) return false;
    this._proposals.set(proposal.proposalId, clone(proposal));
    this._enforceLimits();
    return true;
  }

  listProposals(options = {}) {
    this._ensureLoaded();
    let list = Array.from(this._proposals.values());
    if (options.status) list = list.filter((proposal) => proposal.status === options.status);
    if (options.engineeringTaskId) list = list.filter((proposal) => proposal.engineeringTaskId === options.engineeringTaskId);
    list.sort((a, b) => a.proposalId.localeCompare(b.proposalId));
    const limit = Number.isFinite(Number(options.limit)) && Number(options.limit) > 0
      ? Math.min(this.maxProposals, Math.floor(Number(options.limit)))
      : list.length;
    return list.slice(0, limit).map(clone);
  }

  save() {
    this._ensureLoaded();
    const dir = path.dirname(this.storePath);
    const temporary = this.storePath + '.' + process.pid + '.' +
      crypto.randomBytes(8).toString('hex') + '.tmp';
    let fd;
    let renamed = false;
    try {
      this.fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
      const tasks = Array.from(this._tasks.values()).sort((a, b) => a.taskId.localeCompare(b.taskId));
      const proposals = Array.from(this._proposals.values()).sort((a, b) => a.proposalId.localeCompare(b.proposalId));
      const document = {
        version: STORE_VERSION,
        updatedAt: new Date().toISOString(),
        integrityDigest: digest(JSON.stringify({ tasks, proposals })),
        tasks,
        proposals,
      };
      this._assertSerializationBudget(document);
      const payload = JSON.stringify(document, null, 2);
      if (Buffer.byteLength(payload, 'utf8') > MAX_STORE_BYTES) {
        throw new RangeError('devagent store payload exceeds ' + MAX_STORE_BYTES + ' bytes');
      }

      fd = this.fs.openSync(temporary, 'wx', 0o600);
      this.fs.writeFileSync(fd, payload, 'utf8');
      this.fs.fsyncSync(fd);
      this.fs.closeSync(fd);
      fd = undefined;
      this.fs.renameSync(temporary, this.storePath);
      renamed = true;
      const dirFd = this.fs.openSync(dir, 'r');
      try {
        this.fs.fsyncSync(dirFd);
      } finally {
        this.fs.closeSync(dirFd);
      }
      this._lastPersistedTasks = this._cloneMap(this._tasks);
      this._lastPersistedProposals = this._cloneMap(this._proposals);
      this._integrityStatus = 'verified';
    } catch (error) {
      if (fd !== undefined) {
        try { this.fs.closeSync(fd); } catch (_) {}
      }
      try { this.fs.unlinkSync(temporary); } catch (_) {}
      if (renamed) {
        this._lastPersistedTasks = this._cloneMap(this._tasks);
        this._lastPersistedProposals = this._cloneMap(this._proposals);
        this._integrityStatus = 'durability_unconfirmed';
      } else {
        this._tasks = this._cloneMap(this._lastPersistedTasks);
        this._proposals = this._cloneMap(this._lastPersistedProposals);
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
      if (budget > MAX_STORE_BYTES) throw new RangeError('devagent store serialization budget exceeds ' + MAX_STORE_BYTES + ' bytes');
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
      integrityStatus: this._integrityStatus,
    };
  }
}

DevAgentStore.MAX_CONFIGURED_TASKS = MAX_CONFIGURED_TASKS;
DevAgentStore.MAX_CONFIGURED_PROPOSALS = MAX_CONFIGURED_PROPOSALS;
DevAgentStore.MAX_STORE_BYTES = MAX_STORE_BYTES;
DevAgentStore.STORE_VERSION = STORE_VERSION;

module.exports = { DevAgentStore, STORE_VERSION };

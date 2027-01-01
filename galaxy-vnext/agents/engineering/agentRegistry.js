'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const MAX_AGENTS = 1024;
const ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;

function canonical(value) { return JSON.stringify(value); }
function digest(value) { return crypto.createHash('sha256').update(value).digest('hex'); }
function clone(value) { return JSON.parse(JSON.stringify(value)); }

function createAgentRegistry(filePath, options = {}) {
  if (typeof filePath !== 'string' || !path.isAbsolute(filePath)) {
    throw new TypeError('agent registry path must be absolute');
  }
  const fsApi = options.fs || fs;
  const target = path.resolve(filePath);
  let revision = 0;
  let agents = [];
  try {
    const saved = JSON.parse(fsApi.readFileSync(target, 'utf8'));
    const { checksum, ...body } = saved || {};
    if (!saved || saved.version !== 1 || !Number.isSafeInteger(saved.revision) ||
        !Array.isArray(saved.agents) || saved.agents.length > MAX_AGENTS ||
        checksum !== digest(canonical(body))) {
      throw new Error('agent registry is corrupt');
    }
    for (const agent of saved.agents) {
      if (!agent || typeof agent.id !== 'string' || !ID_PATTERN.test(agent.id)) {
        throw new Error('agent registry entry is invalid');
      }
    }
    revision = saved.revision;
    agents = saved.agents;
  } catch (error) {
    if (!error || error.code !== 'ENOENT') throw error;
  }

  function persist(nextAgents, nextRevision) {
    const body = { version: 1, revision: nextRevision, agents: nextAgents };
    const record = { ...body, checksum: digest(canonical(body)) };
    const directory = path.dirname(target);
    fsApi.mkdirSync(directory, { recursive: true, mode: 0o700 });
    const temporary = `${target}.${process.pid}.${crypto.randomBytes(8).toString('hex')}.tmp`;
    let fd;
    try {
      fd = fsApi.openSync(temporary, 'wx', 0o600);
      fsApi.writeFileSync(fd, canonical(record));
      fsApi.fsyncSync(fd);
      fsApi.closeSync(fd);
      fd = undefined;
      fsApi.renameSync(temporary, target);
      const dirFd = fsApi.openSync(directory, 'r');
      try { fsApi.fsyncSync(dirFd); } finally { fsApi.closeSync(dirFd); }
    } catch (error) {
      if (fd !== undefined) try { fsApi.closeSync(fd); } catch (_) {}
      try { fsApi.unlinkSync(temporary); } catch (_) {}
      throw error;
    }
  }

  function requireEntry(entry) {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry) ||
        typeof entry.id !== 'string' || !ID_PATTERN.test(entry.id) ||
        typeof entry.role !== 'string' || !entry.role.trim()) {
      throw new TypeError('agent registry entry requires valid id and role');
    }
  }

  return Object.freeze({
    register(entry) {
      requireEntry(entry);
      if (agents.some((item) => item.id === entry.id)) {
        throw Object.assign(new Error(`agent already registered: ${entry.id}`), {
          code: 'agent.registry_duplicate',
        });
      }
      if (agents.length >= MAX_AGENTS) throw new RangeError('agent registry is full');
      const now = new Date().toISOString();
      const stored = {
        ...clone(entry),
        registeredAt: entry.registeredAt || now,
        updatedAt: entry.updatedAt || now,
      };
      const next = [...agents, stored];
      persist(next, revision + 1);
      agents = next;
      revision += 1;
      return clone(stored);
    },
    find(id) {
      if (typeof id !== 'string' || !ID_PATTERN.test(id)) return null;
      const entry = agents.find((item) => item.id === id);
      return entry ? clone(entry) : null;
    },
    update(id, patch) {
      if (typeof id !== 'string' || !ID_PATTERN.test(id) ||
          !patch || typeof patch !== 'object' || Array.isArray(patch)) {
        throw new TypeError('agent registry update requires id and patch object');
      }
      const index = agents.findIndex((item) => item.id === id);
      if (index < 0) {
        throw Object.assign(new Error(`agent not found: ${id}`), {
          code: 'agent.registry_not_found',
        });
      }
      if (patch.id !== undefined && patch.id !== id) {
        throw new TypeError('agent id is immutable');
      }
      const { id: _ignored, ...safePatch } = patch;
      const updated = {
        ...agents[index],
        ...clone(safePatch),
        id,
        updatedAt: new Date().toISOString(),
      };
      const next = agents.slice();
      next[index] = updated;
      persist(next, revision + 1);
      agents = next;
      revision += 1;
      return clone(updated);
    },
    remove(id) {
      if (typeof id !== 'string' || !ID_PATTERN.test(id)) return false;
      const next = agents.filter((item) => item.id !== id);
      if (next.length === agents.length) return false;
      persist(next, revision + 1);
      agents = next;
      revision += 1;
      return true;
    },
    list() {
      return clone(agents);
    },
    status() {
      return Object.freeze({ revision, agentCount: agents.length, storagePath: target });
    },
    close() {},
  });
}

module.exports = { createAgentRegistry, MAX_AGENTS, ID_PATTERN };

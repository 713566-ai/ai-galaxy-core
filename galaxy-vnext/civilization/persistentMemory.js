'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const VERSION = 1;
const MAX_ENTRIES = 10000;
const MAX_TEXT = 12000;
const VISIBILITY = new Set(['private', 'agents', 'civilization']);

function clone(value) { return JSON.parse(JSON.stringify(value)); }
function digest(value) { return crypto.createHash('sha256').update(JSON.stringify(value)).digest('hex'); }
function requiredString(value, name, max = 160) {
  if (typeof value !== 'string' || !value.trim() || value.length > max) {
    throw Object.assign(new TypeError(`${name} is invalid`), { code: 'civ_memory.invalid' });
  }
  return value.trim();
}
function actorId(actor) {
  if (!actor || typeof actor.agentId !== 'string' || !actor.agentId.trim()) {
    throw Object.assign(new TypeError('authenticated agentId is required'), { code: 'civ_memory.unauthorized' });
  }
  return actor.agentId;
}

function createPersistentCivilizationMemory(options = {}) {
  const statePath = options.statePath;
  if (typeof statePath !== 'string' || !path.isAbsolute(statePath)) throw new TypeError('statePath must be an absolute path');
  const maxEntries = Math.max(1, Math.min(MAX_ENTRIES, options.maxEntries || MAX_ENTRIES));
  fs.mkdirSync(path.dirname(statePath), { recursive: true, mode: 0o700 });
  let state = { version: VERSION, revision: 0, entries: {} };

  function writeState(next) {
    const body = { version: VERSION, revision: next.revision, entries: next.entries };
    const record = { ...body, checksum: digest(body) };
    const lockPath = `${statePath}.lock`;
    let lockFd; let lockOwned = false; let tempPath;
    try {
      lockFd = fs.openSync(lockPath, 'wx', 0o600);
      lockOwned = true;
      fs.writeFileSync(lockFd, JSON.stringify({ pid: process.pid, revision: next.revision }));
      fs.fsyncSync(lockFd);
      let diskRevision = null;
      try {
        const disk = JSON.parse(fs.readFileSync(statePath, 'utf8'));
        const diskBody = { version: disk.version, revision: disk.revision, entries: disk.entries };
        if (disk.version !== VERSION || disk.checksum !== digest(diskBody)) throw new Error('on-disk memory checksum invalid');
        diskRevision = disk.revision;
      } catch (readError) { if (readError.code !== 'ENOENT') throw readError; }
      if ((diskRevision === null && next.revision !== 0) ||
          (diskRevision !== null && diskRevision !== next.revision - 1)) {
        throw Object.assign(new Error('civilization memory writer is stale; reopen before writing'), { code: 'civ_memory.stale_writer' });
      }
      tempPath = `${statePath}.${process.pid}.${crypto.randomBytes(8).toString('hex')}.tmp`;
      const fd = fs.openSync(tempPath, 'wx', 0o600);
      try { fs.writeFileSync(fd, JSON.stringify(record)); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
      fs.renameSync(tempPath, statePath);
      try {
        const dirFd = fs.openSync(path.dirname(statePath), 'r');
        try { fs.fsyncSync(dirFd); } finally { fs.closeSync(dirFd); }
      } catch (_) {}
      state = next;
    } catch (error) {
      if (tempPath) try { fs.unlinkSync(tempPath); } catch (_) {}
      throw error;
    } finally {
      if (lockFd !== undefined) try { fs.closeSync(lockFd); } catch (_) {}
      if (lockOwned) try { fs.unlinkSync(lockPath); } catch (_) {}
    }
  }

  try {
    const loaded = JSON.parse(fs.readFileSync(statePath, 'utf8'));
    if (!loaded || typeof loaded !== 'object' || Array.isArray(loaded)) {
      throw Object.assign(new Error('civilization memory document is not an object'), { code: 'civ_memory.corrupt' });
    }
    const body = { version: loaded.version, revision: loaded.revision, entries: loaded.entries };
    if ( loaded.version !== VERSION || !Number.isSafeInteger(loaded.revision) || loaded.revision < 0 ||
        !loaded.entries || typeof loaded.entries !== 'object' || Array.isArray(loaded.entries) ||
        Object.keys(loaded.entries).length > maxEntries || loaded.checksum !== digest(body)) {
      throw Object.assign(new Error('civilization memory schema/checksum invalid'), { code: 'civ_memory.corrupt' });
    }
    for (const [id, entry] of Object.entries(loaded.entries)) {
      if (!entry || entry.id !== id || typeof entry.content !== 'string' || !VISIBILITY.has(entry.visibility) ||
          typeof entry.ownerAgentId !== 'string' || typeof entry.civilizationId !== 'string' ||
          !Array.isArray(entry.readers) || entry.readers.some(x => typeof x !== 'string')) {
        throw Object.assign(new Error(`invalid civilization memory entry: ${id}`), { code: 'civ_memory.corrupt' });
      }
    }
    state = loaded;
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    writeState(state);
  }

  function canRead(entry, agent) {
    const id = actorId(agent);
    if (entry.ownerAgentId === id) return true;
    if (entry.visibility === 'civilization') return entry.civilizationId === agent.civilizationId;
    if (entry.visibility === 'agents') return entry.readers.includes(id);
    return false;
  }
  function append(input, actor) {
    const writer = actorId(actor);
    const civilizationId = requiredString(input.civilizationId || actor.civilizationId, 'civilizationId');
    if (!actor.civilizationId || civilizationId !== actor.civilizationId) {
      throw Object.assign(new Error('agent cannot write outside its civilization'), { code: 'civ_memory.forbidden' });
    }
    const content = requiredString(input.content, 'content', MAX_TEXT);
    const visibility = input.visibility || 'private';
    if (!VISIBILITY.has(visibility)) throw new TypeError('visibility is invalid');
    const readers = visibility === 'agents'
      ? [...new Set((input.readers || []).map(x => requiredString(x, 'readerId')))].sort() : [];
    const id = input.id || `cm_${digest({ civilizationId, writer, content, tick: input.tick || 0, kind: input.kind || 'observation' }).slice(0, 24)}`;
    requiredString(id, 'id');
    const entry = {
      id, civilizationId, ownerAgentId: writer,
      kind: requiredString(input.kind || 'observation', 'kind', 48),
      visibility, readers, content,
      tags: Array.isArray(input.tags) ? [...new Set(input.tags.map(x => requiredString(x, 'tag', 48)))].slice(0, 16) : [],
      source: requiredString(input.source || 'agent_observation', 'source', 80),
      confidence: Number.isFinite(input.confidence) ? Math.max(0, Math.min(1, input.confidence)) : 0.5,
      tick: Number.isSafeInteger(input.tick) && input.tick >= 0 ? input.tick : 0,
    };
    const existing = state.entries[id];
    if (existing) {
      if (JSON.stringify(existing) === JSON.stringify(entry)) return clone(existing);
      throw Object.assign(new Error('memory id already exists with different content'), { code: 'civ_memory.conflict' });
    }
    if (Object.keys(state.entries).length >= maxEntries) throw Object.assign(new Error('civilization memory capacity reached'), { code: 'civ_memory.capacity' });
    const next = { version: VERSION, revision: state.revision + 1, entries: { ...state.entries, [id]: entry } };
    writeState(next);
    return clone(entry);
  }
  function query(queryInput = {}, actor) {
    const terms = String(queryInput.terms || '').toLowerCase().split(/[^a-z0-9_:-]+/).filter(Boolean).slice(0, 12);
    const limit = Math.max(1, Math.min(100, Math.floor(queryInput.limit || 20)));
    return Object.values(state.entries).filter(entry => canRead(entry, actor))
      .filter(entry => !queryInput.civilizationId || entry.civilizationId === queryInput.civilizationId)
      .filter(entry => !queryInput.kind || entry.kind === queryInput.kind)
      .map(entry => ({ entry, score: terms.length ? terms.filter(t => `${entry.content} ${entry.kind} ${entry.tags.join(' ')}`.toLowerCase().includes(t)).length : 1 }))
      .filter(x => !terms.length || x.score > 0)
      .sort((a, b) => (b.score - a.score) || (b.entry.tick - a.entry.tick) || a.entry.id.localeCompare(b.entry.id))
      .slice(0, limit).map(x => clone(x.entry));
  }
  return Object.freeze({
    append, query,
    get(id, actor) { const entry = state.entries[id]; return entry && canRead(entry, actor) ? clone(entry) : null; },
    snapshot() { return clone({ version: state.version, revision: state.revision, entries: state.entries }); },
    status() { return { version: state.version, revision: state.revision, entries: Object.keys(state.entries).length, statePath }; },
  });
}
module.exports = { createPersistentCivilizationMemory, MEMORY_VERSION: VERSION };

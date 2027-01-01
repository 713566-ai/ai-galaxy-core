'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const VERSION = 1;
const MAX_DECISIONS = 2000;
const TERMINAL = new Set(['accepted', 'rejected', 'expired', 'conflicted']);
function clone(v) { return JSON.parse(JSON.stringify(v)); }
function hash(v) { return crypto.createHash('sha256').update(JSON.stringify(v)).digest('hex'); }
function str(v, name, max = 240) {
  if (typeof v !== 'string' || !v.trim() || v.length > max) throw new TypeError(`${name} is invalid`);
  return v.trim();
}

function createCollectiveDecisionEngine(options = {}) {
  const statePath = options.statePath;
  if (typeof statePath !== 'string' || !path.isAbsolute(statePath)) throw new TypeError('statePath must be absolute');
  fs.mkdirSync(path.dirname(statePath), { recursive: true, mode: 0o700 });
  let state = { version: VERSION, revision: 0, decisions: {} };

  function persist(next) {
    const body = { version: VERSION, revision: next.revision, decisions: next.decisions };
    const record = { ...body, checksum: hash(body) };
    const lock = `${statePath}.lock`;
    let lockFd; let lockOwned = false; let temp;
    try {
      lockFd = fs.openSync(lock, 'wx', 0o600);
      lockOwned = true;
      fs.writeFileSync(lockFd, JSON.stringify({ pid: process.pid, revision: next.revision }));
      fs.fsyncSync(lockFd);
      let diskRevision = null;
      try {
        const disk = JSON.parse(fs.readFileSync(statePath, 'utf8'));
        const diskBody = { version: disk.version, revision: disk.revision, decisions: disk.decisions };
        if (disk.version !== VERSION || disk.checksum !== hash(diskBody)) throw new Error('on-disk decision ledger checksum invalid');
        diskRevision = disk.revision;
      } catch (readError) { if (readError.code !== 'ENOENT') throw readError; }
      if ((diskRevision === null && next.revision !== 0) ||
          (diskRevision !== null && diskRevision !== next.revision - 1)) {
        throw Object.assign(new Error('collective decision writer is stale; reopen before writing'), { code: 'civ_decision.stale_writer' });
      }
      temp = `${statePath}.${process.pid}.${crypto.randomBytes(8).toString('hex')}.tmp`;
      const fd = fs.openSync(temp, 'wx', 0o600);
      try { fs.writeFileSync(fd, JSON.stringify(record)); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
      fs.renameSync(temp, statePath);
      try { const d = fs.openSync(path.dirname(statePath), 'r'); try { fs.fsyncSync(d); } finally { fs.closeSync(d); } } catch (_) {}
      state = next;
    } catch (e) { if (temp) try { fs.unlinkSync(temp); } catch (_) {} throw e; }
    finally {
      if (lockFd !== undefined) try { fs.closeSync(lockFd); } catch (_) {}
      if (lockOwned) try { fs.unlinkSync(lock); } catch (_) {}
    }
  }

  try {
    const loaded = JSON.parse(fs.readFileSync(statePath, 'utf8'));
    if (!loaded || typeof loaded !== 'object' || Array.isArray(loaded)) {
      throw Object.assign(new Error('collective decision document is not an object'), { code: 'civ_decision.corrupt' });
    }
    const body = { version: loaded.version, revision: loaded.revision, decisions: loaded.decisions };
    if (loaded.version !== VERSION || !Number.isSafeInteger(loaded.revision) || !loaded.decisions ||
        typeof loaded.decisions !== 'object' || Array.isArray(loaded.decisions) ||
        Object.keys(loaded.decisions).length > MAX_DECISIONS || loaded.checksum !== hash(body)) {
      throw Object.assign(new Error('collective decision ledger corrupt'), { code: 'civ_decision.corrupt' });
    }
    state = loaded;
  } catch (e) { if (e.code !== 'ENOENT') throw e; persist(state); }

  function mutate(fn) {
    const next = clone(state);
    const result = fn(next);
    next.revision += 1;
    persist(next);
    return clone(result);
  }
  function create(input, electorate) {
    const id = str(input.id, 'decision id');
    if (state.decisions[id]) throw Object.assign(new Error('decision already exists'), { code: 'civ_decision.duplicate' });
    const members = [...new Set(electorate.map(x => str(x, 'electorate member', 128)))].sort();
    if (members.length < 2) throw new Error('collective decision requires at least two eligible agents');
    const quorum = input.quorum === undefined ? Math.floor(members.length / 2) + 1 : input.quorum;
    const threshold = input.threshold === undefined ? (2 / 3) : input.threshold;
    if (!Number.isInteger(quorum) || quorum < 1 || quorum > members.length) throw new TypeError('quorum is invalid');
    if (!Number.isFinite(threshold) || threshold <= 0.5 || threshold > 1) throw new TypeError('threshold must be >0.5 and <=1');
    return mutate(next => {
      if (Object.keys(next.decisions).length >= MAX_DECISIONS) throw new RangeError('decision ledger capacity reached');
      const item = {
        id, civilizationId: str(input.civilizationId, 'civilizationId'),
        topic: str(input.topic, 'topic'), options: [...new Set(input.options.map(x => str(x, 'option')))].sort(),
        electorate: members, quorum, threshold, votes: {}, status: 'open', round: 1, conflictHistory: [],
        createdTick: Number.isSafeInteger(input.tick) && input.tick >= 0 ? input.tick : 0,
        resolvedTick: null, result: null, conflict: null,
      };
      if (item.options.length < 2) throw new Error('at least two distinct options are required');
      next.decisions[id] = item;
      return item;
    });
  }
  function vote(decisionId, agentId, option, tick = 0) {
    return mutate(next => {
      const d = next.decisions[str(decisionId, 'decisionId')];
      if (!d) throw Object.assign(new Error('decision not found'), { code: 'civ_decision.not_found' });
      if (d.status !== 'open') throw Object.assign(new Error('decision is not open'), { code: 'civ_decision.closed' });
      const voter = str(agentId, 'agentId', 128);
      if (!d.electorate.includes(voter)) throw Object.assign(new Error('agent is not in electorate'), { code: 'civ_decision.forbidden' });
      const choice = str(option, 'option');
      if (!d.options.includes(choice)) throw new TypeError('unknown decision option');
      if (d.votes[voter]) {
        if (d.votes[voter].option === choice) return d;
        throw Object.assign(new Error('vote is immutable once cast'), { code: 'civ_decision.vote_conflict' });
      }
      d.votes[voter] = { option: choice, tick: Number.isSafeInteger(tick) && tick >= 0 ? tick : 0 };
      resolve(d, tick);
      return d;
    });
  }
  function resolve(d, tick) {
    const cast = Object.values(d.votes);
    if (cast.length < d.quorum) return;
    const counts = Object.fromEntries(d.options.map(o => [o, 0]));
    for (const v of cast) counts[v.option] += 1;
    const ranked = Object.entries(counts).sort((a,b) => (b[1]-a[1]) || a[0].localeCompare(b[0]));
    const [winner, votes] = ranked[0];
    const ratio = votes / cast.length;
    if (ranked.length > 1 && ranked[0][1] === ranked[1][1]) {
      if (cast.length === d.electorate.length) {
        d.status = 'conflicted'; d.conflict = { reason: 'tie', counts }; d.resolvedTick = tick;
      }
      return;
    }
    if (ratio >= d.threshold) {
      d.status = 'accepted'; d.result = { option: winner, votes, totalVotes: cast.length, ratio }; d.resolvedTick = tick;
    } else if (cast.length === d.electorate.length) {
      d.status = 'conflicted'; d.conflict = { reason: 'no_supermajority', counts }; d.resolvedTick = tick;
    }
  }
  function reopenConflict(decisionId, agentId, tick, note) {
    return mutate(next => {
      const d = next.decisions[str(decisionId, 'decisionId')];
      if (!d) throw Object.assign(new Error('decision not found'), { code: 'civ_decision.not_found' });
      if (d.status !== 'conflicted') throw Object.assign(new Error('only conflicted decisions can be reopened'), { code: 'civ_decision.not_conflicted' });
      const actor = str(agentId, 'agentId', 128);
      if (!d.electorate.includes(actor)) throw Object.assign(new Error('reopen actor is not in electorate'), { code: 'civ_decision.forbidden' });
      if (d.round >= 3) throw Object.assign(new Error('maximum deliberation rounds reached'), { code: 'civ_decision.round_limit' });
      d.conflictHistory.push({ round: d.round, votes: d.votes, conflict: d.conflict, resolvedTick: d.resolvedTick, reopenedBy: actor, note: str(note, 'resolution note', 1000) });
      d.round += 1; d.votes = {}; d.status = 'open'; d.result = null; d.conflict = null; d.resolvedTick = null;
      d.reopenedTick = Number.isSafeInteger(tick) && tick >= 0 ? tick : 0;
      return d;
    });
  }
  return Object.freeze({
    create, vote, reopenConflict,
    get(id) { return state.decisions[id] ? clone(state.decisions[id]) : null; },
    list(filter = {}) { return Object.values(state.decisions).filter(d => !filter.civilizationId || d.civilizationId === filter.civilizationId).sort((a,b)=>a.createdTick-b.createdTick || a.id.localeCompare(b.id)).map(clone); },
    expire(id, tick) { return mutate(next => { const d=next.decisions[id]; if (!d) throw new Error('decision not found'); if (d.status === 'open') { d.status='expired'; d.resolvedTick=tick; } return d; }); },
    status() { return { revision: state.revision, decisions: Object.keys(state.decisions).length, open: Object.values(state.decisions).filter(d=>d.status==='open').length, terminal: Object.values(state.decisions).filter(d=>TERMINAL.has(d.status)).length }; },
  });
}
module.exports = { createCollectiveDecisionEngine };

'use strict';

const fs = require('fs');
const path = require('path');
const { SimulationKernel } = require('../kernel');
const { AgentScheduler } = require('../agents/scheduler');
const { CAPS, DECISION_PHASES } = require('../agents/constants');
const { computeDomainStateHash } = require('../domain/worldState');
const { hashObject } = require('../kernel/canonical');

const OP_AUTH = { role: 'operator', sourceKind: 'api', sourceId: 'p41-test', tokenId: 'p41-op', scopes: [] };
const SYS_AUTH = { role: 'system', sourceKind: 'system', sourceId: 'p41-test', tokenId: 'p41-sys', scopes: ['system:tick'] };

function cpuMs() {
  const c = process.cpuUsage();
  return (c.user + c.system) / 1000;
}

function fileBytes(p) {
  try { return fs.statSync(p).size; } catch (_) { return 0; }
}

function mkWorld({ dataDir, seed = 'p41-seed', empires = 2, agents = 1, devAgents = 0 } = {}) {
  const k = new SimulationKernel({ dataDir }).init({ seed, worldId: 'p41-world' });
  const sched = new AgentScheduler(k, { maxAgents: CAPS.AGENT_COUNT });
  let seq = 0;
  const send = (type, payload, auth = OP_AUTH) => {
    seq += 1;
    return k.submitCommand({ commandId: `p41_cmd_${String(seq).padStart(6, '0')}`, type, payload }, auth);
  };
  const r = send('civilization.create', { civilizationId: 'civ1', name: 'Civ One' });
  if (r.applied.status !== 'applied') throw new Error(`civ: ${r.applied.code}`);
  for (let i = 1; i <= empires; i++) {
    const e = send('empire.create', { empireId: `emp${i}`, name: `Empire ${i}`, civilizationId: 'civ1' });
    if (e.applied.status !== 'applied') throw new Error(`emp: ${e.applied.code}`);
  }
  const ids = [];
  for (let i = 1; i <= agents; i++) {
    const id = `ag_${String(i).padStart(2, '0')}`;
    ids.push(id);
    const kind = i <= devAgents ? 'dev' : 'world';
    const c = send('agent.create', { agentId: id, name: `Agent ${i}`, empireId: `emp${((i - 1) % empires) + 1}`, role: kind });
    if (c.applied.status !== 'applied') throw new Error(`agent.create ${id}: ${c.applied.code}`);
    const s = k.submitCommand({ commandId: `p41_spawn_${id}`, type: kind === 'dev' ? 'dev.command' : 'agent.command', payload: { agentId: id, op: 'spawn', kind } }, sched.agentAuth(id));
    if (s.applied.status !== 'applied') throw new Error(`spawn ${id}: ${s.applied.code}`);
  }
  return { k, sched, send, ids };
}

/**
 * Verifies every retained event's canonical hash and prev/next domain hash chain,
 * plus contiguous seq numbers and snapshot hashes.
 */
function assertEventChainIntegrity(k) {
  const meta = k.getStorageMeta();
  const snap = k.persistence.loadSnapshot();
  const events = k.persistence.loadEvents().events;
  if (snap.domainStateHash !== computeDomainStateHash(snap.domainState)) throw new Error('snapshot domain hash mismatch');
  if (events.length > 0) {
    if (events[0].seq !== meta.baseSeq) throw new Error(`event chain starts at ${events[0].seq}, expected ${meta.baseSeq}`);
    for (let i = 0; i < events.length; i++) {
      const e = events[i];
      if (e.seq !== meta.baseSeq + i) throw new Error(`non-contiguous seq at ${i}`);
      if (e.prevDomainStateHash !== (i === 0 ? snap.domainStateHash /* may be compacted */ : events[i - 1].nextDomainStateHash)) {
        if (i > 0) throw new Error(`prevDomainStateHash mismatch at seq ${e.seq}: got ${e.prevDomainStateHash} expected ${events[i - 1].nextDomainStateHash}, type=${e.type}, cmd=${e.causationId}, prevType=${events[i - 1].type}, prevCmd=${events[i - 1].causationId}`);
      }
      const { eventCanonicalHash, ...rest } = e;
      const recalculated = hashObject(rest);
      if (recalculated !== eventCanonicalHash) throw new Error(`eventCanonicalHash mismatch at seq ${e.seq}`);
    }
    if (events[events.length - 1].seq !== meta.lastCommittedEventSeq) throw new Error('last event seq mismatch');
    if (events[events.length - 1].nextDomainStateHash !== snap.domainStateHash) throw new Error('final nextDomainStateHash != snapshot domainStateHash');
  }
  return { count: events.length, baseSeq: meta.baseSeq, lastSeq: meta.lastCommittedEventSeq };
}

function measureMemory(ac) {
  let items = 0;
  let bytes = 0;
  for (const rec of Object.values(ac.agents || {})) {
    const m = rec.memory;
    items += m.working.items.length + m.episodic.length + m.semantic.length + m.procedural.length + m.knowledge.length;
    bytes += Buffer.byteLength(JSON.stringify(m), 'utf8');
  }
  return { items, bytes };
}

function phaseCoverage(k, agentId) {
  const events = k.persistence.loadEvents().events;
  const decision = events.filter(e => e.type === 'agent.decision' && e.payload.agentId === agentId).slice(-1)[0];
  const action = events.filter(e => e.type === 'agent.action' && e.payload.agentId === agentId).slice(-1)[0];
  const learn = events.filter(e => e.type === 'agent.learn' && e.payload.agentId === agentId).slice(-1)[0];
  return { decision: !!decision, action: !!action, learn: !!learn, phases: DECISION_PHASES };
}

function snapshotSizes(k) {
  return {
    snapshotBytes: fileBytes(k.persistence.snapshotPath),
    eventsBytes: fileBytes(k.persistence.eventsPath),
    journalBytes: fileBytes(k.persistence.journalPath),
  };
}

module.exports = {
  OP_AUTH, SYS_AUTH, cpuMs, fileBytes, mkWorld,
  assertEventChainIntegrity, measureMemory, phaseCoverage, snapshotSizes,
};

'use strict';

const { assert, mkTmp, rmrf, test, opAuth } = require('./harness');
const { SimulationKernel } = require('../kernel');
const { Persistence, CrashInjectionError } = require('../persistence/persistence');
const { recover, validateEventWindow } = require('../kernel/recovery');
const { computeDomainStateHash, computeStorageMetaHash, computeCommitHash } = require('../domain/worldState');
const limits = require('../kernel/limits');

const STAGES = ['S0', 'S1', 'S2', 'S3', 'S4', 'S5', 'S6', 'S7', 'S7.5', 'S8'];
const COMMITTED_STAGES = new Set(['S7', 'S7.5', 'S8']);

function verifyStorage(dir) {
  const p = new Persistence(dir);
  const rec = recover(p);
  const snap = p.loadSnapshot();
  assert.ok(snap, 'snapshot must exist');
  assert.equal(snap.domainStateHash, computeDomainStateHash(snap.domainState));
  assert.equal(snap.storageMetaHash, computeStorageMetaHash(snap.storageMeta));
  assert.equal(snap.commitHash, computeCommitHash(snap.domainStateHash, snap.storageMetaHash));
  const ev = p.loadEvents().events;
  validateEventWindow(ev, snap.storageMeta.baseSeq, snap.storageMeta.lastCommittedEventSeq, snap.domainStateHash);
  assert.equal(p.loadJournal(), null, 'journal must be cleared after recovery');
  const k = new SimulationKernel({ dataDir: dir }).init();
  assert.equal(computeDomainStateHash(k.getState()), snap.domainStateHash);
  return { rec, snap, events: ev, kernel: k, persistence: p };
}

function expectCrash(fn, stage) {
  let thrown = null;
  try { fn(); } catch (e) { thrown = e; }
  assert.ok(thrown instanceof CrashInjectionError, `expected CrashInjectionError at ${stage}, got ${thrown && thrown.message}`);
  assert.equal(thrown.stage, stage);
}

async function walCrashTests() {
  const results = [];

  // --- TX-ENQUEUE crash matrix S0..S8 ---
  for (const stage of STAGES) {
    results.push(await test(`WAL crash TX-ENQUEUE @${stage}`, async () => {
      const dir = mkTmp();
      try {
        const k = new SimulationKernel({ dataDir: dir }).init({ seed: 'wal-enq', worldId: 'w' });
        k.submitCommand({ commandId: 'cmd_enq_base', type: 'civilization.create', payload: { civilizationId: 'civ1', name: 'Civ 1' } }, opAuth());
        const baseHash = computeDomainStateHash(k.getState());
        const baseSeq = k.getStorageMeta().lastCommittedEventSeq;
        k.hooks = { crashAt: stage };
        const cmd = { commandId: 'cmd_enq_crash', type: 'empire.create', payload: { empireId: 'empC', name: 'Empire C', civilizationId: 'civ1' } };
        expectCrash(() => k.proposeCommand(cmd, opAuth()), stage);
        assert.equal(computeDomainStateHash(k.getState()), baseHash, 'live domain must not change on failed enqueue');
        k.close();

        const { rec, snap, events, kernel: k2 } = verifyStorage(dir);
        const queued = !!k2.getStorageMeta().commandQueue.find(c => c.commandId === 'cmd_enq_crash');
        const expectQueued = COMMITTED_STAGES.has(stage) || stage === 'S7.5';
        assert.equal(queued, expectQueued, `queue state mismatch after ${rec.action}`);
        assert.equal(snap.domainStateHash, baseHash, 'TX-ENQUEUE never changes domain state');
        assert.equal(snap.storageMeta.lastCommittedEventSeq, baseSeq, 'enqueue emits no events');
        assert.equal(events.length, baseSeq);

        // Reproposing must be idempotent and never double-apply.
        k2.hooks = null;
        const r = k2.submitCommand(cmd, opAuth());
        if (expectQueued) {
          assert.equal(r.enqueue.status, 'duplicate');
          assert.equal(r.enqueue.duplicateOf, 'queued');
        } else {
          assert.equal(r.enqueue.status, 'queued');
        }
        assert.equal(r.applied.status, 'applied');
        const dup = k2.submitCommand(cmd, opAuth());
        assert.equal(dup.enqueue.status, 'duplicate');
        assert.equal(dup.enqueue.duplicateOf, 'terminal');
        assert.ok(k2.getState().empires.empC);
        assert.equal(k2.getEvents(0, 1000).filter(e => e.type === 'empire.created' && e.payload.empireId === 'empC').length, 1);
        k2.close();
      } finally { rmrf(dir); }
    }));
  }

  // --- TX-APPLY crash matrix S0..S8 ---
  for (const stage of STAGES) {
    results.push(await test(`WAL crash TX-APPLY @${stage}`, async () => {
      const dir = mkTmp();
      try {
        const k = new SimulationKernel({ dataDir: dir }).init({ seed: 'wal-apply', worldId: 'w' });
        k.submitCommand({ commandId: 'cmd_app_base', type: 'civilization.create', payload: { civilizationId: 'civ1', name: 'Civ 1' } }, opAuth());
        const baseHash = computeDomainStateHash(k.getState());
        const baseSeq = k.getStorageMeta().lastCommittedEventSeq;
        const cmd = { commandId: 'cmd_app_crash', type: 'empire.create', payload: { empireId: 'empA', name: 'Empire A', civilizationId: 'civ1' } };
        assert.equal(k.proposeCommand(cmd, opAuth()).status, 'queued');
        // Compute expected next hash without committing through the crashing kernel.
        const probeDir = mkTmp();
        let expectedNextHash;
        try {
          const probe = new SimulationKernel({ dataDir: probeDir }).init({ seed: 'wal-apply', worldId: 'w' });
          probe.submitCommand({ commandId: 'cmd_app_base', type: 'civilization.create', payload: { civilizationId: 'civ1', name: 'Civ 1' } }, opAuth());
          probe.submitCommand(cmd, opAuth());
          expectedNextHash = computeDomainStateHash(probe.getState());
          probe.close();
        } finally { rmrf(probeDir); }

        k.hooks = { crashAt: stage };
        expectCrash(() => k.applyNext(), stage);
        assert.equal(computeDomainStateHash(k.getState()), baseHash, 'live domain must not change on failed apply');
        k.close();

        const { rec, snap, events, kernel: k2 } = verifyStorage(dir);
        const committed = COMMITTED_STAGES.has(stage) || stage === 'S7.5';
        assert.equal(snap.domainStateHash, committed ? expectedNextHash : baseHash, `domain hash mismatch after ${rec.action}`);
        assert.equal(!!k2.getState().empires.empA, committed, 'empire apply visibility');
        assert.equal(snap.storageMeta.lastCommittedEventSeq, baseSeq + (committed ? 1 : 0));
        assert.equal(events.filter(e => e.type === 'empire.created' && e.payload.empireId === 'empA').length, committed ? 1 : 0);

        // Continue from recovered state: apply exactly once, no duplicate events or double apply.
        k2.hooks = null;
        const r = k2.submitCommand(cmd, opAuth());
        if (!committed) {
          assert.equal(r.applied.status, 'applied');
        } else {
          assert.equal(r.enqueue.status, 'duplicate');
          assert.equal(r.enqueue.duplicateOf, 'terminal');
        }
        assert.equal(k2.getState().empires.empA.name, 'Empire A');
        assert.equal(k2.getEvents(0, 1000).filter(e => e.type === 'empire.created' && e.payload.empireId === 'empA').length, 1);
        assert.equal(computeDomainStateHash(k2.getState()), expectedNextHash);
        k2.close();
      } finally { rmrf(dir); }
    }));
  }

  // --- TX-COMPACTION crash matrix S0..S8 + S7.5 (event log replacement) ---
  const saved = {
    RETENTION_TARGET: limits.RETENTION_TARGET,
    COMPACTION_HIGH_WATER: limits.COMPACTION_HIGH_WATER,
    MAX_RETAINED_EVENTS_COMMITTED_HARD: limits.MAX_RETAINED_EVENTS_COMMITTED_HARD,
    COMPACTION_LOG_BYTES_HIGH: limits.COMPACTION_LOG_BYTES_HIGH,
  };
  try {
    for (const stage of STAGES) {
      results.push(await test(`WAL crash TX-COMPACTION @${stage}`, async () => {
        limits.RETENTION_TARGET = 3;
        limits.COMPACTION_HIGH_WATER = 10;
        limits.MAX_RETAINED_EVENTS_COMMITTED_HARD = 20;
        limits.COMPACTION_LOG_BYTES_HIGH = 1000000;
        const dir = mkTmp();
        try {
          const k = new SimulationKernel({ dataDir: dir }).init({ seed: 'wal-compact', worldId: 'w' });
          for (let i = 0; i < 8; i++) {
            k.submitCommand({ commandId: `cmd_compact_${String(i).padStart(4, '0')}`, type: 'sim.noop', payload: { i } }, opAuth());
          }
          const baseHash = computeDomainStateHash(k.getState());
          const beforeEvents = k.getEvents(0, 1000);
          assert.equal(beforeEvents.length, 8);
          assert.equal(k.getStorageMeta().baseSeq, 1);
          // Now lower high-water so compaction triggers.
          limits.COMPACTION_HIGH_WATER = 5;
          k.hooks = { crashAt: stage };
          expectCrash(() => k._ensureCompactionIfNeeded(), stage);
          k.close();

          const { rec, snap, events, kernel: k2 } = verifyStorage(dir);
          const compacted = COMMITTED_STAGES.has(stage) || stage === 'S7.5';
          assert.equal(snap.baseSeq ?? snap.storageMeta.baseSeq, compacted ? 6 : 1, `baseSeq after ${rec.action}`);
          assert.equal(snap.storageMeta.retainedEventCount, compacted ? 3 : 8);
          assert.equal(snap.domainStateHash, baseHash, 'compaction never changes domain state');
          assert.equal(events.length, compacted ? 3 : 8);
          assert.equal(events[0].seq, compacted ? 6 : 1);
          assert.equal(events[events.length - 1].seq, 8);
          for (const e of events) {
            const orig = beforeEvents.find(o => o.seq === e.seq);
            assert.equal(e.eventCanonicalHash, orig.eventCanonicalHash, 'eventCanonicalHash preserved');
          }
          // Kernel continues cleanly after recovery, no duplicate seqs.
          k2.hooks = null;
          const next = k2.submitCommand({ commandId: 'cmd_compact_after', type: 'sim.noop', payload: {} }, opAuth());
          assert.equal(next.applied.status, 'applied');
          const after = k2.getEvents(0, 1000);
          for (let i = 1; i < after.length; i++) assert.equal(after[i].seq, after[i - 1].seq + 1);
          assert.equal(after[after.length - 1].seq, 9);
          k2.close();
        } finally { rmrf(dir); }
      }));
    }
  } finally {
    Object.assign(limits, saved);
  }

  return results;
}

module.exports = { walCrashTests };

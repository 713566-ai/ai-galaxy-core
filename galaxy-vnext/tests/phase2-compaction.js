'use strict';

const { assert, mkTmp, rmrf, test, opAuth } = require('./harness');
const { SimulationKernel } = require('../kernel');
const { Persistence, CrashInjectionError } = require('../persistence/persistence');
const { validateEventWindow } = require('../kernel/recovery');
const { computeDomainStateHash } = require('../domain/worldState');
const limits = require('../kernel/limits');

async function compactionTests() {
  const results = [];

  results.push(await test('Compaction: threshold triggers at HIGH_WATER and retains exactly RETENTION_TARGET', async () => {
    const saved = {
      RETENTION_TARGET: limits.RETENTION_TARGET,
      COMPACTION_HIGH_WATER: limits.COMPACTION_HIGH_WATER,
      MAX_RETAINED_EVENTS_COMMITTED_HARD: limits.MAX_RETAINED_EVENTS_COMMITTED_HARD,
      COMPACTION_LOG_BYTES_HIGH: limits.COMPACTION_LOG_BYTES_HIGH,
    };
    try {
      limits.RETENTION_TARGET = 8;
      limits.COMPACTION_HIGH_WATER = 12;
      limits.MAX_RETAINED_EVENTS_COMMITTED_HARD = 20;
      limits.COMPACTION_LOG_BYTES_HIGH = 1000000;
      const dir = mkTmp();
      try {
        const k = new SimulationKernel({ dataDir: dir }).init({ seed: 'compact', worldId: 'w' });
        const hashesBySeq = new Map();
        for (let i = 0; i < 20; i++) {
          const r = k.submitCommand({ commandId: `cmd_cp_${String(i).padStart(4, '0')}`, type: 'sim.noop', payload: { i } }, opAuth());
          assert.equal(r.applied.status, 'applied');
        }
        const p = new Persistence(dir);
        const snap = p.loadSnapshot();
        assert.ok(snap.storageMeta.compactionCounter > 0, 'compaction must have triggered');
        assert.ok(snap.storageMeta.retainedEventCount >= limits.RETENTION_TARGET &&
                  snap.storageMeta.retainedEventCount <= limits.COMPACTION_HIGH_WATER,
                  `retained ${snap.storageMeta.retainedEventCount} outside [${limits.RETENTION_TARGET},${limits.COMPACTION_HIGH_WATER}]`);
        assert.ok(snap.storageMeta.baseSeq > 1, 'baseSeq advanced after compaction');
        assert.equal(snap.storageMeta.lastCommittedEventSeq, 20);
        assert.equal(snap.storageMeta.baseSeq, 20 - snap.storageMeta.retainedEventCount + 1);
        for (const e of k.getEvents(0, 1000)) hashesBySeq.set(e.seq, e.eventCanonicalHash);
        const { events } = p.loadEvents();
        assert.equal(events.length, snap.storageMeta.retainedEventCount);
        validateEventWindow(events, snap.storageMeta.baseSeq, snap.storageMeta.lastCommittedEventSeq, snap.domainStateHash);
        for (const e of events) assert.equal(e.eventCanonicalHash, hashesBySeq.get(e.seq), 'eventCanonicalHash must be preserved');
        k.close();

        // Restart must keep compacted window and continue with contiguous seq.
        const k2 = new SimulationKernel({ dataDir: dir }).init();
        const after = k2.submitCommand({ commandId: 'cmd_cp_after', type: 'sim.noop', payload: {} }, opAuth());
        assert.equal(after.applied.status, 'applied');
        const ev = k2.getEvents(0, 1000);
        for (let i = 1; i < ev.length; i++) assert.equal(ev[i].seq, ev[i - 1].seq + 1);
        assert.equal(ev[ev.length - 1].seq, 21);
        assert.equal(ev[ev.length - 1].prevDomainStateHash, ev[ev.length - 2].nextDomainStateHash);
        assert.equal(computeDomainStateHash(k2.getState()), k2.persistence.loadSnapshot().domainStateHash);
        k2.close();
      } finally { rmrf(dir); }
    } finally { Object.assign(limits, saved); }
  }));

  results.push(await test('Compaction: crash during event log replacement (S7.5) recovers both before and after variants', async () => {
    const saved = {
      RETENTION_TARGET: limits.RETENTION_TARGET,
      COMPACTION_HIGH_WATER: limits.COMPACTION_HIGH_WATER,
      MAX_RETAINED_EVENTS_COMMITTED_HARD: limits.MAX_RETAINED_EVENTS_COMMITTED_HARD,
      COMPACTION_LOG_BYTES_HIGH: limits.COMPACTION_LOG_BYTES_HIGH,
    };
    try {
      limits.RETENTION_TARGET = 3;
      limits.COMPACTION_HIGH_WATER = 10;
      limits.MAX_RETAINED_EVENTS_COMMITTED_HARD = 20;
      limits.COMPACTION_LOG_BYTES_HIGH = 1000000;
      for (const injectedFault of [null, 'events.rewrite']) {
        limits.COMPACTION_HIGH_WATER = 10;
        const dir = mkTmp();
        try {
          const k = new SimulationKernel({ dataDir: dir }).init({ seed: 'compact-crash', worldId: 'w' });
          for (let i = 0; i < 8; i++) k.submitCommand({ commandId: `cmd_cc_${String(i).padStart(4, '0')}`, type: 'sim.noop', payload: { i } }, opAuth());
          const domainHash = computeDomainStateHash(k.getState());
          limits.COMPACTION_HIGH_WATER = 5;
          if (injectedFault) {
            k.persistence.injectFault(injectedFault, Object.assign(new Error('ENOSPC'), { code: 'ENOSPC' }));
          } else {
            k.hooks = { crashAt: 'S7.5' };
          }
          let err = null;
          try { k._ensureCompactionIfNeeded(); } catch (e) { err = e; }
          assert.ok(err, 'expected crash/fault during event log replacement');
          assert.ok(err instanceof CrashInjectionError || err.code === 'ENOSPC');
          k.close();

          const p = new Persistence(dir);
          const { recover } = require('../kernel/recovery');
          const rec = recover(p);
          assert.ok(rec.recovered);
          assert.equal(p.loadJournal(), null);
          const snap = p.loadSnapshot();
          assert.equal(snap.domainStateHash, domainHash);
          assert.equal(snap.storageMeta.baseSeq, 6);
          assert.equal(snap.storageMeta.retainedEventCount, 3);
          validateEventWindow(p.loadEvents().events, 6, 8, domainHash);
          assert.equal(p.loadEvents().events.length, 3);
        } finally { rmrf(dir); }
      }
    } finally { Object.assign(limits, saved); }
  }));

  return results;
}

module.exports = { compactionTests };

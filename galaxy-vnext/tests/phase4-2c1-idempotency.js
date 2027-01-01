'use strict';

const { fs, assert, mkTmp, rmrf, test, opAuth, sysAuth } = require('./harness');
const { SimulationKernel } = require('../kernel/kernel');
const { Persistence, CrashInjectionError } = require('../persistence/persistence');
const { recover } = require('../kernel/recovery');
const { computeDomainStateHash, computeStorageMetaHash, computeCommitHash } = require('../domain/worldState');
const limits = require('../kernel/limits');

async function run() {
  const results = [];

  results.push(await test('1. >2048 sequential system.advance_tick operations succeed without idempotency.store_full', async () => {
    const dir = mkTmp();
    const origRingMax = limits.IDEMPOTENCY_RING_MAX;
    const origRetain = limits.RETENTION_TARGET;
    const origHigh = limits.COMPACTION_HIGH_WATER;
    try {
      // Keep ring and event-log window compact so 2058 full WAL ticks complete in seconds,
      // while leaving IDEMPOTENCY_DURABLE_MAX = 2048 untouched.
      limits.IDEMPOTENCY_RING_MAX = 64;
      limits.RETENTION_TARGET = 32;
      limits.COMPACTION_HIGH_WATER = 48;
      const fastFs = { ...fs, fsyncSync: () => {} };
      const k = new SimulationKernel({ dataDir: dir, fsAdapter: fastFs }).init({ seed: 'c1-2048-ticks', worldId: 'w-c1' });
      const totalTicks = limits.IDEMPOTENCY_DURABLE_MAX + 10; // 2058 ticks
      for (let i = 0; i < totalTicks; i++) {
        const res = k.tick(sysAuth());
        assert.equal(res.applied.status, 'applied', `tick ${i} failed: ${res.applied && res.applied.code}`);
      }
      assert.equal(k.getState().meta.tick, totalTicks);
      const meta = k.getStorageMeta();
      assert.equal(meta.durableIdempotency.length, 0, 'system.advance_tick must not consume durableIdempotency');
      assert.ok(meta.idempotencyRing.length <= limits.IDEMPOTENCY_RING_MAX);
      assert.equal(meta.commandQueue.length, 0);
      k.close();
    } finally {
      limits.IDEMPOTENCY_RING_MAX = origRingMax;
      limits.RETENTION_TARGET = origRetain;
      limits.COMPACTION_HIGH_WATER = origHigh;
      rmrf(dir);
    }
  }));

  results.push(await test('2. Duplicate tick command handling within retention window', async () => {
    const dir = mkTmp();
    try {
      const k = new SimulationKernel({ dataDir: dir }).init({ seed: 'c1-dup-tick', worldId: 'w-c1' });
      const env = { commandId: 'cmd_tick_1_w-c1', type: 'system.advance_tick', expectedTick: 0, payload: {}, meta: { traceId: 't1' } };
      const first = k.submitCommand(env, sysAuth());
      assert.equal(first.applied.status, 'applied');
      assert.equal(k.getState().meta.tick, 1);

      const dup = k.submitCommand(env, sysAuth());
      assert.equal(dup.enqueue.status, 'duplicate');
      assert.equal(dup.enqueue.duplicateOf, 'terminal');
      assert.equal(dup.applied.status, 'applied');
      assert.equal(k.getState().meta.tick, 1);

      assert.throws(
        () => k.proposeCommand({ ...env, meta: { traceId: 'tampered' } }, sysAuth()),
        (e) => e.code === 'idempotency.key_conflict'
      );
      k.close();
    } finally { rmrf(dir); }
  }));

  results.push(await test('3. Old tick command cannot advance world again after retention eviction', async () => {
    const dir = mkTmp();
    const origRingMax = limits.IDEMPOTENCY_RING_MAX;
    try {
      limits.IDEMPOTENCY_RING_MAX = 8;
      const k = new SimulationKernel({ dataDir: dir }).init({ seed: 'c1-evict-tick', worldId: 'w-c1' });
      const firstEnv = { commandId: 'cmd_tick_1_w-c1', type: 'system.advance_tick', expectedTick: 0, payload: {}, meta: { traceId: 't1' } };
      assert.equal(k.submitCommand(firstEnv, sysAuth()).applied.status, 'applied');
      for (let i = 1; i < 12; i++) {
        assert.equal(k.tick(sysAuth()).applied.status, 'applied');
      }
      assert.equal(k.getState().meta.tick, 12);
      assert.ok(!k.getStorageMeta().idempotencyRing.some(r => r.commandId === firstEnv.commandId), 'first tick should be evicted from ring');

      assert.throws(
        () => k.proposeCommand(firstEnv, sysAuth()),
        (e) => e.code === 'conflict.stale_tick'
      );
      assert.equal(k.getState().meta.tick, 12);
      k.close();
    } finally {
      limits.IDEMPOTENCY_RING_MAX = origRingMax;
      rmrf(dir);
    }
  }));

  results.push(await test('4. Durable business-command duplicate behavior remains unchanged across ring eviction', async () => {
    const dir = mkTmp();
    const origRingMax = limits.IDEMPOTENCY_RING_MAX;
    try {
      limits.IDEMPOTENCY_RING_MAX = 8;
      const k = new SimulationKernel({ dataDir: dir }).init({ seed: 'c1-durable', worldId: 'w-c1' });
      assert.equal(k.submitCommand({ commandId: 'cmd_emp_a1', type: 'empire.create', payload: { empireId: 'e1', name: 'E1' } }, opAuth()).applied.status, 'applied');
      assert.equal(k.submitCommand({ commandId: 'cmd_emp_a2', type: 'empire.create', payload: { empireId: 'e2', name: 'E2' } }, opAuth()).applied.status, 'applied');

      const tradeEnv = { commandId: 'cmd_trade_0001', type: 'economy.trade', payload: { fromEmpireId: 'e1', toEmpireId: 'e2', amount: 10 } };
      assert.equal(k.submitCommand(tradeEnv, opAuth()).applied.status, 'applied');

      // Churn idempotencyRing past capacity with ticks + noops
      for (let i = 0; i < 15; i++) {
        assert.equal(k.tick(sysAuth()).applied.status, 'applied');
        assert.equal(k.submitCommand({ commandId: `cmd_noop_${i}`, type: 'sim.noop', payload: {} }, opAuth()).applied.status, 'applied');
      }

      // Durable record must still return duplicate and never re-execute
      const treasBefore = k.getState().empires.e1.treasury;
      const dup = k.submitCommand(tradeEnv, opAuth());
      assert.equal(dup.enqueue.status, 'duplicate');
      assert.equal(dup.enqueue.duplicateOf, 'terminal');
      assert.equal(k.getState().empires.e1.treasury, treasBefore);
      assert.throws(
        () => k.proposeCommand({ ...tradeEnv, payload: { fromEmpireId: 'e1', toEmpireId: 'e2', amount: 20 } }, opAuth()),
        (e) => e.code === 'idempotency.key_conflict'
      );
      k.close();
    } finally {
      limits.IDEMPOTENCY_RING_MAX = origRingMax;
      rmrf(dir);
    }
  }));

  results.push(await test('5. Capacity failure does not corrupt queue state or block ticks', async () => {
    const dir = mkTmp();
    const origDurableMax = limits.IDEMPOTENCY_DURABLE_MAX;
    try {
      limits.IDEMPOTENCY_DURABLE_MAX = 2;
      const k = new SimulationKernel({ dataDir: dir }).init({ seed: 'c1-cap-fail', worldId: 'w-c1' });
      assert.equal(k.submitCommand({ commandId: 'cmd_emp_b1', type: 'empire.create', payload: { empireId: 'e1', name: 'E1' } }, opAuth()).applied.status, 'applied');
      assert.equal(k.submitCommand({ commandId: 'cmd_emp_b2', type: 'empire.create', payload: { empireId: 'e2', name: 'E2' } }, opAuth()).applied.status, 'applied');

      // Queue 3 trades while durableIdempotency has 0/2 slots used
      assert.equal(k.proposeCommand({ commandId: 'cmd_tr_001', type: 'economy.trade', payload: { fromEmpireId: 'e1', toEmpireId: 'e2', amount: 5 } }, opAuth()).status, 'queued');
      assert.equal(k.proposeCommand({ commandId: 'cmd_tr_002', type: 'economy.trade', payload: { fromEmpireId: 'e1', toEmpireId: 'e2', amount: 5 } }, opAuth()).status, 'queued');
      assert.equal(k.proposeCommand({ commandId: 'cmd_tr_003', type: 'economy.trade', payload: { fromEmpireId: 'e1', toEmpireId: 'e2', amount: 5 } }, opAuth()).status, 'queued');

      assert.equal(k.applyNext().status, 'applied');
      assert.equal(k.applyNext().status, 'applied');
      const treasAtCap = k.getState().empires.e1.treasury;

      // 3rd pre-queued trade hits durable cap: must reject cleanly and dequeue
      const third = k.applyNext();
      assert.equal(third.status, 'rejected');
      assert.equal(third.code, 'idempotency.store_full');
      assert.equal(k.getStorageMeta().commandQueue.length, 0);
      assert.equal(k.getState().empires.e1.treasury, treasAtCap);

      // New critical business command is rejected at proposeCommand
      assert.throws(
        () => k.proposeCommand({ commandId: 'cmd_tr_004', type: 'economy.trade', payload: { fromEmpireId: 'e1', toEmpireId: 'e2', amount: 5 } }, opAuth()),
        (e) => e.code === 'idempotency.store_full'
      );
      assert.equal(k.getStorageMeta().commandQueue.length, 0);

      // Existing durable trade still returns duplicate
      assert.equal(k.proposeCommand({ commandId: 'cmd_tr_001', type: 'economy.trade', payload: { fromEmpireId: 'e1', toEmpireId: 'e2', amount: 5 } }, opAuth()).status, 'duplicate');

      // system.advance_tick is still unblocked
      assert.equal(k.tick(sysAuth()).applied.status, 'applied');
      assert.equal(k.getState().meta.tick, 1);
      k.close();
    } finally {
      limits.IDEMPOTENCY_DURABLE_MAX = origDurableMax;
      rmrf(dir);
    }
  }));

  results.push(await test('6. Failed transaction leaves state hashes and persistence consistent', async () => {
    const dir = mkTmp();
    try {
      const k = new SimulationKernel({ dataDir: dir }).init({ seed: 'c1-tx-fail', worldId: 'w-c1' });
      assert.equal(k.tick(sysAuth()).applied.status, 'applied');
      const snapBefore = k.persistence.loadSnapshot();

      k.hooks = { crashAt: 'S3' };
      assert.throws(
        () => k.tick(sysAuth()),
        (e) => e instanceof CrashInjectionError && e.stage === 'S3'
      );
      k.close();

      const rec = recover(new Persistence(dir));
      assert.equal(rec.action, 'rollback');
      const k2 = new SimulationKernel({ dataDir: dir }).init({ seed: 'c1-tx-fail', worldId: 'w-c1' });
      const snapAfter = k2.persistence.loadSnapshot();
      assert.equal(snapAfter.domainStateHash, snapBefore.domainStateHash);
      assert.equal(snapAfter.storageMetaHash, snapBefore.storageMetaHash);
      assert.equal(snapAfter.commitHash, snapBefore.commitHash);
      assert.equal(k2.getStorageMeta().commandQueue.length, 0);
      k2.close();
    } finally { rmrf(dir); }
  }));

  results.push(await test('7. Recovery/replay produces identical hashes to uninterrupted execution', async () => {
    const dirA = mkTmp();
    const dirB = mkTmp();
    try {
      const kA = new SimulationKernel({ dataDir: dirA }).init({ seed: 'c1-replay', worldId: 'w-c1' });
      const kB = new SimulationKernel({ dataDir: dirB }).init({ seed: 'c1-replay', worldId: 'w-c1' });

      const runPrefix = (k) => {
        k.submitCommand({ commandId: 'cmd_r_emp1', type: 'empire.create', payload: { empireId: 'e1', name: 'E1' } }, opAuth());
        k.submitCommand({ commandId: 'cmd_r_emp2', type: 'empire.create', payload: { empireId: 'e2', name: 'E2' } }, opAuth());
        k.submitCommand({ commandId: 'cmd_r_tr1', type: 'economy.trade', payload: { fromEmpireId: 'e1', toEmpireId: 'e2', amount: 15 } }, opAuth());
        for (let i = 0; i < 5; i++) k.tick(sysAuth());
      };

      runPrefix(kA);
      runPrefix(kB);

      // Crash kB mid-S7.5 during applyNext (after snapshot rename, before journal clear) and recover
      const tickCmd = { commandId: 'cmd_tick_6_w-c1', type: 'system.advance_tick', expectedTick: 5, payload: {}, meta: { traceId: 'cmd_tick_6_w-c1' } };
      assert.equal(kB.proposeCommand(tickCmd, sysAuth()).status, 'queued');
      kB.hooks = { crashAt: 'S7.5' };
      assert.throws(() => kB.applyNext(), (e) => e instanceof CrashInjectionError);
      kB.close();

      assert.equal(kA.submitCommand(tickCmd, sysAuth()).applied.status, 'applied');

      const kB2 = new SimulationKernel({ dataDir: dirB }).init({ seed: 'c1-replay', worldId: 'w-c1' });
      const hA = computeCommitHash(computeDomainStateHash(kA.getState()), computeStorageMetaHash(kA.getStorageMeta()));
      const hB = computeCommitHash(computeDomainStateHash(kB2.getState()), computeStorageMetaHash(kB2.getStorageMeta()));
      assert.equal(hB, hA);
      kA.close();
      kB2.close();
    } finally { rmrf(dirA); rmrf(dirB); }
  }));

  const failed = results.filter(r => !r.ok).length;
  console.log(`\nPhase 4.2-C1 Idempotency Tests: ${results.length - failed}/${results.length} passed`);
  if (failed) process.exitCode = 1;
}

run();

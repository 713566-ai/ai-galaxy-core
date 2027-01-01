'use strict';

const fs = require('fs');
const path = require('path');
const { spawn, spawnSync } = require('child_process');
const { assert, mkTmp, rmrf, test, opAuth } = require('./harness');
const { SimulationKernel } = require('../kernel');
const { Supervisor } = require('../runtime/supervisor');
const { BackupManager } = require('../runtime/backupManager');
const { RecoveryManager } = require('../runtime/recoveryManager');
const { Watchdog } = require('../runtime/watchdog');
const { HealthMonitor } = require('../runtime/healthMonitor');
const { Persistence } = require('../persistence/persistence');
const { computeDomainStateHash } = require('../domain/worldState');

function sleep(ms) { return new Promise(r => setTimeout(r, ms)); }
async function waitFor(fn, timeoutMs = 5000, intervalMs = 50) {
  const t0 = Date.now();
  while (Date.now() - t0 < timeoutMs) {
    const v = await fn();
    if (v) return v;
    await sleep(intervalMs);
  }
  throw new Error('waitFor timeout');
}

async function phase3RuntimeTests() {
  const results = [];

  results.push(await test('Runtime supervisor: start/stop and repeat start protection', async () => {
    const dir = mkTmp();
    const sup = new Supervisor({ dataDir: dir, serveHttp: false, backupOnStart: true, backupOnStop: true, handleSignals: false });
    try {
      const s1 = await sup.start();
      assert.equal(s1.running, true);
      assert.equal(s1.ok, true);
      assert.ok(s1.kernel);
      assert.ok(s1.lastRecovery.ok);

      let err = null;
      try { await sup.start(); } catch (e) { err = e; }
      assert.ok(err);
      assert.ok(String(err.message).includes('already running'));

      const st = await sup.stop({ reason: 'test' });
      assert.equal(st.running, false);
      assert.equal(sup.kernel, null);
      // Can start again after stop.
      const s2 = await sup.start();
      assert.equal(s2.running, true);
      assert.ok(['clean', 'normalized', 'journal-clear', 'none'].includes(s2.lastRecovery.action));
      await sup.stop({ reason: 'test2' });
    } finally {
      try { await sup.stop(); } catch (_) {}
      rmrf(dir);
    }
  }));

  results.push(await test('Runtime supervisor: graceful shutdown closes lock and allows restart', async () => {
    const dir = mkTmp();
    const sup = new Supervisor({ dataDir: dir, serveHttp: false, backupOnStart: false, backupOnStop: true, handleSignals: false });
    try {
      await sup.start();
      await sup.runCommand({ commandId: 'cmd_rt_gs_1', type: 'civilization.create', payload: { civilizationId: 'civ1', name: 'Civ 1' } }, opAuth());
      const hashBefore = computeDomainStateHash(sup.kernel.getState());
      await sup.stop({ reason: 'graceful' });
      // lock must be gone
      assert.equal(fs.existsSync(path.join(dir, 'kernel.lock')), false);
      // restart works (no kernel.locked)
      const sup2 = new Supervisor({ dataDir: dir, serveHttp: false, backupOnStart: false, backupOnStop: false, handleSignals: false });
      await sup2.start();
      assert.equal(computeDomainStateHash(sup2.kernel.getState()), hashBefore);
      assert.ok(sup2.kernel.getState().civilizations.civ1);
      await sup2.stop();
    } finally {
      try { await sup.stop(); } catch (_) {}
      rmrf(dir);
    }
  }));

  results.push(await test('Runtime supervisor: restart waits for in-flight agent cycle before closing Kernel', async () => {
    const dir = mkTmp();
    const sup = new Supervisor({
      dataDir: dir,
      serveHttp: false,
      backupOnStart: false,
      backupOnStop: false,
      handleSignals: false,
    });
    let enteredResolve;
    let releaseResolve;
    const entered = new Promise((resolve) => { enteredResolve = resolve; });
    const blocked = new Promise((resolve) => { releaseResolve = resolve; });
    try {
      await sup.start();
      const oldKernel = sup.kernel;
      let kernelClosed = false;
      const closeKernel = oldKernel.close.bind(oldKernel);
      oldKernel.close = () => {
        kernelClosed = true;
        return closeKernel();
      };
      sup.agentScheduler = {
        async runTick() {
          enteredResolve();
          await blocked;
          assert.strictEqual(kernelClosed, false);
          return { completed: true };
        },
      };
      const cycle = sup.runAgentCycle();
      await entered;
      const restarting = sup.restart({ reason: 'wait-for-agent-cycle' });
      assert.strictEqual(sup.stopping, true);
      assert.strictEqual(sup.kernel, oldKernel);
      releaseResolve();
      await cycle;
      const status = await restarting;
      assert.strictEqual(status.running, true);
      assert.notStrictEqual(sup.kernel, oldKernel);
      assert.strictEqual(kernelClosed, true);
      await sup.stop();
    } finally {
      releaseResolve();
      try { await sup.stop(); } catch (_) {}
      rmrf(dir);
    }
  }));

  results.push(await test('Runtime supervisor: command execution + tick + status/health', async () => {
    const dir = mkTmp();
    const sup = new Supervisor({ dataDir: dir, serveHttp: false, backupOnStart: false, backupOnStop: false, handleSignals: false });
    try {
      await sup.start();
      const r = sup.runCommand({ commandId: 'cmd_rt_h_1', type: 'civilization.create', payload: { civilizationId: 'civ1', name: 'Civ 1' } }, opAuth());
      assert.equal(r.applied.status, 'applied');
      const tr = sup.tick({ role: 'system', sourceKind: 'system', sourceId: 'test', tokenId: 'sys', scopes: ['system:tick'] });
      assert.equal(tr.applied.status, 'applied');
      const health = sup.checkHealth();
      assert.equal(health.ok, true);
      assert.equal(health.lastTick, 1);
      assert.equal(health.lastEventSeq > 0, true);
      assert.equal(health.lastQueueLength, 0);
      assert.ok(health.scheduler);
      assert.ok(health.wal.snapshotPresent);
      assert.equal(health.wal.journalPresent, false);
      assert.ok(health.storage.snapshotBytes > 0);
      const st = sup.status();
      assert.equal(st.running, true);
      assert.equal(st.ticksExecuted, 1);
      assert.ok(st.memory.rss > 0);
      assert.ok(st.uptimeMs >= 0);
      assert.ok(st.kernel.domainStateHash);
      assert.equal(st.kernel.queueLength, 0);
      await sup.stop();
    } finally { try { await sup.stop(); } catch (_) {} rmrf(dir); }
  }));

  results.push(await test('Runtime recovery: crash simulation (journal + orphan event) then supervisor restart', async () => {
    const dir = mkTmp();
    try {
      // Prepare committed base.
      const k = new SimulationKernel({ dataDir: dir }).init({ seed: 'rt-crash', worldId: 'w' });
      k.submitCommand({ commandId: 'cmd_rt_c_base', type: 'civilization.create', payload: { civilizationId: 'civ1', name: 'Civ 1' } }, opAuth());
      const baseHash = computeDomainStateHash(k.getState());
      const baseSeq = k.getStorageMeta().lastCommittedEventSeq;
      // Simulate unfinished TX-APPLY crash: journal + appended event, snapshot still prev.
      const p = new Persistence(dir);
      const snap = p.loadSnapshot();
      const state = JSON.parse(JSON.stringify(snap.domainState));
      const meta = JSON.parse(JSON.stringify(snap.storageMeta));
      state.empires.empCrash = { id: 'empCrash', name: 'Crash', civilizationId: 'civ1', treasury: 100, resources: 100, stability: 0.7, techLevel: 0, policy: 'neutral', lastUpdatedTick: state.meta.tick };
      const nextSeq = meta.lastCommittedEventSeq + 1;
      const txId = 'tx_rt_crash';
      const { canonicalJSON, hashObject } = require('../kernel/canonical');
      const event = { eventId: 'evt_rt_crash', txId, seq: nextSeq, type: 'empire.created', tick: state.meta.tick, simTimeMs: state.meta.simTimeMs, source: { kind: 'kernel', name: 'core' }, causationId: 'cmd_rt_crash', correlationId: null, payload: { empireId: 'empCrash', name: 'Crash' }, prevDomainStateHash: baseHash, nextDomainStateHash: computeDomainStateHash(state) };
      event.eventCanonicalHash = hashObject(event);
      meta.lastCommittedEventSeq = nextSeq; meta.nextEventSeq = nextSeq + 1; meta.retainedEventCount = meta.lastCommittedEventSeq - meta.baseSeq + 1;
      const journal = { schemaVersion: 1, kind: 'TX-APPLY', txId, commandId: 'cmd_rt_crash', requestCanonicalHash: hashObject({ commandId: 'cmd_rt_crash', type: 'empire.create', expectedTick: null, payload: { empireId: 'empCrash', name: 'Crash' }, meta: { traceId: null } }), prevDomainStateHash: baseHash, nextDomainStateHash: computeDomainStateHash(state), prevStorageMetaHash: require('../domain/worldState').computeStorageMetaHash(snap.storageMeta), nextStorageMetaHash: require('../domain/worldState').computeStorageMetaHash(meta), prevBaseSeq: snap.storageMeta.baseSeq, nextBaseSeq: meta.baseSeq, prevLastCommittedEventSeq: snap.storageMeta.lastCommittedEventSeq, nextLastCommittedEventSeq: meta.lastCommittedEventSeq, events: [event], nextState: state, nextStorageMeta: meta, checksumSha256: null };
      journal.checksumSha256 = hashObject({ ...journal, checksumSha256: null });
      p.saveJournal(journal);
      p.appendEvents([event]); // crash before snapshot/journal cleanup
      // Also leave stale lock to simulate crash.
      fs.writeFileSync(p.lockPath, JSON.stringify({ pid: 999999999, token: 'stale', dataDir: dir }));
      k.close(); // clears in-process owner

      const sup = new Supervisor({ dataDir: dir, serveHttp: false, backupOnStart: false, backupOnStop: false, handleSignals: false });
      await sup.start();
      const rep = sup.lastRecoveryReport;
      assert.equal(rep.ok, true);
      assert.equal(rep.before.uncleanShutdownLikely, true);
      assert.ok(['rollback', 'roll-forward', 'normalized', 'journal-clear'].includes(rep.recovery.action));
      // Command must not be duplicated after recovery; state is consistent.
      assert.ok(!sup.kernel.getState().empires.empCrash || sup.kernel.getStorageMeta().lastCommittedEventSeq === nextSeq);
      const verification = sup.recovery.verify();
      assert.ok(verification);
      assert.equal(verification.ok, true);
      // Apply a new command after recovery to ensure continued operation.
      const r = await sup.runCommand({ commandId: 'cmd_rt_after_crash', type: 'sim.noop', payload: {} }, opAuth());
      assert.equal(r.applied.status, 'applied');
      await sup.stop();
    } finally { rmrf(dir); }
  }));


  results.push(await test('Watchdog: detects in-flight stall and reports without starting second kernel', async () => {
    const dir = mkTmp();
    const sup = new Supervisor({ dataDir: dir, serveHttp: false, backupOnStart: false, backupOnStop: false, handleSignals: false, watchdogIntervalMs: 50, watchdogStallMs: 80 });
    try {
      await sup.start();
      const before = sup.watchdog.stalls;
      sup.watchdog.beginTick({ type: 'fake-long-tick', tick: sup.kernel.state.meta.tick });
      await waitFor(() => sup.watchdog.stalls > before, 2000, 20);
      assert.ok(sup.watchdog.stalls > before);
      assert.equal(sup.status().lastError.code, 'watchdog.stall');
      const k1 = sup.kernel;
      assert.ok(k1);
      assert.equal(sup.running, true);
      // Starting a second supervisor on same dataDir must not create parallel writers.
      // In-process takeover fences the previous writer (single-writer invariant preserved).
      const sup2 = new Supervisor({ dataDir: dir, serveHttp: false, backupOnStart: false, backupOnStop: false, handleSignals: false });
      await sup2.start();
      let err = null;
      try { k1.submitCommand({ commandId: 'cmd_wd_parallel', type: 'sim.noop', payload: {} }, { role: 'operator', sourceKind: 'api', sourceId: 'test', tokenId: 't', scopes: [] }); } catch (e) { err = e; }
      assert.ok(err);
      assert.equal(err.code, 'kernel.fenced');
      sup.running = false; // old supervisor lost ownership
      sup.kernel = null;
      await sup2.stop();
    } finally { try { await sup.stop(); } catch (_) {} rmrf(dir); }
  }));

  results.push(await test('Backup/restore: consistent backup, verify, restore and restart', async () => {
    const dir = mkTmp();
    const restoreDir = mkTmp();
    try {
      const sup = new Supervisor({ dataDir: dir, serveHttp: false, backupOnStart: false, backupOnStop: false, handleSignals: false, backupKeep: 2 });
      await sup.start();
      sup.runCommand({ commandId: 'cmd_bk_1', type: 'civilization.create', payload: { civilizationId: 'civ1', name: 'Civ 1' } }, opAuth());
      sup.tick({ role: 'system', sourceKind: 'system', sourceId: 'test', tokenId: 'sys', scopes: ['system:tick'] });
      const hash = computeDomainStateHash(sup.kernel.getState());
      const b1 = sup.createBackup('manual-1');
      assert.ok(fs.existsSync(path.join(b1.dir, 'snapshot.json')));
      assert.ok(fs.existsSync(path.join(b1.dir, 'manifest.json')));
      const check = sup.backup.verifyBackup(b1.dir);
      assert.equal(check.ok, true);
      sup.createBackup('manual-2');
      sup.createBackup('manual-3');
      assert.ok(sup.backup.list().length <= 2);
      await sup.stop();

      const bm = new BackupManager(dir, { keep: 5 });
      const restored = bm.restoreLatest(restoreDir, { allowReplayReconciliation: true });
      assert.ok(restored.files.includes('snapshot.json'));
      const sup2 = new Supervisor({ dataDir: restoreDir, serveHttp: false, backupOnStart: false, backupOnStop: false, handleSignals: false });
      await sup2.start();
      assert.equal(computeDomainStateHash(sup2.kernel.getState()), hash);
      assert.ok(sup2.kernel.getState().civilizations.civ1);
      await sup2.stop();
    } finally { rmrf(dir); rmrf(restoreDir); }
  }));

  results.push(await test('Backup integrity: corrupted backup is detected and not restored by default', async () => {
    const dir = mkTmp();
    const restoreDir = mkTmp();
    try {
      const sup = new Supervisor({ dataDir: dir, serveHttp: false, backupOnStart: false, backupOnStop: false, handleSignals: false });
      await sup.start();
      sup.runCommand({ commandId: 'cmd_bk_c1', type: 'sim.noop', payload: {} }, opAuth());
      const b = sup.createBackup('corrupt-me');
      await sup.stop();
      fs.writeFileSync(path.join(b.dir, 'snapshot.json'), '{"broken":');
      const bm = new BackupManager(dir);
      const v = bm.verifyBackup(b.dir);
      assert.equal(v.ok, false);
      assert.ok(v.errors.some(e => /invalid JSON/.test(e)));
      let err = null;
      try { bm.restoreFrom(b.dir, restoreDir); } catch (e) { err = e; }
      assert.ok(err);
      assert.equal(err.code, 'backup.invalid');
      assert.equal(fs.existsSync(path.join(restoreDir, 'snapshot.json')), false);
    } finally { rmrf(dir); rmrf(restoreDir); }
  }));

  results.push(await test('Storage error during runtime: uncommitted command not confirmed and restart recovers', async () => {
    const dir = mkTmp();
    try {
      const sup = new Supervisor({ dataDir: dir, serveHttp: false, backupOnStart: false, backupOnStop: false, handleSignals: false });
      await sup.start();
      sup.runCommand({ commandId: 'cmd_rt_se_base', type: 'civilization.create', payload: { civilizationId: 'civ1', name: 'Civ 1' } }, opAuth());
      const beforeHash = computeDomainStateHash(sup.kernel.getState());
      const beforeSeq = sup.kernel.getStorageMeta().lastCommittedEventSeq;
      sup.kernel.persistence.injectFault('journal.write', Object.assign(new Error('ENOSPC'), { code: 'ENOSPC' }));
      let err = null;
      try { sup.runCommand({ commandId: 'cmd_rt_se_fail', type: 'empire.create', payload: { empireId: 'emp1', name: 'E1', civilizationId: 'civ1' } }, opAuth()); } catch (e) { err = e; }
      assert.ok(err);
      assert.equal(err.code, 'ENOSPC');
      assert.equal(computeDomainStateHash(sup.kernel.getState()), beforeHash);
      assert.equal(sup.kernel.getStorageMeta().lastCommittedEventSeq, beforeSeq);
      sup.kernel.persistence.clearFaults();
      await sup.stop();
      const sup2 = new Supervisor({ dataDir: dir, serveHttp: false, backupOnStart: false, backupOnStop: false, handleSignals: false });
      await sup2.start();
      assert.equal(computeDomainStateHash(sup2.kernel.getState()), beforeHash);
      assert.ok(!sup2.kernel.getState().empires.emp1);
      const r = sup2.runCommand({ commandId: 'cmd_rt_se_fail', type: 'empire.create', payload: { empireId: 'emp1', name: 'E1', civilizationId: 'civ1' } }, opAuth());
      assert.equal(r.applied.status, 'applied');
      await sup2.stop();
    } finally { rmrf(dir); }
  }));

  results.push(await test('Long run: 120 ticks deterministic, restart-safe', async () => {
    const dirA = mkTmp();
    const dirB = mkTmp();
    try {
      const run = async (dir) => {
        const sup = new Supervisor({ dataDir: dir, serveHttp: false, backupOnStart: false, backupOnStop: false, handleSignals: false, seed: 'long-run', worldId: 'w' });
        await sup.start();
        sup.runCommand({ commandId: 'cmd_lr_civ', type: 'civilization.create', payload: { civilizationId: 'civ1', name: 'Civ 1' } }, opAuth());
        sup.runCommand({ commandId: 'cmd_lr_emp', type: 'empire.create', payload: { empireId: 'emp1', name: 'E1', civilizationId: 'civ1' } }, opAuth());
        for (let i = 0; i < 120; i++) {
          sup.tick({ role: 'system', sourceKind: 'system', sourceId: 'test', tokenId: 'sys', scopes: ['system:tick'] });
          if (i % 20 === 0) sup.runCommand({ commandId: 'cmd_lr_noop_' + i, type: 'sim.noop', payload: { i } }, opAuth());
        }
        const snapshot = { hash: computeDomainStateHash(sup.kernel.getState()), tick: sup.kernel.getState().meta.tick, seq: sup.kernel.getStorageMeta().lastCommittedEventSeq, events: sup.kernel.getEvents(0, 10000).length };
        await sup.stop();
        const sup2 = new Supervisor({ dataDir: dir, serveHttp: false, backupOnStart: false, backupOnStop: false, handleSignals: false });
        await sup2.start();
        assert.equal(computeDomainStateHash(sup2.kernel.getState()), snapshot.hash);
        assert.equal(sup2.kernel.getState().meta.tick, snapshot.tick);
        await sup2.stop();
        return snapshot;
      };
      const a = await run(dirA);
      const b = await run(dirB);
      assert.deepEqual(a, b);
      assert.equal(a.tick, 120);
      assert.ok(a.seq > 120);
    } finally { rmrf(dirA); rmrf(dirB); }
  }));
  return results;
}

module.exports = { phase3RuntimeTests };

'use strict';

const { assert, mkTmp, rmrf, test, opAuth } = require('./harness');
const { SimulationKernel } = require('../kernel');
const { Persistence } = require('../persistence/persistence');
const { recover } = require('../kernel/recovery');
const { computeDomainStateHash, computeStorageMetaHash, computeCommitHash } = require('../domain/worldState');
const { canonicalJSON } = require('../kernel/canonical');
const { spawnSync } = require('child_process');
const path = require('path');

const FAULTS = [
  { op: 'journal.write', code: 'ENOSPC' },
  { op: 'journal.fsync', code: 'EIO' },
  { op: 'journal.rename', code: 'ENOSPC' },
  { op: 'events.append', code: 'ENOSPC' },
  { op: 'events.fsync', code: 'EIO' },
  { op: 'snapshot.write', code: 'ENOSPC' },
  { op: 'snapshot.fsync', code: 'EIO' },
  { op: 'snapshot.rename', code: 'ENOSPC' },
  { op: 'journal.clear', code: 'EIO' },
];

async function storageTests() {
  const results = [];

  for (const { op, code } of FAULTS) {
    results.push(await test(`Storage safety: ${code} on ${op} must not confirm uncommitted command`, async () => {
      const dir = mkTmp();
      try {
        const p = new Persistence(dir);
        const k = new SimulationKernel({ dataDir: dir, persistence: p }).init({ seed: 'storage', worldId: 'w' });
        k.submitCommand({ commandId: 'cmd_st_base', type: 'civilization.create', payload: { civilizationId: 'civ1', name: 'Civ 1' } }, opAuth());
        const baseHash = computeDomainStateHash(k.getState());
        const baseSeq = k.getStorageMeta().lastCommittedEventSeq;
        const cmd = { commandId: 'cmd_st_target', type: 'empire.create', payload: { empireId: 'empT', name: 'Emp T', civilizationId: 'civ1' } };

        const faultErr = Object.assign(new Error(`${code} injected at ${op}`), { code });

        // Phase A: fault during TX-ENQUEUE (event-append/fsync faults only trigger on TX-APPLY)
        const enqueueHasEvents = !op.startsWith('events.');
        p.injectFault(op, faultErr);
        let thrown = null;
        try { k.proposeCommand(cmd, opAuth()); } catch (e) { thrown = e; }
        if (enqueueHasEvents) {
          assert.ok(thrown, `expected ${code} failure during enqueue`);
          assert.equal(thrown.code, code);
          assert.equal(computeDomainStateHash(k.getState()), baseHash, 'live state unchanged on enqueue error');
          assert.ok(!k.storageMeta.idempotencyRing.find(r => r.commandId === cmd.commandId), 'no idempotency record for unconfirmed command');
        } else {
          assert.equal(thrown, null, 'enqueue emits no events so event-log faults must not trigger');
        }

        // Phase B: fault during TX-APPLY
        p.clearFaults();
        if (enqueueHasEvents) assert.equal(k.proposeCommand(cmd, opAuth()).status, 'queued');
        p.injectFault(op, faultErr);
        thrown = null;
        try { k.applyNext(); } catch (e) { thrown = e; }
        assert.ok(thrown, `expected ${code} failure during apply`);
        assert.equal(thrown.code, code);

        k.close();
        p.clearFaults();
        const rec = recover(p);
        assert.ok(rec.recovered);
        const snap = p.loadSnapshot();
        assert.equal(snap.domainStateHash, computeDomainStateHash(snap.domainState));
        assert.equal(snap.storageMetaHash, computeStorageMetaHash(snap.storageMeta));
        assert.equal(snap.commitHash, computeCommitHash(snap.domainStateHash, snap.storageMetaHash));
        assert.equal(p.loadJournal(), null);

        const k2 = new SimulationKernel({ dataDir: dir }).init();
        if (op === 'journal.clear') {
          // Snapshot + events were committed before WAL cleanup failed: recovery must settle next state.
          assert.ok(k2.getState().empires.empT, 'committed state must be recovered after journal.clear fault');
          assert.equal(k2.getStorageMeta().lastCommittedEventSeq, baseSeq + 1);
          const dup = k2.submitCommand(cmd, opAuth());
          assert.equal(dup.enqueue.status, 'duplicate');
        } else {
          assert.equal(computeDomainStateHash(k2.getState()), baseHash, 'failed commit must roll back');
          assert.equal(k2.getStorageMeta().lastCommittedEventSeq, baseSeq);
          const r = k2.submitCommand(cmd, opAuth());
          assert.equal(r.applied.status, 'applied');
        }
        assert.ok(k2.getState().empires.empT);
        assert.equal(k2.getEvents(0, 1000).filter(e => e.type === 'empire.created' && e.payload.empireId === 'empT').length, 1);
        k2.close();
      } finally { rmrf(dir); }
    }));
  }

  results.push(await test('Storage safety: partially written JSONL tail is truncated and normalized', async () => {
    const dir = mkTmp();
    try {
      const k = new SimulationKernel({ dataDir: dir }).init({ seed: 'jsonl', worldId: 'w' });
      k.submitCommand({ commandId: 'cmd_jsonl_1', type: 'sim.noop', payload: {} }, opAuth());
      k.close();
      const p = new Persistence(dir);
      require('fs').appendFileSync(p.eventsPath, '{"eventId":"evt_partial","seq":2,"partial":');
      const { events, truncatedTail } = p.loadEvents();
      assert.equal(truncatedTail, true);
      assert.equal(events.length, 1);
      const rec = recover(p);
      assert.equal(rec.recovered, true);
      assert.equal(p.loadEvents().truncatedTail, false);
      const k2 = new SimulationKernel({ dataDir: dir }).init();
      assert.equal(k2.getEvents(0, 1000).length, 1);
      const r = k2.submitCommand({ commandId: 'cmd_jsonl_2', type: 'sim.noop', payload: {} }, opAuth());
      assert.equal(r.applied.status, 'applied');
      assert.equal(k2.getEvents(0, 1000).length, 2);
      k2.close();
    } finally { rmrf(dir); }
  }));

  results.push(await test('Storage safety: corrupted journal fails recovery loudly (no silent acceptance)', async () => {
    const dir = mkTmp();
    try {
      const k = new SimulationKernel({ dataDir: dir }).init({ seed: 'bad-journal', worldId: 'w' });
      k.submitCommand({ commandId: 'cmd_bj_1', type: 'sim.noop', payload: {} }, opAuth());
      const goodHash = computeDomainStateHash(k.getState());
      k.hooks = { crashAt: 'S3' };
      let threw = null;
      try { k.proposeCommand({ commandId: 'cmd_bj_2', type: 'sim.noop', payload: {} }, opAuth()); } catch (e) { threw = e; }
      assert.ok(threw);
      k.close();
      const p = new Persistence(dir);
      const j = p.loadJournal();
      assert.ok(j);
      j.checksumSha256 = 'deadbeef';
      p.saveJournal(j);
      let recErr = null;
      try { recover(p); } catch (e) { recErr = e; }
      assert.ok(recErr);
      assert.equal(recErr.code, 'recovery.journal_corrupt');
      // Kernel init must also refuse to start on corrupted WAL.
      let initErr = null;
      try { new SimulationKernel({ dataDir: dir }).init(); } catch (e) { initErr = e; }
      assert.ok(initErr);
      assert.equal(initErr.code, 'recovery.journal_corrupt');
      assert.equal(computeDomainStateHash(p.loadSnapshot().domainState), goodHash);
    } finally { rmrf(dir); }
  }));

  results.push(await test('Storage safety: second SimulationKernel in same process is fenced (single writer)', async () => {
    const dir = mkTmp();
    try {
      const k1 = new SimulationKernel({ dataDir: dir }).init({ seed: 'lock', worldId: 'w' });
      const k2 = new SimulationKernel({ dataDir: dir }).init({ seed: 'lock', worldId: 'w' });
      let threw = null;
      try {
        k1.submitCommand({ commandId: 'cmd_fenced_1', type: 'sim.noop', payload: {} }, opAuth());
      } catch (e) { threw = e; }
      assert.ok(threw);
      assert.equal(threw.code, 'kernel.fenced');
      const r = k2.submitCommand({ commandId: 'cmd_fenced_2', type: 'sim.noop', payload: {} }, opAuth());
      assert.equal(r.applied.status, 'applied');
      k2.close();
    } finally { rmrf(dir); }
  }));

  results.push(await test('Storage safety: second writer process on same dataDir is blocked by kernel.lock', async () => {
    const dir = mkTmp();
    try {
      const k = new SimulationKernel({ dataDir: dir }).init({ seed: 'lock2', worldId: 'w' });
      const script = `const {SimulationKernel}=require(${JSON.stringify(path.join(__dirname, '..', 'kernel'))}); new SimulationKernel({dataDir: process.argv[1]}).init();`;
      const child = spawnSync(process.execPath, ['-e', script, dir], { encoding: 'utf8' });
      assert.notEqual(child.status, 0, 'child writer must fail');
      assert.ok(child.stderr.includes('kernel.locked'), `expected kernel.locked, got: ${child.stderr}`);
      k.close();
      // After release, a fresh process can acquire lock.
      const child2 = spawnSync(process.execPath, ['-e', script + ' process.exit(0);', dir], { encoding: 'utf8' });
      assert.equal(child2.status, 0, `expected clean acquire after close, got: ${child2.stderr}`);
    } finally { rmrf(dir); }
  }));

  results.push(await test('Storage safety: stale .tmp files cleaned on restart', async () => {
    const dir = mkTmp();
    try {
      const k = new SimulationKernel({ dataDir: dir }).init({ seed: 'tmp', worldId: 'w' });
      k.close();
      const p = new Persistence(dir);
      require('fs').writeFileSync(p.snapshotPath + '.tmp', '{"partial":');
      require('fs').writeFileSync(p.journalPath + '.tmp', '{"partial":');
      require('fs').writeFileSync(p.eventsPath + '.tmp', 'partial');
      const k2 = new SimulationKernel({ dataDir: dir }).init();
      assert.equal(require('fs').existsSync(p.snapshotPath + '.tmp'), false);
      assert.equal(require('fs').existsSync(p.journalPath + '.tmp'), false);
      assert.equal(require('fs').existsSync(p.eventsPath + '.tmp'), false);
      k2.close();
    } finally { rmrf(dir); }
  }));

  results.push(await test('Storage safety: event log corruption in middle line is rejected', async () => {
    const dir = mkTmp();
    try {
      const k = new SimulationKernel({ dataDir: dir }).init({ seed: 'corrupt-ev', worldId: 'w' });
      for (let i = 0; i < 3; i++) k.submitCommand({ commandId: `cmd_ce_${i}`, type: 'sim.noop', payload: { i } }, opAuth());
      k.close();
      const p = new Persistence(dir);
      const lines = require('fs').readFileSync(p.eventsPath, 'utf8').trim().split('\n');
      lines[1] = '{"seq":2,"broken":';
      require('fs').writeFileSync(p.eventsPath, lines.join('\n') + '\n');
      let err = null;
      try { recover(p); } catch (e) { err = e; }
      assert.ok(err);
      assert.ok(err.message.includes('corrupt event log line'));
    } finally { rmrf(dir); }
  }));

  return results;
}

module.exports = { storageTests };

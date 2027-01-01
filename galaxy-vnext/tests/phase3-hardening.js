'use strict';

const fs = require('fs');
const path = require('path');
const { spawn, spawnSync } = require('child_process');
const { assert, mkTmp, rmrf, test, opAuth } = require('./harness');
const { SimulationKernel } = require('../kernel');
const { Supervisor } = require('../runtime/supervisor');
const { BackupManager } = require('../runtime/backupManager');
const { RecoveryManager } = require('../runtime/recoveryManager');
const { Persistence } = require('../persistence/persistence');
const { computeDomainStateHash } = require('../domain/worldState');

function sleep(ms) { return new Promise(r => setTimeout(r, ms)); }
async function waitFor(fn, timeoutMs = 8000, intervalMs = 50) {
  const t0 = Date.now();
  while (Date.now() - t0 < timeoutMs) {
    const v = await fn();
    if (v) return v;
    await sleep(intervalMs);
  }
  throw new Error('waitFor timeout');
}

function readJson(p) { return JSON.parse(fs.readFileSync(p, 'utf8')); }

function assertEventChain(events, baseSeq) {
  for (let i = 0; i < events.length; i++) {
    assert.equal(events[i].seq, baseSeq + i);
    if (i > 0) assert.equal(events[i].prevDomainStateHash, events[i - 1].nextDomainStateHash);
  }
}

async function phase3HardeningTests() {
  const results = [];

  results.push(await test('Hardening soak: long run + periodic backup + restart keeps deterministic state', async () => {
    const dirA = mkTmp();
    const dirB = mkTmp();
    try {
      const run = async (dir) => {
        let sup = new Supervisor({ dataDir: dir, serveHttp: false, backupOnStart: false, backupOnStop: false, handleSignals: false, seed: 'soak31', worldId: 'w', backupKeep: 4 });
        await sup.start();
        sup.runCommand({ commandId: 'soak_civ', type: 'civilization.create', payload: { civilizationId: 'civ1', name: 'Civ 1' } }, opAuth());
        sup.runCommand({ commandId: 'soak_emp', type: 'empire.create', payload: { empireId: 'emp1', name: 'E1', civilizationId: 'civ1' } }, opAuth());
        const hashes = [];
        const mem = [];
        for (let i = 0; i < 240; i++) {
          sup.tick({ role: 'system', sourceKind: 'system', sourceId: 'test', tokenId: 'sys', scopes: ['system:tick'] });
          if (i % 15 === 0) {
            sup.runCommand({ commandId: 'soak_noop_' + i, type: 'sim.noop', payload: { i } }, opAuth());
          }
          if (i % 30 === 0) {
            const b = sup.createBackup('soak-' + i);
            const v = sup.backup.verifyBackup(b.dir);
            assert.equal(v.ok, true);
          }
          if (i === 80 || i === 160) {
            const h = computeDomainStateHash(sup.kernel.getState());
            const tick = sup.kernel.getState().meta.tick;
            await sup.stop({ reason: 'soak-restart' });
            sup = new Supervisor({ dataDir: dir, serveHttp: false, backupOnStart: false, backupOnStop: false, handleSignals: false, seed: 'soak31', worldId: 'w', backupKeep: 4 });
            await sup.start();
            assert.equal(sup.kernel.getState().meta.tick, tick);
            assert.equal(computeDomainStateHash(sup.kernel.getState()), h);
          }
          if (i % 40 === 0) {
            const h = sup.checkHealth();
            assert.equal(h.ok, true);
            assert.equal(h.lastQueueLength, 0);
            assert.ok(h.scheduler);
            hashes.push({ tick: h.lastTick, seq: h.lastEventSeq, hash: h.lastDomainHash });
            mem.push(process.memoryUsage().heapUsed);
          }
        }
        const final = {
          hash: computeDomainStateHash(sup.kernel.getState()),
          tick: sup.kernel.getState().meta.tick,
          seq: sup.kernel.getStorageMeta().lastCommittedEventSeq,
          queue: sup.kernel.getStorageMeta().commandQueue.length,
          backups: sup.backup.list().length,
        };
        // event chain continuity
        const p = new Persistence(dir);
        const snap = p.loadSnapshot();
        const { events } = p.loadEvents();
        assertEventChain(events, snap.storageMeta.baseSeq);
        assert.equal(events.length ? events[events.length - 1].seq : 0, snap.storageMeta.lastCommittedEventSeq);
        await sup.stop({ reason: 'soak-final' });
        // restart after final stop
        const sup2 = new Supervisor({ dataDir: dir, serveHttp: false, backupOnStart: false, backupOnStop: false, handleSignals: false });
        await sup2.start();
        assert.equal(computeDomainStateHash(sup2.kernel.getState()), final.hash);
        assert.equal(sup2.kernel.getState().meta.tick, final.tick);
        await sup2.stop();
        return { final, memFirst: mem[0], memLast: mem[mem.length - 1], hashes };
      };
      const a = await run(dirA);
      const b = await run(dirB);
      assert.deepEqual(a.final, b.final);
      assert.deepEqual(a.hashes, b.hashes);
      assert.equal(a.final.tick, 240);
      assert.equal(a.final.queue, 0);
      assert.ok(a.final.backups <= 4);
      // Memory growth guard (sampled). Node heap is GC-sensitive; allow generous headroom but fail on obvious runaway growth.
      const growth = a.memLast - a.memFirst;
      assert.ok(growth < 32 * 1024 * 1024, `heap grew too much: ${growth} (first=${a.memFirst} last=${a.memLast})`);
    } finally { rmrf(dirA); rmrf(dirB); }
  }));

  results.push(await test('Backup atomicity: failed backup does not expose partial backup and keeps previous valid backup', async () => {
    const dir = mkTmp();
    const restoreDir = mkTmp();
    try {
      const sup = new Supervisor({ dataDir: dir, serveHttp: false, backupOnStart: false, backupOnStop: false, handleSignals: false, backupKeep: 5 });
      await sup.start();
      sup.runCommand({ commandId: 'bk_atom_1', type: 'civilization.create', payload: { civilizationId: 'civ1', name: 'Civ 1' } }, opAuth());
      const good = sup.createBackup('good');
      const goodCheck = sup.backup.verifyBackup(good.dir);
      assert.equal(goodCheck.ok, true);

      // Inject failure before manifest commit/rename: no new visible backup should appear.
      sup.backup.setFault('backup.before_manifest', Object.assign(new Error('EIO'), { code: 'EIO' }));
      let err = null;
      try { sup.createBackup('bad'); } catch (e) { err = e; }
      assert.ok(err);
      assert.equal(err.code, 'EIO');
      sup.backup.clearFaults();

      const list = sup.backup.list();
      assert.equal(list.length, 1, 'only original good backup should remain visible');
      assert.ok(list[0].includes(String(good.stamp)));
      // no tmp backup dirs
      const names = fs.readdirSync(path.join(dir, 'backups'));
      assert.equal(names.some(n => n.endsWith('.tmp')), false);

      // Data dir still valid and restartable
      const hash = computeDomainStateHash(sup.kernel.getState());
      await sup.stop();
      const bm = new BackupManager(dir);
      const restored = bm.restoreLatest(restoreDir, { allowReplayReconciliation: true });
      assert.ok(restored.files.includes('snapshot.json'));
      const sup2 = new Supervisor({ dataDir: restoreDir, serveHttp: false, backupOnStart: false, backupOnStop: false, handleSignals: false });
      await sup2.start();
      assert.equal(computeDomainStateHash(sup2.kernel.getState()), hash);
      await sup2.stop();
    } finally { rmrf(dir); rmrf(restoreDir); }
  }));

  results.push(await test('Backup hardening: manifest corruption/partial/incomplete tmp detected and not restored', async () => {
    const dir = mkTmp();
    const restoreDir = mkTmp();
    try {
      const sup = new Supervisor({ dataDir: dir, serveHttp: false, backupOnStart: false, backupOnStop: false, handleSignals: false });
      await sup.start();
      sup.runCommand({ commandId: 'bk_bad_1', type: 'sim.noop', payload: {} }, opAuth());
      const b = sup.createBackup('to-corrupt');
      await sup.stop();

      // Case 1: partial manifest
      fs.writeFileSync(path.join(b.dir, 'manifest.json'), '{"schemaVersion":1');
      const bm = new BackupManager(dir);
      let v = bm.verifyBackup(b.dir);
      assert.equal(v.ok, false);
      assert.ok(v.errors.some(e => /manifest.json invalid JSON/.test(e)));
      let err = null; try { bm.restoreFrom(b.dir, restoreDir); } catch (e) { err = e; }
      assert.equal(err.code, 'backup.invalid');

      // Case 2: missing file referenced by manifest
      const b2dir = path.join(dir, 'backups', 'backup-9999999999999');
      fs.mkdirSync(b2dir, { recursive: true });
      fs.copyFileSync(path.join(b.dir, 'manifest.json'.replace('manifest.json', 'manifest.json')), path.join(b2dir, 'manifest.json'));
      // write valid manifest pointing to missing snapshot
      fs.writeFileSync(path.join(b2dir, 'manifest.json'), JSON.stringify({ schemaVersion: 1, files: [{ name: 'snapshot.json', size: 10 }] }));
      v = bm.verifyBackup(b2dir);
      assert.equal(v.ok, false);
      assert.ok(v.errors.some(e => /missing file snapshot.json/.test(e)));

      // Case 3: incomplete tmp marker
      fs.writeFileSync(path.join(b2dir, 'snapshot.json'), '{}');
      fs.writeFileSync(path.join(b2dir, 'manifest.json.tmp'), '{}');
      v = bm.verifyBackup(b2dir);
      assert.equal(v.ok, false);
      assert.ok(v.errors.some(e => /incomplete backup/.test(e)));
    } finally { rmrf(dir); rmrf(restoreDir); }
  }));

  results.push(await test('Backup hardening: ENOSPC on copy fails safely without corrupting existing dataDir', async () => {
    const dir = mkTmp();
    try {
      const sup = new Supervisor({ dataDir: dir, serveHttp: false, backupOnStart: false, backupOnStop: false, handleSignals: false });
      await sup.start();
      sup.runCommand({ commandId: 'bk_enospc_1', type: 'civilization.create', payload: { civilizationId: 'civ1', name: 'Civ 1' } }, opAuth());
      const hash = computeDomainStateHash(sup.kernel.getState());
      const listBefore = sup.backup.list().slice();
      sup.backup.setFault('backup.copy.snapshot.json', Object.assign(new Error('ENOSPC'), { code: 'ENOSPC' }));
      let err = null;
      try { sup.createBackup('will-fail'); } catch (e) { err = e; }
      assert.ok(err);
      assert.equal(err.code, 'ENOSPC');
      sup.backup.clearFaults();
      // no visible partial backup
      assert.deepEqual(sup.backup.list(), listBefore);
      assert.equal(fs.readdirSync(path.join(dir, 'backups')).some(n => n.endsWith('.tmp')), false);
      // state still intact
      assert.equal(computeDomainStateHash(sup.kernel.getState()), hash);
      await sup.stop();
      const sup2 = new Supervisor({ dataDir: dir, serveHttp: false, backupOnStart: false, backupOnStop: false, handleSignals: false });
      await sup2.start();
      assert.equal(computeDomainStateHash(sup2.kernel.getState()), hash);
      await sup2.stop();
    } finally { rmrf(dir); }
  }));

  results.push(await test('Recovery hardening: restart after crash at every kernel commit stage keeps invariants/idempotency', async () => {
    const stages = ['S0', 'S1', 'S2', 'S3', 'S4', 'S5', 'S6', 'S7', 'S8'];
    for (const stage of stages) {
      const dir = mkTmp();
      try {
        const k = new SimulationKernel({ dataDir: dir }).init({ seed: 'rec-' + stage, worldId: 'w' });
        k.submitCommand({ commandId: `rec_${stage}_base`, type: 'civilization.create', payload: { civilizationId: 'civ1', name: 'Civ 1' } }, opAuth());
        const baseHash = computeDomainStateHash(k.getState());
        const baseSeq = k.getStorageMeta().lastCommittedEventSeq;
        k.persistence.hooks = { crashAt: stage };
        let threw = null;
        try {
          k.submitCommand({ commandId: `rec_${stage}_cmd`, type: 'empire.create', payload: { empireId: `emp_${stage}`, name: 'E' } }, opAuth());
        } catch (e) { threw = e; }
        k.persistence.hooks = null;
        if (!threw) {
          // Some stages may be no-op for this tx shape; still verify clean state.
          const ver0 = new RecoveryManager(dir).verify();
          assert.equal(ver0.ok, true);
          k.close();
          continue;
        }
        k.close();

        const sup = new Supervisor({ dataDir: dir, serveHttp: false, backupOnStart: false, backupOnStop: false, handleSignals: false });
        await sup.start();
        assert.equal(sup.lastRecoveryReport.ok, true);
        const ver = sup.recovery.verify();
        assert.equal(ver.ok, true);
        const st = sup.kernel.getState();
        const meta = sup.kernel.getStorageMeta();
        // no duplicate empire from partial apply; if applied, idempotency must return duplicate
        const r = sup.runCommand({ commandId: `rec_${stage}_cmd`, type: 'empire.create', payload: { empireId: `emp_${stage}`, name: 'E' } }, opAuth());
        assert.ok(r.status === 'applied' || r.status === 'duplicate');
        if (r.status === 'duplicate') {
          assert.ok(st.empires[`emp_${stage}`] || sup.kernel.getState().empires[`emp_${stage}`]);
        }
        // after reapply/duplicate, state is valid and hash chain is consistent
        const ver2 = sup.recovery.verify();
        assert.equal(ver2.ok, true);
        const p = new Persistence(dir);
        const snap = p.loadSnapshot();
        const { events } = p.loadEvents();
        assertEventChain(events, snap.storageMeta.baseSeq);
        assert.equal(meta.scheduler === null || typeof sup.kernel.getStorageMeta().scheduler.cursor === 'number', true);
        // scheduler state survives restart
        await sup.stop();
        const sup2 = new Supervisor({ dataDir: dir, serveHttp: false, backupOnStart: false, backupOnStop: false, handleSignals: false });
        await sup2.start();
        assert.equal(sup2.recovery.verify().ok, true);
        assert.ok(sup2.kernel.getStorageMeta().scheduler);
        await sup2.stop();
      } finally { rmrf(dir); }
    }
  }));

  results.push(await test('Recovery hardening: corrupt/obsolete backup is rejected; valid backup restores after data corruption', async () => {
    const dir = mkTmp();
    try {
      const sup = new Supervisor({ dataDir: dir, serveHttp: false, backupOnStart: false, backupOnStop: false, handleSignals: false });
      await sup.start();
      sup.runCommand({ commandId: 'rbk_civ_001', type: 'civilization.create', payload: { civilizationId: 'civ1', name: 'Civ 1' } }, opAuth());
      sup.tick({ role: 'system', sourceKind: 'system', sourceId: 'test', tokenId: 'sys', scopes: ['system:tick'] });
      const hash = computeDomainStateHash(sup.kernel.getState());
      const backup = sup.createBackup('known-good');
      await sup.stop();

      // Corrupt live dataDir
      fs.writeFileSync(path.join(dir, 'snapshot.json'), '{"broken":');
      const supBad = new Supervisor({ dataDir: dir, serveHttp: false, backupOnStart: false, backupOnStop: false, handleSignals: false });
      let err = null;
      try { await supBad.start(); } catch (e) { err = e; }
      assert.ok(err);

      // Restore from valid backup, then supervisor starts cleanly
      const bm = new BackupManager(dir);
      // Create an obsolete/invalid backup dir manually
      const badBackup = path.join(dir, 'backups', 'backup-1');
      fs.mkdirSync(badBackup, { recursive: true });
      fs.writeFileSync(path.join(badBackup, 'manifest.json'), JSON.stringify({ schemaVersion: 999, files: [] }));
      let err2 = null;
      try { bm.restoreFrom(badBackup, dir); } catch (e) { err2 = e; }
      assert.ok(err2);
      assert.equal(err2.code, 'backup.invalid');

      bm.restoreFrom(backup.dir, dir, { allowReplayReconciliation: true });
      const sup2 = new Supervisor({ dataDir: dir, serveHttp: false, backupOnStart: false, backupOnStop: false, handleSignals: false });
      await sup2.start();
      assert.equal(computeDomainStateHash(sup2.kernel.getState()), hash);
      assert.equal(sup2.lastRecoveryReport.ok, true);
      await sup2.stop();
    } finally { rmrf(dir); }
  }));


  results.push(await test('Runtime process hardening: SIGTERM triggers graceful shutdown and restart is clean (real process)', async () => {
    const dir = mkTmp();
    try {
      const script = `
        const { Supervisor } = require(process.argv[2] + '/galaxy-vnext/runtime/supervisor');
        (async () => {
          const sup = new Supervisor({ dataDir: process.argv[1], serveHttp: false, backupOnStart: false, backupOnStop: true, handleSignals: true });
          await sup.start();
          sup.runCommand({ commandId: 'sig_cmd_001', type: 'civilization.create', payload: { civilizationId: 'civ1', name: 'Civ 1' } }, { role: 'operator', sourceKind: 'api', sourceId: 'test', tokenId: 't', scopes: [] });
          process.stdout.write('READY\\n');
          setInterval(() => {}, 1000);
        })().catch((e) => { console.error(e && e.stack || e); process.exit(2); });
      `;
      const repo = path.join(__dirname, '..', '..');
      const child = spawn(process.execPath, ['-e', script, dir, repo], { cwd: repo, stdio: ['ignore', 'pipe', 'pipe'] });
      let out = ''; let errOut = '';
      const ready = await new Promise((resolve, reject) => {
        const t = setTimeout(() => reject(new Error('child not ready: out=' + out + ' err=' + errOut)), 15000);
        child.stdout.on('data', (d) => { out += d.toString(); if (out.includes('READY')) { clearTimeout(t); resolve(true); } });
        child.stderr.on('data', (d) => { errOut += d.toString(); });
        child.on('exit', (code) => { if (!out.includes('READY')) { clearTimeout(t); reject(new Error('child exited early ' + code + ' out=' + out + ' err=' + errOut)); } });
      });
      assert.equal(ready, true);
      child.kill('SIGTERM');
      await waitFor(async () => !fs.existsSync(path.join(dir, 'kernel.lock')), 8000, 50).catch(() => null);
      await new Promise((resolve) => { const t=setTimeout(()=>{ try{child.kill('SIGKILL');}catch(_){ } resolve(); }, 3000); child.on('exit', () => { clearTimeout(t); resolve(); }); });
      // graceful handler should allow lock release.
      assert.equal(fs.existsSync(path.join(dir, 'kernel.lock')), false);
      const sup = new Supervisor({ dataDir: dir, serveHttp: false, backupOnStart: false, backupOnStop: false, handleSignals: false });
      await sup.start();
      assert.ok(sup.kernel.getState().civilizations.civ1);
      assert.equal(sup.lastRecoveryReport.ok, true);
      await sup.stop();
    } finally { rmrf(dir); }
  }));

  results.push(await test('Runtime process hardening: abrupt SIGKILL leaves recoverable state, no duplicate command after restart', async () => {
    const dir = mkTmp();
    try {
      const script = `
        const { Supervisor } = require(process.argv[2] + '/galaxy-vnext/runtime/supervisor');
        (async () => {
          const sup = new Supervisor({ dataDir: process.argv[1], serveHttp: false, backupOnStart: false, backupOnStop: false, handleSignals: false });
          await sup.start();
          sup.runCommand({ commandId: 'kill_base_01', type: 'civilization.create', payload: { civilizationId: 'civ1', name: 'Civ 1' } }, { role: 'operator', sourceKind: 'api', sourceId: 'test', tokenId: 't', scopes: [] });
          process.stdout.write('READY\\n');
          setInterval(() => {}, 1000);
        })().catch((e) => { console.error(e && e.stack || e); process.exit(2); });
      `;
      const repo = path.join(__dirname, '..', '..');
      const child = spawn(process.execPath, ['-e', script, dir, repo], { cwd: repo, stdio: ['ignore', 'pipe', 'pipe'] });
      let out = ''; let errOut = '';
      const ready = await new Promise((resolve) => {
        const t = setTimeout(() => resolve(out.includes('READY')), 15000);
        child.stdout.on('data', (d) => { out += d.toString(); if (out.includes('READY')) { clearTimeout(t); resolve(true); } });
        child.stderr.on('data', (d) => { errOut += d.toString(); });
        child.on('exit', () => { clearTimeout(t); resolve(out.includes('READY')); });
      });
      assert.equal(ready, true, 'child not ready: ' + out + ' err=' + errOut);
      child.kill('SIGKILL');
      await new Promise((resolve) => child.on('exit', () => resolve()));

      // stale lock may remain; supervisor recovery should handle dead-pid lock take-over
      const sup = new Supervisor({ dataDir: dir, serveHttp: false, backupOnStart: false, backupOnStop: false, handleSignals: false });
      await sup.start();
      assert.equal(sup.lastRecoveryReport.ok, true);
      const ver = sup.recovery.verify();
      assert.equal(ver.ok, true);
      // Command was applied before READY; depending on kill timing it may be committed or rolled back safely.
      // Both are acceptable; what is NOT acceptable is corruption or duplicate side effects.
      const r = sup.runCommand({ commandId: 'kill_base_01', type: 'civilization.create', payload: { civilizationId: 'civ1', name: 'Civ 1' } }, opAuth());
      assert.ok(r.applied && (r.applied.status === 'applied' || r.applied.status === 'duplicate'));
      assert.ok(sup.kernel.getState().civilizations.civ1);
      const r2 = sup.runCommand({ commandId: 'kill_base_01', type: 'civilization.create', payload: { civilizationId: 'civ1', name: 'Civ 1' } }, opAuth());
      // Idempotency invariant: no second side effect. API returns duplicate-at-enqueue with original applied record.
      assert.equal(r2.enqueue.status, 'duplicate');
      assert.equal(r2.applied.commandId, 'kill_base_01');
      const ver2 = sup.recovery.verify();
      assert.equal(ver2.ok, true);
      await sup.stop();
    } finally { rmrf(dir); }
  }));

  results.push(await test('Phase4.2 FIX-5: BackupManager.cleanupIncomplete removes only backup-<digits>.tmp', async () => {
    const dir = mkTmp();
    try {
      const bm = new BackupManager(dir);
      const shouldRemove = ['backup-1234567890.tmp', 'backup-999.tmp'];
      const shouldKeep = ['backup-1234567890', 'backup-ddd.tmp', 'backup-1234x.tmp', 'backup-1234Xtmp', 'other.tmp'];
      for (const name of [...shouldRemove, ...shouldKeep]) {
        fs.mkdirSync(path.join(bm.backupDir, name), { recursive: true });
      }
      const removed = bm.cleanupIncomplete().sort();
      assert.deepEqual(removed, shouldRemove.slice().sort());
      const remaining = fs.readdirSync(bm.backupDir).sort();
      assert.deepEqual(remaining, shouldKeep.slice().sort());
    } finally { rmrf(dir); }
  }));

  return results;
}

module.exports = { phase3HardeningTests };

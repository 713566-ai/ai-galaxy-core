'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { spawn, spawnSync } = require('child_process');
const { buildEvent } = require('../events/eventBus');
const { hashObject } = require('../kernel/canonical');
const { SimulationKernel } = require('../kernel');
const { createCivilizationCompositionRoot } = require('../civilization/compositionRoot');
const { SubsystemIngress } = require('../civilization/ingress/subsystemIngress');
const { recoverMalformedIngressLock } = require('../scripts/recover-ingress-lock');
const { BackupManager } = require('../runtime/backupManager');
const { computeDomainStateHash } = require('../domain/worldState');

const AUTH = {
  role: 'operator',
  sourceKind: 'api',
  sourceId: 'phase7-3r-test',
  tokenId: 'phase7-3r-test',
  scopes: [],
};

function fakeKernelEvent(id = 'forged', seq = 1, type = 'economy.trade') {
  return buildEvent({
    seq,
    txId: `fake_tx_${seq}`,
    type,
    tick: seq,
    simTimeMs: seq * 1000,
    source: { kind: 'kernel', name: 'forged-source' },
    causationId: `fake_command_${id}`,
    correlationId: null,
    payload: { id },
    prevDomainStateHash: 'a'.repeat(64),
    nextDomainStateHash: 'b'.repeat(64),
  });
}

function tempDir(name) {
  return path.join(__dirname, `.phase7-3r-${name}`);
}

function createRoot(name, options = {}) {
  const dataDir = tempDir(name);
  const root = createCivilizationCompositionRoot({ ...options, dataDir });
  const services = root.initialize();
  return { root, services, dataDir };
}

function command(kernel, commandId, type, payload) {
  const result = kernel.submitCommand({ commandId, type, payload }, AUTH);
  assert.ok(result.applied, `command ${commandId} must be applied synchronously`);
  assert.notStrictEqual(result.applied.status, 'rejected');
  return result;
}

function createTrade(kernel, suffix, amount = 1) {
  const fromEmpireId = `r_from_${suffix}`;
  const toEmpireId = `r_to_${suffix}`;
  command(kernel, `r_emp_from_${suffix}`, 'empire.create', { empireId: fromEmpireId, name: fromEmpireId });
  command(kernel, `r_emp_to_${suffix}`, 'empire.create', { empireId: toEmpireId, name: toEmpireId });
  command(kernel, `r_trade_${suffix}`, 'economy.trade', { fromEmpireId, toEmpireId, amount });
  return kernel.getEvents().find((event) =>
    event.type === 'economy.trade' && event.causationId === `r_trade_${suffix}`
  );
}

function createResearch(kernel, suffix) {
  const empireId = `r_research_emp_${suffix}`;
  command(kernel, `r_research_emp_cmd_${suffix}`, 'empire.create', { empireId, name: empireId });
  command(kernel, `r_research_cmd_${suffix}`, 'tech.research', {
    empireId,
    techId: `r_tech_${suffix}`,
  });
  return kernel.getEvents().find((event) =>
    event.type === 'tech.researched' && event.causationId === `r_research_cmd_${suffix}`
  );
}

const turn = () => new Promise((resolve) => setImmediate(resolve));
async function waitForFile(filePath, timeoutMs = 10000) {
  const startedAt = Date.now();
  while (Date.now() - startedAt < timeoutMs) {
    if (fs.existsSync(filePath)) return true;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  return false;
}
async function test(name, run) {
  await run();
  console.log(`PASS ${name}`);
}

async function main() {
  let passed = 0;
  let total = 0;
  const check = async (name, run) => { total += 1; await test(name, run); passed += 1; };
  const cleanup = (dataDir) => fs.rmSync(dataDir, { recursive: true, force: true });
  const recoverDeadIngressLocks = (dataDir, domains = ['economic', 'technology']) => {
    const scriptPath = path.join(__dirname, '..', 'scripts', 'recover-ingress-lock.js');
    for (const domain of domains) {
      const ingressDir = path.join(dataDir, 'ingress');
      // SIGKILL leaves claims intentionally. Model an operator's separately
      // established full quiescence and explicit stale-claim cleanup.
      for (const name of fs.readdirSync(ingressDir)) {
        if (name.startsWith(`${domain}-ingress.writer-`) && name.endsWith('.claim')) {
          fs.unlinkSync(path.join(ingressDir, name));
        }
      }
      const result = spawnSync(process.execPath, [
        scriptPath, '--data-dir', dataDir, '--domain', domain, '--confirm-no-writer',
      ], { encoding: 'utf8' });
      assert.strictEqual(result.status, 0, result.stderr);
    }
  };

  await check('ordinary buildEvent kernel source is not trusted by the ingress route', async () => {
    const { root, dataDir } = createRoot('forged-source', {
      ingress: { economic: { authorize: () => true } },
    });
    try {
      let calls = 0;
      root.ingresses.economic.subscribe(() => { calls += 1; });
      root.start();
      await root.connectIngress('economic');
      const forged = fakeKernelEvent('forged-route', 100);
      await root.eventBus.publish(forged);
      await root.eventBus.drain();
      assert.strictEqual(calls, 0);
      assert.strictEqual(root.ingresses.economic.getReceipt(forged.eventId).status, 'rejected');
      assert.strictEqual(root.ingresses.economic.getReceipt(forged.eventId).code, 'ingress.trusted_boundary_required');
      await root.stop();
    } finally {
      cleanup(dataDir);
    }
  });

  await check('caller-supplied trusted context and guessed capabilities are rejected', async () => {
    const { root, dataDir } = createRoot('context-forgery');
    try {
      root.start();
      const forged = fakeKernelEvent('context-forgery', 100);
      assert.strictEqual((await root.ingresses.economic.accept(
        { contractVersion: 1, event: forged },
        { origin: 'kernel', trusted: true }
      )).code, 'ingress.trusted_boundary_required');
      assert.strictEqual((await root.ingresses.economic.acceptFromKernel(
        { contractVersion: 1, event: forged },
        Object.freeze({ origin: 'kernel' })
      )).code, 'ingress.trusted_boundary_required');
      await root.stop();
    } finally {
      cleanup(dataDir);
    }
  });

  await check('kernel command authorization remains the only route to committed kernel events', async () => {
    const { root, services, dataDir } = createRoot('kernel-auth');
    try {
      let calls = 0;
      root.ingresses.economic.subscribe(() => { calls += 1; });
      root.start();
      await root.connectIngress('economic');
      assert.throws(() => services.kernel.submitCommand({
        commandId: 'r_unauthorized_trade',
        type: 'economy.trade',
        payload: { fromEmpireId: 'missing-a', toEmpireId: 'missing-b', amount: 1 },
      }, { role: 'user', sourceKind: 'api', sourceId: 'untrusted', scopes: [] }), {
        code: 'auth.forbidden',
      });
      await root.eventBus.drain();
      assert.strictEqual(calls, 0);
      assert.strictEqual(root.ingresses.economic.stats().accepted, 0);
      await root.stop();
    } finally {
      cleanup(dataDir);
    }
  });

  await check('event published outside KernelEventAdapter cannot reach downstream handler', async () => {
    const { root, dataDir } = createRoot('outside-adapter');
    try {
      let calls = 0;
      root.ingresses.economic.subscribe(() => { calls += 1; });
      root.start();
      await root.connectIngress('economic');
      const forged = fakeKernelEvent('outside-adapter', 100);
      await root.kernelEventAdapter.kernel.eventBus.publish(forged);
      await turn();
      assert.strictEqual(calls, 0);
      assert.ok(root.kernelEventAdapter.health().rejected >= 1);
      await root.stop();
    } finally {
      cleanup(dataDir);
    }
  });

  await check('reusing an authentic event does not repeat downstream work; trusted publish requires capability', async () => {
    const { root, services, dataDir } = createRoot('trusted-reuse');
    try {
      const event = createTrade(services.kernel, 'trusted_reuse');
      let calls = 0;
      root.ingresses.economic.subscribe(() => { calls += 1; });
      root.start();
      await root.connectIngress('economic');
      await services.kernel.eventBus.publish(event);
      await root.eventBus.drain();
      await root.ingresses.economic.drain();
      assert.strictEqual(calls, 1);
      await assert.rejects(root.eventBus.publishFromKernel(event, {}), { code: 'event.kernel_origin_forbidden' });
      assert.strictEqual(calls, 1);
      await root.stop();
    } finally {
      cleanup(dataDir);
    }
  });

  await check('first handler failure blocks later events without dropping their receipts', async () => {
    const { root, services, dataDir } = createRoot('failure-queue');
    try {
      const first = createTrade(services.kernel, 'failure_a');
      const second = createTrade(services.kernel, 'failure_b');
      const order = [];
      let fail = true;
      root.ingresses.economic.subscribe((event) => {
        order.push(event.eventId);
        if (event.eventId === first.eventId && fail) throw new Error('retry first');
      });
      root.start();
      await root.connectIngress('economic');
      await root.ingresses.economic.drain();
      assert.deepStrictEqual(order, [first.eventId]);
      assert.strictEqual(root.ingresses.economic.getReceipt(first.eventId).status, 'failed');
      assert.strictEqual(root.ingresses.economic.getReceipt(second.eventId).status, 'delivered');
      assert.strictEqual(root.ingresses.economic.stats().queued, 1);
      await root.stop();
      fail = false;
      await root.ingresses.economic.retryFailed();
      await root.stop();
    } finally {
      cleanup(dataDir);
    }
  });

  await check('shutdown stays closing with failed plus queued events and reports exact pending IDs', async () => {
    const { root, services, dataDir } = createRoot('shutdown-failed-queued');
    try {
      const first = createTrade(services.kernel, 'shutdown_a');
      const second = createTrade(services.kernel, 'shutdown_b');
      let fail = true;
      root.ingresses.economic.subscribe((event) => {
        if (event.eventId === first.eventId && fail) throw new Error('first stays failed');
      });
      root.start();
      await root.connectIngress('economic');
      await root.ingresses.economic.drain();
      const health = await root.stop();
      const ingress = root.ingresses.economic.stats();
      assert.strictEqual(health.state, 'stopping');
      assert.strictEqual(ingress.state, 'closing');
      assert.strictEqual(ingress.pendingEvents, 2);
      assert.deepStrictEqual(new Set(ingress.pendingEventIds), new Set([first.eventId, second.eventId]));
      assert.strictEqual(health.lastError.code, 'civilization.ingress_pending');
      assert.strictEqual(health.lastError.ingresses[0].pendingEvents, 2);
      fail = false;
      await root.ingresses.economic.retryFailed();
      await root.stop();
    } finally {
      cleanup(dataDir);
    }
  });

  await check('retry while closing drains failed then queued events; retry after closed is prohibited', async () => {
    const { root, services, dataDir } = createRoot('retry-closing');
    try {
      const first = createTrade(services.kernel, 'retry_close_a');
      const second = createTrade(services.kernel, 'retry_close_b');
      let shouldFail = true;
      const order = [];
      root.ingresses.economic.subscribe((event) => {
        order.push(event.eventId);
        if (event.eventId === first.eventId && shouldFail) throw new Error('temporary');
      });
      root.start();
      await root.connectIngress('economic');
      await root.ingresses.economic.drain();
      await root.stop();
      shouldFail = false;
      const retry = await root.ingresses.economic.retryFailed();
      assert.strictEqual(retry.status, 'closed');
      assert.deepStrictEqual(order, [first.eventId, first.eventId, second.eventId]);
      assert.strictEqual(root.ingresses.economic.getReceipt(second.eventId).status, 'processed');
      assert.strictEqual((await root.ingresses.economic.retryFailed()).status, 'closed');
      const stopped = await root.stop();
      assert.strictEqual(stopped.state, 'stopped');
    } finally {
      cleanup(dataDir);
    }
  });

  await check('shutdown waits for active handler and does not falsely report completion', async () => {
    const { root, services, dataDir } = createRoot('shutdown-active');
    try {
      const event = createTrade(services.kernel, 'shutdown_active');
      let release;
      root.ingresses.economic.subscribe(() => new Promise((resolve) => { release = resolve; }));
      root.start();
      await root.connectIngress('economic');
      assert.strictEqual(root.ingresses.economic.stats().activeHandlers, 1);
      const pendingStop = root.stop({ ingress: { timeoutMs: 20 } });
      const firstResult = await pendingStop;
      assert.strictEqual(firstResult.state, 'stopping');
      assert.strictEqual(firstResult.ingresses.economic.state, 'closing');
      assert.strictEqual(firstResult.ingresses.economic.pendingEvents, 1);
      release();
      await turn();
      const final = await root.stop();
      assert.strictEqual(final.state, 'stopped');
      assert.strictEqual(root.ingresses.economic.getReceipt(event.eventId).status, 'processed');
    } finally {
      cleanup(dataDir);
    }
  });

  await check('multiple failed events across isolated ingresses are all reported at shutdown', async () => {
    const { root, services, dataDir } = createRoot('multiple-failed');
    try {
      const economicEvent = createTrade(services.kernel, 'multi_econ');
      const technologyEvent = createResearch(services.kernel, 'multi_tech');
      let failEconomic = true;
      let failTechnology = true;
      root.ingresses.economic.subscribe(() => { if (failEconomic) throw new Error('economic failed'); });
      root.ingresses.technology.subscribe(() => { if (failTechnology) throw new Error('technology failed'); });
      root.start();
      await root.connectIngress('economic');
      await root.connectIngress('technology');
      await root.ingresses.economic.drain();
      await root.ingresses.technology.drain();
      const stopped = await root.stop();
      assert.strictEqual(stopped.state, 'stopping');
      assert.strictEqual(stopped.ingresses.economic.failedPending, 1);
      assert.strictEqual(stopped.ingresses.technology.failedPending, 1);
      assert.deepStrictEqual(stopped.ingresses.economic.pendingEventIds, [economicEvent.eventId]);
      assert.deepStrictEqual(stopped.ingresses.technology.pendingEventIds, [technologyEvent.eventId]);
      failEconomic = false;
      failTechnology = false;
      await root.ingresses.economic.retryFailed();
      await root.ingresses.technology.retryFailed();
      await root.stop();
    } finally {
      cleanup(dataDir);
    }
  });

  await check('failed handler never produces processed receipt', async () => {
    const { root, services, dataDir } = createRoot('no-false-processed');
    try {
      const event = createTrade(services.kernel, 'no_false_processed');
      let fail = true;
      root.ingresses.economic.subscribe(() => { if (fail) throw new Error('not processed'); });
      root.start();
      await root.connectIngress('economic');
      await root.ingresses.economic.drain();
      const receipt = root.ingresses.economic.getReceipt(event.eventId);
      assert.strictEqual(receipt.status, 'failed');
      assert.notStrictEqual(receipt.status, 'processed');
      assert.strictEqual(root.ingresses.economic.stats().processed, 0);
      await root.stop();
      fail = false;
      await root.ingresses.economic.retryFailed();
      await root.stop();
    } finally {
      cleanup(dataDir);
    }
  });

  await check('restart restores processed receipts and does not redeliver events below the durable cursor', async () => {
    const { root: firstRoot, services, dataDir } = createRoot('restart-replay');
    try {
      const event = createTrade(services.kernel, 'restart_replay');
      let firstCalls = 0;
      firstRoot.ingresses.economic.subscribe(() => { firstCalls += 1; });
      firstRoot.start();
      await firstRoot.connectIngress('economic');
      assert.strictEqual(firstCalls, 1);
      await firstRoot.stop();

      const secondRoot = createCivilizationCompositionRoot({ dataDir });
      try {
        secondRoot.initialize();
        let replayCalls = 0;
        secondRoot.ingresses.economic.subscribe((received) => {
          if (received.eventId === event.eventId) replayCalls += 1;
        });
        secondRoot.start();
        const dispose = await secondRoot.connectIngress('economic');
        await secondRoot.ingresses.economic.drain();
        assert.strictEqual(dispose.replayResult.requestedAfterSeq, event.seq);
        assert.strictEqual(dispose.replayResult.retainedEvents, 0);
        assert.strictEqual(replayCalls, 0);
        assert.strictEqual(secondRoot.ingresses.economic.getReceipt(event.eventId).status, 'processed');
        assert.strictEqual(secondRoot.ingresses.economic.getCheckpoint(), event.seq);
        await secondRoot.stop();
      } finally {
        await secondRoot.stop();
      }
    } finally {
      cleanup(dataDir);
    }
  });

  await check('restart retries a durable pending receipt in order with a stable handler ID', async () => {
    const { root: firstRoot, services, dataDir } = createRoot('restart-pending');
    try {
      const event = createTrade(services.kernel, 'restart_pending');
      firstRoot.ingresses.economic.subscribe(() => { throw new Error('simulate handler failure'); }, { id: 'durable-consumer' });
      firstRoot.start();
      await firstRoot.connectIngress('economic');
      await firstRoot.ingresses.economic.drain();
      assert.strictEqual(firstRoot.ingresses.economic.getReceipt(event.eventId).status, 'failed');
      await firstRoot.stop();
      // Model process exit: failed shutdown intentionally retains its writer fence.
      firstRoot.ingresses.economic._releaseStoreLock();

      const secondRoot = createCivilizationCompositionRoot({ dataDir });
      try {
        secondRoot.initialize();
        let deliveries = 0;
        secondRoot.ingresses.economic.subscribe((received) => {
          assert.strictEqual(received.eventId, event.eventId);
          deliveries += 1;
        }, { id: 'durable-consumer' });
        secondRoot.start();
        await secondRoot.connectIngress('economic');
        assert.strictEqual(deliveries, 1);
        assert.strictEqual(secondRoot.ingresses.economic.getReceipt(event.eventId).status, 'processed');
        assert.strictEqual(secondRoot.ingresses.economic.getCheckpoint(), event.seq);
        await secondRoot.stop();
      } finally {
        await secondRoot.stop();
      }
    } finally {
      cleanup(dataDir);
    }
  });

  await check('restart resumes a partially delivered receipt without repeating acknowledged handlers', async () => {
    const { root: firstRoot, services, dataDir } = createRoot('restart-partial-delivery');
    try {
      const event = createTrade(services.kernel, 'restart_partial_delivery');
      let firstCalls = 0;
      firstRoot.ingresses.economic.subscribe(() => { firstCalls += 1; }, { id: 'consumer-a' });
      firstRoot.ingresses.economic.subscribe(() => { throw new Error('consumer b unavailable'); }, { id: 'consumer-b' });
      firstRoot.start();
      await firstRoot.connectIngress('economic');
      await firstRoot.ingresses.economic.drain();
      assert.strictEqual(firstRoot.ingresses.economic.getReceipt(event.eventId).status, 'failed');
      assert.strictEqual(firstCalls, 1);
      await firstRoot.stop();
      // Model process exit after a pending shutdown; a live failed owner must stay fenced.
      firstRoot.ingresses.economic._releaseStoreLock();

      const secondRoot = createCivilizationCompositionRoot({ dataDir });
      try {
        secondRoot.initialize();
        let resumedA = 0;
        let resumedB = 0;
        secondRoot.ingresses.economic.subscribe(() => { resumedA += 1; }, { id: 'consumer-a' });
        secondRoot.ingresses.economic.subscribe(() => { resumedB += 1; }, { id: 'consumer-b' });
        secondRoot.start();
        await secondRoot.connectIngress('economic');
        assert.strictEqual(resumedA, 0);
        assert.strictEqual(resumedB, 1);
        assert.strictEqual(secondRoot.ingresses.economic.getReceipt(event.eventId).status, 'processed');
        await secondRoot.stop();
      } finally {
        await secondRoot.stop();
      }
    } finally {
      cleanup(dataDir);
    }
  });

  await check('backup verifies and restores ingress receipts while refusing an active writer', async () => {
    const dataDir = tempDir('ingress-backup');
    const kernelTrustToken = Object.freeze({});
    const ingress = new SubsystemIngress({
      domain: 'economic',
      allowedEventTypes: ['economy.trade'],
      kernelTrustToken,
      dataDir: path.join(dataDir, 'ingress'),
    });
    const backup = new BackupManager(dataDir);
    try {
      ingress.subscribe(() => {}, { id: 'backup-consumer' });
      const event = fakeKernelEvent('backup-receipt', 1, 'economy.trade');
      await ingress.acceptFromKernel({ contractVersion: 1, event }, kernelTrustToken);
      await ingress.drain();
      assert.strictEqual(ingress.getReceipt(event.eventId).status, 'processed');

      const created = backup.create('ingress-test');
      assert.ok(created.files.includes('ingress/economic-ingress.json'));
      assert.strictEqual(created.manifest.ingressConsistency.replayReconciliationRequired, true);
      assert.strictEqual(backup.verifyBackup(created.dir).ok, true);
      assert.throws(
        () => backup.restoreFrom(created.dir, dataDir),
        { code: 'backup.replay_reconciliation_required' }
      );
      assert.throws(
        () => backup.restoreFrom(created.dir, dataDir, { allowReplayReconciliation: true }),
        { code: 'backup.target_locked' }
      );

      await ingress.stop();
      fs.writeFileSync(path.join(dataDir, 'kernel.lock'), JSON.stringify({ pid: process.pid }));
      assert.throws(
        () => backup.restoreFrom(created.dir, dataDir, { allowReplayReconciliation: true }),
        { code: 'backup.target_locked' }
      );
      fs.rmSync(path.join(dataDir, 'kernel.lock'), { force: true });
      fs.writeFileSync(path.join(dataDir, 'ingress', 'economic-ingress.json'), '{}');
      const restored = backup.restoreFrom(created.dir, dataDir, { allowReplayReconciliation: true });
      assert.equal(restored.replayReconciliationRequired, true);
      assert.ok(restored.files.includes('ingress/economic-ingress.json'));
      const recovered = new SubsystemIngress({
        domain: 'economic',
        allowedEventTypes: ['economy.trade'],
        dataDir: path.join(dataDir, 'ingress'),
      });
      try {
        assert.strictEqual(recovered.getReceipt(event.eventId).status, 'processed');
        assert.strictEqual(recovered.getCheckpoint(), event.seq);
        assert.strictEqual(fs.existsSync(path.join(dataDir, 'ingress', 'economic-ingress.lock')), true);
      } finally {
        await recovered.stop();
      }
    } finally {
      if (ingress.state !== 'closed') {
        ingress._releaseStoreLock();
      }
      cleanup(dataDir);
    }
  });

  await check('forced restore rejects structurally unusable backups before touching target data', async () => {
    const targetDir = tempDir('force-invalid-restore-target');
    const backupRoot = tempDir('force-invalid-restore-source');
    const targetSnapshot = path.join(targetDir, 'kernel', 'snapshot.json');
    const missingManifestDir = path.join(backupRoot, 'missing-manifest');
    const malformedManifestDir = path.join(backupRoot, 'malformed-manifest');
    fs.mkdirSync(path.dirname(targetSnapshot), { recursive: true });
    fs.mkdirSync(missingManifestDir, { recursive: true });
    fs.mkdirSync(malformedManifestDir, { recursive: true });
    fs.writeFileSync(targetSnapshot, '{"keep":"previous-state"}');
    fs.writeFileSync(path.join(malformedManifestDir, 'manifest.json'), JSON.stringify({
      schemaVersion: 1,
      files: { not: 'an array' },
    }));
    const previous = fs.readFileSync(targetSnapshot, 'utf8');
    const backup = new BackupManager(targetDir);
    try {
      for (const source of [missingManifestDir, malformedManifestDir]) {
        assert.throws(
          () => backup.restoreFrom(source, targetDir, { force: true }),
          (error) => error.code === 'backup.invalid'
        );
        assert.strictEqual(fs.readFileSync(targetSnapshot, 'utf8'), previous);
      }
    } finally {
      cleanup(targetDir);
      cleanup(backupRoot);
    }
  });

  await check('restore fence prevents Kernel and ingress writers racing target mutation', async () => {
    const { root, dataDir: sourceDir } = createRoot('restore-fence-source');
    const targetDir = tempDir('restore-fence-target');
    let kernelRefused = false;
    let ingressRefused = false;
    try {
      const sourceBackup = new BackupManager(sourceDir).create('restore-fence-source');
      const backup = new BackupManager(sourceDir, {
        faultHook(stage) {
          if (stage !== 'restore.after_fence') return;
          try {
            new SimulationKernel({ dataDir: path.join(targetDir, 'kernel') }).init();
          } catch (error) {
            kernelRefused = error.code === 'kernel.restore_in_progress';
          }
          try {
            new SubsystemIngress({
              domain: 'economic',
              allowedEventTypes: ['economy.trade'],
              dataDir: path.join(targetDir, 'ingress'),
            });
          } catch (error) {
            ingressRefused = error.code === 'ingress.restore_in_progress';
          }
        },
      });
      backup.restoreFrom(sourceBackup.dir, targetDir, { allowReplayReconciliation: true });
      assert.strictEqual(kernelRefused, true);
      assert.strictEqual(ingressRefused, true);
      assert.strictEqual(fs.existsSync(path.join(targetDir, 'galaxy.restore.lock')), false);
    } finally {
      await root.stop();
      cleanup(targetDir);
      cleanup(sourceDir);
    }
  });

  await check('backup restores economic and technology ledgers together and removes stale receipts', async () => {
    const { root, services, dataDir } = createRoot('two-ingress-backup');
    const trade = createTrade(services.kernel, 'two_ingress_backup');
    const research = createResearch(services.kernel, 'two_ingress_backup');
    const backup = new BackupManager(dataDir);
    try {
      root.ingresses.economic.subscribe(() => {}, { id: 'backup-economic' });
      root.ingresses.technology.subscribe(() => {}, { id: 'backup-technology' });
      root.start();
      await root.connectIngress('economic');
      await root.connectIngress('technology');
      assert.strictEqual(root.ingresses.economic.getReceipt(trade.eventId).status, 'processed');
      assert.strictEqual(root.ingresses.technology.getReceipt(research.eventId).status, 'processed');
      const created = backup.create('two-ingress-test');
      assert.ok(created.files.includes('ingress/economic-ingress.json'));
      assert.ok(created.files.includes('ingress/technology-ingress.json'));
      assert.ok(created.files.includes('kernel/snapshot.json'));
      assert.strictEqual(created.manifest.ingressConsistency.replayReconciliationRequired, true);
      assert.strictEqual(created.manifest.ingressConsistency.pointInTimeCoordinated, false);
      assert.strictEqual(created.manifest.ingressConsistency.captureMode, 'sequential-cursor-validated');
      assert.ok(created.manifest.ingressConsistency.kernelLastCommittedEventSeq >= research.seq);
      assert.strictEqual(created.manifest.ingressConsistency.ledgers.length, 2);
      assert.throws(() => backup.restoreFrom(created.dir, dataDir, {
        allowReplayReconciliation: true,
      }), { code: 'backup.target_locked' });
      await root.stop();
      fs.writeFileSync(path.join(dataDir, 'ingress', 'economic-ingress.json'), '{}');
      fs.rmSync(path.join(dataDir, 'ingress', 'technology-ingress.json'), { force: true });
      backup.restoreFrom(created.dir, dataDir, { allowReplayReconciliation: true });

      const restoredRoot = createCivilizationCompositionRoot({ dataDir });
      try {
        restoredRoot.initialize();
        assert.strictEqual(restoredRoot.ingresses.economic.getReceipt(trade.eventId).status, 'processed');
        assert.strictEqual(restoredRoot.ingresses.technology.getReceipt(research.eventId).status, 'processed');
        restoredRoot.ingresses.economic.subscribe(() => {}, { id: 'backup-economic' });
        restoredRoot.ingresses.technology.subscribe(() => {}, { id: 'backup-technology' });
        restoredRoot.start();
        const economicConnection = await restoredRoot.connectIngress('economic');
        const technologyConnection = await restoredRoot.connectIngress('technology');
        assert.strictEqual(economicConnection.replayResult.requestedAfterSeq, trade.seq);
        assert.strictEqual(economicConnection.replayResult.retainedEvents, 2);
        assert.strictEqual(technologyConnection.replayResult.retainedEvents, 0);
        await restoredRoot.stop();
      } finally {
        await restoredRoot.stop();
      }
    } finally {
      await root.stop();
      cleanup(dataDir);
    }
  });

  await check('backup refuses ingress cursors ahead of its kernel snapshot', async () => {
    const dataDir = tempDir('ingress-ahead-backup');
    let kernel;
    let ingress;
    try {
      kernel = new SimulationKernel({ dataDir }).init();
      const event = createTrade(kernel, 'ingress_ahead_backup');
      const kernelTrustToken = Object.freeze({});
      ingress = new SubsystemIngress({
        domain: 'economic',
        allowedEventTypes: ['economy.trade'],
        kernelTrustToken,
        dataDir: path.join(dataDir, 'ingress'),
      });
      ingress.subscribe(() => {}, { id: 'ahead-backup-consumer' });
      await ingress.acceptFromKernel({ contractVersion: 1, event }, kernelTrustToken);
      await ingress.drain();
      await ingress.stop();

      const ledgerPath = path.join(dataDir, 'ingress', 'economic-ingress.json');
      const ledger = JSON.parse(fs.readFileSync(ledgerPath, 'utf8'));
      ledger.lastSequence = ledger.lastSequence.map(([key, cursor]) => [
        key,
        { ...cursor, seq: cursor.seq + 100 },
      ]);
      ledger.checksumSha256 = hashObject({
        schemaVersion: ledger.schemaVersion,
        domain: ledger.domain,
        records: ledger.records,
        lastSequence: ledger.lastSequence,
        processedCursor: ledger.processedCursor,
        counters: ledger.counters,
      });
      fs.writeFileSync(ledgerPath, JSON.stringify(ledger));
      const backup = new BackupManager(dataDir);
      assert.throws(() => backup.create('must-reject-ahead-cursor'), {
        code: 'backup.ingress_ahead_of_kernel',
      });
      assert.strictEqual(backup.list().length, 0);
      assert.strictEqual(event.seq < ledger.lastSequence[0][1].seq, true);
    } finally {
      if (ingress && ingress.state !== 'closed') ingress._releaseStoreLock();
      if (kernel) kernel.close();
      cleanup(dataDir);
    }
  });

  await check('backup rejects a kernel commit that races its sequential capture', async () => {
    const { root, services, dataDir } = createRoot('kernel-raced-backup');
    try {
      createTrade(services.kernel, 'kernel_raced_backup_before');
      const backup = new BackupManager(dataDir, {
        faultHook(stage) {
          if (stage === 'backup.after_copy.kernel/snapshot.json') {
            createTrade(services.kernel, 'kernel_raced_backup_during');
          }
        },
      });
      assert.throws(() => backup.create('must-reject-kernel-race'), {
        code: 'backup.kernel_changed_during_capture',
      });
      assert.strictEqual(backup.list().length, 0);
    } finally {
      await root.stop();
      cleanup(dataDir);
    }
  });

  await check('kernel retention gap marks composition-root health as requiring recovery', async () => {
    const { root, services, dataDir } = createRoot('retention-gap-health');
    try {
      const event = createTrade(services.kernel, 'retention_gap_health');
      const getStorageMeta = services.kernel.getStorageMeta.bind(services.kernel);
      services.kernel.getStorageMeta = () => ({
        ...getStorageMeta(),
        baseSeq: event.seq,
      });
      root.ingresses.economic.subscribe(() => {}, { id: 'gap-health-consumer' });
      root.start();
      const connection = await root.connectIngress('economic');
      assert.strictEqual(connection.replayResult.gapBeforeRetainedWindow, true);
      assert.strictEqual(root.ingresses.economic.getReceipt(event.eventId), null,
        'retained suffix must not be accepted after a proven retention gap');
      const health = root.health();
      assert.strictEqual(health.replayRecoveryRequired, true);
      assert.strictEqual(health.ok, false);
      assert.strictEqual(health.lastError.code, 'civilization.replay_gap');
      assert.strictEqual(health.lastError.domain, 'economic');
      assert.deepStrictEqual(health.recoveryBlockedIngresses.map((item) => item.domain), ['economic']);
      assert.strictEqual(root.ingressUnsubscribers.has('economic'), false);
      await root.stop();
    } finally {
      await root.stop();
      cleanup(dataDir);
    }
  });

  await check('corrupt durable ingress state fails closed instead of resetting deduplication', async () => {
    const dataDir = tempDir('corrupt-state');
    try {
      fs.mkdirSync(path.join(dataDir, 'ingress'), { recursive: true });
      fs.writeFileSync(path.join(dataDir, 'ingress', 'economic-ingress.json'), '{"schemaVersion":1,"domain":"economic"}');
      assert.throws(
        () => createCivilizationCompositionRoot({ dataDir }),
        { code: 'ingress.state_corrupt' }
      );
    } finally {
      cleanup(dataDir);
    }
  });

  await check('ENOSPC while recording acceptance leaves no in-memory accepted receipt or cursor', async () => {
    const dataDir = tempDir('accept-enospc');
    const kernelTrustToken = Object.freeze({});
    const failingFs = new Proxy(fs, {
      get(target, property) {
        if (property === 'openSync') {
          return (filePath, ...args) => {
            if (String(filePath).endsWith('.tmp')) {
              const error = new Error('simulated full device');
              error.code = 'ENOSPC';
              throw error;
            }
            return target.openSync(filePath, ...args);
          };
        }
        const value = target[property];
        return typeof value === 'function' ? value.bind(target) : value;
      },
    });
    try {
      const ingress = new SubsystemIngress({
        domain: 'economic',
        allowedEventTypes: ['economy.trade'],
        kernelTrustToken,
        dataDir: path.join(dataDir, 'ingress'),
        fsAdapter: failingFs,
      });
      const event = fakeKernelEvent('accept-enospc', 1, 'economy.trade');
      await assert.rejects(
        ingress.acceptFromKernel({ contractVersion: 1, event }, kernelTrustToken),
        { code: 'ingress.persistence_failed' }
      );
      assert.strictEqual(ingress.getReceipt(event.eventId), null);
      assert.strictEqual(ingress.stats().accepted, 0);
      assert.strictEqual(ingress.getCheckpoint(), 0);
    } finally {
      cleanup(dataDir);
    }
  });

  await check('failed durable handler acknowledgement remains retryable in the live process', async () => {
    const dataDir = tempDir('ack-write-failure');
    let stateRenames = 0;
    const failingFs = new Proxy(fs, {
      get(target, property) {
        if (property === 'renameSync') {
          return (source, destination) => {
            if (String(destination).endsWith('economic-ingress.json')) {
              stateRenames += 1;
              if (stateRenames === 4) {
                const error = new Error('simulated acknowledgement write failure');
                error.code = 'EIO';
                throw error;
              }
            }
            return target.renameSync(source, destination);
          };
        }
        const value = target[property];
        return typeof value === 'function' ? value.bind(target) : value;
      },
    });
    const kernelTrustToken = Object.freeze({});
    const ingress = new SubsystemIngress({
      domain: 'economic',
      allowedEventTypes: ['economy.trade'],
      kernelTrustToken,
      dataDir: path.join(dataDir, 'ingress'),
      fsAdapter: failingFs,
    });
    try {
      let sideEffects = 0;
      ingress.subscribe(() => { sideEffects += 1; }, { id: 'ack-failure-consumer' });
      const event = fakeKernelEvent('ack-write-failure', 1, 'economy.trade');
      await ingress.acceptFromKernel({ contractVersion: 1, event }, kernelTrustToken);
      await ingress.drain();
      assert.strictEqual(ingress.getReceipt(event.eventId).status, 'failed');
      assert.deepStrictEqual([...ingress.records.get(event.eventId).deliveredHandlerIds], []);
      assert.strictEqual(sideEffects, 1);
      await ingress.retryFailed(event.eventId);
      assert.strictEqual(sideEffects, 2);
      assert.strictEqual(ingress.getReceipt(event.eventId).status, 'processed');
      assert.strictEqual(ingress.getCheckpoint(), event.seq);
    } finally {
      await ingress.stop();
      cleanup(dataDir);
    }
  });

  await check('a second process cannot open an ingress store owned by a live writer', async () => {
    const dataDir = tempDir('writer-fence');
    const markerPath = path.join(dataDir, 'writer-ready');
    const repoDir = path.join(__dirname, '..', '..');
    const childScript = `
      const fs = require('fs');
      const path = require('path');
      const { createCivilizationCompositionRoot } = require(path.join(process.argv[2], 'galaxy-vnext/civilization/compositionRoot'));
      const root = createCivilizationCompositionRoot({ dataDir: process.argv[1] });
      root.initialize();
      fs.writeFileSync(path.join(process.argv[1], 'writer-ready'), 'ready');
      setInterval(() => {}, 1000);
    `;
    let child;
    try {
      child = spawn(process.execPath, ['-e', childScript, dataDir, repoDir], {
        cwd: repoDir,
        stdio: ['ignore', 'ignore', 'pipe'],
      });
      let stderr = '';
      child.stderr.on('data', (chunk) => { stderr += chunk.toString(); });
      assert.strictEqual(await waitForFile(markerPath), true, `child did not acquire writer lock: ${stderr}`);
      assert.throws(
        () => createCivilizationCompositionRoot({ dataDir }),
        { code: 'ingress.store_locked' }
      );
    } finally {
      if (child && child.exitCode === null && child.signalCode === null) {
        child.kill('SIGKILL');
        await new Promise((resolve) => child.once('exit', resolve));
      }
      cleanup(dataDir);
    }
  });

  await check('corrupt or unwritable ingress locks fail closed without leaking the local fence', async () => {
    const dataDir = tempDir('lock-failures');
    const ingressDir = path.join(dataDir, 'ingress');
    const lockPath = path.join(ingressDir, 'economic-ingress.lock');
    try {
      fs.mkdirSync(ingressDir, { recursive: true });
      fs.writeFileSync(lockPath, '{bad lock');
      assert.throws(
        () => new SubsystemIngress({
          domain: 'economic',
          allowedEventTypes: ['economy.trade'],
          dataDir: ingressDir,
        }),
        { code: 'ingress.lock_corrupt' }
      );
      fs.rmSync(lockPath, { force: true });

      const failingFs = new Proxy(fs, {
        get(target, property) {
          if (property === 'openSync') {
            return (filePath, ...args) => {
              if (String(filePath) === lockPath) {
                const error = new Error('simulated lock storage failure');
                error.code = 'ENOSPC';
                throw error;
              }
              return target.openSync(filePath, ...args);
            };
          }
          const value = target[property];
          return typeof value === 'function' ? value.bind(target) : value;
        },
      });
      assert.throws(
        () => new SubsystemIngress({
          domain: 'economic',
          allowedEventTypes: ['economy.trade'],
          dataDir: ingressDir,
          fsAdapter: failingFs,
        }),
        { code: 'ingress.lock_failed' }
      );
      const recovered = new SubsystemIngress({
        domain: 'economic',
        allowedEventTypes: ['economy.trade'],
        dataDir: ingressDir,
      });
      await recovered.stop();
      assert.strictEqual(fs.existsSync(lockPath), false);
    } finally {
      cleanup(dataDir);
    }
  });

  await check('SIGKILL during lock creation fails closed until operator removes corrupt metadata', async () => {
    const dataDir = tempDir('lock-create-crash');
    const markerPath = path.join(dataDir, 'lock-write-started');
    const repoDir = path.join(__dirname, '..', '..');
    const childScript = `
      const fs = require('fs');
      const path = require('path');
      const originalWrite = fs.writeFileSync.bind(fs);
      let blocked = false;
      fs.writeFileSync = (target, content, ...args) => {
        if (!blocked && Number.isInteger(target) && String(content).includes('"domain":"economic"') &&
            fs.readlinkSync('/proc/self/fd/' + target).endsWith('economic-ingress.lock')) {
          blocked = true;
          fs.writeFileSync = originalWrite;
          fs.writeSync(target, '{', 0, 1);
          originalWrite(path.join(process.argv[1], 'lock-write-started'), 'started');
          while (true) {}
        }
        return originalWrite(target, content, ...args);
      };
      const { createCivilizationCompositionRoot } = require(path.join(process.argv[2], 'galaxy-vnext/civilization/compositionRoot'));
      createCivilizationCompositionRoot({ dataDir: process.argv[1] });
    `;
    let child;
    try {
      child = spawn(process.execPath, ['-e', childScript, dataDir, repoDir], {
        cwd: repoDir,
        stdio: ['ignore', 'ignore', 'pipe'],
      });
      let stderr = '';
      child.stderr.on('data', (chunk) => { stderr += chunk.toString(); });
      assert.strictEqual(await waitForFile(markerPath), true, `child did not reach lock creation: ${stderr}`);
      const exited = new Promise((resolve) => child.once('exit', (code, signal) => resolve({ code, signal })));
      child.kill('SIGKILL');
      assert.strictEqual((await exited).signal, 'SIGKILL');
      const ingressDir = path.join(dataDir, 'ingress');
      const lockPath = path.join(ingressDir, 'economic-ingress.lock');
      assert.strictEqual(fs.readFileSync(lockPath, 'utf8'), '{');
      assert.throws(
        () => createCivilizationCompositionRoot({ dataDir }),
        { code: 'ingress.lock_corrupt' }
      );
      // Recovery is operator-controlled because malformed owner data cannot be trusted.
      fs.rmSync(lockPath, { force: true });

      const recovered = createCivilizationCompositionRoot({ dataDir });
      try {
        recovered.initialize();
        await recovered.stop();
        assert.strictEqual(fs.existsSync(path.join(ingressDir, 'economic-ingress.lock')), false);
      } finally {
        await recovered.stop();
      }
    } finally {
      if (child && child.exitCode === null && child.signalCode === null) {
        child.kill('SIGKILL');
        await new Promise((resolve) => child.once('exit', resolve));
      }
      cleanup(dataDir);
    }
  });

  await check('operator lock recovery requires confirmation and removes only malformed lock metadata', async () => {
    const dataDir = tempDir('operator-lock-recovery');
    const lockPath = path.join(dataDir, 'ingress', 'economic-ingress.lock');
    const scriptPath = path.join(__dirname, '..', 'scripts', 'recover-ingress-lock.js');
    try {
      fs.mkdirSync(path.dirname(lockPath), { recursive: true });
      fs.writeFileSync(lockPath, '{');
      const refused = spawnSync(process.execPath, [
        scriptPath, '--data-dir', dataDir, '--domain', 'economic',
      ], { encoding: 'utf8' });
      assert.notStrictEqual(refused.status, 0);
      assert.strictEqual(fs.existsSync(lockPath), true);

      fs.writeFileSync(lockPath, JSON.stringify({ schemaVersion: 1, pid: process.pid }));
      const liveOwnerRefused = spawnSync(process.execPath, [
        scriptPath, '--data-dir', dataDir, '--domain', 'economic', '--confirm-no-writer',
      ], { encoding: 'utf8' });
      assert.notStrictEqual(liveOwnerRefused.status, 0);
      assert.match(liveOwnerRefused.stderr, /live owner pid/);
      assert.strictEqual(fs.existsSync(lockPath), true);

      fs.writeFileSync(lockPath, '{');
      const recovered = spawnSync(process.execPath, [
        scriptPath, '--data-dir', dataDir, '--domain', 'economic', '--confirm-no-writer',
      ], { encoding: 'utf8' });
      assert.strictEqual(recovered.status, 0, recovered.stderr);
      assert.strictEqual(fs.existsSync(lockPath), false);

      const deadPid = spawnSync(process.execPath, ['-e', 'process.exit(0)']).pid;
      fs.writeFileSync(lockPath, JSON.stringify({
        schemaVersion: 1,
        pid: deadPid,
        token: `dead:${deadPid}`,
        domain: 'economic',
        statePath: path.join(dataDir, 'ingress', 'economic-ingress.json'),
        acquiredAtWallMs: Date.now(),
      }));
      assert.throws(
        () => new SubsystemIngress({
          domain: 'economic',
          allowedEventTypes: ['economy.trade'],
          dataDir: path.join(dataDir, 'ingress'),
        }),
        { code: 'ingress.lock_stale_requires_recovery' }
      );
      const staleRecovered = spawnSync(process.execPath, [
        scriptPath, '--data-dir', dataDir, '--domain', 'economic', '--confirm-no-writer',
      ], { encoding: 'utf8' });
      assert.strictEqual(staleRecovered.status, 0, staleRecovered.stderr);

      const ingress = new SubsystemIngress({
        domain: 'economic',
        allowedEventTypes: ['economy.trade'],
        dataDir: path.join(dataDir, 'ingress'),
      });
      await ingress.stop();
    } finally {
      cleanup(dataDir);
    }
  });

  await check('recovery gate and writer claims fence each other and stale fences fail closed', async () => {
    const dataDir = tempDir('recovery-claim-fence');
    const ingressDir = path.join(dataDir, 'ingress');
    const lockPath = path.join(ingressDir, 'economic-ingress.lock');
    const gatePath = path.join(ingressDir, 'economic-ingress.recovery.gate');
    const scriptPath = path.join(__dirname, '..', 'scripts', 'recover-ingress-lock.js');
    const runRecovery = () => spawnSync(process.execPath, [
      scriptPath, '--data-dir', dataDir, '--domain', 'economic', '--confirm-no-writer',
    ], { encoding: 'utf8' });
    try {
      fs.mkdirSync(ingressDir, { recursive: true });
      fs.writeFileSync(lockPath, '{');
      const claimPath = path.join(ingressDir, 'economic-ingress.writer-stale.claim');
      fs.writeFileSync(claimPath, 'stale claim');
      const blockedByClaim = runRecovery();
      assert.notStrictEqual(blockedByClaim.status, 0);
      assert.match(blockedByClaim.stderr, /writer claim exists/);
      assert.strictEqual(fs.readFileSync(lockPath, 'utf8'), '{');
      assert.strictEqual(fs.existsSync(gatePath), false);
      fs.unlinkSync(claimPath);

      fs.writeFileSync(gatePath, 'stale gate');
      assert.throws(() => new SubsystemIngress({
        domain: 'economic',
        allowedEventTypes: ['economy.trade'],
        dataDir: ingressDir,
      }), { code: 'ingress.recovery_in_progress' });
      assert.strictEqual(fs.existsSync(lockPath), true);
      assert.notStrictEqual(runRecovery().status, 0);
      assert.strictEqual(fs.readFileSync(gatePath, 'utf8'), 'stale gate');
      fs.unlinkSync(gatePath);

      const markerPath = path.join(dataDir, 'writer-ready');
      const repoDir = path.join(__dirname, '..', '..');
      const childScript = `
        const fs = require('fs');
        const path = require('path');
        const { createCivilizationCompositionRoot } = require(path.join(process.argv[2], 'galaxy-vnext/civilization/compositionRoot'));
        const root = createCivilizationCompositionRoot({ dataDir: process.argv[1] });
        root.initialize();
        fs.writeFileSync(path.join(process.argv[1], 'writer-ready'), 'ready');
        setInterval(() => {}, 1000);
      `;
      let child;
      fs.unlinkSync(lockPath);
      child = spawn(process.execPath, ['-e', childScript, dataDir, repoDir], {
        cwd: repoDir, stdio: ['ignore', 'ignore', 'pipe'],
      });
      try {
        assert.strictEqual(await waitForFile(markerPath), true);
        const before = fs.readFileSync(lockPath, 'utf8');
        const claimWins = runRecovery();
        assert.notStrictEqual(claimWins.status, 0);
        assert.match(claimWins.stderr, /writer claim exists/);
        assert.strictEqual(fs.readFileSync(lockPath, 'utf8'), before);
      } finally {
        if (child.exitCode === null && child.signalCode === null) {
          child.kill('SIGKILL');
          await new Promise((resolve) => child.once('exit', resolve));
        }
      }
      // Recovery-gate-wins branch: pause the real recovery process after it
      // creates its exclusive gate and before it scans claims.
      for (const name of fs.readdirSync(ingressDir)) {
        if (name.startsWith('economic-ingress.writer-') && name.endsWith('.claim')) {
          fs.unlinkSync(path.join(ingressDir, name));
        }
      }
      const barrier = path.join(dataDir, 'recovery-gate-ready');
      const release = path.join(dataDir, 'release-recovery');
      fs.writeFileSync(lockPath, '{');
      const recoveryChildScript = `
        const fs = require('fs');
        const path = require('path');
        const original = fs.readdirSync.bind(fs);
        let paused = false;
        fs.readdirSync = (...args) => {
          if (!paused && String(args[0]).endsWith(path.sep + 'ingress')) {
            paused = true;
            fs.writeFileSync(path.join(process.argv[1], 'recovery-gate-ready'), 'ready');
            while (!fs.existsSync(path.join(process.argv[1], 'release-recovery'))) {}
          }
          return original(...args);
        };
        const { recoverMalformedIngressLock } = require(path.join(process.argv[2], 'galaxy-vnext/scripts/recover-ingress-lock'));
        try {
          recoverMalformedIngressLock({ dataDir: process.argv[1], domain: 'economic', confirmNoWriter: true });
        } catch (error) { console.error(error.code + ': ' + error.message); process.exitCode = 1; }
      `;
      const recoveryChild = spawn(process.execPath, ['-e', recoveryChildScript, dataDir, repoDir], {
        cwd: repoDir, stdio: ['ignore', 'ignore', 'pipe'],
      });
      let recoveryError = '';
      recoveryChild.stderr.on('data', (chunk) => { recoveryError += chunk.toString(); });
      try {
        assert.strictEqual(await waitForFile(barrier), true, recoveryError);
        assert.strictEqual(fs.existsSync(gatePath), true);
        assert.throws(() => new SubsystemIngress({
          domain: 'economic',
          allowedEventTypes: ['economy.trade'],
          dataDir: ingressDir,
        }), { code: 'ingress.recovery_in_progress' });
        assert.strictEqual(fs.readFileSync(lockPath, 'utf8'), '{');
      } finally {
        fs.writeFileSync(release, 'release');
      }
      const recoveryExit = await new Promise((resolve) =>
        recoveryChild.once('exit', (code, signal) => resolve({ code, signal })));
      assert.strictEqual(recoveryExit.code, 0, recoveryError);
      assert.strictEqual(fs.existsSync(lockPath), false);
      assert.strictEqual(fs.existsSync(gatePath), false);
    } finally {
      cleanup(dataDir);
    }
  });

  await check('writer removes its own lock when a recovery gate appears after lock creation', async () => {
    const dataDir = tempDir('gate-after-lock-create');
    const ingressDir = path.join(dataDir, 'ingress');
    const lockPath = path.join(ingressDir, 'economic-ingress.lock');
    const gatePath = path.join(ingressDir, 'economic-ingress.recovery.gate');
    let gateChecks = 0;
    const racingFs = new Proxy(fs, {
      get(target, property) {
        if (property === 'lstatSync') {
          return (filePath, ...args) => {
            if (String(filePath) === gatePath) {
              gateChecks += 1;
              if (gateChecks === 3) target.writeFileSync(gatePath, 'recovery gate');
            }
            return target.lstatSync(filePath, ...args);
          };
        }
        const value = target[property];
        return typeof value === 'function' ? value.bind(target) : value;
      },
    });
    try {
      fs.mkdirSync(ingressDir, { recursive: true });
      assert.throws(() => new SubsystemIngress({
        domain: 'economic',
        allowedEventTypes: ['economy.trade'],
        dataDir: ingressDir,
        fsAdapter: racingFs,
      }), { code: 'ingress.recovery_in_progress' });
      assert.strictEqual(gateChecks, 3);
      assert.strictEqual(fs.existsSync(lockPath), false, 'rejected writer must remove only its own newly created lock');
      assert.deepStrictEqual(
        fs.readdirSync(ingressDir).filter(name => name.startsWith('economic-ingress.writer-') && name.endsWith('.claim')),
        []
      );
    } finally {
      cleanup(dataDir);
    }
  });

  await check('recovery removes its own gate after gate initialization fsync failure', async () => {
    const dataDir = tempDir('gate-init-fsync-failure');
    const ingressDir = path.join(dataDir, 'ingress');
    const lockPath = path.join(ingressDir, 'economic-ingress.lock');
    const gatePath = path.join(ingressDir, 'economic-ingress.recovery.gate');
    const expectedError = new Error('injected recovery gate fsync failure');
    const openSync = fs.openSync;
    const fsyncSync = fs.fsyncSync;
    let gateFd;
    try {
      fs.mkdirSync(ingressDir, { recursive: true });
      fs.writeFileSync(lockPath, '{');
      fs.openSync = (filePath, ...args) => {
        const fd = openSync.call(fs, filePath, ...args);
        if (String(filePath) === gatePath) gateFd = fd;
        return fd;
      };
      fs.fsyncSync = (fd) => {
        if (fd === gateFd) throw expectedError;
        return fsyncSync.call(fs, fd);
      };
      assert.throws(() => recoverMalformedIngressLock({
        dataDir,
        domain: 'economic',
        confirmNoWriter: true,
      }), error => error === expectedError);
      assert.strictEqual(fs.existsSync(gatePath), false, 'failed recovery must clean its own gate');
      assert.strictEqual(fs.readFileSync(lockPath, 'utf8'), '{', 'failed initialization must preserve target lock');
    } finally {
      fs.openSync = openSync;
      fs.fsyncSync = fsyncSync;
      cleanup(dataDir);
    }
  });

  await check('recovery retries gate identity capture before cleanup after initial fstat failure', async () => {
    const dataDir = tempDir('gate-init-fstat-failure');
    const ingressDir = path.join(dataDir, 'ingress');
    const lockPath = path.join(ingressDir, 'economic-ingress.lock');
    const gatePath = path.join(ingressDir, 'economic-ingress.recovery.gate');
    const expectedError = new Error('injected recovery gate fstat failure');
    const openSync = fs.openSync;
    const fstatSync = fs.fstatSync;
    let gateFd;
    let gateStatCalls = 0;
    try {
      fs.mkdirSync(ingressDir, { recursive: true });
      fs.writeFileSync(lockPath, '{');
      fs.openSync = (filePath, ...args) => {
        const fd = openSync.call(fs, filePath, ...args);
        if (String(filePath) === gatePath) gateFd = fd;
        return fd;
      };
      fs.fstatSync = (fd) => {
        if (fd === gateFd) {
          gateStatCalls += 1;
          if (gateStatCalls === 1) throw expectedError;
        }
        return fstatSync.call(fs, fd);
      };
      assert.throws(() => recoverMalformedIngressLock({
        dataDir,
        domain: 'economic',
        confirmNoWriter: true,
      }), error => error === expectedError);
      assert.strictEqual(gateStatCalls, 2);
      assert.strictEqual(fs.existsSync(gatePath), false, 'recovery should clean its own gate after identity retry');
      assert.strictEqual(fs.readFileSync(lockPath, 'utf8'), '{');
    } finally {
      fs.openSync = openSync;
      fs.fstatSync = fstatSync;
      cleanup(dataDir);
    }
  });

  await check('SIGKILL at durable ingress transition boundaries recovers without losing receipts', async () => {
    const repoDir = path.join(__dirname, '..', '..');
    const transitions = [
      { rename: 1, block: 'after', expectedDeliveries: 1 },
      { rename: 2, block: 'after', expectedDeliveries: 1 },
      { rename: 3, block: 'after', expectedDeliveries: 1 },
      // Handler side effect happened, but the durable acknowledgement did not.
      { rename: 4, block: 'before', expectedDeliveries: 2 },
      { rename: 5, block: 'after', expectedDeliveries: 1 },
    ];
    for (const transition of transitions) {
      const dataDir = tempDir(`transition-${transition.rename}`);
      const markerPath = path.join(dataDir, 'transition-reached');
      const deliveriesPath = path.join(dataDir, 'delivery-count');
      const childScript = `
        const fs = require('fs');
        const path = require('path');
        const { createCivilizationCompositionRoot } = require(path.join(process.argv[2], 'galaxy-vnext/civilization/compositionRoot'));
        const targetRename = Number(process.argv[3]);
        const blockMode = process.argv[4];
        const marker = path.join(process.argv[1], 'transition-reached');
        const originalRename = fs.renameSync.bind(fs);
        let ingressRenames = 0;
        function blockAtTransition() {
          fs.writeFileSync(marker, String(ingressRenames));
          while (true) {}
        }
        fs.renameSync = (source, destination) => {
          if (String(destination).endsWith('economic-ingress.json')) {
            ingressRenames += 1;
            if (ingressRenames === targetRename && blockMode === 'before') blockAtTransition();
            const result = originalRename(source, destination);
            if (ingressRenames === targetRename) blockAtTransition();
            return result;
          }
          return originalRename(source, destination);
        };
        const root = createCivilizationCompositionRoot({ dataDir: process.argv[1] });
        const { kernel } = root.initialize();
        const auth = { role: 'operator', sourceKind: 'api', sourceId: 'transition-test', tokenId: 'transition-test', scopes: [] };
        kernel.submitCommand({ commandId: 'transition_empire_a', type: 'empire.create', payload: { empireId: 'transition_a', name: 'A' } }, auth);
        kernel.submitCommand({ commandId: 'transition_empire_b', type: 'empire.create', payload: { empireId: 'transition_b', name: 'B' } }, auth);
        kernel.submitCommand({ commandId: 'transition_trade', type: 'economy.trade', payload: { fromEmpireId: 'transition_a', toEmpireId: 'transition_b', amount: 1 } }, auth);
        root.ingresses.economic.subscribe(() => {
          const count = fs.existsSync(path.join(process.argv[1], 'delivery-count'))
            ? Number(fs.readFileSync(path.join(process.argv[1], 'delivery-count'), 'utf8'))
            : 0;
          fs.writeFileSync(path.join(process.argv[1], 'delivery-count'), String(count + 1));
        }, { id: 'transition-consumer' });
        root.start();
        root.connectIngress('economic').catch((error) => { console.error(error.stack || error); process.exit(2); });
        setInterval(() => {}, 1000);
      `;
      let child;
      try {
        child = spawn(process.execPath, [
          '-e', childScript, dataDir, repoDir, String(transition.rename), transition.block,
        ], { cwd: repoDir, stdio: ['ignore', 'ignore', 'pipe'] });
        let stderr = '';
        child.stderr.on('data', (chunk) => { stderr += chunk.toString(); });
        assert.strictEqual(await waitForFile(markerPath), true,
          `child did not reach ingress transition ${transition.rename}: ${stderr}`);
        const exited = new Promise((resolve) => child.once('exit', (code, signal) => resolve({ code, signal })));
        child.kill('SIGKILL');
        assert.strictEqual((await exited).signal, 'SIGKILL');

        recoverDeadIngressLocks(dataDir);
        const recoveredRoot = createCivilizationCompositionRoot({ dataDir });
        try {
          recoveredRoot.initialize();
          recoveredRoot.ingresses.economic.subscribe(() => {
            const count = fs.existsSync(deliveriesPath) ? Number(fs.readFileSync(deliveriesPath, 'utf8')) : 0;
            fs.writeFileSync(deliveriesPath, String(count + 1));
          }, { id: 'transition-consumer' });
          recoveredRoot.start();
          const connection = await recoveredRoot.connectIngress('economic');
          await recoveredRoot.ingresses.economic.drain();
          const receipt = [...recoveredRoot.ingresses.economic.records.values()]
            .find((record) => record._envelope && record._envelope.type === 'economy.trade');
          assert.ok(receipt, `receipt missing after transition ${transition.rename}`);
          assert.strictEqual(receipt.status, 'processed');
          assert.strictEqual(
            Number(fs.readFileSync(deliveriesPath, 'utf8')),
            transition.expectedDeliveries,
            `unexpected delivery count after transition ${transition.rename}`
          );
          assert.strictEqual(connection.replayResult.status, 'replayed');
          await recoveredRoot.stop();
        } finally {
          await recoveredRoot.stop();
        }
      } finally {
        if (child && child.exitCode === null && child.signalCode === null) {
          child.kill('SIGKILL');
          await new Promise((resolve) => child.once('exit', resolve));
        }
        cleanup(dataDir);
      }
    }
  });

  await check('SIGKILL during an accepted handler leaves a durable receipt recoverable on restart', async () => {
    const dataDir = tempDir('process-crash');
    const markerPath = path.join(dataDir, 'handler-started');
    const repoDir = path.join(__dirname, '..', '..');
    const childScript = `
      const fs = require('fs');
      const path = require('path');
      const { createCivilizationCompositionRoot } = require(path.join(process.argv[2], 'galaxy-vnext/civilization/compositionRoot'));
      const root = createCivilizationCompositionRoot({ dataDir: process.argv[1] });
      const { kernel } = root.initialize();
      const auth = { role: 'operator', sourceKind: 'api', sourceId: 'crash-child', tokenId: 'crash-child', scopes: [] };
      kernel.submitCommand({ commandId: 'crash_from', type: 'empire.create', payload: { empireId: 'crash_from', name: 'from' } }, auth);
      kernel.submitCommand({ commandId: 'crash_to', type: 'empire.create', payload: { empireId: 'crash_to', name: 'to' } }, auth);
      kernel.submitCommand({ commandId: 'crash_trade', type: 'economy.trade', payload: { fromEmpireId: 'crash_from', toEmpireId: 'crash_to', amount: 1 } }, auth);
      root.ingresses.economic.subscribe(() => {
        fs.writeFileSync(path.join(process.argv[1], 'handler-started'), 'started');
        return new Promise(() => {});
      }, { id: 'crash-consumer' });
      root.start();
      root.connectIngress('economic').catch((error) => { console.error(error.stack || error); process.exit(2); });
      setInterval(() => {}, 1000);
    `;
    let child;
    try {
      child = spawn(process.execPath, ['-e', childScript, dataDir, repoDir], {
        cwd: repoDir,
        stdio: ['ignore', 'ignore', 'pipe'],
      });
      let stderr = '';
      child.stderr.on('data', (chunk) => { stderr += chunk.toString(); });
      assert.strictEqual(await waitForFile(markerPath), true, `child did not reach handler: ${stderr}`);
      const exit = new Promise((resolve) => child.once('exit', (code, signal) => resolve({ code, signal })));
      child.kill('SIGKILL');
      const terminated = await exit;
      assert.strictEqual(terminated.signal, 'SIGKILL');

      recoverDeadIngressLocks(dataDir);
      const root = createCivilizationCompositionRoot({ dataDir });
      try {
        root.initialize();
        let recoveredDeliveries = 0;
        root.ingresses.economic.subscribe(() => { recoveredDeliveries += 1; }, { id: 'crash-consumer' });
        root.start();
        await root.connectIngress('economic');
        const record = [...root.ingresses.economic.records.values()]
          .find((item) => item.source && item._envelope && item._envelope.type === 'economy.trade');
        assert.ok(record);
        assert.strictEqual(record.status, 'processed');
        assert.strictEqual(recoveredDeliveries, 1);
        await root.stop();
      } finally {
        await root.stop();
      }
    } finally {
      if (child && child.exitCode === null && child.signalCode === null) {
        child.kill('SIGKILL');
        await new Promise((resolve) => child.once('exit', resolve));
      }
      cleanup(dataDir);
    }
  });

  await check('same eventId with changed fingerprint is rejected and cannot alter committed replay', async () => {
    const { root, services, dataDir } = createRoot('fingerprint-conflict');
    try {
      const event = createTrade(services.kernel, 'fingerprint_conflict');
      root.ingresses.economic.subscribe(() => {});
      root.start();
      await root.connectIngress('economic');
      await root.ingresses.economic.drain();
      await root.ingresses.economic.drain();
      const changed = { ...event, payload: { ...event.payload, amount: 999 } };
      delete changed.eventCanonicalHash;
      changed.eventCanonicalHash = hashObject(changed);
      assert.strictEqual(changed.eventId, event.eventId);
      await assert.rejects(root.eventBus.publish(changed), { code: 'event.id_conflict' });
      assert.strictEqual(root.ingresses.economic.getReceipt(event.eventId).fingerprint,
        hashObject({ contractVersion: 1, event }));
      await root.stop();
      const restarted = createCivilizationCompositionRoot({ dataDir });
      try {
        restarted.initialize();
        restarted.start();
        await assert.rejects(restarted.kernelEventAdapter.forwardCommitted(changed), {
          code: 'event.not_committed',
        });
        await restarted.stop();
      } finally {
        await restarted.stop();
      }
    } finally {
      cleanup(dataDir);
    }
  });

  await check('economic ingress receives committed kernel trade only through adapter and bus', async () => {
    const { root, services, dataDir } = createRoot('economic-e2e');
    try {
      const event = createTrade(services.kernel, 'economic_e2e');
      const received = [];
      root.ingresses.economic.subscribe((item) => received.push(item.eventId));
      root.start();
      await root.connectIngress('economic');
      await root.ingresses.economic.drain();
      assert.deepStrictEqual(received, [event.eventId]);
      assert.strictEqual(root.ingresses.economic.getReceipt(event.eventId).status, 'processed');
      assert.strictEqual(root.ingresses.technology.getReceipt(event.eventId), null);
      await root.stop();
    } finally {
      cleanup(dataDir);
    }
  });

  await check('technology ingress receives committed research without touching economic ingress', async () => {
    const { root, services, dataDir } = createRoot('technology-e2e');
    try {
      const event = createResearch(services.kernel, 'technology_e2e');
      const received = [];
      root.ingresses.technology.subscribe((item) => received.push(item.eventId));
      root.start();
      await root.connectIngress('technology');
      await root.ingresses.technology.drain();
      assert.deepStrictEqual(received, [event.eventId]);
      assert.strictEqual(root.ingresses.technology.getReceipt(event.eventId).status, 'processed');
      assert.strictEqual(root.ingresses.economic.getReceipt(event.eventId), null);
      await root.stop();
    } finally {
      cleanup(dataDir);
    }
  });

  await check('ingress cannot mutate WorldState and no autonomous routes are activated', async () => {
    const { root, services, dataDir } = createRoot('worldstate-isolation');
    try {
      const event = createTrade(services.kernel, 'worldstate_isolation');
      const before = computeDomainStateHash(services.kernel.getState());
      root.ingresses.economic.subscribe(() => {});
      root.start();
      await root.connectIngress('economic');
      await root.ingresses.economic.drain();
      assert.strictEqual(root.ingresses.economic.getReceipt(event.eventId).status, 'processed');
      assert.strictEqual(computeDomainStateHash(services.kernel.getState()), before);
      assert.strictEqual(root.health().autonomousCyclesEnabled, false);
      assert.strictEqual(root.health().downstreamEventRoutes.technologyIntelligence, false);
      assert.strictEqual(root.health().realPaymentsEnabled, false);
      await root.stop();
    } finally {
      cleanup(dataDir);
    }
  });

  await check('empty downstream handler set cannot be connected or reported as processing', async () => {
    const { root, dataDir } = createRoot('no-handlers');
    try {
      root.start();
      await assert.rejects(root.connectIngress('economic'), /at least one explicit downstream handler/);
      assert.strictEqual(root.ingresses.economic.stats().accepted, 0);
      await root.stop();
    } finally {
      cleanup(dataDir);
    }
  });

  await check('journal replay reports retained-window compaction limitation', async () => {
    const { root, services, dataDir } = createRoot('replay-window');
    try {
      root.start();
      root.ingresses.economic.subscribe(() => {});
      const disposer = await root.connectIngress('economic');
      assert.ok(['replayed', 'incomplete'].includes(disposer.replayResult.status));
      assert.ok(Number.isSafeInteger(disposer.replayResult.firstRetainedSeq));
      assert.strictEqual(typeof disposer.replayResult.gapBeforeRetainedWindow, 'boolean');
      await root.stop();
    } finally {
      cleanup(dataDir);
    }
  });

  await check('replay stops at the first rejected handoff and exposes recovery-required health', async () => {
    const { root, services, dataDir } = createRoot('replay-rejected-handoff');
    try {
      const first = createTrade(services.kernel, 'replay_reject_first');
      const second = createTrade(services.kernel, 'replay_reject_second');
      let calls = 0;
      root.ingresses.economic.subscribe(() => { calls += 1; });
      root.start();
      const publishFromKernel = root.eventBus.publishFromKernel.bind(root.eventBus);
      let rejectOnce = true;
      root.eventBus.publishFromKernel = (event, token, options) => {
        if (rejectOnce && event.eventId === first.eventId) {
          rejectOnce = false;
          const error = new Error('injected durable handoff failure');
          error.code = 'test.handoff_failure';
          return Promise.reject(error);
        }
        return publishFromKernel(event, token, options);
      };
      await root.connectIngress('economic');
      assert.strictEqual(root.lastIngressReplay.status, 'incomplete');
      assert.strictEqual(root.lastIngressReplay.gapAfterSeq, first.seq - 1);
      assert.strictEqual(root.ingresses.economic.getReceipt(first.eventId), null);
      assert.strictEqual(root.ingresses.economic.getReceipt(second.eventId), null);
      assert.strictEqual(calls, 0);
      assert.strictEqual(root.health().replayRecoveryRequired, true);
      await root.stop();
    } finally {
      cleanup(dataDir);
    }
  });

  await check('quiescent backup requires explicit operator confirmation', async () => {
    const dataDir = tempDir('quiescent-confirmation');
    const backup = new BackupManager(dataDir);
    try {
      assert.throws(() => backup.createQuiescent('no-confirmation'), {
        code: 'backup.quiescence_confirmation_required',
      });
      assert.deepStrictEqual(backup.list(), []);
    } finally {
      cleanup(dataDir);
    }
  });

  await check('quiescent backup refuses active Kernel and ingress writers without publishing', async () => {
    const { root, dataDir } = createRoot('quiescent-active');
    const backup = new BackupManager(dataDir);
    try {
      assert.throws(() => backup.createQuiescent('active', { confirmAllWritersStopped: true }), {
        code: 'backup.writer_present',
      });
      assert.deepStrictEqual(backup.list(), []);
      assert.strictEqual(fs.existsSync(path.join(dataDir, 'galaxy.backup.capture.lock')), false);
    } finally {
      await root.stop();
      cleanup(dataDir);
    }
  });

  await check('quiescent backup succeeds after local writers stop and records attestation', async () => {
    const { root, services, dataDir } = createRoot('quiescent-success');
    const backup = new BackupManager(dataDir);
    try {
      createTrade(services.kernel, 'quiescent_success');
      root.ingresses.economic.subscribe(() => {}, { id: 'quiescent-consumer' });
      root.start();
      await root.connectIngress('economic');
      await root.ingresses.economic.drain();
      await root.stop();
      const created = backup.createQuiescent('offline', { confirmAllWritersStopped: true });
      assert.strictEqual(created.manifest.schemaVersion, 1);
      assert.strictEqual(created.manifest.ingressConsistency.captureMode, 'operator-attested-quiescent');
      assert.deepStrictEqual(created.manifest.ingressConsistency.quiescenceAttestation, {
        allWritersStopped: true,
        assertedByOperator: true,
        attestedAt: created.manifest.ingressConsistency.quiescenceAttestation.attestedAt,
      });
      assert.strictEqual(created.manifest.ingressConsistency.pointInTimeCoordinated, false);
      assert.strictEqual(created.manifest.ingressConsistency.replayReconciliationRequired, true);
      assert.ok(created.files.includes('kernel/snapshot.json'));
      assert.ok(created.files.includes('ingress/economic-ingress.json'));
      assert.strictEqual(backup.verifyBackup(created.dir).ok, true);
      assert.strictEqual(fs.existsSync(path.join(dataDir, 'galaxy.backup.capture.lock')), false);
    } finally {
      await root.stop();
      cleanup(dataDir);
    }
  });

  await check('new cross-process Kernel and ingress writers are blocked while capture gate is held', async () => {
    const dataDir = tempDir('quiescent-writer-gate');
    const repoDir = path.join(__dirname, '..', '..');
    let writerResult;
    const backup = new BackupManager(dataDir, {
      faultHook(stage) {
        if (stage !== 'backup.before_manifest') return;
        const childScript = `
          const path = require('path');
          const { SimulationKernel } = require(path.join(process.argv[2], 'galaxy-vnext/kernel'));
          const { SubsystemIngress } = require(path.join(process.argv[2], 'galaxy-vnext/civilization/ingress/subsystemIngress'));
          let kernelBlocked = false, ingressBlocked = false;
          try { new SimulationKernel({ dataDir: path.join(process.argv[1], 'kernel') }).init(); }
          catch (error) { kernelBlocked = error.code === 'kernel.backup_capture_in_progress'; }
          try { new SubsystemIngress({ domain: 'economic', allowedEventTypes: ['economy.trade'], dataDir: path.join(process.argv[1], 'ingress') }); }
          catch (error) { ingressBlocked = error.code === 'ingress.backup_capture_in_progress'; }
          process.exit(kernelBlocked && ingressBlocked ? 0 : 1);
        `;
        writerResult = spawnSync(process.execPath, ['-e', childScript, dataDir, repoDir], {
          cwd: repoDir, encoding: 'utf8',
        });
      },
    });
    try {
      const created = backup.createQuiescent('gate-test', { confirmAllWritersStopped: true });
      assert.strictEqual(writerResult.status, 0, writerResult.stderr);
      assert.strictEqual(backup.verifyBackup(created.dir).ok, true);
    } finally {
      cleanup(dataDir);
    }
  });

  await check('quiescent backup fails closed on stale ingress lock or writer claim', async () => {
    const dataDir = tempDir('quiescent-stale-coordination');
    const ingressDir = path.join(dataDir, 'ingress');
    const backup = new BackupManager(dataDir);
    try {
      fs.mkdirSync(ingressDir, { recursive: true });
      for (const name of ['economic-ingress.lock', 'economic-ingress.writer-stale.claim']) {
        const filePath = path.join(ingressDir, name);
        fs.writeFileSync(filePath, 'stale');
        assert.throws(() => backup.createQuiescent('stale', { confirmAllWritersStopped: true }), {
          code: 'backup.writer_present',
        });
        assert.strictEqual(fs.existsSync(filePath), true, 'capture must not clear stale coordination files');
        assert.deepStrictEqual(backup.list(), []);
        fs.unlinkSync(filePath);
      }
    } finally {
      cleanup(dataDir);
    }
  });

  await check('quiescent capture gate initialization failure removes only its own gate', async () => {
    const dataDir = tempDir('quiescent-gate-fstat-failure');
    const gatePath = path.join(dataDir, 'galaxy.backup.capture.lock');
    const backup = new BackupManager(dataDir);
    const originalOpenSync = fs.openSync;
    const originalFstatSync = fs.fstatSync;
    const expectedError = new Error('injected capture gate fstat failure');
    let gateFd;
    let gateFstatCalls = 0;
    try {
      fs.openSync = (filePath, ...args) => {
        const fd = originalOpenSync.call(fs, filePath, ...args);
        if (String(filePath) === gatePath) gateFd = fd;
        return fd;
      };
      fs.fstatSync = (fd) => {
        if (fd === gateFd) {
          gateFstatCalls += 1;
          if (gateFstatCalls === 1) throw expectedError;
        }
        return originalFstatSync.call(fs, fd);
      };
      assert.throws(
        () => backup.createQuiescent('fstat-failure', { confirmAllWritersStopped: true }),
        error => error.code === 'backup.capture_gate_failed'
      );
      assert.strictEqual(gateFstatCalls, 2);
      assert.strictEqual(fs.existsSync(gatePath), false);
      assert.deepStrictEqual(backup.list(), []);
    } finally {
      fs.openSync = originalOpenSync;
      fs.fstatSync = originalFstatSync;
      cleanup(dataDir);
    }
  });

  await check('legacy backup manifests without ingress consistency require explicit replay reconciliation', async () => {
    const sourceDir = tempDir('legacy-consistency-source');
    const targetDir = tempDir('legacy-consistency-target');
    cleanup(sourceDir);
    cleanup(targetDir);
    fs.mkdirSync(sourceDir, { recursive: true });
    fs.mkdirSync(targetDir, { recursive: true });
    const markerPath = path.join(targetDir, 'preserve-on-refusal.txt');
    fs.writeFileSync(markerPath, 'target remains untouched');
    const backup = new BackupManager(sourceDir).create('legacy-manifest');
    const manifestPath = path.join(backup.dir, 'manifest.json');
    const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
    delete manifest.ingressConsistency;
    fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2));
    try {
      assert.strictEqual(new BackupManager(sourceDir).verifyBackup(backup.dir).ok, true);
      assert.throws(
        () => new BackupManager(sourceDir).restoreFrom(backup.dir, targetDir),
        error => error.code === 'backup.replay_reconciliation_required'
      );
      assert.strictEqual(fs.readFileSync(markerPath, 'utf8'), 'target remains untouched');
      const restored = new BackupManager(sourceDir).restoreFrom(backup.dir, targetDir, {
        allowReplayReconciliation: true,
      });
      assert.strictEqual(restored.replayReconciliationRequired, true);
      assert.strictEqual(fs.readFileSync(markerPath, 'utf8'), 'target remains untouched');
    } finally {
      cleanup(targetDir);
      cleanup(sourceDir);
    }
  });

  await check('capture and restore fences refuse to overlap in either admission order', async () => {
    const sourceDir = tempDir('capture-restore-source');
    const targetDir = tempDir('capture-restore-target');
    cleanup(sourceDir);
    cleanup(targetDir);
    fs.mkdirSync(sourceDir, { recursive: true });
    fs.mkdirSync(targetDir, { recursive: true });
    const sourceBackup = new BackupManager(sourceDir).create('restore-source');
    let restoreRefusedByCapture = false;
    let captureRefusedByRestore = false;
    try {
      const captureBackup = new BackupManager(targetDir, {
        faultHook(stage) {
          if (stage !== 'backup.before_manifest') return;
          try {
            new BackupManager(targetDir).restoreFrom(sourceBackup.dir, targetDir, {
              allowReplayReconciliation: true,
            });
          } catch (error) {
            restoreRefusedByCapture = error.code === 'backup.capture_in_progress';
          }
        },
      });
      const captured = captureBackup.createQuiescent('fence-capture', {
        confirmAllWritersStopped: true,
      });
      assert.strictEqual(restoreRefusedByCapture, true);
      assert.strictEqual(captureBackup.verifyBackup(captured.dir).ok, true);

      const restoreBackup = new BackupManager(sourceDir, {
        faultHook(stage) {
          if (stage !== 'restore.after_fence') return;
          try {
            new BackupManager(targetDir).createQuiescent('fence-restore', {
              confirmAllWritersStopped: true,
            });
          } catch (error) {
            captureRefusedByRestore = error.code === 'backup.restore_in_progress';
          }
        },
      });
        restoreBackup.restoreFrom(sourceBackup.dir, targetDir, {
          allowReplayReconciliation: true,
        });
      assert.strictEqual(captureRefusedByRestore, true);
      assert.strictEqual(fs.existsSync(path.join(targetDir, 'galaxy.restore.lock')), false);
      assert.strictEqual(fs.existsSync(path.join(targetDir, 'galaxy.backup.capture.lock')), false);
    } finally {
      cleanup(targetDir);
      cleanup(sourceDir);
    }
  });

  await check('restore fails closed when an ingress writer claim exists', async () => {
    const sourceDir = tempDir('restore-claim-source');
    const targetDir = tempDir('restore-claim-target');
    cleanup(sourceDir);
    cleanup(targetDir);
    fs.mkdirSync(sourceDir, { recursive: true });
    fs.mkdirSync(path.join(targetDir, 'ingress'), { recursive: true });
    const originalSnapshot = JSON.stringify({ keep: 'target' });
    fs.writeFileSync(path.join(targetDir, 'snapshot.json'), originalSnapshot);
    const claimPath = path.join(targetDir, 'ingress', 'economic-ingress.writer-paused.claim');
    fs.writeFileSync(claimPath, 'paused writer claim');
    const sourceBackup = new BackupManager(sourceDir).create('restore-claim-source');
    try {
      assert.throws(
        () => new BackupManager(sourceDir).restoreFrom(sourceBackup.dir, targetDir, {
          allowReplayReconciliation: true,
        }),
        error => error.code === 'backup.target_locked'
      );
      assert.strictEqual(fs.readFileSync(path.join(targetDir, 'snapshot.json'), 'utf8'), originalSnapshot);
      assert.strictEqual(fs.existsSync(claimPath), true);
      assert.strictEqual(fs.existsSync(path.join(targetDir, 'galaxy.restore.lock')), false);
    } finally {
      cleanup(targetDir);
      cleanup(sourceDir);
    }
  });

  console.log(`\nPhase 7.3-R Trusted Ingress and Shutdown: ${passed}/${total} passed`);
}

main().catch((error) => {
  console.error(error.stack || error);
  process.exitCode = 1;
});

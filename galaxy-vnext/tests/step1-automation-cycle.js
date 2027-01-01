'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { createPersistentTaskLedger } = require('../agents/engineering/persistentTaskLedger');
const { createCheckpointManager } = require('../agents/engineering/checkpointManager');
const { createWorkspaceManager } = require('../agents/engineering/workspaceManager');
const { createIntegrationManager } = require('../agents/engineering/integrationManager');
const { createStep1AutomationCycle } = require('../agents/engineering/step1AutomationCycle');
const {
  createFixtureSource,
  createStep1TaskInputs,
  createDeterministicWorkerAdapter,
  createMockDisclosure,
} = require('./step1-cycle-fixture');

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'galaxy-step1-cycle-'));
const sourceRoot = path.join(root, 'source');
const callLogPath = path.join(root, 'worker-calls.jsonl');

function pathsFor(suite) {
  const base = path.join(root, suite);
  return {
    stateRoot: path.join(base, 'state'),
    workspaceRoot: path.join(base, 'workspaces'),
    evidenceDirectory: path.join(base, 'evidence'),
  };
}

function openCycle(suite, options = {}) {
  const paths = pathsFor(suite);
  const ledger = createPersistentTaskLedger(path.join(paths.stateRoot, 'tasks.json'));
  const checkpoints = createCheckpointManager(path.join(paths.stateRoot, 'checkpoints'));
  const workspaceManager = createWorkspaceManager(sourceRoot, paths.workspaceRoot);
  const integrationManager = createIntegrationManager(
    sourceRoot, path.join(paths.stateRoot, 'integration-backups'), { workspaceManager },
  );
  const workerAdapter = createDeterministicWorkerAdapter({
    workspaceManager, ledger, callLogPath,
  });
  const cycle = createStep1AutomationCycle({
    sourceRoot,
    stateRoot: paths.stateRoot,
    workspaceRoot: paths.workspaceRoot,
    ledger,
    checkpoints,
    workspaceManager,
    integrationManager,
    workerAdapter,
    evidenceDirectory: paths.evidenceDirectory,
    maxFixAttempts: 2,
    stopAfterStage: options.stopAfterStage,
    mockUsed: createMockDisclosure(),
  });
  return {
    cycle, ledger, checkpoints, workspaceManager, integrationManager, workerAdapter,
    async close() {
      await cycle.close();
      try { integrationManager.close(); } catch (_) {}
      try { workspaceManager.close(); } catch (_) {}
      try { ledger.close(); } catch (_) {}
    },
  };
}

function readCallLog() {
  if (!fs.existsSync(callLogPath)) return [];
  return fs.readFileSync(callLogPath, 'utf8').trim().split('\n').filter(Boolean).map((line) => JSON.parse(line));
}

async function main() {
  createFixtureSource(sourceRoot);
  const tasks = createStep1TaskInputs();

  const mainCycle = openCycle('main');
  try {
    // Stage 4.4 fail-closed critical stop: no execution, no ledger admission.
    const critical = await mainCycle.cycle.processTask(tasks.critical);
    assert.equal(critical.status, 'STOPPED_CRITICAL');
    assert.equal(critical.criticalDecision.classification, 'critical');
    assert.equal(critical.criticalDecision.action, 'STOP');
    assert.equal(critical.criticalDecision.reason, 'GOVERNANCE_AUTHORITY_NOT_ESTABLISHED');
    assert.equal(critical.criticalDecision.governanceRequired, true);
    assert.equal(critical.dispatched, false);
    assert.equal(mainCycle.ledger.get(tasks.critical.taskId), null);
    assert.equal(mainCycle.cycle.snapshot().dispatcherTrace.length, 0);

    // Stage 4.1 ordinary task: execution -> automatic real focused verification -> completed.
    const passed = await mainCycle.cycle.processTask(tasks.pass);
    assert.equal(passed.status, 'COMPLETED');
    assert.equal(passed.verification.status, 'PASSED');
    assert.equal(passed.verification.testOutput.passed, true);
    assert.equal(passed.verification.testOutput.exitCode, 0);
    assert.ok(passed.verification.testOutput.assertions >= 2);
    assert.ok(passed.verification.selectedTests.length >= 1);
    assert.equal(passed.verification.selectedTests[0].path, 'tests/calc.test.js');
    assert.ok(passed.verification.selectedTests[0].selectionReason.length > 0);
    assert.equal(passed.verification.mockUsed.verificationMocked, false);
    assert.ok(passed.record.sessionBinding.sessionId);
    // Focused cycle completion does not bypass the unchanged approved gate.
    assert.equal(mainCycle.ledger.get(tasks.pass.taskId).status, 'FAILED');
    assert.equal(mainCycle.ledger.get(tasks.pass.taskId).failureInfo.code,
      'verification.approved_suite_not_established');

    // Stage 4.2 automatic fix loop that succeeds after a failed first fix attempt.
    const fixed = await mainCycle.cycle.processTask(tasks.fix);
    assert.equal(fixed.status, 'COMPLETED_AFTER_FIX');
    assert.equal(fixed.verification.status, 'FAILED');
    assert.equal(fixed.fixLoop.originalTaskId, tasks.fix.taskId);
    assert.equal(fixed.fixLoop.failedTests[0].path, 'tests/calc.test.js');
    assert.equal(fixed.fixLoop.fixTaskId, `${tasks.fix.taskId}-fix-1`);
    assert.equal(fixed.fixLoop.fixAttempts, 2);
    assert.equal(fixed.fixLoop.finalStatus, 'passed');
    assert.equal(fixed.fixLoop.retestOutput.passed, true);
    assert.equal(fixed.fixLoop.evidencePath, mainCycle.cycle.evidencePaths.fixLoop);
    assert.ok(mainCycle.ledger.get(fixed.fixLoop.fixTaskId));
    assert.equal(mainCycle.ledger.get(fixed.fixLoop.fixTaskId).history
      .some((event) => event.to === 'RUNNING'), true);

    // Stage 4.2 bounded stop on repeated failure.
    const stopped = await mainCycle.cycle.processTask(tasks.fixStop);
    assert.equal(stopped.status, 'STOPPED_FIX_LOOP');
    assert.equal(stopped.fixLoop.finalStatus, 'stopped');
    assert.equal(stopped.fixLoop.stopReason, 'repeated_failure_after_max_fix_attempts');
    assert.equal(stopped.fixLoop.fixAttempts, 2);
    assert.equal(stopped.fixLoop.retestOutput.passed, false);

    // Stage 4.5 research route through Architect with local repository analyzer facts.
    const research = await mainCycle.cycle.processTask(tasks.research);
    assert.equal(research.status, 'COMPLETED');
    assert.equal(research.dispatch.agent, 'Architect');
    assert.equal(research.analysis.analysisStatus, 'COMPLETED');
    assert.ok(research.analysis.files.some((entry) => entry.path === 'src/calc.js'));

    // Stage 4.5 direct test task route through tester with a real child test.
    const directTest = await mainCycle.cycle.processTask(tasks.directTest);
    assert.equal(directTest.status, 'COMPLETED');
    assert.equal(directTest.dispatch.agent, 'tester');
    assert.equal(directTest.verification.status, 'PASSED');
    assert.equal(directTest.verification.testOutput.assertions, 1);
  } finally {
    await mainCycle.close();
  }

  // Stage 4.3 persistent runtime: pause after verification, close, restart, continue.
  const pausedCycle = openCycle('persistent', { stopAfterStage: 'verification' });
  let paused;
  let sessionBindingBefore;
  let ledgerSessionBefore;
  let checkpointSessionBefore;
  let checkpointId;
  try {
    paused = await pausedCycle.cycle.processTask(tasks.persistent);
    assert.equal(paused.status, 'PAUSED_STAGE');
    assert.equal(paused.verification.testOutput.passed, true);
    sessionBindingBefore = paused.record.sessionBinding;
    assert.ok(sessionBindingBefore.sessionId);
    const ledgerTask = pausedCycle.ledger.get(tasks.persistent.taskId);
    const checkpoint = pausedCycle.checkpoints.get(tasks.persistent.taskId);
    ledgerSessionBefore = ledgerTask.workerAttempt.sessionId;
    checkpointSessionBefore = checkpoint.sessionId;
    checkpointId = ledgerTask.checkpointRef;
    assert.equal(sessionBindingBefore.sessionId, ledgerSessionBefore);
    assert.equal(sessionBindingBefore.sessionId, checkpointSessionBefore);
    assert.equal(paused.record.checkpointRef, ledgerTask.checkpointRef);
    assert.ok(checkpointId);
  } finally {
    await pausedCycle.close();
  }
  assert.equal(readCallLog().filter((call) => call.taskId === tasks.persistent.taskId).length, 1);

  const resumedCycle = openCycle('persistent', { stopAfterStage: 'verification' });
  try {
    const resumed = await resumedCycle.cycle.processTask(tasks.persistent);
    assert.equal(resumed.status, 'COMPLETED');
    assert.equal(resumed.resumed, true);
    assert.equal(resumed.verification.testOutput.passed, true);
    assert.equal(resumed.record.ledgerStatus, 'FAILED');
    assert.deepEqual(resumed.record.sessionBinding, sessionBindingBefore);
    assert.ok(resumed.record.stages.some((stage) => stage.stage === 'resumed_from_persistent_memory'));
    const persistedLedger = resumedCycle.ledger.get(tasks.persistent.taskId);
    assert.equal(persistedLedger.workerAttempt.sessionId, ledgerSessionBefore);
    assert.equal(persistedLedger.attemptCount, 1);
    assert.equal(resumedCycle.checkpoints.get(tasks.persistent.taskId).sessionId, checkpointSessionBefore);
    assert.equal(resumedCycle.cycle.snapshot().dispatcherTrace.length, 2);
  } finally {
    await resumedCycle.close();
  }
  assert.equal(readCallLog().filter((call) => call.taskId === tasks.persistent.taskId).length, 1);

  const skippedCycle = openCycle('persistent');
  try {
    const skipped = await skippedCycle.cycle.processTask(tasks.persistent);
    assert.equal(skipped.skipped, true);
    assert.equal(skipped.status, 'COMPLETED');
    assert.equal(skipped.record.skippedOnResume, true);
    assert.ok(skipped.record.stages.some((stage) => stage.stage === 'idempotent_skip'));
    assert.equal(skipped.record.sessionBinding.sessionId, sessionBindingBefore.sessionId);
    assert.equal(skippedCycle.ledger.get(tasks.persistent.taskId).attemptCount, 1);
    assert.equal(skippedCycle.ledger.get(tasks.persistent.taskId).workerAttempt.sessionId, ledgerSessionBefore);
    assert.equal(skippedCycle.cycle.snapshot().dispatcherTrace.length, 2);
  } finally {
    await skippedCycle.close();
  }
  assert.equal(readCallLog().filter((call) => call.taskId === tasks.persistent.taskId).length, 1);

  console.log('step1 automation cycle: ok (verification, fix loop, bounded stop, recovery, skip, critical, dispatcher)');
}

main().catch((error) => {
  console.error(error.stack || error.message);
  process.exitCode = 1;
}).finally(() => {
  fs.rmSync(root, { recursive: true, force: true });
});

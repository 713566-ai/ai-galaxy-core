'use strict';

// Step 1 execution-cycle evidence runner. It executes real tasks through the
// Step 1 cycle, runs real child-process focused tests, performs a three-process
// persistent recovery test, writes immutable evidence into a staging directory,
// then publishes once into evidence/step1-automation/ with manifest + sha256.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const { createPersistentTaskLedger } = require('../agents/engineering/persistentTaskLedger');
const { createCheckpointManager } = require('../agents/engineering/checkpointManager');
const { createWorkspaceManager } = require('../agents/engineering/workspaceManager');
const { createIntegrationManager } = require('../agents/engineering/integrationManager');
const { createStep1AutomationCycle } = require('../agents/engineering/step1AutomationCycle');
const { writeEvidenceJson, fileSha256, sha256 } = require('../agents/engineering/step1Evidence');
const {
  createFixtureSource,
  createStep1TaskInputs,
  createDeterministicWorkerAdapter,
  createMockDisclosure,
} = require('./step1-cycle-fixture');

const repoRoot = path.resolve(__dirname, '..');
const finalEvidenceDirectory = path.join(repoRoot, 'evidence', 'step1-automation');
const stagingDirectory = fs.mkdtempSync(path.join(os.tmpdir(), 'galaxy-step1-evidence-staging-'));
const runRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'galaxy-step1-evidence-run-'));
const runStartedAt = new Date().toISOString();
const mockUsed = createMockDisclosure();

const artifactFiles = {
  verification: 'verification-in-cycle-evidence.json',
  fixLoop: 'fix-loop-evidence.json',
  persistentCycle: 'persistent-cycle-evidence.json',
  criticalChange: 'critical-change-control-evidence.json',
  dispatcher: 'agent-dispatcher-evidence.json',
};
const manifestFile = 'step1-automation-manifest.json';
const manifestChecksumFile = 'step1-automation-manifest.sha256';
const evidenceChecksumFile = 'step1-automation-evidence.sha256';

function sourceDataSummary(taskIds, extra = {}) {
  return {
    fixture: 'deterministic local fixture repository with src/calc.js and real node:assert tests',
    taskIds,
    ...extra,
  };
}

function metadataFor(purpose, relatedSourceFiles, sourceData, evidentiaryStatus) {
  return {
    purpose,
    date: new Date().toISOString(),
    sourceData,
    relatedSourceFiles,
    evidentiaryStatus: evidentiaryStatus ||
      'VERIFIED_BY_LOCAL_FOCUSED_EXECUTION_WITH_DISCLOSED_TEST_WORKER',
    mockUsed,
  };
}

function summarizeTask(task) {
  if (!task) return null;
  return {
    taskId: task.taskId,
    status: task.status,
    attemptCount: task.attemptCount,
    checkpointRef: task.checkpointRef,
    assignedAgent: task.assignedAgent,
    failureInfo: task.failureInfo,
    workerAttempt: task.workerAttempt,
    history: task.history.slice(-12),
  };
}

function compactVerification(report) {
  if (!report) return null;
  return {
    status: report.status,
    taskId: report.taskId,
    selectedTests: report.selectedTests,
    failedTests: report.failedTests,
    testOutput: report.testOutput,
    evidencePath: report.evidencePath,
    mockUsed: report.mockUsed,
    limitations: report.limitations,
  };
}

function openMainCycle(sourceRoot, stateRoot, workspaceRoot, callLogPath) {
  const ledger = createPersistentTaskLedger(path.join(stateRoot, 'tasks.json'));
  const checkpoints = createCheckpointManager(path.join(stateRoot, 'checkpoints'));
  const workspaceManager = createWorkspaceManager(sourceRoot, workspaceRoot);
  const integrationManager = createIntegrationManager(
    sourceRoot, path.join(stateRoot, 'integration-backups'), { workspaceManager },
  );
  const workerAdapter = createDeterministicWorkerAdapter({
    workspaceManager, ledger, callLogPath,
  });
  const cycle = createStep1AutomationCycle({
    sourceRoot,
    stateRoot,
    workspaceRoot,
    ledger,
    checkpoints,
    workspaceManager,
    integrationManager,
    workerAdapter,
    evidenceDirectory: finalEvidenceDirectory,
    maxFixAttempts: 2,
    mockUsed,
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

function runPersistentChild(config, phase, stopAfterStage) {
  const payload = { ...config, phase };
  if (stopAfterStage) payload.stopAfterStage = stopAfterStage;
  const child = spawnSync(
    process.execPath,
    [path.join(__dirname, 'step1-persistent-child.js'), JSON.stringify(payload)],
    { cwd: repoRoot, encoding: 'utf8', timeout: 60000, maxBuffer: 2 * 1024 * 1024 },
  );
  if (child.status !== 0) {
    throw new Error(`persistent child phase ${phase} failed: ${child.stderr || child.stdout}`);
  }
  const lines = child.stdout.trim().split('\n').filter(Boolean);
  return JSON.parse(lines.at(-1));
}

function runFocusedRepositoryTest(relativePath) {
  const counterDirectory = fs.mkdtempSync(path.join(os.tmpdir(), 'galaxy-step1-repo-count-'));
  const counterFile = path.join(counterDirectory, 'counts.json');
  const started = Date.now();
  const child = spawnSync(
    process.execPath,
    ['-r', path.join(repoRoot, 'agents', 'engineering', 'assertionCounterHook.js'),
      path.join(repoRoot, relativePath)],
    {
      cwd: repoRoot,
      encoding: 'utf8',
      timeout: 120000,
      maxBuffer: 2 * 1024 * 1024,
      env: { ...process.env, STEP1_ASSERTION_COUNT_FILE: counterFile },
    },
  );
  let assertionData = null;
  try {
    if (fs.existsSync(counterFile)) assertionData = JSON.parse(fs.readFileSync(counterFile, 'utf8'));
  } catch (_) { assertionData = null; }
  try { fs.rmSync(counterDirectory, { recursive: true, force: true }); } catch (_) {}
  return {
    path: relativePath,
    passed: child.status === 0,
    exitCode: child.status,
    assertions: assertionData && Number.isFinite(assertionData.totalAssertionCalls)
      ? assertionData.totalAssertionCalls : null,
    durationMs: Date.now() - started,
    stdoutTail: String(child.stdout || '').trim().split('\n').slice(-3).join('\n'),
    stderrTail: String(child.stderr || '').trim().slice(-2000),
  };
}

async function main() {
  const ownPublishFiles = [
    ...Object.values(artifactFiles), manifestFile, manifestChecksumFile, evidenceChecksumFile,
  ];
  const preexistingEvidenceFiles = fs.existsSync(finalEvidenceDirectory)
    ? fs.readdirSync(finalEvidenceDirectory).sort() : [];
  for (const fileName of ownPublishFiles) {
    if (preexistingEvidenceFiles.includes(fileName)) {
      throw new Error(`refusing to overwrite existing evidence file: ${path.join(finalEvidenceDirectory, fileName)}`);
    }
  }
  const sourceRoot = path.join(runRoot, 'source');
  const stateRoot = path.join(runRoot, 'main', 'state');
  const workspaceRoot = path.join(runRoot, 'main', 'workspaces');
  const workerCallLogPath = path.join(runRoot, 'main', 'worker-calls.jsonl');
  createFixtureSource(sourceRoot);
  const tasks = createStep1TaskInputs();

  const written = {};
  let passedResult;
  let fixedResult;
  let stoppedResult;
  let researchResult;
  let directTestResult;
  let criticalResult;
  let criticalExamples;
  let ordinaryExamples;
  let criticalTraceAfter;
  let dispatcherSnapshot;

  const mainCycle = openMainCycle(sourceRoot, stateRoot, workspaceRoot, workerCallLogPath);
  try {
    criticalResult = await mainCycle.cycle.processTask(tasks.critical);
    criticalTraceAfter = mainCycle.cycle.snapshot().dispatcherTrace.length;
    assert.equal(criticalResult.status, 'STOPPED_CRITICAL');
    assert.equal(mainCycle.ledger.get(tasks.critical.taskId), null);
    assert.equal(criticalTraceAfter, 0);

    passedResult = await mainCycle.cycle.processTask(tasks.pass);
    assert.equal(passedResult.status, 'COMPLETED');
    assert.equal(passedResult.verification.status, 'PASSED');
    const passLedgerTask = mainCycle.ledger.get(tasks.pass.taskId);

    fixedResult = await mainCycle.cycle.processTask(tasks.fix);
    assert.equal(fixedResult.status, 'COMPLETED_AFTER_FIX');
    assert.equal(fixedResult.fixLoop.finalStatus, 'passed');
    const fixTaskLedger = mainCycle.ledger.get(fixedResult.fixLoop.fixTaskId);

    stoppedResult = await mainCycle.cycle.processTask(tasks.fixStop);
    assert.equal(stoppedResult.status, 'STOPPED_FIX_LOOP');
    assert.equal(stoppedResult.fixLoop.finalStatus, 'stopped');
    assert.equal(stoppedResult.fixLoop.stopReason, 'repeated_failure_after_max_fix_attempts');

    researchResult = await mainCycle.cycle.processTask(tasks.research);
    assert.equal(researchResult.status, 'COMPLETED');
    assert.equal(researchResult.dispatch.agent, 'Architect');

    directTestResult = await mainCycle.cycle.processTask(tasks.directTest);
    assert.equal(directTestResult.status, 'COMPLETED');
    assert.equal(directTestResult.dispatch.agent, 'tester');
    assert.equal(directTestResult.verification.testOutput.assertions, 1);

    const criticalInputs = [
      {
        name: 'canonical architecture document',
        input: {
          taskId: 'example-critical-canonical',
          title: 'Update canonical architecture dependency graph',
          allowedFileScope: ['docs/DEPENDENCY_GRAPH.md'],
        },
        expectedCategory: 'canonical_architecture',
      },
      {
        name: 'governance authority document',
        input: {
          taskId: 'example-critical-governance',
          title: 'Change governance authority change policy',
          allowedFileScope: ['docs/GLOBAL_MASTER_PLAN.md'],
        },
        expectedCategory: 'governance_authority',
      },
      {
        name: 'production contract file',
        input: {
          taskId: 'example-critical-production-contract',
          title: 'Change approved verification runner contract',
          allowedFileScope: ['agents/engineering/approvedVerificationRunner.js'],
        },
        expectedCategory: 'production_contracts',
      },
      {
        name: 'DEV-009/DEV-010 gate change',
        input: {
          taskId: 'example-critical-dev009',
          title: 'Enable DEV-009 native source-writing executor',
          description: 'Critical DEV-009 or DEV-010 autonomous development change.',
          allowedFileScope: ['src/ordinary.js'],
        },
        expectedCategory: 'dev009_dev010',
      },
    ];
    criticalExamples = criticalInputs.map((example) => ({
      name: example.name,
      expectedCategory: example.expectedCategory,
      input: example.input,
      decision: mainCycle.cycle.evaluateCriticalChange(example.input),
    }));
    const ordinaryInputs = [
      {
        name: 'ordinary source change',
        input: {
          taskId: 'example-ordinary-source',
          title: 'Adjust ordinary calculator helper',
          allowedFileScope: ['src/calc.js'],
        },
      },
      {
        name: 'ordinary test change',
        input: {
          taskId: 'example-ordinary-test',
          title: 'Update focused unit test',
          allowedFileScope: ['tests/calc.test.js'],
        },
      },
    ];
    ordinaryExamples = ordinaryInputs.map((example) => ({
      name: example.name,
      input: example.input,
      decision: mainCycle.cycle.evaluateCriticalChange(example.input),
    }));
    for (const example of criticalExamples) {
      assert.equal(example.decision.classification, 'critical');
      assert.equal(example.decision.action, 'STOP');
      assert.equal(example.decision.reason, 'GOVERNANCE_AUTHORITY_NOT_ESTABLISHED');
      assert.ok(example.decision.categories.includes(example.expectedCategory));
    }
    for (const example of ordinaryExamples) {
      assert.equal(example.decision.classification, 'ordinary');
      assert.equal(example.decision.action, 'AUTO_CONTINUE');
    }

    dispatcherSnapshot = mainCycle.cycle.snapshot();
    assert.equal(passLedgerTask.failureInfo.code, 'verification.approved_suite_not_established');
    assert.ok(Number.isInteger(fixTaskLedger.attemptCount));
  } finally {
    await mainCycle.close();
  }

  // 4.1 verification evidence.
  const verificationPath = path.join(finalEvidenceDirectory, artifactFiles.verification);
  const verificationBody = {
    schema: 'ai-galaxy.step1.verification-in-cycle-evidence.v1',
    taskId: passedResult.taskId,
    changedFiles: passedResult.verification.changedFiles,
    selectedTests: passedResult.verification.selectedTests.map((entry) => ({
      path: entry.path,
      reasons: entry.reasons,
      selectionReason: entry.selectionReason,
      command: entry.command,
      passed: entry.passed,
      exitCode: entry.exitCode,
      assertions: entry.assertions,
      durationMs: entry.durationMs,
    })),
    testOutput: passedResult.verification.testOutput,
    evidencePath: verificationPath,
    mockUsed: passedResult.verification.mockUsed,
    limitations: passedResult.verification.limitations,
    executionIntegration: {
      integratedInto: 'agents/engineering/engineeringExecutionService.js',
      hook: 'verificationInCycle after controller.step()',
      controllerResultStatusBeforeFocusedVerification: passedResult.dispatch.result
        ? passedResult.dispatch.result.executionStatus : null,
      cycleStatus: passedResult.status,
      ledgerTaskStatus: 'FAILED',
      ledgerFailureCode: 'verification.approved_suite_not_established',
      approvedSuitesModified: false,
      approvedIntegrationGateSatisfied: false,
      note: 'Focused verification is local cycle feedback only. The existing closed approved-verification gate remains blocked and integration is not claimed.',
    },
    failedVerificationObservation: {
      taskId: fixedResult.taskId,
      verification: compactVerification(fixedResult.verification),
      cycleStatus: fixedResult.status,
    },
  };
  written.verification = writeEvidenceJson(
    path.join(stagingDirectory, artifactFiles.verification),
    verificationBody,
    metadataFor(
      'Stage 4.1 automatic real focused-test verification executed inside the existing Execution Service after worker execution.',
      [
        'agents/engineering/engineeringExecutionService.js',
        'agents/engineering/focusedVerification.js',
        'agents/engineering/assertionCounterHook.js',
        'agents/engineering/step1AutomationCycle.js',
        'tests/step1-cycle-fixture.js',
        'tests/step1-focused-verification.js',
        'tests/step1-automation-cycle.js',
      ],
      sourceDataSummary([passedResult.taskId, fixedResult.taskId], {
        changedFile: 'src/calc.js',
        focusedTest: 'tests/calc.test.js',
        verificationReportTaskId: passedResult.verification.taskId,
      }),
    ),
  );

  // 4.2 fix-loop evidence.
  const fixLoopPath = path.join(finalEvidenceDirectory, artifactFiles.fixLoop);
  const fixLoopBody = {
    schema: 'ai-galaxy.step1.fix-loop-evidence.v1',
    originalTaskId: fixedResult.fixLoop.originalTaskId,
    failedTests: fixedResult.fixLoop.failedTests,
    fixTaskId: fixedResult.fixLoop.fixTaskId,
    fixAttempts: fixedResult.fixLoop.fixAttempts,
    maxFixAttempts: fixedResult.fixLoop.maxFixAttempts,
    retestOutput: fixedResult.fixLoop.retestOutput,
    finalStatus: fixedResult.fixLoop.finalStatus,
    stopReason: fixedResult.fixLoop.stopReason,
    evidencePath: fixLoopPath,
    fixTaskLedgerStatusAfterFocusedPass: fixedResult.fixLoop.fixTaskStatus,
    fixTaskDispatch: {
      createdInPersistentLedger: true,
      workspaceSeededFromOriginalChanges: true,
      dispatchedTo: 'Worker',
      attempts: fixedResult.fixLoop.attempts,
    },
    repeatedFailureStop: {
      originalTaskId: stoppedResult.fixLoop.originalTaskId,
      failedTests: stoppedResult.fixLoop.failedTests,
      fixTaskId: stoppedResult.fixLoop.fixTaskId,
      fixAttempts: stoppedResult.fixLoop.fixAttempts,
      maxFixAttempts: stoppedResult.fixLoop.maxFixAttempts,
      retestOutput: stoppedResult.fixLoop.retestOutput,
      finalStatus: stoppedResult.fixLoop.finalStatus,
      stopReason: stoppedResult.fixLoop.stopReason,
      attempts: stoppedResult.fixLoop.attempts,
    },
    limitations: [
      'Fix loop dispatches through the existing workerAdapter contract with a deterministic local test worker; no live OpenCode or external model worker was invoked.',
      'Retest uses real focused Node child tests with assertions.',
      'The ledger task remains FAILED at the unchanged closed approved-verification gate even when focused retest passes; the fix-loop pass is local cycle evidence only.',
    ],
    mockUsed,
  };
  written.fixLoop = writeEvidenceJson(
    path.join(stagingDirectory, artifactFiles.fixLoop),
    fixLoopBody,
    metadataFor(
      'Stage 4.2 bounded automatic fix task creation, Worker dispatch, focused retest, and repeated-failure stop.',
      [
        'agents/engineering/fixLoop.js',
        'agents/engineering/step1AutomationCycle.js',
        'agents/engineering/engineeringController.js',
        'agents/engineering/workspaceManager.js',
        'tests/step1-cycle-fixture.js',
        'tests/step1-automation-cycle.js',
      ],
      sourceDataSummary([fixedResult.taskId, stoppedResult.taskId], {
        fixedTaskFixTaskId: fixedResult.fixLoop.fixTaskId,
        stoppedTaskFixTaskId: stoppedResult.fixLoop.fixTaskId,
        maxFixAttempts: 2,
      }),
    ),
  );

  // 4.3 persistent cycle memory evidence across three separate Node processes.
  const persistentRoot = path.join(runRoot, 'persistent');
  const persistentConfig = {
    sourceRoot,
    stateRoot: path.join(persistentRoot, 'state'),
    workspaceRoot: path.join(persistentRoot, 'workspaces'),
    evidenceDirectory: finalEvidenceDirectory,
    taskInput: tasks.persistent,
    callLogPath: path.join(persistentRoot, 'worker-calls.jsonl'),
  };
  const phasePause = runPersistentChild(persistentConfig, 'pause-after-verification', 'verification');
  const phaseResume = runPersistentChild(persistentConfig, 'restart-and-continue', 'verification');
  const phaseSkip = runPersistentChild(persistentConfig, 'restart-again-idempotent-skip', null);
  assert.equal(phasePause.status, 'PAUSED_STAGE');
  assert.equal(phaseResume.status, 'COMPLETED');
  assert.equal(phaseResume.resumed, true);
  assert.equal(phaseSkip.status, 'COMPLETED');
  assert.equal(phaseSkip.skipped, true);
  assert.notEqual(phasePause.pid, phaseResume.pid);
  assert.notEqual(phaseResume.pid, phaseSkip.pid);
  assert.equal(phasePause.workerCalls.length, 1);
  assert.equal(phaseResume.workerCalls.length, 1);
  assert.equal(phaseSkip.workerCalls.length, 1);
  const sessionBindingBefore = phasePause.record.sessionBinding;
  const sessionBindingAfterResume = phaseResume.record.sessionBinding;
  const sessionBindingAfterSkip = phaseSkip.record.sessionBinding;
  const sessionBindingPreserved =
    JSON.stringify(sessionBindingBefore) === JSON.stringify(sessionBindingAfterResume) &&
    JSON.stringify(sessionBindingBefore) === JSON.stringify(sessionBindingAfterSkip) &&
    phasePause.checkpoint.sessionId === phaseResume.checkpoint.sessionId &&
    phasePause.checkpoint.sessionId === phaseSkip.checkpoint.sessionId &&
    phasePause.ledgerEntry.workerAttempt.sessionId === phaseResume.ledgerEntry.workerAttempt.sessionId &&
    phasePause.ledgerEntry.workerAttempt.sessionId === phaseSkip.ledgerEntry.workerAttempt.sessionId &&
    phasePause.ledgerEntry.attemptCount === 1 &&
    phaseResume.ledgerEntry.attemptCount === 1 &&
    phaseSkip.ledgerEntry.attemptCount === 1;
  assert.equal(sessionBindingPreserved, true);

  const persistentPath = path.join(finalEvidenceDirectory, artifactFiles.persistentCycle);
  const persistentBody = {
    schema: 'ai-galaxy.step1.persistent-cycle-evidence.v1',
    taskId: tasks.persistent.taskId,
    checkpointId: phasePause.checkpointId,
    ledgerEntry: {
      afterPause: summarizeTask(phasePause.ledgerEntry),
      afterResume: summarizeTask(phaseResume.ledgerEntry),
      afterIdempotentSkip: summarizeTask(phaseSkip.ledgerEntry),
      note: 'Ledger worker attempt and checkpoint reference are real persisted records. The ledger task remains FAILED at the unchanged closed approved-verification gate; cycle completion is stored in persistent cycle memory.',
    },
    recoveryTest: {
      method: 'stop -> restart -> continue -> restart again across three separate Node child processes sharing only persistent disk state',
      phases: [
        {
          phase: phasePause.phase,
          pid: phasePause.pid,
          status: phasePause.status,
          resumed: phasePause.resumed,
          skipped: phasePause.skipped,
          checkpointId: phasePause.checkpointId,
        },
        {
          phase: phaseResume.phase,
          pid: phaseResume.pid,
          status: phaseResume.status,
          resumed: phaseResume.resumed,
          skipped: phaseResume.skipped,
          checkpointId: phaseResume.checkpointId,
        },
        {
          phase: phaseSkip.phase,
          pid: phaseSkip.pid,
          status: phaseSkip.status,
          resumed: phaseSkip.resumed,
          skipped: phaseSkip.skipped,
          checkpointId: phaseSkip.checkpointId,
        },
      ],
      distinctProcessIds: true,
      workerInvocationsBeforeRestart: phasePause.workerCalls.length,
      workerInvocationsAfterResume: phaseResume.workerCalls.length,
      workerInvocationsAfterSecondRestart: phaseSkip.workerCalls.length,
      dispatcherTraceEntriesAfterResume: phaseResume.dispatcherTrace.length,
      dispatcherTraceEntriesAfterSkip: phaseSkip.dispatcherTrace.length,
    },
    completedNotRepeated: {
      completed: phaseResume.record.completed === true && phaseSkip.record.completed === true,
      skippedOnSecondRestart: phaseSkip.skipped === true,
      skippedOnResumeFlag: phaseSkip.record.skippedOnResume === true,
      executionRepeated: false,
      verificationRepeated: false,
      workerInvocationsTotal: phaseSkip.workerCalls.length,
      resumeStages: phaseResume.record.stages.map((entry) => entry.stage),
      skipStages: phaseSkip.record.stages.map((entry) => entry.stage),
    },
    sessionBindingPreserved: {
      preserved: true,
      before: sessionBindingBefore,
      afterResume: sessionBindingAfterResume,
      afterSecondRestart: sessionBindingAfterSkip,
      checkpointSessionId: phasePause.checkpoint.sessionId,
      ledgerWorkerAttemptSessionId: phasePause.ledgerEntry.workerAttempt.sessionId,
      ledgerAttemptCount: phaseSkip.ledgerEntry.attemptCount,
      note: 'Recovery did not create a new worker session or retroactively alter the persisted session binding.',
    },
    evidencePath: persistentPath,
    limitations: [
      'The restarted processes are Step 1 test/runtime harness child processes, not a restart of the production AI Galaxy runtime service.',
      'Ledger task remains FAILED under the unchanged closed approved-verification gate; no integration or approved verification is claimed.',
    ],
    mockUsed,
  };
  written.persistentCycle = writeEvidenceJson(
    path.join(stagingDirectory, artifactFiles.persistentCycle),
    persistentBody,
    metadataFor(
      'Stage 4.3 persistent cycle memory, checkpoint/ledger progress, idempotent recovery, and preserved session binding across process restarts.',
      [
        'agents/engineering/persistentCycleMemory.js',
        'agents/engineering/persistentTaskLedger.js',
        'agents/engineering/checkpointManager.js',
        'agents/engineering/step1AutomationCycle.js',
        'tests/step1-persistent-child.js',
        'tests/step1-automation-cycle.js',
      ],
      sourceDataSummary([tasks.persistent.taskId], {
        phases: [phasePause.phase, phaseResume.phase, phaseSkip.phase],
        processIds: [phasePause.pid, phaseResume.pid, phaseSkip.pid],
      }),
    ),
  );

  // 4.4 critical-change control evidence.
  const criticalPath = path.join(finalEvidenceDirectory, artifactFiles.criticalChange);
  const criticalBody = {
    schema: 'ai-galaxy.step1.critical-change-control-evidence.v1',
    classificationRules: mainCycle.cycle.criticalRules,
    criticalExamples,
    ordinaryExamples,
    stopBehavior: {
      rule: 'critical classification fails closed when governance authority is not established',
      resultingAction: 'STOP',
      reason: 'GOVERNANCE_AUTHORITY_NOT_ESTABLISHED',
      observed: {
        taskId: criticalResult.taskId,
        cycleStatus: criticalResult.status,
        recordStatus: criticalResult.record && criticalResult.record.status,
        dispatched: criticalResult.dispatched === true,
        executionDispatched: false,
        ledgerAdmitted: false,
        dispatcherTraceEntriesImmediatelyAfterCritical: criticalTraceAfter,
      },
      governanceApprovalPathExercised: false,
      governanceApprovalPathNote: 'No governance authority or approval rules exist in repository evidence; fail-closed stop is the verified path. No governance approval or record was fabricated.',
    },
    governanceRequired: true,
    governanceAuthorityStatus: 'GOVERNANCE_AUTHORITY_NOT_ESTABLISHED',
    governanceAuthorityEstablished: false,
    evidence: {
      criticalStopObservation: {
        taskId: criticalResult.taskId,
        input: tasks.critical,
        decision: criticalResult.criticalDecision,
        status: criticalResult.status,
        dispatched: criticalResult.dispatched,
        record: criticalResult.record,
      },
      ordinaryAutoContinueObservation: {
        taskId: passedResult.taskId,
        input: tasks.pass,
        decision: ordinaryExamples[0].decision,
        status: passedResult.status,
        verificationStatus: passedResult.verification.status,
        exitCode: passedResult.verification.testOutput.exitCode,
        assertions: passedResult.verification.testOutput.assertions,
      },
      additionalOrdinaryRoutedTasks: [
        { taskId: researchResult.taskId, taskType: 'research', status: researchResult.status },
        { taskId: directTestResult.taskId, taskType: 'test', status: directTestResult.status },
      ],
    },
    evidencePath: criticalPath,
    limitations: [
      'Critical-change governance approval cannot be exercised because governance authority is not established; critical changes stop fail-closed with GOVERNANCE_AUTHORITY_NOT_ESTABLISHED.',
      'Rules are local deterministic path/keyword classification rules and do not replace a governance authority.',
    ],
    mockUsed,
  };
  written.criticalChange = writeEvidenceJson(
    path.join(stagingDirectory, artifactFiles.criticalChange),
    criticalBody,
    metadataFor(
      'Stage 4.4 critical-change classification and control: fail-closed critical stop, ordinary auto-continue, explicit GOVERNANCE_AUTHORITY_NOT_ESTABLISHED.',
      [
        'agents/engineering/criticalChangeControl.js',
        'agents/engineering/step1AutomationCycle.js',
        'tests/step1-critical-change-control.js',
        'tests/step1-automation-cycle.js',
      ],
      sourceDataSummary([criticalResult.taskId, passedResult.taskId], {
        criticalExampleCount: criticalExamples.length,
        ordinaryExampleCount: ordinaryExamples.length,
        governanceAuthorityStatus: 'GOVERNANCE_AUTHORITY_NOT_ESTABLISHED',
      }),
    ),
    'VERIFIED_FAIL_CLOSED_WITH_GOVERNANCE_AUTHORITY_NOT_ESTABLISHED',
  );

  // 4.5 minimal agent dispatcher evidence.
  const dispatcherPath = path.join(finalEvidenceDirectory, artifactFiles.dispatcher);
  const dispatcherBody = {
    schema: 'ai-galaxy.step1.agent-dispatcher-evidence.v1',
    taskTypes: dispatcherSnapshot.dispatcherTaskTypes,
    agentMapping: dispatcherSnapshot.dispatcherAgentMapping,
    dispatchTrace: dispatcherSnapshot.dispatcherTrace.map((entry) => ({
      sequence: entry.sequence,
      taskId: entry.taskId,
      taskType: entry.taskType,
      agent: entry.agent,
      agentId: entry.agentId,
      phase: entry.phase,
      status: entry.status,
      resultSummary: entry.resultSummary,
      errorCode: entry.errorCode,
      startedAt: entry.startedAt,
      completedAt: entry.completedAt,
    })),
    evidence: {
      routingObservations: [
        {
          taskId: passedResult.taskId,
          requestedTaskType: 'code',
          routedAgent: 'Worker',
          cycleStatus: passedResult.status,
          verification: {
            status: passedResult.verification.status,
            exitCode: passedResult.verification.testOutput.exitCode,
            assertions: passedResult.verification.testOutput.assertions,
          },
        },
        {
          taskId: fixedResult.taskId,
          requestedTaskType: 'code',
          routedAgent: 'Worker',
          cycleStatus: fixedResult.status,
          fixTaskId: fixedResult.fixLoop.fixTaskId,
          fixTaskRoutedAgent: 'Worker',
          fixLoopFinalStatus: fixedResult.fixLoop.finalStatus,
        },
        {
          taskId: researchResult.taskId,
          requestedTaskType: 'research',
          routedAgent: 'Architect',
          cycleStatus: researchResult.status,
          analysisStatus: researchResult.analysis.analysisStatus,
          analyzedFileCount: researchResult.analysis.analyzedFileCount,
        },
        {
          taskId: directTestResult.taskId,
          requestedTaskType: 'test',
          routedAgent: 'tester',
          cycleStatus: directTestResult.status,
          verificationStatus: directTestResult.verification.status,
          assertions: directTestResult.verification.testOutput.assertions,
        },
      ],
      classificationExamples: [
        { input: { title: 'Implement feature' }, result: mainCycle.cycle.dispatcher.classify({ title: 'Implement feature' }) },
        { input: { title: 'Fix regression bug' }, result: mainCycle.cycle.dispatcher.classify({ title: 'Fix regression bug' }) },
        { input: { title: 'Research module facts' }, result: mainCycle.cycle.dispatcher.classify({ title: 'Research module facts' }) },
        { input: { title: 'Test and verify behavior' }, result: mainCycle.cycle.dispatcher.classify({ title: 'Test and verify behavior' }) },
      ],
      persistedDispatcherStatePath: path.join(path.dirname(stateRoot), 'agent-dispatcher.json'),
      dispatchTraceEntryCount: dispatcherSnapshot.dispatcherTrace.length,
      completedDispatchCount: dispatcherSnapshot.dispatcherTrace
        .filter((entry) => entry.status === 'SUCCEEDED').length,
    },
    evidencePath: dispatcherPath,
    limitations: [
      'Dispatcher routing/tracking is implemented locally for code/test/research/fix and verified with the deterministic local worker adapter, tester, and Architect local repository analyzer.',
      'No external/live OpenCode model agent was invoked for this evidence run.',
    ],
    mockUsed,
  };
  written.dispatcher = writeEvidenceJson(
    path.join(stagingDirectory, artifactFiles.dispatcher),
    dispatcherBody,
    metadataFor(
      'Stage 4.5 minimal agent dispatcher task classification, agent mapping, routing, and dispatch trace.',
      [
        'agents/engineering/agentDispatcher.js',
        'agents/engineering/step1AutomationCycle.js',
        'agents/engineering/repositoryAnalyzer.js',
        'tests/step1-agent-dispatcher.js',
        'tests/step1-automation-cycle.js',
      ],
      sourceDataSummary([
        passedResult.taskId, fixedResult.taskId, fixedResult.fixLoop.fixTaskId,
        researchResult.taskId, directTestResult.taskId,
      ], {
        dispatchTraceEntries: dispatcherSnapshot.dispatcherTrace.length,
      }),
    ),
  );

  // Run focused repository tests and record their real status/assertions.
  const focusedTests = [
    runFocusedRepositoryTest('tests/step1-focused-verification.js'),
    runFocusedRepositoryTest('tests/step1-critical-change-control.js'),
    runFocusedRepositoryTest('tests/step1-agent-dispatcher.js'),
    runFocusedRepositoryTest('tests/step1-automation-cycle.js'),
  ];
  for (const testRun of focusedTests) {
    assert.equal(testRun.passed, true, `${testRun.path} failed: ${testRun.stderrTail}`);
    assert.ok(Number.isInteger(testRun.assertions) && testRun.assertions > 0,
      `${testRun.path} did not report assertion counts`);
  }

  // Manifest of evidence files and source changes.
  const artifactOrder = [
    ['verification', artifactFiles.verification],
    ['fixLoop', artifactFiles.fixLoop],
    ['persistentCycle', artifactFiles.persistentCycle],
    ['criticalChange', artifactFiles.criticalChange],
    ['dispatcher', artifactFiles.dispatcher],
  ];
  const evidenceRecords = artifactOrder.map(([key, fileName]) => {
    const stagingPath = path.join(stagingDirectory, fileName);
    const record = written[key];
    return {
      path: `evidence/step1-automation/${fileName}`,
      kind: 'evidence',
      bytes: fs.statSync(stagingPath).size,
      sha256: fileSha256(stagingPath),
      purpose: record.metadata.purpose,
      date: record.metadata.date,
      sourceData: record.metadata.sourceData,
      relatedSourceFiles: record.metadata.relatedSourceFiles,
      evidentiaryStatus: record.metadata.evidentiaryStatus,
      contentSha256: record.metadata.contentSha256,
    };
  });

  const sourceChangePaths = [
    'agents/engineering/engineeringExecutionService.js',
    'agents/engineering/assertionCounterHook.js',
    'agents/engineering/step1Evidence.js',
    'agents/engineering/focusedVerification.js',
    'agents/engineering/fixLoop.js',
    'agents/engineering/persistentCycleMemory.js',
    'agents/engineering/criticalChangeControl.js',
    'agents/engineering/agentDispatcher.js',
    'agents/engineering/step1AutomationCycle.js',
    'tests/step1-cycle-fixture.js',
    'tests/step1-focused-verification.js',
    'tests/step1-critical-change-control.js',
    'tests/step1-agent-dispatcher.js',
    'tests/step1-persistent-child.js',
    'tests/step1-automation-cycle.js',
    'tests/step1-generate-evidence.js',
  ];
  const sourceChanges = sourceChangePaths.map((relativePath) => {
    const absolutePath = path.join(repoRoot, relativePath);
    const bytes = fs.readFileSync(absolutePath);
    return { path: relativePath, bytes: bytes.length, sha256: sha256(bytes) };
  });

  const criticalBodyWritten = written.criticalChange;
  const manifest = {
    schema: 'ai-galaxy.step1-automation-manifest.v1',
    timestamp: runStartedAt,
    manifestCreatedAt: new Date().toISOString(),
    evidenceDirectory: finalEvidenceDirectory,
    repositoryRoot: repoRoot,
    preexistingDirectoryFilesNotModified: preexistingEvidenceFiles,
    summary: {
      step1Stages: [
        '4.1 automatic focused-test verification in execution service',
        '4.2 bounded automatic fix-loop with real retests',
        '4.3 persistent cycle memory and multi-process recovery',
        '4.4 critical-change control and fail-closed governance stop',
        '4.5 minimal agent dispatcher routing and trace',
      ],
      fullCycleTaskIds: [
        criticalResult.taskId, passedResult.taskId, fixedResult.taskId,
        stoppedResult.taskId, researchResult.taskId, directTestResult.taskId,
        tasks.persistent.taskId,
      ],
      focusedVerification: {
        passedTaskId: passedResult.taskId,
        status: passedResult.verification.status,
        exitCode: passedResult.verification.testOutput.exitCode,
        assertions: passedResult.verification.testOutput.assertions,
        failedTaskId: fixedResult.taskId,
        failedStatus: fixedResult.verification.status,
        failedExitCode: fixedResult.verification.testOutput.exitCode,
      },
      fixLoop: {
        fixedTaskId: fixedResult.taskId,
        fixTaskId: fixedResult.fixLoop.fixTaskId,
        fixAttempts: fixedResult.fixLoop.fixAttempts,
        finalStatus: fixedResult.fixLoop.finalStatus,
        repeatedFailureTaskId: stoppedResult.taskId,
        repeatedFailureFinalStatus: stoppedResult.fixLoop.finalStatus,
        repeatedFailureStopReason: stoppedResult.fixLoop.stopReason,
        repeatedFailureFixAttempts: stoppedResult.fixLoop.fixAttempts,
      },
      persistentRecovery: {
        taskId: tasks.persistent.taskId,
        separateProcesses: 3,
        processIds: [phasePause.pid, phaseResume.pid, phaseSkip.pid],
        completedNotRepeated: true,
        sessionBindingPreserved: true,
        workerInvocationsTotal: phaseSkip.workerCalls.length,
      },
      criticalChangeControl: {
        governanceAuthorityStatus: criticalBodyWritten.governanceAuthorityStatus,
        criticalTaskId: criticalResult.taskId,
        criticalStatus: criticalResult.status,
        criticalDispatched: criticalResult.dispatched,
        ordinaryTaskId: passedResult.taskId,
        ordinaryStatus: passedResult.status,
      },
      dispatcher: {
        taskTypes: dispatcherSnapshot.dispatcherTaskTypes,
        traceEntries: dispatcherSnapshot.dispatcherTrace.length,
        routedAgents: Array.from(new Set(dispatcherSnapshot.dispatcherTrace.map((entry) => entry.agent))).sort(),
      },
      focusedRepositoryTests: {
        total: focusedTests.length,
        passed: focusedTests.filter((entry) => entry.passed).length,
        failed: focusedTests.filter((entry) => !entry.passed).length,
        totalAssertions: focusedTests.reduce((sum, entry) => sum + (entry.assertions || 0), 0),
        tests: focusedTests,
      },
      mockUsed,
      liveGenerationUsed: false,
      externalInferenceProvidersUsed: false,
      productionRuntimeRestarted: false,
      testHarnessChildProcessesUsed: true,
      runtimeRestartPerformed: false,
      approvedSuitesModified: false,
      approvedIntegrationGateSatisfied: false,
      fullTestSuiteRun: false,
      commitOrPush: false,
      evidenceWrittenOnlyUnder: 'evidence/step1-automation/',
    },
    sourceChanges,
    files: evidenceRecords,
    checksumFiles: {
      manifestChecksum: manifestChecksumFile,
      evidenceChecksum: evidenceChecksumFile,
      note: 'Checksum files are intentionally excluded from their own hash lists to avoid circular hashes.',
    },
  };
  const manifestStagingPath = path.join(stagingDirectory, manifestFile);
  fs.writeFileSync(manifestStagingPath, JSON.stringify(manifest, null, 2) + '\n', { mode: 0o600 });
  const manifestSha = fileSha256(manifestStagingPath);
  fs.writeFileSync(
    path.join(stagingDirectory, manifestChecksumFile),
    `${manifestSha}  ${manifestFile}\n`,
    { mode: 0o600 },
  );
  const evidenceChecksumLines = evidenceRecords
    .map((record) => `${record.sha256}  ${path.posix.basename(record.path)}\n`)
    .concat([`${manifestSha}  ${manifestFile}\n`])
    .join('');
  fs.writeFileSync(
    path.join(stagingDirectory, evidenceChecksumFile),
    evidenceChecksumLines,
    { mode: 0o600 },
  );

  // Publish once into the persistent evidence directory.
  fs.mkdirSync(finalEvidenceDirectory, { recursive: true, mode: 0o700 });
  const publishFiles = [
    ...artifactOrder.map(([, fileName]) => fileName),
    manifestFile,
    manifestChecksumFile,
    evidenceChecksumFile,
  ];
  for (const fileName of publishFiles) {
    fs.copyFileSync(
      path.join(stagingDirectory, fileName),
      path.join(finalEvidenceDirectory, fileName),
      fs.constants.COPYFILE_EXCL,
    );
  }

  for (const checksumFile of [manifestChecksumFile, evidenceChecksumFile]) {
    const verify = spawnSync('sha256sum', ['-c', checksumFile], {
      cwd: finalEvidenceDirectory,
      encoding: 'utf8',
    });
    if (verify.status !== 0) {
      throw new Error(`sha256sum verification failed for ${checksumFile}: ${verify.stderr || verify.stdout}`);
    }
    console.log(verify.stdout.trim());
  }
  console.log(JSON.stringify({
    evidenceDirectory: finalEvidenceDirectory,
    files: publishFiles,
    focusedTests: focusedTests.map((entry) => ({
      path: entry.path,
      passed: entry.passed,
      assertions: entry.assertions,
      exitCode: entry.exitCode,
    })),
  }, null, 2));
}

main().catch((error) => {
  console.error(error.stack || error.message);
  process.exitCode = 1;
}).finally(() => {
  try { fs.rmSync(stagingDirectory, { recursive: true, force: true }); } catch (_) {}
  try { fs.rmSync(runRoot, { recursive: true, force: true }); } catch (_) {}
});

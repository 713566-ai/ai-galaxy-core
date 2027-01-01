'use strict';

// Step 1 execution-cycle automation. It composes the existing ledger,
// checkpoints, workspace/controller/execution service, and worker contract with:
// 4.1 focused-test verification in the execution service,
// 4.2 bounded automatic fix loop,
// 4.3 persistent cycle memory/recovery,
// 4.4 critical-change control,
// 4.5 minimal agent dispatcher.
const fs = require('node:fs');
const path = require('node:path');

const { createPersistentTaskLedger } = require('./persistentTaskLedger');
const { createCheckpointManager } = require('./checkpointManager');
const { createWorkspaceManager } = require('./workspaceManager');
const { createIntegrationManager } = require('./integrationManager');
const { createEngineeringController } = require('./engineeringController');
const { createEngineeringExecutionService } = require('./engineeringExecutionService');
const { createRepositoryAnalyzer } = require('./repositoryAnalyzer');
const { createPersistentCycleMemory } = require('./persistentCycleMemory');
const { createCriticalChangeControl } = require('./criticalChangeControl');
const { createFixLoop } = require('./fixLoop');
const { createMinimalAgentDispatcher } = require('./agentDispatcher');
const { runFocusedVerification } = require('./focusedVerification');

function isAbsolutePath(value) {
  return typeof value === 'string' && path.isAbsolute(value);
}

function ledgerInputFromTask(input, taskType) {
  const status = taskType === 'research' || taskType === 'test'
    ? 'PENDING'
    : (input.status || 'READY');
  return {
    taskId: input.taskId,
    title: input.title || `Task ${input.taskId}`,
    description: input.description || input.objective || `Automated Step 1 task ${input.taskId}`,
    priority: Number.isInteger(input.priority) ? input.priority : 0,
    dependencies: Array.isArray(input.dependencies) ? input.dependencies.slice() : [],
    allowedFileScope: Array.isArray(input.allowedFileScope) ? input.allowedFileScope.slice() : [],
    prohibitedOperations: Array.isArray(input.prohibitedOperations)
      ? input.prohibitedOperations.slice() : [],
    acceptanceCriteria: Array.isArray(input.acceptanceCriteria) && input.acceptanceCriteria.length
      ? input.acceptanceCriteria.slice() : ['The bounded Step 1 automation task completes with recorded evidence.'],
    requiredTests: Array.isArray(input.requiredTests) ? input.requiredTests.slice() : [],
    status,
  };
}

function verificationSummaryForMemory(report) {
  if (!report) return null;
  return {
    status: report.status || null,
    taskId: report.taskId || null,
    selectedTests: Array.isArray(report.selectedTests)
      ? report.selectedTests.map((entry) => ({
        path: entry.path,
        passed: entry.passed === true,
        exitCode: entry.exitCode,
        assertions: entry.assertions,
        selectionReason: entry.selectionReason,
      }))
      : [],
    failedTests: Array.isArray(report.failedTests) ? report.failedTests.slice(0, 32) : [],
    testOutput: report.testOutput || null,
    evidencePath: report.evidencePath || null,
    mockUsed: report.mockUsed || null,
    limitations: Array.isArray(report.limitations) ? report.limitations.slice() : [],
  };
}

function sessionBindingFrom(ledgerTask, checkpoint) {
  const attempt = ledgerTask && ledgerTask.workerAttempt;
  if (!attempt && !checkpoint) return null;
  return {
    sessionId: checkpoint && checkpoint.sessionId || attempt && attempt.sessionId || null,
    attemptCount: checkpoint && checkpoint.attemptCount || attempt && attempt.attemptCount || null,
    attemptId: checkpoint && checkpoint.attemptId || attempt && attempt.attemptId || null,
    agentId: checkpoint && checkpoint.agentId || attempt && attempt.agentId || null,
    providerId: checkpoint && checkpoint.provider && attempt && attempt.providerId ||
      checkpoint && checkpoint.provider || attempt && attempt.providerId || null,
    checkpointChecksum: checkpoint && checkpoint.checksum || null,
    ledgerAttemptSessionId: attempt && attempt.sessionId || null,
    ledgerAttemptCount: attempt && attempt.attemptCount || null,
    ledgerAttemptId: attempt && attempt.attemptId || null,
  };
}

function createClosedGateVerificationPipeline(workspaceManager) {
  return Object.freeze({
    verify(taskId) {
      let changedFiles = [];
      try { changedFiles = workspaceManager.changes(taskId); } catch (_) { changedFiles = []; }
      return {
        status: 'BLOCKED',
        verified: false,
        acceptanceReady: false,
        gates: {
          scope: 'passed',
          changedFiles: 'passed',
          syntax: 'not_run',
          requiredTests: 'blocked_no_approved_suite',
          integration: 'not_run',
          security: 'not_run',
          independentReview: 'pending',
          regression: 'not_run',
        },
        failureCode: 'verification.approved_suite_not_established',
        limitation: 'Step 1 focused tests are local feedback only and are not an approved integration gate. Existing APPROVED_SUITES and integration approval remain unchanged.',
        changedFiles,
      };
    },
  });
}

function createStep1AutomationCycle(options = {}) {
  const sourceRoot = options.sourceRoot;
  const stateRoot = options.stateRoot;
  const workspaceRoot = options.workspaceRoot;
  if (!isAbsolutePath(sourceRoot) || !isAbsolutePath(stateRoot) || !isAbsolutePath(workspaceRoot)) {
    throw new TypeError('sourceRoot, stateRoot, and workspaceRoot must be absolute paths');
  }
  if (!options.workerAdapter || typeof options.workerAdapter.run !== 'function') {
    throw new TypeError('workerAdapter with run() is required');
  }
  fs.mkdirSync(stateRoot, { recursive: true, mode: 0o700 });
  fs.mkdirSync(workspaceRoot, { recursive: true, mode: 0o700 });
  const maxFixAttempts = options.maxFixAttempts === undefined ? 2 : options.maxFixAttempts;
  if (!Number.isInteger(maxFixAttempts) || maxFixAttempts < 1 || maxFixAttempts > 8) {
    throw new TypeError('maxFixAttempts is invalid');
  }
  const evidenceDirectory = isAbsolutePath(options.evidenceDirectory) ? options.evidenceDirectory : null;
  const evidencePaths = evidenceDirectory ? {
    verification: path.join(evidenceDirectory, 'verification-in-cycle-evidence.json'),
    fixLoop: path.join(evidenceDirectory, 'fix-loop-evidence.json'),
    persistentCycle: path.join(evidenceDirectory, 'persistent-cycle-evidence.json'),
    criticalChange: path.join(evidenceDirectory, 'critical-change-control-evidence.json'),
    dispatcher: path.join(evidenceDirectory, 'agent-dispatcher-evidence.json'),
  } : {
    verification: null, fixLoop: null, persistentCycle: null, criticalChange: null, dispatcher: null,
  };
  const mockUsed = options.mockUsed || {
    used: false,
    specifics: [],
    verificationMocked: false,
    disclosure: 'No caller-declared mock disclosure was supplied.',
  };
  const stopAfterStage = options.stopAfterStage === undefined || options.stopAfterStage === null
    ? null
    : options.stopAfterStage;
  if (stopAfterStage !== null && stopAfterStage !== 'verification') {
    throw new TypeError('stopAfterStage must be "verification" when provided');
  }

  const ownsLedger = !options.ledger;
  const ownsWorkspaceManager = !options.workspaceManager;
  const ownsIntegrationManager = !options.integrationManager;
  const ownsCheckpointManager = !options.checkpoints;
  const ledger = options.ledger || createPersistentTaskLedger(path.join(stateRoot, 'tasks.json'));
  const checkpoints = options.checkpoints || createCheckpointManager(path.join(stateRoot, 'checkpoints'));
  const workspaceManager = options.workspaceManager ||
    createWorkspaceManager(sourceRoot, workspaceRoot);
  const integrationManager = options.integrationManager ||
    createIntegrationManager(sourceRoot, path.join(stateRoot, 'integration-backups'), { workspaceManager });
  const cycleMemory = options.cycleMemory || createPersistentCycleMemory({
    statePath: path.join(stateRoot, 'step1-cycle.json'),
  });
  const criticalChangeControl = options.criticalControl ||
    createCriticalChangeControl({ governanceAuthority: options.governanceAuthority });
  const workerAgentId = options.workerAdapter.id || 'step1-worker';
  const selectExecution = options.selectExecution || (async () => ({
    model: `step1/${workerAgentId}`,
    providerId: options.executionProviderId || 'step1-local',
    agentId: workerAgentId,
    modelId: workerAgentId,
  }));
  const verificationPipeline = options.verificationPipeline ||
    createClosedGateVerificationPipeline(workspaceManager);

  const analyzer = createRepositoryAnalyzer(sourceRoot, { maxFiles: 256, maxEntries: 4096, maxDepth: 24 });
  const verificationReports = new Map();
  const fixLoopResults = new Map();
  const criticalDecisionLog = [];
  let executionService = null;
  let dispatcher = null;
  let closed = false;
  let dispatcherStatePath = path.join(stateRoot, 'agent-dispatcher.json');

  function evaluateCriticalChange(input) {
    const decision = criticalChangeControl.evaluate(input || {});
    criticalDecisionLog.push(decision);
    return decision;
  }

  function recordDispatchSummary(dispatchResult) {
    return dispatchResult ? {
      taskId: dispatchResult.taskId,
      taskType: dispatchResult.taskType,
      agent: dispatchResult.agent,
      agentId: dispatchResult.agentId,
      status: dispatchResult.trace.status,
      sequence: dispatchResult.trace.sequence,
      resultSummary: dispatchResult.trace.resultSummary,
    } : null;
  }

  async function testerHandler(payload = {}) {
    const report = runFocusedVerification({
      taskId: payload.taskId,
      task: payload.task,
      changedFiles: payload.changedFiles,
      workspacePath: payload.workspacePath,
      explicitTests: payload.explicitTests,
      testMap: options.testMap,
      timeoutMs: options.verificationTimeoutMs,
      spawnSync: options.verificationSpawnSync,
      nodeExecutable: options.nodeExecutable,
      evidencePath: evidencePaths.verification,
      mockUsed,
      now: options.now,
      limitations: options.verificationLimitations,
    });
    verificationReports.set(payload.taskId, report);
    return report;
  }

  async function architectHandler(payload = {}) {
    const scopes = Array.isArray(payload.allowedFileScope) ? payload.allowedFileScope : [];
    const files = analyzer.listSourceFiles()
      .filter((filePath) => !scopes.length || scopes.some((scope) =>
        filePath === scope || filePath.startsWith(`${scope.replace(/\/+$/, '')}/`)))
      .slice(0, 32);
    const analyzed = files.map((filePath) => ({ path: filePath, facts: analyzer.analyzeFile(filePath) }));
    return {
      analysisStatus: 'COMPLETED',
      objective: typeof payload.objective === 'string' ? payload.objective.slice(0, 512) : '',
      analyzedFileCount: analyzed.length,
      files: analyzed.map((entry) => ({
        path: entry.path,
        importCount: entry.facts.imports.length,
        exportCount: entry.facts.exports.length,
        declarationCount: entry.facts.declarations.length,
        imports: entry.facts.imports.slice(0, 16),
      })),
      findings: [],
      dependencies: analyzed.flatMap((entry) => entry.facts.imports.map((item) => ({
        source: entry.path,
        target: item.value,
        line: item.line,
        kind: item.type,
      }))),
    };
  }

  function compactVerification(report) {
    if (!report) return null;
    return verificationSummaryForMemory(report);
  }

  async function executeTaskViaService(taskId) {
    if (closed) throw new Error('Step 1 cycle is closed');
    const stepResult = await executionService.step();
    const controllerResult = stepResult.result;
    const actualTaskId = controllerResult && controllerResult.task && controllerResult.task.taskId
      ? controllerResult.task.taskId
      : controllerResult && controllerResult.taskId ? controllerResult.taskId : null;
    if (actualTaskId !== taskId) {
      throw Object.assign(new Error(`execution service selected ${actualTaskId || 'no task'} instead of ${taskId}`), {
        code: 'step1.execution_task_mismatch',
        details: { expectedTaskId: taskId, actualTaskId, resultStatus: controllerResult && controllerResult.status },
      });
    }
    const verification = stepResult.verification || verificationReports.get(taskId) || null;
    if (verification) verificationReports.set(taskId, verification);
    return { controllerResult, verification, serviceStatus: stepResult.service };
  }

  async function workerHandler(payload = {}) {
    if (typeof payload.taskId !== 'string') throw new TypeError('worker dispatch requires taskId');
    const execution = await executeTaskViaService(payload.taskId);
    return {
      taskId: payload.taskId,
      executionStatus: execution.controllerResult && execution.controllerResult.status || 'UNKNOWN',
      verificationStatus: execution.verification && execution.verification.status || null,
      passed: Boolean(execution.verification && execution.verification.testOutput &&
        execution.verification.testOutput.passed === true),
      failed: Boolean(execution.verification && execution.verification.testOutput &&
        execution.verification.testOutput.failed === true),
      verification: execution.verification,
      controllerResult: execution.controllerResult,
    };
  }

  dispatcher = createMinimalAgentDispatcher({
    statePath: dispatcherStatePath,
    now: options.now,
    handlers: {
      worker: workerHandler,
      tester: testerHandler,
      architect: architectHandler,
    },
  });

  async function verificationInCycleHook({ result }) {
    if (!result || !result.task || typeof result.task.taskId !== 'string') return null;
    const taskId = result.task.taskId;
    const task = ledger.get(taskId);
    if (!task) return null;
    const changes = workspaceManager.changes(taskId);
    const workspacePath = workspaceManager.workspacePath(taskId);
    const dispatchResult = await dispatcher.dispatch({
      taskId,
      taskType: 'test',
      phase: 'post_execution_verification',
      payload: {
        taskId,
        task,
        changedFiles: changes,
        workspacePath,
        explicitTests: options.explicitTests && options.explicitTests[taskId],
      },
    });
    const report = dispatchResult.result;
    verificationReports.set(taskId, report);
    if (cycleMemory.get(taskId)) {
      cycleMemory.update(taskId, { verification: compactVerification(report) });
      cycleMemory.stage(taskId, 'focused_verification_completed', {
        status: report.status,
        passed: report.testOutput && report.testOutput.passed === true,
        failed: report.testOutput && report.testOutput.failed === true,
        exitCode: report.testOutput && report.testOutput.exitCode,
        assertions: report.testOutput && report.testOutput.assertions,
        selectedTests: Array.isArray(report.selectedTests)
          ? report.selectedTests.map((entry) => entry.path) : [],
        evidencePath: report.evidencePath || evidencePaths.verification,
      });
    }
    return report;
  }

  executionService = createEngineeringExecutionService(
    createEngineeringController({
      statePath: path.join(stateRoot, 'engineering-controller.json'),
      ledger,
      checkpoints,
      workspaceManager,
      workerAdapter: options.workerAdapter,
      verificationPipeline,
      integrationManager,
      selectExecution,
      verifyRepositoryState(taskId, checkpoint) {
        try {
          return JSON.stringify(workspaceManager.fileState(taskId)) === JSON.stringify(checkpoint.repositoryState);
        } catch (_) {
          return false;
        }
      },
      reviewer: options.reviewer || (async ({ artifactDigest }) => ({
        reviewerId: 'step1-independent-review-not-established',
        decision: 'reject',
        artifactDigest,
        findings: ['Step 1 focused cycle does not establish independent review or approved integration.'],
      })),
      ...(options.planTask ? { planTask: options.planTask } : {}),
      ...(options.workerLifecycle ? { workerLifecycle: options.workerLifecycle } : {}),
      maxAttempts: options.maxAttempts || 4,
      maxCorrectionIterations: 0,
    }),
    {
      statePath: path.join(stateRoot, 'execution-service.json'),
      maxSteps: 4,
      autoContinue: false,
      retryDelayMs: 30000,
      continuationDelayMs: 1000,
      verificationInCycle: verificationInCycleHook,
    },
  );

  const fixLoop = createFixLoop({
    ledger,
    workspaceManager,
    maxFixAttempts,
    evidencePath: evidencePaths.fixLoop,
    async executeFixTask(fixTaskId, metadata) {
      if (!cycleMemory.get(fixTaskId)) {
        cycleMemory.update(fixTaskId, {
          taskType: 'fix',
          status: 'IN_PROGRESS',
          criticalDecision: null,
        });
        cycleMemory.stage(fixTaskId, 'fix_task_created', {
          originalTaskId: metadata && metadata.originalTaskId || null,
          attempt: metadata && metadata.attempt || 1,
        });
      } else {
        cycleMemory.stage(fixTaskId, 'fix_attempt_started', {
          attempt: metadata && metadata.attempt || null,
        });
      }
      const dispatchResult = await dispatcher.dispatch({
        taskId: fixTaskId,
        taskType: 'fix',
        phase: 'fix_loop_execution',
        payload: { taskId: fixTaskId },
      });
      const execution = dispatchResult.result;
      if (cycleMemory.get(fixTaskId)) {
        cycleMemory.update(fixTaskId, {
          verification: compactVerification(execution.verification),
          ledgerStatus: ledger.get(fixTaskId).status,
        });
        cycleMemory.stage(fixTaskId, 'fix_attempt_verified', {
          attempt: metadata && metadata.attempt || null,
          verificationStatus: execution.verification && execution.verification.status || null,
          passed: Boolean(execution.verification && execution.verification.testOutput &&
            execution.verification.testOutput.passed === true),
        });
      }
      return execution;
    },
  });

  function checkpointAndLedgerSnapshot(taskId) {
    const ledgerTask = ledger.get(taskId);
    let checkpoint = null;
    try { checkpoint = checkpoints.get(taskId); } catch (_) { checkpoint = null; }
    return { ledgerTask, checkpoint };
  }

  async function afterVerification(taskId, taskType, dispatchSummary, verification, extra = {}) {
    const resumed = extra.resumed === true;
    if (verification && verification.testOutput && verification.testOutput.passed === true) {
      cycleMemory.update(taskId, { status: 'COMPLETED' });
      cycleMemory.stage(taskId, resumed ? 'cycle_resumed_completed' : 'cycle_completed', {
        resolution: 'focused_tests_passed',
        exitCode: verification.testOutput.exitCode,
        assertions: verification.testOutput.assertions,
        executionRepeated: false,
      });
      return {
        taskId,
        status: 'COMPLETED',
        taskType,
        dispatch: dispatchSummary,
        verification,
        resumed,
        skipped: false,
        record: cycleMemory.get(taskId),
      };
    }

    if (!verification || verification.status === 'NO_FOCUSED_TESTS_SELECTED') {
      cycleMemory.update(taskId, {
        status: 'STOPPED_ERROR',
        error: {
          code: 'no_focused_tests_selected',
          message: 'Execution completed but no focused test was selected for verification.',
        },
      });
      cycleMemory.stage(taskId, 'cycle_stopped', { reason: 'no_focused_tests_selected' });
      return {
        taskId,
        status: 'STOPPED_ERROR',
        taskType,
        dispatch: dispatchSummary,
        verification,
        resumed,
        skipped: false,
        record: cycleMemory.get(taskId),
      };
    }

    cycleMemory.stage(taskId, 'fix_loop_started', {
      failedTests: (verification.failedTests || []).map((entry) => entry.path),
    });
    const fixResult = await fixLoop.run({
      originalTaskId: taskId,
      originalTask: ledger.get(taskId),
      failedTests: verification.failedTests || [],
    });
    fixLoopResults.set(taskId, fixResult);
    cycleMemory.update(taskId, {
      fixLoop: fixResult,
      status: fixResult.finalStatus === 'passed' ? 'COMPLETED_AFTER_FIX' : 'STOPPED_FIX_LOOP',
    });
    cycleMemory.stage(taskId, fixResult.finalStatus === 'passed'
      ? 'fix_loop_completed' : 'fix_loop_stopped', {
      fixTaskId: fixResult.fixTaskId,
      fixAttempts: fixResult.fixAttempts,
      finalStatus: fixResult.finalStatus,
      stopReason: fixResult.stopReason,
    });
    return {
      taskId,
      status: fixResult.finalStatus === 'passed' ? 'COMPLETED_AFTER_FIX' : 'STOPPED_FIX_LOOP',
      taskType,
      dispatch: dispatchSummary,
      verification,
      fixLoop: fixResult,
      resumed,
      skipped: false,
      record: cycleMemory.get(taskId),
    };
  }

  async function processTask(input = {}) {
    if (closed) throw new Error('Step 1 cycle is closed');
    if (!input || typeof input.taskId !== 'string' || !input.taskId) {
      throw new TypeError('taskId is required');
    }
    const taskId = input.taskId;
    const existing = cycleMemory.get(taskId);
    if (existing && cycleMemory.isFinal(taskId)) {
      cycleMemory.update(taskId, { skippedOnResume: true });
      cycleMemory.stage(taskId, 'idempotent_skip', {
        status: existing.status,
        completed: existing.completed === true,
      });
      return { taskId, status: existing.status, skipped: true, record: cycleMemory.get(taskId) };
    }
    const resuming = Boolean(existing && existing.status === 'PAUSED_STAGE');
    const criticalDecision = evaluateCriticalChange(input);
    if (!cycleMemory.get(taskId)) {
      cycleMemory.update(taskId, {
        taskType: input.taskType || null,
        status: 'IN_PROGRESS',
        criticalDecision,
      });
      cycleMemory.stage(taskId, 'task_received', {
        taskId,
        allowedFileScope: Array.isArray(input.allowedFileScope) ? input.allowedFileScope.slice() : [],
      });
    } else {
      cycleMemory.update(taskId, { criticalDecision });
    }
    cycleMemory.stage(taskId, 'critical_change_checked', {
      classification: criticalDecision.classification,
      action: criticalDecision.action,
      reason: criticalDecision.reason,
      categories: criticalDecision.categories,
    });
    if (criticalDecision.stop === true) {
      cycleMemory.update(taskId, { status: 'STOPPED_CRITICAL', ledgerStatus: null });
      cycleMemory.stage(taskId, 'critical_change_stopped', {
        reason: criticalDecision.reason,
        governanceRequired: criticalDecision.governanceRequired,
        executionDispatched: false,
      });
      return {
        taskId,
        status: 'STOPPED_CRITICAL',
        criticalDecision,
        dispatched: false,
        skipped: false,
        record: cycleMemory.get(taskId),
      };
    }
    const classification = dispatcher.classify(input);
    const taskType = existing && existing.taskType ? existing.taskType : (input.taskType || classification.taskType);

    if (resuming) {
      if (taskType !== 'code' && taskType !== 'fix') {
        throw new Error(`cannot resume paused stage for task type ${taskType}`);
      }
      cycleMemory.update(taskId, {
        ledgerStatus: ledger.get(taskId) ? ledger.get(taskId).status : existing.ledgerStatus,
      });
      cycleMemory.stage(taskId, 'resumed_from_persistent_memory', {
        checkpointRef: existing.checkpointRef || null,
        sessionBinding: existing.sessionBinding || null,
        verificationStatus: existing.verification && existing.verification.status || null,
        executionRepeated: false,
        verificationRepeated: false,
      });
      return afterVerification(
        taskId,
        taskType,
        existing.dispatch || null,
        existing.verification ? JSON.parse(JSON.stringify(existing.verification)) : null,
        { resumed: true },
      );
    }

    if (!cycleMemory.get(taskId).taskType) {
      cycleMemory.update(taskId, { taskType });
    }
    if (!ledger.get(taskId)) {
      ledger.add(ledgerInputFromTask(input, taskType));
    }
    cycleMemory.update(taskId, { ledgerStatus: ledger.get(taskId).status });
    cycleMemory.stage(taskId, 'task_registered', {
      taskType,
      classificationReason: input.taskType ? 'explicit_task_type' : classification.reason,
      ledgerStatus: ledger.get(taskId).status,
    });

    if (taskType === 'research') {
      const dispatchResult = await dispatcher.dispatch({
        taskId,
        taskType: 'research',
        phase: 'research_analysis',
        payload: {
          taskId,
          objective: input.description || input.objective || '',
          allowedFileScope: input.allowedFileScope || [],
        },
      });
      const analysis = dispatchResult.result;
      cycleMemory.update(taskId, {
        status: 'COMPLETED',
        ledgerStatus: ledger.get(taskId).status,
        dispatch: recordDispatchSummary(dispatchResult),
      });
      cycleMemory.stage(taskId, 'research_analysis_completed', {
        agent: dispatchResult.agent,
        analyzedFileCount: analysis.analyzedFileCount,
        files: (analysis.files || []).map((entry) => entry.path),
      });
      return {
        taskId,
        status: 'COMPLETED',
        taskType,
        dispatch: dispatchResult,
        analysis,
        skipped: false,
        record: cycleMemory.get(taskId),
      };
    }

    if (taskType === 'test') {
      if (!workspaceManager.get(taskId)) {
        workspaceManager.create(taskId, input.allowedFileScope, 'step1-test-dispatch');
      }
      const workspacePath = workspaceManager.workspacePath(taskId);
      const dispatchResult = await dispatcher.dispatch({
        taskId,
        taskType: 'test',
        phase: 'direct_test_task',
        payload: {
          taskId,
          task: ledger.get(taskId),
          changedFiles: input.changedFiles || [],
          workspacePath,
          explicitTests: input.explicitTests ||
            (Array.isArray(input.allowedFileScope) ? input.allowedFileScope : []),
        },
      });
      const report = dispatchResult.result;
      const passed = report.testOutput && report.testOutput.passed === true;
      cycleMemory.update(taskId, {
        status: passed ? 'COMPLETED' : 'STOPPED_ERROR',
        verification: compactVerification(report),
        ledgerStatus: ledger.get(taskId).status,
        dispatch: recordDispatchSummary(dispatchResult),
        ...(passed ? {} : { error: { code: 'test_task_failed', message: 'Direct test task failed.' } }),
      });
      cycleMemory.stage(taskId, passed ? 'test_task_passed' : 'test_task_failed', {
        agent: dispatchResult.agent,
        status: report.status,
        exitCode: report.testOutput && report.testOutput.exitCode,
        assertions: report.testOutput && report.testOutput.assertions,
      });
      return {
        taskId,
        status: passed ? 'COMPLETED' : 'STOPPED_ERROR',
        taskType,
        dispatch: dispatchResult,
        verification: report,
        skipped: false,
        record: cycleMemory.get(taskId),
      };
    }

    const dispatchResult = await dispatcher.dispatch({
      taskId,
      taskType: taskType === 'fix' ? 'fix' : 'code',
      phase: 'task_execution',
      payload: { taskId },
    });
    const execution = dispatchResult.result;
    const verification = execution.verification || verificationReports.get(taskId) || null;
    const snapshot = checkpointAndLedgerSnapshot(taskId);
    const binding = sessionBindingFrom(snapshot.ledgerTask, snapshot.checkpoint);
    const dispatchSummary = recordDispatchSummary(dispatchResult);
    cycleMemory.update(taskId, {
      verification: compactVerification(verification),
      ledgerStatus: snapshot.ledgerTask && snapshot.ledgerTask.status || null,
      checkpointRef: snapshot.ledgerTask && snapshot.ledgerTask.checkpointRef || null,
      sessionBinding: binding,
      dispatch: dispatchSummary,
    });
    cycleMemory.stage(taskId, 'execution_completed', {
      agent: dispatchResult.agent,
      executionStatus: execution.executionStatus,
      verificationStatus: verification && verification.status || null,
      ledgerStatus: snapshot.ledgerTask && snapshot.ledgerTask.status || null,
      checkpointRef: snapshot.ledgerTask && snapshot.ledgerTask.checkpointRef || null,
      sessionId: binding && binding.sessionId || null,
      attemptId: binding && binding.attemptId || null,
    });

    if (stopAfterStage === 'verification') {
      cycleMemory.update(taskId, { status: 'PAUSED_STAGE' });
      cycleMemory.stage(taskId, 'cycle_paused_after_verification', {
        checkpointRef: snapshot.ledgerTask && snapshot.ledgerTask.checkpointRef || null,
        verificationStatus: verification && verification.status || null,
        sessionBinding: binding,
      });
      return {
        taskId,
        status: 'PAUSED_STAGE',
        taskType,
        dispatch: dispatchSummary,
        verification,
        resumed: false,
        skipped: false,
        record: cycleMemory.get(taskId),
      };
    }

    return afterVerification(taskId, taskType, dispatchSummary, verification, { resumed: false });
  }

  function snapshot() {
    return {
      stateRoot,
      sourceRoot,
      workspaceRoot,
      evidencePaths,
      criticalDecisions: criticalDecisionLog.map((entry) => JSON.parse(JSON.stringify(entry))),
      dispatcherTrace: dispatcher.trace(),
      dispatcherTaskTypes: dispatcher.taskTypes(),
      dispatcherAgentMapping: dispatcher.agentMapping(),
      cycleRecords: cycleMemory.all(),
      ledgerTasks: ledger.list().map((task) => ({
        taskId: task.taskId,
        status: task.status,
        attemptCount: task.attemptCount,
        assignedAgent: task.assignedAgent,
        allowedFileScope: task.allowedFileScope,
        checkpointRef: task.checkpointRef,
        workerAttempt: task.workerAttempt,
        failureInfo: task.failureInfo,
        history: task.history.slice(-8),
      })),
      verificationReports: Array.from(verificationReports.entries()).map(([taskId, report]) => ({
        taskId,
        report: compactVerification(report),
      })),
      fixLoopResults: Array.from(fixLoopResults.entries()).map(([taskId, result]) => ({
        taskId,
        result,
      })),
    };
  }

  return Object.freeze({
    processTask,
    evaluateCriticalChange,
    executeTaskViaService,
    verificationInCycleHook,
    snapshot,
    getCycleRecord: (taskId) => cycleMemory.get(taskId),
    getVerificationReport: (taskId) => verificationReports.get(taskId) || null,
    getFixLoopResult: (taskId) => fixLoopResults.get(taskId) || null,
    criticalRules: criticalChangeControl.rules,
    governanceAuthorityStatus: criticalChangeControl.governanceAuthorityStatus,
    ledger,
    checkpoints,
    workspaceManager,
    integrationManager,
    dispatcher,
    criticalChangeControl,
    evidencePaths,
    mockUsed,
    async close() {
      if (closed) return;
      closed = true;
      try { await executionService.stop(); } catch (_) {}
      try { executionService.close(); } catch (_) {}
      try { dispatcher.close(); } catch (_) {}
      if (ownsIntegrationManager) try { integrationManager.close(); } catch (_) {}
      if (ownsWorkspaceManager) try { workspaceManager.close(); } catch (_) {}
      if (ownsLedger) try { ledger.close(); } catch (_) {}
      if (!ownsCheckpointManager) { /* externally owned checkpoint manager has no close */ }
    },
  });
}

module.exports = {
  createStep1AutomationCycle,
  createClosedGateVerificationPipeline,
  ledgerInputFromTask,
};

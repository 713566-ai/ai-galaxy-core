'use strict';

// Stage 4.2: bounded automatic fix-loop orchestration. It creates a persistent
// fix task, seeds its isolated workspace with the original failing workspace
// changes, dispatches it to the injected existing Worker contract, retests with
// real focused tests, and stops after a bounded number of repeated failures.
const fs = require('node:fs');
const path = require('node:path');

const DEFAULT_MAX_FIX_ATTEMPTS = 2;
const MAX_FAILED_TEST_REFERENCES = 32;

function safeRelative(value) {
  return typeof value === 'string' && value.length > 0 &&
    !path.isAbsolute(value) && !value.includes('\\') && !value.includes('\0') &&
    value.split('/').every((part) => part && part !== '.' && part !== '..');
}

function inside(root, candidate) {
  const resolvedRoot = path.resolve(root);
  const resolved = path.resolve(candidate);
  return resolved === resolvedRoot
    ? { absolute: resolved, relative: '' }
    : resolved.startsWith(`${resolvedRoot}${path.sep}`)
      ? { absolute: resolved, relative: path.relative(resolvedRoot, resolved).split(path.sep).join('/') }
      : null;
}

function normalizeFailedTests(failedTests) {
  const result = [];
  const seen = new Set();
  for (const entry of Array.isArray(failedTests) ? failedTests : []) {
    const reference = typeof entry === 'string'
      ? { path: entry }
      : entry && typeof entry === 'object'
        ? {
          path: entry.path || null,
          exitCode: Number.isInteger(entry.exitCode) ? entry.exitCode : null,
          assertions: Number.isInteger(entry.assertions) ? entry.assertions : null,
        }
        : null;
    if (!reference) continue;
    const key = JSON.stringify(reference);
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(reference);
    if (result.length >= MAX_FAILED_TEST_REFERENCES) break;
  }
  return result;
}

function createFixLoop(options = {}) {
  const ledger = options.ledger;
  const workspaceManager = options.workspaceManager;
  const executeFixTask = options.executeFixTask;
  const fsApi = options.fs || fs;
  if (!ledger || typeof ledger.add !== 'function' || typeof ledger.get !== 'function' ||
      typeof ledger.transition !== 'function') {
    throw new TypeError('persistent ledger is required for fix loop');
  }
  if (!workspaceManager || typeof workspaceManager.get !== 'function' ||
      typeof workspaceManager.create !== 'function' ||
      typeof workspaceManager.workspacePath !== 'function' ||
      typeof workspaceManager.changes !== 'function') {
    throw new TypeError('workspace manager is required for fix loop');
  }
  if (typeof executeFixTask !== 'function') throw new TypeError('executeFixTask callback is required');
  const maxFixAttempts = options.maxFixAttempts === undefined
    ? DEFAULT_MAX_FIX_ATTEMPTS : options.maxFixAttempts;
  if (!Number.isInteger(maxFixAttempts) || maxFixAttempts < 1 || maxFixAttempts > 8) {
    throw new TypeError('maxFixAttempts is invalid');
  }
  const evidencePath = typeof options.evidencePath === 'string' ? options.evidencePath : null;

  function fixTaskInput(originalTaskId, originalTask, failedTests) {
    const failedReferences = normalizeFailedTests(failedTests)
      .map((entry) => entry.path || 'unknown-test').join(', ');
    const scope = Array.isArray(originalTask.allowedFileScope)
      ? originalTask.allowedFileScope.slice() : [];
    if (!scope.length) throw new Error('original task has no allowed file scope');
    return {
      taskId: `${originalTaskId}-fix-1`,
      title: `Fix failed focused tests for ${originalTaskId}`.slice(0, 256),
      description: `Automatic bounded fix task for ${originalTaskId}. Failed focused tests: ${failedReferences || 'unspecified'}. Use only the existing allowed scope; do not change task scope or tests.`.slice(0, 8192),
      priority: Number.isInteger(originalTask.priority) ? originalTask.priority : 0,
      dependencies: [],
      allowedFileScope: scope,
      prohibitedOperations: Array.isArray(originalTask.prohibitedOperations)
        ? originalTask.prohibitedOperations.slice() : [],
      acceptanceCriteria: [
        'All failed focused tests pass in the original task workspace after bounded corrective work.',
        'Only files inside the existing allowedFileScope are changed.',
      ],
      requiredTests: [],
    };
  }

  function ensureFixWorkspace(originalTaskId, fixTaskId, originalTask) {
    const existing = workspaceManager.get(fixTaskId);
    if (existing) return workspaceManager.workspacePath(fixTaskId);
    if (!workspaceManager.get(originalTaskId)) {
      throw new Error(`original task workspace is unavailable: ${originalTaskId}`);
    }
    const created = workspaceManager.create(fixTaskId, originalTask.allowedFileScope, 'step1-fix-loop');
    const targetRoot = created.workspacePath;
    const sourceRoot = workspaceManager.workspacePath(originalTaskId);
    const changes = workspaceManager.changes(originalTaskId);
    for (const change of changes) {
      if (!safeRelative(change.path)) throw new Error(`unsafe changed path in original workspace: ${change.path}`);
      const scoped = originalTask.allowedFileScope.some((scope) =>
        change.path === scope || change.path.startsWith(`${scope}/`));
      if (!scoped) throw new Error(`changed path outside original scope: ${change.path}`);
      const sourceInside = inside(sourceRoot, path.resolve(sourceRoot, change.path));
      const targetInside = inside(targetRoot, path.resolve(targetRoot, change.path));
      if (!sourceInside || !targetInside || !targetInside.relative) {
        throw new Error(`fix workspace path escape: ${change.path}`);
      }
      if (change.kind === 'deleted') {
        if (fsApi.existsSync(targetInside.absolute)) fsApi.unlinkSync(targetInside.absolute);
        continue;
      }
      fsApi.mkdirSync(path.dirname(targetInside.absolute), { recursive: true, mode: 0o700 });
      const bytes = fsApi.readFileSync(sourceInside.absolute);
      fsApi.writeFileSync(targetInside.absolute, bytes, { mode: 0o600 });
    }
    return targetRoot;
  }

  async function run(input = {}) {
    const originalTaskId = input.originalTaskId;
    if (typeof originalTaskId !== 'string' || !originalTaskId) {
      throw new TypeError('originalTaskId is required');
    }
    const originalTask = input.originalTask || ledger.get(originalTaskId);
    if (!originalTask) throw new Error(`unknown original task: ${originalTaskId}`);
    const failedTests = normalizeFailedTests(input.failedTests);
    const fixTaskId = input.fixTaskId || `${originalTaskId}-fix-1`;
    const inputForFix = fixTaskInput(originalTaskId, originalTask, failedTests);
    inputForFix.taskId = fixTaskId;
    if (!ledger.get(fixTaskId)) ledger.add(inputForFix);
    const fixTask = ledger.get(fixTaskId);
    ensureFixWorkspace(originalTaskId, fixTaskId, originalTask);
    const attempts = [];
    let lastRetest = null;
    let finalStatus = 'failed';
    let stopReason = null;

    for (let attemptNumber = 1; attemptNumber <= maxFixAttempts; attemptNumber += 1) {
      if (attemptNumber > 1) {
        const latest = ledger.get(fixTaskId);
        if (latest.status === 'FAILED') {
          ledger.transition(fixTaskId, 'READY', {
            failureInfo: null,
            verificationResult: null,
          });
        } else if (latest.status !== 'READY' && latest.status !== 'ASSIGNED' &&
                   latest.status !== 'RETRY_WAIT') {
          finalStatus = 'stopped';
          stopReason = `fix_task_not_requeueable:${latest.status}`;
          break;
        }
      }
      let execution;
      try {
        execution = await executeFixTask(fixTaskId, { attempt: attemptNumber });
      } catch (error) {
        attempts.push({
          attempt: attemptNumber,
          executionStatus: 'DISPATCH_FAILED',
          errorCode: error && error.code || 'fix_dispatch_failed',
          error: String(error && error.message || 'fix dispatch failed').slice(0, 1024),
        });
        finalStatus = 'stopped';
        stopReason = `fix_dispatch_failed:${error && error.code || 'error'}`;
        break;
      }
      const retest = execution && execution.verification
        ? execution.verification
        : execution && execution.testOutput
          ? execution
          : null;
      lastRetest = retest;
      const attemptRecord = {
        attempt: attemptNumber,
        fixTaskId,
        executionStatus: execution && execution.controllerResult
          ? execution.controllerResult.status : (execution && execution.status) || 'UNKNOWN',
        verificationStatus: retest && retest.status || null,
        selectedTests: retest && Array.isArray(retest.selectedTests)
          ? retest.selectedTests.map((entry) => ({
            path: entry.path,
            passed: entry.passed === true,
            exitCode: entry.exitCode,
            assertions: entry.assertions,
            selectionReason: entry.selectionReason,
          }))
          : [],
        retestOutput: retest && retest.testOutput || null,
        failedTests: retest && retest.failedTests || [],
      };
      attempts.push(attemptRecord);
      if (!retest || !retest.testOutput ||
          retest.status === 'NO_FOCUSED_TESTS_SELECTED') {
        if (attemptNumber >= maxFixAttempts) {
          finalStatus = 'stopped';
          stopReason = 'retest_unavailable_after_max_fix_attempts';
        }
        continue;
      }
      if (retest.testOutput.passed === true) {
        finalStatus = 'passed';
        stopReason = null;
        break;
      }
      if (attemptNumber >= maxFixAttempts) {
        finalStatus = 'stopped';
        stopReason = 'repeated_failure_after_max_fix_attempts';
      }
    }

    return {
      schema: 'ai-galaxy.fix-loop.v1',
      originalTaskId,
      failedTests,
      fixTaskId,
      fixTaskStatus: ledger.get(fixTaskId).status,
      fixAttempts: attempts.length,
      maxFixAttempts,
      retestOutput: lastRetest && lastRetest.testOutput ? lastRetest.testOutput : null,
      finalStatus,
      stopReason,
      evidencePath,
      attempts,
    };
  }

  return Object.freeze({ run, maxFixAttempts });
}

module.exports = {
  createFixLoop,
  DEFAULT_MAX_FIX_ATTEMPTS,
  normalizeFailedTests,
};

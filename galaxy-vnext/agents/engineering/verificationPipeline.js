'use strict';

const path = require('node:path');
const { spawnSync } = require('node:child_process');

const DEFAULT_TIMEOUT_MS = 15000;
const MAX_FILES = 128;

function createVerificationPipeline(options = {}) {
  const workspaceManager = options.workspaceManager;
  const verificationRunner = options.verificationRunner || null;
  const productionSandbox = options.productionSandbox || null;
  const spawnImpl = options.spawnSync || spawnSync;
  const timeoutMs = options.timeoutMs || DEFAULT_TIMEOUT_MS;
  if (!workspaceManager || typeof workspaceManager.changes !== 'function' ||
      typeof workspaceManager.workspacePath !== 'function') throw new TypeError('workspaceManager is required');
  if (!Number.isInteger(timeoutMs) || timeoutMs < 100 || timeoutMs > 120000) throw new TypeError('timeoutMs is invalid');

  function verify(taskId, task) {
    if (!task || task.taskId !== taskId || !Array.isArray(task.allowedFileScope) ||
        !Array.isArray(task.requiredTests)) throw new TypeError('task verification contract is invalid');
    if (typeof workspaceManager.get === 'function') {
      const workspace = workspaceManager.get(taskId);
      const expected = task.allowedFileScope.slice().sort();
      const actual = workspace && workspace.scopes.slice().sort();
      if (!actual || expected.length !== actual.length || expected.some((scope, i) => scope !== actual[i])) {
        return {
          status: 'BLOCKED', verified: false,
          gates: { scope: 'failed', changedFiles: 'not_run', syntax: 'not_run', requiredTests: 'not_run', integration: 'not_run', security: 'not_run' },
          failureCode: 'verification.task_workspace_scope_mismatch',
          changedFiles: [],
        };
      }
    }
    let changes;
    try { changes = workspaceManager.changes(taskId); }
    catch (_) {
      return {
        status: 'BLOCKED',
        verified: false,
        gates: { scope: 'failed', changedFiles: 'not_run', syntax: 'not_run', requiredTests: 'not_run', integration: 'not_run', security: 'not_run' },
        failureCode: 'verification.scope_or_manifest_failed',
        changedFiles: [],
      };
    }
    if (changes.length > MAX_FILES) {
      return {
        status: 'BLOCKED', verified: false,
        gates: { scope: 'passed', changedFiles: 'failed', syntax: 'not_run', requiredTests: 'not_run', integration: 'not_run', security: 'not_run' },
        failureCode: 'verification.file_limit_exceeded', changedFiles: [],
      };
    }
    if (!changes.length) {
      return {
        status: 'BLOCKED', verified: false,
        gates: { scope: 'passed', changedFiles: 'failed', syntax: 'not_run', requiredTests: 'not_run', integration: 'not_run', security: 'not_run' },
        failureCode: 'verification.no_artifacts', changedFiles: [],
      };
    }
    const workspacePath = workspaceManager.workspacePath(taskId);
    let sandboxResult = null;
    if (productionSandbox && typeof productionSandbox.verify === 'function') {
      try { sandboxResult = productionSandbox.verify(taskId, task, task.requiredTests); }
      catch (error) {
        sandboxResult = { passed: false, failureCode: 'sandbox.runner_failed', checks: [error.code || 'sandbox.error'] };
      }
      if (!sandboxResult || sandboxResult.passed !== true) {
        return {
          status: 'BLOCKED', verified: false,
          gates: { scope: 'passed', changedFiles: 'passed', syntax: 'not_run', requiredTests: 'blocked', integration: 'not_run', security: 'failed', independentReview: 'pending', regression: 'not_run' },
          failureCode: sandboxResult && sandboxResult.failureCode || 'sandbox.failed',
          changedFiles: changes,
          sandboxResult,
        };
      }
    }
    const syntaxResults = [];
    for (const change of changes) {
      if (!change.path.endsWith('.js') || change.kind === 'deleted') continue;
      const result = spawnImpl(process.execPath, ['--check', path.resolve(workspacePath, change.path)], {
        cwd: workspacePath, shell: false, encoding: 'utf8', timeout: timeoutMs, maxBuffer: 64 * 1024,
      });
      syntaxResults.push({
        path: change.path,
        status: result.status === 0 && !result.error ? 'passed' : 'failed',
        failureCode: result.error ? (result.error.code || 'syntax_check_error') :
          result.status === 0 ? null : 'syntax_error',
      });
    }
    const syntaxPassed = syntaxResults.every((result) => result.status === 'passed');
    const testsRequired = task.requiredTests.length > 0;
    let runnerResult = null;
    if (testsRequired && verificationRunner &&
        typeof verificationRunner.run === 'function') {
      try { runnerResult = verificationRunner.run(taskId, task, changes); }
      catch (error) {
        runnerResult = {
          passed: false,
          failureCode: 'verification.runner_failed',
          failures: [{ code: error.code || 'runner.error', message: String(error.message || 'runner failed').slice(0, 256) }],
        };
      }
    }
    const testsState = testsRequired
      ? runnerResult && runnerResult.passed === true ? 'passed' : 'blocked'
      : 'blocked_no_approved_suite';
    const integrationState = runnerResult && runnerResult.integrationPreflight
      ? 'passed' : 'not_run';
    const checksPassed = syntaxPassed && testsRequired &&
      runnerResult && runnerResult.passed === true && integrationState === 'passed';
    return {
      status: checksPassed ? 'VERIFIED_PENDING_REVIEW' : 'BLOCKED',
      verified: checksPassed,
      acceptanceReady: false,
      gates: {
        scope: 'passed',
        changedFiles: 'passed',
        syntax: syntaxPassed ? 'passed' : 'failed',
        requiredTests: testsState,
        integration: integrationState,
        security: checksPassed ? 'passed' : 'not_run',
        independentReview: 'pending',
        regression: checksPassed ? 'passed' : 'not_run',
      },
      syntaxResults,
      changedFiles: changes,
      runnerResult,
      limitation: checksPassed
        ? 'Approved structural suite passed. Independent review must pass before integration.'
        : testsRequired
          ? 'An approved verification suite or integration preflight failed.'
          : 'No approved verification suite was selected; integration is blocked.',
    };
  }
  return Object.freeze({ verify });
}

module.exports = { createVerificationPipeline, DEFAULT_TIMEOUT_MS, MAX_FILES };

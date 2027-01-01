'use strict';

const { createCodeVerificationRunner } = require('./codeVerificationRunner');

function createProductionCodeSandbox(options = {}) {
  const workspaceManager = options.workspaceManager;
  if (!workspaceManager) throw new TypeError('workspaceManager is required');
  const verificationRunner = createCodeVerificationRunner({
    workspaceManager,
    fs: options.fs,
    spawnSync: options.spawnSync,
    timeoutMs: options.timeoutMs,
    tempRoot: options.tempRoot,
  });

  function verify(taskId, task, requestedTests = []) {
    if (options.mockExecution === true || options.dryRun === true) {
      return Object.freeze({
        version: 1,
        passed: false,
        failureCode: 'sandbox.mock_execution_not_accepted',
        checks: ['mock_disabled'],
      });
    }
    if (!Array.isArray(requestedTests)) {
      return Object.freeze({ version: 1, passed: false,
        failureCode: 'sandbox.invalid_test_contract', checks: [] });
    }
    return verificationRunner.run(taskId, task, requestedTests);
  }

  return Object.freeze({
    verify,
    classification: 'NODE_PERMISSION_SANDBOX_PLUS_SCOPECHECK',
    osLevelSandbox: false,
  });
}

module.exports = { createProductionCodeSandbox };

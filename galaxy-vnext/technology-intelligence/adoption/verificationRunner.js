'use strict';

const fs = require('fs');
const { execFileSync } = require('child_process');
const { sha256Text } = require('./adoptionSchema');
const { resolveSafeWorkspacePath } = require('./adoptionPolicy');

const DEFAULT_TRUSTED_TEST_ALLOWLIST = Object.freeze([
  'tests/phase2-android-limits.js',
  'tests/phase2-compaction.js',
  'tests/phase2-security.js',
  'tests/phase2-storage.js',
  'tests/phase2-wal-crash.js',
  'tests/phase2-wdrr.js',
  'tests/phase3-hardening.js',
  'tests/phase3-runtime.js',
  'tests/phase4-agents.js',
  'tests/phase4-1-runtime.js',
  'tests/phase5-0-c-evaluation.js',
  'tests/phase5-0c-evaluation.js',
  'tests/phase5-0d-sandbox.js',
  'tests/phase5-0e-devagent.js',
  'tests/phase5-0f-adoption.js',
]);

function runVerification(adoption, workspaceRoot, options = {}) {
  const checks = [];
  let incomplete = false;
  let failed = false;

  // 1. Verify integrity of applied files. node --check parses JavaScript only;
  // it does not execute changed code.
  for (const applied of adoption.appliedFiles || []) {
    const check = resolveSafeWorkspacePath(applied.path, workspaceRoot);
    if (!check.safe || !fs.existsSync(check.absPath)) {
      failed = true;
      checks.push({ name: 'integrity:' + applied.path, status: 'failed', reason: 'missing_applied_file' });
      continue;
    }
    const actualHash = sha256Text(fs.readFileSync(check.absPath, 'utf8'));
    if (actualHash !== applied.appliedHash) {
      failed = true;
      checks.push({ name: 'integrity:' + applied.path, status: 'failed', reason: 'hash_mismatch' });
    } else {
      checks.push({ name: 'integrity:' + applied.path, status: 'passed' });
    }

    if (applied.path.endsWith('.js')) {
      try {
        execFileSync(process.execPath, ['--check', check.absPath], {
          stdio: 'pipe',
          timeout: 5000,
          windowsHide: true,
        });
        checks.push({ name: 'syntax:' + applied.path, status: 'passed' });
      } catch (error) {
        failed = true;
        checks.push({ name: 'syntax:' + applied.path, status: 'failed', reason: error.message });
      }
    }
  }

  // 2. Test scripts are never executed in-process or on the host workspace.
  // CI or a separately authorized OS-isolated runner must execute them.
  const requestedTests = Array.isArray(options.targetedTests) ? options.targetedTests : [];
  const maxRequestedTests = 20;
  if (requestedTests.length > maxRequestedTests) {
    incomplete = true;
    checks.push({
      name: 'targeted_tests',
      status: 'blocked_limit_exceeded',
      reason: 'Maximum targeted test references exceeded',
    });
  }

  for (const testRel of requestedTests.slice(0, maxRequestedTests)) {
    const norm = String(testRel || '').replace(/\\/g, '/');
    const testPath = resolveSafeWorkspacePath(norm, workspaceRoot);
    if (!testPath.safe) {
      incomplete = true;
      checks.push({
        name: 'test:' + norm,
        status: 'incomplete',
        reason: 'unsafe_test_path:' + testPath.reason,
      });
      continue;
    }

    if (!DEFAULT_TRUSTED_TEST_ALLOWLIST.includes(norm)) {
      incomplete = true;
      checks.push({
        name: 'test:' + norm,
        status: 'blocked_not_allowlisted',
        reason: 'Test path is not in the immutable built-in allowlist',
      });
      continue;
    }

    incomplete = true;
    checks.push({
      name: 'test:' + norm,
      status: 'blocked_requires_isolated_runner',
      reason: 'Test scripts are not executed by the local adoption process; run the trusted suite in CI or an authorized OS-isolated runner',
    });
  }

  let overallStatus = 'passed';
  if (failed) overallStatus = 'failed';
  else if (incomplete || checks.length === 0) overallStatus = 'verification_incomplete';

  return {
    status: overallStatus,
    checks,
    verifiedAt: new Date(Number.isFinite(options.nowMs) ? options.nowMs : Date.now()).toISOString(),
  };
}

module.exports = {
  runVerification,
  DEFAULT_TRUSTED_TEST_ALLOWLIST,
};

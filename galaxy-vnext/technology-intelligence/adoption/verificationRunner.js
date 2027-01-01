'use strict';

const fs = require('fs');
const { execFileSync } = require('child_process');
const { sha256Text } = require('./adoptionSchema');
const { resolveSafeWorkspacePath } = require('./adoptionPolicy');

const DEFAULT_TRUSTED_TEST_PREFIX = 'tests/phase';

function runVerification(adoption, workspaceRoot, options = {}) {
  const checks = [];
  let incomplete = false;
  let failed = false;

  // 1. Verify integrity of applied files
  for (const applied of adoption.appliedFiles || []) {
    const check = resolveSafeWorkspacePath(applied.path, workspaceRoot);
    if (!check.safe || !fs.existsSync(check.absPath)) {
      failed = true;
      checks.push({ name: `integrity:${applied.path}`, status: 'failed', reason: 'missing_applied_file' });
      continue;
    }
    const actualHash = sha256Text(fs.readFileSync(check.absPath, 'utf8'));
    if (actualHash !== applied.appliedHash) {
      failed = true;
      checks.push({ name: `integrity:${applied.path}`, status: 'failed', reason: 'hash_mismatch' });
    } else {
      checks.push({ name: `integrity:${applied.path}`, status: 'passed' });
    }

    // 2. Run node --check on changed .js files (trusted built-in check)
    if (applied.path.endsWith('.js')) {
      try {
        execFileSync(process.execPath, ['--check', check.absPath], { stdio: 'pipe', timeout: 5000 });
        checks.push({ name: `syntax:${applied.path}`, status: 'passed' });
      } catch (e) {
        failed = true;
        checks.push({ name: `syntax:${applied.path}`, status: 'failed', reason: e.message });
      }
    }
  }

  // 3. Trusted local test allowlist ONLY (never execute commands from external proposals/README)
  const requestedTests = Array.isArray(options.targetedTests) ? options.targetedTests : [];
  const allowlistedTests = Array.isArray(options.allowedTests) ? options.allowedTests : null;

  for (const testRel of requestedTests) {
    const norm = String(testRel || '').replace(/\\/g, '/');
    const isAllowlisted = allowlistedTests
      ? allowlistedTests.includes(norm)
      : (norm.startsWith(DEFAULT_TRUSTED_TEST_PREFIX) && norm.endsWith('.js') && !norm.includes('run-tests.js'));

    if (!isAllowlisted) {
      incomplete = true;
      checks.push({
        name: `test:${norm}`,
        status: 'blocked_not_allowlisted',
        reason: 'Command/test is not in trusted local allowlist',
      });
      continue;
    }

    const testPath = resolveSafeWorkspacePath(norm, workspaceRoot);
    if (!testPath.safe) {
      incomplete = true;
      checks.push({
        name: `test:${norm}`,
        status: 'incomplete',
        reason: `unsafe_test_path:${testPath.reason}`,
      });
      continue;
    }
    if (!fs.existsSync(testPath.absPath)) {
      incomplete = true;
      checks.push({ name: `test:${norm}`, status: 'incomplete', reason: 'test_file_not_found' });
      continue;
    }

    try {
      execFileSync(process.execPath, [testPath.absPath], { cwd: workspaceRoot, stdio: 'pipe', timeout: 10000 });
      checks.push({ name: `test:${norm}`, status: 'passed' });
    } catch (e) {
      failed = true;
      checks.push({ name: `test:${norm}`, status: 'failed', reason: e.message });
    }
  }

  // 4. Optional custom local verifier hook (for isolated test harnesses)
  if (typeof options.customVerifier === 'function') {
    try {
      const customRes = options.customVerifier(adoption, workspaceRoot);
      if (!customRes || customRes.passed !== true) {
        failed = true;
        checks.push({ name: 'custom_verifier', status: 'failed', reason: (customRes && customRes.reason) || 'failed' });
      } else {
        checks.push({ name: 'custom_verifier', status: 'passed' });
      }
    } catch (e) {
      failed = true;
      checks.push({ name: 'custom_verifier', status: 'failed', reason: e.message });
    }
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

module.exports = { runVerification };

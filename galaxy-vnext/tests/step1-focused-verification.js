'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {
  selectFocusedTests,
  runFocusedVerification,
} = require('../agents/engineering/focusedVerification');
const {
  createFixtureSource,
  CORRECT_CALC,
  WRONG_CALC_A,
} = require('./step1-cycle-fixture');

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'galaxy-step1-focused-'));
try {
  const source = path.join(root, 'source');
  createFixtureSource(source);
  const workspace = path.join(root, 'workspace');
  fs.cpSync(source, workspace, { recursive: true });

  const selection = selectFocusedTests({
    workspacePath: workspace,
    changedFiles: [{ path: 'src/calc.js', kind: 'modified' }],
  });
  assert.equal(selection.length, 1);
  assert.equal(selection[0].path, 'tests/calc.test.js');
  assert.ok(selection[0].reasons.some((reason) => reason === 'test_naming_convention:src/calc.js' ||
    reason === 'test_imports_changed_file:src/calc.js'));
  assert.ok(selection[0].selectionReason.length > 0);

  fs.writeFileSync(path.join(workspace, 'src', 'calc.js'), CORRECT_CALC);
  const evidencePath = path.join(root, 'verification-in-cycle-evidence.json');
  const passed = runFocusedVerification({
    taskId: 'focused-pass',
    workspacePath: workspace,
    changedFiles: [{ path: 'src/calc.js', kind: 'modified' }],
    evidencePath,
  });
  assert.equal(passed.status, 'PASSED');
  assert.equal(passed.testOutput.passed, true);
  assert.equal(passed.testOutput.failed, false);
  assert.equal(passed.testOutput.exitCode, 0);
  assert.ok(Number.isInteger(passed.testOutput.assertions) && passed.testOutput.assertions >= 2);
  assert.ok(!Number.isNaN(Date.parse(passed.testOutput.timestamp)));
  assert.equal(passed.selectedTests.length, 1);
  assert.equal(passed.selectedTests[0].passed, true);
  assert.equal(passed.evidencePath, evidencePath);
  assert.equal(passed.mockUsed.verificationMocked, false);
  assert.ok(passed.limitations.some((line) => line.includes('local feedback only')));

  fs.writeFileSync(path.join(workspace, 'src', 'calc.js'), WRONG_CALC_A);
  const failed = runFocusedVerification({
    taskId: 'focused-fail',
    workspacePath: workspace,
    changedFiles: [{ path: 'src/calc.js', kind: 'modified' }],
  });
  assert.equal(failed.status, 'FAILED');
  assert.equal(failed.testOutput.passed, false);
  assert.equal(failed.testOutput.failed, true);
  assert.equal(failed.testOutput.exitCode, 1);
  assert.equal(failed.failedTests.length, 1);
  assert.equal(failed.failedTests[0].path, 'tests/calc.test.js');
  assert.ok(failed.attempts === undefined);
  assert.ok(failed.testOutput.assertions >= 1);

  const direct = runFocusedVerification({
    taskId: 'focused-direct',
    workspacePath: workspace,
    changedFiles: [],
    explicitTests: ['tests/health.test.js'],
  });
  assert.equal(direct.status, 'PASSED');
  assert.equal(direct.testOutput.assertions, 1);
  assert.equal(direct.selectedTests[0].selectionReason, 'explicit_task_focused_tests');

  const none = runFocusedVerification({
    taskId: 'focused-none',
    workspacePath: workspace,
    changedFiles: [{ path: 'README.md', kind: 'modified' }],
  });
  assert.equal(none.status, 'NO_FOCUSED_TESTS_SELECTED');
  assert.equal(none.testOutput.passed, false);
  assert.equal(none.testOutput.failed, true);
  assert.equal(none.testOutput.exitCode, null);
  assert.equal(none.selectedTests.length, 0);

  console.log('step1 focused verification: ok (real child tests, assertions, selection, pass/fail)');
} finally {
  fs.rmSync(root, { recursive: true, force: true });
}

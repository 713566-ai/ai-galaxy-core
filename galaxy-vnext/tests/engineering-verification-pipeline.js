'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createWorkspaceManager } = require('../agents/engineering/workspaceManager');
const { createVerificationPipeline } = require('../agents/engineering/verificationPipeline');

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'galaxy-eng-verification-'));
const source = path.join(root, 'source');
fs.mkdirSync(path.join(source, 'src'), { recursive: true });
fs.writeFileSync(path.join(source, 'src', 'module.js'), 'module.exports = 1;\n');

try {
  const workspaces = createWorkspaceManager(source, path.join(root, 'workspaces'));
  const workspace = workspaces.create('verify-task', ['src'], 'worker');
  fs.writeFileSync(path.join(workspace.workspacePath, 'src', 'module.js'), 'const = ;\n');
  const pipeline = createVerificationPipeline({ workspaceManager: workspaces });
  const baseTask = {
    taskId: 'verify-task', allowedFileScope: ['src'], requiredTests: [],
  };
  const syntaxFailure = pipeline.verify('verify-task', baseTask);
  assert.equal(syntaxFailure.verified, false);
  assert.equal(syntaxFailure.gates.syntax, 'failed');
  fs.writeFileSync(path.join(workspace.workspacePath, 'src', 'module.js'), 'module.exports = 2;\n');
  const partialPass = pipeline.verify('verify-task', baseTask);
  assert.equal(partialPass.status, 'BLOCKED');
  assert.equal(partialPass.verified, false);
  assert.equal(partialPass.acceptanceReady, false);
  const testsRequired = pipeline.verify('verify-task', {
    ...baseTask, requiredTests: ['tests/required.js'],
  });
  assert.equal(testsRequired.status, 'BLOCKED');
  assert.equal(testsRequired.gates.requiredTests, 'blocked');
  assert.equal(testsRequired.syntaxResults[0].status, 'passed');
  workspaces.close();
  console.log('engineering verification pipeline: ok (unapproved suites block; no task code is executed)');
} finally {
  fs.rmSync(root, { recursive: true, force: true });
}

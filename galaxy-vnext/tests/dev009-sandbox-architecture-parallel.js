'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { createWorkspaceManager } = require('../agents/engineering/workspaceManager');
const { createProductionCodeSandbox } = require('../agents/engineering/productionCodeSandbox');
const { createArchitectureModel } = require('../agents/engineering/architectureModel');
const { createRepositoryAnalyzer } = require('../agents/engineering/repositoryAnalyzer');

async function main() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'galaxy-dev009-sandbox-'));
  try {
    const source = path.join(root, 'source');
    fs.mkdirSync(path.join(source, 'src'), { recursive: true });
    fs.writeFileSync(path.join(source, 'src', 'sample.js'), 'module.exports = { ok: true };\n');
    const manager = createWorkspaceManager(source, path.join(root, 'workspaces'));
    manager.create('dev009-task', ['src'], 'dev009-executor');
    fs.writeFileSync(path.join(manager.workspacePath('dev009-task'), 'src', 'sample.js'),
      'module.exports = { ok: true, verified: true };\n');

    const sandbox = createProductionCodeSandbox({ workspaceManager: manager, timeoutMs: 5000 });
    assert.equal(sandbox.osLevelSandbox, false,
      'Node permission guard must not be advertised as an OS-level sandbox');
    const report = sandbox.verify('dev009-task', {
      taskId: 'dev009-task', allowedFileScope: ['src'], requiredTests: ['engineering-code-verification-runner-v1'],
    }, ['engineering-code-verification-runner-v1']);
    assert.equal(report.passed, false,
      'existing code verifier remains opt-in and will not pass without its approved suite setup');

    const mocked = createProductionCodeSandbox({ workspaceManager: manager, mockExecution: true });
    assert.equal(mocked.verify('dev009-task', {
      taskId: 'dev009-task', allowedFileScope: ['src'], requiredTests: [],
    }).failureCode, 'sandbox.mock_execution_not_accepted');

    const architecturePath = path.join(root, 'architecture-model.json');
    const model = createArchitectureModel({
      repositoryAnalyzer: createRepositoryAnalyzer(source),
      filePath: architecturePath,
    });
    const rebuilt = model.rebuild({
      workspacePath: source,
      entryPoints: ['agents/engineering/engineeringRuntimeFactory.js', 'agents/engineering/providerRouter.js'],
    });
    assert.equal(rebuilt.version, 1,
      'architecture snapshot must preserve the persisted model version');
    assert.ok(rebuilt.repositoryAnalysis);
    assert.ok(Array.isArray(rebuilt.modules));
    assert.ok(Array.isArray(rebuilt.dependencyEdges));
    assert.ok(Array.isArray(rebuilt.contracts));
    assert.ok(Array.isArray(rebuilt.domains));
    assert.deepEqual(model.queryGaps(['src/sample.js', 'src/not-present.js']), [
      { path: 'src/sample.js', status: 'present' },
      { path: 'src/not-present.js', status: 'missing' },
    ]);
    assert.deepEqual(rebuilt.entryPoints,
      ['agents/engineering/engineeringRuntimeFactory.js', 'agents/engineering/providerRouter.js']);

    const reopened = createArchitectureModel({
      repositoryAnalyzer: createRepositoryAnalyzer(source),
      filePath: architecturePath,
    });
    assert.deepEqual(reopened.snapshot().entryPoints, rebuilt.entryPoints);

    const trace = {
      sandboxClassification: sandbox.classification,
      osLevelSandbox: sandbox.osLevelSandbox,
      sandboxStatus: report.passed ? 'verified' : 'fail_closed',
      sandboxFailureCode: report.failureCode,
      mockRejected: true,
      architectureEntries: rebuilt.entryPoints,
      architecturePersistedAndReopened: true,
      timestamp: new Date().toISOString(),
    };
    const evidenceRoot = '/data/data/com.termux/files/usr/tmp/opencode/ai-galaxy-evidence';
    fs.mkdirSync(evidenceRoot, { recursive: true, mode: 0o700 });
    const json = JSON.stringify(trace, null, 2);
    const tracePath = path.join(evidenceRoot, 'dev009-sandbox-architecture-parallel.json');
    fs.writeFileSync(tracePath, json, { mode: 0o600 });
    console.log(`DEV-009/010 parallel blockers: sandbox architecture status trace=${tracePath}; sha256=${crypto.createHash('sha256').update(json).digest('hex')}`);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});

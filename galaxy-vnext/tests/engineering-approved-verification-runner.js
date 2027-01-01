'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createWorkspaceManager } = require('../agents/engineering/workspaceManager');
const { createIntegrationManager } = require('../agents/engineering/integrationManager');
const { createApprovedVerificationRunner } = require('../agents/engineering/approvedVerificationRunner');
const { createVerificationPipeline } = require('../agents/engineering/verificationPipeline');

function task(requiredTests = ['engineering-doc-v1']) {
  return {
    taskId: 'approved-doc-check',
    title: 'Document provider recovery',
    description: 'Add a provider recovery section to the runtime guide.',
    allowedFileScope: ['docs/ENGINEERING_RUNTIME.md'],
    acceptanceCriteria: ['The approved section headings and recovery terms exist.'],
    requiredTests,
  };
}

function taskPriorityProfile() {
  return {
    taskId: 'approved-agent-task-priority',
    title: 'Bound task priorities',
    description: 'Keep Agent task priorities finite and within their supported range.',
    allowedFileScope: ['agents/tasks.js'],
    acceptanceCriteria: ['Non-finite priorities are rejected or normalized; finite in-range values are preserved.'],
    requiredTests: ['engineering-agent-task-priority-v1'],
  };
}

function runtimeFactoryProfile() {
  return {
    taskId: 'approved-runtime-factory',
    title: 'Verify autonomous runtime composition',
    description: 'Run the bounded engineering runtime factory regression suite.',
    allowedFileScope: ['tests/engineering-runtime-factory.js'],
    acceptanceCriteria: ['The autonomous runtime factory regression suite passes.'],
    requiredTests: ['engineering-runtime-factory-v1'],
  };
}

function managedServiceProfile() {
  return {
    taskId: 'approved-managed-local-service',
    title: 'Verify OpenCode v2 lifecycle health',
    description: 'Run the bounded managed local service regression suite.',
    allowedFileScope: ['tests/engineering-managed-local-service.js'],
    acceptanceCriteria: ['The managed service lifecycle regression suite passes.'],
    requiredTests: ['engineering-managed-local-service-v1'],
  };
}

function main() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'galaxy-approved-verification-'));
  const source = path.join(root, 'source');
  const workspaceRoot = path.join(root, 'workspaces');
  fs.mkdirSync(path.join(source, 'docs'), { recursive: true });
  fs.mkdirSync(path.join(source, 'agents'), { recursive: true });
  fs.mkdirSync(path.join(source, 'kernel'), { recursive: true });
  fs.mkdirSync(path.join(source, 'tests'), { recursive: true });
  fs.copyFileSync(path.resolve(__dirname, '../agents/tasks.js'), path.join(source, 'agents/tasks.js'));
  for (const dependency of ['constants.js', 'state.js']) {
    fs.copyFileSync(path.resolve(__dirname, `../agents/${dependency}`),
      path.join(source, 'agents', dependency));
  }
  for (const dependency of ['errors.js', 'canonical.js']) {
    fs.copyFileSync(path.resolve(__dirname, `../kernel/${dependency}`),
      path.join(source, 'kernel', dependency));
  }
  fs.copyFileSync(path.join(__dirname, 'engineering-agent-task-priority.js'),
    path.join(source, 'tests/engineering-agent-task-priority.js'));
  for (const dependency of [
    'agents/engineering/engineeringRuntimeFactory.js',
    'agents/engineering/managedLocalService.js',
    'agents/engineering/openCodeCliProvider.js',
    'agents/engineering/providerRouter.js',
    'agents/engineering/workspaceManager.js',
    'agents/engineering/integrationManager.js',
  ]) {
    const target = path.join(source, dependency);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.copyFileSync(path.resolve(__dirname, '..', dependency), target);
  }
  fs.copyFileSync(path.join(__dirname, 'engineering-runtime-factory.js'),
    path.join(source, 'tests/engineering-runtime-factory.js'));
  fs.copyFileSync(path.join(__dirname, 'engineering-managed-local-service.js'),
    path.join(source, 'tests/engineering-managed-local-service.js'));
  const target = path.join(source, 'docs/ENGINEERING_RUNTIME.md');
  fs.writeFileSync(target, [
    '# Engineering execution runtime',
    '## Start',
    'Start with an Ollama model.',
    '## Current acceptance boundary',
    'Do not retry quota failures.',
    '## Provider recovery',
    'Persist a checkpoint and resume later.',
    '',
  ].join('\n'));
  const workspaces = createWorkspaceManager(source, workspaceRoot);
  const integration = createIntegrationManager(source, path.join(root, 'backups'), {
    workspaceManager: workspaces,
  });
  try {
    workspaces.create('approved-doc-check', ['docs/ENGINEERING_RUNTIME.md'], 'test-worker');
    fs.appendFileSync(
      path.join(workspaces.workspacePath('approved-doc-check'), 'docs/ENGINEERING_RUNTIME.md'),
      '\nThe controller saves a checkpoint before a later resume.\n',
    );
    const runner = createApprovedVerificationRunner({
      workspaceManager: workspaces, integrationManager: integration, sourceRoot: source,
    });
    const changes = workspaces.changes('approved-doc-check');
    const result = runner.run('approved-doc-check', task(), changes);
    assert.equal(result.passed, true);
    assert.equal(result.suites[0].status, 'passed');
    assert.equal(result.execution.includes('no shell'), true);
    const pipeline = createVerificationPipeline({
      workspaceManager: workspaces, verificationRunner: runner,
    });
    assert.equal(pipeline.verify('approved-doc-check', task()).verified, true);
    assert.equal(integration.preflight({
      taskId: 'approved-doc-check', allowedFileScope: task().allowedFileScope,
    }).ok, true);

    workspaces.create('approved-agent-task-priority', ['agents/tasks.js'], 'test-worker');
    fs.appendFileSync(
      path.join(workspaces.workspacePath('approved-agent-task-priority'), 'agents/tasks.js'),
      '\n// task priority profile fixture\n',
    );
    const sourceTask = taskPriorityProfile();
    const sourceResult = runner.run(
      sourceTask.taskId, sourceTask, workspaces.changes(sourceTask.taskId),
    );
    assert.equal(sourceResult.passed, true,
      'the approved source test must exercise the workspace implementation');
    assert.equal(sourceResult.suites[0].suiteId, 'engineering-agent-task-priority-v1');
    assert.deepEqual(sourceResult.suites[0].failures, []);
    assert.equal(integration.preflight({
      taskId: sourceTask.taskId, allowedFileScope: sourceTask.allowedFileScope,
    }).ok, true);

    workspaces.create('approved-runtime-factory', ['tests/engineering-runtime-factory.js'], 'test-worker');
    fs.writeFileSync(
      path.join(workspaces.workspacePath('approved-runtime-factory'), 'tests/engineering-runtime-factory.js'),
      "'use strict';\n",
    );
    const runtimeTask = runtimeFactoryProfile();
    const runtimeRunner = createApprovedVerificationRunner({
      workspaceManager: workspaces, integrationManager: integration,
      sourceRoot: path.resolve(__dirname, '..'),
    });
    const runtimeResult = runtimeRunner.run(
      runtimeTask.taskId, runtimeTask, workspaces.changes(runtimeTask.taskId),
    );
    assert.equal(runtimeResult.passed, true,
      'the approved project suite runs only the fixed factory regression test');
    assert.equal(runtimeResult.suites[0].suiteId, 'engineering-runtime-factory-v1');
    assert.deepEqual(runtimeResult.suites[0].failures, []);

    workspaces.create('approved-managed-local-service',
      ['tests/engineering-managed-local-service.js'], 'test-worker');
    fs.writeFileSync(
      path.join(workspaces.workspacePath('approved-managed-local-service'),
        'tests/engineering-managed-local-service.js'),
      "'use strict';\n",
    );
    const managedTask = managedServiceProfile();
    const managedResult = runtimeRunner.run(
      managedTask.taskId, managedTask, workspaces.changes(managedTask.taskId),
    );
    assert.equal(managedResult.passed, true,
      'the approved managed service suite runs only its fixed project regression test');
    assert.equal(managedResult.suites[0].suiteId, 'engineering-managed-local-service-v1');

    const unapproved = runner.run(
      'approved-doc-check', task(['node -e arbitrary']), changes,
    );
    assert.equal(unapproved.passed, false);
    assert.equal(unapproved.failureCode, 'verification.unapproved_suite');

    fs.appendFileSync(target, 'conflicting source edit\n');
    const stale = runner.run('approved-doc-check', task(), changes);
    assert.equal(stale.passed, false);
    assert.equal(stale.failures.some((failure) =>
      failure.code === 'verification.integration_preflight_failed'), true);
    console.log('approved verification runner: ok (separate docs/source profiles, fixed workspace regression test, stale base blocked)');
  } finally {
    integration.close();
    workspaces.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
}

try { main(); }
catch (error) {
  console.error(error.stack || error.message);
  process.exitCode = 1;
}

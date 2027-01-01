'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'galaxy-eng-controlled-e2e-'));
const source = path.join(root, 'source');
fs.mkdirSync(path.join(source, 'out'), { recursive: true });
fs.writeFileSync(path.join(source, 'out', 'one.txt'), 'base-one');
fs.writeFileSync(path.join(source, 'out', 'two.txt'), 'base-two');

const modules = {
  ledger: path.resolve(__dirname, '../agents/engineering/persistentTaskLedger'),
  checkpoints: path.resolve(__dirname, '../agents/engineering/checkpointManager'),
  workspaces: path.resolve(__dirname, '../agents/engineering/workspaceManager'),
  integrations: path.resolve(__dirname, '../agents/engineering/integrationManager'),
  controller: path.resolve(__dirname, '../agents/engineering/engineeringController'),
  service: path.resolve(__dirname, '../agents/engineering/engineeringExecutionService'),
};

const childProgram = `
  const fs = require('node:fs');
  const path = require('node:path');
  const { createPersistentTaskLedger } = require(${JSON.stringify(modules.ledger)});
  const { createCheckpointManager } = require(${JSON.stringify(modules.checkpoints)});
  const { createWorkspaceManager } = require(${JSON.stringify(modules.workspaces)});
  const { createIntegrationManager, REQUIRED_GATES } = require(${JSON.stringify(modules.integrations)});
  const { createEngineeringController } = require(${JSON.stringify(modules.controller)});
  const { createEngineeringExecutionService } = require(${JSON.stringify(modules.service)});
  const root = ${JSON.stringify(root)};
  const source = path.join(root, 'source');
  const ledger = createPersistentTaskLedger(path.join(root, 'ledger.json'));
  const checkpoints = createCheckpointManager(path.join(root, 'checkpoints'));
  const workspaces = createWorkspaceManager(source, path.join(root, 'workspaces'));
  const integrations = createIntegrationManager(source, path.join(root, 'backups'), { workspaceManager: workspaces });
  const makeTask = (taskId, file, dependencies = []) => ({
    taskId, title: 'Controlled end-to-end task ' + taskId,
    description: 'Writes one predetermined marker in a task-scoped workspace.',
    dependencies, priority: 1, allowedFileScope: [file],
    prohibitedOperations: ['shell', 'network', 'commit', 'push', 'deploy', 'install'],
    acceptanceCriteria: ['The target file contains its exact deterministic marker.'],
    requiredTests: [],
  });
  ledger.add(makeTask('e2e-first', 'out/one.txt'));
  ledger.add(makeTask('e2e-dependent', 'out/two.txt', ['e2e-first']));
  let firstAttemptInterrupted = false;
  const controller = createEngineeringController({
    statePath: path.join(root, 'controller.json'),
    ledger, checkpoints, workspaceManager: workspaces,
    workerAdapter: {
      id: 'controlled-test-worker',
      async run({ taskId }) {
        const relative = ledger.get(taskId).allowedFileScope[0];
        const filename = path.join(workspaces.workspacePath(taskId), relative);
        const content = fs.readFileSync(filename, 'utf8');
        if (taskId === 'e2e-first' && content === 'base-one') {
          fs.writeFileSync(filename, 'done-one');
          firstAttemptInterrupted = true;
          throw Object.assign(new Error('controlled interruption after durable workspace edit'), {
            code: 'worker.process_interrupted',
          });
        }
        if (taskId === 'e2e-first' && content !== 'done-one') throw new Error('resume marker mismatch');
        if (taskId === 'e2e-dependent') fs.writeFileSync(filename, 'done-two');
        return { status: 'SUCCEEDED', workerId: 'controlled-test-worker' };
      },
    },
    verificationPipeline: {
      verify() {
        return {
          verified: true, acceptanceReady: true,
          gates: Object.fromEntries(REQUIRED_GATES.map((gate) => [gate, 'passed'])),
        };
      },
    },
    integrationManager: integrations,
    selectExecution: async () => ({
      model: 'controlled/test-worker',
      providerId: 'controlled-test-provider',
      agentId: 'controlled-test-worker',
    }),
    verifyRepositoryState(taskId, checkpoint) {
      const actual = workspaces.fileState(taskId);
      return JSON.stringify(actual) === JSON.stringify(checkpoint.repositoryState);
    },
    reviewer: async ({ artifactDigest }) => ({
      reviewerId: 'controlled-independent-reviewer',
      decision: 'accept', artifactDigest, findings: [],
    }),
  });
  const service = createEngineeringExecutionService(controller, {
    statePath: path.join(root, 'execution-service.json'), maxSteps: 4,
  });
  service.start();
  service.waitForIdle().then((result) => {
    const interrupted = ledger.get('e2e-first');
    const dependent = ledger.get('e2e-dependent');
    const checkpoint = checkpoints.get('e2e-first');
    console.log(JSON.stringify({
      stage: 'interrupted-before-process-restart',
      serviceStatus: result.status,
      interruptionWasInjected: firstAttemptInterrupted,
      firstTaskStatus: interrupted.status,
      firstCheckpointStage: checkpoint && checkpoint.stage,
      dependentTaskStatus: dependent.status,
      workspaceMarker: fs.readFileSync(path.join(workspaces.workspacePath('e2e-first'), 'out/one.txt'), 'utf8'),
      sourceMarker: fs.readFileSync(path.join(source, 'out/one.txt'), 'utf8'),
    }));
    process.exit(91);
  }).catch((error) => {
    console.error(error.stack || error.message);
    process.exit(92);
  });
`;

async function main() {
  try {
    const firstProcess = spawnSync(process.execPath, ['-e', childProgram], {
      encoding: 'utf8', timeout: 20000,
    });
    assert.equal(firstProcess.status, 91, firstProcess.stderr);
    const interruption = JSON.parse(firstProcess.stdout.trim().split('\n').at(-1));
    assert.equal(interruption.interruptionWasInjected, true);
    assert.equal(interruption.firstTaskStatus, 'FAILED');
    assert.equal(interruption.firstCheckpointStage, 'worker_cancel_unconfirmed');
    assert.equal(interruption.dependentTaskStatus, 'BLOCKED');
    assert.equal(interruption.workspaceMarker, 'done-one');
    assert.equal(interruption.sourceMarker, 'base-one');

    const { createPersistentTaskLedger } = require('../agents/engineering/persistentTaskLedger');
    const { createCheckpointManager } = require('../agents/engineering/checkpointManager');
    const { createWorkspaceManager } = require('../agents/engineering/workspaceManager');
    const { createIntegrationManager, REQUIRED_GATES } = require('../agents/engineering/integrationManager');
    const { createEngineeringController } = require('../agents/engineering/engineeringController');
    const { createEngineeringExecutionService } = require('../agents/engineering/engineeringExecutionService');
    const ledger = createPersistentTaskLedger(path.join(root, 'ledger.json'));
    const checkpoints = createCheckpointManager(path.join(root, 'checkpoints'));
    const workspaces = createWorkspaceManager(source, path.join(root, 'workspaces'));
    const integrations = createIntegrationManager(source, path.join(root, 'backups'), { workspaceManager: workspaces });
    const controller = createEngineeringController({
      statePath: path.join(root, 'controller.json'),
      ledger, checkpoints, workspaceManager: workspaces,
      workerAdapter: {
        id: 'controlled-test-worker',
        async run({ taskId }) {
          const relative = ledger.get(taskId).allowedFileScope[0];
          const filename = path.join(workspaces.workspacePath(taskId), relative);
          if (taskId === 'e2e-first') throw new Error('uncertain task must never be replayed');
          if (taskId === 'e2e-dependent') fs.writeFileSync(filename, 'done-two');
          return { status: 'SUCCEEDED', workerId: 'controlled-test-worker' };
        },
      },
      verificationPipeline: {
        verify() {
          return {
            verified: true, acceptanceReady: true,
            gates: Object.fromEntries(REQUIRED_GATES.map((gate) => [gate, 'passed'])),
          };
        },
      },
      integrationManager: integrations,
      selectExecution: async () => ({
        model: 'controlled/test-worker',
        providerId: 'controlled-test-provider',
        agentId: 'controlled-test-worker',
      }),
      verifyRepositoryState(taskId, checkpoint) {
        return JSON.stringify(workspaces.fileState(taskId)) === JSON.stringify(checkpoint.repositoryState);
      },
      reviewer: async ({ artifactDigest }) => ({
        reviewerId: 'controlled-independent-reviewer',
        decision: 'accept', artifactDigest, findings: [],
      }),
    });
    const service = createEngineeringExecutionService(controller, {
      statePath: path.join(root, 'execution-service.json'), maxSteps: 4,
    });
    try {
      assert.equal(ledger.get('e2e-first').status, 'FAILED');
      assert.ok(ledger.get('e2e-first').workerFence);
      assert.equal(workspaces.get('e2e-first').state, 'PAUSED');
      assert.equal(checkpoints.get('e2e-first').stage, 'worker_cancel_unconfirmed');
      assert.equal(service.status().status, 'PAUSED');
      service.start();
      const continued = await service.waitForIdle();
      assert.equal(continued.status, 'PAUSED');
      assert.equal(ledger.get('e2e-first').status, 'FAILED');
      assert.equal(ledger.get('e2e-dependent').status, 'BLOCKED');
      assert.equal(ledger.get('e2e-dependent').history.some((event) => event.action === 'dependencies_completed'), false);
      assert.equal(fs.readFileSync(path.join(source, 'out/one.txt'), 'utf8'), 'base-one');
      assert.equal(fs.readFileSync(path.join(source, 'out/two.txt'), 'utf8'), 'base-two');
      console.log('engineering controlled E2E: uncertain interrupted worker remains fenced after restart; no replay');
    } finally {
      await service.stop();
      service.close();
      integrations.close();
      workspaces.close();
      ledger.close();
    }
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
}

main().catch((error) => {
  console.error(error.stack || error.message);
  process.exitCode = 1;
});

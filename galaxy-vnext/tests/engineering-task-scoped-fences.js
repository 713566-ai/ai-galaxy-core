'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { createPersistentTaskLedger } = require('../agents/engineering/persistentTaskLedger');
const { createCheckpointManager } = require('../agents/engineering/checkpointManager');
const { createWorkspaceManager } = require('../agents/engineering/workspaceManager');
const { createIntegrationManager, REQUIRED_GATES } = require('../agents/engineering/integrationManager');
const { createEngineeringController } = require('../agents/engineering/engineeringController');
const { createEngineeringExecutionService } = require('../agents/engineering/engineeringExecutionService');
const { createWorkerLifecycleStore } = require('../agents/engineering/workerLifecycleStore');

const sessionFor = (taskId, attempt = 1) =>
  `ses_eng-${crypto.createHash('sha256').update(taskId).digest('hex').slice(0, 24)}-${attempt}`;
const task = (taskId, file) => ({
  taskId,
  title: `Update ${taskId}`,
  description: 'Focused task-scoped fence test',
  allowedFileScope: [file],
  prohibitedOperations: ['shell', 'network', 'commit', 'push', 'deploy'],
  acceptanceCriteria: [`${file} is updated`],
  requiredTests: [],
});

function createFixture(label) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), `galaxy-fences-${label}-`));
  const source = path.join(root, 'source');
  fs.mkdirSync(path.join(source, 'src'), { recursive: true });
  fs.writeFileSync(path.join(source, 'src', 'old.txt'), 'old');
  fs.writeFileSync(path.join(source, 'src', 'new.txt'), 'new');
  return {
    root,
    source,
    ledger: createPersistentTaskLedger(path.join(root, 'ledger.json')),
    checkpoints: createCheckpointManager(path.join(root, 'checkpoints')),
    workspaces: createWorkspaceManager(source, path.join(root, 'workspaces')),
    lifecycle: createWorkerLifecycleStore(path.join(root, 'worker-lifecycle.json')),
  };
}
function closeFixture(fixture) {
  try { fixture.integrations && fixture.integrations.close(); } catch (_) {}
  try { fixture.workspaces.close(); } catch (_) {}
  try { fixture.lifecycle.close(); } catch (_) {}
  try { fixture.ledger.close(); } catch (_) {}
  fs.rmSync(fixture.root, { recursive: true, force: true });
}
function createController(fixture, workerAdapter, extra = {}) {
  fixture.integrations = fixture.integrations ||
    createIntegrationManager(fixture.source, path.join(fixture.root, 'backups'), {
      workspaceManager: fixture.workspaces,
    });
  return createEngineeringController({
    statePath: path.join(fixture.root, 'controller.json'),
    ledger: fixture.ledger,
    checkpoints: fixture.checkpoints,
    workspaceManager: fixture.workspaces,
    workerLifecycle: fixture.lifecycle,
    workerAdapter,
    verificationPipeline: {
      verify() {
        return {
          status: 'VERIFIED',
          verified: true,
          acceptanceReady: true,
          gates: Object.fromEntries(REQUIRED_GATES.map((gate) => [gate, 'passed'])),
        };
      },
    },
    integrationManager: fixture.integrations,
    selectExecution: async () => ({
      model: 'openai/gpt-test',
      modelId: 'gpt-test',
      providerId: 'openai',
      agentId: 'test-worker',
    }),
    verifyRepositoryState: () => true,
    reviewer: async ({ artifactDigest }) => ({
      reviewerId: 'test-reviewer',
      decision: 'accept',
      artifactDigest,
      findings: [],
    }),
    assignableAgentIds: ['test-worker'],
    assignableProviderIds: ['openai'],
    providerRouter: { status: () => [{ providerId: 'openai', health: 'available' }] },
    ...extra,
  });
}
function addTerminalFence(fixture, taskId = 'old-fenced-task') {
  const oldSession = sessionFor(taskId);
  fixture.ledger.add(task(taskId, 'src/old.txt'));
  fixture.ledger.transition(taskId, 'ASSIGNED', {
    assignedAgent: 'test-worker',
    executionProvider: 'openai',
  });
  fixture.ledger.transition(taskId, 'RUNNING');
  fixture.ledger.beginWorkerAttempt(taskId, {
    attemptCount: 1,
    agentId: 'test-worker',
    providerId: 'openai',
    modelId: 'gpt-test',
    sessionId: oldSession,
  });
  const lifecycle = fixture.lifecycle.begin({
    taskId,
    attemptCount: 1,
    agentId: 'test-worker',
    providerId: 'openai',
    modelId: 'gpt-test',
    sessionId: oldSession,
  });
  fixture.lifecycle.finish(lifecycle.attemptId, 'interrupted', {
    terminationConfirmed: true,
    childCloseObserved: true,
    terminalObserved: true,
    terminalOutcome: 'interrupted',
  });
  fixture.ledger.transition(taskId, 'PAUSED', {
    workerFence: {
      reason: 'recovered_running_task',
      attemptCount: 1,
      sessionId: oldSession,
      childCloseObserved: true,
      terminalObserved: true,
      backendCancellationConfirmed: true,
      lifecycleStatus: 'INTERRUPTED',
    },
  });
  return { taskId, sessionId: oldSession, lifecycle };
}

async function main() {
  {
    const fixture = createFixture('isolation');
    try {
      const old = addTerminalFence(fixture);
      fixture.workspaces.create(old.taskId, ['src/old.txt'], 'test-worker');
      const before = fixture.ledger.get(old.taskId);
      const oldCheckpoint = fixture.checkpoints.write({
        taskId: old.taskId,
        stage: 'worker_started',
        completedOperations: [],
        changedFiles: [],
        repositoryState: fixture.workspaces.fileState(old.taskId),
        testResults: [],
        pendingOperations: ['worker'],
        agentId: 'test-worker',
        provider: 'openai',
        model: 'openai/gpt-test',
        attemptCount: 1,
        attemptId: `${old.taskId}:1`,
        sessionId: old.sessionId,
        errors: [],
        nextAction: 'do not replay fenced task',
        resumeInstructions: 'Keep the task fenced.',
      });
      fixture.ledger.attachCheckpoint(old.taskId, `${old.taskId}:${oldCheckpoint.checksum}`);
      fixture.ledger.add(task('new-independent-task', 'src/new.txt'));
      let workerCalls = 0;
      const controller = createController(fixture, {
        id: 'test-worker',
        async run(input) {
          workerCalls += 1;
          assert.equal(input.taskId, 'new-independent-task');
          await input.onAttemptStart({
            sessionId: input.sessionId,
            agentId: 'test-worker',
            providerId: 'openai',
            modelId: 'gpt-test',
          });
          fs.writeFileSync(path.join(fixture.workspaces.workspacePath(input.taskId), 'src/new.txt'), 'updated');
          await input.onAttemptTerminal({
            sessionId: input.sessionId,
            childCloseObserved: true,
            terminalObserved: true,
            terminalOutcome: 'succeeded',
          });
          return {
            status: 'SUCCEEDED',
            providerId: 'openai',
            modelId: 'gpt-test',
            sessionId: input.sessionId,
            terminationConfirmed: true,
            childCloseObserved: true,
            terminalObserved: true,
            terminalOutcome: 'succeeded',
          };
        },
      });
      controller.start();
      const result = await controller.step();
      assert.equal(result.status, 'COMPLETED');
      assert.equal(workerCalls, 1);
      assert.equal(fixture.ledger.get('new-independent-task').status, 'COMPLETED');
      assert.throws(() => fixture.ledger.transition(old.taskId, 'ASSIGNED'), /worker uncertainty fence/);
      const oldAfter = fixture.ledger.get(old.taskId);
      assert.equal(oldAfter.status, 'PAUSED');
      assert.equal(oldAfter.attemptCount, 1);
      assert.equal(oldAfter.workerFence.reason, 'recovered_running_task');
      assert.equal(oldAfter.workerFence.taskId, old.taskId);
      assert.equal(oldAfter.workerFence.attemptId, `${old.taskId}:1`);
      assert.equal(oldAfter.workerFence.sessionId, old.sessionId);
      assert.equal(oldAfter.workerFence.lifecycleStatus, 'INTERRUPTED');
      assert.equal(fixture.checkpoints.get(old.taskId).checksum, oldCheckpoint.checksum);
      assert.equal(fixture.lifecycle.latest(old.taskId).state, 'INTERRUPTED');
      assert.equal((await controller.step()).status, 'WORKER_FENCED');
      assert.equal(workerCalls, 1, 'fenced task is never dispatched after the independent task');
      assert.equal(controller.status().fencedTasks[0].taskId, old.taskId);
      controller.stop();
    } finally {
      closeFixture(fixture);
    }
  }

  {
    const fixture = createFixture('uncertain-lifecycle');
    try {
      const old = addTerminalFence(fixture);
      fixture.lifecycle.begin({
        taskId: 'unresolved-worker-task',
        attemptCount: 1,
        agentId: 'test-worker',
        providerId: 'openai',
        sessionId: sessionFor('unresolved-worker-task'),
      });
      fixture.lifecycle.recover({ runtimeRestart: true });
      fixture.ledger.add(task('must-wait-for-uncertain-worker', 'src/new.txt'));
      let workerCalls = 0;
      const controller = createController(fixture, {
        id: 'test-worker',
        async run() { workerCalls += 1; throw new Error('must not launch during uncertainty'); },
      });
      controller.start();
      const result = await controller.step();
      assert.equal(result.status, 'WORKER_FENCED');
      assert.equal(result.taskId, 'unresolved-worker-task');
      assert.equal(workerCalls, 0);
      assert.equal(fixture.ledger.get(old.taskId).workerFence.reason, 'recovered_running_task');
      controller.stop();
    } finally {
      closeFixture(fixture);
    }
  }

  {
    const fixture = createFixture('restart');
    try {
      fixture.ledger.add(task('recovered-fenced-task', 'src/old.txt'));
      fixture.ledger.transition('recovered-fenced-task', 'ASSIGNED', {
        assignedAgent: 'test-worker',
        executionProvider: 'openai',
      });
      fixture.ledger.transition('recovered-fenced-task', 'RUNNING');
      fixture.ledger.beginWorkerAttempt('recovered-fenced-task', {
        attemptCount: 1,
        agentId: 'test-worker',
        providerId: 'openai',
        sessionId: sessionFor('recovered-fenced-task'),
      });
      fixture.workspaces.create('recovered-fenced-task', ['src/old.txt'], 'test-worker');
      const checkpoint = fixture.checkpoints.write({
        taskId: 'recovered-fenced-task',
        stage: 'worker_started',
        completedOperations: [],
        changedFiles: [],
        repositoryState: fixture.workspaces.fileState('recovered-fenced-task'),
        testResults: [],
        pendingOperations: ['worker'],
        agentId: 'test-worker',
        provider: 'openai',
        attemptCount: 1,
        attemptId: 'recovered-fenced-task:1',
        sessionId: sessionFor('recovered-fenced-task'),
        errors: [],
        nextAction: 'inspect exact session',
        resumeInstructions: 'Do not replay.',
      });
      fixture.ledger.attachCheckpoint('recovered-fenced-task', `recovered-fenced-task:${checkpoint.checksum}`);
      fixture.ledger.close();
      fixture.ledger = createPersistentTaskLedger(path.join(fixture.root, 'ledger.json'));
      const recovered = fixture.ledger.get('recovered-fenced-task');
      assert.equal(recovered.status, 'PAUSED');
      assert.equal(recovered.attemptCount, 1);
      assert.equal(recovered.workerFence.reason, 'recovered_running_task');
      assert.equal(recovered.workerFence.taskId, 'recovered-fenced-task');
      assert.equal(recovered.workerFence.attemptId, 'recovered-fenced-task:1');
      assert.equal(recovered.workerFence.lifecycleStatus, 'UNCERTAIN');
      assert.equal(fixture.checkpoints.get('recovered-fenced-task').checksum, checkpoint.checksum);
      fixture.ledger.close();
      fixture.ledger = createPersistentTaskLedger(path.join(fixture.root, 'ledger.json'));
      assert.equal(fixture.ledger.get('recovered-fenced-task').workerFence.reason, 'recovered_running_task');
      assert.equal(fixture.ledger.get('recovered-fenced-task').workerFence.sessionId,
        sessionFor('recovered-fenced-task'));
    } finally {
      closeFixture(fixture);
    }
  }

  {
    const fixture = createFixture('session-conflict');
    try {
      const sessionId = sessionFor('shared-session-owner');
      fixture.lifecycle.begin({
        taskId: 'shared-session-owner',
        attemptCount: 1,
        agentId: 'test-worker',
        providerId: 'openai',
        sessionId,
      });
      assert.throws(() => fixture.lifecycle.begin({
        taskId: 'different-task',
        attemptCount: 1,
        agentId: 'test-worker',
        providerId: 'openai',
        sessionId,
      }), (error) => error.code === 'worker.session_duplicate');
    } finally {
      closeFixture(fixture);
    }
  }

  {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'galaxy-fence-pump-'));
    let steps = 0;
    let status = 'STOPPED';
    const controller = {
      status: () => ({ status }),
      start() { status = 'RUNNING'; return { status }; },
      resume() { status = 'RUNNING'; return { status }; },
      pause() { status = 'PAUSED'; return { status }; },
      stop() { status = 'STOPPED'; return { status }; },
      async step() { steps += 1; return { status: 'WORKER_FENCED' }; },
    };
    const service = createEngineeringExecutionService(controller, {
      statePath: path.join(root, 'execution.json'),
      maxSteps: 8,
      autoContinue: true,
    });
    try {
      service.start();
      await service.waitForIdle();
      assert.equal(steps, 1);
      assert.equal(service.status().status, 'PAUSED');
      assert.equal(service.status().lastResult.status, 'WORKER_FENCED');
    } finally {
      service.close();
      fs.rmSync(root, { recursive: true, force: true });
    }
  }
  console.log('engineering task-scoped worker fences: ok');
}

main().catch((error) => {
  console.error(error.stack || error.message);
  process.exitCode = 1;
});

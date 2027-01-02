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
const { createWorkerLifecycleStore } = require('../agents/engineering/workerLifecycleStore');
const sessionFor = (taskId, attempt = 1) =>
  `ses_eng-${crypto.createHash('sha256').update(taskId).digest('hex').slice(0, 24)}-${attempt}`;

async function main() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'galaxy-eng-controller-'));
  const source = path.join(root, 'source');
  fs.mkdirSync(path.join(source, 'src'), { recursive: true });
  fs.writeFileSync(path.join(source, 'src', 'one.txt'), 'before-one');
  fs.writeFileSync(path.join(source, 'src', 'two.txt'), 'before-two');
  fs.writeFileSync(path.join(source, 'src', 'cancel.txt'), 'before-cancel');
  fs.writeFileSync(path.join(source, 'src', 'independent.txt'), 'before-independent');
  let ledger = createPersistentTaskLedger(path.join(root, 'ledger.json'));
  const checkpoints = createCheckpointManager(path.join(root, 'checkpoints'));
  const workspaces = createWorkspaceManager(source, path.join(root, 'workspaces'));
  const integrations = createIntegrationManager(source, path.join(root, 'backups'), { workspaceManager: workspaces });
  const workerLifecycle = createWorkerLifecycleStore(path.join(root, 'worker-lifecycle.json'));
  const task = (taskId, file) => ({
    taskId, title: `Update ${file}`, description: 'Controlled mocked worker execution',
    allowedFileScope: [file], prohibitedOperations: ['shell', 'network', 'commit', 'push', 'deploy'],
    acceptanceCriteria: [`${file} changed to the expected marker`], requiredTests: [],
  });
  fs.writeFileSync(path.join(source, 'src', 'plan-fail.txt'), 'before-plan-fail');
  ledger.add(task('controller-one', 'src/one.txt'));
  ledger.add(task('controller-two', 'src/two.txt'));
  ledger.add(task('controller-cancel', 'src/cancel.txt'));
  let workerCalls = 0;
  let verificationCalls = 0;
  let reviewCalls = 0;
  let correctionReviewCalls = 0;
  let plannerTeamPlan = null;
  let workerTeamPlan = null;
  const admissionCalls = [];
  const controller = createEngineeringController({
    statePath: path.join(root, 'controller.json'),
    ledger, checkpoints, workspaceManager: workspaces, workerLifecycle,
    workerAdapter: {
      id: 'mock-worker',
      async run({ taskId, attemptCount, sessionId, onAttemptStart, onAttemptTerminal, resumeContext }) {
        workerCalls += 1;
        if (taskId === 'controller-team-context') {
          workerTeamPlan = JSON.parse(resumeContext).teamPlan;
        }
        assert.match(sessionId, new RegExp(
          `^${sessionFor(taskId, attemptCount)}-p[2-9][0-9]*$`,
        ), 'each worker dispatch receives a collision-resistant unique OpenCode session ID');
        if (taskId === 'controller-start-fail') {
          throw Object.assign(new Error('OpenCode service unavailable before worker launch'), {
            code: 'worker.start_failed',
          });
        }
        await onAttemptStart({
          sessionId, agentId: 'mock-worker', providerId: 'mock-provider',
        });
        if (taskId === 'controller-unconfirmed') {
          throw Object.assign(new Error('session termination unavailable'), {
            code: 'worker.cancellation_unconfirmed',
            details: {
              sessionId, childCloseObserved: true, terminalObserved: true,
              terminationConfirmed: true, terminalOutcome: 'failed',
              backendCancellationConfirmed: false,
            },
          });
        }
        const relative = ledger.get(taskId).allowedFileScope[0];
        fs.writeFileSync(path.join(workspaces.workspacePath(taskId), relative), `after-${taskId}`);
        await onAttemptTerminal({
          sessionId, childCloseObserved: true, terminalObserved: true,
          terminalOutcome: 'succeeded',
        });
        return {
          status: 'SUCCEEDED', providerId: 'mock-provider',
          sessionId, terminationConfirmed: true,
          childCloseObserved: true, terminalObserved: true, terminalOutcome: 'succeeded',
        };
      },
    },
    verificationPipeline: {
      verify() {
        verificationCalls += 1;
        return {
          status: 'VERIFIED', verified: true, acceptanceReady: true,
          gates: Object.fromEntries(REQUIRED_GATES.map((gate) => [gate, 'passed'])),
        };
      },
    },
    integrationManager: integrations,
    assignableAgentIds: ['mock-worker'],
    assignableProviderIds: ['mock-provider'],
    providerRouter: { status: () => [{ providerId: 'mock-provider', health: 'healthy' }] },
    selectExecution: async () => ({ model: 'mock/model', providerId: 'mock-provider', agentId: 'mock-worker' }),
    verifyRepositoryState: () => true,
    validateTaskAdmission: (admittedTask) => {
      admissionCalls.push(admittedTask.taskId);
      return admittedTask.taskId === 'controller-admission-fail'
        ? { valid: false, code: 'test.admission_rejected', reason: 'test_fence' }
        : { valid: true };
    },
    planTask: async ({ task, teamPlan }) => {
      if (task.taskId === 'controller-team-context') plannerTeamPlan = teamPlan;
      if (task.taskId === 'controller-plan-fail') {
        throw Object.assign(new Error('architect planning failed'), {
          code: 'worker.cancellation_unconfirmed',
          details: {
            sessionId: 'ses_eng-architect-aaaaaaaaaaaaaaaaaaaaaaaa',
            childCloseObserved: false, terminalObserved: false,
            terminationConfirmed: false, backendCancellationConfirmed: false,
          },
        });
      }
      return {
        tasks: [{
          taskId: `${task.taskId}:implementation`, title: task.title,
          description: task.description, allowedFileScope: task.allowedFileScope,
          acceptanceCriteria: task.acceptanceCriteria, dependencies: [],
          requiredTests: task.requiredTests || [],
        }],
        risks: [],
      };
    },
    reviewer: async ({ task: reviewTask, workerId, artifactDigest: digest }) => {
      reviewCalls += 1;
      if (reviewTask.taskId === 'controller-review-correction' && correctionReviewCalls++ === 0) {
        return {
          reviewerId: `${workerId}-independent-reviewer`,
          decision: 'reject',
          artifactDigest: digest,
          findings: ['src/independent.txt: expected marker is absent'],
        };
      }
      return {
        reviewerId: `${workerId}-independent-reviewer`,
        decision: 'accept',
        artifactDigest: digest,
        findings: [],
      };
    },
  });
  try {
    const assigned = controller.assignTask('controller-cancel', {
      agentId: 'mock-worker', providerId: 'mock-provider',
    });
    assert.equal(assigned.status, 'ASSIGNED');
    assert.equal(controller.providerStatus()[0].providerId, 'mock-provider');
    assert.deepEqual(controller.workerStatus().configuredAgents, ['mock-worker']);
    assert.equal(controller.cancelTask('controller-cancel').status, 'CANCELLED');
    assert.equal(controller.assignTask('controller-one', {
      agentId: 'mock-worker', providerId: 'mock-provider',
    }).status, 'ASSIGNED');
    assert.throws(() => createEngineeringController({
      statePath: path.join(root, 'controller.json'),
      ledger, checkpoints, workspaceManager: workspaces,
      workerAdapter: { run: async () => ({ status: 'SUCCEEDED' }) },
      verificationPipeline: { verify: () => ({ verified: false, gates: {} }) },
      integrationManager: integrations,
      selectExecution: async () => ({ model: 'mock/model' }),
      verifyRepositoryState: () => true,
      reviewer: async () => ({ reviewerId: 'reviewer', decision: 'reject', artifactDigest: '0'.repeat(64) }),
    }), /owned by live process/);
    assert.equal(controller.start().status, 'RUNNING');
    assert.equal(controller.listReadyTasks()[0].taskId, 'controller-one');
    const beforeSelectionGuard = controller.status();
    const rejectedSelection = await controller.step('not-the-next-ready-task');
    assert.equal(rejectedSelection.status, 'TASK_SELECTION_MISMATCH');
    assert.equal(rejectedSelection.expectedTaskId, 'not-the-next-ready-task');
    assert.equal(rejectedSelection.actualTaskId, 'controller-one');
    assert.equal(controller.status().stepCount, beforeSelectionGuard.stepCount,
      'a mismatched expected task must not advance the controller');
    assert.equal(workerCalls, 0, 'a mismatched expected task must not dispatch a worker');
    const interrupted = await controller.step();
    assert.equal(interrupted.status, 'COMPLETED', JSON.stringify({
      result: interrupted, task: ledger.get('controller-one'), checkpoint: checkpoints.get('controller-one'),
    }));
    assert.equal(ledger.get('controller-one').status, 'COMPLETED');
    assert.equal(workerLifecycle.latest('controller-one').state, 'SUCCEEDED');
    assert.equal(controller.listReadyTasks()[0].taskId, 'controller-two',
      'ready task listing follows the same order as controller task selection');
    assert.equal(checkpoints.get('controller-one').stage, 'worker_completed');
    assert.deepEqual(checkpoints.get('controller-one').termination, {
      childCloseObserved: true, terminalObserved: true, backendCancellationConfirmed: false,
    });
    const first = interrupted;
    assert.equal(ledger.get('controller-one').status, 'COMPLETED');
    assert.equal(fs.readFileSync(path.join(source, 'src', 'one.txt'), 'utf8'), 'after-controller-one');
    const second = await controller.step();
    assert.equal(second.status, 'COMPLETED');
    assert.equal(ledger.get('controller-two').status, 'COMPLETED');
    assert.equal(fs.readFileSync(path.join(source, 'src', 'two.txt'), 'utf8'), 'after-controller-two');
    assert.equal(workerCalls, 2);
    ledger.add(task('controller-review-correction', 'src/independent.txt'));
    const rejectedThenCorrected = await controller.step();
    assert.equal(rejectedThenCorrected.status, 'CORRECTION_READY', JSON.stringify({
      result: rejectedThenCorrected,
      task: ledger.get('controller-review-correction'),
    }));
    assert.equal(ledger.get('controller-review-correction').status, 'READY');
    assert.deepEqual(ledger.get('controller-review-correction').failureInfo.findings, [
      'src/independent.txt: expected marker is absent',
    ]);
    const corrected = await controller.step();
    assert.equal(corrected.status, 'COMPLETED');
    assert.equal(ledger.get('controller-review-correction').attemptCount, 2);
    assert.equal(correctionReviewCalls, 2);
    fs.writeFileSync(path.join(source, 'src', 'plan-fail.txt'), 'before-plan-fail');
    ledger.add(task('controller-plan-fail', 'src/plan-fail.txt'));
    assert.equal((await controller.step()).status, 'FAILED');
    assert.equal(ledger.get('controller-plan-fail').workerAttempt, null,
      'architect failure must not create or contaminate a worker attempt');
    assert.equal(ledger.get('controller-plan-fail').workerFence, null,
      'planner failure is not a worker uncertainty fence');
    ledger.add(task('controller-verification-retry', 'src/independent.txt'));
    ledger.transition('controller-verification-retry', 'ASSIGNED', {
      assignedAgent: 'mock-worker', executionProvider: 'mock-provider',
    });
    ledger.transition('controller-verification-retry', 'RUNNING');
    ledger.beginWorkerAttempt('controller-verification-retry', {
      attemptCount: 1, agentId: 'mock-worker', providerId: 'mock-provider',
      sessionId: sessionFor('controller-verification-retry'),
    });
    ledger.recordWorkerSession('controller-verification-retry', {
      phase: 'started', attemptCount: 1, sessionId: sessionFor('controller-verification-retry'),
      agentId: 'mock-worker', providerId: 'mock-provider',
    });
    ledger.recordWorkerSession('controller-verification-retry', {
      phase: 'terminal', attemptCount: 1, sessionId: sessionFor('controller-verification-retry'),
      childCloseObserved: true, terminalObserved: true, terminalOutcome: 'succeeded',
    });
    ledger.transition('controller-verification-retry', 'VERIFYING', {
      verificationResult: { verified: false, failureCode: 'verification.no_artifacts' },
    });
    ledger.transition('controller-verification-retry', 'FAILED', {
      failureInfo: { code: 'verification.no_artifacts', message: 'No scoped artifacts.' },
    });
    const retryQueued = controller.retryFailedTask('controller-verification-retry');
    assert.equal(retryQueued.status, 'READY');
    assert.equal(retryQueued.failureInfo, null);
    assert.equal(retryQueued.verificationResult, null);
    assert.equal((await controller.step()).status, 'COMPLETED',
      'a terminally confirmed worker can resume after a bounded verification-only failure');
    assert.equal(ledger.get('controller-verification-retry').status, 'COMPLETED');
    assert.throws(() => controller.retryFailedTask('controller-unconfirmed'),
      /only a failed task|worker uncertainty fence/);
    const checksBeforeFailure = verificationCalls;
    const reviewsBeforeFailure = reviewCalls;
    fs.writeFileSync(path.join(source, 'src', 'start-fail.txt'), 'before-start-fail');
    ledger.add(task('controller-start-fail', 'src/start-fail.txt'));
    const startFailed = await controller.step();
    assert.equal(startFailed.status, 'RETRY_WAIT');
    assert.equal(ledger.get('controller-start-fail').status, 'RETRY_WAIT');
    assert.equal(ledger.get('controller-start-fail').workerFence, null,
      'service failure before child launch is retryable without an uncertainty fence');
    assert.equal(checkpoints.get('controller-start-fail').stage, 'worker_start_failed');
    ledger.transition('controller-start-fail', 'CANCELLED');
    ledger.add({ ...task('controller-unconfirmed', 'src/cancel.txt'), priority: 1 });
    const blocked = await controller.step();
    assert.equal(blocked.status, 'FAILED');
    assert.equal(ledger.get('controller-unconfirmed').status, 'FAILED');
    assert.equal(checkpoints.get('controller-unconfirmed').stage, 'worker_cancel_unconfirmed');
    assert.match(checkpoints.get('controller-unconfirmed').errors[0], /worker\.cancellation_unconfirmed/);
    assert.ok(ledger.get('controller-unconfirmed').workerFence);
    assert.equal(ledger.get('controller-unconfirmed').workerFence.backendCancellationConfirmed, false);
    assert.equal(workerLifecycle.latest('controller-unconfirmed').state, 'UNCERTAIN');
    const callsAtFence = workerCalls;
    ledger.add(task('controller-independent', 'src/independent.txt'));
    assert.equal((await controller.step()).status, 'COMPLETED',
      'an uncertain worker fences its own task, not unrelated admitted work');
    assert.equal(ledger.get('controller-independent').status, 'COMPLETED');
    assert.equal(workerLifecycle.latest('controller-unconfirmed').state, 'UNCERTAIN');
    assert.equal((await controller.step()).status, 'WORKER_FENCED');
    assert.equal(workerCalls, callsAtFence + 1,
      'only the separately scoped task runs while the uncertain task remains fenced');
    ledger.add(task('controller-admission-fail', 'src/independent.txt'));
    const callsBeforeAdmissionFailure = workerCalls;
    assert.equal((await controller.step()).status, 'FAILED');
    assert.equal(ledger.get('controller-admission-fail').status, 'FAILED');
    assert.equal(ledger.get('controller-admission-fail').failureInfo.code, 'engineering.task_admission_rejected');
    assert.equal(ledger.get('controller-admission-fail').failureInfo.admissionCode, 'test.admission_rejected');
    assert.equal(workspaces.get('controller-admission-fail'), null,
      'rejected admission must not create a task workspace');
    assert.equal(workerCalls, callsBeforeAdmissionFailure,
      'admission rejection happens before workspace or worker dispatch');
    assert.ok(admissionCalls.includes('controller-admission-fail'));

    const teamPlan = {
      version: 1,
      taskId: 'controller-team-context',
      objective: 'Use the assigned team roster for bounded implementation.',
      rosterRevision: 1,
      requirements: { roles: ['worker'], capabilities: ['coding'] },
      assignments: [{ agentId: 'mock-worker', role: 'worker', capabilities: ['coding'] }],
      memberIds: ['mock-worker'],
      complete: true,
    };
    ledger.add({
      ...task('controller-team-context', 'src/independent.txt'),
      featureEvidence: [{
        type: 'domain4.team-assignment', version: 1,
        planDigest: 'test-only-digest', taskContractDigest: 'test-only-task-digest',
        teamPlan,
      }],
    });
    assert.equal((await controller.step()).status, 'COMPLETED');
    assert.deepEqual(plannerTeamPlan, teamPlan,
      'engineering planner receives the persisted team proposal');
    assert.deepEqual(workerTeamPlan, teamPlan,
      'execution worker receives the persisted team proposal in its resume context');
    assert.equal(verificationCalls, checksBeforeFailure + 2,
      'independent and team-context tasks each pass the verification pipeline');
    assert.equal(reviewCalls, reviewsBeforeFailure + 2,
      'independent and team-context tasks each pass independent review');
    assert.equal(controller.stop().status, 'STOPPED');
    ledger.add(task('controller-restart', 'src/cancel.txt'));
    ledger.transition('controller-restart', 'ASSIGNED', {
      assignedAgent: 'mock-worker', executionProvider: 'mock-provider',
    });
    ledger.transition('controller-restart', 'RUNNING');
    ledger.beginWorkerAttempt('controller-restart', {
      attemptCount: 1, agentId: 'mock-worker', providerId: 'mock-provider',
      sessionId: sessionFor('controller-restart'),
    });
    workspaces.create('controller-restart', ['src/cancel.txt'], 'mock-worker');
    checkpoints.write({
      taskId: 'controller-restart', stage: 'worker_started',
      completedOperations: [], changedFiles: [], repositoryState: workspaces.fileState('controller-restart'),
      testResults: [], pendingOperations: ['worker', 'verification'],
      agentId: 'mock-worker', provider: 'mock-provider',
      attemptCount: 1, attemptId: 'controller-restart:1',
      sessionId: sessionFor('controller-restart'),
      errors: [], nextAction: 'inspect worker session', resumeInstructions: 'Do not replay without confirmation.',
    });
    ledger.close();
    ledger = createPersistentTaskLedger(path.join(root, 'ledger.json'));
    const recovered = createEngineeringController({
      statePath: path.join(root, 'controller.json'),
      ledger, checkpoints, workspaceManager: workspaces, workerLifecycle,
      workerAdapter: { run: async () => { throw new Error('must not retry on recovery'); } },
      verificationPipeline: { verify: () => { throw new Error('must not verify on recovery'); } },
      integrationManager: integrations,
      assignableAgentIds: ['mock-worker'],
      assignableProviderIds: ['mock-provider'],
      providerRouter: { status: () => [{ providerId: 'mock-provider', health: 'healthy' }] },
      selectExecution: async () => ({ model: 'mock/model', providerId: 'mock-provider', agentId: 'mock-worker' }),
      verifyRepositoryState: () => true,
      reviewer: async () => { throw new Error('must not review on recovery'); },
    });
    assert.equal(ledger.get('controller-restart').status, 'PAUSED');
    assert.equal(ledger.get('controller-restart').workerFence.reason, 'recovered_running_task');
    assert.equal(ledger.get('controller-restart').workerFence.sessionId,
      sessionFor('controller-restart'));
    assert.equal(checkpoints.get('controller-restart').sessionId,
      sessionFor('controller-restart'));
    assert.equal(checkpoints.get('controller-restart').stage, 'worker_started');
    recovered.start();
    assert.equal((await recovered.step()).status, 'WORKER_FENCED');
    recovered.stop();
    console.log('engineering controller: ok (assignment, cancellation, interruption/resume, two mocked task completions)');
  } finally {
    try { controller.stop(); } catch (_) {}
    integrations.close();
    workspaces.close();
    workerLifecycle.close();
    ledger.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
}

main().catch((error) => {
  console.error(error.stack || error.message);
  process.exitCode = 1;
});

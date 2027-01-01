'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { createPersistentTaskLedger } = require('../agents/engineering/persistentTaskLedger');
const { createCheckpointManager } = require('../agents/engineering/checkpointManager');
const { createEngineeringRuntime } = require('../agents/engineering/engineeringRuntime');
const { createArtifactEvidenceVerifier } = require('../agents/engineering/artifactEvidenceVerifier');

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'galaxy-eng-runtime-'));
const fixturePath = path.join(root, 'fixture.js');
const fixtureBytes = Buffer.from('controlled repository artifact');
fs.writeFileSync(fixturePath, fixtureBytes);
const fixtureDigest = crypto.createHash('sha256').update(fixtureBytes).digest('hex');
const taskInput = {
  taskId: 'runtime-task', title: 'Recovery task', description: 'controlled test',
  dependencies: [], allowedFileScope: ['tests/'], prohibitedOperations: ['commit', 'push'],
  acceptanceCriteria: ['resume from persistent checkpoint'], requiredTests: [],
};
const checkpointInput = {
  taskId: 'runtime-task', stage: 'test',
  completedOperations: ['write isolated fixture'],
  changedFiles: [{ path: 'fixture.js', digest: fixtureDigest }],
  testResults: [{ name: 'fixture test', status: 'not_run', summary: 'interruption injected' }],
  pendingOperations: ['run fixture test', 'review result'],
  agentId: 'controlled-test-worker', provider: 'test-local',
  errors: [], nextAction: 'run fixture test',
  resumeInstructions: 'verify changed-file digest before any operation',
};

try {
  const ledgerPath = path.join(root, 'tasks.json');
  const checkpointPath = path.join(root, 'checkpoints');
  let ledger = createPersistentTaskLedger(ledgerPath);
  ledger.add(taskInput);
  ledger.transition('runtime-task', 'ASSIGNED', { assignedAgent: 'controlled-test-worker', executionProvider: 'test-local' });
  ledger.transition('runtime-task', 'RUNNING');
  let runtime = createEngineeringRuntime({
    manageLocalProviderServices: false,
    ledger,
    checkpoints: createCheckpointManager(checkpointPath),
    verifyRepositoryState: createArtifactEvidenceVerifier(root).verifyCheckpoint,
  });
  runtime.start();
  const saved = runtime.checkpointTask('runtime-task', checkpointInput);
  assert.match(saved.task.checkpointRef, /^runtime-task:[a-f0-9]{64}$/);
  assert.deepEqual(saved.checkpoint.pendingOperations, checkpointInput.pendingOperations);
  runtime.stop();
  ledger.close();

  // A fresh ledger instance recovers in-flight work as PAUSED, not completed.
  ledger = createPersistentTaskLedger(ledgerPath);
  runtime = createEngineeringRuntime({
    manageLocalProviderServices: false,
    ledger,
    checkpoints: createCheckpointManager(checkpointPath),
    verifyRepositoryState: createArtifactEvidenceVerifier(root).verifyCheckpoint,
  });
  runtime.start();
  assert.equal(runtime.getTask('runtime-task').status, 'PAUSED');
  fs.writeFileSync(fixturePath, 'changed after interruption');
  assert.throws(() => runtime.resumeTask('runtime-task'), /does not match bytes/);
  assert.equal(runtime.getTask('runtime-task').status, 'PAUSED');
  fs.writeFileSync(fixturePath, fixtureBytes);
  runtime.stop();
  ledger.close();

  ledger = createPersistentTaskLedger(ledgerPath);
  runtime = createEngineeringRuntime({
    manageLocalProviderServices: false,
    ledger,
    checkpoints: createCheckpointManager(checkpointPath),
    verifyRepositoryState: createArtifactEvidenceVerifier(root).verifyCheckpoint,
  });
  runtime.start();
  const resumed = runtime.resumeTask('runtime-task');
  assert.equal(resumed.task.status, 'ASSIGNED');
  assert.deepEqual(resumed.resume.completedOperations, ['write isolated fixture']);
  assert.deepEqual(resumed.resume.pendingOperations, ['run fixture test', 'review result']);
  assert.equal(resumed.resume.mayReplayPendingOperations, false);
  assert.equal(runtime.getTask('runtime-task').attemptCount, 1);
  runtime.stop();
  ledger.close();
  console.log('engineering runtime checkpoint recovery: ok');
} finally {
  fs.rmSync(root, { recursive: true, force: true });
}

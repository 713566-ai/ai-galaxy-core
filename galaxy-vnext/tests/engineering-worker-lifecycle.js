'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createWorkerLifecycleStore } = require('../agents/engineering/workerLifecycleStore');
const { createPersistentTaskLedger } = require('../agents/engineering/persistentTaskLedger');
const { createCheckpointManager } = require('../agents/engineering/checkpointManager');

const identity = (taskId, attemptCount, sessionId = `session-${taskId}-${attemptCount}`) => ({
  taskId, attemptCount, sessionId, agentId: 'test-worker', providerId: 'test-provider',
});
const terminal = (outcome = 'succeeded') => ({
  terminationConfirmed: true, childCloseObserved: true,
  terminalObserved: true, terminalOutcome: outcome,
});
function fixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'galaxy-worker-lifecycle-'));
  return { root, file: path.join(root, 'worker-lifecycle.json') };
}
function remove(f) { fs.rmSync(f.root, { recursive: true, force: true }); }

try {
  {
    const f = fixture();
    let time = 100000;
    let store = createWorkerLifecycleStore(f.file, { now: () => time });
    const attempt = store.begin({
      ...identity('lifecycle-normal', 1),
      accountRef: 'acctref_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
      serviceProfileId: 'ocp_bbbbbbbbbbbbbbbbbbbbbbbb',
    });
    assert.match(attempt.attemptId, /^wa_[a-f0-9-]{36}$/);
    store.attachProcess(attempt.attemptId, { sessionId: attempt.sessionId, processId: process.pid });
    time += 500;
    store.heartbeat(attempt.attemptId);
    store.recordCheckpoint(attempt.attemptId, {
      stage: 'worker_started', checksum: 'a'.repeat(64),
      attemptId: 'lifecycle-normal:1', sessionId: attempt.sessionId,
      changedFiles: [],
    });
    assert.equal(store.get(attempt.attemptId).processId, process.pid);
    assert.equal(store.get(attempt.attemptId).heartbeatAt, new Date(time).toISOString());
    store.finish(attempt.attemptId, 'succeeded', {
      ...terminal(), changedFiles: ['src/file.js'], artifactDigest: 'c'.repeat(64),
    });
    assert.equal(store.get(attempt.attemptId).state, 'SUCCEEDED');
    assert.equal(store.get(attempt.attemptId).timestamps.terminalAt, new Date(time).toISOString());
    assert.equal(store.get(attempt.attemptId).timestamps.finishedAt, new Date(time).toISOString());
    store.close();
    store = createWorkerLifecycleStore(f.file, { now: () => time });
    assert.equal(store.get(attempt.attemptId).outcome, 'succeeded');
    assert.equal(store.get(attempt.attemptId).accountRef, 'acctref_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa');
    assert.equal(store.get(attempt.attemptId).serviceProfileId, 'ocp_bbbbbbbbbbbbbbbbbbbbbbbb');
    assert.equal(store.get(attempt.attemptId).checkpoint.stage, 'worker_started');
    assert.deepEqual(store.get(attempt.attemptId).resultEvidence.changedFiles, ['src/file.js']);
    store.close();
    remove(f);
  }
  {
    const f = fixture();
    let time = 200000;
    const store = createWorkerLifecycleStore(f.file, { now: () => time });
    const attempt = store.begin(identity('lifecycle-stale', 1));
    store.attachProcess(attempt.attemptId, { processId: process.pid });
    time += 1200;
    assert.equal(store.stale(1000, time).length, 1);
    const recovered = store.recover({ at: time, staleAfterMs: 1000 });
    assert.equal(recovered[0].uncertaintyReason, 'heartbeat_stale');
    assert.equal(store.latest('lifecycle-stale').outcome, 'uncertain');
    assert.throws(() => store.begin(identity('lifecycle-stale', 2)), { code: 'worker.lifecycle_fenced' });
    store.close();
    remove(f);
  }
  {
    const f = fixture();
    const store = createWorkerLifecycleStore(f.file);
    const attempt = store.begin(identity('lifecycle-uncertain', 1));
    assert.throws(() => store.finish(attempt.attemptId, 'failed', {
      childCloseObserved: true, terminalObserved: false,
    }), { code: 'worker.lifecycle_terminal_unconfirmed' });
    store.markUncertain(attempt.attemptId, 'lost_session');
    assert.equal(store.latest('lifecycle-uncertain').state, 'UNCERTAIN');
    assert.throws(() => store.begin(identity('lifecycle-uncertain', 2)), { code: 'worker.lifecycle_fenced' });
    store.close();
    remove(f);
  }
  {
    // Controlled runtime interruption: the attempt journal and task ledger are
    // both durable; reopening never makes the task runnable or clears its fence.
    const f = fixture();
    const ledgerPath = path.join(f.root, 'tasks.json');
    const checkpointPath = path.join(f.root, 'checkpoints');
    let ledger = createPersistentTaskLedger(ledgerPath);
    ledger.add({
      taskId: 'lifecycle-restart', title: 'restart test', description: '',
      dependencies: [], allowedFileScope: ['src/file.js'], prohibitedOperations: ['commit'],
      acceptanceCriteria: ['preserve recovery fence'], requiredTests: [],
    });
    ledger.transition('lifecycle-restart', 'ASSIGNED', {
      assignedAgent: 'test-worker', executionProvider: 'test-provider',
    });
    ledger.transition('lifecycle-restart', 'RUNNING');
    const sessionId = `ses_eng-${require('node:crypto').createHash('sha256')
      .update('lifecycle-restart').digest('hex').slice(0, 24)}-1`;
    ledger.beginWorkerAttempt('lifecycle-restart', {
      attemptCount: 1, agentId: 'test-worker', providerId: 'test-provider', sessionId,
    });
    const checkpoint = createCheckpointManager(checkpointPath);
    const savedCheckpoint = checkpoint.write({
      taskId: 'lifecycle-restart', stage: 'worker_started',
      completedOperations: ['persisted worker registration'],
      changedFiles: [], repositoryState: [], testResults: [],
      pendingOperations: ['inspect session'], agentId: 'test-worker', provider: 'test-provider',
      attemptCount: 1, attemptId: 'lifecycle-restart:1', sessionId,
      errors: [], nextAction: 'inspect exact session',
      resumeInstructions: 'Do not replay while outcome is uncertain.',
    });
    ledger.attachCheckpoint('lifecycle-restart', `lifecycle-restart:${savedCheckpoint.checksum}`);
    const store = createWorkerLifecycleStore(f.file);
    const active = store.begin(identity('lifecycle-restart', 1, sessionId));
    store.attachProcess(active.attemptId, { sessionId, processId: process.pid });
    store.close(); // simulate runtime interruption without a terminal callback
    ledger.close();

    ledger = createPersistentTaskLedger(ledgerPath);
    const recoveredStore = createWorkerLifecycleStore(f.file);
    const recovery = recoveredStore.recover({ runtimeRestart: true });
    assert.equal(recovery[0].uncertaintyReason, 'runtime_interrupted');
    assert.equal(ledger.get('lifecycle-restart').status, 'PAUSED');
    assert.equal(ledger.get('lifecycle-restart').workerFence.sessionId, sessionId);
    assert.equal(checkpoint.get('lifecycle-restart').stage, 'worker_started');
    assert.throws(() => ledger.transition('lifecycle-restart', 'ASSIGNED'), /worker uncertainty fence/);
    recoveredStore.close();
    ledger.close();
    remove(f);
  }
  {
    const f = fixture();
    let failRename = true;
    const interruptedFs = new Proxy(fs, {
      get(target, property) {
        if (property === 'renameSync') return (...args) => {
          if (failRename) {
            failRename = false;
            throw Object.assign(new Error('simulated persistence interruption'), { code: 'EIO' });
          }
          return fs.renameSync(...args);
        };
        const value = Reflect.get(target, property);
        return typeof value === 'function' ? value.bind(target) : value;
      },
    });
    const store = createWorkerLifecycleStore(f.file, { fs: interruptedFs });
    assert.throws(() => store.begin(identity('lifecycle-persist-fail', 1)), { code: 'EIO' });
    assert.equal(store.latest('lifecycle-persist-fail'), null);
    store.close();
    remove(f);
  }
  console.log('engineering worker lifecycle: ok (terminal, stale, uncertain, restart/fence, checkpoint, persistence interruption)');
} catch (error) {
  console.error(error);
  process.exitCode = 1;
}

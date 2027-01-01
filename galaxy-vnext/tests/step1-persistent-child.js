'use strict';

// Child-process harness for Step 1 persistent-memory evidence. Each invocation
// constructs a fresh runtime from disk so stop -> restart -> continue is tested
// across separate Node processes.
const fs = require('node:fs');
const path = require('node:path');

const { createPersistentTaskLedger } = require('../agents/engineering/persistentTaskLedger');
const { createCheckpointManager } = require('../agents/engineering/checkpointManager');
const { createWorkspaceManager } = require('../agents/engineering/workspaceManager');
const { createIntegrationManager } = require('../agents/engineering/integrationManager');
const { createStep1AutomationCycle } = require('../agents/engineering/step1AutomationCycle');
const {
  createDeterministicWorkerAdapter,
  createMockDisclosure,
} = require('./step1-cycle-fixture');

function summarizeLedgerTask(task) {
  if (!task) return null;
  return {
    taskId: task.taskId,
    status: task.status,
    attemptCount: task.attemptCount,
    checkpointRef: task.checkpointRef,
    assignedAgent: task.assignedAgent,
    failureInfo: task.failureInfo,
    workerAttempt: task.workerAttempt,
    history: task.history.slice(-12),
  };
}

function summarizeCheckpoint(checkpoint) {
  if (!checkpoint) return null;
  return {
    taskId: checkpoint.taskId,
    stage: checkpoint.stage,
    attemptCount: checkpoint.attemptCount,
    attemptId: checkpoint.attemptId,
    sessionId: checkpoint.sessionId,
    agentId: checkpoint.agentId,
    provider: checkpoint.provider,
    checksum: checkpoint.checksum,
  };
}

async function main() {
  const config = JSON.parse(process.argv[2]);
  const {
    sourceRoot, stateRoot, workspaceRoot, evidenceDirectory, taskInput,
    stopAfterStage, callLogPath, phase,
  } = config;
  const ledger = createPersistentTaskLedger(path.join(stateRoot, 'tasks.json'));
  const checkpoints = createCheckpointManager(path.join(stateRoot, 'checkpoints'));
  const workspaceManager = createWorkspaceManager(sourceRoot, workspaceRoot);
  const integrationManager = createIntegrationManager(
    sourceRoot, path.join(stateRoot, 'integration-backups'), { workspaceManager },
  );
  const workerAdapter = createDeterministicWorkerAdapter({
    workspaceManager, ledger, callLogPath,
  });
  const cycle = createStep1AutomationCycle({
    sourceRoot,
    stateRoot,
    workspaceRoot,
    ledger,
    checkpoints,
    workspaceManager,
    integrationManager,
    workerAdapter,
    evidenceDirectory,
    maxFixAttempts: 2,
    ...(stopAfterStage ? { stopAfterStage } : {}),
    mockUsed: createMockDisclosure(),
  });
  try {
    const result = await cycle.processTask(taskInput);
    const record = cycle.getCycleRecord(taskInput.taskId);
    const snapshot = cycle.snapshot();
    const calls = fs.existsSync(callLogPath)
      ? fs.readFileSync(callLogPath, 'utf8').trim().split('\n').filter(Boolean)
        .map((line) => JSON.parse(line))
        .filter((entry) => entry.taskId === taskInput.taskId)
      : [];
    const output = {
      phase,
      pid: process.pid,
      taskId: taskInput.taskId,
      status: result.status,
      resumed: result.resumed === true,
      skipped: result.skipped === true,
      record,
      ledgerEntry: summarizeLedgerTask(ledger.get(taskInput.taskId)),
      checkpoint: summarizeCheckpoint(checkpoints.get(taskInput.taskId)),
      checkpointId: record && record.checkpointRef || null,
      dispatcherTrace: snapshot.dispatcherTrace,
      workerCalls: calls,
    };
    process.stdout.write(JSON.stringify(output) + '\n');
  } finally {
    await cycle.close();
    try { integrationManager.close(); } catch (_) {}
    try { workspaceManager.close(); } catch (_) {}
    try { ledger.close(); } catch (_) {}
  }
}

main().catch((error) => {
  console.error(error.stack || error.message);
  process.exitCode = 1;
});

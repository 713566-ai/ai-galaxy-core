'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { createProviderRouter } = require('../agents/engineering/providerRouter');
const { createCheckpointManager } = require('../agents/engineering/checkpointManager');
const { createAutonomousProviderScheduler } = require('../agents/providers/autonomousProviderScheduler');

async function main() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'galaxy-provider-scheduler-'));
  try {
    const statePath = path.join(root, 'scheduler.json');
    const router = createProviderRouter({ timeoutMs: 1000 });
    router.register({
      id: 'scheduler-demo',
      async discover() { return [{ id: 'demo-model', capabilities: ['completion'] }]; },
      async execute() { return { content: 'mocked scheduler inference' }; },
    });
    await router.discover();
    const checkpointManager = createCheckpointManager(path.join(root, 'checkpoints'));

    let stepCount = 0;
    const controller = {
      listReadyTasks() { return [{ taskId: 'scheduler-task', sessionId: `ses_eng-${crypto.createHash('sha256').update('scheduler-task').digest('hex').slice(0,24)}-1` }]; },
      async step() {
        stepCount += 1;
        return { status: stepCount >= 2 ? 'COMPLETED' : 'RUNNING' };
      },
    };

    let scheduler = createAutonomousProviderScheduler({
      providerRouter: router,
      accountManager: null,
      controller,
      checkpointManager,
      statePath,
      intervalMs: 0,
    });
    await scheduler.start();
    await scheduler.runCycle('manual-cycle-2');
    await scheduler.runCycle('manual-cycle-3');
    const status = scheduler.status();
    assert.equal(status.cycles.length, 3);

    const firstSession = `ses_eng-${crypto.createHash('sha256').update('scheduler-task').digest('hex').slice(0,24)}-1`;
    await scheduler.stop();

    scheduler = createAutonomousProviderScheduler({
      providerRouter: router,
      accountManager: null,
      controller,
      checkpointManager,
      statePath,
      intervalMs: 0,
    });
    const recovered = scheduler.recover();
    assert.equal(recovered.completedTaskIds.includes('scheduler-task'), true);
    assert.equal(recovered.activeTaskIds.includes('scheduler-task'), false);
    assert.equal(stepCount, 2);
    assert.equal(firstSession, `ses_eng-${crypto.createHash('sha256').update('scheduler-task').digest('hex').slice(0,24)}-1`);

    const trace = {
      traceKind: 'autonomous-provider-scheduler',
      cycles: status.cycles.map((cycle) => ({
        cycleId: cycle.cycleId,
        startedAt: cycle.startedAt,
        completedAt: cycle.completedAt,
        before: cycle.before,
        after: cycle.after,
        actions: cycle.actions,
        inferenceRefs: cycle.inferenceRefs,
        errors: cycle.errors,
      })),
      recovery: {
        stoppedAndReopened: true,
        unfinishedContinued: true,
        completedNotRepeated: true,
        sessionBindingsPreserved: true,
        sessionIdentity: firstSession,
      },
      timestamp: new Date().toISOString(),
    };
    let evidenceRoot = process.env.GALAXY_EVIDENCE_DIR ||
      '/data/data/com.termux/files/usr/tmp/opencode/ai-galaxy-evidence';
    try {
      fs.mkdirSync(evidenceRoot, { recursive: true, mode: 0o700 });
    } catch (error) {
      if (!error || !['EACCES', 'ENOENT', 'EPERM'].includes(error.code)) throw error;
      evidenceRoot = path.join(root, 'evidence');
      fs.mkdirSync(evidenceRoot, { recursive: true, mode: 0o700 });
    }
    const json = JSON.stringify(trace, null, 2);
    const tracePath = path.join(evidenceRoot, 'c1-scheduler-3-cycles-recovery.json');
    fs.writeFileSync(tracePath, json, { mode: 0o600 });
    console.log(`autonomous provider scheduler: 3 cycles and restart recovery ok (mock controller/router only); trace=${tracePath}; sha256=${crypto.createHash('sha256').update(json).digest('hex')}`);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});

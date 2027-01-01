'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { createEngineeringExecutionService } = require('../agents/engineering/engineeringExecutionService');

function fakeController(results) {
  let status = 'STOPPED';
  const calls = [];
  return {
    calls,
    status: () => ({ status }),
    start() { status = 'RUNNING'; calls.push('start'); return { status }; },
    resume() { status = 'RUNNING'; calls.push('resume'); return { status }; },
    pause(reason) { status = 'PAUSED'; calls.push(`pause:${reason}`); return { status }; },
    stop() { status = 'STOPPED'; calls.push('stop'); return { status }; },
    async step() { calls.push('step'); return results.shift() || { status: 'IDLE' }; },
  };
}

async function main() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'galaxy-eng-service-'));
  try {
    const controller = fakeController([
      { status: 'COMPLETED', task: { taskId: 'one' } },
      { status: 'COMPLETED', task: { taskId: 'two' } },
      { status: 'IDLE' },
    ]);
    const service = createEngineeringExecutionService(controller, {
      statePath: path.join(root, 'service.json'), maxSteps: 2,
    });
    assert.throws(() => createEngineeringExecutionService(controller, {
      statePath: path.join(root, 'service.json'),
    }), /owned by live process/);
    const started = service.start();
    assert.equal(started.status, 'RUNNING');
    const firstBatch = await service.waitForIdle();
    assert.equal(firstBatch.status, 'PAUSED');
    assert.equal(firstBatch.steps, 2);
    assert.equal(firstBatch.lastResult.taskId, 'two');
    assert.ok(controller.calls.some((call) => call.startsWith('pause:bounded execution batch ended')));
    service.resume();
    const secondBatch = await service.waitForIdle();
    assert.equal(secondBatch.status, 'PAUSED');
    assert.equal(secondBatch.lastResult.status, 'IDLE');
    assert.equal(secondBatch.batches, 2);
    assert.equal((await service.stop()).status, 'STOPPED');
    service.close();

    const crashPath = path.join(root, 'crash-service.json');
    const childProgram = `
      const { createEngineeringExecutionService } = require(${JSON.stringify(path.resolve(__dirname, '../agents/engineering/engineeringExecutionService'))});
      const controller = {
        status: () => ({ status: 'STOPPED' }),
        start: () => ({ status: 'RUNNING' }),
        resume: () => ({ status: 'RUNNING' }),
        pause: () => ({ status: 'PAUSED' }),
        stop: () => ({ status: 'STOPPED' }),
        async step() { process.exit(73); },
      };
      const service = createEngineeringExecutionService(controller, { statePath: ${JSON.stringify(crashPath)} });
      service.start();
      setImmediate(() => process.exit(74));
    `;
    const crash = spawnSync(process.execPath, ['-e', childProgram], { encoding: 'utf8', timeout: 10000 });
    assert.equal(crash.status, 73, crash.stderr);
    const recovered = createEngineeringExecutionService(fakeController([{ status: 'IDLE' }]), {
      statePath: crashPath,
    });
    assert.equal(recovered.status().status, 'PAUSED');
    assert.equal(recovered.status().lastError.code, 'service.interrupted');
    const recoveryStart = recovered.resumeRecovered();
    assert.equal(recoveryStart.resumed, true);
    const resumedBatch = await recovered.waitForIdle();
    assert.equal(resumedBatch.status, 'PAUSED');
    assert.equal(resumedBatch.lastResult.status, 'IDLE');
    assert.equal((await recovered.stop()).status, 'STOPPED');
    recovered.close();

    let retryStepStarted;
    const retryStep = new Promise((resolve) => { retryStepStarted = resolve; });
    const retryController = fakeController([]);
    let retryCalls = 0;
    retryController.step = async () => {
      retryCalls += 1;
      if (retryCalls === 1) return { status: 'RETRY_WAIT', task: { taskId: 'retry-provider' } };
      retryStepStarted();
      if (retryCalls === 2) return { status: 'COMPLETED', task: { taskId: 'retry-provider' } };
      return { status: 'IDLE' };
    };
    const retrying = createEngineeringExecutionService(retryController, {
      statePath: path.join(root, 'retrying-service.json'),
      maxSteps: 8,
      autoContinue: true,
      retryDelayMs: 20,
    });
    retrying.start();
    const waiting = await retrying.waitForIdle();
    assert.equal(waiting.lastResult.status, 'RETRY_WAIT');
    assert.equal(waiting.resumeEligible, true);
    assert.equal(waiting.retryScheduled, true);
    let retryGuard;
    await Promise.race([
      retryStep,
      new Promise((_, reject) => {
        retryGuard = setTimeout(() => reject(new Error('scheduled provider retry did not run')), 1000);
      }),
    ]);
    clearTimeout(retryGuard);
    const retried = await retrying.waitForIdle();
    assert.equal(retried.lastResult.status, 'IDLE');
    assert.equal(retryCalls, 3);
    assert.equal(retried.resumeEligible, false);
    await retrying.stop();
    retrying.close();

    const intentionalPausePath = path.join(root, 'intentional-pause-service.json');
    const intentionallyPaused = createEngineeringExecutionService(fakeController([
      { status: 'RETRY_WAIT', task: { taskId: 'operator-paused' } },
    ]), {
      statePath: intentionalPausePath,
      maxSteps: 8,
      autoContinue: true,
      retryDelayMs: 60000,
    });
    intentionallyPaused.start();
    await intentionallyPaused.waitForIdle();
    await intentionallyPaused.pause();
    assert.equal(intentionallyPaused.status().resumeEligible, false);
    intentionallyPaused.close();
    const afterIntentionalPause = createEngineeringExecutionService(fakeController([]), {
      statePath: intentionalPausePath,
      autoContinue: true,
    });
    assert.equal(afterIntentionalPause.resumeRecovered().resumed, false,
      'restart must preserve an explicit operator pause over the last retry status');
    afterIntentionalPause.close();

    let continuationStarted;
    const continuationStep = new Promise((resolve) => { continuationStarted = resolve; });
    const continuationController = fakeController([]);
    let continuationCalls = 0;
    continuationController.step = async () => {
      continuationCalls += 1;
      if (continuationCalls === 1) return { status: 'COMPLETED', task: { taskId: 'bounded-next' } };
      continuationStarted();
      return { status: 'IDLE' };
    };
    const continuation = createEngineeringExecutionService(continuationController, {
      statePath: path.join(root, 'continuation-service.json'),
      maxSteps: 1,
      maxBatchesPerActivation: 1,
      autoContinue: true,
      continuationDelayMs: 20,
    });
    continuation.start();
    const bounded = await continuation.waitForIdle();
    assert.equal(bounded.resumeEligible, true);
    assert.equal(bounded.retryScheduled, true);
    let continuationGuard;
    await Promise.race([
      continuationStep,
      new Promise((_, reject) => {
        continuationGuard = setTimeout(() => reject(new Error('bounded continuation did not resume')), 1000);
      }),
    ]);
    clearTimeout(continuationGuard);
    const afterContinuation = await continuation.waitForIdle();
    assert.equal(continuationCalls, 2);
    assert.equal(afterContinuation.lastResult.status, 'IDLE');
    assert.equal(afterContinuation.resumeEligible, false);
    await continuation.stop();
    continuation.close();

    const automatic = createEngineeringExecutionService(fakeController([
      { status: 'COMPLETED', task: { taskId: 'auto-one' } },
      { status: 'COMPLETED', task: { taskId: 'auto-two' } },
      { status: 'COMPLETED', task: { taskId: 'auto-three' } },
      { status: 'IDLE' },
    ]), {
      statePath: path.join(root, 'automatic-service.json'),
      maxSteps: 1,
      autoContinue: true,
      maxBatchesPerActivation: 8,
    });
    automatic.start();
    const automaticResult = await automatic.waitForIdle();
    assert.equal(automaticResult.status, 'PAUSED');
    assert.equal(automaticResult.steps, 4);
    assert.equal(automaticResult.batches, 5);
    assert.equal((await automatic.stop()).status, 'STOPPED');
    automatic.close();
    const correctiveController = fakeController([
      { status: 'CORRECTION_READY', task: { taskId: 'corrective' } },
      { status: 'COMPLETED', task: { taskId: 'corrective' } },
    ]);
    const corrective = createEngineeringExecutionService(correctiveController, {
      statePath: path.join(root, 'corrective-service.json'),
      maxSteps: 8,
      autoContinue: false,
      maxBatchesPerActivation: 4,
    });
    corrective.start();
    const correctiveResult = await corrective.waitForIdle();
    assert.equal(correctiveResult.steps, 3);
    assert.equal(correctiveResult.lastResult.status, 'IDLE');
    assert.equal((await corrective.stop()).status, 'STOPPED');
    corrective.close();

    let unblockIdleStep;
    let announceIdleStep;
    const idleStepStarted = new Promise((resolve) => { announceIdleStep = resolve; });
    let wakeCalls = 0;
    const wakingController = fakeController([]);
    wakingController.step = async () => {
      wakeCalls += 1;
      if (wakeCalls === 1) {
        announceIdleStep();
        await new Promise((resolve) => { unblockIdleStep = resolve; });
        return { status: 'IDLE' };
      }
      return { status: 'IDLE' };
    };
    const waking = createEngineeringExecutionService(wakingController, {
      statePath: path.join(root, 'waking-service.json'),
      maxSteps: 8,
      autoContinue: true,
    });
    waking.start();
    await idleStepStarted;
    waking.start();
    unblockIdleStep();
    const woken = await waking.waitForIdle();
    assert.equal(wakeCalls, 2, 'admission during an idle in-flight step must request another bounded pass');
    assert.equal(woken.steps, 2);
    assert.equal((await waking.stop()).status, 'STOPPED');
    waking.close();
    console.log('engineering execution service: ok (bounded continuation, corrective continuation, restart recovery)');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
}

main().catch((error) => {
  console.error(error.stack || error.message);
  process.exitCode = 1;
});

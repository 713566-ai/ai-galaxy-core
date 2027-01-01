'use strict';

const assert = require('node:assert/strict');
const { TaskBudgetLedger, RESOURCE_KEYS } = require('../agents/engineering/taskBudgetLedger');

const limits = {
  modelCalls: 3,
  inputTokens: 100,
  outputTokens: 80,
  testRuns: 4,
  workspaceBytes: 1000,
};
const zero = Object.fromEntries(RESOURCE_KEYS.map((key) => [key, 0]));
const amounts = (overrides = {}) => ({ ...zero, ...overrides });

function testReservationExhaustionAndOversubscription() {
  const ledger = new TaskBudgetLedger(limits);
  ledger.reserve('one', amounts({ modelCalls: 2, inputTokens: 70 }));
  assert.throws(() => ledger.reserve('one', amounts()), /duplicate/i);
  assert.throws(() => ledger.reserve('two', amounts({ modelCalls: 2 })), /exhausted.*modelCalls/i);
  assert.throws(() => ledger.reserve('two', amounts({ inputTokens: 31 })), /exhausted.*inputTokens/i);
  assert.equal(ledger.snapshot().reservations.length, 1);
}

function testSettleAndRelease() {
  const ledger = new TaskBudgetLedger(limits);
  ledger.reserve('settled', amounts({ modelCalls: 2, inputTokens: 50 }));
  assert.throws(() => ledger.settle('settled', amounts({ modelCalls: 3 })), /exceeds reservation/i);
  assert.equal(ledger.snapshot().usage.modelCalls, 0, 'failed settlement is atomic');
  ledger.settle('settled', amounts({ modelCalls: 1, inputTokens: 20 }));
  assert.deepEqual(ledger.snapshot().usage, amounts({ modelCalls: 1, inputTokens: 20 }));
  assert.throws(() => ledger.settle('settled', zero), /unknown/i);
  ledger.reserve('released', amounts({ modelCalls: 2 }));
  ledger.release('released');
  assert.throws(() => ledger.release('released'), /unknown/i);
  ledger.reserve('after-release', amounts({ modelCalls: 2 }));
}

function testMalformedInputsAndUnknownResources() {
  assert.throws(() => new TaskBudgetLedger({ ...limits, mystery: 0 }), /exactly/i);
  assert.throws(() => new TaskBudgetLedger({ ...limits, testRuns: undefined }), /safe integer/i);
  assert.throws(() => new TaskBudgetLedger({ ...limits, testRuns: -1 }), /non-negative/i);
  assert.throws(() => new TaskBudgetLedger({ ...limits, testRuns: 1.5 }), /safe integer/i);
  assert.throws(() => new TaskBudgetLedger({ ...limits, testRuns: Number.MAX_SAFE_INTEGER + 1 }), /safe integer/i);
  const ledger = new TaskBudgetLedger(limits);
  assert.throws(() => ledger.reserve('', zero), /taskId/i);
  assert.throws(() => ledger.reserve('bad', { ...zero, other: 1 }), /exactly/i);
  assert.throws(() => ledger.reserve('bad', { ...zero, modelCalls: NaN }), /safe integer/i);
  assert.throws(() => ledger.reserve('bad', { ...zero, inputTokens: 0.25 }), /safe integer/i);
  assert.throws(() => ledger.settle('missing', zero), /unknown/i);
}

function testDetachedDeterministicSnapshots() {
  const supplied = amounts({ modelCalls: 1 });
  const ledger = new TaskBudgetLedger(limits);
  ledger.reserve('z-task', supplied);
  ledger.reserve('a-task', zero);
  supplied.modelCalls = 999;
  const first = ledger.snapshot();
  assert.deepEqual(first.reservations.map((entry) => entry.taskId), ['a-task', 'z-task']);
  first.limits.modelCalls = 0;
  first.usage.modelCalls = 99;
  first.reserved.modelCalls = 99;
  first.reservations[1].amounts.modelCalls = 99;
  assert.deepEqual(ledger.snapshot(), {
    limits,
    usage: zero,
    reserved: amounts({ modelCalls: 1 }),
    reservations: [
      { taskId: 'a-task', amounts: zero },
      { taskId: 'z-task', amounts: amounts({ modelCalls: 1 }) },
    ],
  });
}

function testCheckpoint() {
  const ledger = new TaskBudgetLedger(limits);
  ledger.reserve('active', amounts({ modelCalls: 2 }));
  const checkpoint = ledger.exportCheckpoint();
  const restored = new TaskBudgetLedger(limits);
  assert.equal(restored.restoreCheckpoint(checkpoint), checkpoint);
  assert.deepEqual(restored.snapshot(), ledger.snapshot());
  const before = restored.exportCheckpoint();
  for (const bad of ['{}', '{"version":2}', 'not json', ' '.repeat(256 * 1024 + 1)]) {
    assert.throws(() => restored.restoreCheckpoint(bad));
    assert.equal(restored.exportCheckpoint(), before);
  }
  const escalated = JSON.parse(before);
  escalated.limits.modelCalls += 1;
  assert.throws(() => restored.restoreCheckpoint(JSON.stringify(escalated)), /limits do not match/i);
  assert.equal(restored.exportCheckpoint(), before, 'checkpoint cannot raise configured limits');
}

testReservationExhaustionAndOversubscription();
testSettleAndRelease();
testMalformedInputsAndUnknownResources();
testDetachedDeterministicSnapshots();
testCheckpoint();
console.log('engineering-task-budget-ledger: all tests passed');

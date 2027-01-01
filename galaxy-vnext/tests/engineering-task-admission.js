'use strict';

const assert = require('node:assert/strict');
const { createTaskAdmission } = require('../agents/engineering/taskAdmission');
const { RESOURCE_KEYS } = require('../agents/engineering/taskBudgetLedger');

function vector(amount = 0) {
  return Object.fromEntries(RESOURCE_KEYS.map((key) => [key, amount]));
}

function admission(limits = vector(10)) {
  return createTaskAdmission(limits);
}

function submit(manager, taskId, options = {}) {
  return manager.submit({
    taskId,
    dependencies: options.dependencies || [],
    text: options.text || '',
    reservation: options.reservation || vector(1),
  });
}

{
  const manager = admission();
  submit(manager, 'normal');
  const claimed = manager.claim('normal', 'worker-a');
  assert.equal(claimed.status, 'claimed');
  assert.equal(claimed.workerId, 'worker-a');
  const completed = manager.complete('normal', vector(1));
  assert.equal(completed.status, 'completed');
  assert.equal(manager.snapshot().ledger.usage.modelCalls, 1);
  assert.equal(manager.snapshot().ledger.reservations.length, 0);
}

{
  const manager = admission(vector(0));
  submit(manager, 'denied', { reservation: vector(1) });
  assert.throws(() => manager.claim('denied', 'worker-a'), /budget exhausted/);
  assert.equal(manager.getTask('denied').status, 'queued');
  assert.deepEqual(manager.snapshot().ledger.reservations, []);
}

{
  const manager = admission();
  submit(manager, 'dependent', { dependencies: ['base'] });
  assert.deepEqual(manager.listReady().map((task) => task.taskId), []);
  submit(manager, 'base');
  assert.deepEqual(manager.listReady().map((task) => task.taskId), ['base']);
  manager.claim('base', 'worker-a');
  manager.complete('base', vector());
  assert.deepEqual(manager.listReady().map((task) => task.taskId), ['dependent']);
}

{
  const manager = admission();
  submit(manager, 'retry');
  manager.claim('retry', 'worker-a');
  manager.block('retry');
  assert.equal(manager.getTask('retry').status, 'blocked');
  assert.deepEqual(manager.snapshot().ledger.reservations, []);
  manager.requeue('retry');
  assert.equal(manager.getTask('retry').status, 'queued');
  assert.deepEqual(manager.listReady().map((task) => task.taskId), ['retry']);
  manager.claim('retry', 'worker-b');
  assert.equal(manager.getTask('retry').workerId, 'worker-b');
}

{
  const manager = admission();
  submit(manager, 'settle');
  manager.claim('settle', 'worker-a');
  assert.throws(() => manager.complete('settle', vector(2)), /exceeds reservation/);
  assert.equal(manager.getTask('settle').status, 'claimed');
  assert.equal(manager.snapshot().ledger.reservations.length, 1);
  assert.throws(() => manager.claim('settle', 'worker-b'), /duplicate active reservation/);
}

{
  const manager = admission();
  const original = vector(1);
  const submitted = submit(manager, 'snap', { reservation: original });
  submitted.dependencies.push('mutated');
  submitted.budgetRequest.modelCalls = 99;
  original.modelCalls = 99;
  assert.deepEqual(manager.getTask('snap').dependencies, []);
  assert.equal(manager.getTask('snap').budgetRequest.modelCalls, 1);
  const ready = manager.listReady();
  ready[0].budgetRequest.modelCalls = 88;
  assert.equal(manager.getTask('snap').budgetRequest.modelCalls, 1);
  manager.claim('snap', 'worker');
  manager.block('snap');
  assert.equal(manager.snapshot().tasks[0].status, 'blocked');
  assert.equal(manager.snapshot().tasks[0].budgetRequest.modelCalls, 1);
  assert.throws(() => submit(manager, 'snap'), /Duplicate/);
  assert.throws(() => manager.complete('snap', vector()), /not claimed/);
}

{
  const manager = admission();
  submit(manager, 'done');
  manager.claim('done', 'w'); manager.complete('done', vector(1));
  submit(manager, 'held');
  manager.claim('held', 'w');
  submit(manager, 'stopped');
  manager.claim('stopped', 'w'); manager.block('stopped');
  manager.requeue('stopped');
  submit(manager, 'waiting', { dependencies: ['missing'] });
  const checkpoint = manager.exportCheckpoint();
  const restored = admission();
  assert.equal(restored.restoreCheckpoint(checkpoint), checkpoint);
  assert.deepEqual(restored.snapshot(), manager.snapshot());
  const before = restored.exportCheckpoint();
  const bad = JSON.parse(checkpoint);
  bad.budgetRequests = bad.budgetRequests.slice(1);
  assert.throws(() => restored.restoreCheckpoint(JSON.stringify(bad)), /match/);
  assert.equal(restored.exportCheckpoint(), before);
  const mismatch = JSON.parse(checkpoint);
  mismatch.ledger.reservations[0].amounts.modelCalls = 2;
  assert.throws(() => restored.restoreCheckpoint(JSON.stringify(mismatch)), /match|budget/i);
  assert.equal(restored.exportCheckpoint(), before);
  const escalated = JSON.parse(checkpoint);
  escalated.ledger.limits.modelCalls += 1;
  assert.throws(() => restored.restoreCheckpoint(JSON.stringify(escalated)), /limits do not match/i);
  assert.equal(restored.exportCheckpoint(), before, 'restore preserves caller-configured limits');
  assert.throws(() => restored.restoreCheckpoint(' '.repeat(256 * 1024 + 1)), /size/i);
}

console.log('engineering task admission: ok');

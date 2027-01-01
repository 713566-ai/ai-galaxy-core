'use strict';

const assert = require('node:assert/strict');
const {
  createTaskQueue,
  MAX_TASKS,
  MAX_DEPENDENCIES,
  MAX_TEXT_LENGTH,
} = require('../agents/engineering/taskQueue');

function testOrderingAndReadiness() {
  const queue = createTaskQueue();
  queue.addTask({ taskId: 'z' });
  queue.addTask({ taskId: 'a' });
  queue.addTask({ taskId: 'child', dependencies: ['a'] });
  assert.deepEqual(queue.listReady().map((task) => task.taskId), ['a', 'z']);
  queue.claim('a', 'worker');
  queue.complete('a');
  assert.deepEqual(queue.listReady().map((task) => task.taskId), ['child', 'z']);
}

function testMissingDependenciesAndLaterCycles() {
  const queue = createTaskQueue();
  queue.addTask({ taskId: 'waiting', dependencies: ['future'] });
  assert.deepEqual(queue.listReady(), []);
  queue.addTask({ taskId: 'future' });
  assert.deepEqual(queue.listReady().map((task) => task.taskId), ['future']);
  queue.addTask({ taskId: 'x', dependencies: ['y'] });
  assert.throws(() => queue.addTask({ taskId: 'y', dependencies: ['x'] }), /cycle/i);
  assert.equal(queue.size, 3);
  assert.throws(() => queue.claim('waiting', 'worker'), /not ready/i);
}

function testDuplicateAndTransitions() {
  const queue = createTaskQueue();
  queue.addTask({ taskId: 'one' });
  assert.throws(() => queue.addTask({ taskId: 'one' }), /duplicate/i);
  assert.throws(() => queue.complete('one'), /not claimed/i);
  assert.throws(() => queue.block('one'), /not claimed/i);
  queue.claim('one', 'worker-1');
  assert.throws(() => queue.claim('one', 'worker-2'), /not ready/i);
  queue.block('one');
  assert.throws(() => queue.complete('one'), /not claimed/i);
  queue.requeue('one');
  assert.equal(queue.getTask('one').workerId, null);
  queue.claim('one', 'worker-2');
  queue.complete('one');
  assert.throws(() => queue.requeue('one'), /cannot be requeued/i);
}

function testSnapshotsAndLimits() {
  const queue = createTaskQueue();
  const added = queue.addTask({ taskId: 'base' });
  added.dependencies.push('corruption');
  added.status = 'completed';
  queue.claim('base', 'worker');
  const read = queue.getTask('base');
  read.dependencies.push('corruption');
  read.workerId = 'changed';
  assert.equal(queue.getTask('base').status, 'claimed');
  assert.deepEqual(queue.getTask('base').dependencies, []);
  assert.equal(queue.getTask('base').workerId, 'worker');

  assert.throws(() => queue.addTask({ taskId: 'bad', dependencies: Array(MAX_DEPENDENCIES + 1).fill('d') }), /dependencies/i);
  assert.throws(() => queue.addTask({ taskId: 'bad-text', text: 'x'.repeat(MAX_TEXT_LENGTH + 1) }), /text/i);

  const full = createTaskQueue();
  for (let index = 0; index < MAX_TASKS; index += 1) full.addTask({ taskId: `task-${index}` });
  assert.throws(() => full.addTask({ taskId: 'overflow' }), /limit/i);
}

function testCheckpointRoundTripAndValidation() {
  const source = createTaskQueue();
  source.addTask({ taskId: 'done' });
  source.claim('done', 'worker-a');
  source.complete('done');
  source.addTask({ taskId: 'blocked' });
  source.claim('blocked', 'worker-b');
  source.block('blocked');
  source.addTask({ taskId: 'claimed', dependencies: ['done'] });
  source.claim('claimed', 'worker-c');
  source.addTask({ taskId: 'waiting', dependencies: ['missing'] });
  const checkpoint = source.exportCheckpoint();

  const restored = createTaskQueue();
  assert.equal(restored.restoreCheckpoint(checkpoint), checkpoint);
  assert.deepEqual(restored.getTask('done'), source.getTask('done'));
  assert.deepEqual(restored.getTask('blocked'), source.getTask('blocked'));
  assert.deepEqual(restored.getTask('claimed'), source.getTask('claimed'));
  assert.equal(restored.exportCheckpoint(), checkpoint);

  for (const bad of [null, {}, '{', ' '.repeat(256 * 1024 + 1)]) {
    assert.throws(() => restored.restoreCheckpoint(bad));
  }
  assert.throws(() => restored.restoreCheckpoint('{"version":2,"tasks":[]}'), /invalid|unsupported/i);

  const invalid = (tasks) => JSON.stringify({ version: 1, tasks });
  const base = { taskId: 'a', dependencies: [], text: '', status: 'queued', workerId: null };
  assert.throws(() => restored.restoreCheckpoint(invalid([base, base])), /duplicate/i);
  assert.throws(() => restored.restoreCheckpoint(invalid([
    { ...base, status: 'claimed' },
  ])), /workerId/i);
  assert.throws(() => restored.restoreCheckpoint(invalid([
    { ...base, dependencies: ['b'] },
    { ...base, taskId: 'b', dependencies: ['a'] },
  ])), /cycle/i);
  assert.throws(() => restored.restoreCheckpoint(invalid([
    { ...base, status: 'claimed', workerId: 'w', dependencies: ['missing'] },
  ])), /dependency state/i);
  assert.equal(restored.exportCheckpoint(), checkpoint, 'failed restore must not partially replace queue');
}

testOrderingAndReadiness();
testMissingDependenciesAndLaterCycles();
testDuplicateAndTransitions();
testSnapshotsAndLimits();
testCheckpointRoundTripAndValidation();
console.log('engineering-task-queue: all tests passed');

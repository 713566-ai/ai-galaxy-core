'use strict';

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const { DevAgentStore } = require('../technology-intelligence/devagent/devAgentStore');

const fixture = fs.mkdtempSync(path.join(os.tmpdir(), 'devagent-store-bounds-'));

function validTask(taskId, goal = 'bounded persistence test') {
  return {
    taskId,
    knowledgeId: 'knowledge-1',
    goal,
    targetSubsystem: 'testing',
    status: 'open',
    provenance: {},
    history: [],
  };
}

try {
  const roundtripPath = path.join(fixture, 'roundtrip.json');
  const writer = new DevAgentStore(roundtripPath);
  assert.strictEqual(writer.setTask(validTask('task-1')), true);
  writer.save();
  const reader = new DevAgentStore(roundtripPath);
  assert.strictEqual(reader.load().loadedTasks, 1);
  assert.strictEqual(reader.getTask('task-1').goal, 'bounded persistence test');

  assert.throws(() => new DevAgentStore(path.join(fixture, 'bad-tasks.json'), 10001), /maxTasks must be an integer/);
  assert.throws(() => new DevAgentStore(path.join(fixture, 'bad-proposals.json'), 200, 10001), /maxProposals must be an integer/);
  assert.throws(() => new DevAgentStore(path.join(fixture, 'zero.json'), 0), /maxTasks must be an integer/);

  const oversizedPath = path.join(fixture, 'oversized.json');
  fs.writeFileSync(oversizedPath, ' '.repeat(DevAgentStore.MAX_STORE_BYTES + 1));
  const oversizedReader = new DevAgentStore(oversizedPath);
  assert.deepStrictEqual(oversizedReader.load(), { loadedTasks: 0, loadedProposals: 0, corrupted: 1 });
  assert.deepStrictEqual(oversizedReader.listTasks(), []);

  for (const [name, contents, expectedCorrupt] of [
    ['array.json', '[]', 1],
    ['missing-proposals.json', '{"tasks":[]}', 1],
    ['null.json', 'null', 1],
  ]) {
    const malformedPath = path.join(fixture, name);
    fs.writeFileSync(malformedPath, contents);
    const malformedReader = new DevAgentStore(malformedPath);
    assert.deepStrictEqual(malformedReader.load(), { loadedTasks: 0, loadedProposals: 0, corrupted: expectedCorrupt });
  }

  const fifoPath = path.join(fixture, 'store.fifo');
  const fifoResult = spawnSync('mkfifo', [fifoPath]);
  if (!fifoResult.error && fifoResult.status === 0) {
    const fifoStore = new DevAgentStore(fifoPath);
    assert.deepStrictEqual(fifoStore.load(), { loadedTasks: 0, loadedProposals: 0, corrupted: 1 });
  } else {
    console.log('special-file test skipped: mkfifo unavailable');
  }

  const oversizedSavePath = path.join(fixture, 'oversized-save.json');
  const oversizedWriter = new DevAgentStore(oversizedSavePath);
  assert.strictEqual(oversizedWriter.setTask(validTask('large-task', 'x'.repeat(DevAgentStore.MAX_STORE_BYTES))), true);
  assert.throws(() => oversizedWriter.save(), /budget exceeds|payload exceeds/);
  assert.strictEqual(fs.existsSync(`${oversizedSavePath}.${process.pid}.tmp`), false);
  assert.strictEqual(fs.existsSync(oversizedSavePath), false);

  const destinationDirectory = path.join(fixture, 'destination-directory');
  fs.mkdirSync(destinationDirectory);
  const failedSaveStore = new DevAgentStore(destinationDirectory);
  assert.strictEqual(failedSaveStore.setTask(validTask('save-failure')), true);
  assert.throws(() => failedSaveStore.save());
  assert.strictEqual(fs.statSync(destinationDirectory).isDirectory(), true);
  assert.strictEqual(fs.existsSync(`${destinationDirectory}.${process.pid}.tmp`), false);

  console.log('engineering-devagent-store-bounds: all tests passed');
} finally {
  fs.rmSync(fixture, { recursive: true, force: true });
}

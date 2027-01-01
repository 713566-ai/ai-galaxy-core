'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createCheckpointManager } = require('../agents/engineering/checkpointManager');

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'galaxy-eng-checkpoint-'));
const entry = {
  taskId: 'resume-task',
  stage: 'implementation',
  completedOperations: ['inspect bounded API', 'write helper'],
  changedFiles: [{ path: 'agents/engineering/helper.js', digest: 'a'.repeat(64) }],
  testResults: [{ name: 'focused test', status: 'not_run', summary: 'interrupted before test' }],
  pendingOperations: ['run focused test', 'request independent review'],
  agentId: 'external-opencode:worker-1',
  provider: 'opencode',
  executionBinding: {
    providerId: 'openai', modelId: 'gpt-6-luna',
    accountRef: 'acctref_0123456789abcdef0123456789abcdef',
    serviceProfileId: 'ocp_0123456789abcdef01234567',
  },
  errors: ['session ended before verification'],
  nextAction: 'run focused test',
  resumeInstructions: 'Verify the repository file digest before continuing; do not repeat completed operations.',
};

try {
  const manager = createCheckpointManager(root);
  const saved = manager.write(entry);
  assert.equal(manager.get('resume-task').checksum, saved.checksum);
  assert.deepEqual(manager.write(entry), saved, 'same checkpoint write is idempotent for stable payload');
  assert.throws(() => manager.resume('resume-task'), /verifier is required/);
  assert.throws(() => manager.resume('resume-task', () => false), /not verified/);
  const resumed = manager.resume('resume-task', (checkpoint) =>
    checkpoint.changedFiles[0].digest === 'a'.repeat(64));
  assert.deepEqual(resumed.completedOperations, entry.completedOperations);
  assert.deepEqual(resumed.pendingOperations, entry.pendingOperations);
  assert.equal(resumed.mayReplayPendingOperations, false);
  assert.deepEqual(resumed.checkpoint.executionBinding, entry.executionBinding);
  assert.throws(() => manager.write({ ...entry, changedFiles: [{ path: '../outside', digest: null }] }), /confined/);

  const filename = path.join(root, 'resume-task.checkpoint.json');
  const tampered = JSON.parse(fs.readFileSync(filename, 'utf8'));
  tampered.nextAction = 'skip review';
  fs.writeFileSync(filename, JSON.stringify(tampered));
  assert.throws(() => manager.get('resume-task'), /checksum/);
  console.log('engineering checkpoint manager: ok');
} finally {
  fs.rmSync(root, { recursive: true, force: true });
}

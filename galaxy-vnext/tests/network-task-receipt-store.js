'use strict';

const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { SwarmTaskReceiptStore } = require('../agents/network/swarmTaskReceiptStore');

function fingerprint(value) {
  return crypto.createHash('sha256').update(value).digest('hex');
}

function runSwarmTaskReceiptStoreTests() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'galaxy-swarm-task-receipts-'));
  const filePath = path.join(root, 'receipts.json');
  const senderA = 'a'.repeat(64);
  const senderB = 'b'.repeat(64);
  const taskFingerprint = fingerprint('sender-a:task-1:canonical-payload');
  try {
    let store = new SwarmTaskReceiptStore({ filePath });
    const accepted = store.begin({ senderNodeId: senderA, taskId: 'task-1', fingerprint: taskFingerprint });
    assert.equal(accepted.accepted, true);
    assert.equal(accepted.receipt.status, 'running');
    const completed = store.complete(senderA, 'task-1', taskFingerprint, {
      status: 'SUCCEEDED', output: 'durably committed',
    });
    assert.equal(completed.status, 'completed');
    assert.equal(completed.result.output, 'durably committed');

    const failedFingerprint = fingerprint('sender-a:task-failed');
    store.begin({ senderNodeId: senderA, taskId: 'task-failed', fingerprint: failedFingerprint });
    store.fail(senderA, 'task-failed', failedFingerprint, {
      code: 'worker_failed', message: 'deterministic fixture failure',
    });

    const interruptedFingerprint = fingerprint('sender-b:task-interrupted');
    store.begin({ senderNodeId: senderB, taskId: 'task-interrupted', fingerprint: interruptedFingerprint });
    assert.equal(store.health().running, 1);
    store.close();

    store = new SwarmTaskReceiptStore({ filePath });
    assert.equal(store.get(senderA, 'task-1').status, 'completed',
      'completed task receipts survive a receiver restart');
    assert.equal(store.get(senderA, 'task-failed').status, 'failed');
    assert.equal(store.get(senderB, 'task-interrupted').status, 'interrupted',
      'a task left running by a crash becomes an explicit interrupted receipt');
    const duplicate = store.begin({ senderNodeId: senderA, taskId: 'task-1', fingerprint: taskFingerprint });
    assert.equal(duplicate.accepted, false);
    assert.equal(duplicate.duplicate, true);
    assert.equal(duplicate.receipt.status, 'completed');
    assert.equal(duplicate.receipt.result.output, 'durably committed');
    const interruptedDuplicate = store.begin({
      senderNodeId: senderB, taskId: 'task-interrupted', fingerprint: interruptedFingerprint,
    });
    assert.equal(interruptedDuplicate.accepted, false);
    assert.equal(interruptedDuplicate.receipt.status, 'interrupted');
    const conflict = store.begin({
      senderNodeId: senderA, taskId: 'task-1', fingerprint: fingerprint('different-payload'),
    });
    assert.equal(conflict.conflict, true, 'same sender/task ID with a different fingerprint is rejected');
    assert.equal(store.health().completed, 1);
    assert.equal(store.health().failed, 1);
    assert.equal(store.health().interrupted, 1);

    const tampered = JSON.parse(fs.readFileSync(filePath, 'utf8'));
    tampered.entries[0].data.fingerprint = fingerprint('tampered');
    fs.writeFileSync(filePath, JSON.stringify(tampered));
    assert.throws(() => new SwarmTaskReceiptStore({ filePath }), /hash mismatch/,
      'journal tampering is detected before task receipts are trusted');

    const target = path.join(root, 'target.json');
    fs.writeFileSync(target, '{}');
    const symlink = path.join(root, 'receipts-link.json');
    fs.symlinkSync(target, symlink);
    assert.throws(() => new SwarmTaskReceiptStore({ filePath: symlink }), /regular file/,
      'receipt store rejects symlink journal files');
    assert.throws(() => store.begin({
      senderNodeId: 'bad', taskId: 'invalid', fingerprint: taskFingerprint,
    }), /valid senderNodeId/);
    process.stdout.write('PASS Domain 11 durable Swarm task receipts, replay protection and crash interruption recovery\\n');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
}

if (require.main === module) {
  try { runSwarmTaskReceiptStoreTests(); }
  catch (error) {
    process.stderr.write((error.stack || String(error)) + '\\n');
    process.exitCode = 1;
  }
}

module.exports = { runSwarmTaskReceiptStoreTests };

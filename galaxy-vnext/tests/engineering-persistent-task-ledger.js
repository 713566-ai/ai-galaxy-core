'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const crypto = require('node:crypto');
const { createPersistentTaskLedger } = require('../agents/engineering/persistentTaskLedger');

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'galaxy-eng-ledger-'));
const file = path.join(root, 'tasks.json');
const task = (taskId, dependencies = []) => ({
  taskId, title: `Task ${taskId}`, description: 'test task', priority: 10,
  dependencies, allowedFileScope: ['agents/engineering/'],
  prohibitedOperations: ['commit', 'push', 'public-deploy'],
  acceptanceCriteria: ['durable state transition'], requiredTests: [],
});
function exactEvidenceBytes(target, prefix = '') {
  const overhead = Buffer.byteLength(JSON.stringify({ note: '' }), 'utf8');
  const remaining = target - overhead - Buffer.byteLength(prefix, 'utf8');
  const emojiCount = Math.floor(remaining / 4);
  const asciiCount = remaining - emojiCount * 4;
  return { note: `${prefix}${'😀'.repeat(emojiCount)}${'a'.repeat(asciiCount)}` };
}

try {
  let ledger = createPersistentTaskLedger(file);
  const revisionBeforeRace = ledger.snapshot().revision;
  ledger.add(task('revision-race'));
  assert.throws(
    () => ledger.writeProjectState({ generation: 'stale' }, undefined, revisionBeforeRace),
    (error) => error.code === 'ledger.revision_conflict',
    'project-state writes must reject a stale ledger revision',
  );
  const revisionForState = ledger.snapshot().revision;
  ledger.writeProjectState({ generation: 'current' }, undefined, revisionForState);
  const consistentSnapshot = ledger.snapshot();
  assert.equal(consistentSnapshot.projectState.generation, 'current');
  const idempotentRevision = consistentSnapshot.revision;
  ledger.writeProjectState({ generation: 'current' }, undefined, idempotentRevision);
  assert.equal(ledger.snapshot().revision, idempotentRevision);
  assert.throws(
    () => ledger.add({ ...task('oversized-feature-evidence'), featureEvidence: [{
      note: '😀'.repeat(16385),
    }] }),
    /featureEvidence entry exceeds bound/,
    'feature evidence is bounded by UTF-8 bytes, not JavaScript string length',
  );
  for (const [taskId, note] of [
    ['evidence-ascii', 'ascii'],
    ['evidence-cyrillic', 'Кириллица'],
    ['evidence-emoji', '😀'],
    ['evidence-mixed', 'mixed Кириллица 😀'],
  ]) {
    assert.equal(ledger.add({
      ...task(taskId), featureEvidence: [{ note }],
    }).taskId, taskId);
  }
  const exactEntry = exactEvidenceBytes(64 * 1024);
  assert.equal(Buffer.byteLength(JSON.stringify(exactEntry), 'utf8'), 64 * 1024);
  ledger.add({ ...task('evidence-entry-exact'), featureEvidence: [exactEntry] });
  assert.throws(() => ledger.add({
    ...task('evidence-entry-plus-one'),
    featureEvidence: [{ note: `${exactEntry.note}a` }],
  }), /featureEvidence entry exceeds bound/);
  const aggregateTarget = 256 * 1024;
  const aggregate = Array.from({ length: 4 }, () => ({ note: '' }));
  const aggregateOverhead = Buffer.byteLength(JSON.stringify(aggregate), 'utf8');
  let aggregateRemaining = aggregateTarget - aggregateOverhead;
  for (let index = 0; index < aggregate.length; index += 1) {
    const slots = aggregate.length - index;
    const count = Math.floor(aggregateRemaining / slots);
    aggregate[index].note = 'a'.repeat(count);
    aggregateRemaining -= count;
  }
  assert.equal(Buffer.byteLength(JSON.stringify(aggregate), 'utf8'), aggregateTarget);
  ledger.add({ ...task('evidence-aggregate-exact'), featureEvidence: aggregate });
  assert.throws(() => ledger.add({
    ...task('evidence-aggregate-plus-one'),
    featureEvidence: aggregate.map((item, index) => ({
      note: `${item.note}${index === aggregate.length - 1 ? 'a' : ''}`,
    })),
  }), /featureEvidence exceeds bound/);
  const base = ledger.add(task('base'));
  const dependent = ledger.add(task('dependent', ['base']));
  ledger.add(task('binding-task'));
  const governanceReceipt = {
    operatorId: 'verified-operator-7',
    approvedAt: '2026-12-31T00:00:00.000Z',
    governanceReceipt: {
      approvalId: 'governance-approval-42',
      scopeDigest: 'c'.repeat(64),
    },
  };
  ledger.add({ ...task('governed-task'), admissionApproval: governanceReceipt });
  const durableBinding = {
    providerId: 'openai',
    modelId: 'gpt-6-luna',
    accountRef: 'acctref_0123456789abcdef0123456789abcdef',
    serviceProfileId: 'ocp_0123456789abcdef01234567',
  };
  ledger.writeWorkflowState('binding-task', { executionBinding: durableBinding });
  assert.deepEqual(ledger.get('binding-task').workflowState.executionBinding, durableBinding);
  assert.equal(base.status, 'READY');
  assert.equal(dependent.status, 'BLOCKED');
  assert.throws(() => ledger.add(task('dependent')), /duplicate/);
  assert.throws(() => ledger.add(task('cycle-a', ['cycle-b'])), /unknown dependency/);
  assert.throws(() => ledger.transition('dependent', 'ASSIGNED'), /invalid task transition/);

  ledger.add(task('interrupted'));
  ledger.transition('interrupted', 'ASSIGNED', { assignedAgent: 'agent-a', executionProvider: 'opencode' });
  ledger.transition('interrupted', 'RUNNING');
  const runningSnapshot = ledger.get('interrupted');
  assert.equal(runningSnapshot.attemptCount, 1);
  assert.equal(ledger.transition('interrupted', 'RUNNING').attemptCount, 1, 'same-state retry is idempotent');
  ledger.close();

  // Reopen preserves a durable uncertainty fence rather than authorizing replay.
  ledger = createPersistentTaskLedger(file);
  assert.equal(ledger.get('interrupted').status, 'PAUSED');
  assert.equal(ledger.get('interrupted').attemptCount, 1);
  assert.equal(ledger.get('interrupted').workerFence.reason, 'recovered_running_task');
  assert.deepEqual(ledger.get('binding-task').workflowState.executionBinding, durableBinding,
    'execution binding survives a ledger reopen');
  assert.deepEqual(ledger.get('governed-task').workflowState.admissionApproval, governanceReceipt,
    'verified Governance receipt survives a ledger reopen');
  assert.throws(() => ledger.transition('interrupted', 'ASSIGNED'), /worker uncertainty fence/);
  assert.equal(ledger.get('dependent').status, 'BLOCKED');
  ledger.transition('base', 'ASSIGNED', { assignedAgent: 'agent-a', executionProvider: 'opencode' });
  ledger.transition('base', 'RUNNING');
  ledger.transition('base', 'RUNNING');
  ledger.transition('base', 'VERIFYING', {
    checkpointRef: 'checkpoint:base:verify',
    verificationResult: { syntax: 'passed', tests: 'not-run' },
  });
  ledger.transition('base', 'REVIEW_REQUIRED');
  ledger.transition('base', 'APPROVED');
  ledger.transition('base', 'INTEGRATING');
  ledger.transition('base', 'COMPLETED');
  assert.equal(ledger.get('dependent').status, 'READY');
  ledger.transition('dependent', 'CANCELLED');
  ledger.add(task('reviewed'));
  ledger.transition('reviewed', 'ASSIGNED', { assignedAgent: 'worker-review-test' });
  ledger.transition('reviewed', 'RUNNING');
  ledger.transition('reviewed', 'VERIFYING');
  ledger.transition('reviewed', 'REVIEW_REQUIRED');
  const review = { reviewerId: 'independent-reviewer', decision: 'accept', artifactDigest: 'f'.repeat(64) };
  assert.throws(() => ledger.recordReview('reviewed', { ...review, reviewerId: 'worker-review-test' }), /own task/);
  ledger.recordReview('reviewed', review);
  assert.equal(ledger.get('reviewed').status, 'APPROVED');
  assert.deepEqual(ledger.recordReview('reviewed', review).decision, 'accept');
  assert.throws(() => ledger.recordReview('reviewed', { ...review, decision: 'reject' }), /different review/);
  ledger.add(task('review-retry'));
  ledger.transition('review-retry', 'ASSIGNED', { assignedAgent: 'worker-review-test' });
  ledger.transition('review-retry', 'RUNNING');
  ledger.transition('review-retry', 'VERIFYING', {
    verificationResult: { verified: true },
  });
  ledger.transition('review-retry', 'REVIEW_REQUIRED');
  ledger.recordReview('review-retry', {
    reviewerId: 'independent-reviewer', decision: 'reject',
    artifactDigest: 'a'.repeat(64), findings: ['tighten schema validation'],
  });
  assert.throws(() => ledger.clearRejectedReviewForRetry('review-retry', 'b'.repeat(64)),
    /matching rejected review/);
  ledger.clearRejectedReviewForRetry('review-retry', 'a'.repeat(64));
  assert.equal(ledger.get('review-retry').reviewResult, null);
  assert.equal(ledger.get('review-retry').failureInfo.code, 'review.rejected');
  ledger.transition('review-retry', 'READY');
  assert.equal(ledger.get('review-retry').status, 'READY');
  const identityTask = task('identity-a');
  ledger.add(identityTask);
  ledger.transition('identity-a', 'ASSIGNED', { assignedAgent: 'agent-a', executionProvider: 'mock' });
  ledger.transition('identity-a', 'RUNNING');
  const identitySession = `ses_eng-${crypto.createHash('sha256').update('identity-a').digest('hex').slice(0, 24)}-1`;
  assert.throws(() => ledger.beginWorkerAttempt('identity-a', {
    attemptCount: 1, agentId: 'agent-a', providerId: 'mock', sessionId: 'ses_wrong',
  }), /not bound/);
  ledger.beginWorkerAttempt('identity-a', {
    attemptCount: 1, agentId: 'agent-a', providerId: 'mock', sessionId: identitySession,
  });
  ledger.recordWorkerSession('identity-a', {
    phase: 'started', attemptCount: 1, sessionId: identitySession,
    agentId: 'agent-a', providerId: 'mock',
  });
  ledger.recordWorkerSession('identity-a', {
    phase: 'terminal', attemptCount: 1, sessionId: identitySession,
    childCloseObserved: true, terminalObserved: true, terminalOutcome: 'failed',
  });
  ledger.add(task('identity-b'));
  ledger.transition('identity-b', 'ASSIGNED', { assignedAgent: 'agent-b', executionProvider: 'mock' });
  ledger.transition('identity-b', 'RUNNING');
  const identityBSession = `ses_eng-${crypto.createHash('sha256').update('identity-b').digest('hex').slice(0, 24)}-1`;
  assert.notEqual(identitySession, identityBSession, 'session IDs differ across tasks');
  assert.throws(() => ledger.beginWorkerAttempt('identity-b', {
    attemptCount: 1, agentId: 'agent-b', providerId: 'mock', sessionId: identitySession,
  }), /not bound/);
  assert.equal(ledger.get('identity-a').workerAttempt.sessions[0].terminalOutcome, 'failed');
  ledger.transition('identity-a', 'FAILED', { failureInfo: { code: 'mock.failed', message: 'terminal worker failure' } });
  ledger.transition('identity-b', 'PAUSED', {
    workerFence: {
      reason: 'mock_unconfirmed', attemptCount: 1, sessionId: null,
      childCloseObserved: false, terminalObserved: false,
    },
  });
  const before = ledger.snapshot();
  ledger.close();

  ledger = createPersistentTaskLedger(file);
  assert.deepEqual(ledger.snapshot(), before, 'ledger survives a fresh instance');
  const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
  raw.records[0].title = 'tampered';
  fs.writeFileSync(file, JSON.stringify(raw));
  assert.throws(() => ledger.list(), /checksum/);
  ledger.close();

  const lockFile = path.join(root, 'locked.json');
  fs.writeFileSync(`${lockFile}.lock`, JSON.stringify({ pid: process.pid, token: 'occupied' }));
  const child = spawnSync(process.execPath, ['-e', `
    const { createPersistentTaskLedger } = require(${JSON.stringify(path.resolve(__dirname, '../agents/engineering/persistentTaskLedger.js'))});
    try { createPersistentTaskLedger(${JSON.stringify(lockFile)}); process.exit(2); }
    catch (error) { if (!/owned by live process/.test(error.message)) process.exit(3); }
  `], { encoding: 'utf8' });
  assert.equal(child.status, 0, child.stderr || child.stdout);
  fs.unlinkSync(`${lockFile}.lock`);

  const cycleFile = path.join(root, 'cycle.json');
  const cycleLedger = createPersistentTaskLedger(cycleFile);
  cycleLedger.add(task('cycle-x'));
  cycleLedger.add(task('cycle-y', ['cycle-x']));
  const cycleDoc = JSON.parse(fs.readFileSync(cycleFile, 'utf8'));
  const cycleX = cycleDoc.records.find((record) => record.taskId === 'cycle-x');
  cycleX.dependencies = ['cycle-y'];
  cycleX.status = 'BLOCKED';
  const cycleY = cycleDoc.records.find((record) => record.taskId === 'cycle-y');
  cycleY.status = 'BLOCKED';
  cycleDoc.checksum = require('node:crypto').createHash('sha256')
    .update(JSON.stringify({ records: cycleDoc.records, revision: cycleDoc.revision })).digest('hex');
  fs.writeFileSync(cycleFile, JSON.stringify(cycleDoc));
  assert.throws(() => cycleLedger.list(), /cycle/);
  cycleLedger.close();
  console.log('persistent engineering task ledger: ok');
} finally {
  fs.rmSync(root, { recursive: true, force: true });
}

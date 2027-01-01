'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { createEngineeringWorkflow } = require('../agents/engineering/engineeringWorkflow');
const { createArtifactEvidenceVerifier } = require('../agents/engineering/artifactEvidenceVerifier');
const { RESOURCE_KEYS } = require('../agents/engineering/taskBudgetLedger');

const vector = (n = 0) => Object.fromEntries(RESOURCE_KEYS.map((key) => [key, n]));
const artifactRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'artifact-evidence-'));
const artifactBytes = Buffer.from('read-only artifact payload');
fs.writeFileSync(path.join(artifactRoot, 'artifact.bin'), artifactBytes);
const digest = crypto.createHash('sha256').update(artifactBytes).digest('hex');
const evidence = (taskId, requirements = ['req-a']) => JSON.stringify({
  schemaVersion: 1,
  taskId,
  artifactDigest: digest,
  acceptanceRequirements: requirements,
  checks: requirements.map((requirementId) => ({
    requirementId, status: 'passed', evidence: 'caller supplied evidence',
  })),
});
const verifier = createArtifactEvidenceVerifier(artifactRoot);
const artifactPath = 'artifact.bin';
const workflow = (limits = vector(10)) => createEngineeringWorkflow(limits, { artifactEvidenceVerifier: verifier });

{
  const manager = workflow();
  manager.submit({ taskId: 'life', acceptanceRequirements: ['req-a'], budgetRequest: vector(2) });
  assert.deepEqual(manager.listReady().map((task) => task.taskId), ['life']);
  manager.claim('life', 'worker');
  const completed = manager.submitCompletion('life', evidence('life'), vector(1), artifactPath);
  assert.equal(completed.task.status, 'completed');
  assert.equal(completed.review.authorId, 'worker');
  assert.equal(manager.snapshot().admission.ledger.usage.modelCalls, 1);
  assert.deepEqual(manager.snapshot().admission.ledger.reservations, []);
  assert.throws(() => manager.review('life', 'worker', 'accept'), /own result/);
  assert.equal(manager.review('life', 'reviewer', 'accept', 'ok').status, 'accepted');
}

{
  const manager = workflow();
  manager.submit({ taskId: 'atomic', acceptanceRequirements: ['a', 'b'], budgetRequest: vector(1) });
  manager.claim('atomic', 'worker');
  assert.throws(() => manager.submitCompletion('atomic', evidence('wrong', ['a', 'b']), vector(1), artifactPath), /taskId/);
  assert.throws(() => manager.submitCompletion('atomic', evidence('atomic', ['a']), vector(1), artifactPath), /requirements/);
  assert.throws(() => manager.submitCompletion('atomic', '{', vector(1), artifactPath), /Invalid task evidence/);
  assert.throws(() => manager.submitCompletion('atomic', evidence('atomic', ['a', 'b']), vector(2), artifactPath), /exceeds reservation/);
  assert.equal(manager.getTask('atomic').status, 'claimed');
  assert.equal(manager.snapshot().admission.ledger.reservations.length, 1);
  assert.equal(manager.getReview('atomic'), undefined);
  assert.throws(() => manager.submit({ taskId: 'dupe', acceptanceRequirements: ['x', 'x'], budgetRequest: vector() }), /unique/);
}

{
  const manager = workflow();
  manager.submit({ taskId: 'dependent', dependencies: ['base'], acceptanceRequirements: ['r'], budgetRequest: vector(1) });
  manager.submit({ taskId: 'base', acceptanceRequirements: ['r'], budgetRequest: vector(1) });
  assert.deepEqual(manager.listReady().map((task) => task.taskId), ['base']);
  manager.claim('base', 'w');
  manager.block('base');
  assert.equal(manager.snapshot().admission.ledger.reservations.length, 0);
  manager.requeue('base');
  manager.claim('base', 'w');
  manager.submitCompletion('base', evidence('base', ['r']), vector(1), artifactPath);
  assert.deepEqual(manager.listReady().map((task) => task.taskId), ['dependent']);
}

{
  const manager = workflow();
  const submitted = manager.submit({ taskId: 'detach', acceptanceRequirements: ['r'], budgetRequest: vector(1) });
  submitted.dependencies.push('forged');
  submitted.budgetRequest.modelCalls = 99;
  const listed = manager.listReady();
  listed[0].budgetRequest.modelCalls = 88;
  manager.claim('detach', 'w');
  const result = manager.submitCompletion('detach', evidence('detach', ['r']), vector(1), artifactPath);
  result.evidence.acceptanceRequirements.push('forged');
  result.review.review = { reviewerId: 'forged' };
  const snapshot = manager.snapshot();
  snapshot.admission.tasks[0].dependencies.push('bad');
  snapshot.reviews[0].status = 'rejected';
  assert.deepEqual(manager.getTask('detach').dependencies, []);
  assert.equal(manager.getTask('detach').budgetRequest.modelCalls, 1);
  assert.equal(manager.getReview('detach').status, 'awaiting_review');
  assert.equal(manager.review('detach', 'reviewer', 'reject').status, 'rejected');
  assert.throws(() => manager.review('detach', 'reviewer', 'reject', 'no'), /already been reviewed/);
}

{
  const manager = workflow();
  manager.submit({ taskId: 'reject', acceptanceRequirements: ['r'], budgetRequest: vector(1) });
  manager.claim('reject', 'w');
  manager.submitCompletion('reject', evidence('reject', ['r']), vector(1), artifactPath);
  assert.equal(manager.review('reject', 'reviewer', 'reject', 'needs work').status, 'rejected');
}

{
  const manager = workflow();
  for (const taskId of ['first', 'second']) {
    manager.submit({ taskId, acceptanceRequirements: ['r'], budgetRequest: vector(1) });
    manager.claim(taskId, 'worker');
    assert.equal(manager.submitCompletion(taskId, evidence(taskId, ['r']), vector(1), artifactPath).review.status, 'awaiting_review');
  }
  assert.equal(manager.snapshot().reviews.length, 2);
}

{
  const suppliedLimits = vector(8);
  const manager = workflow(suppliedLimits);
  manager.submit({ taskId: 'queued', acceptanceRequirements: ['b', 'a'], budgetRequest: vector(1) });
  manager.submit({ taskId: 'claimed', acceptanceRequirements: ['r'], budgetRequest: vector(1) });
  manager.claim('claimed', 'worker-c');
  manager.submit({ taskId: 'blocked', acceptanceRequirements: ['r'], budgetRequest: vector(1) });
  manager.claim('blocked', 'worker-b');
  manager.block('blocked');
  manager.submit({ taskId: 'done-a', acceptanceRequirements: ['z', 'a'], budgetRequest: vector(1) });
  manager.claim('done-a', 'worker-a');
  manager.submitCompletion('done-a', evidence('done-a', ['z', 'a']), vector(1), artifactPath);
  manager.review('done-a', 'reviewer', 'accept', 'ok');
  manager.submit({ taskId: 'done-r', acceptanceRequirements: ['r'], budgetRequest: vector(1) });
  manager.claim('done-r', 'worker-r');
  manager.submitCompletion('done-r', evidence('done-r', ['r']), vector(1), artifactPath);
  manager.review('done-r', 'reviewer', 'reject', 'fix');
  const checkpoint = manager.exportCheckpoint();
  suppliedLimits.modelCalls = 100;
  const restored = workflow(vector(8));
  assert.equal(restored.restoreCheckpoint(checkpoint), checkpoint);
  assert.deepEqual(restored.snapshot(), manager.snapshot());
  assert.equal(restored.snapshot().admission.ledger.limits.modelCalls, 8);
  assert.deepEqual(JSON.parse(checkpoint).requirements.map((entry) => entry.taskId),
    ['blocked', 'claimed', 'done-a', 'done-r', 'queued']);

  const original = restored.exportCheckpoint();
  const wrongWorker = JSON.parse(original);
  wrongWorker.reviewGate.results.find((item) => item.taskId === 'done-a').authorId = 'other';
  assert.throws(() => restored.restoreCheckpoint(JSON.stringify(wrongWorker)), /match/);
  const missingReview = JSON.parse(original);
  missingReview.reviewGate.results.pop();
  assert.throws(() => restored.restoreCheckpoint(JSON.stringify(missingReview)), /match|unmatched/);
  const extraReview = JSON.parse(original);
  extraReview.reviewGate.results[0].taskId = 'queued';
  assert.throws(() => restored.restoreCheckpoint(JSON.stringify(extraReview)));
  assert.equal(restored.exportCheckpoint(), original);
  assert.throws(() => restored.restoreCheckpoint(' '.repeat(256 * 1024 + 1)), /maximum size/);
  assert.throws(() => restored.restoreCheckpoint(JSON.stringify({ ...JSON.parse(original), version: 2 })));
}

{
  const mismatchManager = workflow();
  mismatchManager.submit({ taskId: 'mismatch', acceptanceRequirements: ['req-a'], budgetRequest: vector(1) });
  mismatchManager.claim('mismatch', 'w');
  const wrong = JSON.parse(evidence('mismatch'));
  wrong.artifactDigest = 'a'.repeat(64);
  assert.throws(() => mismatchManager.submitCompletion('mismatch', JSON.stringify(wrong), vector(1), artifactPath), /does not match bytes/);
  assert.equal(mismatchManager.getTask('mismatch').status, 'claimed');
  assert.equal(mismatchManager.snapshot().admission.ledger.reservations.length, 1);
  assert.equal(mismatchManager.getReview('mismatch'), undefined);

  for (const [taskId, submittedPath] of [
    ['missing', 'missing.bin'], ['traversal', '../outside.bin'], ['nonregular', '.'],
  ]) {
    const manager = workflow();
    manager.submit({ taskId, acceptanceRequirements: ['r'], budgetRequest: vector(1) });
    manager.claim(taskId, 'w');
    assert.throws(() => manager.submitCompletion(taskId, evidence(taskId), vector(1), submittedPath));
    assert.equal(manager.getTask(taskId).status, 'claimed');
    assert.equal(manager.snapshot().admission.ledger.reservations.length, 1);
    assert.equal(manager.getReview(taskId), undefined);
  }

  const symlinkPath = path.join(artifactRoot, 'link.bin');
  try {
    fs.symlinkSync(path.join(artifactRoot, 'artifact.bin'), symlinkPath);
    const manager = workflow();
    manager.submit({ taskId: 'symlink', acceptanceRequirements: ['r'], budgetRequest: vector(1) });
    manager.claim('symlink', 'w');
    assert.throws(() => manager.submitCompletion('symlink', evidence('symlink'), vector(1), 'link.bin'));
    assert.equal(manager.getTask('symlink').status, 'claimed');
    assert.equal(manager.getReview('symlink'), undefined);
  } finally { fs.unlinkSync(symlinkPath); }

  const failureWorkflow = createEngineeringWorkflow(vector(2), {
    artifactEvidenceVerifier: { verify() { throw new Error('verifier failed'); } },
  });
  failureWorkflow.submit({ taskId: 'failure', acceptanceRequirements: ['r'], budgetRequest: vector(1) });
  failureWorkflow.claim('failure', 'w');
  assert.throws(() => failureWorkflow.submitCompletion('failure', evidence('failure', ['r']), vector(1), artifactPath), /verifier failed/);
  assert.equal(failureWorkflow.getTask('failure').status, 'claimed');
  assert.equal(failureWorkflow.snapshot().admission.ledger.reservations.length, 1);
  assert.equal(failureWorkflow.getReview('failure'), undefined);
  assert.deepEqual(fs.readFileSync(path.join(artifactRoot, 'artifact.bin')), artifactBytes);

  const unconfigured = createEngineeringWorkflow(vector(2));
  unconfigured.submit({ taskId: 'unconfigured', acceptanceRequirements: ['r'], budgetRequest: vector(1) });
  unconfigured.claim('unconfigured', 'w');
  assert.throws(() => unconfigured.submitCompletion('unconfigured', evidence('unconfigured', ['r']), vector(1), artifactPath), /not configured/);
  assert.equal(unconfigured.getTask('unconfigured').status, 'claimed');
  assert.equal(unconfigured.getReview('unconfigured'), undefined);
}

console.log('engineering workflow: ok');

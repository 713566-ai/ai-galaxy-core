'use strict';

const assert = require('node:assert/strict');
const {
  createReviewGate,
  HARD_MAX_RESULTS,
  HARD_MAX_NOTE_LENGTH,
} = require('../agents/engineering/reviewGate');

const digest = 'a'.repeat(64);

function expectThrows(fn, pattern) {
  assert.throws(fn, pattern);
}

{
  const gate = createReviewGate();
  const submitted = gate.submit({ taskId: 'task-1', authorId: 'author', artifactDigest: digest });
  assert.equal(submitted.status, 'awaiting_review');
  expectThrows(() => gate.review('task-1', 'author', 'accept'), /own result/);
  assert.equal(gate.getResult('task-1').status, 'awaiting_review');

  const accepted = gate.review('task-1', 'reviewer', 'accept', 'Looks good');
  assert.equal(accepted.status, 'accepted');
  assert.deepEqual(accepted.review, { reviewerId: 'reviewer', decision: 'accept', note: 'Looks good' });
  expectThrows(() => gate.review('task-1', 'other', 'reject'), /already been reviewed/);

  gate.submit({ taskId: 'task-2', authorId: 'author', artifactDigest: digest });
  assert.equal(gate.review('task-2', 'reviewer', 'reject').status, 'rejected');
}

{
  const gate = createReviewGate({ maxResults: 1, maxNoteLength: 4 });
  expectThrows(() => createReviewGate({ maxResults: HARD_MAX_RESULTS + 1 }), /maxResults/);
  expectThrows(() => createReviewGate({ maxNoteLength: HARD_MAX_NOTE_LENGTH + 1 }), /maxNoteLength/);
  expectThrows(() => gate.submit({ taskId: 'x', authorId: 'a', artifactDigest: 'bad' }), /SHA-256/);
  gate.submit({ taskId: 'x', authorId: 'a', artifactDigest: digest });
  expectThrows(() => gate.submit({ taskId: 'y', authorId: 'a', artifactDigest: digest }), /limit/);
  expectThrows(() => gate.review('x', 'r', 'maybe'), /decision/);
  expectThrows(() => gate.review('x', 'r', 'accept', '12345'), /at most 4/);
}

{
  const gate = createReviewGate();
  gate.submit({ taskId: 'snapshot', authorId: 'a', artifactDigest: digest });
  const snapshot = gate.snapshot();
  snapshot.results[0].review = { reviewerId: 'forged' };
  snapshot.results[0].status = 'accepted';
  assert.equal(gate.getResult('snapshot').status, 'awaiting_review');
  const result = gate.getResult('snapshot');
  result.review = { reviewerId: 'also-forged' };
  assert.equal(gate.getResult('snapshot').review, null);
}

{
  const gate = createReviewGate({ maxResults: 3, maxNoteLength: 8 });
  gate.submit({ taskId: 'z', authorId: 'a', artifactDigest: digest });
  gate.submit({ taskId: 'a', authorId: 'b', artifactDigest: digest });
  gate.review('a', 'r', 'reject', 'nope');
  const checkpoint = gate.exportCheckpoint();
  const restored = createReviewGate({ maxResults: 3, maxNoteLength: 8 });
  assert.equal(restored.restoreCheckpoint(checkpoint), checkpoint);
  assert.deepEqual(restored.snapshot().results, gate.snapshot().results);
  for (const bad of ['{', JSON.stringify({ version: 2, results: [] }),
    JSON.stringify({ version: 1, results: [{ ...gate.snapshot().results[0], extra: true }] })]) {
    assert.throws(() => restored.restoreCheckpoint(bad));
  }
  assert.throws(() => restored.restoreCheckpoint(' '.repeat(256 * 1024 + 1)), /maximum size/);
  const before = restored.exportCheckpoint();
  assert.throws(() => restored.restoreCheckpoint(JSON.stringify({
    version: 1, results: [{ ...gate.snapshot().results[0], submittedAt: 9 }],
  })));
  assert.equal(restored.exportCheckpoint(), before);
}

console.log('engineering review gate tests passed');

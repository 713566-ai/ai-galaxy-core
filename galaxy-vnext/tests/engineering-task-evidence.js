'use strict';

const assert = require('node:assert/strict');
const { MAX_INPUT_BYTES, validateTaskEvidence } = require('../agents/engineering/taskEvidence');

const digest = 'a'.repeat(64);
function valid(overrides = {}) {
  return {
    schemaVersion: 1,
    taskId: 'ENG-123',
    artifactDigest: digest,
    acceptanceRequirements: ['req-b', 'req-a'],
    checks: [
      { requirementId: 'req-b', status: 'passed', evidence: 'caller supplied note' },
      { requirementId: 'req-a', status: 'passed', evidence: 'another caller supplied note' },
    ],
    ...overrides,
  };
}
const encode = (value) => JSON.stringify(value);

assert.equal(validateTaskEvidence({}).error, 'input_not_string');
assert.equal(validateTaskEvidence(null).error, 'input_not_string');
assert.equal(validateTaskEvidence('not json').error, 'invalid_json');
assert.equal(validateTaskEvidence('[]').error, 'invalid_record');
assert.equal(validateTaskEvidence(encode({ ...valid(), extra: true })).error, 'invalid_fields');
assert.equal(validateTaskEvidence(encode({ ...valid(), schemaVersion: 2 })).error, 'unsupported_version');
assert.equal(validateTaskEvidence(encode({ ...valid(), taskId: '' })).error, 'invalid_task_id');
assert.equal(validateTaskEvidence(encode({ ...valid(), artifactDigest: 'xyz' })).error, 'invalid_artifact_digest');
assert.equal(validateTaskEvidence(encode({ ...valid(), acceptanceRequirements: ['bad id'] })).error, 'invalid_requirement_id');
assert.equal(validateTaskEvidence(encode({ ...valid(), acceptanceRequirements: ['req-a', 'req-a'] })).error, 'duplicate_requirement');
assert.equal(validateTaskEvidence(encode({ ...valid(), checks: [] })).error, 'missing_check');
assert.equal(validateTaskEvidence(encode({ ...valid(), checks: [...valid().checks, valid().checks[0]] })).error, 'duplicate_check');
assert.equal(validateTaskEvidence(encode({ ...valid(), checks: [valid().checks[0]] })).error, 'missing_check');
assert.equal(validateTaskEvidence(encode({ ...valid(), checks: [
  ...valid().checks,
  { requirementId: 'req-extra', status: 'passed', evidence: 'note' },
] })).error, 'extra_check');
assert.equal(validateTaskEvidence(encode({ ...valid(), checks: [
  { ...valid().checks[0], status: 'failed' }, valid().checks[1],
] })).error, 'check_not_passed');
assert.equal(validateTaskEvidence(encode({ ...valid(), checks: [
  { ...valid().checks[0], other: 'x' }, valid().checks[1],
] })).error, 'invalid_check_fields');
assert.equal(validateTaskEvidence(encode({ ...valid(), checks: [
  { ...valid().checks[0], evidence: '' }, valid().checks[1],
] })).error, 'invalid_evidence');
assert.equal(validateTaskEvidence(' '.repeat(MAX_INPUT_BYTES + 1)).error, 'input_too_large');
assert.equal(validateTaskEvidence(encode({ ...valid(), acceptanceRequirements: [] })).error, 'invalid_requirements');

const result = validateTaskEvidence(encode(valid()));
assert.equal(result.ok, true);
assert.equal(result.verified, false);
assert.deepEqual(result.record.acceptanceRequirements, ['req-a', 'req-b']);
assert.equal(result.record.artifactDigest, digest);
assert.match(result.canonical, /^\{"schemaVersion":1,/);
const roundTrip = validateTaskEvidence(result.canonical);
assert.equal(roundTrip.ok, true);
assert.equal(roundTrip.canonical, result.canonical);
assert.deepEqual(roundTrip.record, result.record);

const exactLimit = ' '.repeat(MAX_INPUT_BYTES - Buffer.byteLength(encode(valid()))) + encode(valid());
assert.equal(Buffer.byteLength(exactLimit), MAX_INPUT_BYTES);
assert.equal(validateTaskEvidence(exactLimit).ok, true);

console.log('engineering task evidence tests passed');

'use strict';

const MAX_INPUT_BYTES = 64 * 1024;
const MAX_REQUIREMENTS = 128;
const MAX_CHECKS = 128;
const MAX_ID_LENGTH = 128;
const MAX_TEXT_LENGTH = 4096;

const TOP_LEVEL_FIELDS = ['schemaVersion', 'taskId', 'artifactDigest', 'acceptanceRequirements', 'checks'];
const CHECK_FIELDS = ['requirementId', 'status', 'evidence'];
const ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._:-]*$/;
const DIGEST_PATTERN = /^[a-fA-F0-9]{64}$/;

function failure(code) {
  return { ok: false, verified: false, error: code };
}

function isPlainJsonObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function hasExactFields(value, expected) {
  const actual = Object.keys(value).sort();
  const wanted = expected.slice().sort();
  return actual.length === wanted.length && actual.every((key, index) => key === wanted[index]);
}

function validId(value) {
  return typeof value === 'string' &&
    value.length > 0 &&
    value.length <= MAX_ID_LENGTH &&
    ID_PATTERN.test(value);
}

function validEvidence(value) {
  return typeof value === 'string' && value.length > 0 && value.length <= MAX_TEXT_LENGTH;
}

function canonicalStringify(record) {
  return JSON.stringify({
    schemaVersion: 1,
    taskId: record.taskId,
    artifactDigest: record.artifactDigest,
    acceptanceRequirements: record.acceptanceRequirements,
    checks: record.checks.map((check) => ({
      requirementId: check.requirementId,
      status: check.status,
      evidence: check.evidence,
    })),
  });
}

function validateTaskEvidence(input) {
  if (typeof input !== 'string') return failure('input_not_string');

  let byteLength;
  try {
    byteLength = Buffer.byteLength(input, 'utf8');
  } catch (_) {
    return failure('invalid_input');
  }
  if (byteLength > MAX_INPUT_BYTES) return failure('input_too_large');

  let parsed;
  try {
    parsed = JSON.parse(input);
  } catch (_) {
    return failure('invalid_json');
  }
  if (!isPlainJsonObject(parsed)) return failure('invalid_record');
  if (!hasExactFields(parsed, TOP_LEVEL_FIELDS)) return failure('invalid_fields');
  if (parsed.schemaVersion !== 1) return failure('unsupported_version');
  if (!validId(parsed.taskId)) return failure('invalid_task_id');
  if (typeof parsed.artifactDigest !== 'string' || !DIGEST_PATTERN.test(parsed.artifactDigest)) {
    return failure('invalid_artifact_digest');
  }

  if (!Array.isArray(parsed.acceptanceRequirements) ||
      parsed.acceptanceRequirements.length === 0 ||
      parsed.acceptanceRequirements.length > MAX_REQUIREMENTS) {
    return failure('invalid_requirements');
  }
  const requirements = [];
  const requirementSet = new Set();
  for (const requirementId of parsed.acceptanceRequirements) {
    if (!validId(requirementId)) return failure('invalid_requirement_id');
    if (requirementSet.has(requirementId)) return failure('duplicate_requirement');
    requirementSet.add(requirementId);
    requirements.push(requirementId);
  }

  if (!Array.isArray(parsed.checks) || parsed.checks.length > MAX_CHECKS) {
    return failure('invalid_checks');
  }
  const checkSet = new Set();
  const checks = [];
  for (const check of parsed.checks) {
    if (!isPlainJsonObject(check) || !hasExactFields(check, CHECK_FIELDS)) {
      return failure('invalid_check_fields');
    }
    if (!validId(check.requirementId)) return failure('invalid_check_requirement_id');
    if (!requirementSet.has(check.requirementId)) return failure('extra_check');
    if (checkSet.has(check.requirementId)) return failure('duplicate_check');
    if (check.status !== 'passed') return failure('check_not_passed');
    if (!validEvidence(check.evidence)) return failure('invalid_evidence');
    checkSet.add(check.requirementId);
    checks.push({
      requirementId: check.requirementId,
      status: 'passed',
      evidence: check.evidence,
    });
  }
  if (checkSet.size !== requirementSet.size) return failure('missing_check');

  requirements.sort();
  checks.sort((a, b) => a.requirementId < b.requirementId ? -1 : a.requirementId > b.requirementId ? 1 : 0);
  const record = {
    schemaVersion: 1,
    taskId: parsed.taskId,
    artifactDigest: parsed.artifactDigest.toLowerCase(),
    acceptanceRequirements: requirements,
    checks,
  };
  return {
    ok: true,
    verified: false,
    record,
    canonical: canonicalStringify(record),
  };
}

module.exports = {
  MAX_INPUT_BYTES,
  validateTaskEvidence,
};

'use strict';

// Provider-independent evidence validation. This module does not implement
// cryptography or assert that any provider can produce authoritative evidence.
// Callers must supply an issuer trust map and a verifier for the issuer's
// declared proof scheme. Local digests below are chain-integrity aids only.
const crypto = require('node:crypto');

const CONTRACT_VERSION = 1;
const STATES = Object.freeze(['running', 'completed', 'failed', 'cancelled', 'unknown']);
const TERMINAL_STATES = new Set(['completed', 'failed', 'cancelled']);
const VERIFIED_EVIDENCE = new WeakSet();
const IDENTITY_FIELDS = Object.freeze([
  'providerId',
  'modelId',
  'backendInstanceId',
  'backendOperationId',
  'requestGeneration',
  'taskId',
  'attemptId',
  'sessionId',
  'idempotencyKey',
]);
const REQUIRED_IDENTITY_FIELDS = new Set(IDENTITY_FIELDS.filter((field) => field !== 'backendInstanceId'));
const EVIDENCE_FIELDS = new Set([
  'contractVersion',
  'operationIdentity',
  'state',
  'issuer',
  'issuerKeyId',
  'generation',
  'eventSequence',
  'observedAt',
  'cancellationRequestId',
  'terminalReason',
  'previousEvidenceDigest',
  'proof',
]);
const HEX_DIGEST = /^[a-f0-9]{64}$/;

function isRecord(value) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

function resultError(code, message) { return { ok: false, code, message }; }
function resultOk(value) { return { ok: true, code: 'ok', value }; }

function normalizeIdentity(identity) {
  if (!isRecord(identity)) return resultError('identity_invalid', 'operation identity must be a plain object');
  for (const field of Object.keys(identity)) {
    if (!IDENTITY_FIELDS.includes(field)) {
      return resultError('identity_unknown_field', `unsupported operation identity field: ${field}`);
    }
  }
  for (const field of REQUIRED_IDENTITY_FIELDS) {
    if (field === 'requestGeneration') continue;
    if (typeof identity[field] !== 'string' || !identity[field].trim()) {
      return resultError('identity_field_invalid', `${field} must be a non-empty string`);
    }
  }
  if (identity.backendInstanceId !== undefined &&
      (typeof identity.backendInstanceId !== 'string' || !identity.backendInstanceId.trim())) {
    return resultError('identity_field_invalid', 'backendInstanceId must be a non-empty string when supplied');
  }
  if (!Number.isSafeInteger(identity.requestGeneration) || identity.requestGeneration < 1) {
    return resultError('generation_invalid', 'requestGeneration must be a positive safe integer');
  }
  if (identity.backendOperationId === identity.sessionId) {
    return resultError('operation_session_collision', 'backendOperationId must be distinct from sessionId');
  }
  if (identity.backendOperationId === identity.idempotencyKey ||
      identity.sessionId === identity.idempotencyKey) {
    return resultError('identity_collision', 'backendOperationId, sessionId, and idempotencyKey must be distinct');
  }
  const normalized = {};
  for (const field of IDENTITY_FIELDS) {
    if (identity[field] !== undefined) normalized[field] = identity[field];
  }
  return resultOk(normalized);
}

function validateOperationIdentity(identity, expected) {
  const normalized = normalizeIdentity(identity);
  if (!normalized.ok) return normalized;
  if (expected === undefined || expected === null) return normalized;
  if (!isRecord(expected)) return resultError('expected_identity_invalid', 'expected identity must be a plain object');
  for (const field of Object.keys(expected)) {
    if (!IDENTITY_FIELDS.includes(field)) {
      return resultError('expected_identity_unknown_field', `unsupported expected identity field: ${field}`);
    }
    if (normalized.value[field] !== expected[field]) {
      return resultError('identity_mismatch', `${field} does not match the expected operation identity`);
    }
  }
  return normalized;
}

function normalizeEvidence(evidence) {
  if (!isRecord(evidence)) return resultError('evidence_invalid', 'evidence must be a plain object');
  for (const field of Object.keys(evidence)) {
    if (!EVIDENCE_FIELDS.has(field)) {
      return resultError('evidence_unknown_field', `unsupported evidence field: ${field}`);
    }
  }
  for (const field of ['contractVersion', 'operationIdentity', 'state', 'issuer', 'issuerKeyId',
    'generation', 'eventSequence', 'observedAt', 'proof']) {
    if (!Object.prototype.hasOwnProperty.call(evidence, field)) {
      return resultError('evidence_field_missing', `${field} is required`);
    }
  }
  if (evidence.contractVersion !== CONTRACT_VERSION) {
    return resultError('contract_version_unsupported', 'unsupported evidence contract version');
  }
  const identity = normalizeIdentity(evidence.operationIdentity);
  if (!identity.ok) return identity;
  if (!STATES.includes(evidence.state)) return resultError('state_invalid', 'evidence state is unsupported');
  for (const field of ['issuer', 'issuerKeyId']) {
    if (typeof evidence[field] !== 'string' || !evidence[field].trim()) {
      return resultError('evidence_field_invalid', `${field} must be a non-empty string`);
    }
  }
  if (!Number.isSafeInteger(evidence.generation) || evidence.generation < 1 ||
      evidence.generation !== identity.value.requestGeneration) {
    return resultError('generation_mismatch', 'generation must equal operationIdentity.requestGeneration');
  }
  if (!Number.isSafeInteger(evidence.eventSequence) || evidence.eventSequence < 1) {
    return resultError('event_sequence_invalid', 'eventSequence must be a positive safe integer');
  }
  if (typeof evidence.observedAt !== 'string' || !Number.isFinite(Date.parse(evidence.observedAt)) ||
      new Date(evidence.observedAt).toISOString() !== evidence.observedAt) {
    return resultError('observed_at_invalid', 'observedAt must be a canonical UTC ISO timestamp');
  }
  if (evidence.cancellationRequestId !== undefined &&
      (typeof evidence.cancellationRequestId !== 'string' || !evidence.cancellationRequestId.trim())) {
    return resultError('cancellation_request_invalid', 'cancellationRequestId must be a non-empty string');
  }
  if (evidence.terminalReason !== undefined &&
      (typeof evidence.terminalReason !== 'string' || !evidence.terminalReason.trim())) {
    return resultError('terminal_reason_invalid', 'terminalReason must be a non-empty string');
  }
  if (evidence.previousEvidenceDigest !== undefined &&
      (typeof evidence.previousEvidenceDigest !== 'string' || !HEX_DIGEST.test(evidence.previousEvidenceDigest))) {
    return resultError('previous_digest_invalid', 'previousEvidenceDigest must be a lowercase SHA-256 digest');
  }
  if (!isRecord(evidence.proof) || Object.keys(evidence.proof).sort().join(',') !== 'scheme,value' ||
      typeof evidence.proof.scheme !== 'string' || !evidence.proof.scheme.trim() ||
      typeof evidence.proof.value !== 'string' || !evidence.proof.value.trim()) {
    return resultError('proof_invalid', 'proof must contain non-empty scheme and value strings');
  }
  const normalized = {
    contractVersion: evidence.contractVersion,
    operationIdentity: identity.value,
    state: evidence.state,
    issuer: evidence.issuer,
    issuerKeyId: evidence.issuerKeyId,
    generation: evidence.generation,
    eventSequence: evidence.eventSequence,
    observedAt: evidence.observedAt,
  };
  for (const field of ['cancellationRequestId', 'terminalReason', 'previousEvidenceDigest']) {
    if (evidence[field] !== undefined) normalized[field] = evidence[field];
  }
  normalized.proof = { scheme: evidence.proof.scheme, value: evidence.proof.value };
  return resultOk(normalized);
}

function identityKey(identity) {
  return JSON.stringify(IDENTITY_FIELDS.map((field) =>
    Object.prototype.hasOwnProperty.call(identity, field) ? identity[field] : null));
}

function signingPayload(evidence) {
  const { proof, ...payload } = evidence;
  return JSON.stringify(payload);
}

function evidenceDigest(evidence) {
  const normalized = normalizeEvidence(evidence);
  if (!normalized.ok) return normalized;
  return resultOk(crypto.createHash('sha256').update(JSON.stringify(normalized.value)).digest('hex'));
}

function trustedIssuerConfig(trustedIssuers, issuer, issuerKeyId) {
  if (!isRecord(trustedIssuers)) return null;
  const entry = trustedIssuers[issuer];
  if (!isRecord(entry) || !Array.isArray(entry.keyIds) || !entry.keyIds.includes(issuerKeyId)) return null;
  return entry;
}

function validateEvidenceEnvelope(evidence, options = {}, expectedIdentity) {
  const normalized = normalizeEvidence(evidence);
  if (!normalized.ok) return normalized;
  const expected = validateOperationIdentity(normalized.value.operationIdentity, expectedIdentity);
  if (!expected.ok) return expected;
  const issuerConfig = trustedIssuerConfig(
    options.trustedIssuers, normalized.value.issuer, normalized.value.issuerKeyId,
  );
  if (!issuerConfig) return resultError('issuer_untrusted', 'evidence issuer/key is not trusted');
  if (typeof options.verifyProof !== 'function') {
    return resultError('verifier_missing', 'an explicit proof verifier is required');
  }
  let verified = false;
  try {
    verified = options.verifyProof({
      payload: signingPayload(normalized.value),
      proof: normalized.value.proof,
      issuer: normalized.value.issuer,
      issuerKeyId: normalized.value.issuerKeyId,
      issuerConfig,
      evidence: normalized.value,
    }) === true;
  } catch (_) {
    return resultError('proof_verifier_error', 'evidence proof verifier failed');
  }
  if (!verified) return resultError('proof_invalid', 'evidence proof was not verified');
  Object.freeze(normalized.value.operationIdentity);
  Object.freeze(normalized.value.proof);
  Object.freeze(normalized.value);
  VERIFIED_EVIDENCE.add(normalized.value);
  return resultOk(normalized.value);
}

function validateEvidenceTransition(previousEvidence, nextEvidence, options = {}, expectedIdentity) {
  const next = validateEvidenceEnvelope(nextEvidence, options, expectedIdentity);
  if (!next.ok) return next;
  if (previousEvidence === null || previousEvidence === undefined) return next;
  const previous = validateEvidenceEnvelope(previousEvidence, options, expectedIdentity);
  if (!previous.ok) return previous;
  if (identityKey(previous.value.operationIdentity) !== identityKey(next.value.operationIdentity)) {
    return resultError('operation_identity_changed', 'evidence transition changed operation identity or generation');
  }
  if (TERMINAL_STATES.has(previous.value.state)) {
    return resultError('terminal_immutable', 'terminal operation evidence cannot transition');
  }
  if (next.value.eventSequence <= previous.value.eventSequence) {
    return resultError('event_sequence_replayed', 'eventSequence must increase monotonically');
  }
  if (next.value.previousEvidenceDigest !== undefined) {
    const digest = evidenceDigest(previous.value);
    if (!digest.ok || next.value.previousEvidenceDigest !== digest.value) {
      return resultError('previous_digest_mismatch', 'previousEvidenceDigest does not match prior evidence');
    }
  }
  return next;
}

function isAuthoritativeTerminal(evidence) {
  return isRecord(evidence) && VERIFIED_EVIDENCE.has(evidence) &&
    TERMINAL_STATES.has(evidence.state);
}

function authorizesRetry(evidence) {
  return isRecord(evidence) && VERIFIED_EVIDENCE.has(evidence) &&
    (evidence.state === 'failed' || evidence.state === 'cancelled');
}

module.exports = Object.freeze({
  CONTRACT_VERSION,
  STATES,
  TERMINAL_STATES: Object.freeze(Array.from(TERMINAL_STATES)),
  validateOperationIdentity,
  validateEvidenceEnvelope,
  validateEvidenceTransition,
  evidenceDigest,
  isAuthoritativeTerminal,
  authorizesRetry,
});

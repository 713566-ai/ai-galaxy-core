'use strict';

const assert = require('node:assert/strict');
const {
  CONTRACT_VERSION,
  validateOperationIdentity,
  validateEvidenceEnvelope,
  validateEvidenceTransition,
  evidenceDigest,
  isAuthoritativeTerminal,
  authorizesRetry,
} = require('../agents/engineering/providerExecutionEvidence');

let checks = 0;
function check(condition, message) {
  checks += 1;
  assert.ok(condition, message);
}
function rejected(result, code) {
  check(result.ok === false, `expected rejection (${code})`);
  check(result.code === code, `expected code ${code}, got ${result.code}`);
}

const identity = Object.freeze({
  providerId: 'provider-a',
  modelId: 'model-a',
  backendInstanceId: 'backend-instance-a',
  backendOperationId: 'backend-op-a-1',
  requestGeneration: 1,
  taskId: 'task-a',
  attemptId: 'task-a:1',
  sessionId: 'ses_eng-task-a-1',
  idempotencyKey: 'dispatch-key-a-1',
});
const trust = Object.freeze({
  trustedIssuers: Object.freeze({
    'provider-a-authority': Object.freeze({ keyIds: Object.freeze(['key-a']) }),
  }),
  verifyProof({ payload, proof, issuer }) {
    return typeof payload === 'string' && issuer === 'provider-a-authority' &&
      proof.scheme === 'test-verifier-fixture' && proof.value === 'fixture-valid';
  },
});
function evidence(state, overrides = {}) {
  return {
    contractVersion: CONTRACT_VERSION,
    operationIdentity: { ...identity },
    state,
    issuer: 'provider-a-authority',
    issuerKeyId: 'key-a',
    generation: 1,
    eventSequence: 1,
    observedAt: '2026-12-29T00:00:00.000Z',
    proof: { scheme: 'test-verifier-fixture', value: 'fixture-valid' },
    ...overrides,
  };
}
function verified(state, overrides = {}) {
  return validateEvidenceEnvelope(evidence(state, overrides), trust, identity);
}

// 1. Valid operation identity.
check(validateOperationIdentity(identity).ok, 'valid operation identity');

// 2. Missing identity fields.
const missingIdentity = { ...identity };
delete missingIdentity.backendOperationId;
rejected(validateOperationIdentity(missingIdentity), 'identity_field_invalid');

// 3. Session ID cannot be used as backend operation ID.
rejected(validateOperationIdentity({
  ...identity, backendOperationId: identity.sessionId,
}), 'operation_session_collision');

// 4. Valid evidence envelope.
check(verified('running').ok, 'valid running evidence verifies');

// 5. Missing evidence fields.
const missingEvidence = evidence('running');
delete missingEvidence.issuerKeyId;
rejected(validateEvidenceEnvelope(missingEvidence, trust), 'evidence_field_missing');

// 6. Unknown/untrusted issuer.
rejected(validateEvidenceEnvelope(evidence('running', { issuer: 'unknown-issuer' }), trust), 'issuer_untrusted');

// 7. Missing verifier.
rejected(validateEvidenceEnvelope(evidence('running'), {
  trustedIssuers: trust.trustedIssuers,
}), 'verifier_missing');

// 8. Invalid signature/proof.
rejected(validateEvidenceEnvelope(evidence('running', {
  proof: { scheme: 'test-verifier-fixture', value: 'invalid' },
}), trust), 'proof_invalid');

// 9. Valid running → completed transition.
check(validateEvidenceTransition(
  evidence('running'),
  evidence('completed', { eventSequence: 2 }),
  trust,
  identity,
).ok, 'running to completed');

// 10. Valid running → failed transition.
check(validateEvidenceTransition(
  evidence('running'),
  evidence('failed', { eventSequence: 2 }),
  trust,
  identity,
).ok, 'running to failed');

// 11. Valid running → cancelled transition.
check(validateEvidenceTransition(
  evidence('running'),
  evidence('cancelled', { eventSequence: 2, cancellationRequestId: 'cancel-a-1' }),
  trust,
  identity,
).ok, 'running to cancelled');

// 12. Illegal terminal-to-running transition.
rejected(validateEvidenceTransition(
  evidence('completed'),
  evidence('running', { eventSequence: 2 }),
  trust,
  identity,
), 'terminal_immutable');

// 13. Terminal-state mutation.
rejected(validateEvidenceTransition(
  evidence('failed'),
  evidence('cancelled', { eventSequence: 2 }),
  trust,
  identity,
), 'terminal_immutable');

// 14. Stale generation.
rejected(validateEvidenceEnvelope(evidence('running', { generation: 0 }), trust), 'generation_mismatch');

// 15. Replayed event sequence.
rejected(validateEvidenceTransition(
  evidence('running', { eventSequence: 4 }),
  evidence('failed', { eventSequence: 4 }),
  trust,
  identity,
), 'event_sequence_replayed');

// 16. Operation identity mismatch.
rejected(validateEvidenceEnvelope(evidence('running', {
  operationIdentity: { ...identity, backendOperationId: 'different-operation' },
}), trust, identity), 'identity_mismatch');

// 17. Task/attempt/session mismatch.
for (const [field, value] of [
  ['taskId', 'task-other'],
  ['attemptId', 'task-a:2'],
  ['sessionId', 'ses_other'],
]) {
  rejected(validateEvidenceEnvelope(evidence('running', {
    operationIdentity: { ...identity, [field]: value },
  }), trust, identity), 'identity_mismatch');
}

// 18. Provider/model mismatch.
for (const [field, value] of [['providerId', 'provider-b'], ['modelId', 'model-b']]) {
  rejected(validateEvidenceEnvelope(evidence('running', {
    operationIdentity: { ...identity, [field]: value },
  }), trust, identity), 'identity_mismatch');
}

// 19. Previous evidence digest mismatch.
rejected(validateEvidenceTransition(
  evidence('running'),
  evidence('failed', { eventSequence: 2, previousEvidenceDigest: '0'.repeat(64) }),
  trust,
  identity,
), 'previous_digest_mismatch');

// 20. Boolean-only cancellation confirmation is not part of the schema.
rejected(validateEvidenceEnvelope(evidence('cancelled', {
  backendCancellationConfirmed: true,
}), trust), 'evidence_unknown_field');

// 21. Unknown evidence is not terminal and does not authorize retry.
const unknown = verified('unknown').value;
check(!isAuthoritativeTerminal(unknown), 'unknown is not terminal');
check(!authorizesRetry(unknown), 'unknown does not authorize retry');
check(!isAuthoritativeTerminal(evidence('completed')), 'unverified completion is not authoritative');
check(!authorizesRetry(evidence('failed')), 'unverified failure does not authorize retry');

// 22. Missing authoritative evidence fails closed.
check(!isAuthoritativeTerminal(null), 'missing evidence is not terminal');
check(!authorizesRetry(null), 'missing evidence does not authorize retry');
rejected(validateEvidenceEnvelope(evidence('running'), {}), 'issuer_untrusted');

// 23. Terminal evidence does not require cancellation evidence for completion.
check(isAuthoritativeTerminal(verified('completed').value), 'completed is terminal without cancellation claim');
check(!authorizesRetry(verified('completed').value), 'completed does not authorize retry');
check(authorizesRetry(verified('failed').value), 'verified terminal failure can be considered by retry policy');
check(authorizesRetry(verified('cancelled').value), 'verified cancellation can be considered by retry policy');

// 24. Evidence digest is deterministic and is not proof verification.
const digestA = evidenceDigest(evidence('running'));
const digestB = evidenceDigest(evidence('running'));
check(digestA.ok && digestA.value === digestB.value, 'evidence digest is deterministic');
check(verified('running').ok, 'digest is not used in place of verifier');

console.log(`provider execution evidence: ${checks} assertions passed`);

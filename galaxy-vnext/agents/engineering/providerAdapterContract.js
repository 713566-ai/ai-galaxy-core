'use strict';

// Shared surface for provider-specific lifecycle adapters. This module never
// creates backend operation IDs and never treats process/session state as
// backend evidence. A lifecycle handler is authoritative only when its
// evidence passes provider trust and the ENG-010 verifier.
const {
  TERMINAL_STATES,
  validateOperationIdentity,
  validateEvidenceEnvelope,
} = require('./providerExecutionEvidence');

const CLASSIFICATIONS = Object.freeze([
  'VERIFIED_LIFECYCLE',
  'LIMITED',
  'UNSUPPORTED_UNATTENDED',
]);
const INFERENCE_ADAPTER_METHODS = Object.freeze([
  'identifyProvider',
  'discoverAuthenticationMethods',
  'authenticate',
  'getAccountIdentity',
  'discoverModels',
  'discoverCapabilities',
  'serializeRequest',
  'executeInference',
  'normalizeResponse',
  'classifyError',
  'getQuotaStatus',
  'healthCheck',
  'recover',
  'getAdapterMetadata',
]);
const INFERENCE_ADAPTER_CONTRACT_VERSION = 1;

function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function unsupported(operation, reason = 'provider does not implement this evidence-backed operation') {
  return Object.freeze({
    ok: false,
    status: 'unsupported',
    code: 'provider.capability_unsupported',
    operation,
    reason,
  });
}

function validateInferenceAdapter(adapter, expectedProviderId) {
  if (!isRecord(adapter)) {
    return Object.freeze({ ok: false, code: 'adapter_invalid', missingMethods: INFERENCE_ADAPTER_METHODS.slice() });
  }
  const metadata = typeof adapter.getAdapterMetadata === 'function'
    ? (() => { try { return adapter.getAdapterMetadata(); } catch (_) { return null; } })()
    : null;
  const missingMethods = INFERENCE_ADAPTER_METHODS.filter((name) =>
    typeof adapter[name] !== 'function');
  if (missingMethods.length) {
    return Object.freeze({ ok: false, code: 'adapter_methods_missing', missingMethods });
  }
  if (!isRecord(metadata) || metadata.contractVersion !== INFERENCE_ADAPTER_CONTRACT_VERSION ||
      typeof metadata.providerId !== 'string' ||
      (expectedProviderId !== undefined && metadata.providerId !== expectedProviderId)) {
    return Object.freeze({
      ok: false,
      code: 'adapter_metadata_invalid',
      missingMethods: [],
    });
  }
  return Object.freeze({
    ok: true,
    code: 'ok',
    providerId: metadata.providerId,
    contractVersion: INFERENCE_ADAPTER_CONTRACT_VERSION,
  });
}

function unknown(operation, code, reason) {
  return Object.freeze({
    ok: false,
    status: 'unknown',
    code,
    operation,
    reason,
    authoritative: false,
  });
}

function requestIdentity(request) {
  if (!isRecord(request)) return null;
  const required = [
    'providerId', 'modelId', 'taskId', 'attemptId', 'sessionId',
    'idempotencyKey', 'requestGeneration',
  ];
  if (required.some((field) => request[field] === undefined)) return null;
  return {
    providerId: request.providerId,
    modelId: request.modelId,
    taskId: request.taskId,
    attemptId: request.attemptId,
    sessionId: request.sessionId,
    idempotencyKey: request.idempotencyKey,
    requestGeneration: request.requestGeneration,
  };
}

function createProviderAdapterSurface(options = {}) {
  const providerId = options.providerId;
  if (typeof providerId !== 'string' || !providerId.trim()) {
    throw new TypeError('providerId must be a non-empty string');
  }
  const handlers = options.handlers || {};
  if (!isRecord(handlers)) throw new TypeError('handlers must be an object');
  for (const name of ['start', 'cancel', 'observe']) {
    if (handlers[name] !== undefined && typeof handlers[name] !== 'function') {
      throw new TypeError(`${name} handler must be a function`);
    }
  }
  const features = options.features === undefined ? {} : options.features;
  if (!isRecord(features)) throw new TypeError('features must be an object');
  const hasVerifier = Boolean(options.evidenceOptions &&
    isRecord(options.evidenceOptions.trustedIssuers) &&
    typeof options.evidenceOptions.verifyProof === 'function');
  const legacyExecution = typeof options.legacyExecution === 'function';
  const verifiedCapabilities = {
    operationIdentity: false,
    exactLookup: false,
    exactCancellation: false,
    terminalEvidence: false,
  };
  function getCapabilities() {
    const verifiedLifecycle = Boolean(
      handlers.start && handlers.cancel && handlers.observe && hasVerifier &&
      Object.values(verifiedCapabilities).every(Boolean),
    );
    const classification = verifiedLifecycle
      ? 'VERIFIED_LIFECYCLE'
      : legacyExecution ? 'LIMITED' : 'UNSUPPORTED_UNATTENDED';
    return Object.freeze({
      providerId,
      classification,
      unattendedExecution: verifiedLifecycle
        ? 'VERIFIED_LIFECYCLE' : 'UNSUPPORTED_UNATTENDED',
      legacyExecutionAvailable: legacyExecution,
      backendOperationIdentity: verifiedCapabilities.operationIdentity,
      exactOperationLookup: verifiedCapabilities.exactLookup,
      exactOperationCancellation: verifiedCapabilities.exactCancellation,
      authoritativeTerminalEvidence: verifiedCapabilities.terminalEvidence,
      evidenceVerifierConfigured: hasVerifier,
      features: Object.freeze({ ...features }),
    });
  }

  function verifiedEvidence(evidence, expectedIdentity) {
    if (!hasVerifier) return unknown('evidence', 'provider.evidence_verifier_unavailable',
      'trusted issuer configuration and an ENG-010 verifier are required');
    const result = validateEvidenceEnvelope(
      evidence, options.evidenceOptions, expectedIdentity,
    );
    return result.ok
      ? Object.freeze({ ok: true, evidence: result.value })
      : unknown('evidence', `provider.evidence_${result.code}`, result.message);
  }

  async function start(request, context = {}) {
    if (typeof handlers.start !== 'function') return unsupported('start');
    if (!hasVerifier) {
      return unknown('start', 'provider.evidence_verifier_unavailable',
        'refusing dispatch without an ENG-010 evidence verifier');
    }
    const expected = requestIdentity(request);
    if (!expected || expected.providerId !== providerId) {
      return unknown('start', 'provider.request_identity_invalid',
        'dispatch request lacks exact provider/model/task/attempt/session identity');
    }
    let result;
    try { result = await handlers.start(request, context); }
    catch (_) {
      return unknown('start', 'provider.dispatch_outcome_unknown',
        'provider dispatch threw without authoritative operation evidence');
    }
    if (!isRecord(result) || typeof result.status !== 'string') {
      return unknown('start', 'provider.dispatch_outcome_unknown',
        'provider returned no structured dispatch outcome');
    }
    if (result.status === 'request_accepted') {
      return Object.freeze({
        ok: true, status: 'request_accepted',
        code: 'provider.request_accepted',
        operationIdentity: null, evidence: null, authoritative: false,
      });
    }
    if (result.status === 'backend_operation_identity_unavailable') {
      return unknown('start', 'provider.backend_operation_identity_unavailable',
        'provider did not return its backend-issued operation identity');
    }
    if (result.status === 'dispatch_outcome_unknown') {
      return unknown('start', 'provider.dispatch_outcome_unknown',
        'provider could not establish whether dispatch occurred');
    }
    if (result.status !== 'running' || !result.operationIdentity || !result.evidence) {
      return unknown('start', 'provider.start_result_invalid',
        'start must return running evidence or an explicit non-authoritative outcome');
    }
    const identity = validateOperationIdentity(result.operationIdentity, expected);
    if (!identity.ok) return unknown('start', `provider.${identity.code}`, identity.message);
    const checked = verifiedEvidence(result.evidence, identity.value);
    if (!checked.ok || checked.evidence.state !== 'running') {
      return unknown('start', checked.code || 'provider.start_evidence_invalid',
        checked.message || 'start evidence must authoritatively report running');
    }
    verifiedCapabilities.operationIdentity = true;
    return Object.freeze({
      ok: true, status: 'running', code: 'provider.operation_running',
      operationIdentity: identity.value, evidence: checked.evidence, authoritative: true,
    });
  }

  async function cancel(operationIdentity, context = {}) {
    if (typeof handlers.cancel !== 'function') return unsupported('cancel');
    if (!hasVerifier) {
      return unknown('cancel', 'provider.evidence_verifier_unavailable',
        'refusing cancellation claims without an ENG-010 evidence verifier');
    }
    const identity = validateOperationIdentity(operationIdentity, { providerId });
    if (!identity.ok) return unknown('cancel', `provider.${identity.code}`, identity.message);
    let result;
    try { result = await handlers.cancel(identity.value, context); }
    catch (_) {
      return unknown('cancel', 'provider.cancellation_outcome_unknown',
        'provider cancellation outcome is unknown');
    }
    if (isRecord(result) && result.status === 'request_accepted') {
      return Object.freeze({
        ok: true, status: 'request_accepted',
        code: 'provider.cancellation_request_accepted',
        operationIdentity: identity.value, evidence: null, authoritative: false,
      });
    }
    if (isRecord(result) && result.status === 'rejected') {
      return Object.freeze({
        ok: false, status: 'rejected', code: 'provider.cancellation_rejected',
        operationIdentity: identity.value, authoritative: false,
      });
    }
    if (!isRecord(result) || !result.evidence) {
      return unknown('cancel', 'provider.cancellation_outcome_unknown',
        'request acknowledgement is not cancellation evidence');
    }
    const checked = verifiedEvidence(result.evidence, identity.value);
    if (!checked.ok) return checked;
    if (checked.evidence.state === 'cancelled') verifiedCapabilities.exactCancellation = true;
    if (checked.evidence.state === 'unknown' || checked.evidence.state === 'running') {
      return Object.freeze({
        ok: true, status: checked.evidence.state,
        code: `provider.operation_${checked.evidence.state}`,
        operationIdentity: identity.value, evidence: checked.evidence, authoritative: false,
      });
    }
    return Object.freeze({
      ok: true,
      status: checked.evidence.state === 'cancelled' ? 'cancelled' : 'terminal_observed',
      code: checked.evidence.state === 'cancelled'
        ? 'provider.operation_cancelled' : `provider.operation_${checked.evidence.state}`,
      operationIdentity: identity.value,
      evidence: checked.evidence,
      authoritative: true,
    });
  }

  async function observe(operationIdentity, context = {}) {
    if (typeof handlers.observe !== 'function') return unsupported('observe');
    if (!hasVerifier) {
      return unknown('observe', 'provider.evidence_verifier_unavailable',
        'authoritative observation requires an ENG-010 verifier');
    }
    const identity = validateOperationIdentity(operationIdentity, { providerId });
    if (!identity.ok) return unknown('observe', `provider.${identity.code}`, identity.message);
    let result;
    try { result = await handlers.observe(identity.value, context); }
    catch (_) {
      return unknown('observe', 'provider.observation_unknown',
        'provider observation failed');
    }
    if (!isRecord(result) || !result.evidence) {
      return unknown('observe', 'provider.observation_unknown',
        'provider returned no authoritative lifecycle evidence');
    }
    const checked = verifiedEvidence(result.evidence, identity.value);
    if (!checked.ok) return checked;
    if (checked.evidence.state !== 'unknown') {
      verifiedCapabilities.exactLookup = true;
    }
    if (TERMINAL_STATES.includes(checked.evidence.state)) {
      verifiedCapabilities.terminalEvidence = true;
    }
    return Object.freeze({
      ok: true,
      status: checked.evidence.state,
      code: `provider.operation_${checked.evidence.state}`,
      operationIdentity: identity.value,
      evidence: checked.evidence,
      authoritative: checked.evidence.state !== 'unknown',
    });
  }

  return Object.freeze({
    getCapabilities,
    start,
    cancel,
    observe,
  });
}

module.exports = Object.freeze({
  CLASSIFICATIONS,
  INFERENCE_ADAPTER_METHODS,
  INFERENCE_ADAPTER_CONTRACT_VERSION,
  validateInferenceAdapter,
  createProviderAdapterSurface,
  unsupported,
});

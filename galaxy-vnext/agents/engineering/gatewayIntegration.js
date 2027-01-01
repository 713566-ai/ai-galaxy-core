'use strict';

const crypto = require('node:crypto');

function gatewaySessionId(taskId, attemptCount = 1) {
  if (typeof taskId !== 'string' || !taskId.trim()) {
    throw new TypeError('gateway taskId is required');
  }
  const attempt = Number.isSafeInteger(attemptCount) && attemptCount > 0 ? attemptCount : 1;
  return `ses_eng-${crypto.createHash('sha256').update(taskId).digest('hex').slice(0, 24)}-${attempt}`;
}

function wrapGatewayError(code, error) {
  const message = error && error.message ? error.message : String(error || 'inference failed');
  return Object.assign(new Error(`${code}: ${message.slice(0, 512)}`), {
    code,
    cause: error,
  });
}

function assertGatewayResult(result, code) {
  if (!result || result.status !== 'SUCCEEDED') {
    const status = result && result.status ? result.status : 'INVALID';
    const detail = result && result.error ? `:${result.error}` : '';
    throw Object.assign(new Error(`${code}: inference status ${status}${detail}`), {
      code,
      inferenceStatus: status,
    });
  }
  return result;
}

function gatewayInferenceView(result, inferenceResultStore) {
  if (!result || typeof result !== 'object') return null;
  const persisted = inferenceResultStore && typeof inferenceResultStore.get === 'function' &&
    typeof result.responseRef === 'string'
    ? inferenceResultStore.get(result.responseRef) : null;
  return Object.freeze({
    attemptId: result.attemptId || null,
    taskId: result.taskId || null,
    sessionId: result.sessionId || null,
    status: result.status || null,
    providerId: result.providerId || null,
    modelId: result.modelId || null,
    accountRef: result.accountRef || null,
    responseRef: result.responseRef || null,
    responseHash: result.responseHash || null,
    checkpointRef: result.checkpointRef || null,
    submittedAt: result.submittedAt || null,
    persisted: Boolean(persisted),
    persistedResponseHash: persisted && persisted.responseHash ? persisted.responseHash : null,
    persistedSessionId: persisted && persisted.sessionId ? persisted.sessionId : null,
    contentPresent: Boolean(persisted && typeof persisted.responseText === 'string' &&
      persisted.responseText.length > 0),
  });
}

module.exports = {
  gatewaySessionId,
  wrapGatewayError,
  assertGatewayResult,
  gatewayInferenceView,
};

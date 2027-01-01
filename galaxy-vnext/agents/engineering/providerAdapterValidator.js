'use strict';

const vm = require('node:vm');
const {
  INFERENCE_ADAPTER_CONTRACT_VERSION,
  INFERENCE_ADAPTER_METHODS,
} = require('./providerAdapterContract');

const FORBIDDEN_SOURCE_PATTERNS = Object.freeze([
  /\b(?:require|import|process|global|globalThis|eval|Function|WebSocket)\b/,
  /\b(?:fetch|XMLHttpRequest|WebTransport)\b/,
  /\b(?:child_process|worker_threads|node:fs|node:net|node:http|node:https)\b/,
]);

function validateProviderAdapterSource(source, options = {}) {
  if (typeof source !== 'string' || !source.trim() || Buffer.byteLength(source, 'utf8') > 256 * 1024) {
    return Object.freeze({ ok: false, code: 'source_invalid', syntaxPassed: false });
  }
  if (typeof options.providerId !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9._-]{0,95}$/.test(options.providerId)) {
    return Object.freeze({ ok: false, code: 'provider_id_invalid', syntaxPassed: false });
  }
  let syntaxPassed = false;
  try {
    new vm.Script(source, { filename: 'generated-provider-adapter.js' });
    syntaxPassed = true;
  } catch (error) {
    return Object.freeze({
      ok: false, code: 'syntax_invalid', syntaxPassed: false,
      syntaxError: String(error && error.name || 'SyntaxError').slice(0, 64),
    });
  }
  const forbidden = FORBIDDEN_SOURCE_PATTERNS.some((pattern) => pattern.test(source));
  if (forbidden) {
    return Object.freeze({
      ok: false,
      code: 'ambient_capability_reference',
      syntaxPassed,
      contractVersion: INFERENCE_ADAPTER_CONTRACT_VERSION,
      contractMethodsPresent: false,
      contractTestsPassed: false,
      isolatedRuntimeVerified: false,
      activationEligible: false,
      reason: 'Generated source references ambient execution, network, module, or process capabilities.',
    });
  }
  const methods = INFERENCE_ADAPTER_METHODS.filter((name) =>
    new RegExp(`\\b${name}\\b`).test(source));
  const contractMethodsPresent = methods.length === INFERENCE_ADAPTER_METHODS.length;
  return Object.freeze({
    ok: contractMethodsPresent,
    code: contractMethodsPresent ? 'static_contract_shape_present' : 'contract_methods_missing',
    syntaxPassed,
    contractVersion: INFERENCE_ADAPTER_CONTRACT_VERSION,
    contractMethodsPresent,
    presentMethods: methods,
    missingMethods: INFERENCE_ADAPTER_METHODS.filter((name) => !methods.includes(name)),
    // Static checks are not a sandbox or executable contract test. The
    // lifecycle must not activate generated code on this evidence alone.
    contractTestsPassed: false,
    isolatedRuntimeVerified: false,
    activationEligible: false,
  });
}

module.exports = { validateProviderAdapterSource, FORBIDDEN_SOURCE_PATTERNS };

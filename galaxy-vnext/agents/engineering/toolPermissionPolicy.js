'use strict';

const READ_ONLY_CAPABILITIES = new Set([
  'repository.list',
  'repository.read',
  'repository.analyze',
  'proposal.verify',
]);

const FORBIDDEN_CAPABILITY_PATTERNS = [
  /(?:^|[._-])(exec|execute|process|shell|command)(?:$|[._-])/i,
  /(?:^|[._-])(network|http|https|socket|fetch)(?:$|[._-])/i,
  /(?:^|[._-])(write|patch|apply|delete|remove|filesystem|file-system)(?:$|[._-])/i,
  /(?:^|[._-])(kernel|world|mutate|mutation)(?:$|[._-])/i,
  /(?:^|[._-])(autonomous|agent|self-act)(?:$|[._-])/i,
];

const MAX_REQUEST_BYTES = 8192;
const MAX_GRANTS = 32;

function decision(allowed, reason, capability) {
  return Object.freeze({ allowed, reason, capability: typeof capability === 'string' ? capability : null });
}

/**
 * Evaluate a permission request from bounded JSON text only.
 *
 * Taking serialized text prevents caller-provided getters, Proxy traps, custom
 * iterators, or prototypes from running inside this policy. This function does
 * not execute the requested capability.
 */
function evaluateToolPermission(requestJson) {
  if (typeof requestJson !== 'string') return decision(false, 'malformed_request', null);
  if (Buffer.byteLength(requestJson, 'utf8') > MAX_REQUEST_BYTES) {
    return decision(false, 'request_too_large', null);
  }

  let request;
  try {
    request = JSON.parse(requestJson);
  } catch (_) {
    return decision(false, 'malformed_request', null);
  }
  if (!request || typeof request !== 'object' || Array.isArray(request)) {
    return decision(false, 'malformed_request', null);
  }

  const keys = Object.keys(request);
  if (keys.some((key) => !['capability', 'grants', 'args'].includes(key))) {
    return decision(false, 'malformed_request', null);
  }
  const capability = request.capability;
  if (typeof capability !== 'string' || capability.length === 0 || capability.trim() !== capability) {
    return decision(false, 'malformed_request', null);
  }
  if (Object.prototype.hasOwnProperty.call(request, 'args')
    && (!request.args || typeof request.args !== 'object' || Array.isArray(request.args))) {
    return decision(false, 'malformed_args', capability);
  }
  if (!Array.isArray(request.grants)) return decision(false, 'malformed_grants', capability);
  if (request.grants.length > MAX_GRANTS) return decision(false, 'too_many_grants', capability);
  if (FORBIDDEN_CAPABILITY_PATTERNS.some((pattern) => pattern.test(capability))) {
    return decision(false, 'forbidden_capability', capability);
  }
  if (!READ_ONLY_CAPABILITIES.has(capability)) {
    return decision(false, 'unknown_capability', capability);
  }

  const seen = new Set();
  for (let i = 0; i < request.grants.length; i += 1) {
    const grant = request.grants[i];
    if (typeof grant !== 'string' || grant.length === 0 || grant.trim() !== grant) {
      return decision(false, 'malformed_grants', capability);
    }
    if (seen.has(grant)) return decision(false, 'duplicate_grant', capability);
    seen.add(grant);
    if (!READ_ONLY_CAPABILITIES.has(grant)) return decision(false, 'unknown_grant', capability);
  }

  if (!seen.has(capability)) return decision(false, 'explicit_grant_required', capability);
  return decision(true, 'explicit_read_only_grant', capability);
}

module.exports = { evaluateToolPermission, MAX_REQUEST_BYTES, MAX_GRANTS };

'use strict';

const { isValidHttpsUrl } = require('../discovery/normalizer');

const KNOWLEDGE_STATUSES = Object.freeze([
  'indexed',
  'evaluated',
  'approved',
  'rejected',
  'integrated',
  'archived',
]);

const LICENSE_VERIFICATION_STATUSES = Object.freeze([
  'missing',
  'unverified',
  'verified_spdx',
]);

const FIELD_LIMITS = Object.freeze({
  id: 128,
  source: 32,
  externalId: 96,
  name: 160,
  description: 1000,
  url: 300,
  purpose: 500,
  language: 48,
  arrayItem: 64,
  maxArrayItems: 24,
  note: 300,
});
const PROVENANCE_SCHEMA_VERSION = 1;

function validateProvenanceEnvelope(envelope) {
  if (!envelope || typeof envelope !== 'object' || Array.isArray(envelope)) {
    return { valid: false, errors: ['invalid_provenance_envelope'] };
  }
  if (envelope.schemaVersion !== PROVENANCE_SCHEMA_VERSION) {
    return { valid: false, errors: ['unsupported_provenance_version'] };
  }
  const allowed = ['source-reported', 'caller-asserted', 'local-observed'];
  if (!envelope.fieldProvenance || typeof envelope.fieldProvenance !== 'object' || Array.isArray(envelope.fieldProvenance)) {
    return { valid: false, errors: ['invalid_field_provenance'] };
  }
  for (const value of Object.values(envelope.fieldProvenance)) {
    if (!allowed.includes(value)) return { valid: false, errors: ['invalid_field_provenance_value'] };
  }
  return { valid: true, errors: [] };
}

function validateKnowledgeRecord(rec) {
  const errors = [];
  if (!rec || typeof rec !== 'object') {
    return { valid: false, errors: ['record_must_be_object'] };
  }
  if (typeof rec.id !== 'string' || !rec.id.trim() || rec.id.length > FIELD_LIMITS.id) {
    errors.push('invalid_id');
  }
  if (typeof rec.source !== 'string' || !rec.source.trim()) {
    errors.push('invalid_source');
  }
  if (typeof rec.name !== 'string' || !rec.name.trim() || rec.name.length > FIELD_LIMITS.name) {
    errors.push('invalid_name');
  }
  if (!isValidHttpsUrl(rec.url) || rec.url.length > FIELD_LIMITS.url) {
    errors.push('invalid_https_url');
  }
  if (!KNOWLEDGE_STATUSES.includes(rec.status)) {
    errors.push('invalid_status');
  }
  if (!rec.confirmedFacts || typeof rec.confirmedFacts !== 'object') {
    errors.push('missing_confirmed_facts');
  }
  if (!rec.discoveryMetadata || typeof rec.discoveryMetadata !== 'object') {
    errors.push('missing_discovery_metadata');
  }
  if (!rec.analysis || typeof rec.analysis !== 'object') {
    errors.push('missing_analysis_section');
  }
  if (!rec.provenance || typeof rec.provenance !== 'object' || typeof rec.provenance.source !== 'string') {
    errors.push('missing_provenance');
  }
  if (!Array.isArray(rec.history)) {
    errors.push('missing_history');
  }
  return { valid: errors.length === 0, errors };
}

module.exports = {
  KNOWLEDGE_STATUSES,
  LICENSE_VERIFICATION_STATUSES,
  FIELD_LIMITS,
  validateKnowledgeRecord,
  PROVENANCE_SCHEMA_VERSION,
  validateProvenanceEnvelope,
};

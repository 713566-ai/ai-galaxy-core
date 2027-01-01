'use strict';

const assert = require('assert');
const { normalizeKnowledgeInput, stableStringify } = require('../technology-intelligence/knowledge/knowledgeNormalizer');
const { validateProvenanceEnvelope, validateKnowledgeRecord } = require('../technology-intelligence/knowledge/knowledgeSchema');

// The contract is deliberately offline; fail loudly if a future change attempts I/O.
global.fetch = () => { throw new Error('network must not be called'); };
global.XMLHttpRequest = function () { throw new Error('network must not be called'); };

const nowIso = '2025-01-02T03:04:05.000Z';
const discovery = normalizeKnowledgeInput({
  id: 'repo:abc',
  source: 'repo',
  externalId: 'abc',
  name: 'Example',
  url: 'https://example.test/project',
  status: 'discovered',
  flags: {},
  provenance: { source: 'repo', fetchedAt: nowIso, untrustedMetadata: { providerClaim: 'unverified', z: 2 } },
  license: { name: 'Permissive License' },
}, { nowIso, nowMs: Date.parse(nowIso) });
assert.strictEqual(discovery.provenance.schemaVersion, 1);
assert.strictEqual(discovery.provenance.fieldProvenance.name, 'source-reported');
assert.strictEqual(discovery.provenance.fieldProvenance.ingestedAt, 'local-observed');
assert.strictEqual(discovery.provenance.untrustedMetadata.providerClaim, 'unverified');
assert.strictEqual(discovery.license.permissionGranted, false, 'license metadata is not permission');
assert.strictEqual(validateProvenanceEnvelope(discovery.provenance).valid, true);

const manual = normalizeKnowledgeInput({
  id: 'manual:one',
  name: 'Manual record',
  url: 'https://example.test/manual',
  untrustedMetadata: { assertion: 'caller supplied' },
}, { nowIso, nowMs: Date.parse(nowIso) });
assert.strictEqual(manual.provenance.fieldProvenance.name, 'caller-asserted');
assert.strictEqual(manual.provenance.fieldProvenance.ingestedAt, 'local-observed');
assert.deepStrictEqual(manual.provenance.untrustedMetadata, { assertion: 'caller supplied' });

assert.throws(() => normalizeKnowledgeInput({
  id: 'bad', name: 'Bad', url: 'https://example.test/bad',
  provenance: { schemaVersion: 2, fieldProvenance: {} },
}, { nowIso }), /unsupported_provenance_version/);
assert.strictEqual(validateProvenanceEnvelope({ schemaVersion: 1, fieldProvenance: { name: 'verified' } }).valid, false);
assert.throws(() => normalizeKnowledgeInput({
  id: 'bad', name: 'Bad', url: 'https://example.test/bad',
  provenance: { schemaVersion: 1, fieldProvenance: { name: 'made-up' } },
}, { nowIso }), /invalid_field_provenance_value/);

const serialized = stableStringify(discovery);
assert.strictEqual(stableStringify(JSON.parse(serialized)), serialized);
const legacy = { ...discovery };
delete legacy.provenance.schemaVersion;
assert.strictEqual(validateKnowledgeRecord(legacy).valid, true, 'legacy records remain readable');

const duplicate = normalizeKnowledgeInput({
  id: 'repo:abc', source: 'repo', externalId: 'abc', name: 'Example',
  url: 'https://example.test/project', status: 'discovered', flags: {},
  provenance: { source: 'repo', fetchedAt: nowIso, untrustedMetadata: { providerClaim: 'unverified', z: 2 } },
  license: { name: 'Permissive License' },
}, { nowIso, nowMs: Date.parse(nowIso) });
assert.strictEqual(stableStringify(duplicate), serialized, 'same input/time normalizes idempotently');

console.log('engineering-ti-provenance-envelope: ok');

'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {
  getAuthorizationBoundaryMap,
  validateAuthorizationBoundaryMap,
  NON_AUTHORITATIVE,
} = require('../agents/engineering/authorizationBoundaryMap');

function assertSourceAnchors(entries) {
  const repositoryRoot = path.resolve(__dirname, '..', '..');
  for (const entry of entries) {
    for (const source of entry.sourceRefs) {
      const absolutePath = path.resolve(repositoryRoot, source.path);
      const relativePath = path.relative(repositoryRoot, absolutePath);
      assert.ok(relativePath && relativePath !== '..' &&
        !relativePath.startsWith('..' + path.sep) && !path.isAbsolute(relativePath),
      `source reference escapes repository root: ${source.path}`);
      assert.ok(fs.existsSync(absolutePath), `source reference does not exist: ${source.path}`);
      const sourceText = fs.readFileSync(absolutePath, 'utf8');
      for (const symbol of source.symbols) {
        assert.ok(sourceText.includes(symbol),
          `missing source anchor ${symbol} in ${source.path}`);
      }
    }
  }
}

function run() {
  const entries = getAuthorizationBoundaryMap();
  const validation = validateAuthorizationBoundaryMap(entries);
  assertSourceAnchors(entries);
  assert.equal(validation.label, NON_AUTHORITATIVE);
  assert.equal(validation.authorityConclusion, 'NO_GOVERNANCE_AUTHORITY_ESTABLISHED');
  assert.equal(validation.enforcement, 'NONE_INVENTORY_ONLY');
  assert.equal(validation.entryCount, 9);
  assert.equal(validation.scope, 'SELECTED_ENGINEERING_AND_KERNEL_AUTHORIZATION_PATHS');

  const byId = new Map(entries.map((entry) => [entry.id, entry]));
  const kernel = byId.get('kernel-command-api');
  assert.equal(kernel.boundary, 'AUTHENTICATED_SERVER_TOKEN_TO_ROLE_AND_SCOPE');
  assert.ok(kernel.enforcement.some((item) => item.includes('server assigns role')));
  assert.ok(kernel.gaps.some((item) => item.includes('GET state/events')));

  const engineeringApi = byId.get('engineering-local-api');
  assert.equal(engineeringApi.network, 'HTTP_LOOPBACK_ONLY_127_0_0_1');
  assert.equal(engineeringApi.identityQuality,
    'AUTHENTICATED_SHARED_SECRET_BUT_NO_PER_CALLER_PRINCIPAL_OR_ROLE_MAPPING');

  const taskAdmission = byId.get('task-admission');
  assert.equal(taskAdmission.identityQuality, 'NO_AUTHENTICATION_OR_PRINCIPAL_BINDING');

  const orchestrator = byId.get('orchestrator-objective-admission');
  assert.equal(orchestrator.identityQuality, 'CALLER_ASSERTION_NOT_AUTHENTICATED_BY_THIS_METHOD');
  assert.ok(orchestrator.gaps.some((item) => item.includes('approvedBy')));

  const ledger = byId.get('persistent-task-ledger-approval-record');
  assert.equal(ledger.identityQuality, 'PERSISTED_ASSERTION_NOT_CRYPTOGRAPHICALLY_AUTHENTICATED_HERE');
  assert.ok(ledger.gaps.some((item) => item.includes('does not verify a signature')));

  const review = byId.get('review-gate');
  assert.equal(review.identityQuality, 'CALLER_ASSERTION_NOT_AUTHENTICATED');

  const integration = byId.get('integration-manager');
  assert.equal(integration.identityQuality, 'TECHNICAL_INTEGRITY_CHECKS_WITH_UNAUTHENTICATED_ID_STRINGS');
  assert.ok(integration.gaps.some((item) => item.includes('canonical-path authorization')));

  const acceptance = byId.get('roadmap-acceptance-authority');
  assert.equal(acceptance.boundary, 'FAIL_CLOSED_EXTERNAL_AUTHORITY_CALLBACK');
  assert.ok(acceptance.enforcement.some((item) => item.includes('literal true')));

  const reconciliation = byId.get('control-plane-reconciliation');
  assert.equal(reconciliation.permissions, 'PROPOSAL_ONLY_NOT_ADMITTED_NOT_EXECUTED');

  assert.throws(() => validateAuthorizationBoundaryMap(entries.slice(0, -1)), /complete declared inventory/);
  const altered = entries.map((entry, index) => index === 0
    ? { ...entry, identityQuality: 'AUTHENTICATED_BY_MAGIC' } : entry);
  assert.throws(() => validateAuthorizationBoundaryMap(altered), /differs/);
  const duplicate = entries.concat([entries[0]]);
  assert.throws(() => validateAuthorizationBoundaryMap(duplicate), /complete declared inventory/);
  const mutable = getAuthorizationBoundaryMap();
  mutable[0].component = 'tampered';
  assert.notEqual(getAuthorizationBoundaryMap()[0].component, 'tampered');
  const missingAnchor = entries.map((entry, index) => index === 0
    ? { ...entry, sourceRefs: entry.sourceRefs.map((source, sourceIndex) =>
      sourceIndex === 0 ? { ...source, symbols: ['__missing_authorization_anchor__'] } : source) }
    : entry);
  assert.throws(() => assertSourceAnchors(missingAnchor), /missing source anchor/);
  const escapingPath = entries.map((entry, index) => index === 0
    ? { ...entry, sourceRefs: [{ path: '../../outside.js', symbols: ['run'] }] }
    : entry);
  assert.throws(() => assertSourceAnchors(escapingPath), /escapes repository root/);

  console.log('PASS non-authoritative authorization boundary inventory');
}

if (require.main === module) run();
module.exports = { run };

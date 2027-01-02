'use strict';

// Read-only source inventory. It creates no principals, tokens, credentials,
// approvals, permissions, or governance authority and does not call any API.
const LABEL = 'NON-AUTHORITATIVE';
const INVENTORY = Object.freeze([
  Object.freeze({
    id: 'kernel-command-api',
    component: 'api/server.js',
    boundary: 'AUTHENTICATED_SERVER_TOKEN_TO_ROLE_AND_SCOPE',
    network: 'HTTP_API; WRITE_COMMAND_ROUTE',
    principalSource: 'SERVER_SIDE_CONFIGURED_TOKEN_TO_PRINCIPAL_MAPPING',
    enforcement: ['constant-time token comparison', 'server assigns role/source/tokenId/scopes', 'kernel validates command authorization'],
    identityQuality: 'AUTHENTICATED_BEARER_TOKEN_PRINCIPAL_WITH_CONFIGURED_ROLE',
    permissions: 'ROLE_AND_SCOPE_DEPENDENT',
    gaps: [
      'GET state/events/agents/empires routes are not authenticated by this command token path.',
      'Token-to-principal mapping is configuration-based; it is not a governance credential or independent Council authority.',
    ],
    sourceRefs: [
      { path: 'galaxy-vnext/api/server.js', symbols: ['constantTimeEquals', 'authorizeCommandRequest', 'createServer'] },
      { path: 'galaxy-vnext/commands/registry.js', symbols: ['normalizeAndAuthorize'] },
      { path: 'galaxy-vnext/kernel/kernel.js', symbols: ['submitCommand', 'proposeCommand'] },
    ],
  }),
  Object.freeze({
    id: 'engineering-local-api',
    component: 'api/engineeringServer.js',
    boundary: 'LOOPBACK_SHARED_BEARER_TOKEN',
    network: 'HTTP_LOOPBACK_ONLY_127_0_0_1',
    principalSource: 'ONE_CONFIGURED_ENGINEERING_API_TOKEN',
    enforcement: ['fixed loopback bind', 'constant-time bearer-token comparison', 'token required on non-health routes'],
    identityQuality: 'AUTHENTICATED_SHARED_SECRET_BUT_NO_PER_CALLER_PRINCIPAL_OR_ROLE_MAPPING',
    permissions: 'ALL_EXPOSED_ENGINEERING_ROUTES_SHARE_THE_SAME_TOKEN_GATE',
    gaps: [
      'The token is not mapped to distinct operator, agent, reviewer, or governance principals.',
      'The health route is unauthenticated.',
      'Possession of this local token does not prove an approved task scope or governance mandate.',
    ],
    sourceRefs: [
      { path: 'galaxy-vnext/api/engineeringServer.js', symbols: ['tokenMatches', 'createEngineeringServer'] },
    ],
  }),
  Object.freeze({
    id: 'task-admission',
    component: 'agents/engineering/taskAdmission.js',
    boundary: 'IN_MEMORY_QUEUE_AND_BUDGET_ONLY',
    network: 'NONE_IN_COMPONENT',
    principalSource: 'NONE',
    enforcement: ['task field validation', 'dependency readiness', 'resource reservation'],
    identityQuality: 'NO_AUTHENTICATION_OR_PRINCIPAL_BINDING',
    permissions: 'NO_AUTHORIZATION_DECISION; LOCAL_ADMISSION_MECHANICS_ONLY',
    gaps: [
      'submit and claim do not authenticate a caller or worker identity.',
      'This component is explicitly in-memory and does not act as the full orchestrator.',
    ],
    sourceRefs: [
      { path: 'galaxy-vnext/agents/engineering/taskAdmission.js', symbols: ['createTaskAdmission', 'submit', 'claim'] },
    ],
  }),
  Object.freeze({
    id: 'orchestrator-objective-admission',
    component: 'agents/engineering/engineeringOrchestrator.js',
    boundary: 'CALLER_ASSERTED_OBJECTIVE_APPROVAL',
    network: 'NONE_IN_ADMISSION_METHOD',
    principalSource: 'INPUT_APPROVED_BOOLEAN_AND_APPROVED_BY_STRING',
    enforcement: ['explicit approval fields required', 'task scope and acceptance criteria validated', 'durable checkpoint required by default'],
    identityQuality: 'CALLER_ASSERTION_NOT_AUTHENTICATED_BY_THIS_METHOD',
    permissions: 'TASK_SCOPE_RECORDED; NO_AUTHENTICATED_GOVERNANCE_MANDATE',
    gaps: [
      'approvedBy is copied into operatorId/admissionApproval without an identity verifier in this method.',
      'An approval string is not proof of a human or agent principal, delegated mandate, or governance decision.',
    ],
    sourceRefs: [
      { path: 'galaxy-vnext/agents/engineering/engineeringOrchestrator.js', symbols: ['validateObjectiveAdmission', 'admitObjective'] },
    ],
  }),
  Object.freeze({
    id: 'persistent-task-ledger-approval-record',
    component: 'agents/engineering/persistentTaskLedger.js',
    boundary: 'PERSISTED_APPROVAL_ASSERTION_SCHEMA',
    network: 'NONE_IN_COMPONENT',
    principalSource: 'CALLER_SUPPLIED_ADMISSION_APPROVAL',
    enforcement: ['approval record shape and timestamp validation', 'optional governanceReceipt approvalId/scopeDigest shape'],
    identityQuality: 'PERSISTED_ASSERTION_NOT_CRYPTOGRAPHICALLY_AUTHENTICATED_HERE',
    permissions: 'DURABLE_RECORD_ONLY; DOES_NOT_AUTHENTICATE_APPROVER',
    gaps: [
      'The optional governanceReceipt is structurally validated; this ledger does not verify a signature, issuer, mandate, freshness, or revocation.',
      'A persisted operatorId or receipt-shaped object cannot authorize itself.',
    ],
    sourceRefs: [
      { path: 'galaxy-vnext/agents/engineering/persistentTaskLedger.js', symbols: ['validateTaskInput', 'validateRecord', 'createPersistentTaskLedger'] },
    ],
  }),
  Object.freeze({
    id: 'review-gate',
    component: 'agents/engineering/reviewGate.js',
    boundary: 'CALLER_ASSERTED_REVIEWER_ID',
    network: 'NONE_IN_COMPONENT',
    principalSource: 'SUBMITTED_REVIEWER_ID_STRING',
    enforcement: ['bounded review record', 'reviewer ID must differ from author ID', 'artifact digest must match'],
    identityQuality: 'CALLER_ASSERTION_NOT_AUTHENTICATED',
    permissions: 'REVIEW_BOOKKEEPING_ONLY',
    gaps: [
      'The gate does not inspect artifacts or apply changes.',
      'Reviewer identity, competence, independence, appointment, and authority are not authenticated.',
    ],
    sourceRefs: [
      { path: 'galaxy-vnext/agents/engineering/reviewGate.js', symbols: ['createReviewGate', 'submit', 'review'] },
    ],
  }),
  Object.freeze({
    id: 'integration-manager',
    component: 'agents/engineering/integrationManager.js',
    boundary: 'TASK_SCOPE_DIGEST_AND_REVIEW_ASSERTIONS',
    network: 'NONE_IN_COMPONENT',
    principalSource: 'CALLER_SUPPLIED_WORKER_ID_AND_REVIEWER_ID',
    enforcement: ['allowedFileScope', 'before/after digests', 'verification gates', 'review decision and digest', 'backup and rollback'],
    identityQuality: 'TECHNICAL_INTEGRITY_CHECKS_WITH_UNAUTHENTICATED_ID_STRINGS',
    permissions: 'SCOPED_FILE_INTEGRATION_MECHANICS_ONLY',
    gaps: [
      'Worker and reviewer IDs are caller-supplied values, not authenticated principals.',
      'The manager has no governance capability verifier or canonical-path authorization boundary.',
      'Task scope does not independently establish that the task itself was legitimately authorized.',
    ],
    sourceRefs: [
      { path: 'galaxy-vnext/agents/engineering/integrationManager.js', symbols: ['validateVerification', 'validateReview', 'prepareChanges', 'integrate'] },
      { path: 'galaxy-vnext/agents/engineering/engineeringOrchestrator.js', symbols: ['approveIntegration', 'integrate'] },
    ],
  }),
  Object.freeze({
    id: 'roadmap-acceptance-authority',
    component: 'agents/engineering/roadmapEngine.js',
    boundary: 'FAIL_CLOSED_EXTERNAL_AUTHORITY_CALLBACK',
    network: 'NONE_IN_ACCEPTANCE_VALIDATION',
    principalSource: 'OPTIONS_VERIFY_ACCEPTANCE_AUTHORITY_CALLBACK',
    enforcement: ['acceptance evidence digest checks', 'source/specification version checks', 'callback must return literal true'],
    identityQuality: 'AUTHORITY_UNVERIFIED_UNLESS_EXTERNAL_CALLBACK_IS_CONFIGURED_AND_VERIFIES',
    permissions: 'NO_ACCEPTANCE_WITHOUT_CALLBACK_SUCCESS',
    gaps: [
      'Roadmap Engine does not itself establish the callback trust root, issuer legitimacy, key custody, or revocation state.',
      'Provenance strings and content digests alone are not authority.',
    ],
    sourceRefs: [
      { path: 'galaxy-vnext/agents/engineering/roadmapEngine.js', symbols: ['validateAcceptanceRecord', 'resolveAcceptanceRecords'] },
    ],
  }),
  Object.freeze({
    id: 'control-plane-reconciliation',
    component: 'agents/engineering/controlPlaneReconciler.js',
    boundary: 'PROPOSAL_ONLY_RECONCILIATION',
    network: 'NONE_IN_RECONCILIATION',
    principalSource: 'NONE',
    enforcement: ['source digests', 'canonical mapping and gap reconciliation', 'proposal digest and source-gap digest'],
    identityQuality: 'NO_APPROVER_OR_EXECUTOR_PRINCIPAL_CREATED',
    permissions: 'PROPOSAL_ONLY_NOT_ADMITTED_NOT_EXECUTED',
    gaps: [
      'Reconciliation output cannot authenticate an approver or authorize task execution.',
      'Roadmap intake preserves proposals and does not admit or execute them.',
    ],
    sourceRefs: [
      { path: 'galaxy-vnext/agents/engineering/controlPlaneReconciler.js', symbols: ['reconcileArchitecture', 'reconcile', 'reconcileIntoRoadmap'] },
      { path: 'galaxy-vnext/agents/engineering/roadmapEngine.js', symbols: ['ingestReconciliationProposals'] },
    ],
  }),
]);

function stableStringify(value) {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(',')}]`;
  return `{${Object.keys(value).sort().map((key) =>
    `${JSON.stringify(key)}:${stableStringify(value[key])}`).join(',')}}`;
}

function getAuthorizationBoundaryMap() {
  return JSON.parse(JSON.stringify(INVENTORY));
}

function validateAuthorizationBoundaryMap(entries = INVENTORY) {
  if (!Array.isArray(entries) || entries.length !== INVENTORY.length) {
    throw new TypeError('authorization boundary map must contain the complete declared inventory');
  }
  const expectedIds = new Set(INVENTORY.map((entry) => entry.id));
  const ids = new Set();
  for (const entry of entries) {
    if (!entry || typeof entry.id !== 'string' || ids.has(entry.id) ||
        !expectedIds.has(entry.id) || typeof entry.component !== 'string' ||
        typeof entry.boundary !== 'string' || typeof entry.identityQuality !== 'string' ||
        typeof entry.permissions !== 'string' || !Array.isArray(entry.enforcement) ||
        !Array.isArray(entry.gaps) || !entry.gaps.length ||
        !Array.isArray(entry.sourceRefs) || !entry.sourceRefs.length ||
        entry.sourceRefs.some((source) => !source || typeof source.path !== 'string' ||
          !Array.isArray(source.symbols) || !source.symbols.length)) {
      throw new TypeError('authorization boundary entry is incomplete, unknown, or duplicated');
    }
    ids.add(entry.id);
  }
  if (Array.from(expectedIds).some((id) => !ids.has(id)) ||
      stableStringify(entries) !== stableStringify(INVENTORY)) {
    throw new TypeError('authorization boundary map differs from the source-reviewed declaration');
  }
  return {
    label: LABEL,
    authorityConclusion: 'NO_GOVERNANCE_AUTHORITY_ESTABLISHED',
    enforcement: 'NONE_INVENTORY_ONLY',
    entryCount: entries.length,
    scope: 'SELECTED_ENGINEERING_AND_KERNEL_AUTHORIZATION_PATHS',
    completeness: 'COMPLETE_ONLY_FOR_DECLARED_ENTRIES_NOT_ALL_DEPLOYMENTS',
  };
}

module.exports = {
  getAuthorizationBoundaryMap,
  validateAuthorizationBoundaryMap,
  NON_AUTHORITATIVE: LABEL,
};

'use strict';

const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {
  createMasterSpecIngestor,
  CAPABILITY_LIFECYCLE,
} = require('../agents/engineering/masterSpecIngestor');
const {
  createRoadmapEngine,
  validateLifecycleTransition,
  artifactDigestForChanges,
} = require('../agents/engineering/roadmapEngine');
const { createPersistentTaskLedger } = require('../agents/engineering/persistentTaskLedger');
const { createRepositoryAnalyzer } = require('../agents/engineering/repositoryAnalyzer');

const root = path.resolve(__dirname, '..');
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'galaxy-dev008-r1-'));
const ledgers = [];

function sha(value) {
  return crypto.createHash('sha256').update(value).digest('hex');
}
function withDigest(body) {
  return { ...body, recordDigest: sha(JSON.stringify(body)) };
}
function artifactPath() {
  return 'agents/engineering/roadmapEngine.js';
}
function makeOrchestrator() {
  const unexpected = () => { throw new Error('unexpected execution or admission'); };
  return {
    admitObjective: unexpected,
    executeTask: unexpected,
    approveIntegration: unexpected,
    integrate: unexpected,
    listReadyTasks() { return []; },
    recoveryStatus() { return { unresolved: [] }; },
  };
}
function makeLedger(name, options) {
  const ledger = createPersistentTaskLedger(path.join(temp, name), options);
  ledgers.push(ledger);
  return ledger;
}
function baseTask(taskId, extra = {}) {
  return {
    taskId,
    title: 'Feature evidence task',
    description: 'Evidence test only.',
    acceptanceCriteria: ['Explicit evidence is validated.'],
    allowedFileScope: [],
    prohibitedOperations: ['No execution.'],
    requiredTests: [],
    ...extra,
  };
}
function copyDocsFixture(label) {
  const target = path.join(temp, label);
  fs.mkdirSync(target, { recursive: true });
  fs.cpSync(path.join(root, 'docs'), path.join(target, 'docs'), { recursive: true });
  return target;
}
function replaceMatrixStatus(targetRoot, id, value) {
  const file = path.join(targetRoot, 'docs/MILESTONE_AND_ACCEPTANCE_MATRIX.md');
  const lines = fs.readFileSync(file, 'utf8').split('\n');
  let changed = 0;
  const next = lines.map((line) => {
    if (!line.startsWith(`| \`${id}\` |`)) return line;
    const cells = line.split('|');
    cells[cells.length - 2] = ` ${value} `;
    changed += 1;
    return cells.join('|');
  });
  assert.equal(changed, 1);
  fs.writeFileSync(file, next.join('\n'));
}
function engineFor({ masterSpec, ledger, integrationManager = { get: () => null }, extra = {} }) {
  return createRoadmapEngine({
    masterSpec,
    ledger,
    orchestrator: makeOrchestrator(),
    analyzer,
    integrationManager,
    repositoryRoot: root,
    ...extra,
  });
}
function explicitItem(feature, spec, overrides = {}) {
  const specDigest = spec.sourceDocuments['docs/SUBSYSTEM_SPECIFICATIONS.md'];
  const filePath = overrides.artifactPath || artifactPath();
  const actualDigest = overrides.useActualDigest === false
    ? overrides.artifactDigest : analyzer.artifactDigest(filePath).digest;
  const digestValue = overrides.artifactDigest || actualDigest;
  const specVersion = overrides.specificationVersion || spec.specVersion;
  const line = feature.traceability.allCanonicalReferenceLines[0];
  const componentSpec = {
    specificationVersion: specVersion,
    specificationDigest: specDigest,
  };
  const baseTimestamps = {
    verifiedAt: '2026-01-01T01:00:00.000Z',
    reviewedAt: '2026-01-01T02:00:00.000Z',
    integratedAt: '2026-01-01T03:00:00.000Z',
    qualifiedAt: '2026-01-01T04:00:00.000Z',
  };
  const timestamps = { ...baseTimestamps, ...(overrides.timestamps || {}) };
  const make = (kind, body) => withDigest({
    artifactDigest: digestValue,
    ...componentSpec,
    ...body,
  });
  const verification = make('verification', {
    verified: true,
    testerId: 'tester-1',
    timestamp: timestamps.verifiedAt,
  });
  const review = make('review', {
    decision: 'accept',
    reviewerId: 'reviewer-1',
    timestamp: timestamps.reviewedAt,
  });
  const integration = make('integration', {
    state: 'APPLIED',
    workerId: 'integrator-1',
    timestamp: timestamps.integratedAt,
    files: [{ path: filePath }],
  });
  const operational = make('operational', {
    qualified: true,
    provenance: 'operator-1',
    timestamp: timestamps.qualifiedAt,
  });
  const claimed = overrides.claimedLifecycleState || 'OPERATIONALLY_QUALIFIED';
  const item = {
    featureId: feature.id,
    artifactPath: filePath,
    artifactDigest: digestValue,
    specificationReference: overrides.specificationReference ||
      `docs/SUBSYSTEM_SPECIFICATIONS.md:${line}`,
    specificationDigest: overrides.specificationDigest === undefined
      ? specDigest : overrides.specificationDigest,
    specificationVersion: specVersion,
    provenance: 'evidence-author-1',
    claimedLifecycleState: claimed,
    timestamps,
    verification,
    review,
    integration,
    operational,
  };
  if (overrides.omitVerification) delete item.verification;
  if (overrides.omitReview) delete item.review;
  if (overrides.omitIntegration) delete item.integration;
  if (overrides.omitOperational) delete item.operational;
  if (overrides.verification) item.verification = withDigest({
    artifactDigest: digestValue, ...componentSpec, ...overrides.verification,
  });
  if (overrides.review) item.review = withDigest({
    artifactDigest: digestValue, ...componentSpec, ...overrides.review,
  });
  if (overrides.integration) item.integration = withDigest({
    artifactDigest: digestValue, ...componentSpec, ...overrides.integration,
  });
  if (overrides.operational) item.operational = withDigest({
    artifactDigest: digestValue, ...componentSpec, ...overrides.operational,
  });
  if (overrides.expiresAt) item.expiresAt = overrides.expiresAt;
  if (overrides.extra) Object.assign(item, overrides.extra);
  return item;
}

let analyzer;
try {
  const realIngestor = createMasterSpecIngestor(root);
  const realSpec = realIngestor.ingest();
  analyzer = createRepositoryAnalyzer(root, {
    maxFiles: 2000,
    maxEntries: 20000,
    maxDepth: 64,
  });

  // ---------------------------------------------------------------------------
  // Canonical duplicates, missing registry row (never synthesized), exact refs,
  // and decision-state parsing distinct from lifecycle states.
  // ---------------------------------------------------------------------------
  const dupRoot = copyDocsFixture('duplicates');
  const catalogFile = path.join(dupRoot, 'docs/SUBSYSTEM_CATALOG.md');
  const catalogLines = fs.readFileSync(catalogFile, 'utf8').split('\n');
  const catalogCore = catalogLines.find((line) => line.startsWith('| `GAL-CORE` |'));
  assert.ok(catalogCore);
  catalogLines.splice(catalogLines.indexOf(catalogCore) + 1, 0, catalogCore);
  fs.writeFileSync(catalogFile, catalogLines.join('\n'));
  const registryFile = path.join(dupRoot, 'docs/FEATURE_REGISTRY.md');
  let registryLines = fs.readFileSync(registryFile, 'utf8').split('\n');
  const registryCore = registryLines.find((line) => line.startsWith('| `F-CORE-001` |'));
  assert.ok(registryCore);
  registryLines.splice(registryLines.indexOf(registryCore) + 1, 0, registryCore);
  const decisionStates = {
    'F-CORE-002': 'ACCEPTED',
    'F-CORE-003': 'AUTHORIZED',
    'F-CORE-004': 'BLOCKED',
    'F-CORE-005': 'DEFERRED',
  };
  registryLines = registryLines.map((line) => {
    for (const [id, state] of Object.entries(decisionStates)) {
      if (!line.startsWith(`| \`${id}\` |`)) continue;
      return line.replace(/`SPECIFIED` \|\s*$/, `\`${state}\` |`);
    }
    return line;
  });
  fs.writeFileSync(registryFile, registryLines.join('\n'));
  const matrixFile = path.join(dupRoot, 'docs/MILESTONE_AND_ACCEPTANCE_MATRIX.md');
  const matrixLines = fs.readFileSync(matrixFile, 'utf8').split('\n');
  const matrixDev8 = matrixLines.find((line) => line.startsWith('| `GALAXY-DEV-008` |'));
  assert.ok(matrixDev8);
  matrixLines.splice(matrixLines.indexOf(matrixDev8) + 1, 0, matrixDev8);
  fs.writeFileSync(matrixFile, matrixLines.join('\n'));
  const dupSpec = createMasterSpecIngestor(dupRoot).ingest();
  const dupFindingIds = new Set(dupSpec.findings.map((finding) => finding.id));
  assert.ok(dupFindingIds.has('subsystem.duplicate_id.gal-core'));
  assert.ok(dupFindingIds.has('feature.duplicate_id.f-core-001'));
  assert.ok(dupFindingIds.has('milestone.duplicate_id.galaxy-dev-008'));
  assert.ok(dupFindingIds.has('feature.registry_entry_missing.f-ext-metric-001'));
  assert.equal(dupSpec.canonicalArchitecture.features.some((feature) =>
    feature.id === 'F-EXT-METRIC-001'), false);
  for (const [id, state] of Object.entries(decisionStates)) {
    const feature = dupSpec.canonicalArchitecture.features.find((item) => item.id === id);
    assert.equal(feature.lifecycleState, null);
    assert.equal(feature.decisionState, state);
    assert.equal(feature.invalidLifecycleState, state);
    assert.ok(dupFindingIds.has(`feature.invalid_lifecycle.${id.toLowerCase()}`));
  }
  const dupLedger = makeLedger('duplicates-ledger.json');
  const dupEngine = engineFor({
    masterSpec: {
      ingest: () => dupSpec,
      verifySourceSnapshot: () => ({ ok: true, changedPaths: [] }),
    },
    ledger: dupLedger,
  });
  const dupState = dupEngine.state();
  const acceptedFeature = dupState.featureReconciliation.find((item) =>
    item.featureId === 'F-CORE-002');
  assert.equal(acceptedFeature.reconciliation, 'LIFECYCLE_DECISION_STATE_NOT_LIFECYCLE');
  assert.equal(acceptedFeature.evidenceIntegrity.valid, false);
  assert.ok(acceptedFeature.evidenceIntegrity.issues.includes('lifecycle.decision_state_not_lifecycle'));

  const missingRefRoot = copyDocsFixture('missing-feature-ref');
  const specFile = path.join(missingRefRoot, 'docs/SUBSYSTEM_SPECIFICATIONS.md');
  fs.writeFileSync(specFile, fs.readFileSync(specFile, 'utf8')
    .replaceAll('`F-NODE-001`', '`F-NODE-001X`'));
  const missingRefSpec = createMasterSpecIngestor(missingRefRoot).ingest();
  assert.ok(missingRefSpec.findings.some((finding) =>
    finding.id === 'feature.specification_reference_missing.f-node-001'));
  const noRefFeature = missingRefSpec.canonicalArchitecture.features.find((feature) =>
    feature.id === 'F-NODE-001');
  assert.deepEqual(noRefFeature.traceability.allCanonicalReferenceLines, []);

  // ---------------------------------------------------------------------------
  // Six-state lifecycle transitions, exact feature spec references, and
  // explicit evidence validation failures / contradictions.
  // ---------------------------------------------------------------------------
  const featureNode1 = realSpec.canonicalArchitecture.features.find((feature) =>
    feature.id === 'F-NODE-001');
  const specDocDigest = realSpec.sourceDocuments['docs/SUBSYSTEM_SPECIFICATIONS.md'];
  const line1 = featureNode1.traceability.allCanonicalReferenceLines[0];
  const filePath = artifactPath();
  const fileDigest = analyzer.artifactDigest(filePath).digest;
  const lifecycleBase = {
    taskId: 'lifecycle-plan',
    specificationReference: `docs/SUBSYSTEM_SPECIFICATIONS.md:${line1}`,
    specificationDigest: specDocDigest,
    specificationVersion: realSpec.specVersion,
  };
  const lifecycleImplemented = {
    ...lifecycleBase,
    artifactPath: filePath,
    artifactDigest: fileDigest,
  };
  const lifecycleComponentSpec = {
    specificationDigest: specDocDigest,
    specificationVersion: realSpec.specVersion,
  };
  const lifecycleVerification = withDigest({
    artifactDigest: fileDigest,
    verified: true,
    testerId: 'tester-1',
    timestamp: '2026-01-01T01:00:00.000Z',
    ...lifecycleComponentSpec,
  });
  const lifecycleReview = withDigest({
    artifactDigest: fileDigest,
    decision: 'accept',
    reviewerId: 'reviewer-1',
    timestamp: '2026-01-01T02:00:00.000Z',
    ...lifecycleComponentSpec,
  });
  const lifecycleIntegration = withDigest({
    artifactDigest: fileDigest,
    state: 'APPLIED',
    workerId: 'integrator-1',
    timestamp: '2026-01-01T03:00:00.000Z',
    ...lifecycleComponentSpec,
  });
  const lifecycleOperational = withDigest({
    artifactDigest: fileDigest,
    qualified: true,
    provenance: 'operator-1',
    timestamp: '2026-01-01T04:00:00.000Z',
    ...lifecycleComponentSpec,
  });
  const verifiedEvidence = {
    ...lifecycleImplemented, verification: lifecycleVerification,
  };
  const integratedEvidence = {
    ...verifiedEvidence, review: lifecycleReview, integration: lifecycleIntegration,
  };
  const operationalEvidence = {
    ...integratedEvidence, operational: lifecycleOperational,
  };
  assert.deepEqual(CAPABILITY_LIFECYCLE, [
    'SPECIFIED', 'PLANNED', 'IMPLEMENTED', 'VERIFIED_BOUNDED', 'INTEGRATED',
    'OPERATIONALLY_QUALIFIED',
  ]);
  assert.equal(validateLifecycleTransition('SPECIFIED', 'PLANNED', lifecycleBase).ok, true);
  assert.equal(validateLifecycleTransition('PLANNED', 'IMPLEMENTED', lifecycleImplemented).ok, true);
  assert.equal(validateLifecycleTransition('IMPLEMENTED', 'VERIFIED_BOUNDED', verifiedEvidence).ok, true);
  assert.equal(validateLifecycleTransition('VERIFIED_BOUNDED', 'INTEGRATED', integratedEvidence).ok, true);
  assert.equal(validateLifecycleTransition('INTEGRATED', 'OPERATIONALLY_QUALIFIED',
    operationalEvidence).ok, true);
  assert.equal(validateLifecycleTransition('SPECIFIED', 'IMPLEMENTED', lifecycleImplemented).code,
    'lifecycle.transition_not_permitted');
  assert.equal(validateLifecycleTransition('INTEGRATED', 'VERIFIED_BOUNDED',
    integratedEvidence).code, 'lifecycle.transition_not_permitted');
  const missingVerification = validateLifecycleTransition('IMPLEMENTED', 'VERIFIED_BOUNDED',
    lifecycleImplemented);
  assert.equal(missingVerification.ok, false);
  assert.ok(missingVerification.missingEvidence.includes('lifecycle.evidence.verification_missing'));
  const missingReview = validateLifecycleTransition('VERIFIED_BOUNDED', 'INTEGRATED',
    { ...verifiedEvidence, review: lifecycleReview });
  assert.equal(missingReview.ok, false);
  assert.ok(missingReview.missingEvidence.includes('lifecycle.evidence.integration_missing'));
  const outOfOrder = validateLifecycleTransition('INTEGRATED', 'OPERATIONALLY_QUALIFIED', {
    ...operationalEvidence,
    review: withDigest({
      artifactDigest: fileDigest,
      decision: 'accept',
      reviewerId: 'reviewer-1',
      timestamp: '2025-12-31T23:00:00.000Z',
      ...lifecycleComponentSpec,
    }),
  });
  assert.equal(outOfOrder.ok, false);
  assert.ok(outOfOrder.missingEvidence.includes('lifecycle.evidence.timestamp_order_inconsistent'));
  for (const decision of ['ACCEPTED', 'AUTHORIZED', 'BLOCKED', 'DEFERRED']) {
    assert.equal(validateLifecycleTransition('SPECIFIED', decision, {}).code,
      'lifecycle.decision_state_not_lifecycle');
    assert.equal(validateLifecycleTransition(decision, 'PLANNED', {}).code,
      'lifecycle.decision_state_not_lifecycle');
  }

  const lifecycleLedger = makeLedger('lifecycle-ledger.json');
  lifecycleLedger.add(baseTask('planned-node-2', {
    canonicalFeatureIds: ['F-NODE-002'],
    canonicalSpecificationVersion: realSpec.specVersion,
  }));
  const lifecycleEngine = engineFor({ masterSpec: realIngestor, ledger: lifecycleLedger });
  const featureNode2 = realSpec.canonicalArchitecture.features.find((feature) =>
    feature.id === 'F-NODE-002');
  const node2Line = featureNode2.traceability.allCanonicalReferenceLines[0];
  const node2Plan = {
    taskId: 'planned-node-2',
    specificationReference: `docs/SUBSYSTEM_SPECIFICATIONS.md:${node2Line}`,
    specificationDigest: specDocDigest,
    specificationVersion: realSpec.specVersion,
  };
  assert.equal(lifecycleEngine.validateFeatureLifecycle('F-NODE-001', 'PLANNED', lifecycleBase).ok, true);
  const subsystemSectionRef = `docs/SUBSYSTEM_SPECIFICATIONS.md:${featureNode1
    .traceability.subsystemSpecifications[0].sectionLine}`;
  const subsystemRefResult = lifecycleEngine.validateFeatureLifecycle('F-NODE-001', 'PLANNED', {
    ...lifecycleBase, specificationReference: subsystemSectionRef,
  });
  assert.equal(subsystemRefResult.ok, false);
  assert.equal(subsystemRefResult.code, 'specification.reference_not_feature_level');
  const jump = lifecycleEngine.validateFeatureLifecycle('F-NODE-001', 'IMPLEMENTED', {
    ...lifecycleBase, artifactPath: filePath, artifactDigest: fileDigest,
  });
  assert.equal(jump.ok, false);
  assert.equal(jump.code, 'lifecycle.transition_not_permitted');
  const wrongArtifact = lifecycleEngine.validateFeatureLifecycle('F-NODE-002', 'IMPLEMENTED', {
    ...node2Plan,
    artifactPath: filePath,
    artifactDigest: '0'.repeat(64),
  });
  assert.equal(wrongArtifact.ok, false);
  assert.equal(wrongArtifact.code, 'artifact.digest_mismatch');

  const explicitLedger = makeLedger('explicit-ledger.json');
  const feature = (id) => realSpec.canonicalArchitecture.features.find((item) => item.id === id);
  const addExplicit = (taskId, featureId, item, extra = {}) => {
    explicitLedger.add(baseTask(taskId, {
      canonicalFeatureIds: [featureId],
      canonicalSpecificationVersion: realSpec.specVersion,
      featureEvidence: [item],
      ...extra,
    }));
    return taskId;
  };
  addExplicit('valid-full', 'F-NODE-001',
    explicitItem(feature('F-NODE-001'), realSpec));
  addExplicit('missing-artifact', 'F-NODE-002', explicitItem(feature('F-NODE-002'), realSpec, {
    artifactPath: 'agents/engineering/does-not-exist.js',
    artifactDigest: 'a'.repeat(64),
    useActualDigest: false,
  }));
  addExplicit('digest-mismatch', 'F-NODE-003', explicitItem(feature('F-NODE-003'), realSpec, {
    artifactDigest: '0'.repeat(64),
    useActualDigest: false,
  }));
  addExplicit('stale-version', 'F-NODE-004', explicitItem(feature('F-NODE-004'), realSpec, {
    specificationVersion: 'stale-version',
  }));
  addExplicit('stale-expiry', 'F-NODE-005', explicitItem(feature('F-NODE-005'), realSpec, {
    expiresAt: '2000-01-01T00:00:00.000Z',
  }));
  addExplicit('missing-verification', 'F-SELF-001', explicitItem(feature('F-SELF-001'), realSpec, {
    claimedLifecycleState: 'VERIFIED_BOUNDED',
    omitVerification: true,
  }));
  addExplicit('missing-review', 'F-SELF-002', explicitItem(feature('F-SELF-002'), realSpec, {
    claimedLifecycleState: 'INTEGRATED',
    omitReview: true,
    omitIntegration: true,
  }));
  addExplicit('missing-integration', 'F-SELF-003', explicitItem(feature('F-SELF-003'), realSpec, {
    claimedLifecycleState: 'INTEGRATED',
    omitIntegration: true,
  }));
  addExplicit('missing-operational', 'F-SELF-004', explicitItem(feature('F-SELF-004'), realSpec, {
    claimedLifecycleState: 'OPERATIONALLY_QUALIFIED',
    omitOperational: true,
  }));
  addExplicit('non-independent-tester', 'F-SELF-005', explicitItem(feature('F-SELF-005'), realSpec, {
    claimedLifecycleState: 'VERIFIED_BOUNDED',
    verification: {
      verified: true, testerId: 'worker-1', timestamp: '2026-01-01T01:00:00.000Z',
      specificationVersion: realSpec.specVersion, specificationDigest: specDocDigest,
    },
  }));
  explicitLedger.transition('non-independent-tester', 'ASSIGNED', { assignedAgent: 'worker-1' });
  addExplicit('non-independent-reviewer', 'F-EXT-001', explicitItem(feature('F-EXT-001'), realSpec, {
    claimedLifecycleState: 'INTEGRATED',
    review: {
      decision: 'accept', reviewerId: 'tester-1', timestamp: '2026-01-01T02:00:00.000Z',
      specificationVersion: realSpec.specVersion, specificationDigest: specDocDigest,
    },
  }));
  explicitLedger.transition('non-independent-reviewer', 'ASSIGNED', { assignedAgent: 'worker-1' });
  addExplicit('contradictory-timestamps', 'F-EXT-002', explicitItem(feature('F-EXT-002'), realSpec, {
    claimedLifecycleState: 'INTEGRATED',
    timestamps: {
      verifiedAt: '2026-01-01T02:00:00.000Z',
      reviewedAt: '2026-01-01T01:00:00.000Z',
      integratedAt: '2026-01-01T03:00:00.000Z',
    },
  }));
  addExplicit('contradiction-a', 'F-EXT-003', explicitItem(feature('F-EXT-003'), realSpec));
  addExplicit('contradiction-b', 'F-EXT-003', explicitItem(feature('F-EXT-003'), realSpec, {
    artifactPath: 'agents/engineering/masterSpecIngestor.js',
  }));

  // Derived records: task status strings alone cannot promote beyond PLANNED;
  // digest mismatches and integration manifest failures fail closed.
  explicitLedger.add(baseTask('status-only', {
    canonicalFeatureIds: ['F-EXT-004'],
    canonicalSpecificationVersion: realSpec.specVersion,
  }));
  explicitLedger.add(baseTask('derived-digest-mismatch', {
    canonicalFeatureIds: ['F-EXT-005'],
    canonicalSpecificationVersion: realSpec.specVersion,
  }));
  const wrongDerivedChanges = [{
    path: filePath,
    beforeDigest: sha('before'),
    afterDigest: '1'.repeat(64),
    kind: 'modified',
  }];
  explicitLedger.writeWorkflowState('derived-digest-mismatch', {
    changedFiles: wrongDerivedChanges,
    artifactDigest: artifactDigestForChanges(wrongDerivedChanges),
  });

  let clock = Date.parse('2026-03-01T00:00:00.000Z');
  const derivedLedger = makeLedger('derived-ledger.json', {
    now: () => {
      clock += 1000;
      return new Date(clock);
    },
  });
  const derivedChanges = [{
    path: filePath,
    beforeDigest: sha('before'),
    afterDigest: fileDigest,
    kind: 'modified',
  }];
  const derivedArtifactDigest = artifactDigestForChanges(derivedChanges);
  function setupDerivedTask(taskId, featureId, reviewerId) {
    derivedLedger.add(baseTask(taskId, {
      canonicalFeatureIds: [featureId],
      canonicalSpecificationVersion: realSpec.specVersion,
      requiredTests: [],
    }));
    derivedLedger.transition(taskId, 'ASSIGNED', { assignedAgent: 'dev-derived' });
    derivedLedger.transition(taskId, 'RUNNING');
    derivedLedger.transition(taskId, 'VERIFYING', {
      verificationResult: {
        verified: true,
        testerId: 'tester-derived',
        timestamp: new Date(clock + 500).toISOString(),
        artifactDigest: derivedArtifactDigest,
      },
    });
    derivedLedger.transition(taskId, 'REVIEW_REQUIRED');
    derivedLedger.recordReview(taskId, {
      reviewerId,
      decision: 'accept',
      artifactDigest: derivedArtifactDigest,
      findings: [],
    });
    derivedLedger.writeWorkflowState(taskId, {
      changedFiles: derivedChanges,
      artifactDigest: derivedArtifactDigest,
      testerId: 'tester-derived',
      reviewerId,
    });
  }
  setupDerivedTask('derived-valid', 'F-EXT-006', 'reviewer-derived');
  setupDerivedTask('derived-invalid', 'F-EXT-007', 'tester-derived');
  const makeManifest = (taskId, reviewerId, checksumOverride) => {
    const body = {
      version: 1,
      taskId,
      workerId: 'dev-derived',
      reviewerId,
      state: 'APPLIED',
      updatedAt: new Date(clock + 5000).toISOString(),
      changeDigest: derivedArtifactDigest,
      files: [{
        path: filePath,
        kind: 'modified',
        beforeDigest: sha('before'),
        afterDigest: fileDigest,
      }],
    };
    return { ...body, checksum: checksumOverride || sha(JSON.stringify(body)) };
  };
  const manifests = new Map([
    ['derived-valid', makeManifest('derived-valid', 'reviewer-derived')],
    ['derived-invalid', makeManifest('derived-invalid', 'tester-derived', '2'.repeat(64))],
  ]);
  const explicitEngine = engineFor({
    masterSpec: realIngestor,
    ledger: explicitLedger,
    integrationManager: { get: () => null },
  });
  const explicitState = explicitEngine.state();
  const reconciliation = (state, featureId) => {
    const item = state.featureReconciliation.find((entry) => entry.featureId === featureId);
    assert.ok(item, `missing reconciliation for ${featureId}`);
    return item;
  };
  const validReconciled = reconciliation(explicitState, 'F-NODE-001');
  assert.equal(validReconciled.validatedLifecycleState, 'OPERATIONALLY_QUALIFIED');
  assert.equal(validReconciled.reconciliation, 'LIFECYCLE_RECONCILED');
  assert.equal(validReconciled.evidenceIntegrity.valid, true);
  assert.equal(explicitState.featureEligibility['F-NODE-001'].eligible, true);
  assert.equal(reconciliation(explicitState, 'F-NODE-002').reconciliation,
    'MISSING_ARTIFACT_EVIDENCE');
  assert.ok(reconciliation(explicitState, 'F-NODE-002').evidenceIntegrity.issues
    .includes('artifact.missing'));
  assert.equal(reconciliation(explicitState, 'F-NODE-003').reconciliation,
    'EVIDENCE_DIGEST_MISMATCH');
  assert.ok(reconciliation(explicitState, 'F-NODE-003').evidenceIntegrity.issues
    .includes('artifact.digest_mismatch'));
  const staleVersion = reconciliation(explicitState, 'F-NODE-004');
  assert.equal(staleVersion.reconciliation, 'STALE_EVIDENCE');
  assert.ok(staleVersion.evidenceIntegrity.issues.includes('specification.version_stale'));
  assert.equal(reconciliation(explicitState, 'F-NODE-005').reconciliation, 'STALE_EVIDENCE');
  assert.ok(reconciliation(explicitState, 'F-NODE-005').evidenceIntegrity.issues
    .includes('evidence.stale'));
  assert.equal(reconciliation(explicitState, 'F-SELF-001').reconciliation,
    'MISSING_OR_INVALID_VERIFICATION');
  assert.equal(reconciliation(explicitState, 'F-SELF-002').reconciliation,
    'MISSING_OR_INVALID_REVIEW');
  assert.equal(reconciliation(explicitState, 'F-SELF-003').reconciliation,
    'MISSING_OR_INVALID_INTEGRATION');
  assert.equal(reconciliation(explicitState, 'F-SELF-004').reconciliation,
    'MISSING_OR_INVALID_OPERATIONAL_EVIDENCE');
  assert.equal(reconciliation(explicitState, 'F-SELF-005').reconciliation,
    'MISSING_OR_INVALID_VERIFICATION');
  assert.ok(reconciliation(explicitState, 'F-SELF-005').evidenceIntegrity.issues
    .includes('verification.not_independent'));
  assert.equal(reconciliation(explicitState, 'F-EXT-001').reconciliation,
    'MISSING_OR_INVALID_REVIEW');
  assert.ok(reconciliation(explicitState, 'F-EXT-001').evidenceIntegrity.issues
    .includes('review.not_independent'));
  assert.equal(reconciliation(explicitState, 'F-EXT-002').reconciliation,
    'CONTRADICTORY_EVIDENCE');
  assert.equal(reconciliation(explicitState, 'F-EXT-003').reconciliation,
    'CONTRADICTORY_EVIDENCE');
  assert.ok(reconciliation(explicitState, 'F-EXT-003').evidenceIntegrity.issues
    .includes('evidence.contradictory_artifact_digest'));
  const statusOnly = reconciliation(explicitState, 'F-EXT-004');
  assert.equal(statusOnly.validatedLifecycleState, 'NOT_ESTABLISHED');
  assert.equal(statusOnly.reconciliation, 'MISSING_OR_INVALID_SPECIFICATION_TRACEABILITY');
  assert.equal(statusOnly.evidenceIntegrity.valid, false);
  assert.equal(statusOnly.validatedLifecycleState === 'IMPLEMENTED', false);
  const derivedMismatch = reconciliation(explicitState, 'F-EXT-005');
  assert.equal(derivedMismatch.reconciliation, 'EVIDENCE_DIGEST_MISMATCH');
  assert.ok(derivedMismatch.evidenceIntegrity.issues.includes('artifact.digest_mismatch'));

  const derivedEngine = engineFor({
    masterSpec: realIngestor,
    ledger: derivedLedger,
    integrationManager: { get: (taskId) => manifests.get(taskId) || null },
  });
  const derivedState = derivedEngine.state();
  const derivedValid = reconciliation(derivedState, 'F-EXT-006');
  assert.equal(derivedValid.validatedLifecycleState, 'NOT_ESTABLISHED');
  assert.equal(derivedValid.reconciliation, 'MISSING_OR_INVALID_SPECIFICATION_TRACEABILITY');
  assert.equal(derivedValid.evidenceIntegrity.valid, false);
  const derivedInvalid = reconciliation(derivedState, 'F-EXT-007');
  assert.equal(derivedInvalid.evidenceIntegrity.valid, false);
  assert.ok(derivedInvalid.evidenceIntegrity.issues.includes('review.not_independent'));
  assert.ok(derivedInvalid.evidenceIntegrity.issues.includes('integration.digest_mismatch'));
  assert.equal(derivedInvalid.reconciliation, 'EVIDENCE_DIGEST_MISMATCH');

  // ---------------------------------------------------------------------------
  // Milestone statuses, needs_reconciliation counts, and independently
  // traceable acceptance evidence gating DEV-007 -> DEV-008.
  // ---------------------------------------------------------------------------
  const statusRoot = copyDocsFixture('milestone-statuses');
  replaceMatrixStatus(statusRoot, 'NET-01', 'BLOCKED — pending review');
  replaceMatrixStatus(statusRoot, 'NET-02', 'DEFERRED');
  replaceMatrixStatus(statusRoot, 'NET-03', 'AUTHORIZED');
  replaceMatrixStatus(statusRoot, 'GALAXY-DEV-008', 'ACCEPTED — pending review');
  const statusSpec = createMasterSpecIngestor(statusRoot).ingest();
  const statusLedger = makeLedger('status-ledger.json');
  const statusEngine = engineFor({
    masterSpec: {
      ingest: () => statusSpec,
      verifySourceSnapshot: () => ({ ok: true, changedPaths: [] }),
    },
    ledger: statusLedger,
  });
  const statusState = statusEngine.state();
  const statusMilestone = (id) => statusState.milestoneEligibility
    .find((item) => item.milestoneId === id);
  assert.equal(statusMilestone('NET-01').decisionState, 'BLOCKED');
  assert.equal(statusMilestone('NET-01').statusBlocked, true);
  assert.ok(statusMilestone('NET-01').blockerReasons.includes('status_blocked'));
  assert.equal(statusMilestone('NET-02').decisionState, 'DEFERRED');
  assert.equal(statusMilestone('NET-02').statusDeferred, true);
  assert.ok(statusMilestone('NET-02').blockerReasons.includes('status_deferred'));
  assert.equal(statusMilestone('NET-03').decisionState, 'AUTHORIZED');
  assert.equal(statusMilestone('NET-03').eligible, false);
  const acceptedText = statusMilestone('GALAXY-DEV-008');
  assert.equal(acceptedText.documentaryAcceptanceClaim, true);
  assert.equal(acceptedText.acceptanceEvidence.length, 0);
  assert.ok(acceptedText.blockerReasons.includes('acceptance_status_text_without_traceable_evidence'));

  let historySpec = {
    ...realSpec,
    findings: [
      ...realSpec.findings,
      {
        id: 'synthetic.needs_reconciliation.net-01',
        severity: 'needs_reconciliation',
        status: 'unresolved',
        evidence: [{ milestoneId: 'NET-01' }],
        conclusion: 'synthetic reconciliation blocker',
      },
    ],
  };
  const historyLedger = makeLedger('history-ledger.json');
  const historyEngine = engineFor({
    masterSpec: {
      ingest: () => historySpec,
      verifySourceSnapshot: () => ({ ok: true, changedPaths: [] }),
    },
    ledger: historyLedger,
  });
  const historyInitial = historyEngine.state();
  const net1 = historyInitial.milestoneEligibility.find((item) => item.milestoneId === 'NET-01');
  assert.ok(net1.unresolvedNeedsReconciliationCount >= 1);
  assert.ok(net1.unresolvedNeedsReconciliationFindingIds
    .includes('synthetic.needs_reconciliation.net-01'));
  const ext1 = historyInitial.milestoneEligibility.find((item) => item.milestoneId === 'EXT-01');
  assert.ok(ext1.unresolvedNeedsReconciliationCount >= 68,
    'new exact-contract traceability blockers remain visible to milestone reconciliation');
  assert.ok(historyInitial.canonicalIntegrity.unresolvedNeedsReconciliationFindingIds
    .includes('synthetic.needs_reconciliation.net-01'));
  assert.ok(historyInitial.canonicalImportBlockers.some((item) =>
    item.code === 'canonical_needs_reconciliation' &&
    item.findingIds.includes('synthetic.needs_reconciliation.net-01')));
  assert.equal(historyInitial.nextDevelopmentObjective.milestoneId, null);
  assert.equal(historyInitial.history.length, 1);

  const validAcceptanceBody = (milestoneId, recordId, spec, sourceDocument) => ({
    milestoneId,
    recordId,
    decision: 'ACCEPTED',
    evidenceDigest: 'e'.repeat(64),
    acceptedAt: '2026-01-15T00:00:00.000Z',
    provenance: 'independent-review-board',
    specificationVersion: spec.specVersion,
    sourceDocument,
    sourceDigest: spec.sourceDocuments[sourceDocument],
  });
  const acceptanceBody = validAcceptanceBody('GALAXY-DEV-007', 'accept-dev-007-r1', realSpec,
    'docs/MILESTONE_AND_ACCEPTANCE_MATRIX.md');
  const acceptanceRecord = {
    ...acceptanceBody,
    recordDigest: sha(JSON.stringify(acceptanceBody)),
  };
  const acceptanceLedger = makeLedger('acceptance-ledger.json');
  const acceptanceEngine = engineFor({
    masterSpec: realIngestor,
    ledger: acceptanceLedger,
    extra: { milestoneAcceptanceRecords: [acceptanceRecord] },
  });
  const acceptanceState = acceptanceEngine.state();
  const dev7Accepted = acceptanceState.milestoneEligibility
    .find((item) => item.milestoneId === 'GALAXY-DEV-007');
  assert.equal(dev7Accepted.acceptanceEvidence.length, 0,
    'digest-shaped placeholders without a resolvable artifact and trusted authority must not accept a milestone');
  assert.equal(dev7Accepted.eligible, false);
  assert.ok(!dev7Accepted.blockerReasons.includes('milestone_already_accepted'));
  const dev8Accepted = acceptanceState.milestoneEligibility
    .find((item) => item.milestoneId === 'GALAXY-DEV-008');
  assert.deepEqual(dev8Accepted.unmetDependencies, ['GALAXY-DEV-007']);
  assert.equal(dev8Accepted.prerequisiteEvidence[0].accepted, false);
  assert.ok(acceptanceState.milestoneAcceptanceEvidence.rejectedRecords[0].issues
    .includes('acceptance.authority_unverified'));
  assert.ok(acceptanceState.milestoneAcceptanceEvidence.rejectedRecords[0].issues
    .includes('acceptance.evidence_artifact_missing'));
  assert.equal(dev8Accepted.eligible, false);
  const rogueBody = validAcceptanceBody('GALAXY-DEV-007', 'accept-dev-007-forged', realSpec,
    'docs/MILESTONE_AND_ACCEPTANCE_MATRIX.md');
  const rogueLedger = makeLedger('rogue-acceptance-ledger.json');
  const rogueEngine = engineFor({
    masterSpec: realIngestor,
    ledger: rogueLedger,
    extra: {
      milestoneAcceptanceRecords: [{ ...rogueBody, recordDigest: '0'.repeat(64) }],
    },
  });
  const rogueState = rogueEngine.state();
  assert.equal(rogueState.milestoneAcceptanceRecords.length, 0);
  assert.ok(rogueState.milestoneAcceptanceEvidence.rejectedCount >= 1);
  assert.equal(rogueState.milestoneAcceptanceEvidence.rejectedCount,
    rogueState.milestoneAcceptanceEvidence.rejectedRecords.length);
  assert.ok(rogueState.specificationFindings.some((finding) =>
    finding.id === 'milestone.acceptance_evidence_invalid.galaxy-dev-007.accept-dev-007-forged'));
  const rogueDev8 = rogueState.milestoneEligibility
    .find((item) => item.milestoneId === 'GALAXY-DEV-008');
  assert.deepEqual(rogueDev8.unmetDependencies, ['GALAXY-DEV-007']);
  const futureBody = {
    ...rogueBody,
    recordId: 'accept-dev-007-future',
    acceptedAt: '2999-01-01T00:00:00.000Z',
    evidenceArtifactPath: 'docs/GLOBAL_MASTER_PLAN.md',
  };
  const futureEngine = engineFor({
    masterSpec: realIngestor,
    ledger: makeLedger('future-acceptance-ledger.json'),
    extra: {
      milestoneAcceptanceRecords: [{
        ...futureBody, recordDigest: sha(JSON.stringify(futureBody)),
      }],
    },
  });
  const futureState = futureEngine.state();
  assert.ok(futureState.milestoneAcceptanceEvidence.rejectedRecords[0].issues
    .includes('acceptance.timestamp_in_future'));
  assert.ok(futureState.milestoneAcceptanceEvidence.rejectedRecords[0].issues
    .includes('acceptance.evidence_artifact_digest_mismatch'));
  assert.equal(futureState.milestoneAcceptanceRecords.length, 0);
  const oversizedBody = {
    ...rogueBody,
    recordId: 'accept-dev-007-oversized',
    payload: 'x'.repeat(70 * 1024),
  };
  const oversizedEngine = engineFor({
    masterSpec: realIngestor,
    ledger: makeLedger('oversized-acceptance-ledger.json'),
    extra: {
      milestoneAcceptanceRecords: [oversizedBody],
    },
  });
  const oversizedState = oversizedEngine.state();
  const oversizedRejected = oversizedState.milestoneAcceptanceEvidence.rejectedRecords
    .find((item) => item.record && item.record.recordId === 'accept-dev-007-oversized');
  assert.ok(oversizedRejected.issues
    .includes('acceptance.record_retention_bound_exceeded'));
  assert.equal(oversizedRejected.record.rawRecordOmitted, true);
  assert.match(oversizedRejected.record.originalRecordDigest, /^[a-f0-9]{64}$/);
  assert.ok(oversizedRejected.record.originalRecordBytes > 64 * 1024);
  const duplicateBody = {
    ...rogueBody,
    recordId: 'accept-dev-007-duplicate',
  };
  const duplicateRecord = {
    ...duplicateBody, recordDigest: sha(JSON.stringify(duplicateBody)),
  };
  const conflictRecord = {
    ...duplicateRecord,
    decision: 'REJECTED',
  };
  const duplicateEngine = engineFor({
    masterSpec: realIngestor,
    ledger: makeLedger('duplicate-acceptance-ledger.json'),
    extra: { milestoneAcceptanceRecords: [duplicateRecord, conflictRecord] },
  });
  const duplicateState = duplicateEngine.state();
  assert.equal(duplicateState.milestoneAcceptanceRecords.length, 0);
  assert.equal(duplicateState.milestoneAcceptanceEvidence.rejectedRecords.length, 2);
  assert.ok(duplicateState.milestoneAcceptanceEvidence.rejectedRecords.every((item) =>
    item.issues.includes('acceptance.record_id_duplicate')));
  const sensitiveBody = {
    ...rogueBody,
    recordId: 'accept-dev-007-sensitive',
    secretToken: 'do-not-retain-this-value',
  };
  const sensitiveEngine = engineFor({
    masterSpec: realIngestor,
    ledger: makeLedger('sensitive-acceptance-ledger.json'),
    extra: { milestoneAcceptanceRecords: [sensitiveBody] },
  });
  const sensitiveState = sensitiveEngine.state();
  const sensitiveRetained = sensitiveState.milestoneAcceptanceEvidence.rejectedRecords
    .find((item) => item.record && item.record.recordId === 'accept-dev-007-sensitive');
  assert.ok(sensitiveRetained.issues.includes('acceptance.record_sensitive_fields_rejected'));
  assert.equal(JSON.stringify(sensitiveRetained).includes('do-not-retain-this-value'), false);

  // ---------------------------------------------------------------------------
  // Deterministic planning history persists complete previous/new state,
  // changed source digests, blockers, rationale, and recalculation provenance.
  // ---------------------------------------------------------------------------
  const beforeChangeId = historyInitial.nextDevelopmentObjective.recommendationId;
  historySpec = {
    ...realSpec,
    specVersion: 'b'.repeat(64),
    sourceDocuments: {
      ...realSpec.sourceDocuments,
      'docs/IMPLEMENTATION_STATUS.md': 'c'.repeat(64),
    },
    findings: [
      ...realSpec.findings,
      {
        id: 'synthetic.needs_reconciliation.history',
        severity: 'needs_reconciliation',
        status: 'unresolved',
        evidence: [{ milestoneId: 'NET-02' }],
        conclusion: 'synthetic history change',
      },
    ],
  };
  const changedState = historyEngine.refresh();
  assert.equal(changedState.history.length, 2);
  const changeEntry = changedState.history[1];
  assert.equal(changeEntry.previousRecommendation.recommendationId, beforeChangeId);
  assert.equal(changeEntry.newRecommendation.recommendationId,
    changedState.nextDevelopmentObjective.recommendationId);
  assert.notEqual(changeEntry.previousRecommendation.recommendationId,
    changeEntry.newRecommendation.recommendationId);
  assert.equal(changeEntry.previousSpecificationVersion, realSpec.specVersion);
  assert.equal(changeEntry.specificationVersion, 'b'.repeat(64));
  assert.equal(changeEntry.canonicalSpecificationVersion, 'b'.repeat(64));
  assert.equal(changeEntry.stableSpecificationIdentity,
    changedState.importReconciliation.importId);
  assert.ok(changeEntry.sourceDocumentChanges.some((item) =>
    item.document === 'docs/IMPLEMENTATION_STATUS.md' &&
    item.previousDigest === realSpec.sourceDocuments['docs/IMPLEMENTATION_STATUS.md'] &&
    item.digest === 'c'.repeat(64)));
  assert.ok(changeEntry.blockerChanges.length > 0);
  assert.ok(Array.isArray(changeEntry.evidenceChanges));
  assert.ok(Array.isArray(changeEntry.dependencyChanges));
  assert.match(changeEntry.rationale, /Canonical import integrity|No canonical milestone/);
  assert.equal(changeEntry.provenance.specificationVersion, 'b'.repeat(64));
  assert.equal(changeEntry.provenance.importId, changedState.importReconciliation.importId);
  assert.equal(changeEntry.provenance.sourceDocuments['docs/IMPLEMENTATION_STATUS.md'],
    'c'.repeat(64));
  assert.equal(changeEntry.provenance.executable, false);
  const repeatedState = historyEngine.refresh();
  assert.equal(repeatedState.history.length, 2);
  assert.equal(repeatedState.nextDevelopmentObjective.recommendationId,
    changedState.nextDevelopmentObjective.recommendationId);
  assert.equal(repeatedState.importReconciliation.idempotentReimport, true);
  assert.equal(repeatedState.importReconciliation.importId,
    changedState.importReconciliation.importId);

  // ---------------------------------------------------------------------------
  // Safe import reconciliation: concurrent source change, incomplete source set,
  // transactional guard, interrupted recovery, and idempotent re-import.
  // ---------------------------------------------------------------------------
  const concurrentRoot = copyDocsFixture('concurrent');
  const concurrentIngestor = createMasterSpecIngestor(concurrentRoot);
  const concurrentPath = path.join(temp, 'concurrent-ledger.json');
  const concurrentLedger = makeLedger('concurrent-ledger.json');
  let mutateDuringCommit = false;
  const concurrentEngine = engineFor({
    masterSpec: concurrentIngestor,
    ledger: concurrentLedger,
    extra: {
      beforeCommit() {
        if (!mutateDuringCommit) return;
        mutateDuringCommit = false;
        fs.appendFileSync(path.join(concurrentRoot, 'docs/IMPLEMENTATION_STATUS.md'),
          '\nConcurrent mutation.\n');
      },
    },
  });
  const concurrentInitial = concurrentEngine.state();
  mutateDuringCommit = true;
  assert.throws(
    () => concurrentEngine.refresh(),
    (error) => error.code === 'master_spec.concurrent_source_change',
  );
  assert.deepEqual(concurrentLedger.getProjectState(), concurrentInitial);
  assert.equal(JSON.parse(fs.readFileSync(concurrentPath, 'utf8')).projectState
    .history.length, 1);

  const incompleteRoot = copyDocsFixture('incomplete-engine');
  fs.rmSync(path.join(incompleteRoot, 'docs/DEVELOPMENT_ROADMAP.md'));
  const incompleteLedger = makeLedger('incomplete-ledger.json');
  assert.throws(() => engineFor({
    masterSpec: createMasterSpecIngestor(incompleteRoot),
    ledger: incompleteLedger,
  }), (error) => error.code === 'master_spec.incomplete_source_set');
  assert.equal(incompleteLedger.getProjectState(), null);

  const guardLedgerPath = path.join(temp, 'guard-ledger.json');
  const guardLedger = makeLedger('guard-ledger.json');
  guardLedger.add(baseTask('guard-task'));
  const guardStateA = { version: 1, marker: 'A' };
  guardLedger.writeProjectState(guardStateA);
  assert.throws(() => guardLedger.writeProjectState(
    { version: 1, marker: 'B' },
    () => { throw Object.assign(new Error('source changed mid-commit'), {
      code: 'master_spec.concurrent_source_change',
    }); },
  ), (error) => error.code === 'master_spec.concurrent_source_change');
  assert.deepEqual(guardLedger.getProjectState(), guardStateA);
  assert.equal(guardLedger.list().length, 1);
  guardLedger.close();
  const reopenedGuard = createPersistentTaskLedger(guardLedgerPath);
  ledgers.push(reopenedGuard);
  assert.deepEqual(reopenedGuard.getProjectState(), guardStateA);
  assert.equal(reopenedGuard.list().length, 1);

  const recoveryPath = path.join(temp, 'recovery-ledger.json');
  let recoveryLedger = makeLedger('recovery-ledger.json');
  recoveryLedger.add(baseTask('recovery-task', {
    canonicalSpecificationVersion: realSpec.specVersion,
  }));
  const recoveryEngine = engineFor({ masterSpec: realIngestor, ledger: recoveryLedger });
  const recoveryOriginal = recoveryEngine.state();
  const interruptedState = JSON.parse(JSON.stringify(recoveryOriginal));
  interruptedState.importReconciliation = {
    ...interruptedState.importReconciliation,
    status: 'COMMITTING',
    committed: false,
    recoveredFromInterrupted: false,
  };
  recoveryLedger.writeProjectState(interruptedState);
  recoveryLedger.close();
  recoveryLedger = createPersistentTaskLedger(recoveryPath);
  ledgers.push(recoveryLedger);
  const recoveredEngine = engineFor({ masterSpec: realIngestor, ledger: recoveryLedger });
  const recoveredState = recoveredEngine.state();
  assert.equal(recoveredState.importReconciliation.status, 'COMMITTED');
  assert.equal(recoveredState.importReconciliation.committed, true);
  assert.equal(recoveredState.importReconciliation.recoveredFromInterrupted, true);
  assert.equal(recoveredState.importReconciliation.importId,
    recoveryOriginal.importReconciliation.importId);
  assert.equal(recoveredState.importReconciliation.stableSpecificationIdentity,
    recoveryOriginal.importReconciliation.importId);
  assert.ok(recoveredState.history.some((entry) =>
    entry.event === 'interrupted_import_recovered' &&
    entry.recoveredInterruptedImport === true));
  assert.ok(recoveredState.history.length >= 2);
  assert.equal(recoveryLedger.list().length, 1);
  assert.equal(recoveryLedger.get('recovery-task').taskId, 'recovery-task');
  const recoveredAgain = recoveredEngine.refresh();
  assert.equal(recoveredAgain.history.length, recoveredState.history.length);
  assert.equal(recoveredAgain.importReconciliation.idempotentReimport, true);
  assert.equal(recoveredAgain.importReconciliation.importId,
    recoveredState.importReconciliation.importId);
  assert.equal(recoveryLedger.list().length, 1);

  // ---------------------------------------------------------------------------
  // Bounded ledger schema for canonical specification version and evidence.
  // ---------------------------------------------------------------------------
  const schemaLedgerPath = path.join(temp, 'schema-ledger.json');
  const schemaLedger = makeLedger('schema-ledger.json');
  assert.throws(() => schemaLedger.add(baseTask('bad-version', {
    canonicalSpecificationVersion: 'not-a-sha',
  })), /canonical/);
  assert.throws(() => schemaLedger.add(baseTask('bad-evidence-shaped', {
    featureEvidence: { featureId: 'F-NODE-001' },
  })), /bounded array/);
  assert.throws(() => schemaLedger.add(baseTask('too-many-evidence', {
    featureEvidence: Array.from({ length: 33 }, () => ({ featureId: 'F-NODE-001' })),
  })), /bounded array/);
  assert.throws(() => schemaLedger.add(baseTask('oversize-evidence-entry', {
    featureEvidence: [{ featureId: 'F-NODE-001', blob: 'x'.repeat(70 * 1024) }],
  })), /entry exceeds bound/);
  const schemaAdded = schemaLedger.add(baseTask('schema-valid', {
    canonicalSpecificationVersion: realSpec.specVersion,
    featureEvidence: [{ featureId: 'F-NODE-001', artifactPath: filePath }],
  }));
  assert.equal(schemaAdded.featureEvidence.length, 1);
  schemaLedger.close();
  const reopenedSchema = createPersistentTaskLedger(schemaLedgerPath);
  ledgers.push(reopenedSchema);
  assert.deepEqual(reopenedSchema.get('schema-valid').featureEvidence,
    [{ featureId: 'F-NODE-001', artifactPath: filePath }]);
  assert.equal(reopenedSchema.get('schema-valid').canonicalSpecificationVersion,
    realSpec.specVersion);

  console.log('PASS R1 lifecycle, evidence integrity, milestone gating, deterministic history, and safe import reconciliation');
} finally {
  for (const ledger of ledgers) {
    try { ledger.close(); } catch (_) {}
  }
  fs.rmSync(temp, { recursive: true, force: true });
}

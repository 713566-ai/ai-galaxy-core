'use strict';

const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {
  createMasterSpecIngestor,
  CANONICAL_FILES,
  REQUIRED_CANONICAL_FILES,
  CAPABILITY_LIFECYCLE,
  EXPECTED_SUBSYSTEM_IDS,
  EXPECTED_FEATURE_IDS,
} = require('../agents/engineering/masterSpecIngestor');
const { createRoadmapEngine } = require('../agents/engineering/roadmapEngine');
const { createPersistentTaskLedger } = require('../agents/engineering/persistentTaskLedger');
const { createRepositoryAnalyzer } = require('../agents/engineering/repositoryAnalyzer');

function stableStringify(value) {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(',')}]`;
  return `{${Object.keys(value).sort().map((key) =>
    `${JSON.stringify(key)}:${stableStringify(value[key])}`).join(',')}}`;
}
function sha256(value) {
  return crypto.createHash('sha256').update(value).digest('hex');
}

async function main() {
  const root = path.resolve(__dirname, '..');
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'galaxy-dev008-plan-'));
  let ledger;
  let generatedLedger;
  try {
  const ingestor = createMasterSpecIngestor(root);
  const spec = ingestor.ingest();
  const architecture = spec.canonicalArchitecture;

  const malformedInteractionRoot = path.join(temp, 'malformed-interaction');
  fs.mkdirSync(path.join(malformedInteractionRoot, 'docs'), { recursive: true });
  for (const relative of CANONICAL_FILES) {
    fs.copyFileSync(path.join(root, relative), path.join(malformedInteractionRoot, relative));
  }
  const malformedInteractionPath = path.join(malformedInteractionRoot,
    'docs/INTERACTION_AND_INTEGRATION_MAP.md');
  let malformedInteractionText = fs.readFileSync(malformedInteractionPath, 'utf8');
  const missingEndpointRow = '| Agent, factory, API, external integration | Versioned command proposal with actor, policy context, idempotency key and schema | SimulationKernel | Kernel authenticates/authorizes and alone mutates canonical WorldState. |';
  assert.ok(malformedInteractionText.includes(missingEndpointRow),
    'canonical interaction fixture row must be present before mutation');
  malformedInteractionText = malformedInteractionText.replace(missingEndpointRow,
    '|  | Versioned command proposal with actor, policy context, idempotency key and schema | SimulationKernel | Kernel authenticates/authorizes and alone mutates canonical WorldState. |');
  malformedInteractionText = malformedInteractionText.replace(
    '\n## Required external-economic event chain',
    '\n| malformed | row with | too few cells |\n\n## Required external-economic event chain');
  fs.writeFileSync(malformedInteractionPath, malformedInteractionText);
  const malformedInteractionSpec = createMasterSpecIngestor(malformedInteractionRoot).ingest();
  assert.ok(malformedInteractionSpec.findings.some((finding) =>
    finding.id.startsWith('interaction.endpoint_missing.line-')),
  'a valid-width row missing producer/consumer must fail closed');
  assert.ok(malformedInteractionSpec.findings.some((finding) =>
    finding.id.startsWith('interaction.malformed_row.line-')),
  'a malformed-width interaction row must fail closed');
  const missingInteractionHeaderText = malformedInteractionText.replace(
    '| Producer | Contract / data | Consumer | Authority and evidence rule |',
    '| Contract / data | Consumer | Authority and evidence rule |');
  fs.writeFileSync(malformedInteractionPath, missingInteractionHeaderText);
  const missingInteractionTableSpec = createMasterSpecIngestor(malformedInteractionRoot).ingest();
  assert.ok(missingInteractionTableSpec.findings.some((finding) =>
    finding.id === 'interaction.table_missing'),
  'an Interaction Map without explicit producer/consumer columns must fail closed');

  assert.equal(spec.masterPlanVersion, '1.2.0');
  assert.equal(architecture.subsystemSpecificationVersion, '1.2.0');
  assert.equal(architecture.subsystemCatalogVersion, '1.2.0');
  assert.equal(architecture.featureRegistryVersion, '1.2.0');
  assert.deepEqual(architecture.versionMismatches, []);
  assert.deepEqual(spec.missingCanonicalDocuments, []);
  for (const document of REQUIRED_CANONICAL_FILES) {
    assert.match(spec.sourceDocuments[document], /^[a-f0-9]{64}$/);
  }
  assert.equal(EXPECTED_SUBSYSTEM_IDS.length, 19);
  assert.equal(EXPECTED_FEATURE_IDS.length, 74);
  assert.equal(architecture.subsystemCount, 18);
  assert.equal(architecture.subsystems.length, 19);
  assert.equal(architecture.includesExternalEconomy, true);
  assert.equal(architecture.features.length, 73);
  assert.deepEqual(architecture.integrity.missingFeatureIds, ['F-EXT-METRIC-001']);
  assert.equal(architecture.features.some((item) => item.id === 'F-EXT-METRIC-001'), false);
  assert.ok(spec.findings.some((finding) =>
    finding.id === 'feature.registry_entry_missing.f-ext-metric-001'));
  assert.ok(spec.findings.some((finding) =>
    finding.id === 'feature.registry_id_set_mismatch'));
  assert.deepEqual(architecture.integrity.unregisteredFeatureIds, ['F-EXT-METRIC-001']);
  assert.deepEqual(architecture.integrity.duplicateSubsystemIds, []);
  assert.deepEqual(architecture.integrity.duplicateFeatureIds, []);
  assert.deepEqual(architecture.integrity.duplicateMilestoneIds, []);
  assert.equal(architecture.milestones.length, 30);
  assert.equal(architecture.roadmapProgramMilestones.length, 33);
  assert.equal(architecture.wholeEcosystemWorkstreams.length, 19);
  assert.equal(architecture.milestones.filter((item) =>
    item.kind === 'external_economy_stage').length, 10);
  assert.equal(architecture.interactions.length, 27);
  assert.equal(architecture.networkModes.length, 3);
  assert.ok(architecture.networkModes.some((item) =>
    item.id === 'NET-02' && /VPN/i.test(item.text)));
  assert.ok(architecture.networkModes.some((item) =>
    item.id === 'NET-03' && /onion|Tor/i.test(item.text)));
  assert.ok(/DNC-01/.test(architecture.distributedNodeCivilization.text));
  assert.deepEqual(architecture.lifecycle.map((item) => item.state), CAPABILITY_LIFECYCLE);
  assert.match(architecture.subsystems.find((item) => item.id === 'GAL-NET').specificationText, /DNC-01/);
  assert.match(architecture.subsystems.find((item) => item.id === 'GAL-NET').specificationText, /NET-02/);
  assert.match(architecture.subsystems.find((item) => item.id === 'GAL-NET').specificationText, /NET-03/);
  assert.ok(architecture.subsystems.some((item) => item.id === 'AGENT-FACTORY'));
  assert.ok(architecture.subsystems.some((item) => item.id === 'AI-PROVIDER'));
  assert.ok(architecture.features.every((feature) =>
    feature.traceability.registry && [
      'EXACT_FEATURE_CONTRACT', 'CONTEXTUAL_MENTION', 'GROUPED_REFERENCE',
      'WRONG_SUBSYSTEM', 'AMBIGUOUS_MAPPING', 'MISSING_SPECIFICATION',
    ].includes(feature.traceability.mappingStatus)));
  assert.ok(architecture.features.some((feature) =>
    feature.id === 'F-NODE-001' && feature.traceability.allCanonicalReferenceLines.length > 0));

  // Visual graph structure is not silently reinterpreted as dependency edges.
  const dependencyGraph = architecture.dependencyGraph;
  assert.equal(dependencyGraph.edges.length, 0);
  assert.deepEqual(dependencyGraph.entries, []);
  assert.ok(architecture.findings.some((finding) =>
    finding.id.startsWith('dependency.graph_ambiguous_declaration')));
  assert.equal(dependencyGraph.mismatches.length, 0,
    'ambiguous graph prose is not mislabeled as a confirmed contradiction');
  assert.equal(dependencyGraph.comparisons.length, 19);
  assert.equal(dependencyGraph.comparisons.filter((item) => item.catalogOnly.length).length, 16);
  assert.deepEqual(architecture.subsystems.find((item) => item.id === 'GAL-NET').dependencies,
    []);
  assert.deepEqual(architecture.subsystems.find((item) =>
    item.id === 'GALAXY-ECON-EXT').dependencies, []);
  assert.deepEqual(architecture.subsystems.find((item) =>
    item.id === 'GALAXY-ECON-EXT').catalogDerivedDependencies,
  ['ECON', 'FIN-PLATFORM', 'HUMAN-AI', 'PRODUCT-FACTORY', 'SELF-DEV', 'TECH-INTEL']);
  assert.ok(!spec.findings.some((finding) => finding.id === 'dependency.catalog_graph_mismatch'),
    'ambiguous graph prose remains an ambiguity blocker, not a confirmed contradiction');

  // Roadmap-only milestones are reconciled fail-closed; NODE-CIV-01 is preserved.
  const reconciliation = new Map(architecture.roadmapMilestoneReconciliation
    .map((item) => [item.milestoneId, item]));
  for (const id of ['GAL-CORE-02', 'AI-01', 'PRODUCT-01']) {
    assert.equal(reconciliation.get(id).reconciliation, 'MISSING_ACCEPTANCE_MATRIX_ENTRY');
  }
  assert.equal(reconciliation.get('NODE-CIV-01').reconciliation, 'MATRIX_RECORD_INCOMPLETE');
  const nodeCiv = architecture.milestones.find((item) => item.id === 'NODE-CIV-01');
  assert.ok(nodeCiv);
  assert.equal(nodeCiv.matrixParseState, 'MISSING_REQUIRED_EVIDENCE_COLUMN');
  assert.equal(nodeCiv.requiredEvidence, '');
  assert.equal(spec.findings.filter((finding) =>
    finding.id === 'milestone.required_evidence_missing.node-civ-01').length, 1);
  assert.ok(spec.findings.some((finding) =>
    finding.id === 'milestone.acceptance_entry_missing.gal-core-02'));
  assert.equal(spec.specVersion, ingestor.ingest().specVersion);

  const incompleteRoot = path.join(temp, 'incomplete');
  fs.mkdirSync(path.join(incompleteRoot, 'docs'), { recursive: true });
  const incomplete = createMasterSpecIngestor(incompleteRoot).ingest();
  assert.equal(incomplete.missingCanonicalDocuments.length, REQUIRED_CANONICAL_FILES.length);
  assert.equal(incomplete.canonicalImportIntegrity.completeSourceSet, false);
  assert.ok(incomplete.findings.some((finding) => finding.id === 'spec.canonical_sources_missing'));

  const ledgerPath = path.join(temp, 'engineering-ledger.json');
  ledger = createPersistentTaskLedger(ledgerPath);
  ledger.add({
    taskId: 'dev008-feature-link',
    title: 'Explicitly linked feature planning record',
    description: 'Planning evidence only; no execution is performed.',
    canonicalFeatureIds: ['F-NODE-002'],
    canonicalSubsystemIds: ['GAL-NET'],
    canonicalMilestoneIds: ['GAL-CORE-01'],
    canonicalSpecificationVersion: spec.specVersion,
    acceptanceCriteria: ['The canonical reference remains explicit and durable.'],
    allowedFileScope: [],
    prohibitedOperations: ['No execution.'],
    requiredTests: [],
    status: 'READY',
  });

  const analyzer = createRepositoryAnalyzer(root, {
    maxFiles: 2000,
    maxEntries: 20000,
    maxDepth: 64,
  });
  let executionCalls = 0;
  const orchestrator = {
    admitObjective() { executionCalls += 1; throw new Error('unexpected admission'); },
    executeTask() { executionCalls += 1; throw new Error('unexpected execution'); },
    approveIntegration() { executionCalls += 1; throw new Error('unexpected approval'); },
    integrate() { executionCalls += 1; throw new Error('unexpected integration'); },
    listReadyTasks() { return []; },
    recoveryStatus() { return { unresolved: [] }; },
  };
  const engine = createRoadmapEngine({
    masterSpec: ingestor,
    ledger,
    orchestrator,
    analyzer,
    integrationManager: { get: () => null },
    repositoryRoot: root,
  });
  const state = engine.state();
  assert.equal(state.canonicalArchitecture.subsystemCount, 18);
  assert.equal(state.canonicalArchitecture.features.length, 73);
  const node2 = state.featureReconciliation.find((item) => item.featureId === 'F-NODE-002');
  assert.equal(node2.validatedLifecycleState, 'PLANNED');
  assert.equal(node2.reconciliation, 'LIFECYCLE_RECONCILED');
  const core1 = state.featureReconciliation.find((item) => item.featureId === 'F-CORE-001');
  assert.equal(core1.repositoryEvidenceState, 'NOT_ESTABLISHED');
  assert.equal(core1.reconciliation, 'VERIFICATION_CLAIM_WITHOUT_LINKED_EVIDENCE');
  assert.equal(state.canonicalIntegrity.sufficient, false);
  assert.ok(state.canonicalIntegrity.unresolvedBlockingFindingIds.length > 0);
  assert.ok(state.canonicalImportBlockers.some((item) => item.code === 'canonical_structure_blockers'));
  assert.equal(state.milestoneEligibility.length, 33);
  assert.equal(state.milestoneEligibility.some((item) => item.eligible), false);
  for (const id of ['GAL-CORE-02', 'AI-01', 'PRODUCT-01']) {
    const item = state.milestoneEligibility.find((entry) => entry.milestoneId === id);
    assert.equal(item.roadmapOnly, true);
    assert.ok(item.blockerReasons.includes('acceptance_matrix_entry_missing'));
  }
  const dev7 = state.milestoneEligibility.find((item) => item.milestoneId === 'GALAXY-DEV-007');
  const dev8 = state.milestoneEligibility.find((item) => item.milestoneId === 'GALAXY-DEV-008');
  assert.equal(dev7.eligible, false);
  assert.equal(dev7.acceptanceEvidence.length, 0);
  assert.equal(dev8.eligible, false);
  assert.deepEqual(dev8.dependencyIds, ['GALAXY-DEV-007']);
  assert.deepEqual(dev8.unmetDependencies, ['GALAXY-DEV-007']);
  assert.equal(dev8.prerequisiteEvidence[0].accepted, false);
  assert.equal(dev8.prerequisiteEvidence[0].documentaryAcceptanceClaim, false);
  assert.equal(state.nextDevelopmentObjective.milestoneId, null);
  assert.equal(state.nextDevelopmentObjective.status, 'NO_ELIGIBLE_MILESTONE');
  assert.equal(state.nextDevelopmentObjective.evidence.executable, false);
  assert.match(state.nextDevelopmentObjective.recommendationId, /^recommendation-none-[a-f0-9]{24}$/);
  const cycle = await engine.step();
  assert.equal(cycle.executed, false);
  assert.equal(cycle.taskGeneration.status, 'BLOCKED');
  assert.equal(cycle.taskGeneration.reason, 'authorized_task_generation_policy_not_configured');
  assert.equal(ledger.list().length, 1, 'control-plane cycle does not bypass missing task authority');
  assert.equal(state.capabilityInventory.semanticCompletionInferred, false);
  assert.equal(state.importReconciliation.status, 'COMMITTED');
  assert.equal(state.importReconciliation.committed, true);
  const featureGapBody = {
    id: 'feature-contract:F-CORE-001',
    kind: 'FEATURE_CONTRACT_TRACEABILITY',
    subjectId: 'F-CORE-001',
    reason: 'Canonical feature contract mapping is missing.',
    evidence: [{
      document: 'docs/FEATURE_REGISTRY.md',
      line: 9,
      digest: state.sourceDocuments['docs/FEATURE_REGISTRY.md'],
    }],
  };
  assert.ok(featureGapBody.evidence[0].digest);
  const featureGap = {
    ...featureGapBody,
    gapDigest: sha256(stableStringify(featureGapBody)),
  };
  const canonicalSubsystemId = state.canonicalArchitecture.subsystems[0].id;
  const roadmapTraceBody = {
    status: 'CANONICAL_TARGET_WITHOUT_WORKSTREAM',
    subsystemIds: [canonicalSubsystemId],
    milestoneIds: [],
    dependencyContracts: [],
    workstreams: [],
    subsystemDependencyEdges: [],
    milestoneDependencyEdges: [],
    sourceRefs: [],
    inferencePolicy: 'EXACT_CANONICAL_IDS_ONLY_NO_DESCRIPTIVE_TEXT_EDGE_INFERENCE',
  };
  const roadmapTrace = {
    ...roadmapTraceBody,
    traceDigest: sha256(stableStringify(roadmapTraceBody)),
  };
  const proposalCore = {
    sourceGapId: featureGap.id,
    sourceGapDigest: featureGap.gapDigest,
    kind: featureGap.kind,
    subjectId: featureGap.subjectId,
    title: 'Resolve FEATURE_CONTRACT_TRACEABILITY: F-CORE-001',
    rationale: featureGap.reason,
    remediation: {
      workType: 'FEATURE_CONTRACT_RECONCILIATION',
      action: 'Map the feature to an exact canonical contract section.',
      requiredEvidence: ['exact_contract_section'],
      completionCondition: 'The exact contract reference is recorded and independently checked.',
    },
    roadmapTrace,
    sourceRefs: featureGap.evidence,
    sourceDocumentDigests: [featureGap.evidence[0].digest],
    status: 'PROPOSAL_ONLY',
    admissionState: 'NOT_ADMITTED',
    executionState: 'NOT_EXECUTED',
    lifecyclePromotion: false,
    requiresOwnerOrGovernanceReview: true,
  };
  const proposalOnly = {
    ...proposalCore,
    proposalId: `GAP-${sha256(stableStringify({
      gapId: proposalCore.sourceGapId,
      gapDigest: proposalCore.sourceGapDigest,
    })).slice(0, 20).toUpperCase()}`,
  };
  proposalOnly.proposalDigest = sha256(stableStringify(proposalOnly));
  const reportBody = {
    schemaVersion: 1,
    specificationVersion: state.specificationVersion,
    sourceDocuments: state.sourceDocuments,
    gaps: [featureGap],
    taskProposals: [proposalOnly],
  };
  const report = { ...reportBody, reconciliationDigest: sha256(stableStringify(reportBody)) };
  const intake = engine.ingestReconciliationProposals(report);
  assert.equal(intake.status, 'INGESTED_PROPOSAL_ONLY');
  assert.equal(intake.inserted, 1);
  assert.equal(intake.admissionState, 'NOT_ADMITTED');
  assert.equal(intake.executionState, 'NOT_EXECUTED');
  assert.equal(intake.lifecyclePromotion, false);
  assert.equal(engine.ingestReconciliationProposals(report).inserted, 0,
    'reimporting the same report must be idempotent');
  const staleSourceBody = { ...reportBody, sourceDocuments: {} };
  const staleSourceReport = {
    ...staleSourceBody,
    reconciliationDigest: sha256(stableStringify(staleSourceBody)),
  };
  assert.throws(() => engine.ingestReconciliationProposals(staleSourceReport),
    (error) => error.code === 'roadmap.reconciliation_source_snapshot_stale');
  assert.equal(engine.listReconciliationProposals().length, 1);
  const storedProposal = engine.listReconciliationProposals()[0];
  assert.equal(storedProposal.specificationVersion, state.specificationVersion);
  assert.equal(storedProposal.sourceSnapshotDigest,
    sha256(stableStringify(state.sourceDocuments)));
  assert.deepEqual(storedProposal.sourceDocumentDigests,
    [featureGap.evidence[0].digest]);
  const nextGapBody = {
    ...featureGapBody,
    id: 'feature-contract:F-CORE-001',
    reason: 'The feature contract remains unmapped after the latest source reconciliation.',
  };
  const nextGap = {
    ...nextGapBody,
    gapDigest: sha256(stableStringify(nextGapBody)),
  };
  const nextProposalCore = {
    ...proposalCore,
    sourceGapId: nextGap.id,
    sourceGapDigest: nextGap.gapDigest,
    rationale: nextGap.reason,
    title: 'Resolve FEATURE_CONTRACT_TRACEABILITY: F-CORE-001 (reconciled revision)',
  };
  const nextProposal = {
    ...nextProposalCore,
    proposalId: `GAP-${sha256(stableStringify({
      gapId: nextProposalCore.sourceGapId,
      gapDigest: nextProposalCore.sourceGapDigest,
    })).slice(0, 20).toUpperCase()}`,
  };
  nextProposal.proposalDigest = sha256(stableStringify(nextProposal));
  const nextReportBody = {
    schemaVersion: 1,
    specificationVersion: state.specificationVersion,
    sourceDocuments: state.sourceDocuments,
    gaps: [nextGap],
    taskProposals: [nextProposal],
  };
  const nextReport = {
    ...nextReportBody,
    reconciliationDigest: sha256(stableStringify(nextReportBody)),
  };
  assert.equal(engine.ingestReconciliationProposals(nextReport).inserted, 1);
  const inboxAfterNextReport = engine.listReconciliationProposals();
  assert.equal(inboxAfterNextReport.length, 2);
  assert.deepEqual(engine.state().reconciliationProposalSummary, {
    total: 2,
    latestInReport: 1,
    supersededOrAbsentFromLatestReport: 1,
    supersededByNewGapRevision: 1,
    absentFromLatestReportUnresolved: 0,
    staleSourceSnapshot: 0,
    admitted: 0,
    executed: 0,
    lifecyclePromoted: 0,
  });
  const supersededProposal = inboxAfterNextReport.find((item) =>
    item.proposalDigest === proposalOnly.proposalDigest);
  const currentRevision = inboxAfterNextReport.find((item) =>
    item.proposalDigest === nextProposal.proposalDigest);
  assert.equal(supersededProposal.latestInReport, false);
  assert.equal(supersededProposal.reconciliationStatus, 'SUPERSEDED_BY_NEW_GAP_REVISION');
  assert.equal(supersededProposal.supersededByProposalDigest, nextProposal.proposalDigest);
  assert.equal(currentRevision.latestInReport, true);
  assert.equal(currentRevision.reconciliationStatus, 'CURRENT_IN_LATEST_REPORT');
  assert.throws(() => engine.ingestReconciliationProposals({
    ...report, taskProposals: [{ ...proposalOnly, lifecyclePromotion: true }],
  }), /digest mismatch/);
  const mutatedProposalBody = {
    ...reportBody,
    taskProposals: [{ ...proposalOnly, title: 'tampered after proposal digest' }],
  };
  const mutatedProposalReport = {
    ...mutatedProposalBody,
    reconciliationDigest: sha256(stableStringify(mutatedProposalBody)),
  };
  assert.throws(() => engine.ingestReconciliationProposals(mutatedProposalReport),
    /proposal-only contract/);
  const alteredGap = { ...featureGap, reason: 'tampered gap reason' };
  const alteredGapBody = { ...reportBody, gaps: [alteredGap] };
  const alteredGapReport = {
    ...alteredGapBody,
    reconciliationDigest: sha256(stableStringify(alteredGapBody)),
  };
  assert.throws(() => engine.ingestReconciliationProposals(alteredGapReport),
    (error) => error.code === 'roadmap.reconciliation_source_gap_evidence_invalid');

  const alteredTraceBody = {
    ...roadmapTraceBody,
    subsystemIds: ['UNKNOWN-SUBSYSTEM'],
  };
  const alteredTrace = {
    ...alteredTraceBody,
    traceDigest: sha256(stableStringify(alteredTraceBody)),
  };
  const alteredProposalBody = { ...proposalOnly, roadmapTrace: alteredTrace };
  delete alteredProposalBody.proposalDigest;
  const alteredProposal = {
    ...alteredProposalBody,
    proposalDigest: sha256(stableStringify(alteredProposalBody)),
  };
  const alteredTraceReportBody = {
    ...reportBody,
    taskProposals: [alteredProposal],
  };
  const alteredTraceReport = {
    ...alteredTraceReportBody,
    reconciliationDigest: sha256(stableStringify(alteredTraceReportBody)),
  };
  assert.throws(() => engine.ingestReconciliationProposals(alteredTraceReport),
    (error) => error.code === 'roadmap.reconciliation_roadmap_trace_mismatch');
  const duplicateReportBody = {
    ...reportBody,
    taskProposals: [proposalOnly, proposalOnly],
  };
  const duplicateReport = {
    ...duplicateReportBody,
    reconciliationDigest: sha256(stableStringify(duplicateReportBody)),
  };
  assert.throws(() => engine.ingestReconciliationProposals(duplicateReport),
    (error) => error.code === 'roadmap.reconciliation_proposal_duplicate');
  const historicalGapBody = {
    id: 'historical-spec:legacy-note-001',
    kind: 'HISTORICAL_SPECIFICATION_UNRESOLVED',
    subjectId: 'LEGACY-NOTE-001',
    reason: 'Historical statement requires reconciliation against its original source.',
    evidence: [{
      document: 'docs/LEGACY_ARCHIVE.md',
      line: 5,
      digest: 'a'.repeat(64),
    }],
  };
  const historicalGap = {
    ...historicalGapBody,
    gapDigest: sha256(stableStringify(historicalGapBody)),
  };
  const historicalTraceBody = {
    status: 'NO_EXACT_CANONICAL_ROADMAP_TARGET',
    subsystemIds: [],
    milestoneIds: [],
    dependencyContracts: [],
    workstreams: [],
    subsystemDependencyEdges: [],
    milestoneDependencyEdges: [],
    sourceRefs: [],
    inferencePolicy: 'EXACT_CANONICAL_IDS_ONLY_NO_DESCRIPTIVE_TEXT_EDGE_INFERENCE',
  };
  const historicalProposalCore = {
    sourceGapId: historicalGap.id,
    sourceGapDigest: historicalGap.gapDigest,
    kind: historicalGap.kind,
    subjectId: historicalGap.subjectId,
    title: 'Resolve HISTORICAL_SPECIFICATION_UNRESOLVED: LEGACY-NOTE-001',
    rationale: historicalGap.reason,
    remediation: {
      workType: 'SOURCE_RECONCILIATION',
      action: 'Locate and reconcile the historical source.',
      requiredEvidence: ['authoritative_source_reference'],
      completionCondition: 'The source is verified or retained as explicitly unresolved.',
    },
    roadmapTrace: {
      ...historicalTraceBody,
      traceDigest: sha256(stableStringify(historicalTraceBody)),
    },
    sourceRefs: historicalGap.evidence,
    sourceDocumentDigests: ['a'.repeat(64)],
    status: 'PROPOSAL_ONLY',
    admissionState: 'NOT_ADMITTED',
    executionState: 'NOT_EXECUTED',
    lifecyclePromotion: false,
    requiresOwnerOrGovernanceReview: true,
  };
  const historicalProposal = {
    ...historicalProposalCore,
    proposalId: `GAP-${sha256(stableStringify({
      gapId: historicalGap.id,
      gapDigest: historicalGap.gapDigest,
    })).slice(0, 20).toUpperCase()}`,
  };
  historicalProposal.proposalDigest = sha256(stableStringify(historicalProposal));
  const historicalReportBody = {
    schemaVersion: 1,
    specificationVersion: state.specificationVersion,
    sourceDocuments: state.sourceDocuments,
    gaps: [historicalGap],
    taskProposals: [historicalProposal],
  };
  const historicalReport = {
    ...historicalReportBody,
    reconciliationDigest: sha256(stableStringify(historicalReportBody)),
  };
  assert.equal(engine.ingestReconciliationProposals(historicalReport).inserted, 1);
  const historicalInboxItem = engine.listReconciliationProposals().find((item) =>
    item.sourceGapId === historicalGap.id);
  assert.deepEqual(historicalInboxItem.sourceRefs, historicalGap.evidence,
    'historical provenance outside the current canonical file set must be preserved');
  assert.equal(historicalInboxItem.status, 'PROPOSAL_ONLY');
  assert.equal(historicalInboxItem.admissionState, 'NOT_ADMITTED');
  assert.deepEqual(engine.state().reconciliationProposalSummary, {
    total: 3,
    latestInReport: 1,
    supersededOrAbsentFromLatestReport: 2,
    supersededByNewGapRevision: 1,
    absentFromLatestReportUnresolved: 1,
    staleSourceSnapshot: 0,
    admitted: 0,
    executed: 0,
    lifecyclePromoted: 0,
  });
  const emptyReportBody = {
    schemaVersion: 1,
    specificationVersion: state.specificationVersion,
    sourceDocuments: state.sourceDocuments,
    gaps: [],
    taskProposals: [],
  };
  const emptyReport = {
    ...emptyReportBody,
    reconciliationDigest: sha256(stableStringify(emptyReportBody)),
  };
  const emptyIntake = engine.ingestReconciliationProposals(emptyReport);
  assert.equal(emptyIntake.inserted, 0);
  assert.equal(emptyIntake.total, 3);
  assert.equal(emptyIntake.idempotent, true);
  const afterGapDisappearance = engine.listReconciliationProposals();
  assert.equal(afterGapDisappearance.every((item) => item.latestInReport === false), true);
  assert.equal(afterGapDisappearance.every((item) =>
    item.sourceGapPresentInLatestReport === false), true);
  assert.equal(afterGapDisappearance.find((item) =>
    item.proposalDigest === proposalOnly.proposalDigest).reconciliationStatus,
  'SUPERSEDED_BY_NEW_GAP_REVISION');
  assert.equal(afterGapDisappearance.find((item) =>
    item.proposalDigest === nextProposal.proposalDigest).reconciliationStatus,
  'ABSENT_FROM_LATEST_REPORT_UNRESOLVED');
  assert.equal(afterGapDisappearance.find((item) =>
    item.sourceGapId === historicalGap.id).reconciliationStatus,
  'ABSENT_FROM_LATEST_REPORT_UNRESOLVED');
  assert.deepEqual(engine.state().reconciliationProposalSummary, {
    total: 3,
    latestInReport: 0,
    supersededOrAbsentFromLatestReport: 3,
    supersededByNewGapRevision: 1,
    absentFromLatestReportUnresolved: 2,
    staleSourceSnapshot: 0,
    admitted: 0,
    executed: 0,
    lifecyclePromoted: 0,
  });
  assert.equal(ledger.list().length, 1,
    'proposal intake must not admit a task into the execution ledger');
  assert.equal(executionCalls, 0,
    'proposal intake must not call orchestrator execution or admission methods');
  assert.equal(state.history.length, 1);
  assert.equal(state.history[0].provenance.specificationVersion, spec.specVersion);
  assert.equal(executionCalls, 0);
  assert.equal(ledger.getProjectState().nextDevelopmentObjective.recommendationId,
    state.nextDevelopmentObjective.recommendationId);
  assert.equal(ledger.getProjectState().reconciliationProposalInbox.length, 3);

  const again = engine.refresh();
  assert.equal(again.reconciliationProposalInbox.length, 3,
    'proposal-only inbox must survive canonical refresh');
  assert.equal(again.nextDevelopmentObjective.recommendationId,
    state.nextDevelopmentObjective.recommendationId);
  assert.equal(again.importReconciliation.idempotentReimport, true);
  assert.equal(again.history.length, 1);
  assert.equal(ledger.list().length, 1);
  ledger.close();
  ledger = createPersistentTaskLedger(ledgerPath);
  assert.equal(ledger.getProjectState().nextDevelopmentObjective.recommendationId,
    state.nextDevelopmentObjective.recommendationId);
  assert.equal(ledger.getProjectState().reconciliationProposalInbox.length, 3,
    'proposal-only inbox must survive closing and reopening the persistent ledger');
  assert.equal(ledger.getProjectState().reconciliationProposalInbox[0].status, 'PROPOSAL_ONLY');
  assert.equal(ledger.getProjectState().reconciliationProposalInbox[0].admissionState, 'NOT_ADMITTED');
  assert.equal(ledger.getProjectState().reconciliationProposalInbox[0].executionState, 'NOT_EXECUTED');
  assert.equal(ledger.getProjectState().reconciliationProposalInbox.every((item) =>
    item.latestInReport === false && item.sourceGapPresentInLatestReport === false), true);
  assert.equal(ledger.getProjectState().reconciliationProposalInbox.find((item) =>
    item.proposalDigest === proposalOnly.proposalDigest).reconciliationStatus,
  'SUPERSEDED_BY_NEW_GAP_REVISION');
  assert.equal(ledger.getProjectState().reconciliationProposalInbox.find((item) =>
    item.proposalDigest === nextProposal.proposalDigest).reconciliationStatus,
  'ABSENT_FROM_LATEST_REPORT_UNRESOLVED');
  assert.ok(ledger.getProjectState().history.some((item) =>
    item.event === 'next_development_objective_recalculated'));
  assert.deepEqual(ledger.get('dev008-feature-link').canonicalFeatureIds, ['F-NODE-002']);
  assert.deepEqual(ledger.get('dev008-feature-link').canonicalSubsystemIds, ['GAL-NET']);
  assert.deepEqual(ledger.get('dev008-feature-link').canonicalMilestoneIds, ['GAL-CORE-01']);
  generatedLedger = createPersistentTaskLedger(path.join(temp, 'generated-ledger.json'));
  const admittingOrchestrator = {
    admitObjective(input) {
      const admissionApproval = {
        operatorId: input.approvedBy,
        approvedAt: new Date().toISOString(),
      };
      const dependenciesComplete = input.dependencies.every((id) =>
        generatedLedger.get(id)?.status === 'COMPLETED');
      return generatedLedger.add({
        taskId: input.taskId,
        title: input.objective,
        description: input.objective,
        priority: input.priority,
        dependencies: input.dependencies,
        canonicalFeatureIds: input.canonicalFeatureIds,
        canonicalSubsystemIds: input.canonicalSubsystemIds,
        canonicalMilestoneIds: input.canonicalMilestoneIds,
        canonicalSpecificationVersion: input.canonicalSpecificationVersion,
        featureEvidence: input.featureEvidence,
        allowedFileScope: input.allowedFileScope,
        prohibitedOperations: input.prohibitedOperations,
        acceptanceCriteria: input.acceptanceCriteria,
        requiredTests: input.requiredTests,
        admissionApproval,
        executionProvider: input.executionProvider,
        executionModel: input.executionModel,
        executionContour: input.executionContour,
        status: dependenciesComplete ? 'READY' : 'BLOCKED',
      });
    },
    executeTask() { throw new Error('task generation must not execute workers'); },
    approveIntegration() { throw new Error('task generation must not approve integration'); },
    integrate() { throw new Error('task generation must not integrate'); },
  };
  let policyObservedGlobalFindings = 0;
  let policyCandidateCalls = 0;
  const authorizedEngine = createRoadmapEngine({
    masterSpec: ingestor,
    ledger: generatedLedger,
    orchestrator: admittingOrchestrator,
    analyzer,
    integrationManager: { get: () => null },
    repositoryRoot: root,
    taskGenerationPolicy: ({ canonicalIntegrity }) => {
      policyCandidateCalls += 1;
      policyObservedGlobalFindings = canonicalIntegrity.unresolvedBlockingFindingIds.length;
      if (policyCandidateCalls === 1) return null;
      return {
        approved: true,
        approvedBy: 'test-authorized-task-policy',
        allowedFileScope: ['agents/engineering/roadmapEngine.js'],
        acceptanceCriteria: ['The scoped canonical task is admitted with its source evidence.'],
        requiredTests: ['node tests/engineering-master-plan-integration.js'],
      };
    },
  });
  const admitted = await authorizedEngine.generateNextTask();
  assert.ok(policyObservedGlobalFindings > 0,
    'global findings remain visible to the task policy without becoming per-task blocker IDs');
  assert.ok(policyCandidateCalls > 1,
    'policy-denied candidates are skipped so a later explicitly authorized candidate can be admitted');
  assert.equal(admitted.status, 'ADMITTED');
  assert.equal(generatedLedger.get(admitted.taskId).status, 'READY');
  assert.equal(generatedLedger.get(admitted.taskId).canonicalSpecificationVersion, spec.specVersion);
  assert.equal(generatedLedger.get(admitted.taskId).featureEvidence[0].kind, 'canonical_roadmap_source');
  const nextAdmitted = await authorizedEngine.generateNextTask();
  assert.equal(nextAdmitted.status, 'ADMITTED');
  assert.notEqual(nextAdmitted.taskId, admitted.taskId);
  assert.equal(generatedLedger.list().length, 2,
    'each control-plane cycle admits one next stable plan ID rather than duplicating an existing task');
  console.log('PASS R1 canonical import, fail-closed milestones, deterministic history, and durable state');
  } finally {
    if (generatedLedger) generatedLedger.close();
    if (ledger) ledger.close();
    fs.rmSync(temp, { recursive: true, force: true });
  }
}

main().catch((error) => {
  console.error(error.stack || error.message);
  process.exitCode = 1;
});

'use strict';

const assert = require('node:assert/strict');
const { createControlPlaneReconciler, reconcileArchitecture, scanStructuredEvidenceArtifacts,
  validateEvidenceCandidate, migrateEvidenceCandidates, validateSourceReferences,
  createTrustedCiEvidenceVerifier, createPublicGitHubActionsVerifier } =
  require('../agents/engineering/controlPlaneReconciler');
const fs = require('node:fs');
const os = require('node:os');
const { createMasterSpecIngestor, parseCatalogDependencies, parseDependencyGraph } =
  require('../agents/engineering/masterSpecIngestor');
const path = require('node:path');


const phraseParserRows = [
  { id: 'GAL-CORE', subsystem: 'Galaxy Core & Simulation' },
  { id: 'AI-INTEL', subsystem: 'AI Intelligence & Memory' },
  { id: 'AI-PROVIDER', subsystem: 'AI Provider & Model Management' },
  { id: 'AGENT-CIV', subsystem: 'Agent Civilization' },
  { id: 'AGENT-FACTORY', subsystem: 'Agent Development & Evolution Factory' },
  { id: 'UNIVERSE', subsystem: 'Universe & World Simulation' },
  { id: 'PRODUCT-FACTORY', subsystem: 'Product & Service Factory' },
  { id: 'ECON', subsystem: 'Business & Economic Civilization' },
  { id: 'GAL-NET', subsystem: 'Galaxy Network' },
  { id: 'HUMAN-AI', subsystem: 'Human–AI Ecosystem' },
  { id: 'TECH-INTEL', subsystem: 'Technology Intelligence & Integration Factory' },
  { id: 'SELF-DEV', subsystem: 'Autonomous Self-Development System' },
  { id: 'PLATFORM', subsystem: 'Platform & Developer Ecosystem' },
  { id: 'SHARED-INFRA', subsystem: 'Shared Infrastructure, Security & Scaling' },
];
const parsedCatalogPhraseList = parseCatalogDependencies(
  'Shared infrastructure, platform runtime.', 'GAL-CORE', phraseParserRows,
  { document: 'docs/SUBSYSTEM_CATALOG.md', line: 7, digest: 'c'.repeat(64) });
assert.deepEqual(parsedCatalogPhraseList.dependencies, ['PLATFORM', 'SHARED-INFRA']);
assert.equal(parsedCatalogPhraseList.unresolved.length, 0);
const parsedCatalogAndList = parseCatalogDependencies(
  'Core, providers, agent civilization.', 'GAME-FACTORY', phraseParserRows,
  { document: 'docs/SUBSYSTEM_CATALOG.md', line: 8, digest: 'c'.repeat(64) });
assert.deepEqual(parsedCatalogAndList.dependencies, ['AGENT-CIV', 'AI-PROVIDER', 'GAL-CORE']);
const parsedCatalogExplicitIds = parseCatalogDependencies(
  'Requires GAL-CORE and GAL-NET.', 'SWARM', phraseParserRows,
  { document: 'docs/SUBSYSTEM_CATALOG.md', line: 9, digest: 'c'.repeat(64) });
assert.deepEqual(parsedCatalogExplicitIds.dependencies, ['GAL-CORE', 'GAL-NET']);
assert.equal(parsedCatalogExplicitIds.unresolved.length, 0);
const parsedCatalogNegative = parseCatalogDependencies(
  'Shared security/key-management service, platform/network resources; no Kernel dependency.',
  'GAL-NET', phraseParserRows,
  { document: 'docs/SUBSYSTEM_CATALOG.md', line: 10, digest: 'c'.repeat(64) });
assert.deepEqual(parsedCatalogNegative.dependencies, ['PLATFORM', 'SHARED-INFRA']);
assert.ok(parsedCatalogNegative.negativeDeclarations.some((item) =>
  item.subsystemId === 'GAL-CORE'));

for (const negativeText of [
  'no dependency on Kernel',
  'no Kernel dependency',
  'does not depend on Kernel',
  'is not dependent on Kernel',
  'independent of Kernel',
]) {
  const parsed = parseCatalogDependencies(negativeText, 'GAL-NET', phraseParserRows,
    { document: 'docs/SUBSYSTEM_CATALOG.md', line: 11, digest: 'c'.repeat(64) });
  assert.deepEqual(parsed.dependencies, [], negativeText);
  assert.ok(parsed.negativeDeclarations.some((item) =>
    item.subsystemId === 'GAL-CORE'), negativeText);
}
const positiveKernelDependency = parseCatalogDependencies(
  'Kernel and platform runtime.', 'GAL-NET', phraseParserRows,
  { document: 'docs/SUBSYSTEM_CATALOG.md', line: 12, digest: 'c'.repeat(64) });
assert.deepEqual(positiveKernelDependency.dependencies, ['GAL-CORE', 'PLATFORM']);



const dependencyGraphSourceRef = {
  document: 'docs/DEPENDENCY_GRAPH.md',
  digest: 'd'.repeat(64),
};
const typedDependencyGraph = parseDependencyGraph([
  '## Whole-ecosystem dependency graph',
  'DEPENDS_ON: GAL-CORE -> AI-INTEL',
  'DEPENDENT_OF: GAL-NET -> SHARED-INFRA',
  'OWNS: SHARED-INFRA -> GAL-NET',
  '  ├── GAL-CORE (visual hierarchy only)',
].join('\n'), ['GAL-CORE', 'AI-INTEL', 'GAL-NET', 'SHARED-INFRA'],
dependencyGraphSourceRef);
assert.deepEqual(typedDependencyGraph.edges.map((edge) => ({
  prerequisiteId: edge.prerequisiteId,
  dependentId: edge.dependentId,
  relationshipType: edge.relationshipType,
})), [
  { prerequisiteId: 'AI-INTEL', dependentId: 'GAL-CORE', relationshipType: 'DEPENDS_ON' },
  { prerequisiteId: 'GAL-NET', dependentId: 'SHARED-INFRA', relationshipType: 'DEPENDENT_OF' },
]);
assert.deepEqual(typedDependencyGraph.entries,
  ['AI-INTEL', 'GAL-CORE', 'GAL-NET', 'SHARED-INFRA']);
assert.equal(typedDependencyGraph.visualDeclarations.length, 1);
assert.equal(typedDependencyGraph.visualDeclarations[0].subsystemId, 'GAL-CORE');
assert.ok(typedDependencyGraph.visualDeclarations.every((item) =>
  item.classification === 'VISUAL_NODE_ONLY_NOT_A_TYPED_DEPENDENCY_EDGE' &&
  Number.isSafeInteger(item.line) && item.sourceRef.document === 'docs/DEPENDENCY_GRAPH.md'));
assert.equal(typedDependencyGraph.edges.length, 2,
  'visual nodes must never be promoted to typed dependency edges');
const unknownTypedGraph = parseDependencyGraph([
  '## Whole-ecosystem dependency graph',
  'DEPENDS_ON: GAL-CORE -> UNKNOWN-SUBSYSTEM',
].join('\n'), ['GAL-CORE', 'AI-INTEL'], dependencyGraphSourceRef);
assert.ok(unknownTypedGraph.findings.some((item) =>
  item.id.startsWith('dependency.graph_unknown_subsystem')));
assert.equal(unknownTypedGraph.edges.length, 0);
const malformedTypedGraph = parseDependencyGraph([
  '## Whole-ecosystem dependency graph',
  'DEPENDS_ON: GAL-CORE => AI-INTEL',
].join('\n'), ['GAL-CORE', 'AI-INTEL'], dependencyGraphSourceRef);
assert.ok(malformedTypedGraph.findings.some((item) =>
  item.id.startsWith('dependency.graph_malformed_declaration')));
const ambiguousTypedGraph = parseDependencyGraph([
  '## Whole-ecosystem dependency graph',
  '  ├── GAL-CORE (visual hierarchy only)',
].join('\n'), ['GAL-CORE', 'AI-INTEL'], dependencyGraphSourceRef);
assert.ok(ambiguousTypedGraph.findings.some((item) =>
  item.id.startsWith('dependency.graph_ambiguous_declaration')));
const cyclicTypedGraph = parseDependencyGraph([
  '## Whole-ecosystem dependency graph',
  'DEPENDS_ON: GAL-CORE -> AI-INTEL',
  'DEPENDS_ON: AI-INTEL -> GAL-CORE',
].join('\n'), ['GAL-CORE', 'AI-INTEL'], dependencyGraphSourceRef);
assert.ok(cyclicTypedGraph.findings.some((item) =>
  item.id.startsWith('dependency.graph_cycle')));
const missingTypedGraph = parseDependencyGraph(
  '## Not the canonical graph section\nDEPENDS_ON: GAL-CORE -> AI-INTEL',
  ['GAL-CORE', 'AI-INTEL'], dependencyGraphSourceRef);
assert.ok(missingTypedGraph.findings.some((item) =>
  item.id === 'dependency.graph_section_missing'));

const architecture = {
  features: [
    {
      id: 'F-CORE-001',
      subsystemIds: ['GAL-CORE'],
      lifecycleState: 'VERIFIED_BOUNDED',
      traceability: {
        mappingStatus: 'MISSING_SPECIFICATION',
        registry: { document: 'docs/FEATURE_REGISTRY.md', line: 9, digest: 'a'.repeat(64) },
        subsystemSpecifications: [],
        subsystemSectionCandidates: [{
          subsystemId: 'GAL-CORE',
          document: 'docs/SUBSYSTEM_SPECIFICATIONS.md',
          line: 12,
          heading: '`GAL-CORE` — Galaxy Core & Simulation',
          digest: 'b'.repeat(64),
          candidateClass: 'SUBSYSTEM_SECTION_ONLY_NOT_FEATURE_CONTRACT',
        }],
      },
      implementationEvidence: {
        state: 'NOT_ESTABLISHED',
        reason: 'No feature-scoped evidence.',
        reportedSubsystemStatus: [{
          status: 'PARTIAL',
          reportedEvidence: 'Subsystem-level implementation report.',
          exitEvidence: 'Feature-scoped tests remain required.',
          sourceRef: {
            document: 'docs/IMPLEMENTATION_STATUS.md',
            line: 32,
            digest: 'e'.repeat(64),
          },
          evidenceClass: 'canonical_documentary_status_claim_not_direct_feature_verification',
        }],
      },
    },
    {
      id: 'F-NET-001',
      subsystemIds: ['GAL-NET'],
      lifecycleState: 'SPECIFIED',
      traceability: {
        mappingStatus: 'EXACT_FEATURE_CONTRACT',
        registry: { document: 'docs/FEATURE_REGISTRY.md', line: 45, digest: 'a'.repeat(64) },
        subsystemSpecifications: [
          { document: 'docs/SUBSYSTEM_SPECIFICATIONS.md', line: 210, digest: 'b'.repeat(64) },
        ],
      },
      implementationEvidence: { state: 'ESTABLISHED' },
    },
  ],
  subsystems: [
    {
      id: 'GAL-CORE',
      name: 'Galaxy Core',
      owner: 'SimulationKernel owns WorldState; Persistence owns Kernel artifacts.',
      sourceRef: { document: 'docs/SUBSYSTEM_CATALOG.md', line: 10, digest: 'c'.repeat(64) },
      dependencies: ['SHARED-INFRA'],
      catalogDerivedDependencies: ['SHARED-INFRA'],
      dependencyEvidence: {
        document: 'docs/DEPENDENCY_GRAPH.md',
        digest: 'c'.repeat(64),
        graphEntryPresent: true,
        graphDependencies: ['SHARED-INFRA'],
        catalogDeclaredDependencies: ['SHARED-INFRA'],
      },
      unresolvedCatalogDependencies: [],
    },
    {
      id: 'GAL-NET',
      name: 'Galaxy Network',
      owner: 'GAL-NET is authoritative for node identity records and lifecycle decisions.',
      specificationText: 'GAL-NET is authoritative for node identity records and lifecycle decisions.',
      sourceRef: { document: 'docs/SUBSYSTEM_CATALOG.md', line: 20, digest: 'c'.repeat(64) },
      dependencies: [],
      catalogDerivedDependencies: ['SHARED-INFRA'],
      dependencyEvidence: {
        document: 'docs/DEPENDENCY_GRAPH.md',
        digest: 'c'.repeat(64),
        graphEntryPresent: true,
        graphDependencies: [],
        catalogDeclaredDependencies: ['SHARED-INFRA'],
      },
      catalogDependencyNegations: [{
        subsystemId: 'GAL-CORE',
        declaration: 'No dependency on GAL-CORE',
      }],
      unresolvedCatalogDependencies: [{ raw: 'shared infrastructure mention' }],
    },
    {
      id: 'SHARED-INFRA',
      name: 'Shared Infrastructure',
      owner: 'SHARED-INFRA operates key custody and is not an identity authority; it does not own GAL-NET identity records.',
      specificationText: 'SHARED-INFRA operates key custody and is not an identity authority; it does not own GAL-NET identity records.',
      sourceRef: { document: 'docs/SUBSYSTEM_CATALOG.md', line: 27, digest: 'c'.repeat(64) },
      dependencies: [],
      catalogDerivedDependencies: [],
      dependencyEvidence: {
        document: 'docs/DEPENDENCY_GRAPH.md',
        digest: 'c'.repeat(64),
        graphEntryPresent: true,
        graphDependencies: [],
        catalogDeclaredDependencies: [],
      },
      unresolvedCatalogDependencies: [],
    },
  ],
  domainRegister: [
    { id: 'GAL-CORE', domainName: 'Galaxy Core', normativeArchitecture: 'Kernel', sourceRef: { document: 'docs/GLOBAL_MASTER_PLAN.md', line: 40, digest: 'f'.repeat(64) } },
    { id: 'GAL-NET', domainName: 'Galaxy Network', normativeArchitecture: 'Network', sourceRef: { document: 'docs/GLOBAL_MASTER_PLAN.md', line: 41, digest: 'f'.repeat(64) } },
    { id: 'SHARED-INFRA', domainName: 'Shared Infrastructure', normativeArchitecture: 'Infrastructure', sourceRef: { document: 'docs/GLOBAL_MASTER_PLAN.md', line: 42, digest: 'f'.repeat(64) } },
  ],
  externalExtensions: [],
  domainRegisterIntegrity: {
    declaredDomainCount: 18,
    duplicateDomainIds: [],
    malformedRowCount: 0,
    sourceRef: { document: 'docs/GLOBAL_MASTER_PLAN.md', digest: 'f'.repeat(64) },
  },
  roadmapProgramMilestones: [
    {
      id: 'DEV-008',
      objective: 'Control Plane traceability',
      prerequisites: '',
      deliverables: 'Reconciliation records',
      acceptanceCriteria: 'Source-linked evidence',
      blockers: 'Independent review',
      next: 'Continue ingestion',
      sourceRef: { document: 'docs/DEVELOPMENT_ROADMAP.md', line: 80, digest: 'd'.repeat(64) },
    },
    {
      id: 'DEV-009',
      objective: 'Execution layer',
      prerequisites: 'DEV-010',
      deliverables: 'Executor',
      acceptanceCriteria: 'Governed acceptance',
      blockers: 'DEV-008 acceptance',
      next: 'Blocked',
      sourceRef: { document: 'docs/DEVELOPMENT_ROADMAP.md', line: 90, digest: 'd'.repeat(64) },
    },
    {
      id: 'DEV-010',
      objective: 'Autonomous loop',
      prerequisites: 'DEV-009',
      deliverables: 'Autonomous loop',
      acceptanceCriteria: 'Governed acceptance',
      blockers: 'DEV-009 acceptance',
      next: 'Blocked',
      sourceRef: { document: 'docs/DEVELOPMENT_ROADMAP.md', line: 100, digest: 'd'.repeat(64) },
    },
  ],
  roadmapMilestoneReconciliation: [
    {
      milestoneId: 'DEV-008',
      acceptanceMatrixPresent: true,
      acceptanceMatrixRef: { document: 'docs/ACCEPTANCE_MATRIX.md', line: 44, digest: 'e'.repeat(64) },
      matrixParseState: null,
      reconciliation: 'RECONCILED',
    },
    {
      milestoneId: 'DEV-009',
      acceptanceMatrixPresent: false,
      acceptanceMatrixRef: null,
      matrixParseState: null,
      reconciliation: 'MISSING_ACCEPTANCE_MATRIX_ENTRY',
    },
    {
      milestoneId: 'DEV-010',
      acceptanceMatrixPresent: true,
      acceptanceMatrixRef: { document: 'docs/ACCEPTANCE_MATRIX.md', line: 66, digest: 'e'.repeat(64) },
      matrixParseState: null,
      reconciliation: 'RECONCILED',
    },
  ],
  milestones: [
    {
      id: 'DEV-008',
      prerequisites: '',
      sourceRef: { document: 'docs/ACCEPTANCE_MATRIX.md', line: 44, digest: 'e'.repeat(64) },
    },
    {
      id: 'DEV-010',
      prerequisites: 'DEV-008',
      sourceRef: { document: 'docs/ACCEPTANCE_MATRIX.md', line: 66, digest: 'e'.repeat(64) },
    },
  ],
  interactions: [
    {
      producer: 'GAL-CORE SimulationKernel',
      consumer: 'GAL-NET Galaxy Network',
      contract: 'Committed event transport proposal',
      authorityRule: 'GAL-NET remains independent of Kernel.',
      endpointSubsystemIds: ['GAL-CORE', 'GAL-NET'],
      sourceRef: { document: 'docs/INTERACTION_AND_INTEGRATION_MAP.md', line: 12, digest: '9'.repeat(64) },
    },
    {
      producer: 'Named external integration',
      consumer: 'Platform',
      contract: 'Name-only endpoint fixture',
      authorityRule: 'No inferred subsystem identity.',
      endpointSubsystemIds: [],
      sourceRef: { document: 'docs/INTERACTION_AND_INTEGRATION_MAP.md', line: 13, digest: '9'.repeat(64) },
    },
    {
      producer: 'GAL-CORE',
      consumer: 'Unknown subsystem',
      contract: 'Unknown endpoint fixture',
      authorityRule: 'Unknown IDs remain gaps.',
      endpointSubsystemIds: ['GAL-CORE', 'UNKNOWN-SUBSYSTEM'],
      sourceRef: { document: 'docs/INTERACTION_AND_INTEGRATION_MAP.md', line: 14, digest: '9'.repeat(64) },
    },
    {
      producer: 'GAL-CORE',
      consumer: 'Platform',
      contract: 'Partial endpoint fixture',
      authorityRule: 'One endpoint remains unbound.',
      endpointSubsystemIds: ['GAL-CORE'],
      sourceRef: { document: 'docs/INTERACTION_AND_INTEGRATION_MAP.md', line: 15, digest: '9'.repeat(64) },
    },
    {
      producer: 'GAL-CORE',
      consumer: 'GAL-NET',
      contract: '',
      authorityRule: '',
      endpointSubsystemIds: ['GAL-CORE', 'GAL-NET'],
      sourceRef: { document: 'docs/INTERACTION_AND_INTEGRATION_MAP.md', line: 16, digest: '9'.repeat(64) },
    },
  ],
  wholeEcosystemWorkstreams: [
    {
      subsystemId: 'GAL-CORE',
      objective: 'Kernel integration',
      dependencyAnchor: 'GAL-NET',
      statusText: 'IN_PROGRESS',
      sourceRef: { document: 'docs/DEVELOPMENT_ROADMAP.md', line: 22, digest: 'd'.repeat(64) },
    },
    {
      subsystemId: 'GAL-NET',
      objective: 'Network dependency',
      dependencyAnchor: 'GAL-CORE',
      statusText: 'PROPOSED',
      sourceRef: { document: 'docs/DEVELOPMENT_ROADMAP.md', line: 23, digest: 'd'.repeat(64) },
    },
    {
      subsystemId: 'UNKNOWN-SUBSYSTEM',
      objective: 'Unknown workstream',
      dependencyAnchor: 'UNKNOWN-ID',
      statusText: 'UNRESOLVED',
      sourceRef: { document: 'docs/DEVELOPMENT_ROADMAP.md', line: 23, digest: 'd'.repeat(64) },
    },
  ],
  findings: [{
    id: 'dependency.graph_cycle.line-8',
    severity: 'blocking_for_dependency_integrity',
    status: 'unresolved',
    conclusion: 'Cycle detected.',
    evidence: [{ document: 'docs/DEPENDENCY_GRAPH.md', line: 8, digest: 'c'.repeat(64) }],
  }],
};

const dependencyParserRows = [
  { id: 'GAL-CORE', subsystem: 'Galaxy Core' },
  { id: 'GAL-NET', subsystem: 'Galaxy Network' },
  { id: 'SHARED-INFRA', subsystem: 'Shared Infrastructure' },
];
const negatedExplicitDependency = parseCatalogDependencies(
  'No dependency on GAL-CORE; SHARED-INFRA',
  'GAL-NET',
  dependencyParserRows,
  { document: 'docs/SUBSYSTEM_CATALOG.md', line: 20, digest: 'c'.repeat(64) },
);
assert.deepEqual(negatedExplicitDependency.dependencies, ['SHARED-INFRA'],
  'explicit subsystem IDs inside negative dependency declarations must not become positive edges');
assert.deepEqual(negatedExplicitDependency.negativeDeclarations, [{
  subsystemId: 'GAL-CORE',
  declaration: 'No dependency on GAL-CORE',
}]);
assert.deepEqual(negatedExplicitDependency.unresolved, [],
  'recognized negative and positive declarations must not be downgraded to unresolved text');
const negativeOnlyDependency = parseCatalogDependencies(
  'No dependency on GAL-CORE',
  'GAL-NET',
  dependencyParserRows,
  { document: 'docs/SUBSYSTEM_CATALOG.md', line: 20, digest: 'c'.repeat(64) },
);
assert.deepEqual(negativeOnlyDependency.dependencies, [],
  'negative-only declarations must produce no dependency edges');
assert.deepEqual(negativeOnlyDependency.negativeDeclarations.map((item) => item.subsystemId),
  ['GAL-CORE']);
for (const declaration of [
  'No dependence on GAL-CORE',
  'does not depend on GAL-CORE',
  "doesn't depend upon GAL-CORE",
  'not dependent on GAL-CORE',
  'independent from GAL-CORE',
  'no Kernel dependency',
]) {
  const parsed = parseCatalogDependencies(declaration, 'GAL-NET', dependencyParserRows,
    { document: 'docs/SUBSYSTEM_CATALOG.md', line: 20, digest: 'c'.repeat(64) });
  assert.deepEqual(parsed.dependencies, [],
    `negative dependency declaration must not produce a positive edge: ${declaration}`);
  assert.ok(parsed.negativeDeclarations.some((item) => item.subsystemId === 'GAL-CORE'),
    `negative dependency declaration must be retained: ${declaration}`);
  assert.deepEqual(parsed.unresolved, [],
    `recognized negative dependency declaration must not remain unresolved: ${declaration}`);
}

const metadata = {
  specVersion: 'd'.repeat(64),
  sourceDocuments: {
    'docs/FEATURE_REGISTRY.md': 'a'.repeat(64),
    'docs/SUBSYSTEM_SPECIFICATIONS.md': 'b'.repeat(64),
    'docs/DEPENDENCY_GRAPH.md': 'c'.repeat(64),
  },
};

const first = reconcileArchitecture(architecture, metadata);
const second = reconcileArchitecture(architecture, metadata);
assert.deepEqual(first, second, 'reconciliation is deterministic');
assert.ok(first.taskProposals.every((item) =>
  item.remediation && typeof item.remediation.workType === 'string' &&
  typeof item.remediation.action === 'string' &&
  Array.isArray(item.remediation.requiredEvidence) &&
  typeof item.remediation.completionCondition === 'string'));
assert.ok(first.taskProposals.every((item) =>
  item.status === 'PROPOSAL_ONLY' && item.admissionState === 'NOT_ADMITTED' &&
  item.executionState === 'NOT_EXECUTED' && item.lifecyclePromotion === false));
assert.ok(first.taskProposals.every((item) =>
  ['EXACT_CANONICAL_ROADMAP_LINK', 'CANONICAL_TARGET_WITHOUT_WORKSTREAM',
    'NO_EXACT_CANONICAL_ROADMAP_TARGET'].includes(item.roadmapTrace.status) &&
  item.roadmapTrace.inferencePolicy ===
    'EXACT_CANONICAL_IDS_ONLY_NO_DESCRIPTIVE_TEXT_EDGE_INFERENCE' &&
  /^[a-f0-9]{64}$/.test(item.roadmapTrace.traceDigest)),
'Every proposal must carry a deterministic, policy-bounded roadmap trace.');
assert.equal(first.summary.taskProposalRoadmapLinkedCount +
  first.summary.taskProposalCanonicalTargetWithoutWorkstreamCount +
  first.summary.taskProposalRoadmapUnlinkedCount, first.taskProposals.length,
'roadmap-link summary must account for every proposal exactly once');
const featureContractProposal = first.taskProposals.find((item) =>
  item.kind === 'FEATURE_CONTRACT_TRACEABILITY' && item.subjectId === 'F-CORE-001');
assert.ok(featureContractProposal);
assert.deepEqual(featureContractProposal.roadmapTrace.subsystemIds, ['GAL-CORE']);
assert.equal(featureContractProposal.roadmapTrace.status, 'EXACT_CANONICAL_ROADMAP_LINK');
assert.ok(featureContractProposal.roadmapTrace.workstreams.some((item) =>
  item.subsystemId === 'GAL-CORE' &&
  item.source.document === 'docs/DEVELOPMENT_ROADMAP.md' &&
  item.source.line === 22));
assert.ok(featureContractProposal.roadmapTrace.subsystemDependencyEdges.some((item) =>
  item.from === 'GAL-CORE' && item.to === 'GAL-NET' &&
  item.source.document === 'docs/DEVELOPMENT_ROADMAP.md'));
assert.ok(featureContractProposal.roadmapTrace.dependencyContracts.some((item) =>
  item.subsystemId === 'GAL-CORE' &&
  item.graphDeclared.includes('SHARED-INFRA') &&
  item.catalogDeclared.includes('SHARED-INFRA') &&
  item.source.digest === 'c'.repeat(64)),
'proposal trace must retain the subsystem dependency graph and catalog source records');
const milestoneProposal = first.taskProposals.find((item) =>
  item.subjectId === 'DEV-009' && item.roadmapTrace.milestoneIds.includes('DEV-009'));
assert.ok(milestoneProposal,
  'milestone-scoped gaps must link to the exact canonical milestone ID');
assert.equal(milestoneProposal.roadmapTrace.status, 'EXACT_CANONICAL_ROADMAP_LINK');
assert.ok(first.taskProposals.every((item) =>
  item.status === 'PROPOSAL_ONLY' && item.admissionState === 'NOT_ADMITTED' &&
  item.executionState === 'NOT_EXECUTED' && item.lifecyclePromotion === false),
'roadmap linking must not admit, execute, or promote a task proposal');
assert.equal(first.summary.featureCount, 2);
assert.equal(first.summary.mappedFeatureCount, 2);
assert.equal(first.summary.unmappedFeatureCount, 0);
assert.equal(first.summary.coreDomainSubsystemCount, 3);
assert.equal(first.summary.expectedDomainCount, 18);
assert.equal(first.summary.externalEconomySubsystemCount, 0);
assert.equal(first.summary.domainCoverageStatus, 'DOMAIN_REGISTER_COUNT_OR_ID_MISMATCH');
assert.equal(first.summary.coreSubsystemsWithoutFeatureMapping, 1);
assert.equal(first.summary.domainRegisterCount, 3);
assert.equal(first.summary.domainIdsWithoutSubsystemCount, 0);
assert.equal(first.summary.domainNameMismatchCount, 0);
assert.equal(first.summary.domainNameMissingCount, 0);
assert.ok(first.domainCoverage.domains.every((item) => item.nameStatus === 'EXACT_NAME_MATCH'));
const renamedDomain = JSON.parse(JSON.stringify(architecture));
renamedDomain.subsystems.find((item) => item.id === 'GAL-NET').name = 'Galaxy Mesh';
const renamedResult = reconcileArchitecture(renamedDomain, metadata);
assert.equal(renamedResult.summary.domainNameMismatchCount, 1);
assert.equal(renamedResult.summary.domainNameMissingCount, 0);
assert.ok(renamedResult.gaps.some((item) =>
  item.kind === 'GLOBAL_DOMAIN_NAME_SUBSYSTEM_MISMATCH' && item.subjectId === 'GAL-NET'));
assert.equal(renamedResult.domainCoverage.domains.find((item) =>
  item.domainId === 'GAL-NET').nameStatus, 'NAME_MISMATCH');
const renamedDomainIdArchitecture = JSON.parse(JSON.stringify(architecture));
renamedDomainIdArchitecture.domainRegisterIntegrity.declaredDomainCount = 3;
renamedDomainIdArchitecture.domainRegister.find((item) => item.id === 'GAL-NET').id =
  'GAL-NET-RENAMED';
const renamedDomainIdReport = reconcileArchitecture(renamedDomainIdArchitecture, metadata);
assert.equal(renamedDomainIdReport.summary.domainIdsWithoutSubsystemCount, 1);
assert.equal(renamedDomainIdReport.summary.subsystemsWithoutDomainCount, 1);
assert.ok(renamedDomainIdReport.gaps.some((item) =>
  item.kind === 'GLOBAL_DOMAIN_WITHOUT_SUBSYSTEM' && item.subjectId === 'GAL-NET-RENAMED'));
assert.ok(renamedDomainIdReport.gaps.some((item) =>
  item.kind === 'SUBSYSTEM_WITHOUT_GLOBAL_DOMAIN' && item.subjectId === 'GAL-NET'));
assert.equal(first.summary.subsystemsWithoutDomainCount, 0);
assert.equal(first.domainCoverage.domains.length, 3);
assert.equal(first.domainCoverage.domains.find((item) =>
  item.domainId === 'GAL-CORE').status, 'MAPPED_BY_EXACT_ID');
assert.equal(first.summary.domainNameMismatchCount, 0);
assert.equal(first.summary.domainNameMissingCount, 0);
assert.equal(first.domainCoverage.domains.find((item) =>
  item.domainId === 'GAL-CORE').nameStatus, 'EXACT_NAME_MATCH');
const nameMismatchArchitecture = JSON.parse(JSON.stringify(architecture));
nameMismatchArchitecture.domainRegisterIntegrity.declaredDomainCount = 3;
nameMismatchArchitecture.subsystems.find((item) => item.id === 'GAL-NET').name = 'Galaxy Mesh';
const nameMismatchReport = reconcileArchitecture(nameMismatchArchitecture, metadata);
assert.equal(nameMismatchReport.summary.domainNameMismatchCount, 1);
assert.equal(nameMismatchReport.domainCoverage.domains.find((item) =>
  item.domainId === 'GAL-NET').nameStatus, 'NAME_MISMATCH');
assert.equal(nameMismatchReport.summary.domainCoverageStatus, 'CORE_DOMAIN_NAME_MAPPING_INCOMPLETE');
assert.ok(nameMismatchReport.gaps.some((item) =>
  item.kind === 'GLOBAL_DOMAIN_NAME_SUBSYSTEM_MISMATCH' && item.subjectId === 'GAL-NET'));

assert.ok(first.gaps.some((item) => item.kind === 'GLOBAL_MASTER_PLAN_DOMAIN_COUNT_MISMATCH'));
assert.ok(first.gaps.some((item) =>
  item.kind === 'SUBSYSTEM_WITHOUT_FEATURE_MAPPING' && item.subjectId === 'SHARED-INFRA'));
assert.equal(first.summary.exactFeatureContractCount, 1);
assert.equal(first.summary.missingFeatureSpecificationReferenceCount, 1);
assert.equal(first.summary.featureContractCoverageStatus, 'FEATURE_CONTRACT_TRACEABILITY_INCOMPLETE');
assert.deepEqual(first.featureContractCoverage.exactFeatureContractIds, ['F-NET-001']);
assert.deepEqual(first.featureContractCoverage.missingSpecificationIds, ['F-CORE-001']);
assert.equal(first.featureContractCoverage.totalFeatureCount, 2);
assert.equal(first.summary.subsystemSectionCandidateFeatureCount, 1);
assert.equal(first.features.find((item) => item.featureId === 'F-CORE-001')
  .subsystemSectionCandidates[0].candidateClass, 'SUBSYSTEM_SECTION_ONLY_NOT_FEATURE_CONTRACT');
assert.equal(first.features.find((item) => item.featureId === 'F-CORE-001').mappingStatus,
  'MISSING_SPECIFICATION', 'section candidates must not promote exact feature-contract mapping');
assert.equal(first.summary.implementationEvidenceEstablishedCount, 1);
assert.equal(first.summary.subsystemStatusCandidateCount, 1);
assert.equal(first.features.find((item) => item.featureId === 'F-CORE-001')
  .implementationEvidenceState, 'NOT_ESTABLISHED',
'subsystem-level status must not promote feature-level evidence');
assert.equal(first.features.find((item) => item.featureId === 'F-CORE-001')
  .subsystemStatusCandidates[0].featureBinding, 'NOT_ESTABLISHED');
assert.equal(first.summary.subsystemCount, 3);
assert.deepEqual(first.canonicalIntegrity, {},
  'fixture reports without ingestor integrity metadata must expose an empty canonical integrity object');
assert.equal(first.canonicalImportIntegrity, null);
assert.equal(first.summary.canonicalImportCompleteSourceSet, null);
assert.deepEqual(first.historicalReconciliation, { unresolvedCount: 0, unresolvedItems: [] });
assert.deepEqual(first.lifecycleDefinitions, []);
assert.deepEqual(first.implementationStatusClaims, []);
assert.deepEqual(first.implementationStatusReconciliation, []);
assert.equal(first.summary.unresolvedHistoricalItemCount, 0);
assert.equal(first.summary.lifecycleDefinitionCount, 0);
assert.equal(first.summary.implementationStatusClaimCount, 0);
assert.equal(first.summary.implementationStatusClaimsExactlyMappedCount, 0);
assert.equal(first.summary.implementationStatusClaimsAmbiguousCount, 0);
assert.equal(first.summary.implementationStatusClaimsUnmappedCount, 0);
const historicalGapArchitecture = structuredClone(architecture);
historicalGapArchitecture.unresolvedHistorical = [{
  line: 42,
  text: 'UNRESOLVED historical implementation claim requires source evidence.',
  sourceRef: {
    document: 'docs/HISTORICAL_SPECIFICATION_RECONCILIATION.md',
    line: 42,
    digest: 'h'.repeat(64),
  },
}];
const historicalGapReport = reconcileArchitecture(historicalGapArchitecture, metadata);
assert.equal(historicalGapReport.summary.unresolvedHistoricalItemCount, 1);
assert.ok(historicalGapReport.gaps.some((item) =>
  item.kind === 'HISTORICAL_SPECIFICATION_UNRESOLVED' &&
  item.id === 'historical-specification-unresolved:42'));
const historicalProposal = historicalGapReport.taskProposals.find((item) =>
  item.kind === 'HISTORICAL_SPECIFICATION_UNRESOLVED');
assert.ok(historicalProposal);
assert.equal(historicalProposal.status, 'PROPOSAL_ONLY');
assert.equal(historicalProposal.admissionState, 'NOT_ADMITTED');
assert.equal(historicalProposal.executionState, 'NOT_EXECUTED');
assert.equal(historicalProposal.lifecyclePromotion, false);
assert.equal(historicalProposal.remediation.workType, 'SOURCE_RECONCILIATION');
assert.ok(historicalProposal.remediation.requiredEvidence.includes('content_digest'));
assert.equal(historicalProposal.sourceGapDigest,
  historicalGapReport.gaps.find((item) =>
    item.kind === 'HISTORICAL_SPECIFICATION_UNRESOLVED').gapDigest);
assert.equal(historicalProposal.proposalDigest.length, 64);
assert.equal(historicalGapReport.summary.blockingGapCount,
  first.summary.blockingGapCount + 1,
  'unresolved historical claims must count as blocking reconciliation gaps');
assert.equal(first.summary.canonicalMissingFeatureCount, 0);
assert.equal(first.summary.subsystemOwnerMissingCount, 0);
assert.equal(first.summary.networkIdentityAuthorityStatus,
  'GAL_NET_AUTHORITY_AND_SHARED_INFRA_CUSTODY_DISTINCT');
assert.equal(first.subsystemOwnership.length, 3);
assert.ok(first.subsystemOwnership.every((item) => item.ownershipStatus === 'OWNER_DECLARED'));
assert.equal(first.summary.interactionCount, 5);
assert.equal(first.summary.interactionsWithExplicitEndpointIds, 2);
assert.equal(first.summary.interactionsWithPartialEndpointIds, 1);
assert.equal(first.summary.interactionsWithUnknownEndpointIds, 1);
assert.equal(first.summary.interactionsWithNameOnlyOrUnresolvedEndpoints, 1);
assert.equal(first.summary.interactionsWithIncompleteEndpointMappings, 2);
assert.equal(first.summary.interactionsWithIncompleteContractMetadata, 1);
assert.equal(first.interactions[0].endpointMappingStatus, 'EXPLICIT_SUBSYSTEM_ENDPOINTS');
assert.deepEqual(first.interactions[0].endpointSubsystemIds, ['GAL-CORE', 'GAL-NET']);
assert.equal(first.interactions[1].endpointMappingStatus, 'NAME_ONLY_OR_UNRESOLVED_ENDPOINTS');
assert.equal(first.interactions[2].endpointMappingStatus, 'UNKNOWN_SUBSYSTEM_ENDPOINTS');
assert.deepEqual(first.interactions[2].unknownEndpointSubsystemIds, ['UNKNOWN-SUBSYSTEM']);
assert.equal(first.interactions[3].endpointMappingStatus, 'PARTIAL_EXPLICIT_SUBSYSTEM_ENDPOINTS');
assert.ok(first.gaps.some((item) =>
  item.kind === 'INTERACTION_UNKNOWN_SUBSYSTEM_ENDPOINT' && item.subjectId === 'GAL-CORE'));
assert.equal(first.gaps.filter((item) =>
  item.kind === 'INTERACTION_ENDPOINT_MAPPING_INCOMPLETE').length, 2);
assert.ok(first.gaps.some((item) =>
  item.kind === 'INTERACTION_ENDPOINT_MAPPING_INCOMPLETE' && item.id.endsWith(':13')));
assert.ok(first.gaps.some((item) =>
  item.kind === 'INTERACTION_ENDPOINT_MAPPING_INCOMPLETE' && item.id.endsWith(':15')));
assert.ok(first.gaps.some((item) =>
  item.kind === 'INTERACTION_CONTRACT_METADATA_INCOMPLETE' && item.id.endsWith(':16')));
assert.equal(first.interactions[4].missingContract, true);
assert.equal(first.interactions[4].missingAuthorityRule, true);
assert.equal(first.summary.roadmapMilestoneCount, 3);
assert.equal(first.summary.roadmapMilestoneReconciledCount, 2);
assert.equal(first.summary.roadmapMilestoneAcceptanceGapCount, 1);
assert.equal(first.summary.roadmapMilestonePrerequisiteMismatchCount, 1);
assert.equal(first.summary.roadmapMilestonePrerequisiteUnresolvedCount, 0);
assert.equal(first.summary.roadmapMilestonePrerequisiteEdgeCount, 2);
assert.equal(first.summary.roadmapMilestonePrerequisiteCycleCount, 1);
assert.equal(first.roadmap.milestonePrerequisiteCycles.length, 1);
assert.ok(first.gaps.some((item) =>
  item.kind === 'ROADMAP_MILESTONE_PREREQUISITE_CYCLE'));
assert.equal(first.roadmap.milestonePrerequisiteReconciliation.find((item) =>
  item.milestoneId === 'DEV-010').status, 'PREREQUISITE_MISMATCH');
assert.ok(first.gaps.some((item) =>
  item.kind === 'ROADMAP_MILESTONE_PREREQUISITE_MISMATCH'));
assert.equal(first.summary.roadmapWorkstreamCount, 3);
assert.equal(first.summary.roadmapWorkstreamsUnknownSubsystemCount, 1);
assert.equal(first.summary.subsystemsWithoutRoadmapWorkstreamCount, 1);
assert.equal(first.summary.roadmapDependencyEdgeCount, 2);
assert.equal(first.summary.roadmapDependencyCycleCount, 1);
assert.equal(first.summary.roadmapDependencyAnchorUnresolvedCount, 1);
assert.equal(first.roadmap.dependencyCycles.length, 1);
assert.ok(first.gaps.some((item) => item.kind === 'ROADMAP_DEPENDENCY_CYCLE'));
assert.ok(first.gaps.some((item) => item.kind === 'ROADMAP_DEPENDENCY_ANCHOR_UNKNOWN_IDENTIFIERS'));
assert.equal(first.summary.roadmapDependencySourceReconciliationCount, 3);
assert.equal(first.summary.roadmapTypedGraphMismatchCount, 2);
assert.equal(first.summary.roadmapCatalogMismatchCount, 2);
assert.equal(first.roadmap.dependencySourceReconciliation.find((item) =>
  item.subsystemId === 'GAL-CORE').status, 'SOURCE_MISMATCH');
assert.equal(first.roadmap.dependencySourceReconciliation.find((item) =>
  item.subsystemId === 'SHARED-INFRA').status, 'MISSING_WORKSTREAM');
assert.ok(first.gaps.some((item) => item.kind === 'ROADMAP_TYPED_GRAPH_MISMATCH'));
assert.ok(first.gaps.some((item) => item.kind === 'ROADMAP_CATALOG_MISMATCH'));
assert.ok(first.gaps.some((item) =>
  item.kind === 'ROADMAP_MILESTONE_ACCEPTANCE_RECONCILIATION' &&
  item.subjectId === 'DEV-009'));
assert.ok(first.gaps.some((item) =>
  item.kind === 'ROADMAP_WORKSTREAM_UNKNOWN_SUBSYSTEM'));
assert.ok(first.gaps.some((item) =>
  item.kind === 'ROADMAP_WORKSTREAM_MISSING' && item.subjectId === 'SHARED-INFRA'));
assert.equal(first.summary.dependencyMismatchCount, 1);
assert.equal(first.summary.catalogNegativeDependencyDeclarationCount, 1);
assert.equal(first.summary.dependencyNegationGraphConflictCount, 0);
const galaxyNetworkDependencyRecord = first.dependencies.find((item) => item.subsystemId === 'GAL-NET');
assert.deepEqual(galaxyNetworkDependencyRecord.catalogNegativeDeclarations, [{
  subsystemId: 'GAL-CORE',
  declaration: 'No dependency on GAL-CORE',
}]);
assert.deepEqual(galaxyNetworkDependencyRecord.negativeGraphConflicts, []);
const contradictoryDependencyArchitecture = structuredClone(architecture);
contradictoryDependencyArchitecture.subsystems
  .find((item) => item.id === 'GAL-CORE').catalogDependencyNegations = [{
    subsystemId: 'SHARED-INFRA',
    declaration: 'No dependency on SHARED-INFRA',
  }];
const contradictoryDependencyReport = reconcileArchitecture(contradictoryDependencyArchitecture, metadata);
assert.equal(contradictoryDependencyReport.summary.dependencyNegationGraphConflictCount, 1);
assert.ok(contradictoryDependencyReport.gaps.some((item) =>
  item.kind === 'DEPENDENCY_NEGATION_GRAPH_CONTRADICTION' &&
  item.subjectId === 'GAL-CORE'));
assert.equal(contradictoryDependencyReport.summary.blockingGapCount,
  first.summary.blockingGapCount + 1,
  'dependency negation contradictions must contribute to blocking gap totals');
assert.ok(first.gaps.some((item) => item.id === 'feature-contract:F-CORE-001'));
assert.ok(first.gaps.some((item) => item.id === 'feature-evidence:F-CORE-001'));
assert.ok(first.gaps.some((item) => item.id === 'dependency-mismatch:GAL-NET'));
assert.ok(first.gaps.some((item) => item.id === 'dependency-unresolved:GAL-NET'));
assert.ok(first.gaps.some((item) => item.id === 'canonical-finding:dependency.graph_cycle.line-8'));
assert.equal(first.authorityBoundary.canonicalContractsWereNotCreatedOrModified, true);
assert.equal(first.authorityBoundary.lifecycleStatesWereNotAdvanced, true);
assert.equal(first.authorityBoundary.tasksWereNotAdmittedOrExecuted, true);
assert.equal(first.authorityBoundary.simulationKernelWorldStateWasNotAccessed, true);
assert.equal(first.authorityBoundary.galaxyNetworkRemainsIndependent, true);
assert.match(first.reconciliationDigest, /^[a-f0-9]{64}$/);

const original = JSON.stringify(architecture);
first.features[0].subsystemIds.push('MUTATION');
assert.equal(JSON.stringify(architecture), original,
  'mutating a returned report must not mutate canonical input');

let ingestCount = 0;
const reconciler = createControlPlaneReconciler({
  masterSpec: {
    ingest() {
      ingestCount += 1;
      return { canonicalArchitecture: architecture, ...metadata };
    },
  },
});
assert.deepEqual(reconciler.reconcile(), reconcileArchitecture(architecture, metadata));
let bridgedReportDigest = null;
const reconcileIntoRoadmap = reconciler.reconcileIntoRoadmap;
const bridged = reconcileIntoRoadmap({
  ingestReconciliationProposals(report) {
    bridgedReportDigest = report.reconciliationDigest;
    return {
      status: 'INGESTED_PROPOSAL_ONLY',
      received: report.taskProposals.length,
      inserted: report.taskProposals.length,
      admissionState: 'NOT_ADMITTED',
      executionState: 'NOT_EXECUTED',
      lifecyclePromotion: false,
    };
  },
});
assert.equal(bridged.status, 'RECONCILED_AND_INGESTED_PROPOSAL_ONLY');
assert.equal(bridgedReportDigest, bridged.report.reconciliationDigest);
assert.equal(bridged.intake.status, 'INGESTED_PROPOSAL_ONLY');
assert.equal(bridged.admissionState, 'NOT_ADMITTED');
assert.equal(bridged.executionState, 'NOT_EXECUTED');
assert.equal(bridged.lifecyclePromotion, false);
assert.throws(() => reconciler.reconcileIntoRoadmap({}),
  (error) => error.code === 'control_plane.roadmap_intake_unavailable');
assert.equal(ingestCount, 2);

assert.throws(() => createControlPlaneReconciler({}), /masterSpec\.ingest is required/);
assert.throws(() => reconcileArchitecture(null), /canonical architecture object is required/);
assert.throws(() => createControlPlaneReconciler({
  masterSpec: { ingest: () => ({ canonicalArchitecture: architecture,
    canonicalImportIntegrity: { completeSourceSet: false },
    missingCanonicalDocuments: ['docs/FEATURE_REGISTRY.md'] }) },
}).reconcile(), (error) => error.code === 'control_plane.incomplete_source_set');


const realMasterSpec = createMasterSpecIngestor(path.resolve(__dirname, '..'));
const realReconciler = createControlPlaneReconciler({ masterSpec: realMasterSpec });
const realReport = realReconciler.reconcile();
const repeatedRealReport = realReconciler.reconcile();
assert.deepEqual(repeatedRealReport, realReport,
  'repeated canonical imports produce byte-for-byte equivalent reconciliation structures');
assert.equal(repeatedRealReport.reconciliationDigest, realReport.reconciliationDigest,
  'reconciliation digest remains stable across repeated imports');
assert.deepEqual(repeatedRealReport.sourceDocuments, realReport.sourceDocuments,
  'canonical source digests remain stable across repeated imports');
assert.equal(realReport.featureContractCoverage.totalFeatureCount, 73);
assert.equal(realReport.summary.exactFeatureContractCount,
  realReport.featureContractCoverage.exactFeatureContractIds.length);
assert.equal(realReport.summary.missingFeatureSpecificationReferenceCount,
  realReport.featureContractCoverage.missingSpecificationIds.length);
assert.equal(realReport.summary.featureContractCoverageStatus,
  realReport.featureContractCoverage.status);
assert.equal(new Set([
  ...realReport.featureContractCoverage.exactFeatureContractIds,
  ...realReport.featureContractCoverage.ambiguousFeatureContractIds,
  ...realReport.featureContractCoverage.wrongSubsystemReferenceIds,
  ...realReport.featureContractCoverage.groupedReferenceIds,
  ...realReport.featureContractCoverage.contextualMentionIds,
  ...realReport.featureContractCoverage.missingSpecificationIds,
]).size, 73, 'every canonical feature is classified exactly once in contract coverage');
assert.ok(realReport.summary.subsystemSectionCandidateFeatureCount > 0,
  'subsystem-level contract candidates are surfaced without exact feature-level promotion');
assert.ok(realReport.features.filter((item) => item.subsystemSectionCandidates.length > 0)
  .every((item) => item.subsystemSectionCandidates.every((candidate) =>
    candidate.candidateClass === 'SUBSYSTEM_SECTION_ONLY_NOT_FEATURE_CONTRACT')));

const specificationLines = fs.readFileSync(
  path.resolve(__dirname, '..', 'docs', 'SUBSYSTEM_SPECIFICATIONS.md'), 'utf8',
).split(/\r?\n/);
for (const feature of realReport.features.filter((item) =>
  item.mappingStatus === 'EXACT_FEATURE_CONTRACT')) {
  assert.equal(feature.specificationSources.length, 1,
    `exact feature ${feature.featureId} must have one unambiguous contract source`);
  const reference = feature.specificationSources[0];
  assert.equal(reference.document, 'docs/SUBSYSTEM_SPECIFICATIONS.md');
  assert.equal(reference.digest, realReport.sourceDocuments[reference.document]);
  assert.ok(Number.isSafeInteger(reference.line) && reference.line > 0);
  assert.ok(Number.isSafeInteger(reference.sectionLine) && reference.sectionLine > 0);
  assert.ok(reference.contractLines.includes(reference.line));
  assert.ok(reference.contractLines.length > 0);
  assert.ok(reference.subsystemIds.length > 0);
  assert.ok(reference.subsystemIds.every((id) => feature.subsystemIds.includes(id)));
  assert.ok(specificationLines[reference.sectionLine - 1].includes(reference.heading));
  if (reference.subsectionHeading) {
    assert.ok(Number.isSafeInteger(reference.subsectionLine) && reference.subsectionLine > 0);
    assert.ok(specificationLines[reference.subsectionLine - 1].includes(reference.subsectionHeading));
  }
  for (const lineNumber of reference.contractLines) {
    const sourceLine = specificationLines[lineNumber - 1] || '';
    assert.ok(sourceLine.trim().startsWith(`| \`${feature.featureId}\` |`),
      `feature ${feature.featureId} contract line ${lineNumber} must be its exact table row`);
  }
}
for (const id of ['F-NODE-001', 'F-NODE-002', 'F-NODE-003', 'F-NODE-004', 'F-NODE-005']) {
  const feature = realReport.features.find((item) => item.featureId === id);
  assert.ok(feature, `missing distributed-node feature ${id}`);
  assert.equal(feature.mappingStatus, 'EXACT_FEATURE_CONTRACT');
  assert.ok(feature.specificationSources[0].subsectionHeading.startsWith('DNC-01'));
  assert.equal(feature.specificationSources[0].contractKind,
    'explicit cross-subsystem DNC-01 requirement rows');
  assert.deepEqual(feature.specificationSources[0].subsystemIds, feature.subsystemIds);
}
for (const id of ['F-NET-001', 'F-NET-002', 'F-NET-003', 'F-NET-004']) {
  const feature = realReport.features.find((item) => item.featureId === id);
  assert.ok(feature, `missing Galaxy Network feature ${id}`);
  assert.equal(feature.mappingStatus, 'MISSING_SPECIFICATION',
    `${id} has a subsystem section but no exact feature-level contract row`);
  assert.equal(feature.specificationSources.length, 0);
  assert.ok(feature.subsystemSectionCandidates.some((candidate) =>
    candidate.subsystemId === 'GAL-NET' &&
    candidate.candidateClass === 'SUBSYSTEM_SECTION_ONLY_NOT_FEATURE_CONTRACT'));
}

const boundaryRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'galaxy-dnc-contract-boundary-'));
try {
  const sourceDocs = path.resolve(__dirname, '..', 'docs');
  fs.cpSync(sourceDocs, path.join(boundaryRoot, 'docs'), { recursive: true });
  const specificationPath = path.join(boundaryRoot, 'docs', 'SUBSYSTEM_SPECIFICATIONS.md');
  const originalSpecifications = fs.readFileSync(specificationPath, 'utf8');
  const netHeading = '### NET-01 — P2P / Mesh mode contract';
  assert.ok(originalSpecifications.includes(netHeading));
  const syntheticNetContract = `| Feature ID | Normative requirement |\n| --- | --- |\n| \`F-NET-001\` | Synthetic NET-01 feature-level contract row for parser-boundary regression. |`;
  fs.writeFileSync(specificationPath,
    originalSpecifications.replace(netHeading, netHeading + '\n\n' + syntheticNetContract));
  const syntheticImport = createMasterSpecIngestor(boundaryRoot).ingest();
  const syntheticFeatures = syntheticImport.canonicalArchitecture.features;
  const syntheticNet = syntheticFeatures.find((item) => item.id === 'F-NET-001');
  assert.equal(syntheticNet.traceability.mappingStatus, 'EXACT_FEATURE_CONTRACT');
  assert.equal(syntheticNet.traceability.subsystemSpecifications.length, 1);
  assert.equal(syntheticNet.traceability.subsystemSpecifications[0].subsectionHeading,
    'NET-01 — P2P / Mesh mode contract');
  assert.equal(syntheticNet.traceability.subsystemSpecifications[0].contractKind,
    'feature-specific normative requirement rows');
  assert.deepEqual(syntheticNet.traceability.subsystemSpecifications[0].subsystemIds, ['GAL-NET']);
  const syntheticNode = syntheticFeatures.find((item) => item.id === 'F-NODE-001');
  assert.equal(syntheticNode.traceability.mappingStatus, 'EXACT_FEATURE_CONTRACT');
  assert.equal(syntheticNode.traceability.subsystemSpecifications[0].subsectionHeading,
    'DNC-01 — Distributed Galaxy Node Civilization');
  assert.equal(syntheticNode.traceability.subsystemSpecifications[0].contractKind,
    'explicit cross-subsystem DNC-01 requirement rows');
  assert.deepEqual(syntheticNode.traceability.subsystemSpecifications[0].subsystemIds,
    ['GAL-NET', 'SHARED-INFRA']);
} finally {
  fs.rmSync(boundaryRoot, { recursive: true, force: true });
}

for (const feature of realReport.features) {
  const classification = feature.referenceClassification;
  assert.ok(classification && typeof classification === 'object');
  for (const key of ['exactFeatureContractLines', 'groupedReferenceLines',
    'contextualMentionLines', 'wrongSubsystemLines']) {
    assert.ok(Array.isArray(classification[key]));
    assert.ok(classification[key].every((line) => Number.isSafeInteger(line) && line > 0));
    assert.deepEqual(classification[key], Array.from(new Set(classification[key])).sort((a, b) => a - b));
  }
  assert.equal(feature.referenceClassificationSource.document, 'docs/SUBSYSTEM_SPECIFICATIONS.md');
  assert.equal(feature.referenceClassificationSource.digest,
    realReport.sourceDocuments['docs/SUBSYSTEM_SPECIFICATIONS.md']);
  const classifiedLines = [
    ...classification.exactFeatureContractLines,
    ...classification.groupedReferenceLines,
    ...classification.contextualMentionLines,
  ];
  assert.equal(new Set(classifiedLines).size, classifiedLines.length,
    `feature ${feature.featureId} reference classes must not overlap`);
  for (const lineNumber of classifiedLines) {
    assert.ok((specificationLines[lineNumber - 1] || '').includes(feature.featureId),
      `feature ${feature.featureId} classification line ${lineNumber} must contain its exact ID`);
  }
  const mappedContractLines = feature.specificationSources.flatMap((reference) =>
    reference.contractLines);
  assert.deepEqual(
    [...mappedContractLines, ...classification.wrongSubsystemLines].sort((a, b) => a - b),
    classification.exactFeatureContractLines,
    `feature ${feature.featureId} exact rows must be mapped or explicitly classified as wrong-subsystem`
  );
  if (feature.mappingStatus === 'WRONG_SUBSYSTEM') {
    assert.deepEqual(classification.exactFeatureContractLines, classification.wrongSubsystemLines);
    assert.equal(feature.specificationSources.length, 0);
  } else if (feature.mappingStatus === 'GROUPED_REFERENCE') {
    assert.ok(classification.groupedReferenceLines.length > 0);
  } else if (feature.mappingStatus === 'CONTEXTUAL_MENTION') {
    assert.ok(classification.contextualMentionLines.length > 0);
  } else if (feature.mappingStatus === 'MISSING_SPECIFICATION') {
    assert.equal(classifiedLines.length, 0);
  } else if (feature.mappingStatus === 'AMBIGUOUS_MAPPING') {
    assert.ok(feature.specificationSources.length > 1);
  } else {
    assert.equal(feature.mappingStatus, 'EXACT_FEATURE_CONTRACT');
    assert.equal(feature.specificationSources.length, 1);
  }
}


assert.equal(realReport.summary.featureCount, 73,
  'real canonical registry rows are ingested rather than copied from a fixture');
assert.deepEqual(realReport.canonicalIntegrity.missingFeatureIds, ['F-EXT-METRIC-001']);
assert.deepEqual(realReport.canonicalIntegrity.unregisteredFeatureIds, ['F-EXT-METRIC-001']);
assert.equal(realReport.summary.canonicalMissingFeatureCount, 1);
assert.equal(realReport.summary.canonicalUnregisteredFeatureCount, 1);
assert.equal(realReport.summary.canonicalDuplicateFeatureCount, 0);
assert.equal(realReport.canonicalImportIntegrity.completeSourceSet, true);
assert.equal(realReport.summary.canonicalImportCompleteSourceSet, true);
assert.equal(realReport.summary.canonicalRequiredDocumentCount, 11);
assert.equal(realReport.summary.canonicalSourceDigestCount,
  Object.keys(realReport.sourceDocuments).length);
assert.equal(realReport.historicalReconciliation.unresolvedCount,
  realReport.canonicalIntegrity.unresolvedHistoricalCount);
assert.equal(realReport.summary.unresolvedHistoricalItemCount,
  realReport.historicalReconciliation.unresolvedItems.length);
assert.equal(realReport.gaps.filter((item) =>
  item.kind === 'HISTORICAL_SPECIFICATION_UNRESOLVED').length,
realReport.historicalReconciliation.unresolvedCount);
assert.equal(realReport.lifecycleDefinitions.length, 6);
assert.equal(realReport.summary.lifecycleDefinitionCount, 6);
assert.ok(realReport.implementationStatusClaims.length > 0);
assert.equal(realReport.summary.implementationStatusClaimCount,
  realReport.implementationStatusClaims.length);
assert.ok(realReport.implementationStatusClaims.every((item) =>
  item.sourceRef && item.sourceRef.document === 'docs/IMPLEMENTATION_STATUS.md'));
assert.equal(realReport.implementationStatusReconciliation.length,
  realReport.implementationStatusClaims.length);
assert.ok(realReport.implementationStatusReconciliation.every((item) =>
  item.evidenceClass === 'DOCUMENTARY_STATUS_ONLY_NOT_IMPLEMENTATION_VERIFICATION' &&
  item.lifecyclePromotion === false));
assert.equal(realReport.summary.implementationStatusClaimsExactlyMappedCount +
  realReport.summary.implementationStatusClaimsAmbiguousCount +
  realReport.summary.implementationStatusClaimsUnmappedCount,
realReport.summary.implementationStatusClaimCount);
assert.ok(realReport.taskProposals.every((item) =>
  item.remediation && item.remediation.requiredEvidence.length > 0 &&
  item.status === 'PROPOSAL_ONLY' && item.admissionState === 'NOT_ADMITTED' &&
  item.executionState === 'NOT_EXECUTED' && item.lifecyclePromotion === false));
const realFeatureContractProposal = realReport.taskProposals.find((item) =>
  item.kind === 'FEATURE_CONTRACT_TRACEABILITY');
assert.ok(realFeatureContractProposal);
assert.equal(realFeatureContractProposal.remediation.workType, 'FEATURE_CONTRACT_RECONCILIATION');
assert.ok(realFeatureContractProposal.remediation.requiredEvidence.includes('exact_contract_section'));
assert.equal(realFeatureContractProposal.status, 'PROPOSAL_ONLY');
assert.equal(realReport.summary.coreDomainSubsystemCount, 18,
  'all eighteen Global Master Plan core domain subsystem slots remain represented');
assert.equal(realReport.summary.domainRegisterCount, 18,
  'the explicit Global Master Plan domain register contains eighteen core rows');
assert.equal(realReport.summary.expectedDomainCount, 18);
assert.equal(realReport.summary.externalEconomySubsystemCount, 1,
  'external economy remains a separate extension outside the eighteen core domains');
assert.equal(realReport.domainCoverage.expectedDomainCount, 18);
assert.equal(realReport.domainCoverage.domains.length, 18);
const realDomainFeatureIds = [];
for (const domain of realReport.domainCoverage.domains) {
  assert.equal(domain.domainId, domain.subsystemId,
    'each core domain must map to its exact canonical subsystem ID');
  assert.equal(domain.mappedFeatureCount, domain.mappedFeatureIds.length);
  assert.deepEqual(domain.mappedFeatures.map((item) => item.featureId), domain.mappedFeatureIds,
    `domain ${domain.domainId} feature IDs and provenance records must agree`);
  for (const feature of domain.mappedFeatures) {
    realDomainFeatureIds.push(feature.featureId);
    assert.ok(['ESTABLISHED', 'NOT_ESTABLISHED'].includes(feature.implementationEvidenceState),
      `feature ${feature.featureId} must expose an explicit implementation evidence state`);
    assert.ok(Array.isArray(feature.evidenceArtifactCandidates));
    assert.ok(feature.evidenceArtifactCandidates.every((candidate) =>
      typeof candidate.artifactPath === 'string' && candidate.artifactPath.length > 0 &&
      (candidate.artifactDigest === null || /^[a-f0-9]{64}$/.test(candidate.artifactDigest))),
    `feature ${feature.featureId} evidence candidates must retain bounded artifact provenance`);
    assert.ok(feature.featureRegistrySource &&
      feature.featureRegistrySource.document === 'docs/FEATURE_REGISTRY.md' &&
      Number.isSafeInteger(feature.featureRegistrySource.line) &&
      feature.featureRegistrySource.line > 0 &&
      feature.featureRegistrySource.digest ===
        realReport.sourceDocuments['docs/FEATURE_REGISTRY.md'],
    `feature ${feature.featureId} must retain exact feature-registry provenance`);
    assert.ok(feature.subsystemContractSources.every((source) =>
      source.document === 'docs/SUBSYSTEM_SPECIFICATIONS.md' &&
      source.digest === realReport.sourceDocuments['docs/SUBSYSTEM_SPECIFICATIONS.md'] &&
      Number.isSafeInteger(source.line) && source.line > 0 &&
      Array.isArray(source.contractLines)),
    `feature ${feature.featureId} subsystem contract provenance must be source-bound`);
    assert.ok(feature.subsystemContractSources.every((source) =>
      source.contractLines.every((line) => Number.isSafeInteger(line) && line > 0)));
  }
}
for (const domain of realReport.domainCoverage.domains) {
  const ids = domain.mappedFeatures.map((item) => item.featureId);
  assert.deepEqual(ids, ids.slice().sort(),
    `domain ${domain.domainId} feature ordering must be deterministic`);
}
const actualDomainFeaturePairs = realReport.domainCoverage.domains.flatMap((domain) =>
  domain.mappedFeatures.map((feature) => `${domain.domainId}:${feature.featureId}`));
assert.equal(new Set(actualDomainFeaturePairs).size, actualDomainFeaturePairs.length,
  'a feature may occur only once within each domain crosswalk');
const expectedDomainFeaturePairs = realReport.features.flatMap((feature) =>
  feature.subsystemIds.filter((id) => realReport.domainCoverage.domains
    .some((domain) => domain.domainId === id))
    .map((id) => `${id}:${feature.featureId}`)).sort();
assert.deepEqual(actualDomainFeaturePairs.slice().sort(), expectedDomainFeaturePairs,
  'every core-domain feature link must appear exactly once; legitimate multi-subsystem features may appear in multiple domains');

assert.equal(realReport.summary.domainNameMismatchCount, 0,
  'all eighteen canonical domain labels match subsystem catalog names exactly');
assert.equal(realReport.summary.domainNameMissingCount, 0,
  'all eighteen canonical domain/subsystem name pairs are present');
assert.ok(realReport.domainCoverage.domains.every((item) => item.nameStatus === 'EXACT_NAME_MATCH'));
assert.equal(realReport.domainCoverage.externalExtensions.length, 1);const externalExtension = realReport.domainCoverage.externalExtensions[0];
assert.equal(externalExtension.id, 'GALAXY-ECON-EXT');
assert.equal(externalExtension.subsystemId, 'GALAXY-ECON-EXT');
assert.equal(externalExtension.mappedFeatureCount, externalExtension.mappedFeatureIds.length);
assert.deepEqual(externalExtension.mappedFeatures.map((item) => item.featureId),
  externalExtension.mappedFeatureIds,
  'external economy feature IDs and provenance records must agree');
for (const feature of externalExtension.mappedFeatures) {
  assert.ok(feature.featureRegistrySource &&
    feature.featureRegistrySource.document === 'docs/FEATURE_REGISTRY.md' &&
    feature.featureRegistrySource.digest === realReport.sourceDocuments['docs/FEATURE_REGISTRY.md'] &&
    Number.isSafeInteger(feature.featureRegistrySource.line) && feature.featureRegistrySource.line > 0);
}
const allSubsystemFeaturePairs = [
  ...actualDomainFeaturePairs,
  ...externalExtension.mappedFeatures.map((feature) =>
    `${externalExtension.id}:${feature.featureId}`),
].sort();
const expectedAllSubsystemFeaturePairs = realReport.features.flatMap((feature) =>
  feature.subsystemIds.filter((id) => realReport.featureSubsystemCoverage
    .some((subsystem) => subsystem.subsystemId === id))
    .map((id) => `${id}:${feature.featureId}`)).sort();
assert.deepEqual(allSubsystemFeaturePairs, expectedAllSubsystemFeaturePairs,
  'core domains plus the separately classified external extension must account for every known subsystem-feature link');

assert.equal(realReport.domainCoverage.domainIdsWithoutSubsystem.length, 0);
assert.equal(realReport.domainCoverage.subsystemsWithoutDomain.length, 0);
assert.ok(realReport.summary.subsystemCount >= 18,
  'real canonical subsystem catalog is reconciled');
assert.equal(realReport.summary.subsystemOwnerMissingCount, 0,
  'all canonical subsystems declare a primary state owner');

for (const reconciliation of realReport.roadmap.dependencySourceReconciliation) {
  assert.ok(['MATCHED', 'SOURCE_MISMATCH', 'UNRESOLVED_ROADMAP_ANCHOR', 'MISSING_WORKSTREAM']
    .includes(reconciliation.status));
  assert.ok(Array.isArray(reconciliation.typedGraphDependencies));
  assert.ok(Array.isArray(reconciliation.catalogDependencies));
  assert.ok(Array.isArray(reconciliation.roadmapDependencies));
  assert.ok(Array.isArray(reconciliation.roadmapResolvedSubsystemDependencies));
  assert.deepEqual(reconciliation.roadmapDependencies,
    reconciliation.roadmapResolvedSubsystemDependencies);
  assert.ok(Array.isArray(reconciliation.catalogPositiveDeclarations));
  assert.ok(Array.isArray(reconciliation.catalogNegativeDeclarations));
  assert.ok(Array.isArray(reconciliation.unresolvedCatalogDeclarations));
  assert.ok(Array.isArray(reconciliation.graphSourceRefs));
  assert.equal(reconciliation.catalogDependencySource.document, 'docs/SUBSYSTEM_CATALOG.md');
  assert.equal(reconciliation.catalogDependencySource.digest,
    realReport.sourceDocuments['docs/SUBSYSTEM_CATALOG.md']);
  if (reconciliation.roadmapSource) {
    assert.equal(reconciliation.roadmapSource.document, 'docs/DEVELOPMENT_ROADMAP.md');
    assert.equal(reconciliation.roadmapSource.digest,
      realReport.sourceDocuments['docs/DEVELOPMENT_ROADMAP.md']);
    assert.ok(Number.isSafeInteger(reconciliation.roadmapSource.line) &&
      reconciliation.roadmapSource.line > 0);
    assert.equal(typeof reconciliation.roadmapDependencyAnchor, 'string');
    assert.ok(Array.isArray(reconciliation.roadmapUnknownIdentifierTokens));
    assert.ok(reconciliation.roadmapUnresolvedText === null ||
      typeof reconciliation.roadmapUnresolvedText === 'string');
  } else {
    assert.equal(reconciliation.status, 'MISSING_WORKSTREAM');
    assert.equal(reconciliation.roadmapDependencyAnchor, null);
  }
}
assert.equal(realReport.summary.networkIdentityAuthorityStatus,
  'GAL_NET_AUTHORITY_AND_SHARED_INFRA_CUSTODY_DISTINCT',
  'GAL-NET identity authority remains separate from SHARED-INFRA key custody');
for (const dependency of realReport.dependencies) {
  assert.ok(dependency.graphSourceRefs.length > 0,
    `visual or typed graph entry must retain source provenance for ${dependency.subsystemId}`);
  assert.ok(Array.isArray(dependency.catalogPositiveDeclarations));
  assert.ok(Array.isArray(dependency.catalogNegativeDeclarations));
  assert.ok(Array.isArray(dependency.unresolvedCatalogDeclarations));
  assert.equal(dependency.catalogDependencySource.document, 'docs/SUBSYSTEM_CATALOG.md');
  assert.equal(dependency.catalogDependencySource.column, 'Dependencies');
  assert.equal(dependency.catalogDependencySource.digest,
    realReport.sourceDocuments['docs/SUBSYSTEM_CATALOG.md']);
  assert.ok(Number.isSafeInteger(dependency.catalogDependencySource.line) &&
    dependency.catalogDependencySource.line > 0);
  assert.ok(dependency.catalogPositiveDeclarations.every((item) =>
    typeof item.subsystemId === 'string' &&
    dependency.catalogDeclared.includes(item.subsystemId) &&
    typeof item.originalDeclaration === 'string' &&
    typeof item.method === 'string'));
  assert.ok(dependency.catalogNegativeDeclarations.every((item) =>
    typeof item.declaration === 'string' &&
    (typeof item.subsystemId === 'string' ||
      (Array.isArray(item.subsystemIds) && item.subsystemIds.length > 0))));
  assert.ok(dependency.graphSourceRefs.every((source) =>
    source.document === 'docs/DEPENDENCY_GRAPH.md' &&
    source.digest === realReport.sourceDocuments['docs/DEPENDENCY_GRAPH.md'] &&
    Number.isSafeInteger(source.line) && source.line > 0));
  assert.ok(dependency.unresolvedCatalogDeclarations.every((item) =>
    typeof item.originalDeclaration === 'string' && typeof item.reason === 'string'));
}

assert.ok(realReport.dependencyGraphInventory.visualDeclarationCount > 0);
assert.ok(realReport.dependencyGraphInventory.visualSubsystemIds.includes('GAL-CORE'));
assert.equal(realReport.dependencyGraphInventory.canonicalGraphModified, false);
assert.equal(realReport.dependencyGraphInventory.typedGraphDirectionPolicy,
  'Only explicit DEPENDS_ON / DEPENDENT_OF declarations create directed edges; visual hierarchy is never directional evidence.');
const catalogDependencyProposal = realReport.catalogDependencyProposal;
assert.equal(catalogDependencyProposal.status, 'PROPOSAL_ONLY_NOT_CANONICAL');
assert.equal(catalogDependencyProposal.canonicalGraphModified, false);
assert.equal(catalogDependencyProposal.lifecyclePromotion, false);
assert.equal(catalogDependencyProposal.taskAdmission, false);
assert.equal(catalogDependencyProposal.taskExecution, false);
assert.match(catalogDependencyProposal.digest, /^[a-f0-9]{64}$/);
const expectedCatalogProposalEdges = realReport.dependencies.flatMap((dependency) =>
  dependency.catalogDeclared.map((prerequisiteId) =>
    `${prerequisiteId}->${dependency.subsystemId}`)).sort();
const actualCatalogProposalEdges = catalogDependencyProposal.edges.map((edge) =>
  `${edge.prerequisiteId}->${edge.dependentId}`).sort();
assert.deepEqual(actualCatalogProposalEdges, expectedCatalogProposalEdges,
  'every catalog dependency is represented once as a proposal edge with prerequisite-to-dependent direction');
assert.ok(catalogDependencyProposal.edges.every((edge) =>
  edge.relationshipType === 'DEPENDS_ON' &&
  edge.status === 'PROPOSAL_ONLY_NOT_PRESENT_IN_CANONICAL_GRAPH' &&
  edge.source.document === 'docs/SUBSYSTEM_CATALOG.md' &&
  edge.source.column === 'Dependencies' &&
  edge.source.digest === realReport.sourceDocuments['docs/SUBSYSTEM_CATALOG.md'] &&
  Number.isSafeInteger(edge.source.line) && edge.source.line > 0 &&
  edge.declarations.every((item) => item.subsystemId === edge.prerequisiteId)));
assert.equal(catalogDependencyProposal.negativeConstraints.length,
  realReport.dependencies.reduce((total, item) =>
    total + item.catalogNegativeDeclarations.length, 0));
assert.equal(catalogDependencyProposal.unresolvedDeclarations.length,
  realReport.dependencies.reduce((total, item) =>
    total + item.unresolvedCatalogDeclarations.length, 0));
const realGalaxyNetworkDependencies = realReport.dependencies.find((item) =>
  item.subsystemId === 'GAL-NET');
assert.ok(realGalaxyNetworkDependencies.catalogNegativeDeclarations.some((item) =>
  item.subsystemId === 'GAL-CORE'),
'catalog must retain GAL-NET explicit no-Kernel-dependency declaration');
assert.ok(!realGalaxyNetworkDependencies.graphDeclared.includes('GAL-CORE'),
'typed graph must not introduce a GAL-NET -> GAL-CORE dependency');
assert.equal(realGalaxyNetworkDependencies.negativeGraphConflicts.length, 0,
'catalog and typed graph must agree on GAL-NET Kernel independence');
assert.ok(realReport.summary.interactionCount > 0,
  'canonical interaction map rows are ingested');
assert.equal(realReport.interactions.length, realReport.summary.interactionCount);
assert.ok(realReport.interactions.every((item) =>
  item.source && item.source.document === 'docs/INTERACTION_AND_INTEGRATION_MAP.md'));
assert.ok(realReport.summary.interactionsWithIncompleteEndpointMappings > 0,
  'name-only or partial canonical interaction endpoints must remain explicit traceability gaps');
assert.equal(realReport.gaps.filter((item) =>
  item.kind === 'INTERACTION_ENDPOINT_MAPPING_INCOMPLETE').length,
realReport.summary.interactionsWithIncompleteEndpointMappings,
'Every incomplete real interaction endpoint mapping must produce a gap');
assert.equal(realReport.summary.interactionsWithIncompleteContractMetadata, 0,
  'every canonical interaction row must provide contract and authority/evidence metadata');
const missingOwnerArchitecture = JSON.parse(JSON.stringify(architecture));
delete missingOwnerArchitecture.subsystems.find((item) => item.id === 'GAL-CORE').owner;
const missingOwnerReport = reconcileArchitecture(missingOwnerArchitecture, metadata);
assert.equal(missingOwnerReport.summary.subsystemOwnerMissingCount, 1);
assert.ok(missingOwnerReport.gaps.some((item) =>
  item.kind === 'SUBSYSTEM_OWNER_MISSING' && item.subjectId === 'GAL-CORE'));
const invalidNetworkOwnerArchitecture = JSON.parse(JSON.stringify(architecture));
invalidNetworkOwnerArchitecture.subsystems.find((item) => item.id === 'SHARED-INFRA').owner =
  'SHARED-INFRA is authoritative for all GAL-NET identity records.';
invalidNetworkOwnerArchitecture.subsystems.find((item) => item.id === 'SHARED-INFRA').specificationText =
  'SHARED-INFRA is authoritative for all GAL-NET identity records.';
const invalidNetworkOwnerReport = reconcileArchitecture(invalidNetworkOwnerArchitecture, metadata);
assert.equal(invalidNetworkOwnerReport.summary.networkIdentityAuthorityStatus,
  'GAL_NET_SHARED_INFRA_IDENTITY_BOUNDARY_UNRESOLVED');
assert.ok(invalidNetworkOwnerReport.gaps.some((item) =>
  item.kind === 'GAL_NET_SHARED_INFRA_IDENTITY_AUTHORITY_BOUNDARY_UNRESOLVED'));
assert.ok(realReport.summary.roadmapMilestoneCount > 0,
  'real canonical roadmap milestones are reconciled');
assert.ok(realReport.summary.roadmapWorkstreamCount > 0,
  'real whole-ecosystem workstreams are reconciled');
assert.equal(realReport.summary.roadmapDependencySourceReconciliationCount,
  realReport.summary.subsystemCount,
  'each canonical subsystem is reconciled against roadmap workstream sources');
assert.ok(realReport.features.some((item) =>
  item.featureId === 'F-CORE-001' && item.mappingStatus === 'MISSING_SPECIFICATION'));
assert.ok(realReport.features.every((item) => item.subsystemStatusCandidates.every((candidate) =>
  candidate.scope === 'SUBSYSTEM_ONLY' && candidate.featureBinding === 'NOT_ESTABLISHED')),
'subsystem evidence candidates must remain explicitly unbound to feature verification');
assert.equal(realReport.summary.implementationEvidenceEstablishedCount, 0,
'no feature-scoped verification evidence is inferred from subsystem status rows');
assert.ok(realReport.gaps.some((item) =>
  item.id === 'feature-contract:F-CORE-001'));
assert.ok(Object.keys(realReport.sourceDocuments).includes('docs/FEATURE_REGISTRY.md'));
assert.equal(realReport.authorityBoundary.canonicalSourcesAreReadOnly, true);


const evidenceRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'galaxy-evidence-scan-'));
try {
  fs.mkdirSync(path.join(evidenceRoot, 'nested'));
  fs.mkdirSync(path.join(evidenceRoot, 'tests'));
  const sourceFile = path.join(evidenceRoot, 'tests', 'phase1-kernel.js');
  fs.writeFileSync(sourceFile, 'module.exports = 1;');
  const sourceDigest = require('node:crypto').createHash('sha256')
    .update(fs.readFileSync(sourceFile)).digest('hex');
  fs.writeFileSync(path.join(evidenceRoot, 'nested', 'explicit.json'), JSON.stringify({
    schema: 'ai-galaxy.feature-evidence.v1',
    sourceData: ['tests/phase1-kernel.js'],
    sourceDigests: { 'tests/phase1-kernel.js': sourceDigest },
    workflowRunId: 12345,
    workflowRun: 'https://github.com/example/repo/actions/runs/12345',
    headCommit: 'f'.repeat(40),
    workflow: { conclusion: 'success' },
    evidence: {
      canonicalFeatureIds: ['F-CORE-001'],
      status: 'VERIFIED',
      passed: true,
    },
  }));
  fs.writeFileSync(path.join(evidenceRoot, 'free-text-only.json'), JSON.stringify({
    note: 'This narrative mentions F-CORE-001 but does not bind it structurally.',
  }));
  fs.writeFileSync(path.join(evidenceRoot, 'unknown.json'), JSON.stringify({
    featureId: 'F-UNKNOWN-999',
    status: 'PASS',
  }));
  fs.writeFileSync(path.join(evidenceRoot, 'invalid.json'), '{invalid');
  try {
    fs.symlinkSync(path.join(evidenceRoot, 'nested'), path.join(evidenceRoot, 'linked'),
      'dir');
  } catch (_) {}
  const scan = scanStructuredEvidenceArtifacts(evidenceRoot, ['F-CORE-001']);
  assert.equal(scan.status, 'PARTIAL_BOUNDED_SCAN');
  assert.ok(scan.skipped.some((item) => item.reason === 'INVALID_JSON'));
  assert.ok(scan.skipped.some((item) => item.reason === 'SYMLINK_NOT_FOLLOWED') ||
    !fs.existsSync(path.join(evidenceRoot, 'linked')));
  assert.equal(scan.candidates.length, 2,
    'only explicit structured feature ID fields are candidate bindings');
  const knownCandidate = scan.candidates.find((item) => item.featureId === 'F-CORE-001');
  assert.equal(knownCandidate.classification, 'EXPLICIT_FEATURE_REFERENCE_CANDIDATE');
  assert.equal(knownCandidate.verificationState, 'NOT_VERIFIED_BY_DISCOVERY');
  assert.ok(knownCandidate.declaredStatusSignals.some((item) =>
    item.key === 'status' && item.value === 'VERIFIED'));
  assert.ok(knownCandidate.declaredStatusSignals.some((item) =>
    item.key === 'passed' && item.value === true));
  const validated = validateEvidenceCandidate(knownCandidate, evidenceRoot, evidenceRoot);
  assert.equal(validated.migrationStatus,
    'CANDIDATE_ARTIFACT_FIELDS_PRESENT_REVIEW_REQUIRED');
  assert.equal(validated.independentAcceptance, 'NOT_ESTABLISHED');
  assert.equal(validated.lifecyclePromotion, false);
  assert.equal(validated.sourceReferences.status, 'VERIFIED');
  const migrationPlan = migrateEvidenceCandidates(scan.candidates, evidenceRoot, evidenceRoot);
  assert.equal(migrationPlan.status, 'PROPOSAL_ONLY_MIGRATION_PLAN');
  assert.equal(migrationPlan.recordCount, 2);
  assert.equal(migrationPlan.acceptedCount, 0);
  assert.ok(migrationPlan.records.every((item) => item.independentAcceptance === 'NOT_ESTABLISHED' &&
    item.lifecyclePromotion === false));
  assert.equal(validateSourceReferences(['tests/phase1-kernel.js'],
    { 'tests/phase1-kernel.js': sourceDigest }, evidenceRoot).status, 'VERIFIED');
  assert.equal(validateSourceReferences(['tests/phase1-kernel.js descriptive note'],
    {}, evidenceRoot).status, 'INCOMPLETE_OR_REJECTED');
  const unsafe = validateEvidenceCandidate({
    ...knownCandidate,
    artifactPath: 'evidence/../outside.json',
  }, evidenceRoot);
  assert.equal(unsafe.migrationStatus, 'REJECTED_UNSAFE_PATH');
  fs.writeFileSync(path.join(evidenceRoot, 'nested', 'explicit.json'), '{"tampered":true}');
  assert.equal(validateEvidenceCandidate(knownCandidate, evidenceRoot).migrationStatus,
    'REJECTED_DIGEST_MISMATCH');
  assert.equal(scan.candidates.find((item) => item.featureId === 'F-UNKNOWN-999')
    .classification, 'UNKNOWN_FEATURE_REFERENCE');
  assert.ok(!scan.candidates.some((item) => item.artifactPath.endsWith('free-text-only.json')));
  const evidenceAware = reconcileArchitecture(architecture, {
    ...metadata,
    evidenceRoot,
    evidenceArtifactScan: scan,
  });
  assert.equal(evidenceAware.summary.explicitEvidenceArtifactCandidateCount, 1);
  assert.equal(evidenceAware.summary.evidenceMigrationCandidateCount, 2);
  assert.equal(evidenceAware.summary.evidenceMigrationAcceptedCount, 0);
  assert.equal(evidenceAware.summary.unknownEvidenceReferenceCount, 1);
  assert.ok(evidenceAware.gaps.some((item) =>
    item.kind === 'FEATURE_EVIDENCE_CANDIDATE_REQUIRES_VERIFICATION'));
  assert.ok(evidenceAware.gaps.some((item) =>
    item.kind === 'UNKNOWN_FEATURE_EVIDENCE_REFERENCE'));
  assert.equal(evidenceAware.features.find((item) => item.featureId === 'F-CORE-001')
    .implementationEvidenceState, 'NOT_ESTABLISHED');
} finally {
  fs.rmSync(evidenceRoot, { recursive: true, force: true });
}

assert.ok(realReport.features.every((item) =>
  item.explicitEvidenceArtifactCandidates.every((candidate) =>
    candidate.verificationState === 'NOT_VERIFIED_BY_DISCOVERY')),
'discovery must never promote evidence candidates to verified feature evidence');
assert.ok(realReport.gaps.every((item) =>
  item.kind !== 'FEATURE_EVIDENCE_CANDIDATE_REQUIRES_VERIFICATION' ||
  item.reason.includes('discovery alone')),
'candidate gaps must retain their unverified boundary');

(async () => {
  const validationClaims = {
    workflowRunId: 12345,
    workflowRunUrl: 'https://github.com/example/repo/actions/runs/12345',
    headCommit: 'f'.repeat(40),
    workflowConclusion: 'success',
  };
  const trustedVerifier = createTrustedCiEvidenceVerifier({
    repositoryFullName: 'example/repo',
    workflowPath: '.github/workflows/galaxy-vnext-ci.yml',
    adapter: {
      async verifyWorkflowRun(input) {
        assert.deepEqual(input, {
          repositoryFullName: 'example/repo',
          workflowPath: '.github/workflows/galaxy-vnext-ci.yml',
          runId: 12345,
          expectedHeadSha: 'f'.repeat(40),
          expectedWorkflowRunUrl: 'https://github.com/example/repo/actions/runs/12345',
        });
        return {
          verified: true,
          repositoryFullName: 'example/repo',
          workflowPath: '.github/workflows/galaxy-vnext-ci.yml',
          runId: 12345,
          headSha: 'f'.repeat(40),
          status: 'completed',
          conclusion: 'success',
          htmlUrl: 'https://github.com/example/repo/actions/runs/12345',
        };
      },
    },
  });
  const trustedResult = await trustedVerifier.verify(validationClaims);
  const publicVerifier = createPublicGitHubActionsVerifier({
    repositoryFullName: 'example/repo',
    workflowPath: '.github/workflows/galaxy-vnext-ci.yml',
    fetchImpl: async (url, options) => {
      assert.equal(url,
        'https://api.github.com/repos/example/repo/actions/runs/12345');
      assert.equal(options.method, 'GET');
      assert.ok(!Object.keys(options.headers).some((key) => key.toLowerCase() === 'authorization'));
      return {
        ok: true,
        async json() {
          return {
            id: 12345,
            repository: { full_name: 'example/repo' },
            path: '.github/workflows/galaxy-vnext-ci.yml',
            head_sha: 'f'.repeat(40),
            status: 'completed',
            conclusion: 'success',
            html_url: 'https://github.com/example/repo/actions/runs/12345',
          };
        },
      };
    },
  });
  const publicResult = await publicVerifier.verifyWorkflowRun({
    runId: 12345,
    expectedHeadSha: 'f'.repeat(40),
    expectedWorkflowRunUrl: 'https://github.com/example/repo/actions/runs/12345',
  });
  assert.equal(publicResult.verified, true);
  const runtimeRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'galaxy-ci-verify-'));
  try {
    const runtimeEvidenceRoot = path.join(runtimeRoot, 'evidence');
    fs.mkdirSync(runtimeEvidenceRoot);
    fs.mkdirSync(path.join(runtimeRoot, 'tests'));
    fs.writeFileSync(path.join(runtimeRoot, 'tests', 'source.js'), 'module.exports = 2;');
    const runtimeSourceDigest = require('node:crypto').createHash('sha256')
      .update(fs.readFileSync(path.join(runtimeRoot, 'tests', 'source.js'))).digest('hex');
    fs.writeFileSync(path.join(runtimeEvidenceRoot, 'candidate.json'), JSON.stringify({
      schema: 'ai-galaxy.feature-evidence.v1',
      sourceData: ['tests/source.js'],
      sourceDigests: { 'tests/source.js': runtimeSourceDigest },
      workflowRunId: 12345,
      workflowRun: 'https://github.com/example/repo/actions/runs/12345',
      headCommit: 'f'.repeat(40),
      workflow: { conclusion: 'success' },
      evidence: { featureIds: ['F-CORE-001'] },
    }));
    const runtimeCandidate = scanStructuredEvidenceArtifacts(runtimeEvidenceRoot,
      ['F-CORE-001']).candidates[0];
    const runtimeMasterSpec = {
      repositoryRoot: runtimeRoot,
      ingest: () => ({
        canonicalArchitecture: { features: [{ id: 'F-CORE-001' }], subsystems: [], findings: [] },
        sourceDocuments: {},
      }),
    };
    const runtimeReconciler = createControlPlaneReconciler({
      masterSpec: runtimeMasterSpec,
      evidenceRoot: runtimeEvidenceRoot,
      ciEvidenceVerifier: trustedVerifier,
    });
    const runtimeVerification = await runtimeReconciler.verifyCandidate(runtimeCandidate);
    assert.equal(runtimeVerification.status, 'VERIFIED_CI_RUN_PROVENANCE');
    assert.equal(runtimeVerification.independentAcceptance, 'NOT_ESTABLISHED');
    assert.equal(runtimeVerification.lifecyclePromotion, false);
    const noCiReconciler = createControlPlaneReconciler({
      masterSpec: runtimeMasterSpec,
      evidenceRoot: runtimeEvidenceRoot,
    });
    assert.equal((await noCiReconciler.verifyCandidate(runtimeCandidate)).status,
      'TRUSTED_CI_VERIFIER_NOT_CONFIGURED');
  } finally {
    fs.rmSync(runtimeRoot, { recursive: true, force: true });
  }
  assert.equal(trustedResult.status, 'VERIFIED_CI_RUN_PROVENANCE');
  assert.equal(trustedResult.independentAcceptance, 'NOT_ESTABLISHED');
  assert.equal(trustedResult.lifecyclePromotion, false);

  const mismatchVerifier = createTrustedCiEvidenceVerifier({
    repositoryFullName: 'example/repo',
    workflowPath: '.github/workflows/galaxy-vnext-ci.yml',
    adapter: {
      async verifyWorkflowRun() {
        return {
          verified: true,
          repositoryFullName: 'example/repo',
          workflowPath: '.github/workflows/galaxy-vnext-ci.yml',
          runId: 12345,
          headSha: '0'.repeat(40),
          status: 'completed',
          conclusion: 'success',
          htmlUrl: 'https://github.com/example/repo/actions/runs/12345',
        };
      },
    },
  });
  assert.equal((await mismatchVerifier.verify(validationClaims)).status,
    'CI_RUN_CLAIM_MISMATCH');

  const unconfiguredVerifier = createTrustedCiEvidenceVerifier({
    repositoryFullName: 'example/repo',
    workflowPath: '.github/workflows/galaxy-vnext-ci.yml',
  });
  assert.equal((await unconfiguredVerifier.verify(validationClaims)).status, 'NOT_CONFIGURED');
  console.log('DEV-008 R2.2 deterministic control-plane reconciliation: ok');
})().catch((error) => {
  console.error(error && error.stack ? error.stack : error);
  process.exitCode = 1;
});

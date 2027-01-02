'use strict';

const assert = require('node:assert/strict');
const path = require('node:path');
const {
  createMasterSpecIngestor,
  parseDependencyGraph,
  parseCatalogDependencies,
  classifyFeatureReferences,
  EXPECTED_SUBSYSTEM_IDS,
  EXPECTED_FEATURE_IDS,
} = require('../agents/engineering/masterSpecIngestor');

const sourceRef = { document: 'docs/DEPENDENCY_GRAPH.md', digest: 'a'.repeat(64) };
const parse = (declarations) => parseDependencyGraph([
  '## Whole-ecosystem dependency graph', '```text', ...declarations, '```',
  '## End',
].join('\n'), EXPECTED_SUBSYSTEM_IDS, sourceRef);
const missingGraph = parseDependencyGraph('## Not the dependency graph', EXPECTED_SUBSYSTEM_IDS, sourceRef);
assert.deepEqual(missingGraph.edges, []);
assert.deepEqual(missingGraph.relationships, []);
assert.deepEqual(missingGraph.entries, []);
assert.ok(missingGraph.findings.some((item) =>
  item.id === 'dependency.graph_section_missing'));

const directed = parse(['DEPENDS_ON: AI-INTEL -> GAL-CORE']);
assert.deepEqual(directed.edges.map(({ prerequisiteId, dependentId }) =>
  [prerequisiteId, dependentId]), [['GAL-CORE', 'AI-INTEL']]);
assert.equal(directed.edges[0].relationshipType, 'DEPENDS_ON');
assert.equal(directed.edges[0].sourceRef.line, 3);
assert.equal(directed.edges[0].originalDeclaration, 'DEPENDS_ON: AI-INTEL -> GAL-CORE');

const reverse = parse(['DEPENDENT_OF: AI-INTEL -> GAL-CORE']);
assert.deepEqual(reverse.edges.map(({ prerequisiteId, dependentId }) =>
  [prerequisiteId, dependentId]), [['AI-INTEL', 'GAL-CORE']]);

for (const relationship of ['OWNS', 'CREATES', 'ASSOCIATED_WITH']) {
  const parsed = parse([`${relationship}: AGENT-FACTORY -> AGENT-CIV`]);
  assert.equal(parsed.edges.length, 0);
  assert.equal(parsed.relationships.length, 1);
  assert.equal(parsed.relationships[0].relationshipType, relationship);
  assert.equal(parsed.relationships[0].sourceId, 'AGENT-FACTORY');
  assert.equal(parsed.relationships[0].targetId, 'AGENT-CIV');
  assert.equal(parsed.relationships[0].sourceRef.line, 3);
}
assert.equal(parse(['GAL-CORE', '  AI-INTEL']).edges.length, 0,
  'plain indentation without a graph branch marker is not dependency evidence');
const scopedRelations = parse([
  'PROPOSES_TO: META-EVOL -> ALL_SUBSYSTEMS',
  'COORDINATES: SELF-DEV -> ALL_SUBSYSTEMS',
]);
assert.equal(scopedRelations.edges.length, 0);
assert.deepEqual(scopedRelations.relationships.map((item) =>
  [item.relationshipType, item.sourceId, item.targetScope, item.targetId]), [
  ['COORDINATES', 'SELF-DEV', 'ALL_SUBSYSTEMS', null],
  ['PROPOSES_TO', 'META-EVOL', 'ALL_SUBSYSTEMS', null],
]);
assert.deepEqual(scopedRelations.entries, ['META-EVOL', 'SELF-DEV']);
assert.ok(parse(['DEPENDS_ON: AI-INTEL ->']).findings
  .some((item) => item.id.startsWith('dependency.graph_malformed_declaration')));
assert.ok(parse(['AGENT-FACTORY → AGENT-CIV and SWARM']).findings
  .some((item) => item.id.startsWith('dependency.graph_ambiguous_declaration')));

const twoNodeCycle = parse([
  'DEPENDS_ON: AI-INTEL -> GAL-CORE',
  'DEPENDS_ON: GAL-CORE -> AI-INTEL',
]);
assert.equal(twoNodeCycle.findings.filter((item) => item.id.startsWith('dependency.graph_cycle')).length, 1);
assert.deepEqual(twoNodeCycle.findings.find((item) => item.id.startsWith('dependency.graph_cycle'))
  .evidence[0].cyclePath, ['AI-INTEL', 'GAL-CORE', 'AI-INTEL']);

const multiCycle = parse([
  'DEPENDS_ON: AI-INTEL -> GAL-CORE',
  'DEPENDS_ON: GAL-CORE -> AGENT-CIV',
  'DEPENDS_ON: AGENT-CIV -> AI-INTEL',
]);
assert.equal(multiCycle.findings.filter((item) => item.id.startsWith('dependency.graph_cycle')).length, 1);
const selfCycle = parse(['DEPENDS_ON: GAL-CORE -> GAL-CORE']);
assert.equal(selfCycle.findings.filter((item) => item.id.startsWith('dependency.graph_cycle')).length, 1);

const canonicalGraph = require('node:fs').readFileSync(
  path.join(__dirname, '../docs/DEPENDENCY_GRAPH.md'), 'utf8');
const canonicalParsed = parseDependencyGraph(canonicalGraph, EXPECTED_SUBSYSTEM_IDS, sourceRef);
assert.ok(canonicalParsed.edges.some((edge) =>
  edge.prerequisiteId === 'SHARED-INFRA' && edge.dependentId === 'GAL-CORE' &&
  edge.relationshipType === 'VISUAL_HIERARCHY'),
'canonical fenced dependency-tree hierarchy is ingested with source evidence');
assert.ok(canonicalParsed.edges.some((edge) =>
  edge.prerequisiteId === 'GAL-CORE' && edge.dependentId === 'UNIVERSE' &&
  edge.relationshipType === 'VISUAL_HIERARCHY'),
'nested tree relationships preserve their parent direction');
assert.deepEqual(canonicalParsed.relationships
  .filter((item) => item.relationshipType === 'CREATES')
  .map(({ sourceId, targetId }) => [sourceId, targetId]),
[['AGENT-FACTORY', 'AGENT-CIV'], ['AGENT-FACTORY', 'SWARM']]);
assert.deepEqual(canonicalParsed.relationships
  .filter((item) => ['PROPOSES_TO', 'COORDINATES'].includes(item.relationshipType))
  .map(({ relationshipType, sourceId, targetScope }) =>
    [relationshipType, sourceId, targetScope]), [
  ['COORDINATES', 'SELF-DEV', 'ALL_SUBSYSTEMS'],
  ['PROPOSES_TO', 'META-EVOL', 'ALL_SUBSYSTEMS'],
]);
assert.ok(!canonicalParsed.edges.some((edge) =>
  edge.prerequisiteId === 'AGENT-FACTORY' &&
  ['AGENT-CIV', 'SWARM'].includes(edge.dependentId)),
'creation relationships are retained separately from dependency edges');
assert.ok(canonicalParsed.entries.includes('META-EVOL'));
assert.ok(canonicalParsed.entries.includes('SELF-DEV'));
assert.deepEqual(canonicalParsed.entries, [...EXPECTED_SUBSYSTEM_IDS].sort(),
  'every canonical subsystem has an explicit graph entry, including proposal/task-only nodes');
assert.ok(!canonicalParsed.edges.some((edge) =>
  edge.prerequisiteId === 'META-EVOL' || edge.prerequisiteId === 'SELF-DEV'),
'proposal/task coordination arrows register graph entries without inventing dependencies');
assert.ok(!canonicalParsed.edges.some((edge) =>
  (edge.prerequisiteId === 'AGENT-FACTORY' && edge.dependentId === 'AGENT-CIV') ||
  (edge.prerequisiteId === 'AGENT-CIV' && edge.dependentId === 'AGENT-FACTORY')),
'freeform arrow statements outside the fenced dependency tree do not become edges');
assert.deepEqual(canonicalParsed,
  parseDependencyGraph(canonicalGraph, EXPECTED_SUBSYSTEM_IDS, sourceRef),
  'canonical parsing is deterministic');

const rows = EXPECTED_SUBSYSTEM_IDS.map((id) => ({ id, subsystem: id }));
const catalog = (text, owner = 'GAL-NET') => parseCatalogDependencies(text, owner, rows, {
  document: 'docs/SUBSYSTEM_CATALOG.md', line: 7, digest: 'b'.repeat(64),
});
assert.ok(catalog('Shared security; no Kernel dependency').dependencies.includes('SHARED-INFRA'));
assert.ok(catalog('Shared security; no Kernel dependency').negativeDeclarations
  .some((item) => item.subsystemId === 'GAL-CORE'));
assert.ok(!catalog('Core, providers').dependencies.includes('AI-INTEL'));
assert.ok(catalog('Core, providers').dependencies.includes('AI-PROVIDER'));
assert.ok(!catalog('product').dependencies.includes('PRODUCT-FACTORY'));
assert.ok(catalog('TI').dependencies.includes('TECH-INTEL'));
assert.ok(catalog('shared identity/security').dependencies.includes('SHARED-INFRA'));
assert.ok(catalog('external economy').dependencies.includes('GALAXY-ECON-EXT'));
assert.ok(catalog('FIN-PLATFORM').dependencies.includes('FIN-PLATFORM'));
assert.ok(!catalog('FIN-PLATFORM').dependencies.includes('PLATFORM'));
assert.ok(catalog('Core, Core').dependencies.includes('GAL-CORE'));
assert.equal(catalog('Core, Core').declarations.filter((item) =>
  item.subsystemId === 'GAL-CORE').length, 2);
assert.ok(catalog('platform runtime').dependencies.includes('PLATFORM'));
assert.ok(catalog('AI provider').dependencies.includes('AI-PROVIDER'));
assert.ok(!catalog('provider').dependencies.includes('AI-PROVIDER'),
  'generic provider wording remains unresolved without a canonical alias');
assert.ok(!catalog('agents').dependencies.includes('AGENT-CIV'),
  'generic agent wording remains unresolved without a canonical alias');
assert.ok(!catalog('network').dependencies.includes('GAL-NET'),
  'generic network wording remains unresolved without a canonical alias');
assert.ok(!catalog('product').dependencies.includes('PRODUCT-FACTORY'),
  'generic product wording remains unresolved without a canonical alias');
const engineeringSlash = catalog('engineering runtime/AI provider/shared security');
assert.deepEqual(engineeringSlash.dependencies, ['AI-PROVIDER', 'SHARED-INFRA']);
assert.ok(engineeringSlash.unresolved.some(item => item.originalDeclaration === 'engineering runtime'));
assert.ok(!catalog('security').dependencies.includes('SHARED-INFRA'),
  'generic security wording remains unresolved without a canonical alias');
const platformSlash = catalog('platform/network resources');
assert.deepEqual(platformSlash.dependencies, ['PLATFORM']);
assert.ok(platformSlash.unresolved.some(item => item.originalDeclaration === 'network resources'));
assert.ok(catalog('Shared identity/security').dependencies.includes('SHARED-INFRA'),
  'documented compound aliases are preserved before slash-list expansion');
assert.ok(catalog('Shared security; infrastructure mention').unresolved.length > 0,
  'ambiguous aliases remain explicit rather than being merged');
assert.deepEqual(catalog('Core, providers'), catalog('Core, providers'),
  'catalog parsing is deterministic');

const refs = classifyFeatureReferences([
  '| `F-CORE-001` | Kernel is sole owner and writer. |',
  'Context mentions `F-CORE-001` without a contract.',
  'Grouped range `F-CORE-001`–`F-CORE-003`.',
].join('\n'), ['F-CORE-001', 'F-CORE-002']);
assert.deepEqual(refs.get('F-CORE-001').exactLines, [1]);
assert.deepEqual(refs.get('F-CORE-001').contextualLines, [2]);
assert.deepEqual(refs.get('F-CORE-001').groupedLines, [3]);
assert.deepEqual(refs.get('F-CORE-002').exactLines, []);

const architecture = createMasterSpecIngestor(path.resolve(__dirname, '..')).ingest()
  .canonicalArchitecture;
console.log('DEV008_CATALOG_DEPENDENCIES', JSON.stringify(
  architecture.subsystems.map(({ id, dependencies, catalogDerivedDependencies, unresolvedCatalogDependencies }) => ({
    id, graphDependencies: dependencies, catalogDependencies: catalogDerivedDependencies,
    unresolved: unresolvedCatalogDependencies.map(item => item.originalDeclaration),
  })),
));
assert.equal(architecture.features.length, 73,
  'the current feature total is derived from the actual registry, not the earlier report');
assert.ok(architecture.findings.some((item) =>
  item.id === 'feature.registry_entry_missing.f-ext-metric-001'));
assert.ok(!architecture.findings.some((item) =>
  item.id === 'dependency.graph_subsystem_entry_missing'),
'all 19 canonical subsystem IDs are represented in the imported graph');
assert.deepEqual(architecture.dependencyGraph.relationships
  .filter((item) => ['CREATES', 'PROPOSES_TO', 'COORDINATES'].includes(item.relationshipType))
  .map(({ relationshipType, sourceId, targetId, targetScope }) =>
    [relationshipType, sourceId, targetId, targetScope]), [
  ['COORDINATES', 'SELF-DEV', null, 'ALL_SUBSYSTEMS'],
  ['CREATES', 'AGENT-FACTORY', 'AGENT-CIV', null],
  ['CREATES', 'AGENT-FACTORY', 'SWARM', null],
  ['PROPOSES_TO', 'META-EVOL', null, 'ALL_SUBSYSTEMS'],
]);
assert.ok(architecture.dependencyGraph.mismatches.length > 0,
'catalog/graph differences remain explicit until authoritative reconciliation');
assert.ok(architecture.dependencyGraph.mismatches.every((item) =>
  (item.graphOnly.length || item.catalogOnly.length) &&
  item.catalogSourceRef.document === 'docs/SUBSYSTEM_CATALOG.md' &&
  item.graphSourceRefs.every((ref) => ref.document === 'docs/DEPENDENCY_GRAPH.md')),
'every unresolved dependency mismatch retains both source sides and exact references');
const core = architecture.features.find((item) => item.id === 'F-CORE-001');
assert.equal(core.lifecycleState, 'VERIFIED_BOUNDED');
assert.equal(core.traceability.mappingStatus, 'MISSING_SPECIFICATION');
for (const id of ['F-NODE-001', 'F-NODE-002', 'F-NODE-003', 'F-NODE-004', 'F-NODE-005']) {
  const feature = architecture.features.find((item) => item.id === id);
  assert.equal(feature.traceability.mappingStatus, 'EXACT_FEATURE_CONTRACT',
    `${id} is one cross-subsystem DNC-01 contract, not an ambiguous duplicate`);
  assert.equal(feature.traceability.subsystemSpecifications.length, 1);
  assert.ok(feature.traceability.subsystemSpecifications[0].contractLines.length >= 1);
}
assert.ok(architecture.findings.some((item) =>
  item.id === 'feature.lifecycle_evidence_unbound.f-core-001'));
assert.ok(architecture.integrity.missingFeatureSpecificationReferences.length > 0);

console.log('R2.1 dependency grammar, catalog reconciliation, and feature traceability: ok');

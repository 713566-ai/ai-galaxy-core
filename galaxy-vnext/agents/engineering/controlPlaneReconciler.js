'use strict';

const crypto = require('node:crypto');

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

function sha256(value) {
  return crypto.createHash('sha256').update(value).digest('hex');
}

function stable(value) {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(stable).join(',')}]`;
  return `{${Object.keys(value).sort().map((key) =>
    `${JSON.stringify(key)}:${stable(value[key])}`).join(',')}}`;
}

function sourceRef(value) {
  if (!value || typeof value !== 'object') return null;
  const document = typeof value.document === 'string' ? value.document : null;
  const digest = typeof value.digest === 'string' ? value.digest : null;
  const line = Number.isInteger(value.line) && value.line > 0 ? value.line : null;
  return document ? { document, ...(line ? { line } : {}), ...(digest ? { digest } : {}) } : null;
}

function gap(id, kind, subjectId, reason, evidence = []) {
  const body = { id, kind, subjectId, reason, evidence: clone(evidence) };
  return { ...body, gapDigest: sha256(stable(body)) };
}

function reconcileArchitecture(architecture, importMetadata = {}) {
  if (!architecture || typeof architecture !== 'object' || Array.isArray(architecture)) {
    throw new TypeError('canonical architecture object is required');
  }
  const features = Array.isArray(architecture.features) ? architecture.features : [];
  const subsystems = Array.isArray(architecture.subsystems) ? architecture.subsystems : [];
  const findings = Array.isArray(architecture.findings) ? architecture.findings : [];
  const featureRecords = [];
  const dependencyRecords = [];
  const gaps = [];

  for (const feature of features) {
    if (!feature || typeof feature.id !== 'string' || !feature.id) continue;
    const traceability = feature.traceability || {};
    const refs = Array.isArray(traceability.subsystemSpecifications)
      ? traceability.subsystemSpecifications : [];
    const implementation = feature.implementationEvidence || {};
    const subsystemStatusCandidates = (Array.isArray(implementation.reportedSubsystemStatus)
      ? implementation.reportedSubsystemStatus : []).map((candidate) => ({
      scope: 'SUBSYSTEM_ONLY',
      status: candidate.status || null,
      reportedEvidence: candidate.reportedEvidence || null,
      exitEvidence: candidate.exitEvidence || null,
      source: sourceRef(candidate.sourceRef),
      evidenceClass: candidate.evidenceClass ||
        'canonical_documentary_status_claim_not_direct_feature_verification',
      featureBinding: 'NOT_ESTABLISHED',
    }));
    const record = {
      featureId: feature.id,
      subsystemIds: Array.isArray(feature.subsystemIds) ? feature.subsystemIds.slice().sort() : [],
      lifecycleState: feature.lifecycleState || null,
      mappingStatus: traceability.mappingStatus || 'UNCLASSIFIED',
      registrySource: sourceRef(traceability.registry),
      specificationSources: refs.map(sourceRef).filter(Boolean),
      implementationEvidenceState: implementation.state || 'NOT_ESTABLISHED',
      implementationEvidenceReason: implementation.reason || null,
      subsystemStatusCandidates,
    };
    featureRecords.push(record);
    if (record.mappingStatus !== 'EXACT_FEATURE_CONTRACT') {
      gaps.push(gap(
        `feature-contract:${feature.id}`,
        'FEATURE_CONTRACT_TRACEABILITY',
        feature.id,
        `Feature contract mapping is ${record.mappingStatus}; no canonical contract was inferred or created.`,
        [record.registrySource, ...record.specificationSources].filter(Boolean),
      ));
    }
    if (record.implementationEvidenceState !== 'ESTABLISHED') {
      gaps.push(gap(
        `feature-evidence:${feature.id}`,
        'FEATURE_IMPLEMENTATION_EVIDENCE',
        feature.id,
        'Feature-scoped implementation evidence is not established by the canonical import.',
        [record.registrySource].filter(Boolean),
      ));
    }
  }

  for (const subsystem of subsystems) {
    if (!subsystem || typeof subsystem.id !== 'string' || !subsystem.id) continue;
    const evidence = subsystem.dependencyEvidence || {};
    const graphDeclared = Array.isArray(evidence.graphDependencies)
      ? evidence.graphDependencies.slice().sort()
      : Array.isArray(subsystem.dependencies) ? subsystem.dependencies.slice().sort() : [];
    const catalogDeclared = Array.isArray(evidence.catalogDeclaredDependencies)
      ? evidence.catalogDeclaredDependencies.slice().sort()
      : Array.isArray(subsystem.catalogDerivedDependencies)
        ? subsystem.catalogDerivedDependencies.slice().sort() : [];
    const record = {
      subsystemId: subsystem.id,
      graphEntryPresent: evidence.graphEntryPresent === true,
      graphDeclared,
      catalogDeclared,
      graphOnly: graphDeclared.filter((id) => !catalogDeclared.includes(id)),
      catalogOnly: catalogDeclared.filter((id) => !graphDeclared.includes(id)),
      unresolvedCatalogDeclarations: clone(subsystem.unresolvedCatalogDependencies || []),
      source: sourceRef(evidence.document ? evidence : subsystem.sourceRef),
    };
    dependencyRecords.push(record);
    if (!record.graphEntryPresent) {
      gaps.push(gap(
        `dependency-entry:${subsystem.id}`,
        'DEPENDENCY_GRAPH_ENTRY',
        subsystem.id,
        'The canonical dependency graph has no explicit entry for this subsystem.',
        [record.source].filter(Boolean),
      ));
    }
    if (record.graphOnly.length || record.catalogOnly.length) {
      gaps.push(gap(
        `dependency-mismatch:${subsystem.id}`,
        'DEPENDENCY_SOURCE_MISMATCH',
        subsystem.id,
        'Catalog declarations and typed dependency-graph declarations differ; neither source was silently rewritten.',
        [record.source].filter(Boolean),
      ));
    }
    if (record.unresolvedCatalogDeclarations.length) {
      gaps.push(gap(
        `dependency-unresolved:${subsystem.id}`,
        'DEPENDENCY_DECLARATION_UNRESOLVED',
        subsystem.id,
        'One or more catalog dependency declarations remain ambiguous.',
        [record.source].filter(Boolean),
      ));
    }
  }

  for (const finding of findings) {
    if (!finding || typeof finding.id !== 'string') continue;
    if (!String(finding.severity || '').startsWith('blocking') &&
        finding.status !== 'unresolved') continue;
    gaps.push(gap(
      `canonical-finding:${finding.id}`,
      'CANONICAL_IMPORT_FINDING',
      finding.id,
      finding.conclusion || 'Canonical import finding remains unresolved.',
      (finding.evidence || []).map(sourceRef).filter(Boolean),
    ));
  }

  featureRecords.sort((a, b) => a.featureId.localeCompare(b.featureId));
  dependencyRecords.sort((a, b) => a.subsystemId.localeCompare(b.subsystemId));
  gaps.sort((a, b) => a.id.localeCompare(b.id));
  const sourceDocuments = importMetadata.sourceDocuments || {};
  const summary = {
    featureCount: featureRecords.length,
    exactFeatureContractCount: featureRecords.filter((item) =>
      item.mappingStatus === 'EXACT_FEATURE_CONTRACT').length,
    implementationEvidenceEstablishedCount: featureRecords.filter((item) =>
      item.implementationEvidenceState === 'ESTABLISHED').length,
    subsystemStatusCandidateCount: featureRecords.reduce((total, item) =>
      total + item.subsystemStatusCandidates.length, 0),
    subsystemCount: dependencyRecords.length,
    dependencyGraphEntryCount: dependencyRecords.filter((item) => item.graphEntryPresent).length,
    dependencyMismatchCount: dependencyRecords.filter((item) =>
      item.graphOnly.length || item.catalogOnly.length).length,
    unresolvedGapCount: gaps.length,
    blockingGapCount: gaps.filter((item) =>
      item.kind === 'CANONICAL_IMPORT_FINDING' || item.kind === 'DEPENDENCY_SOURCE_MISMATCH').length,
  };
  const body = {
    schemaVersion: 1,
    status: gaps.length ? 'RECONCILED_WITH_GAPS' : 'RECONCILED',
    specificationVersion: importMetadata.specVersion || null,
    sourceDocuments: clone(sourceDocuments),
    summary,
    features: featureRecords,
    dependencies: dependencyRecords,
    gaps,
    authorityBoundary: {
      canonicalSourcesAreReadOnly: true,
      canonicalContractsWereNotCreatedOrModified: true,
      missingContractsRemainProposalOnly: true,
      lifecycleStatesWereNotAdvanced: true,
      tasksWereNotAdmittedOrExecuted: true,
      simulationKernelWorldStateWasNotAccessed: true,
      galaxyNetworkRemainsIndependent: true,
    },
  };
  return Object.freeze({ ...body, reconciliationDigest: sha256(stable(body)) });
}

function createControlPlaneReconciler({ masterSpec } = {}) {
  if (!masterSpec || typeof masterSpec.ingest !== 'function') {
    throw new TypeError('masterSpec.ingest is required');
  }
  return Object.freeze({
    reconcile() {
      const imported = masterSpec.ingest();
      if (!imported || !imported.canonicalArchitecture) {
        throw Object.assign(new Error('canonical architecture import unavailable'), {
          code: 'control_plane.canonical_import_unavailable',
        });
      }
      if (imported.canonicalImportIntegrity &&
          imported.canonicalImportIntegrity.completeSourceSet === false) {
        throw Object.assign(new Error('canonical source set is incomplete'), {
          code: 'control_plane.incomplete_source_set',
          paths: imported.missingCanonicalDocuments || [],
        });
      }
      return reconcileArchitecture(imported.canonicalArchitecture, imported);
    },
  });
}

module.exports = { createControlPlaneReconciler, reconcileArchitecture };

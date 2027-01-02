'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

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

function comparableDomainName(value) {
  return typeof value === 'string' ? value.trim().replace(/\s+/g, ' ').toLowerCase() : '';
}

function positiveSourceLines(value) {
  return Array.isArray(value)
    ? Array.from(new Set(value.filter((line) => Number.isSafeInteger(line) && line > 0)))
      .sort((a, b) => a - b)
    : [];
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

function remediationForGap(kind) {
  const rules = {
    HISTORICAL_SPECIFICATION_UNRESOLVED: {
      workType: 'SOURCE_RECONCILIATION',
      action: 'Resolve the historical statement against an authoritative source or retain it explicitly as unresolved.',
      requiredEvidence: ['authoritative_source_reference', 'source_line_or_section', 'content_digest', 'resolution_rationale'],
      completionCondition: 'The statement is source-backed and reconciled, or remains explicitly unresolved with its provenance intact.',
    },
    DEPENDENCY_SOURCE_MISMATCH: {
      workType: 'DEPENDENCY_RECONCILIATION',
      action: 'Reconcile the catalog declaration with the typed dependency graph without silently changing either source.',
      requiredEvidence: ['catalog_source_reference', 'dependency_graph_reference', 'explicit_resolution_record'],
      completionCondition: 'Catalog and graph agree, or the documented conflict remains visible as an unresolved gap.',
    },
    DEPENDENCY_NEGATION_GRAPH_CONTRADICTION: {
      workType: 'DEPENDENCY_RECONCILIATION',
      action: 'Resolve the contradiction between a negative dependency declaration and a positive graph edge.',
      requiredEvidence: ['negative_declaration_source', 'graph_edge_source', 'explicit_resolution_record'],
      completionCondition: 'The contradiction is resolved in source records and the rebuilt graph contains no unsupported edge.',
    },
    INTERACTION_UNKNOWN_SUBSYSTEM_ENDPOINT: {
      workType: 'INTERACTION_CONTRACT_RECONCILIATION',
      action: 'Map the interaction endpoint to a canonical subsystem ID or preserve it as explicitly unresolved.',
      requiredEvidence: ['interaction_source_reference', 'canonical_subsystem_id_or_unresolved_decision'],
      completionCondition: 'Both endpoints have canonical identity or an explicit unresolved record.',
    },
    INTERACTION_ENDPOINT_MAPPING_INCOMPLETE: {
      workType: 'INTERACTION_CONTRACT_RECONCILIATION',
      action: 'Complete producer and consumer endpoint mapping using canonical subsystem identities.',
      requiredEvidence: ['producer_subsystem_id', 'consumer_subsystem_id', 'source_reference'],
      completionCondition: 'Producer and consumer resolve to canonical subsystem IDs.',
    },
    INTERACTION_CONTRACT_METADATA_INCOMPLETE: {
      workType: 'INTERACTION_CONTRACT_RECONCILIATION',
      action: 'Complete the interaction contract metadata from the authoritative interaction specification.',
      requiredEvidence: ['producer', 'consumer', 'contract', 'authority_rule', 'source_reference'],
      completionCondition: 'The interaction record contains its contract and authority boundary with provenance.',
    },
    SUBSYSTEM_OWNER_MISSING: {
      workType: 'OWNERSHIP_RECONCILIATION',
      action: 'Establish the subsystem owner in the canonical ownership source; do not infer an owner from implementation activity.',
      requiredEvidence: ['canonical_owner_record', 'owner_scope', 'source_reference'],
      completionCondition: 'A canonical owner record exists, or the missing owner remains explicitly unresolved.',
    },
    FEATURE_SUBSYSTEM_MAPPING_MISSING: {
      workType: 'FEATURE_TRACEABILITY',
      action: 'Map the feature to its owning subsystem using an exact canonical registry reference.',
      requiredEvidence: ['feature_id', 'subsystem_id', 'feature_registry_reference', 'subsystem_specification_reference'],
      completionCondition: 'The feature has an exact, source-backed subsystem mapping.',
    },
    FEATURE_UNKNOWN_SUBSYSTEM_REFERENCE: {
      workType: 'FEATURE_TRACEABILITY',
      action: 'Resolve the unknown subsystem reference against the canonical subsystem catalog; do not infer an alias.',
      requiredEvidence: ['feature_id', 'raw_subsystem_reference', 'canonical_subsystem_id_or_unresolved_decision', 'source_reference'],
      completionCondition: 'Every subsystem reference resolves to a canonical ID or remains explicitly unresolved.',
    },
    FEATURE_CONTRACT_TRACEABILITY: {
      workType: 'FEATURE_CONTRACT_RECONCILIATION',
      action: 'Locate an exact feature-level contract in the authoritative subsystem specification.',
      requiredEvidence: ['feature_id', 'exact_contract_section', 'subsystem_specification_digest'],
      completionCondition: 'The feature has an exact contract reference; contextual or grouped mentions are not treated as closure.',
    },
    FEATURE_IMPLEMENTATION_EVIDENCE: {
      workType: 'IMPLEMENTATION_EVIDENCE',
      action: 'Collect feature-scoped implementation evidence and validate it through the declared evidence process.',
      requiredEvidence: ['feature_id', 'artifact_path', 'artifact_digest', 'verification_record'],
      completionCondition: 'Evidence is independently verified; documentary status alone does not promote lifecycle state.',
    },
    FEATURE_EVIDENCE_CANDIDATE_REQUIRES_VERIFICATION: {
      workType: 'IMPLEMENTATION_EVIDENCE',
      action: 'Validate each discovered evidence candidate against its artifact, scope, digest and acceptance criteria.',
      requiredEvidence: ['feature_id', 'artifact_path', 'artifact_digest', 'independent_verification_record'],
      completionCondition: 'The candidate is accepted by the evidence verifier or explicitly rejected with reasons.',
    },
    SUBSYSTEM_WITHOUT_FEATURE_MAPPING: {
      workType: 'FEATURE_TRACEABILITY',
      action: 'Identify the canonical feature records owned by the subsystem or document the subsystem-level capability boundary.',
      requiredEvidence: ['subsystem_id', 'feature_registry_rows_or_explicit_boundary', 'source_reference'],
      completionCondition: 'Subsystem capability coverage is represented by canonical feature records or an explicit documented boundary.',
    },
    GLOBAL_DOMAIN_WITHOUT_SUBSYSTEM: {
      workType: 'DOMAIN_SUBSYSTEM_RECONCILIATION',
      action: 'Map the Global Master Plan domain to an exact canonical subsystem ID or record the missing subsystem as unresolved.',
      requiredEvidence: ['global_domain_id', 'canonical_subsystem_id_or_unresolved_decision', 'source_reference'],
      completionCondition: 'Every domain has an exact subsystem identity mapping or a visible unresolved gap.',
    },
    SUBSYSTEM_WITHOUT_GLOBAL_DOMAIN: {
      workType: 'DOMAIN_SUBSYSTEM_RECONCILIATION',
      action: 'Reconcile the subsystem against the explicit Global Master Plan domain register without inventing domain aliases.',
      requiredEvidence: ['subsystem_id', 'global_domain_id_or_extension_classification', 'source_reference'],
      completionCondition: 'The subsystem is assigned to an explicit domain or classified as a documented extension.',
    },
    GLOBAL_DOMAIN_NAME_SUBSYSTEM_MISMATCH: {
      workType: 'DOMAIN_SUBSYSTEM_RECONCILIATION',
      action: 'Reconcile the domain and subsystem names while preserving their canonical IDs and source history.',
      requiredEvidence: ['global_domain_source', 'subsystem_catalog_source', 'explicit_name_resolution'],
      completionCondition: 'Names are consistent or the documented distinction is explicit.',
    },
    GLOBAL_DOMAIN_NAME_SUBSYSTEM_NAME_MISSING: {
      workType: 'DOMAIN_SUBSYSTEM_RECONCILIATION',
      action: 'Add or resolve the missing canonical name in its authoritative source.',
      requiredEvidence: ['domain_or_subsystem_id', 'authoritative_name_source'],
      completionCondition: 'The canonical domain and subsystem names are present and traceable.',
    },
    ROADMAP_MILESTONE_PREREQUISITE_CYCLE: {
      workType: 'ROADMAP_DEPENDENCY_RECONCILIATION',
      action: 'Resolve the directed prerequisite cycle without deleting source declarations silently.',
      requiredEvidence: ['cycle_member_ids', 'roadmap_source_references', 'explicit_dependency_resolution'],
      completionCondition: 'The canonical milestone prerequisite graph is acyclic or the cycle is explicitly retained as unresolved.',
    },
    ROADMAP_MILESTONE_PREREQUISITE_MISMATCH: {
      workType: 'ROADMAP_DEPENDENCY_RECONCILIATION',
      action: 'Reconcile roadmap prerequisites with the acceptance-matrix prerequisite record.',
      requiredEvidence: ['roadmap_prerequisite_source', 'acceptance_matrix_source', 'explicit_resolution'],
      completionCondition: 'Both canonical sources agree or their conflict is explicitly unresolved.',
    },
    ROADMAP_MILESTONE_PREREQUISITE_UNRESOLVED: {
      workType: 'ROADMAP_DEPENDENCY_RECONCILIATION',
      action: 'Resolve prerequisite identifiers and descriptive text against canonical milestone IDs.',
      requiredEvidence: ['milestone_id', 'raw_prerequisite_text', 'resolved_milestone_ids_or_unresolved_decision'],
      completionCondition: 'Prerequisite text is fully resolved or explicitly retained as unresolved.',
    },
    ROADMAP_WORKSTREAM_MISSING: {
      workType: 'ROADMAP_COVERAGE_RECONCILIATION',
      action: 'Add or locate the canonical workstream row for the subsystem without changing implementation status.',
      requiredEvidence: ['subsystem_id', 'canonical_workstream_reference_or_explicit_exclusion'],
      completionCondition: 'Every in-scope subsystem has a canonical workstream or a documented exclusion.',
    },
    ROADMAP_WORKSTREAM_UNKNOWN_SUBSYSTEM: {
      workType: 'ROADMAP_COVERAGE_RECONCILIATION',
      action: 'Resolve the workstream subsystem reference against the canonical subsystem catalog.',
      requiredEvidence: ['raw_subsystem_reference', 'canonical_subsystem_id_or_unresolved_decision', 'roadmap_source'],
      completionCondition: 'The workstream references a canonical subsystem ID or remains explicitly unresolved.',
    },
    ROADMAP_DEPENDENCY_ANCHOR_MISSING: {
      workType: 'ROADMAP_DEPENDENCY_RECONCILIATION',
      action: 'Declare the authoritative dependency anchor for the subsystem workstream or document why no anchor applies.',
      requiredEvidence: ['subsystem_id', 'dependency_anchor_source_or_explicit_exemption'],
      completionCondition: 'The workstream has a source-backed dependency anchor or an explicit exemption.',
    },
    ROADMAP_DEPENDENCY_ANCHOR_UNKNOWN_IDENTIFIERS: {
      workType: 'ROADMAP_DEPENDENCY_RECONCILIATION',
      action: 'Resolve unknown identifiers in the roadmap dependency anchor against canonical subsystem and milestone registries.',
      requiredEvidence: ['raw_dependency_anchor', 'canonical_ids_or_unresolved_decision', 'roadmap_source'],
      completionCondition: 'All dependency identifiers resolve to canonical IDs or remain explicitly unresolved.',
    },
    ROADMAP_DEPENDENCY_ANCHOR_UNRESOLVED_TEXT: {
      workType: 'ROADMAP_DEPENDENCY_RECONCILIATION',
      action: 'Reconcile descriptive dependency text into explicit edges only when the source identifies the dependency unambiguously.',
      requiredEvidence: ['raw_dependency_text', 'explicit_dependency_edge_or_unresolved_decision', 'roadmap_source'],
      completionCondition: 'Dependency text is represented by source-backed edges or preserved as unresolved text.',
    },
    ROADMAP_DEPENDENCY_CYCLE: {
      workType: 'ROADMAP_DEPENDENCY_RECONCILIATION',
      action: 'Resolve the directed workstream dependency cycle while preserving the source declarations and audit trail.',
      requiredEvidence: ['cycle_member_subsystem_ids', 'dependency_source_references', 'explicit_resolution'],
      completionCondition: 'The roadmap dependency graph is acyclic or the cycle remains explicitly unresolved.',
    },
    ROADMAP_TYPED_GRAPH_MISMATCH: {
      workType: 'DEPENDENCY_RECONCILIATION',
      action: 'Reconcile roadmap-derived dependencies with the typed canonical Dependency Graph.',
      requiredEvidence: ['roadmap_dependency_source', 'typed_graph_source', 'explicit_resolution_record'],
      completionCondition: 'The two dependency representations agree or their conflict remains visible.',
    },
    ROADMAP_CATALOG_MISMATCH: {
      workType: 'DEPENDENCY_RECONCILIATION',
      action: 'Reconcile roadmap-derived dependencies with the subsystem catalog declarations.',
      requiredEvidence: ['roadmap_dependency_source', 'catalog_dependency_source', 'explicit_resolution_record'],
      completionCondition: 'The roadmap and catalog dependency declarations agree or remain explicitly unresolved.',
    },
    DEPENDENCY_DECLARATION_UNRESOLVED: {
      workType: 'DEPENDENCY_RECONCILIATION',
      action: 'Resolve ambiguous dependency declarations without converting descriptive text into unsupported graph edges.',
      requiredEvidence: ['catalog_dependency_source', 'resolved_subsystem_ids_or_unresolved_decision'],
      completionCondition: 'Every dependency declaration is resolved or explicitly preserved as unresolved.',
    },
    DEPENDENCY_GRAPH_ENTRY: {
      workType: 'DEPENDENCY_RECONCILIATION',
      action: 'Add or locate the subsystem entry in the canonical typed Dependency Graph.',
      requiredEvidence: ['subsystem_id', 'dependency_graph_entry_or_explicit_exemption', 'source_reference'],
      completionCondition: 'Every in-scope subsystem has a canonical dependency-graph entry or explicit exemption.',
    },
    GLOBAL_MASTER_PLAN_DOMAIN_COUNT_MISMATCH: {
      workType: 'DOMAIN_SUBSYSTEM_RECONCILIATION',
      action: 'Reconcile the explicit Global Master Plan domain register against the canonical subsystem catalog and approved extensions.',
      requiredEvidence: ['global_domain_register', 'subsystem_catalog', 'extension_classification_or_resolution'],
      completionCondition: 'Domain and subsystem counts reconcile under the canonical inclusion rules.',
    },
    CANONICAL_IMPORT_FINDING: {
      workType: 'CANONICAL_SOURCE_RECONCILIATION',
      action: 'Resolve the canonical ingestor finding at its authoritative source location.',
      requiredEvidence: ['finding_id', 'authoritative_source_reference', 'source_digest', 'resolution_record'],
      completionCondition: 'The finding is resolved at source or remains explicitly blocking with provenance.',
    },
    ROADMAP_MILESTONE_ACCEPTANCE_RECONCILIATION: {
      workType: 'MILESTONE_ACCEPTANCE_RECONCILIATION',
      action: 'Reconcile the roadmap milestone with its acceptance-matrix record without inferring acceptance.',
      requiredEvidence: ['milestone_id', 'roadmap_milestone_source', 'acceptance_matrix_source', 'explicit_resolution'],
      completionCondition: 'The milestone and acceptance matrix agree, and acceptance remains evidence-backed.',
    },
    ROADMAP_MILESTONE_DUPLICATE_ID: {
      workType: 'ROADMAP_IDENTITY_RECONCILIATION',
      action: 'Resolve duplicate milestone IDs at the canonical source while preserving historical references.',
      requiredEvidence: ['duplicate_milestone_id', 'all_source_locations', 'canonical_resolution'],
      completionCondition: 'Each milestone ID is unique or duplicate source rows remain explicitly unresolved.',
    },
    ROADMAP_WORKSTREAM_DUPLICATE_SUBSYSTEM: {
      workType: 'ROADMAP_IDENTITY_RECONCILIATION',
      action: 'Reconcile duplicate workstream rows for the subsystem without silently merging conflicting declarations.',
      requiredEvidence: ['subsystem_id', 'all_workstream_source_rows', 'canonical_resolution'],
      completionCondition: 'The subsystem has one canonical workstream record or an explicit unresolved conflict.',
    },
    GAL_NET_SHARED_INFRA_IDENTITY_AUTHORITY_BOUNDARY_UNRESOLVED: {
      workType: 'NETWORK_AUTHORITY_RECONCILIATION',
      action: 'Establish GAL-NET as the node-identity authority and SHARED-INFRA as key-custody infrastructure in canonical ownership sources.',
      requiredEvidence: ['gal_net_identity_authority_source', 'shared_infra_key_custody_source', 'explicit_authority_boundary'],
      completionCondition: 'Node identity authority and key custody are separately assigned with traceable source authority.',
    },
    UNKNOWN_FEATURE_EVIDENCE_REFERENCE: {
      workType: 'IMPLEMENTATION_EVIDENCE_RECONCILIATION',
      action: 'Resolve the feature identifier referenced by the evidence artifact against the canonical Feature Registry.',
      requiredEvidence: ['artifact_path', 'artifact_digest', 'canonical_feature_id_or_unresolved_decision'],
      completionCondition: 'The artifact references a registered feature or remains explicitly unassigned.',
    },
  };
  return rules[kind] || {
    workType: 'ARCHITECTURE_RECONCILIATION',
    action: 'Resolve the source-backed gap without promoting a proposal to admitted or implemented status.',
    requiredEvidence: ['authoritative_source_reference', 'explicit_resolution_record'],
    completionCondition: 'The gap is resolved against canonical sources and the reconciliation report is regenerated.',
  };
}

function scanStructuredEvidenceArtifacts(evidenceRoot, knownFeatureIds, limits = {}) {
  if (typeof evidenceRoot !== 'string' || !path.isAbsolute(evidenceRoot)) {
    return {
      status: 'NOT_CONFIGURED', artifactsScanned: 0, bytesScanned: 0,
      skipped: [], candidates: [],
    };
  }
  if (!fs.existsSync(evidenceRoot)) {
    return {
      status: 'NOT_FOUND', artifactsScanned: 0, bytesScanned: 0,
      skipped: [], candidates: [],
    };
  }
  const root = fs.realpathSync(evidenceRoot);
  const maxFiles = Number.isInteger(limits.maxFiles) ? limits.maxFiles : 512;
  const maxFileBytes = Number.isInteger(limits.maxFileBytes) ? limits.maxFileBytes : 5 * 1024 * 1024;
  const maxTotalBytes = Number.isInteger(limits.maxTotalBytes) ? limits.maxTotalBytes : 32 * 1024 * 1024;
  const maxNodesPerFile = Number.isInteger(limits.maxNodesPerFile) ? limits.maxNodesPerFile : 20000;
  const known = new Set(knownFeatureIds);
  const files = [];
  const skipped = [];
  let truncated = false;

  function walk(directory) {
    if (files.length + skipped.length >= maxFiles) {
      truncated = true;
      return;
    }
    const entries = fs.readdirSync(directory, { withFileTypes: true })
      .sort((a, b) => a.name.localeCompare(b.name));
    for (const entry of entries) {
      if (files.length + skipped.length >= maxFiles) {
        truncated = true;
        return;
      }
      const filename = path.join(directory, entry.name);
      if (entry.isSymbolicLink()) {
        skipped.push({ path: path.relative(root, filename).split(path.sep).join('/'), reason: 'SYMLINK_NOT_FOLLOWED' });
      } else if (entry.isDirectory()) {
        walk(filename);
      } else if (entry.isFile() && entry.name.toLowerCase().endsWith('.json')) {
        const relative = path.relative(root, filename).split(path.sep).join('/');
        const stat = fs.statSync(filename);
        if (stat.size > maxFileBytes) {
          skipped.push({ path: relative, reason: 'FILE_SIZE_LIMIT', bytes: stat.size });
        } else files.push({ filename, relative, bytes: stat.size });
      }
    }
  }
  walk(root);

  const candidateMap = new Map();
  let bytesScanned = 0;
  for (const file of files) {
    if (bytesScanned + file.bytes > maxTotalBytes) {
      skipped.push({ path: file.relative, reason: 'TOTAL_SIZE_LIMIT', bytes: file.bytes });
      truncated = true;
      continue;
    }
    let raw;
    let parsed;
    try {
      raw = fs.readFileSync(file.filename);
      parsed = JSON.parse(raw.toString('utf8'));
    } catch (error) {
      skipped.push({
        path: file.relative,
        reason: error instanceof SyntaxError ? 'INVALID_JSON' : 'READ_ERROR',
      });
      continue;
    }
    bytesScanned += raw.length;
    const artifactDigest = sha256(raw);
    let nodes = 0;
    const visit = (value, pointer = '', depth = 0) => {
      if (!value || typeof value !== 'object' || depth > 12 || nodes >= maxNodesPerFile) return;
      nodes += 1;
      if (Array.isArray(value)) {
        value.forEach((item, index) => visit(item, `${pointer}/${index}`, depth + 1));
        return;
      }
      const explicitIds = [];
      for (const key of ['featureId', 'canonicalFeatureId', 'feature_id']) {
        if (typeof value[key] === 'string') explicitIds.push(value[key]);
      }
      for (const key of ['featureIds', 'canonicalFeatureIds', 'feature_ids']) {
        if (Array.isArray(value[key])) explicitIds.push(...value[key].filter((item) => typeof item === 'string'));
      }
      for (const featureId of new Set(explicitIds)) {
        if (!/^F-[A-Z0-9]+(?:-[A-Z0-9]+)+$/.test(featureId)) continue;
        const key = `${file.relative}:${featureId}`;
        if (!candidateMap.has(key)) candidateMap.set(key, {
          featureId,
          artifactPath: `evidence/${file.relative}`,
          artifactDigest,
          jsonPointers: [],
          declaredStatusSignals: [],
          classification: known.has(featureId)
            ? 'EXPLICIT_FEATURE_REFERENCE_CANDIDATE'
            : 'UNKNOWN_FEATURE_REFERENCE',
          verificationState: 'NOT_VERIFIED_BY_DISCOVERY',
        });
        const candidate = candidateMap.get(key);
        candidate.jsonPointers.push(pointer);
        for (const statusKey of ['status', 'evidentiaryStatus', 'verificationStatus']) {
          if (typeof value[statusKey] === 'string' && value[statusKey].trim()) {
            candidate.declaredStatusSignals.push({
              key: statusKey, value: value[statusKey].slice(0, 160),
            });
          }
        }
        if (typeof value.passed === 'boolean') {
          candidate.declaredStatusSignals.push({ key: 'passed', value: value.passed });
        }
      }
      for (const [key, item] of Object.entries(value)) {
        if (key === 'featureId' || key === 'canonicalFeatureId' || key === 'feature_id' ||
            key === 'featureIds' || key === 'canonicalFeatureIds' || key === 'feature_ids') continue;
        visit(item, `${pointer}/${key.replace(/~/g, '~0').replace(/\//g, '~1')}`, depth + 1);
      }
    };
    visit(parsed);
    if (nodes >= maxNodesPerFile) {
      skipped.push({ path: file.relative, reason: 'JSON_NODE_LIMIT', maxNodesPerFile });
    }
  }
  const candidates = Array.from(candidateMap.values())
    .map((item) => ({
      ...item,
      jsonPointers: Array.from(new Set(item.jsonPointers)).sort(),
      declaredStatusSignals: item.declaredStatusSignals.sort((a, b) =>
        a.key.localeCompare(b.key) || String(a.value).localeCompare(String(b.value))),
    }))
    .sort((a, b) => a.featureId.localeCompare(b.featureId) ||
      a.artifactPath.localeCompare(b.artifactPath));
  return {
    status: skipped.length || truncated ? 'PARTIAL_BOUNDED_SCAN' : 'COMPLETE_BOUNDED_SCAN',
    artifactsScanned: files.length - skipped.filter((item) =>
      ['INVALID_JSON', 'READ_ERROR', 'TOTAL_SIZE_LIMIT'].includes(item.reason)).length,
    bytesScanned,
    skipped,
    candidates,
  };
}

function resolveJsonPointer(document, pointer) {
  if (pointer === '') return document;
  if (typeof pointer !== 'string' || !pointer.startsWith('/')) return undefined;
  return pointer.slice(1).split('/').reduce((current, encoded) => {
    const key = encoded.replace(/~1/g, '/').replace(/~0/g, '~');
    if (current === null || typeof current !== 'object' ||
        !Object.prototype.hasOwnProperty.call(current, key)) return undefined;
    return current[key];
  }, document);
}

function validateSourceReferences(sourceData, sourceDigests, repositoryRoot) {
  if (!Array.isArray(sourceData) || !sourceData.length) {
    return { status: 'MISSING_SOURCE_DATA', records: [] };
  }
  if (typeof repositoryRoot !== 'string' || !path.isAbsolute(repositoryRoot) ||
      !fs.existsSync(repositoryRoot)) {
    return { status: 'REPOSITORY_ROOT_UNAVAILABLE', records: [] };
  }
  const root = fs.realpathSync(repositoryRoot);
  const records = sourceData.map((entry) => {
    if (typeof entry !== 'string' || !entry.trim()) {
      return { reference: entry, status: 'INVALID_SOURCE_REFERENCE' };
    }
    const reference = entry.trim();
    if (/\s/.test(reference) || reference.includes('://') ||
        path.isAbsolute(reference) || reference.includes('\\')) {
      return { reference, status: 'DESCRIPTIVE_OR_UNSAFE_REFERENCE' };
    }
    const segments = reference.split('/');
    if (segments.some((part) => !part || part === '.' || part === '..')) {
      return { reference, status: 'UNSAFE_SOURCE_PATH' };
    }
    const filename = path.resolve(root, ...segments);
    const relative = path.relative(root, filename);
    if (relative.startsWith('..') || path.isAbsolute(relative)) {
      return { reference, status: 'SOURCE_PATH_ESCAPES_REPOSITORY' };
    }
    try {
      const stat = fs.lstatSync(filename);
      if (!stat.isFile() || stat.isSymbolicLink()) {
        return { reference, status: 'SOURCE_NOT_REGULAR_FILE' };
      }
      const real = fs.realpathSync(filename);
      const realRelative = path.relative(root, real);
      if (realRelative.startsWith('..') || path.isAbsolute(realRelative)) {
        return { reference, status: 'SOURCE_PATH_ESCAPES_REPOSITORY' };
      }
      const digest = sha256(fs.readFileSync(filename));
      const expected = sourceDigests && typeof sourceDigests === 'object'
        ? sourceDigests[reference] : null;
      if (typeof expected !== 'string' || !/^[a-f0-9]{64}$/i.test(expected)) {
        return { reference, status: 'SOURCE_DIGEST_MISSING', actualDigest: digest };
      }
      if (expected.toLowerCase() !== digest) {
        return { reference, status: 'SOURCE_DIGEST_MISMATCH', expectedDigest: expected, actualDigest: digest };
      }
      return { reference, status: 'SOURCE_DIGEST_VERIFIED', actualDigest: digest };
    } catch (_) {
      return { reference, status: 'SOURCE_NOT_FOUND' };
    }
  });
  const statuses = new Set(records.map((item) => item.status));
  return {
    status: statuses.size === 1 && statuses.has('SOURCE_DIGEST_VERIFIED')
      ? 'VERIFIED' : 'INCOMPLETE_OR_REJECTED',
    records,
  };
}

function validateEvidenceCandidate(candidate, evidenceRoot, repositoryRoot) {
  const problems = [];
  const missing = [];
  if (!candidate || typeof candidate !== 'object' ||
      typeof candidate.featureId !== 'string' ||
      typeof candidate.artifactPath !== 'string' ||
      typeof candidate.artifactDigest !== 'string' ||
      !Array.isArray(candidate.jsonPointers) || !candidate.jsonPointers.length) {
    return {
      migrationStatus: 'REJECTED_INVALID_CANDIDATE',
      featureId: candidate && candidate.featureId || null,
      problems: ['candidate_shape_invalid'],
      missing: [],
      lifecyclePromotion: false,
    };
  }
  if (typeof evidenceRoot !== 'string' || !path.isAbsolute(evidenceRoot)) {
    return {
      migrationStatus: 'NOT_VALIDATED_ROOT_UNAVAILABLE',
      featureId: candidate.featureId,
      problems: ['evidence_root_unavailable'],
      missing: ['trusted_evidence_root'],
      lifecyclePromotion: false,
    };
  }
  const root = fs.realpathSync(evidenceRoot);
  if (!candidate.artifactPath.startsWith('evidence/')) {
    problems.push('artifact_path_outside_evidence_root');
  }
  const relative = candidate.artifactPath.slice('evidence/'.length);
  const segments = relative.split(/[\\/]/);
  if (!relative || path.isAbsolute(relative) ||
      segments.some((part) => !part || part === '.' || part === '..')) {
    problems.push('artifact_path_invalid');
  }
  if (problems.length) {
    return {
      migrationStatus: 'REJECTED_UNSAFE_PATH',
      featureId: candidate.featureId,
      problems,
      missing: [],
      lifecyclePromotion: false,
    };
  }
  const filename = path.resolve(root, ...segments);
  const resolved = path.resolve(filename);
  const relativeToRoot = path.relative(root, resolved);
  if (relativeToRoot.startsWith('..') || path.isAbsolute(relativeToRoot)) {
    return {
      migrationStatus: 'REJECTED_UNSAFE_PATH',
      featureId: candidate.featureId,
      problems: ['resolved_path_escapes_evidence_root'],
      missing: [],
      lifecyclePromotion: false,
    };
  }
  let raw;
  let document;
  try {
    const stat = fs.lstatSync(filename);
    if (!stat.isFile() || stat.isSymbolicLink()) throw new Error('not_regular_file');
    const real = fs.realpathSync(filename);
    const realRelative = path.relative(root, real);
    if (realRelative.startsWith('..') || path.isAbsolute(realRelative)) {
      throw new Error('resolved_path_escapes_evidence_root');
    }
    raw = fs.readFileSync(filename);
    if (sha256(raw) !== candidate.artifactDigest) {
      return {
        migrationStatus: 'REJECTED_DIGEST_MISMATCH',
        featureId: candidate.featureId,
        problems: ['artifact_digest_mismatch'],
        missing: [],
        lifecyclePromotion: false,
      };
    }
    document = JSON.parse(raw.toString('utf8'));
  } catch (error) {
    return {
      migrationStatus: 'REJECTED_ARTIFACT_UNAVAILABLE_OR_INVALID',
      featureId: candidate.featureId,
      problems: [error.message === 'not_regular_file' ? 'artifact_not_regular_file' :
        error.message === 'resolved_path_escapes_evidence_root' ? error.message :
          error instanceof SyntaxError ? 'artifact_invalid_json' : 'artifact_unavailable'],
      missing: [],
      lifecyclePromotion: false,
    };
  }
  if (!document || typeof document !== 'object' || Array.isArray(document) ||
      typeof document.schema !== 'string' || !document.schema.trim()) {
    problems.push('evidence_schema_missing');
  }
  if (!Array.isArray(document.sourceData) || !document.sourceData.length) {
    missing.push('source_data_provenance');
  }
  const sourceReferences = validateSourceReferences(document.sourceData, document.sourceDigests, repositoryRoot);
  if (sourceReferences.status !== 'VERIFIED') missing.push('source_reference_paths_and_digests');
  const evidencePayloadPresent = Object.prototype.hasOwnProperty.call(document, 'evidence') ||
    Object.prototype.hasOwnProperty.call(document, 'assertions') ||
    Object.prototype.hasOwnProperty.call(document, 'passed');
  if (!evidencePayloadPresent) missing.push('evidence_or_assertion_payload');
  const pointers = [];
  for (const pointer of candidate.jsonPointers) {
    const bound = resolveJsonPointer(document, pointer);
    if (!bound || typeof bound !== 'object' || Array.isArray(bound)) continue;
    const ids = [
      bound.featureId, bound.canonicalFeatureId, bound.feature_id,
      ...(Array.isArray(bound.featureIds) ? bound.featureIds : []),
      ...(Array.isArray(bound.canonicalFeatureIds) ? bound.canonicalFeatureIds : []),
      ...(Array.isArray(bound.feature_ids) ? bound.feature_ids : []),
    ];
    if (ids.includes(candidate.featureId)) pointers.push(pointer);
  }
  if (!pointers.length) problems.push('exact_feature_binding_not_reproducible');
  const runId = Number.isInteger(document.workflowRunId) ? document.workflowRunId :
    document.workflow && Number.isInteger(document.workflow.runId) ? document.workflow.runId : null;
  const headCommit = typeof document.headCommit === 'string' ? document.headCommit :
    document.workflow && typeof document.workflow.headCommit === 'string'
      ? document.workflow.headCommit : null;
  const workflowUrl = typeof document.workflowRun === 'string' ? document.workflowRun :
    document.workflow && typeof document.workflow.url === 'string' ? document.workflow.url : null;
  const conclusion = document.workflow && typeof document.workflow.conclusion === 'string'
    ? document.workflow.conclusion : null;
  if (!Number.isInteger(runId) || runId <= 0) missing.push('workflow_run_id');
  if (!workflowUrl) missing.push('workflow_run_url');
  else if (!/^https:\/\/github\.com\/[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+\/actions\/runs\/\d+$/.test(workflowUrl)) {
    problems.push('workflow_run_url_invalid');
  }
  if (!/^[a-f0-9]{40}$/i.test(headCommit || '')) missing.push('head_commit_claim');
  if (!conclusion) missing.push('workflow_conclusion');
  else if (conclusion !== 'success') problems.push('workflow_run_not_successful');
  return {
    migrationStatus: problems.length ? 'REJECTED_SCHEMA_OR_BINDING' :
      missing.length ? 'CANDIDATE_FIELDS_PRESENT_PROVENANCE_INCOMPLETE'
        : 'CANDIDATE_ARTIFACT_FIELDS_PRESENT_REVIEW_REQUIRED',
    featureId: candidate.featureId,
    artifactPath: candidate.artifactPath,
    artifactDigest: candidate.artifactDigest,
    schema: typeof document.schema === 'string' ? document.schema : null,
    verifiedJsonPointers: pointers.sort(),
    workflowRunId: runId,
    workflowRunUrl: workflowUrl,
    headCommit,
    workflowConclusion: conclusion,
    sourceReferences,
    problems,
    missing,
    independentAcceptance: 'NOT_ESTABLISHED',
    lifecyclePromotion: false,
  };
}

function createPublicGitHubActionsVerifier({
  repositoryFullName,
  workflowPath,
  fetchImpl = typeof fetch === 'function' ? fetch : null,
} = {}) {
  if (typeof repositoryFullName !== 'string' ||
      !/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repositoryFullName) ||
      typeof workflowPath !== 'string' || !workflowPath.startsWith('.github/workflows/') ||
      workflowPath.includes('..') || typeof fetchImpl !== 'function') {
    throw new TypeError('public GitHub verifier requires repository, workflow path and fetch implementation');
  }
  return Object.freeze({
    async verifyWorkflowRun({ runId, expectedHeadSha, expectedWorkflowRunUrl }) {
      if (!Number.isInteger(runId) || runId <= 0) {
        return { verified: false, reason: 'invalid_run_id' };
      }
      const url = `https://api.github.com/repos/${repositoryFullName}/actions/runs/${runId}`;
      let response;
      let data;
      try {
        response = await fetchImpl(url, {
          method: 'GET',
          headers: {
            Accept: 'application/vnd.github+json',
            'X-GitHub-Api-Version': '2022-11-28',
            'User-Agent': 'AI-Galaxy-Evidence-Verifier',
          },
        });
        if (!response || response.ok !== true) {
          return { verified: false, reason: 'github_api_request_failed' };
        }
        data = await response.json();
      } catch (_) {
        return { verified: false, reason: 'github_api_unavailable' };
      }
      const observedRepository = data && data.repository &&
        typeof data.repository.full_name === 'string' ? data.repository.full_name : null;
      const exact = data && data.id === runId &&
        observedRepository === repositoryFullName &&
        data.path === workflowPath &&
        String(data.head_sha || '').toLowerCase() === String(expectedHeadSha || '').toLowerCase() &&
        data.status === 'completed' &&
        data.conclusion === 'success' &&
        data.html_url === expectedWorkflowRunUrl;
      return {
        verified: exact,
        repositoryFullName: observedRepository,
        workflowPath: data && data.path || null,
        runId: data && data.id || null,
        headSha: data && data.head_sha || null,
        status: data && data.status || null,
        conclusion: data && data.conclusion || null,
        htmlUrl: data && data.html_url || null,
        reason: exact ? null : 'github_run_fields_do_not_match_claim',
      };
    },
  });
}

function createTrustedCiEvidenceVerifier({ adapter, repositoryFullName, workflowPath } = {}) {
  if (typeof repositoryFullName !== 'string' || !/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repositoryFullName) ||
      typeof workflowPath !== 'string' || !workflowPath.startsWith('.github/workflows/') ||
      workflowPath.includes('..')) {
    throw new TypeError('trusted repository and workflow path are required');
  }
  return Object.freeze({
    async verify(validation) {
      if (!adapter || typeof adapter.verifyWorkflowRun !== 'function') {
        return { status: 'NOT_CONFIGURED', independentAcceptance: 'NOT_ESTABLISHED', lifecyclePromotion: false };
      }
      if (!validation || !Number.isInteger(validation.workflowRunId) ||
          typeof validation.workflowRunUrl !== 'string' ||
          typeof validation.headCommit !== 'string') {
        return { status: 'LOCAL_CLAIMS_INCOMPLETE', independentAcceptance: 'NOT_ESTABLISHED', lifecyclePromotion: false };
      }
      const match = validation.workflowRunUrl.match(
        /^https:\/\/github\.com\/([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+)\/actions\/runs\/(\d+)$/);
      if (!match || `${match[1]}/${match[2]}` !== repositoryFullName ||
          Number(match[3]) !== validation.workflowRunId) {
        return { status: 'CI_RUN_CLAIM_MISMATCH', independentAcceptance: 'NOT_ESTABLISHED', lifecyclePromotion: false };
      }
      let observed;
      try {
        observed = await adapter.verifyWorkflowRun({
          repositoryFullName,
          workflowPath,
          runId: validation.workflowRunId,
          expectedHeadSha: validation.headCommit,
          expectedWorkflowRunUrl: validation.workflowRunUrl,
        });
      } catch (_) {
        return { status: 'VERIFIER_ERROR', independentAcceptance: 'NOT_ESTABLISHED', lifecyclePromotion: false };
      }
      const exact = observed && observed.verified === true &&
        observed.repositoryFullName === repositoryFullName &&
        observed.workflowPath === workflowPath &&
        observed.runId === validation.workflowRunId &&
        String(observed.headSha || '').toLowerCase() === validation.headCommit.toLowerCase() &&
        observed.status === 'completed' &&
        observed.htmlUrl === validation.workflowRunUrl &&
        observed.conclusion === 'success';
      return {
        status: exact ? 'VERIFIED_CI_RUN_PROVENANCE' : 'CI_RUN_CLAIM_MISMATCH',
        repositoryFullName,
        workflowPath,
        runId: validation.workflowRunId,
        expectedHeadSha: validation.headCommit,
        observedConclusion: observed && observed.conclusion || null,
        independentAcceptance: 'NOT_ESTABLISHED',
        lifecyclePromotion: false,
      };
    },
  });
}

function migrateEvidenceCandidates(candidates, evidenceRoot, repositoryRoot) {
  const records = (Array.isArray(candidates) ? candidates : [])
    .map((candidate) => {
      const validation = validateEvidenceCandidate(candidate, evidenceRoot, repositoryRoot);
      const migrationBody = {
        featureId: validation.featureId,
        artifactPath: validation.artifactPath || null,
        artifactDigest: validation.artifactDigest || null,
        migrationStatus: validation.migrationStatus,
        validationProblems: validation.problems,
        missingProvenance: validation.missing,
        sourceReferences: validation.sourceReferences || null,
      };
      return {
        migrationId: sha256(stable(migrationBody)),
        ...migrationBody,
        independentAcceptance: 'NOT_ESTABLISHED',
        lifecyclePromotion: false,
      };
    })
    .sort((a, b) => String(a.featureId).localeCompare(String(b.featureId)) ||
      String(a.artifactPath).localeCompare(String(b.artifactPath)));
  return {
    status: records.length ? 'PROPOSAL_ONLY_MIGRATION_PLAN' : 'NO_EXPLICIT_CANDIDATES',
    recordCount: records.length,
    acceptedCount: 0,
    records,
  };
}

function reconcileArchitecture(architecture, importMetadata = {}) {
  if (!architecture || typeof architecture !== 'object' || Array.isArray(architecture)) {
    throw new TypeError('canonical architecture object is required');
  }
  const features = Array.isArray(architecture.features) ? architecture.features : [];
  const subsystems = Array.isArray(architecture.subsystems) ? architecture.subsystems : [];
  const findings = Array.isArray(architecture.findings) ? architecture.findings : [];
  const roadmapMilestones = Array.isArray(architecture.roadmapProgramMilestones)
    ? architecture.roadmapProgramMilestones : [];
  const roadmapReconciliation = Array.isArray(architecture.roadmapMilestoneReconciliation)
    ? architecture.roadmapMilestoneReconciliation : [];
  const roadmapWorkstreams = Array.isArray(architecture.wholeEcosystemWorkstreams)
    ? architecture.wholeEcosystemWorkstreams : [];
  const canonicalIntegrity = architecture.integrity && typeof architecture.integrity === 'object' &&
    !Array.isArray(architecture.integrity) ? architecture.integrity : {};
  const canonicalImportIntegrity = importMetadata.canonicalImportIntegrity &&
    typeof importMetadata.canonicalImportIntegrity === 'object' &&
    !Array.isArray(importMetadata.canonicalImportIntegrity)
    ? importMetadata.canonicalImportIntegrity : null;
  const unresolvedHistorical = Array.isArray(importMetadata.unresolvedHistorical)
    ? importMetadata.unresolvedHistorical
    : Array.isArray(architecture.unresolvedHistorical) ? architecture.unresolvedHistorical : [];
  const lifecycleDefinitions = Array.isArray(importMetadata.lifecycle)
    ? importMetadata.lifecycle
    : Array.isArray(architecture.lifecycle) ? architecture.lifecycle : [];
  const implementationStatusClaims = Array.isArray(importMetadata.implementationStatusRows)
    ? importMetadata.implementationStatusRows
    : Array.isArray(architecture.implementationStatusRows) ? architecture.implementationStatusRows : [];
  const implementationStatusReconciliation = implementationStatusClaims.map((claim, index) => {
    const label = claim && typeof claim.system === 'string' ? claim.system.trim() : '';
    const normalized = comparableDomainName(label);
    const matches = subsystems.filter((subsystem) =>
      normalized && (normalized === comparableDomainName(subsystem.id) ||
        normalized === comparableDomainName(subsystem.name)));
    return {
      claimId: `implementation-status-claim:${index + 1}`,
      system: label,
      reportedStatus: claim && claim.reportedStatus || null,
      reportedEvidence: claim && claim.reportedEvidence || null,
      exitEvidence: claim && claim.exitEvidence || null,
      sourceRef: sourceRef(claim && claim.sourceRef),
      mappedSubsystemIds: matches.map((item) => item.id).sort(),
      mappingStatus: matches.length === 1 ? 'EXACT_SUBSYSTEM_MATCH'
        : matches.length > 1 ? 'AMBIGUOUS_SUBSYSTEM_MATCH' : 'UNMAPPED_DOCUMENTARY_CLAIM',
      evidenceClass: 'DOCUMENTARY_STATUS_ONLY_NOT_IMPLEMENTATION_VERIFICATION',
      lifecyclePromotion: false,
    };
  });
  const integrityArrayCount = (key) => Array.isArray(canonicalIntegrity[key])
    ? canonicalIntegrity[key].length : 0;
  const featureRecords = [];
  const dependencyRecords = [];
  const gaps = [];
  for (const item of unresolvedHistorical) {
    const source = sourceRef(item && item.sourceRef);
    const line = item && Number.isInteger(item.line) ? item.line : source && source.line;
    gaps.push(gap(
      `historical-specification-unresolved:${line || 'unknown'}`,
      'HISTORICAL_SPECIFICATION_UNRESOLVED',
      line ? `HISTORICAL_SPECIFICATION_RECONCILIATION.md:line-${line}`
        : 'HISTORICAL_SPECIFICATION_RECONCILIATION.md',
      item && typeof item.text === 'string' ? item.text
        : 'Historical specification reconciliation contains an unresolved item.',
      [source].filter(Boolean),
    ));
  }
  const evidenceScan = importMetadata.evidenceArtifactScan || {
    status: 'NOT_CONFIGURED', artifactsScanned: 0, bytesScanned: 0, skipped: [], candidates: [],
  };
  const evidenceMigrationPlan = importMetadata.evidenceMigrationPlan ||
    migrateEvidenceCandidates(evidenceScan.candidates || [], importMetadata.evidenceRoot || null,
      importMetadata.repositoryRoot || null);
  const evidenceByFeature = new Map();
  for (const candidate of evidenceScan.candidates || []) {
    if (!evidenceByFeature.has(candidate.featureId)) evidenceByFeature.set(candidate.featureId, []);
    evidenceByFeature.get(candidate.featureId).push(candidate);
  }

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
      referenceClassification: {
        exactFeatureContractLines: positiveSourceLines(
          traceability.referenceClassification && traceability.referenceClassification.exactFeatureContractLines),
        groupedReferenceLines: positiveSourceLines(
          traceability.referenceClassification && traceability.referenceClassification.groupedReferenceLines),
        contextualMentionLines: positiveSourceLines(
          traceability.referenceClassification && traceability.referenceClassification.contextualMentionLines),
        wrongSubsystemLines: positiveSourceLines(
          traceability.referenceClassification && traceability.referenceClassification.wrongSubsystemLines),
      },
      referenceClassificationSource: sourceRef({
        document: 'docs/SUBSYSTEM_SPECIFICATIONS.md',
        digest: importMetadata.sourceDocuments &&
          importMetadata.sourceDocuments['docs/SUBSYSTEM_SPECIFICATIONS.md'],
      }),
      specificationSources: refs.map((reference) => {
        const normalized = sourceRef(reference);
        if (!normalized) return null;
        return {
          ...normalized,
          subsystemIds: Array.isArray(reference.subsystemIds)
            ? reference.subsystemIds.filter((id) => typeof id === 'string').slice().sort() : [],
          contractLines: Array.isArray(reference.contractLines)
            ? reference.contractLines.filter((line) => Number.isSafeInteger(line) && line > 0)
              .slice().sort((a, b) => a - b) : [],
          heading: typeof reference.heading === 'string' ? reference.heading : null,
          sectionLine: Number.isSafeInteger(reference.sectionLine) && reference.sectionLine > 0
            ? reference.sectionLine : null,
          subsectionHeading: typeof reference.subsectionHeading === 'string'
            ? reference.subsectionHeading : null,
          subsectionLine: Number.isSafeInteger(reference.subsectionLine) && reference.subsectionLine > 0
            ? reference.subsectionLine : null,
          contractKind: typeof reference.contractKind === 'string'
            ? reference.contractKind : null,
        };
      }).filter(Boolean),
      subsystemSectionCandidates: clone(Array.isArray(traceability.subsystemSectionCandidates)
        ? traceability.subsystemSectionCandidates : []),
      implementationEvidenceState: implementation.state || 'NOT_ESTABLISHED',
      implementationEvidenceReason: implementation.reason || null,
      subsystemStatusCandidates,
      explicitEvidenceArtifactCandidates: clone(evidenceByFeature.get(feature.id) || []),
    };
    featureRecords.push(record);
    if (record.mappingStatus !== 'EXACT_FEATURE_CONTRACT') {
      gaps.push(gap(
        `feature-contract:${feature.id}`,
        'FEATURE_CONTRACT_TRACEABILITY',
        feature.id,
        `Feature contract mapping is ${record.mappingStatus}; no canonical contract was inferred or created.`,
        [record.registrySource, ...record.specificationSources,
          ...record.subsystemSectionCandidates.map(sourceRef)].filter(Boolean),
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
    if (record.explicitEvidenceArtifactCandidates.length) {
      gaps.push(gap(
        `feature-evidence-candidate:${feature.id}`,
        'FEATURE_EVIDENCE_CANDIDATE_REQUIRES_VERIFICATION',
        feature.id,
        'Structured evidence artifacts explicitly reference this feature, but discovery alone does not verify their claims or authorize lifecycle advancement.',
        record.explicitEvidenceArtifactCandidates.map((item) => ({
          document: item.artifactPath,
          digest: item.artifactDigest,
        })),
      ));
    }
  }

  const featureSubsystemIds = new Set(subsystems
    .filter((item) => item && typeof item.id === 'string').map((item) => item.id));
  const featureIdsBySubsystem = new Map(Array.from(featureSubsystemIds, (id) => [id, []]));
  const unmappedFeatureIds = [];
  for (const feature of featureRecords) {
    if (!feature.subsystemIds.length) {
      unmappedFeatureIds.push(feature.featureId);
      gaps.push(gap(
        `feature-subsystem-unmapped:${feature.featureId}`,
        'FEATURE_SUBSYSTEM_MAPPING_MISSING',
        feature.featureId,
        'The canonical feature row has no resolvable subsystem mapping.',
        [feature.registrySource].filter(Boolean),
      ));
    }
    for (const subsystemId of feature.subsystemIds) {
      if (featureIdsBySubsystem.has(subsystemId)) {
        featureIdsBySubsystem.get(subsystemId).push(feature.featureId);
      } else {
        gaps.push(gap(
          `feature-subsystem-unknown:${feature.featureId}:${subsystemId}`,
          'FEATURE_UNKNOWN_SUBSYSTEM_REFERENCE',
          feature.featureId,
          'The feature references a subsystem ID absent from the canonical subsystem catalog.',
          [feature.registrySource].filter(Boolean),
        ));
      }
    }
  }
  const featureSubsystemCoverage = subsystems
    .filter((item) => item && typeof item.id === 'string')
    .map((item) => {
      const mappedFeatureIds = (featureIdsBySubsystem.get(item.id) || []).slice().sort();
      return {
        subsystemId: item.id,
        subsystemName: item.name || null,
        role: item.id === 'GALAXY-ECON-EXT'
          ? 'EXTERNAL_ECONOMY_EXTENSION' : 'CORE_DOMAIN_SUBSYSTEM',
        mappedFeatureIds,
        mappedFeatureCount: mappedFeatureIds.length,
        coverageStatus: mappedFeatureIds.length ? 'MAPPED' : 'NO_FEATURE_MAPPING',
        source: sourceRef(item.sourceRef),
      };
    }).sort((a, b) => a.subsystemId.localeCompare(b.subsystemId));
  for (const subsystem of featureSubsystemCoverage.filter((item) =>
    item.role === 'CORE_DOMAIN_SUBSYSTEM' && !item.mappedFeatureCount)) {
    gaps.push(gap(
      `subsystem-feature-coverage-missing:${subsystem.subsystemId}`,
      'SUBSYSTEM_WITHOUT_FEATURE_MAPPING',
      subsystem.subsystemId,
      'A core subsystem has no canonical feature-registry row mapped to it.',
      [subsystem.source].filter(Boolean),
    ));
  }
  const unknownSubsystemFindings = findings.filter((item) =>
    typeof item.id === 'string' && item.id.startsWith('feature.unknown_subsystem.'));
  const unknownFeatureSubsystemReferences = unknownSubsystemFindings.flatMap((item) =>
    (item.evidence || []).flatMap((entry) => (entry.subsystemIds || []).map((subsystemId) => ({
      featureId: (item.id.split('.').pop() || '').toUpperCase(),
      subsystemId,
      source: sourceRef(entry),
    })))).sort((a, b) => a.featureId.localeCompare(b.featureId) ||
      a.subsystemId.localeCompare(b.subsystemId));
  for (const unknown of unknownFeatureSubsystemReferences) {
    gaps.push(gap(
      `feature-subsystem-unknown-reference:${unknown.featureId}:${unknown.subsystemId}`,
      'FEATURE_UNKNOWN_SUBSYSTEM_REFERENCE',
      unknown.featureId,
      'A raw feature-registry subsystem reference is absent from the canonical subsystem catalog.',
      [unknown.source].filter(Boolean),
    ));
  }
  const domainRegister = Array.isArray(architecture.domainRegister)
    ? architecture.domainRegister : [];
  const externalExtensions = Array.isArray(architecture.externalExtensions)
    ? architecture.externalExtensions : [];
  const coreDomainSubsystemCount = featureSubsystemCoverage.filter((item) =>
    item.role === 'CORE_DOMAIN_SUBSYSTEM').length;
  const externalEconomySubsystemCount = featureSubsystemCoverage.filter((item) =>
    item.role === 'EXTERNAL_ECONOMY_EXTENSION').length;
  const expectedDomainCount = architecture.domainRegisterIntegrity &&
    Number.isInteger(architecture.domainRegisterIntegrity.declaredDomainCount)
    ? architecture.domainRegisterIntegrity.declaredDomainCount : 18;
  const domainIds = new Set(domainRegister.map((item) => item.id).filter(Boolean));
  const coreSubsystemIds = new Set(featureSubsystemCoverage
    .filter((item) => item.role === 'CORE_DOMAIN_SUBSYSTEM')
    .map((item) => item.subsystemId));
  const domainIdsWithoutSubsystem = Array.from(domainIds)
    .filter((id) => !coreSubsystemIds.has(id)).sort();
  const subsystemsWithoutDomain = Array.from(coreSubsystemIds)
    .filter((id) => !domainIds.has(id)).sort();
  const domainRecords = domainRegister.map((domain) => {
    const subsystem = featureSubsystemCoverage.find((item) =>
      item.subsystemId === domain.id) || null;
    return {
      domainId: domain.id,
      domainName: domain.domainName || null,
      normativeArchitecture: domain.normativeArchitecture || null,
      subsystemId: subsystem ? subsystem.subsystemId : null,
      subsystemName: subsystem ? subsystem.subsystemName : null,
      mappedFeatureIds: subsystem ? subsystem.mappedFeatureIds.slice() : [],
      mappedFeatureCount: subsystem ? subsystem.mappedFeatureCount : 0,
      mappedFeatures: featureRecords.filter((feature) =>
        feature.subsystemIds.includes(domain.id))
        .map((feature) => ({
          featureId: feature.featureId,
          lifecycleState: feature.lifecycleState,
          mappingStatus: feature.mappingStatus,
          implementationEvidenceState: feature.implementationEvidenceState,
          implementationEvidenceReason: feature.implementationEvidenceReason,
          evidenceArtifactCandidates: feature.explicitEvidenceArtifactCandidates.map((candidate) => ({
            artifactPath: candidate.artifactPath,
            artifactDigest: candidate.artifactDigest || null,
          })),
          featureRegistrySource: sourceRef(feature.registrySource),
          subsystemContractSources: feature.specificationSources
            .filter((reference) => reference.subsystemIds.includes(domain.id))
            .map((reference) => ({
              document: reference.document,
              digest: reference.digest || null,
              line: reference.line || null,
              heading: reference.heading || null,
              sectionLine: reference.sectionLine || null,
              subsectionHeading: reference.subsectionHeading || null,
              subsectionLine: reference.subsectionLine || null,
              contractLines: reference.contractLines.slice(),
              contractKind: reference.contractKind || null,
            })),
        }))
        .sort((a, b) => a.featureId.localeCompare(b.featureId)),
      status: !subsystem ? 'DOMAIN_WITHOUT_SUBSYSTEM'
        : !subsystem.mappedFeatureCount ? 'DOMAIN_WITHOUT_FEATURE_MAPPING'
          : 'MAPPED_BY_EXACT_ID',
      nameStatus: !subsystem || !comparableDomainName(domain.domainName) ||
        !comparableDomainName(subsystem.subsystemName) ? 'NAME_MISSING'
        : comparableDomainName(domain.domainName) === comparableDomainName(subsystem.subsystemName)
          ? 'EXACT_NAME_MATCH' : 'NAME_MISMATCH',
      source: sourceRef(domain.sourceRef),
      subsystemSource: subsystem ? subsystem.source : null,
    };
  }).sort((a, b) => String(a.domainId).localeCompare(String(b.domainId)));
  const domainNameMismatchCount = domainRecords.filter((item) =>
    item.nameStatus === 'NAME_MISMATCH').length;
  const domainNameMissingCount = domainRecords.filter((item) =>
    item.nameStatus === 'NAME_MISSING').length;
  for (const domain of domainRecords.filter((item) => item.nameStatus !== 'EXACT_NAME_MATCH')) {
    gaps.push(gap(
      `domain-name-reconciliation:${domain.domainId}`,
      domain.nameStatus === 'NAME_MISMATCH'
        ? 'GLOBAL_DOMAIN_NAME_SUBSYSTEM_MISMATCH' : 'GLOBAL_DOMAIN_NAME_SUBSYSTEM_NAME_MISSING',
      domain.domainId,
      domain.nameStatus === 'NAME_MISMATCH'
        ? 'Global Master Plan domain name differs from the canonical subsystem catalog name; no alias was inferred.'
        : 'Global Master Plan domain name or canonical subsystem name is missing; no name mapping was inferred.',
      [domain.source, domain.subsystemSource].filter(Boolean),
    ));
  }
  for (const id of domainIdsWithoutSubsystem) {
    const domain = domainRecords.find((item) => item.domainId === id);
    gaps.push(gap(
      `domain-without-subsystem:${id}`,
      'GLOBAL_DOMAIN_WITHOUT_SUBSYSTEM',
      id,
      'A Global Master Plan domain ID has no exact-ID match in the canonical subsystem catalog.',
      domain ? [domain.source].filter(Boolean) : [],
    ));
  }
  for (const id of subsystemsWithoutDomain) {
    const subsystem = featureSubsystemCoverage.find((item) => item.subsystemId === id);
    gaps.push(gap(
      `subsystem-without-domain:${id}`,
      'SUBSYSTEM_WITHOUT_GLOBAL_DOMAIN',
      id,
      'A core subsystem ID is absent from the explicit Global Master Plan domain register.',
      subsystem ? [subsystem.source].filter(Boolean) : [],
    ));
  }
  const domainRegisterIntegrity = architecture.domainRegisterIntegrity || {};
  const domainCountMismatch = domainRegister.length !== expectedDomainCount ||
    coreDomainSubsystemCount !== expectedDomainCount ||
    domainIdsWithoutSubsystem.length > 0 || subsystemsWithoutDomain.length > 0 ||
    (Array.isArray(domainRegisterIntegrity.duplicateDomainIds) &&
      domainRegisterIntegrity.duplicateDomainIds.length > 0) ||
    (Number.isInteger(domainRegisterIntegrity.malformedRowCount) &&
      domainRegisterIntegrity.malformedRowCount > 0);
  const domainCoverageStatus = domainCountMismatch
    ? 'DOMAIN_REGISTER_COUNT_OR_ID_MISMATCH'
    : domainNameMismatchCount || domainNameMissingCount
      ? 'CORE_DOMAIN_NAME_MAPPING_INCOMPLETE'
      : domainRecords.some((item) => item.status === 'DOMAIN_WITHOUT_FEATURE_MAPPING')
        ? 'CORE_DOMAIN_FEATURE_COVERAGE_INCOMPLETE'
        : 'CORE_DOMAIN_FEATURE_COVERAGE_PRESENT';
  if (domainCountMismatch) {
    gaps.push(gap(
      'global-master-plan-domain-register-mismatch',
      'GLOBAL_MASTER_PLAN_DOMAIN_COUNT_MISMATCH',
      'GLOBAL_MASTER_PLAN',
      `Expected ${expectedDomainCount} explicit core domain IDs; register has ${domainRegister.length} rows and subsystem catalog has ${coreDomainSubsystemCount} core rows.`,
      [sourceRef(domainRegisterIntegrity.sourceRef)].filter(Boolean),
    ));
  }
  const externalExtensionRecords = externalExtensions.map((item) => {
    const subsystem = featureSubsystemCoverage.find((record) =>
      record.subsystemId === item.id) || null;
    return {
      id: item.id,
      domainName: item.domainName || null,
      normativeArchitecture: item.normativeArchitecture || null,
      subsystemId: subsystem ? subsystem.subsystemId : null,
      subsystemName: subsystem ? subsystem.subsystemName : null,
      mappedFeatureIds: subsystem ? subsystem.mappedFeatureIds.slice() : [],
      mappedFeatureCount: subsystem ? subsystem.mappedFeatureCount : 0,
      mappedFeatures: featureRecords.filter((feature) =>
        feature.subsystemIds.includes(item.id))
        .map((feature) => ({
          featureId: feature.featureId,
          lifecycleState: feature.lifecycleState,
          mappingStatus: feature.mappingStatus,
          implementationEvidenceState: feature.implementationEvidenceState,
          implementationEvidenceReason: feature.implementationEvidenceReason,
          evidenceArtifactCandidates: feature.explicitEvidenceArtifactCandidates.map((candidate) => ({
            artifactPath: candidate.artifactPath,
            artifactDigest: candidate.artifactDigest || null,
          })),
          featureRegistrySource: sourceRef(feature.registrySource),
          subsystemContractSources: feature.specificationSources
            .filter((reference) => reference.subsystemIds.includes(item.id))
            .map((reference) => ({
              document: reference.document,
              digest: reference.digest || null,
              line: reference.line || null,
              heading: reference.heading || null,
              sectionLine: reference.sectionLine || null,
              subsectionHeading: reference.subsectionHeading || null,
              subsectionLine: reference.subsectionLine || null,
              contractLines: reference.contractLines.slice(),
              contractKind: reference.contractKind || null,
            })),
        }))
        .sort((a, b) => a.featureId.localeCompare(b.featureId)),
      source: sourceRef(item.sourceRef),
      subsystemSource: subsystem ? subsystem.source : null,
    };
  }).sort((a, b) => String(a.id).localeCompare(String(b.id)));


  const matrixMilestones = Array.isArray(architecture.milestones) ? architecture.milestones : [];
  const knownMilestoneIds = new Set([
    ...roadmapMilestones.filter((item) => item && typeof item.id === 'string').map((item) => item.id),
    ...matrixMilestones.filter((item) => item && typeof item.id === 'string').map((item) => item.id),
  ]);
  function parseMilestonePrerequisites(rawValue) {
    const raw = String(rawValue || '');
    const tokens = Array.from(new Set(
      raw.match(/[A-Z][A-Z0-9]*(?:-[A-Z0-9]+)+/g) || [],
    )).sort();
    return {
      raw,
      resolvedIds: tokens.filter((id) => knownMilestoneIds.has(id)),
      unknownIdentifierTokens: tokens.filter((id) => !knownMilestoneIds.has(id)),
      unresolvedText: raw
        .replace(/[A-Z][A-Z0-9]*(?:-[A-Z0-9]+)+/g, '')
        .replace(/[;,]/g, ' ')
        .replace(/\band\b/gi, ' ')
        .replace(/\s+/g, ' ')
        .trim(),
    };
  }
  const milestoneRecords = roadmapMilestones
    .filter((item) => item && typeof item.id === 'string' && item.id)
    .map((item) => {
      const reconciliation = roadmapReconciliation.find((record) =>
        record && record.milestoneId === item.id) || null;
      const matrixRecord = matrixMilestones.find((record) =>
        record && record.id === item.id) || null;
      return {
        milestoneId: item.id,
        objective: item.objective || null,
        prerequisites: item.prerequisites || null,
        matrixPrerequisites: matrixRecord ? matrixRecord.prerequisites || null : null,
        deliverables: item.deliverables || null,
        acceptanceCriteria: item.acceptanceCriteria || null,
        blockers: item.blockers || null,
        next: item.next || null,
        roadmapSource: sourceRef(item.sourceRef),
        acceptanceMatrixPresent: reconciliation
          ? reconciliation.acceptanceMatrixPresent === true : false,
        acceptanceMatrixSource: reconciliation
          ? sourceRef(reconciliation.acceptanceMatrixRef) : null,
        matrixSource: matrixRecord ? sourceRef(matrixRecord.sourceRef) : null,
        matrixParseState: reconciliation ? reconciliation.matrixParseState || null : null,
        reconciliationState: reconciliation
          ? reconciliation.reconciliation || 'UNCLASSIFIED'
          : 'MISSING_RECONCILIATION_RECORD',
      };
    }).sort((a, b) => a.milestoneId.localeCompare(b.milestoneId));

  const milestonePrerequisiteReconciliation = milestoneRecords.map((milestone) => {
    const roadmap = parseMilestonePrerequisites(milestone.prerequisites);
    const matrix = parseMilestonePrerequisites(milestone.matrixPrerequisites);
    const roadmapOnlyMatrix = roadmap.resolvedIds.filter((id) => !matrix.resolvedIds.includes(id));
    const matrixOnlyRoadmap = matrix.resolvedIds.filter((id) => !roadmap.resolvedIds.includes(id));
    const unresolved = roadmap.unknownIdentifierTokens.length ||
      matrix.unknownIdentifierTokens.length || roadmap.unresolvedText || matrix.unresolvedText;
    const status = !milestone.acceptanceMatrixPresent ? 'MISSING_ACCEPTANCE_MATRIX'
      : milestone.matrixParseState ? 'INCOMPLETE_ACCEPTANCE_MATRIX'
        : unresolved ? 'UNRESOLVED_PREREQUISITE_REFERENCE'
          : roadmapOnlyMatrix.length || matrixOnlyRoadmap.length
            ? 'PREREQUISITE_MISMATCH' : 'MATCHED';
    return {
      milestoneId: milestone.milestoneId,
      status,
      roadmapPrerequisiteIds: roadmap.resolvedIds,
      matrixPrerequisiteIds: matrix.resolvedIds,
      roadmapOnlyMatrix,
      matrixOnlyRoadmap,
      roadmapUnknownIdentifiers: roadmap.unknownIdentifierTokens,
      matrixUnknownIdentifiers: matrix.unknownIdentifierTokens,
      roadmapUnresolvedText: roadmap.unresolvedText,
      matrixUnresolvedText: matrix.unresolvedText,
      roadmapSource: milestone.roadmapSource,
      matrixSource: milestone.matrixSource,
    };
  }).sort((a, b) => a.milestoneId.localeCompare(b.milestoneId));
  const roadmapMilestonePrerequisiteEdges = milestonePrerequisiteReconciliation.flatMap((item) =>
    item.roadmapPrerequisiteIds.map((prerequisiteId) => ({
      from: item.milestoneId,
      to: prerequisiteId,
      source: item.roadmapSource,
    }))).sort((a, b) => a.from.localeCompare(b.from) || a.to.localeCompare(b.to));
  const milestoneAdjacency = new Map(
    Array.from(knownMilestoneIds).sort().map((id) => [id, []]),
  );
  for (const edge of roadmapMilestonePrerequisiteEdges) {
    if (milestoneAdjacency.has(edge.from)) milestoneAdjacency.get(edge.from).push(edge.to);
  }
  for (const values of milestoneAdjacency.values()) values.sort();
  const milestoneVisited = new Set();
  const milestoneActive = new Map();
  const milestoneStack = [];
  const milestoneCycleMap = new Map();
  function visitMilestonePrerequisite(node) {
    milestoneVisited.add(node);
    milestoneActive.set(node, milestoneStack.length);
    milestoneStack.push(node);
    for (const target of milestoneAdjacency.get(node) || []) {
      if (milestoneActive.has(target)) {
        const ring = milestoneStack.slice(milestoneActive.get(target));
        const rotations = ring.map((_, index) =>
          ring.slice(index).concat(ring.slice(0, index)).join('>')).sort();
        const key = rotations[0];
        if (!milestoneCycleMap.has(key)) {
          const normalized = key.split('>');
          milestoneCycleMap.set(key, normalized.concat(normalized[0]));
        }
      } else if (!milestoneVisited.has(target)) visitMilestonePrerequisite(target);
    }
    milestoneStack.pop();
    milestoneActive.delete(node);
  }
  for (const node of Array.from(milestoneAdjacency.keys()).sort()) {
    if (!milestoneVisited.has(node)) visitMilestonePrerequisite(node);
  }
  const roadmapMilestonePrerequisiteCycles = Array.from(milestoneCycleMap.entries())
    .map(([key, cycle]) => ({ id: sha256(key).slice(0, 16), cycle }))
    .sort((a, b) => a.id.localeCompare(b.id));
  for (const cycle of roadmapMilestonePrerequisiteCycles) {
    gaps.push(gap(
      `roadmap-milestone-prerequisite-cycle:${cycle.id}`,
      'ROADMAP_MILESTONE_PREREQUISITE_CYCLE',
      cycle.cycle[0],
      'The canonical roadmap milestone prerequisite graph contains a directed cycle.',
      cycle.cycle.map((id) => {
        const milestone = milestoneRecords.find((item) => item.milestoneId === id);
        return milestone ? milestone.roadmapSource : null;
      }).filter(Boolean),
    ));
  }
  for (const item of milestonePrerequisiteReconciliation) {
    if (item.status === 'PREREQUISITE_MISMATCH') {
      gaps.push(gap(
        `roadmap-milestone-prerequisite-mismatch:${item.milestoneId}`,
        'ROADMAP_MILESTONE_PREREQUISITE_MISMATCH',
        item.milestoneId,
        'Roadmap milestone prerequisites differ from the acceptance-matrix prerequisite record.',
        [item.roadmapSource, item.matrixSource].filter(Boolean),
      ));
    }
    if (item.status === 'UNRESOLVED_PREREQUISITE_REFERENCE') {
      gaps.push(gap(
        `roadmap-milestone-prerequisite-unresolved:${item.milestoneId}`,
        'ROADMAP_MILESTONE_PREREQUISITE_UNRESOLVED',
        item.milestoneId,
        'Milestone prerequisite text contains unknown identifiers or descriptive text that was not inferred.',
        [item.roadmapSource, item.matrixSource].filter(Boolean),
      ));
    }
  }

  const subsystemIds = new Set(subsystems
    .filter((item) => item && typeof item.id === 'string').map((item) => item.id));
  const ownershipRecords = subsystems
    .filter((item) => item && typeof item.id === 'string')
    .map((item) => {
      const owner = typeof item.owner === 'string' && item.owner.trim()
        ? item.owner.trim() : null;
      return {
        subsystemId: item.id,
        owner,
        ownershipStatus: owner ? 'OWNER_DECLARED' : 'OWNER_MISSING',
        source: sourceRef(item.sourceRef),
        specificationSource: sourceRef(item.specificationRef),
      };
    }).sort((a, b) => a.subsystemId.localeCompare(b.subsystemId));
  for (const item of ownershipRecords.filter((record) => !record.owner)) {
    gaps.push(gap(
      `subsystem-owner-missing:${item.subsystemId}`,
      'SUBSYSTEM_OWNER_MISSING',
      item.subsystemId,
      'Canonical subsystem catalog does not declare a primary state owner.',
      [item.source].filter(Boolean),
    ));
  }
  const networkOwner = subsystems.find((item) => item && item.id === 'GAL-NET');
  const sharedInfraOwner = subsystems.find((item) => item && item.id === 'SHARED-INFRA');
  const networkBoundaryText = [
    networkOwner && networkOwner.owner,
    networkOwner && networkOwner.specificationText,
    sharedInfraOwner && sharedInfraOwner.owner,
    sharedInfraOwner && sharedInfraOwner.specificationText,
  ].filter((value) => typeof value === 'string').join('\\n');
  const networkIdentityAuthorityStatus =
    /authoritative.{0,100}identity|identity.{0,100}authoritative/i.test(networkBoundaryText) &&
    /not an identity authority|does not own.{0,80}identity/i.test(networkBoundaryText)
      ? 'GAL_NET_AUTHORITY_AND_SHARED_INFRA_CUSTODY_DISTINCT'
      : 'GAL_NET_SHARED_INFRA_IDENTITY_BOUNDARY_UNRESOLVED';
  if (networkIdentityAuthorityStatus !== 'GAL_NET_AUTHORITY_AND_SHARED_INFRA_CUSTODY_DISTINCT') {
    gaps.push(gap(
      'subsystem-ownership:gal-net-shared-infra-identity',
      'GAL_NET_SHARED_INFRA_IDENTITY_AUTHORITY_BOUNDARY_UNRESOLVED',
      'GAL-NET',
      'Canonical subsystem ownership text does not establish GAL-NET identity authority separately from SHARED-INFRA key custody.',
      [sourceRef(networkOwner && networkOwner.sourceRef),
        sourceRef(sharedInfraOwner && sharedInfraOwner.sourceRef)].filter(Boolean),
    ));
  }
  const interactionRecords = (Array.isArray(architecture.interactions) ? architecture.interactions : [])
    .filter((item) => item && typeof item.producer === 'string' &&
      typeof item.consumer === 'string')
    .map((item) => {
      const declaredEndpointSubsystemIds = Array.isArray(item.endpointSubsystemIds)
        ? Array.from(new Set(item.endpointSubsystemIds.filter((id) => typeof id === 'string'))).sort() : [];
      const endpointSubsystemIds = declaredEndpointSubsystemIds.filter((id) => subsystemIds.has(id));
      const unknownEndpointSubsystemIds = declaredEndpointSubsystemIds
        .filter((id) => !subsystemIds.has(id));
      return {
        producer: item.producer,
        consumer: item.consumer,
        contract: item.contract || null,
        authorityRule: item.authorityRule || null,
        missingContract: !(typeof item.contract === 'string' && item.contract.trim()),
        missingAuthorityRule: !(typeof item.authorityRule === 'string' && item.authorityRule.trim()),
        declaredEndpointSubsystemIds,
        endpointSubsystemIds,
        unknownEndpointSubsystemIds,
        endpointMappingStatus: unknownEndpointSubsystemIds.length
          ? 'UNKNOWN_SUBSYSTEM_ENDPOINTS'
          : endpointSubsystemIds.length >= 2 ? 'EXPLICIT_SUBSYSTEM_ENDPOINTS'
            : endpointSubsystemIds.length === 1
              ? 'PARTIAL_EXPLICIT_SUBSYSTEM_ENDPOINTS'
              : 'NAME_ONLY_OR_UNRESOLVED_ENDPOINTS',
        source: sourceRef(item.sourceRef),
      };
    })
    .sort((a, b) => String(a.source && a.source.line || 0) -
      String(b.source && b.source.line || 0) ||
      a.producer.localeCompare(b.producer) || a.consumer.localeCompare(b.consumer));
  for (const interaction of interactionRecords.filter((item) =>
    item.unknownEndpointSubsystemIds.length)) {
    gaps.push(gap(
      `interaction-unknown-subsystem-endpoint:${interaction.source && interaction.source.line || 'unknown'}`,
      'INTERACTION_UNKNOWN_SUBSYSTEM_ENDPOINT',
      interaction.producer,
      'Canonical interaction row declares subsystem endpoint IDs absent from the canonical subsystem catalog.',
      [interaction.source].filter(Boolean),
    ));
  }
  for (const interaction of interactionRecords.filter((item) =>
    item.endpointMappingStatus === 'PARTIAL_EXPLICIT_SUBSYSTEM_ENDPOINTS' ||
    item.endpointMappingStatus === 'NAME_ONLY_OR_UNRESOLVED_ENDPOINTS')) {
    gaps.push(gap(
      `interaction-endpoint-mapping-incomplete:${interaction.source && interaction.source.line || 'unknown'}`,
      'INTERACTION_ENDPOINT_MAPPING_INCOMPLETE',
      interaction.producer,
      'Canonical interaction does not bind both producer and consumer to explicit canonical subsystem endpoint IDs.',
      [interaction.source].filter(Boolean),
    ));
  }
  for (const interaction of interactionRecords.filter((item) =>
    item.missingContract || item.missingAuthorityRule)) {
    gaps.push(gap(
      `interaction-contract-metadata-incomplete:${interaction.source && interaction.source.line || 'unknown'}`,
      'INTERACTION_CONTRACT_METADATA_INCOMPLETE',
      interaction.producer,
      'Canonical interaction must declare both a contract/data description and an authority/evidence rule.',
      [interaction.source].filter(Boolean),
    ));
  }
  const workstreamRecords = roadmapWorkstreams
    .filter((item) => item && typeof item.subsystemId === 'string' && item.subsystemId)
    .map((item) => {
      const rawAnchor = String(item.dependencyAnchor || '');
      const identifierTokens = rawAnchor.match(/[A-Z][A-Z0-9]*(?:-[A-Z0-9]+)+/g) || [];
      const uniqueTokens = Array.from(new Set(identifierTokens)).sort();
      const resolvedSubsystemDependencies = uniqueTokens.filter((id) => subsystemIds.has(id));
      const resolvedMilestoneDependencies = uniqueTokens.filter((id) => knownMilestoneIds.has(id));
      const unknownIdentifierTokens = uniqueTokens.filter((id) =>
        !subsystemIds.has(id) && !knownMilestoneIds.has(id));
      const unresolvedText = rawAnchor
        .replace(/[A-Z][A-Z0-9]*(?:-[A-Z0-9]+)+/g, '')
        .replace(/[;,]/g, ' ')
        .replace(/\band\b/gi, ' ')
        .replace(/\s+/g, ' ')
        .trim();
      return {
        subsystemId: item.subsystemId,
        objective: item.objective || null,
        dependencyAnchor: rawAnchor || null,
        resolvedSubsystemDependencies,
        resolvedMilestoneDependencies,
        unknownIdentifierTokens,
        unresolvedText,
        anchorClassification: !rawAnchor ? 'MISSING'
          : unknownIdentifierTokens.length ? 'UNKNOWN_IDENTIFIERS'
            : unresolvedText ? 'KNOWN_IDS_WITH_UNRESOLVED_TEXT'
              : 'RESOLVED_CANONICAL_IDS',
        statusClaim: item.statusText || null,
        source: sourceRef(item.sourceRef),
        subsystemKnown: subsystemIds.has(item.subsystemId),
      };
    })
    .sort((a, b) => a.subsystemId.localeCompare(b.subsystemId));

  const roadmapDependencyEdges = workstreamRecords.flatMap((item) =>
    item.resolvedSubsystemDependencies.map((dependencyId) => ({
      from: item.subsystemId,
      to: dependencyId,
      source: item.source,
    }))).sort((a, b) => a.from.localeCompare(b.from) || a.to.localeCompare(b.to));
  const adjacency = new Map();
  for (const id of subsystemIds) adjacency.set(id, []);
  for (const edge of roadmapDependencyEdges) {
    if (!adjacency.has(edge.from)) adjacency.set(edge.from, []);
    adjacency.get(edge.from).push(edge.to);
  }
  for (const values of adjacency.values()) values.sort();
  const visited = new Set();
  const active = new Map();
  const stack = [];
  const cycleMap = new Map();
  function visitDependencyNode(node) {
    visited.add(node);
    active.set(node, stack.length);
    stack.push(node);
    for (const target of adjacency.get(node) || []) {
      if (active.has(target)) {
        const ring = stack.slice(active.get(target));
        const rotations = ring.map((_, index) =>
          ring.slice(index).concat(ring.slice(0, index)).join('>')).sort();
        const key = rotations[0];
        if (!cycleMap.has(key)) cycleMap.set(key, rotations[0].split('>').concat(rotations[0].split('>')[0]));
      } else if (!visited.has(target)) visitDependencyNode(target);
    }
    stack.pop();
    active.delete(node);
  }
  for (const node of Array.from(adjacency.keys()).sort()) {
    if (!visited.has(node)) visitDependencyNode(node);
  }
  const roadmapDependencyCycles = Array.from(cycleMap.entries())
    .map(([key, cycle]) => ({ id: sha256(key).slice(0, 16), cycle }))
    .sort((a, b) => a.id.localeCompare(b.id));

  for (const workstream of workstreamRecords) {
    if (!workstream.dependencyAnchor) {
      gaps.push(gap(
        `roadmap-dependency-anchor-missing:${workstream.subsystemId}`,
        'ROADMAP_DEPENDENCY_ANCHOR_MISSING',
        workstream.subsystemId,
        'The workstream has no dependency anchor.',
        [workstream.source].filter(Boolean),
      ));
    }
    if (workstream.unknownIdentifierTokens.length) {
      gaps.push(gap(
        `roadmap-dependency-anchor-unknown:${workstream.subsystemId}`,
        'ROADMAP_DEPENDENCY_ANCHOR_UNKNOWN_IDENTIFIERS',
        workstream.subsystemId,
        'Dependency anchor contains identifiers absent from the canonical subsystem and milestone registries.',
        [workstream.source].filter(Boolean),
      ));
    }
    if (workstream.unresolvedText) {
      gaps.push(gap(
        `roadmap-dependency-anchor-text:${workstream.subsystemId}`,
        'ROADMAP_DEPENDENCY_ANCHOR_UNRESOLVED_TEXT',
        workstream.subsystemId,
        'Dependency anchor contains descriptive text that was preserved but not converted into dependency edges.',
        [workstream.source].filter(Boolean),
      ));
    }
  }
  for (const cycle of roadmapDependencyCycles) {
    gaps.push(gap(
      `roadmap-dependency-cycle:${cycle.id}`,
      'ROADMAP_DEPENDENCY_CYCLE',
      cycle.cycle[0],
      'The canonical roadmap workstream dependency anchors form a directed cycle.',
      cycle.cycle.map((id) => ({ document: 'docs/DEVELOPMENT_ROADMAP.md', subsystemId: id })),
    ));
  }

  const milestoneIds = milestoneRecords.map((item) => item.milestoneId);
  const duplicateMilestoneIds = milestoneIds.filter((id, index) => milestoneIds.indexOf(id) !== index);
  for (const id of Array.from(new Set(duplicateMilestoneIds)).sort()) {
    gaps.push(gap(
      `roadmap-milestone-duplicate:${id}`,
      'ROADMAP_MILESTONE_DUPLICATE_ID',
      id,
      'The canonical roadmap contains duplicate milestone IDs.',
      milestoneRecords.filter((item) => item.milestoneId === id)
        .map((item) => item.roadmapSource).filter(Boolean),
    ));
  }
  for (const milestone of milestoneRecords) {
    if (milestone.reconciliationState !== 'RECONCILED' ||
        !milestone.acceptanceMatrixPresent || milestone.matrixParseState) {
      gaps.push(gap(
        `roadmap-milestone-acceptance:${milestone.milestoneId}`,
        'ROADMAP_MILESTONE_ACCEPTANCE_RECONCILIATION',
        milestone.milestoneId,
        `Roadmap/acceptance-matrix reconciliation is ${milestone.reconciliationState}; no acceptance was inferred.`,
        [milestone.roadmapSource, milestone.acceptanceMatrixSource].filter(Boolean),
      ));
    }
  }
  const workstreamIds = workstreamRecords.map((item) => item.subsystemId);
  const duplicateWorkstreamIds = workstreamIds.filter((id, index) => workstreamIds.indexOf(id) !== index);
  for (const id of Array.from(new Set(duplicateWorkstreamIds)).sort()) {
    gaps.push(gap(
      `roadmap-workstream-duplicate:${id}`,
      'ROADMAP_WORKSTREAM_DUPLICATE_SUBSYSTEM',
      id,
      'The canonical roadmap contains duplicate workstream rows for this subsystem.',
      workstreamRecords.filter((item) => item.subsystemId === id)
        .map((item) => item.source).filter(Boolean),
    ));
  }
  for (const workstream of workstreamRecords.filter((item) => !item.subsystemKnown)) {
    gaps.push(gap(
      `roadmap-workstream-unknown:${workstream.subsystemId}`,
      'ROADMAP_WORKSTREAM_UNKNOWN_SUBSYSTEM',
      workstream.subsystemId,
      'A canonical roadmap workstream references a subsystem absent from the subsystem catalog.',
      [workstream.source].filter(Boolean),
    ));
  }
  for (const subsystemId of Array.from(subsystemIds).filter((id) => !workstreamIds.includes(id)).sort()) {
    gaps.push(gap(
      `roadmap-workstream-missing:${subsystemId}`,
      'ROADMAP_WORKSTREAM_MISSING',
      subsystemId,
      'A canonical subsystem has no matching whole-ecosystem roadmap workstream row.',
      [],
    ));
  }

  for (const candidate of (evidenceScan.candidates || []).filter((item) =>
    item.classification === 'UNKNOWN_FEATURE_REFERENCE')) {
    gaps.push(gap(
      `unknown-feature-evidence:${candidate.featureId}:${sha256(candidate.artifactPath).slice(0, 12)}`,
      'UNKNOWN_FEATURE_EVIDENCE_REFERENCE',
      candidate.featureId,
      'An evidence artifact explicitly references a feature ID absent from the current canonical registry.',
      [{ document: candidate.artifactPath, digest: candidate.artifactDigest }],
    ));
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
    const graphComparison = Array.isArray(architecture.dependencyGraph &&
      architecture.dependencyGraph.comparisons)
      ? architecture.dependencyGraph.comparisons.find((item) =>
        item && item.subsystemId === subsystem.id) || null
      : null;
    const record = {
      subsystemId: subsystem.id,
      graphEntryPresent: evidence.graphEntryPresent === true,
      graphDeclared,
      catalogDeclared,
      catalogPositiveDeclarations: clone(subsystem.catalogDependencyDeclarations || []),
      catalogNegativeDeclarations: clone(subsystem.catalogDependencyNegations || []),
      catalogDependencySource: {
        document: 'docs/SUBSYSTEM_CATALOG.md',
        line: Number.isSafeInteger(subsystem.sourceRef && subsystem.sourceRef.line)
          ? subsystem.sourceRef.line : null,
        column: 'Dependencies',
        digest: subsystem.sourceRef && subsystem.sourceRef.digest || null,
        method: 'explicit subsystem IDs or exact documented aliases only; no fuzzy inference',
      },
      graphSourceRefs: (graphComparison && Array.isArray(graphComparison.graphSourceRefs)
        ? graphComparison.graphSourceRefs : []).map(sourceRef).filter(Boolean),
      negativeGraphConflicts: clone(subsystem.catalogDependencyNegations || [])
        .filter((item) => item && typeof item.subsystemId === 'string' &&
          graphDeclared.includes(item.subsystemId)),
      graphOnly: graphDeclared.filter((id) => !catalogDeclared.includes(id)),
      catalogOnly: catalogDeclared.filter((id) => !graphDeclared.includes(id)),
      unresolvedCatalogDeclarations: clone(subsystem.unresolvedCatalogDependencies || []),
      source: sourceRef(evidence.document ? evidence : subsystem.sourceRef),
      catalogSource: sourceRef(subsystem.sourceRef),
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
    if (record.negativeGraphConflicts.length) {
      gaps.push(gap(
        `dependency-negation-conflict:${subsystem.id}`,
        'DEPENDENCY_NEGATION_GRAPH_CONTRADICTION',
        subsystem.id,
        'The typed dependency graph contains an edge explicitly negated by the subsystem catalog.',
        [record.source, record.catalogSource].filter(Boolean),
      ));
    }
  }

  const dependencySourceReconciliation = dependencyRecords.map((dependency) => {
    const workstream = workstreamRecords.find((item) =>
      item.subsystemId === dependency.subsystemId) || null;
    const graphDeclared = dependency.graphDeclared.slice().sort();
    const catalogDeclared = dependency.catalogDeclared.slice().sort();
    const roadmapDeclared = workstream
      ? workstream.resolvedSubsystemDependencies.slice().sort() : [];
    const graphOnlyRoadmap = graphDeclared.filter((id) => !roadmapDeclared.includes(id));
    const roadmapOnlyGraph = roadmapDeclared.filter((id) => !graphDeclared.includes(id));
    const catalogOnlyRoadmap = catalogDeclared.filter((id) => !roadmapDeclared.includes(id));
    const roadmapOnlyCatalog = roadmapDeclared.filter((id) => !catalogDeclared.includes(id));
    const unresolvedAnchor = Boolean(workstream &&
      (workstream.unresolvedText || workstream.unknownIdentifierTokens.length ||
       !workstream.dependencyAnchor));
    const status = !workstream ? 'MISSING_WORKSTREAM'
      : unresolvedAnchor ? 'UNRESOLVED_ROADMAP_ANCHOR'
        : graphOnlyRoadmap.length || roadmapOnlyGraph.length ||
          catalogOnlyRoadmap.length || roadmapOnlyCatalog.length
          ? 'SOURCE_MISMATCH' : 'MATCHED';
    return {
      subsystemId: dependency.subsystemId,
      status,
      typedGraphDependencies: graphDeclared,
      catalogDependencies: catalogDeclared,
      roadmapDependencies: roadmapDeclared,
      graphOnlyRoadmap,
      roadmapOnlyGraph,
      catalogOnlyRoadmap,
      roadmapOnlyCatalog,
      unresolvedAnchor,
      roadmapDependencyAnchor: workstream ? workstream.dependencyAnchor : null,
      roadmapUnknownIdentifierTokens: workstream
        ? clone(workstream.unknownIdentifierTokens || []) : [],
      roadmapUnresolvedText: workstream ? workstream.unresolvedText || null : null,
      roadmapResolvedSubsystemDependencies: roadmapDeclared,
      catalogPositiveDeclarations: clone(dependency.catalogPositiveDeclarations || []),
      catalogNegativeDeclarations: clone(dependency.catalogNegativeDeclarations || []),
      unresolvedCatalogDeclarations: clone(dependency.unresolvedCatalogDeclarations || []),
      catalogDependencySource: clone(dependency.catalogDependencySource),
      graphSourceRefs: clone(dependency.graphSourceRefs || []),
      typedGraphSource: dependency.source,
      catalogSource: dependency.catalogSource,
      roadmapSource: workstream ? workstream.source : null,
    };
  }).sort((a, b) => a.subsystemId.localeCompare(b.subsystemId));
  for (const item of dependencySourceReconciliation) {
    if (item.graphOnlyRoadmap.length || item.roadmapOnlyGraph.length) {
      gaps.push(gap(
        `roadmap-typed-graph-mismatch:${item.subsystemId}`,
        'ROADMAP_TYPED_GRAPH_MISMATCH',
        item.subsystemId,
        'Roadmap-derived subsystem dependencies differ from the typed canonical Dependency Graph.',
        [item.typedGraphSource, item.roadmapSource].filter(Boolean),
      ));
    }
    if (item.catalogOnlyRoadmap.length || item.roadmapOnlyCatalog.length) {
      gaps.push(gap(
        `roadmap-catalog-mismatch:${item.subsystemId}`,
        'ROADMAP_CATALOG_MISMATCH',
        item.subsystemId,
        'Roadmap-derived subsystem dependencies differ from catalog-derived dependency declarations.',
        [item.catalogSource, item.roadmapSource].filter(Boolean),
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
  const featureContractCoverage = {
    totalFeatureCount: featureRecords.length,
    exactFeatureContractIds: featureRecords.filter((item) =>
      item.mappingStatus === 'EXACT_FEATURE_CONTRACT').map((item) => item.featureId),
    ambiguousFeatureContractIds: featureRecords.filter((item) =>
      item.mappingStatus === 'AMBIGUOUS_MAPPING').map((item) => item.featureId),
    wrongSubsystemReferenceIds: featureRecords.filter((item) =>
      item.mappingStatus === 'WRONG_SUBSYSTEM').map((item) => item.featureId),
    groupedReferenceIds: featureRecords.filter((item) =>
      item.mappingStatus === 'GROUPED_REFERENCE').map((item) => item.featureId),
    contextualMentionIds: featureRecords.filter((item) =>
      item.mappingStatus === 'CONTEXTUAL_MENTION').map((item) => item.featureId),
    missingSpecificationIds: featureRecords.filter((item) =>
      item.mappingStatus === 'MISSING_SPECIFICATION').map((item) => item.featureId),
    subsystemSectionCandidateFeatureIds: featureRecords.filter((item) =>
      item.subsystemSectionCandidates.length > 0).map((item) => item.featureId),
  };
  featureContractCoverage.status = featureContractCoverage.exactFeatureContractIds.length ===
    featureContractCoverage.totalFeatureCount
    ? 'ALL_FEATURES_HAVE_EXACT_CONTRACT_REFERENCES'
    : 'FEATURE_CONTRACT_TRACEABILITY_INCOMPLETE';
  const catalogDependencyProposalBody = {
    status: 'PROPOSAL_ONLY_NOT_CANONICAL',
    sourceAuthority: 'docs/SUBSYSTEM_CATALOG.md Dependencies column',
    directionRule: 'If subsystem A declares dependency on subsystem B, the proposed normalized edge is prerequisite B -> dependent A.',
    edges: dependencyRecords.flatMap((dependency) =>
      dependency.catalogDeclared.map((prerequisiteId) => ({
        prerequisiteId,
        dependentId: dependency.subsystemId,
        relationshipType: 'DEPENDS_ON',
        status: 'PROPOSAL_ONLY_NOT_PRESENT_IN_CANONICAL_GRAPH',
        source: clone(dependency.catalogDependencySource),
        declarations: clone(dependency.catalogPositiveDeclarations.filter((item) =>
          item.subsystemId === prerequisiteId)),
      })))
      .sort((a, b) => `${a.prerequisiteId}->${a.dependentId}`.localeCompare(
        `${b.prerequisiteId}->${b.dependentId}`)),
    negativeConstraints: dependencyRecords.flatMap((dependency) =>
      dependency.catalogNegativeDeclarations.map((declaration) => ({
        subsystemId: dependency.subsystemId,
        declaration: clone(declaration),
        source: clone(dependency.catalogDependencySource),
      })))
      .sort((a, b) => `${a.subsystemId}:${JSON.stringify(a.declaration)}`
        .localeCompare(`${b.subsystemId}:${JSON.stringify(b.declaration)}`)),
    unresolvedDeclarations: dependencyRecords.flatMap((dependency) =>
      dependency.unresolvedCatalogDeclarations.map((declaration) => ({
        subsystemId: dependency.subsystemId,
        declaration: clone(declaration),
        source: clone(dependency.catalogDependencySource),
      })))
      .sort((a, b) => `${a.subsystemId}:${a.declaration.originalDeclaration}`
        .localeCompare(`${b.subsystemId}:${b.declaration.originalDeclaration}`)),
    canonicalGraphModified: false,
    lifecyclePromotion: false,
    taskAdmission: false,
    taskExecution: false,
  };
  const catalogDependencyProposal = {
    ...catalogDependencyProposalBody,
    digest: sha256(stable(catalogDependencyProposalBody)),
  };

  const sourceDocuments = importMetadata.sourceDocuments || {};
  const roadmapTraceForGap = (item) => {
    const exactSubsystemIds = new Set();
    const exactMilestoneIds = new Set();
    if (subsystemIds.has(item.subjectId)) exactSubsystemIds.add(item.subjectId);
    if (knownMilestoneIds.has(item.subjectId)) exactMilestoneIds.add(item.subjectId);
    const feature = featureRecords.find((record) => record.featureId === item.subjectId);
    if (feature) {
      for (const id of feature.subsystemIds) {
        if (subsystemIds.has(id)) exactSubsystemIds.add(id);
      }
    }
    const interaction = interactionRecords.find((record) =>
      record.source && (item.evidence || []).some((evidence) =>
        evidence && evidence.document === record.source.document &&
        evidence.line === record.source.line));
    if (interaction) {
      for (const id of interaction.endpointSubsystemIds) exactSubsystemIds.add(id);
    }
    const subsystemIdsForGap = Array.from(exactSubsystemIds).sort();
    const linkedWorkstreams = workstreamRecords.filter((record) =>
      subsystemIdsForGap.includes(record.subsystemId));
    const milestoneIdsForGap = Array.from(new Set([
      ...exactMilestoneIds,
      ...linkedWorkstreams.flatMap((record) => record.resolvedMilestoneDependencies),
    ])).sort();
    const linkedDependencyContracts = dependencyRecords.filter((record) =>
      subsystemIdsForGap.includes(record.subsystemId));
    const linkedSubsystemEdges = roadmapDependencyEdges.filter((edge) =>
      subsystemIdsForGap.includes(edge.from) || subsystemIdsForGap.includes(edge.to));
    const linkedMilestoneEdges = roadmapMilestonePrerequisiteEdges.filter((edge) =>
      milestoneIdsForGap.includes(edge.from) || milestoneIdsForGap.includes(edge.to));
    const sourceRefs = [
      ...linkedWorkstreams.map((record) => record.source),
      ...linkedDependencyContracts.flatMap((record) => [record.source, record.catalogSource]),
      ...linkedSubsystemEdges.map((edge) => edge.source),
      ...linkedMilestoneEdges.map((edge) => edge.source),
    ].filter(Boolean);
    const uniqueSourceRefs = Array.from(new Map(sourceRefs.map((entry) =>
      [stable(entry), entry])).values()).sort((a, b) =>
      String(a.document).localeCompare(String(b.document)) ||
      Number(a.line || 0) - Number(b.line || 0));
    const status = subsystemIdsForGap.length || milestoneIdsForGap.length
      ? linkedWorkstreams.length || milestoneIdsForGap.length
        ? 'EXACT_CANONICAL_ROADMAP_LINK'
        : 'CANONICAL_TARGET_WITHOUT_WORKSTREAM'
      : 'NO_EXACT_CANONICAL_ROADMAP_TARGET';
    const body = {
      status,
      subsystemIds: subsystemIdsForGap,
      milestoneIds: milestoneIdsForGap,
      dependencyContracts: linkedDependencyContracts,
      workstreams: linkedWorkstreams.map((record) => ({
        subsystemId: record.subsystemId,
        source: record.source,
        dependencyAnchor: record.dependencyAnchor,
        resolvedSubsystemDependencies: record.resolvedSubsystemDependencies,
        resolvedMilestoneDependencies: record.resolvedMilestoneDependencies,
      })),
      subsystemDependencyEdges: linkedSubsystemEdges,
      milestoneDependencyEdges: linkedMilestoneEdges,
      sourceRefs: uniqueSourceRefs,
      inferencePolicy: 'EXACT_CANONICAL_IDS_ONLY_NO_DESCRIPTIVE_TEXT_EDGE_INFERENCE',
    };
    return { ...body, traceDigest: sha256(stable(body)) };
  };
  const taskProposals = gaps.map((item) => {
    const proposalCore = {
      proposalId: `GAP-${sha256(stable({
        gapId: item.id,
        gapDigest: item.gapDigest,
      })).slice(0, 20).toUpperCase()}`,
      sourceGapId: item.id,
      sourceGapDigest: item.gapDigest,
      kind: item.kind,
      subjectId: item.subjectId,
      title: `Resolve ${item.kind}: ${item.subjectId}`,
      rationale: item.reason,
      remediation: remediationForGap(item.kind),
      roadmapTrace: roadmapTraceForGap(item),
      sourceRefs: clone(item.evidence),
      sourceDocumentDigests: Array.from(new Set((item.evidence || [])
        .map((entry) => entry && entry.digest).filter((digest) =>
          typeof digest === 'string' && /^[a-f0-9]{64}$/i.test(digest)))).sort(),
      status: 'PROPOSAL_ONLY',
      admissionState: 'NOT_ADMITTED',
      executionState: 'NOT_EXECUTED',
      lifecyclePromotion: false,
      requiresOwnerOrGovernanceReview: true,
    };
    return { ...proposalCore, proposalDigest: sha256(stable(proposalCore)) };
  }).sort((a, b) => a.proposalId.localeCompare(b.proposalId));

  const summary = {
    featureCount: featureRecords.length,
    mappedFeatureCount: featureRecords.filter((item) => item.subsystemIds.length > 0).length,
    unmappedFeatureCount: unmappedFeatureIds.length,
    coreDomainSubsystemCount,
    domainRegisterCount: domainRegister.length,
    expectedDomainCount,
    externalEconomySubsystemCount,
    domainIdsWithoutSubsystemCount: domainIdsWithoutSubsystem.length,
    subsystemsWithoutDomainCount: subsystemsWithoutDomain.length,
    domainNameMismatchCount,
    domainNameMissingCount,
    domainCoverageStatus,
    canonicalMissingSubsystemCount: integrityArrayCount('missingSubsystemIds'),
    canonicalUnexpectedSubsystemCount: integrityArrayCount('unexpectedSubsystemIds'),
    canonicalMissingFeatureCount: integrityArrayCount('missingFeatureIds'),
    canonicalUnexpectedFeatureCount: integrityArrayCount('unexpectedFeatureIds'),
    canonicalUnregisteredFeatureCount: integrityArrayCount('unregisteredFeatureIds'),
    canonicalDuplicateSubsystemCount: integrityArrayCount('duplicateSubsystemIds'),
    canonicalDuplicateFeatureCount: integrityArrayCount('duplicateFeatureIds'),
    canonicalDuplicateMilestoneCount: integrityArrayCount('duplicateMilestoneIds'),
    canonicalImportCompleteSourceSet: canonicalImportIntegrity
      ? canonicalImportIntegrity.completeSourceSet === true : null,
    canonicalRequiredDocumentCount: canonicalImportIntegrity &&
      Array.isArray(canonicalImportIntegrity.requiredDocuments)
      ? canonicalImportIntegrity.requiredDocuments.length : 0,
    canonicalSourceDigestCount: Object.keys(sourceDocuments).length,
    unresolvedHistoricalItemCount: unresolvedHistorical.length,
    lifecycleDefinitionCount: lifecycleDefinitions.length,
    implementationStatusClaimCount: implementationStatusClaims.length,
    implementationStatusClaimsExactlyMappedCount: implementationStatusReconciliation.filter((item) =>
      item.mappingStatus === 'EXACT_SUBSYSTEM_MATCH').length,
    implementationStatusClaimsAmbiguousCount: implementationStatusReconciliation.filter((item) =>
      item.mappingStatus === 'AMBIGUOUS_SUBSYSTEM_MATCH').length,
    implementationStatusClaimsUnmappedCount: implementationStatusReconciliation.filter((item) =>
      item.mappingStatus === 'UNMAPPED_DOCUMENTARY_CLAIM').length,
    taskProposalRoadmapLinkedCount: taskProposals.filter((item) =>
      item.roadmapTrace.status === 'EXACT_CANONICAL_ROADMAP_LINK').length,
    taskProposalCanonicalTargetWithoutWorkstreamCount: taskProposals.filter((item) =>
      item.roadmapTrace.status === 'CANONICAL_TARGET_WITHOUT_WORKSTREAM').length,
    taskProposalRoadmapUnlinkedCount: taskProposals.filter((item) =>
      item.roadmapTrace.status === 'NO_EXACT_CANONICAL_ROADMAP_TARGET').length,
    coreSubsystemsWithoutFeatureMapping: featureSubsystemCoverage.filter((item) =>
      item.role === 'CORE_DOMAIN_SUBSYSTEM' && !item.mappedFeatureCount).length,
    exactFeatureContractCount: featureContractCoverage.exactFeatureContractIds.length,
    ambiguousFeatureContractCount: featureContractCoverage.ambiguousFeatureContractIds.length,
    wrongSubsystemFeatureReferenceCount: featureContractCoverage.wrongSubsystemReferenceIds.length,
    groupedFeatureReferenceCount: featureContractCoverage.groupedReferenceIds.length,
    contextualFeatureMentionCount: featureContractCoverage.contextualMentionIds.length,
    missingFeatureSpecificationReferenceCount: featureContractCoverage.missingSpecificationIds.length,
    subsystemSectionCandidateFeatureCount: featureContractCoverage.subsystemSectionCandidateFeatureIds.length,
    featureContractCoverageStatus: featureContractCoverage.status,
    implementationEvidenceEstablishedCount: featureRecords.filter((item) =>
      item.implementationEvidenceState === 'ESTABLISHED').length,
    subsystemStatusCandidateCount: featureRecords.reduce((total, item) =>
      total + item.subsystemStatusCandidates.length, 0),
    explicitEvidenceArtifactCandidateCount: featureRecords.reduce((total, item) =>
      total + item.explicitEvidenceArtifactCandidates.length, 0),
    evidenceMigrationCandidateCount: evidenceMigrationPlan.recordCount,
    evidenceMigrationAcceptedCount: evidenceMigrationPlan.acceptedCount,
    unknownEvidenceReferenceCount: (evidenceScan.candidates || []).filter((item) =>
      item.classification === 'UNKNOWN_FEATURE_REFERENCE').length,
    subsystemOwnerMissingCount: ownershipRecords.filter((item) => !item.owner).length,
    networkIdentityAuthorityStatus,
    interactionCount: interactionRecords.length,
    interactionsWithExplicitEndpointIds: interactionRecords.filter((item) =>
      item.endpointMappingStatus === 'EXPLICIT_SUBSYSTEM_ENDPOINTS').length,
    interactionsWithPartialEndpointIds: interactionRecords.filter((item) =>
      item.endpointMappingStatus === 'PARTIAL_EXPLICIT_SUBSYSTEM_ENDPOINTS').length,
    interactionsWithUnknownEndpointIds: interactionRecords.filter((item) =>
      item.endpointMappingStatus === 'UNKNOWN_SUBSYSTEM_ENDPOINTS').length,
    interactionsWithNameOnlyOrUnresolvedEndpoints: interactionRecords.filter((item) =>
      item.endpointMappingStatus === 'NAME_ONLY_OR_UNRESOLVED_ENDPOINTS').length,
    interactionsWithIncompleteEndpointMappings: interactionRecords.filter((item) =>
      item.endpointMappingStatus === 'PARTIAL_EXPLICIT_SUBSYSTEM_ENDPOINTS' ||
      item.endpointMappingStatus === 'NAME_ONLY_OR_UNRESOLVED_ENDPOINTS').length,
    interactionsWithIncompleteContractMetadata: interactionRecords.filter((item) =>
      item.missingContract || item.missingAuthorityRule).length,
    roadmapMilestoneCount: milestoneRecords.length,
    roadmapMilestoneReconciledCount: milestoneRecords.filter((item) =>
      item.reconciliationState === 'RECONCILED' && item.acceptanceMatrixPresent &&
      !item.matrixParseState).length,
    roadmapMilestoneAcceptanceGapCount: milestoneRecords.filter((item) =>
      item.reconciliationState !== 'RECONCILED' || !item.acceptanceMatrixPresent ||
      item.matrixParseState).length,
    roadmapMilestonePrerequisiteMismatchCount: milestonePrerequisiteReconciliation.filter((item) =>
      item.status === 'PREREQUISITE_MISMATCH').length,
    roadmapMilestonePrerequisiteUnresolvedCount: milestonePrerequisiteReconciliation.filter((item) =>
      item.status === 'UNRESOLVED_PREREQUISITE_REFERENCE').length,
    roadmapMilestonePrerequisiteEdgeCount: roadmapMilestonePrerequisiteEdges.length,
    roadmapMilestonePrerequisiteCycleCount: roadmapMilestonePrerequisiteCycles.length,
    roadmapWorkstreamCount: workstreamRecords.length,
    roadmapWorkstreamsUnknownSubsystemCount: workstreamRecords.filter((item) =>
      !item.subsystemKnown).length,
    subsystemsWithoutRoadmapWorkstreamCount: Array.from(subsystemIds)
      .filter((id) => !workstreamIds.includes(id)).length,
    roadmapDependencyEdgeCount: roadmapDependencyEdges.length,
    roadmapDependencyCycleCount: roadmapDependencyCycles.length,
    roadmapDependencyAnchorUnresolvedCount: workstreamRecords.filter((item) =>
      item.unresolvedText || item.unknownIdentifierTokens.length || !item.dependencyAnchor).length,
    roadmapDependencySourceReconciliationCount: dependencySourceReconciliation.length,
    roadmapTypedGraphMismatchCount: dependencySourceReconciliation.filter((item) =>
      item.graphOnlyRoadmap.length || item.roadmapOnlyGraph.length).length,
    roadmapCatalogMismatchCount: dependencySourceReconciliation.filter((item) =>
      item.catalogOnlyRoadmap.length || item.roadmapOnlyCatalog.length).length,
    subsystemCount: dependencyRecords.length,
    dependencyGraphEntryCount: dependencyRecords.filter((item) => item.graphEntryPresent).length,
    dependencyMismatchCount: dependencyRecords.filter((item) =>
      item.graphOnly.length || item.catalogOnly.length).length,
    catalogNegativeDependencyDeclarationCount: dependencyRecords.reduce((total, item) =>
      total + item.catalogNegativeDeclarations.length, 0),
    dependencyNegationGraphConflictCount: dependencyRecords.reduce((total, item) =>
      total + item.negativeGraphConflicts.length, 0),
    unresolvedGapCount: gaps.length,
    taskProposalCount: taskProposals.length,
    taskProposalsWithSourceEvidenceCount: taskProposals.filter((item) =>
      item.sourceRefs.length > 0).length,
    taskProposalsWithoutSourceEvidenceCount: taskProposals.filter((item) =>
      item.sourceRefs.length === 0).length,
    blockingGapCount: gaps.filter((item) =>
      item.kind === 'CANONICAL_IMPORT_FINDING' ||
      item.kind === 'DEPENDENCY_SOURCE_MISMATCH' ||
      item.kind === 'DEPENDENCY_NEGATION_GRAPH_CONTRADICTION' ||
      item.kind === 'INTERACTION_UNKNOWN_SUBSYSTEM_ENDPOINT' ||
      item.kind === 'INTERACTION_ENDPOINT_MAPPING_INCOMPLETE' ||
      item.kind === 'INTERACTION_CONTRACT_METADATA_INCOMPLETE' ||
      item.kind === 'HISTORICAL_SPECIFICATION_UNRESOLVED').length,
  };
  const body = {
    schemaVersion: 1,
    status: gaps.length ? 'RECONCILED_WITH_GAPS' : 'RECONCILED',
    specificationVersion: importMetadata.specVersion || null,
    sourceDocuments: clone(sourceDocuments),
    summary,
    canonicalIntegrity: clone(canonicalIntegrity),
    canonicalImportIntegrity: clone(canonicalImportIntegrity),
    historicalReconciliation: {
      unresolvedCount: unresolvedHistorical.length,
      unresolvedItems: clone(unresolvedHistorical),
    },
    lifecycleDefinitions: clone(lifecycleDefinitions),
    implementationStatusClaims: clone(implementationStatusClaims),
    implementationStatusReconciliation: clone(implementationStatusReconciliation),
    features: featureRecords,
    featureContractCoverage,
    featureSubsystemCoverage,
    interactions: interactionRecords,
    subsystemOwnership: ownershipRecords,
    unknownFeatureSubsystemReferences,
    domainCoverage: {
      expectedDomainCount,
      domainRegisterCount: domainRegister.length,
      coreDomainSubsystemCount,
      externalEconomySubsystemCount,
      status: domainCoverageStatus,
      mappingBasis: 'Exact Global Master Plan domain ID to canonical subsystem ID equality; no alias inference.',
      domains: domainRecords,
      domainNameMismatchCount,
      domainNameMissingCount,
      externalExtensions: externalExtensionRecords,
      domainIdsWithoutSubsystem,
      subsystemsWithoutDomain,
      integrity: clone(domainRegisterIntegrity),
    },
    dependencies: dependencyRecords,
    dependencyGraphInventory: {
      source: clone(architecture.dependencyGraph && architecture.dependencyGraph.sourceRef || null),
      typedEdgeCount: Array.isArray(architecture.dependencyGraph && architecture.dependencyGraph.edges)
        ? architecture.dependencyGraph.edges.length : 0,
      visualDeclarationCount: Array.isArray(architecture.dependencyGraph &&
        architecture.dependencyGraph.visualDeclarations)
        ? architecture.dependencyGraph.visualDeclarations.length : 0,
      visualSubsystemIds: Array.from(new Set(
        (architecture.dependencyGraph && architecture.dependencyGraph.visualDeclarations || [])
          .map((item) => item.subsystemId).filter((id) => typeof id === 'string'))).sort(),
      typedGraphDirectionPolicy: 'Only explicit DEPENDS_ON / DEPENDENT_OF declarations create directed edges; visual hierarchy is never directional evidence.',
      canonicalGraphModified: false,
    },
    catalogDependencyProposal,
    roadmap: {
      milestones: milestoneRecords,
      milestonePrerequisiteReconciliation,
      milestonePrerequisiteEdges: roadmapMilestonePrerequisiteEdges,
      milestonePrerequisiteCycles: roadmapMilestonePrerequisiteCycles,
      workstreams: workstreamRecords,
      dependencyEdges: roadmapDependencyEdges,
      dependencyCycles: roadmapDependencyCycles,
      dependencySourceReconciliation,
    },
    evidenceArtifactScan: clone(evidenceScan),
    evidenceMigrationPlan: clone(evidenceMigrationPlan),
    gaps,
    taskProposals,
    authorityBoundary: {
      canonicalSourcesAreReadOnly: true,
      canonicalContractsWereNotCreatedOrModified: true,
      missingContractsRemainProposalOnly: true,
      lifecycleStatesWereNotAdvanced: true,
      tasksWereNotAdmittedOrExecuted: true,
      taskProposalsAreProposalOnly: true,
      simulationKernelWorldStateWasNotAccessed: true,
      galaxyNetworkRemainsIndependent: true,
    },
  };
  return Object.freeze({ ...body, reconciliationDigest: sha256(stable(body)) });
}

function createControlPlaneReconciler({ masterSpec, evidenceRoot, evidenceScanLimits, ciEvidenceVerifier } = {}) {
  if (!masterSpec || typeof masterSpec.ingest !== 'function') {
    throw new TypeError('masterSpec.ingest is required');
  }
  const resolvedEvidenceRoot = evidenceRoot ||
    (typeof masterSpec.repositoryRoot === 'string'
      ? path.join(masterSpec.repositoryRoot, 'evidence') : null);
  function reconcile() {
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
    const evidenceArtifactScan = scanStructuredEvidenceArtifacts(
      resolvedEvidenceRoot,
      (imported.canonicalArchitecture.features || []).map((feature) => feature.id),
      evidenceScanLimits,
    );
    return reconcileArchitecture(imported.canonicalArchitecture, {
      ...imported,
      evidenceRoot: resolvedEvidenceRoot,
      evidenceArtifactScan,
    });
  }

  return Object.freeze({
    async verifyCandidate(candidate) {
      const localValidation = validateEvidenceCandidate(
        candidate, resolvedEvidenceRoot, masterSpec.repositoryRoot || null);
      if (localValidation.migrationStatus !== 'CANDIDATE_ARTIFACT_FIELDS_PRESENT_REVIEW_REQUIRED') {
        return {
          status: 'LOCAL_VALIDATION_FAILED',
          localValidation,
          independentAcceptance: 'NOT_ESTABLISHED',
          lifecyclePromotion: false,
        };
      }
      if (!ciEvidenceVerifier || typeof ciEvidenceVerifier.verify !== 'function') {
        return {
          status: 'TRUSTED_CI_VERIFIER_NOT_CONFIGURED',
          localValidation,
          independentAcceptance: 'NOT_ESTABLISHED',
          lifecyclePromotion: false,
        };
      }
      const ciVerification = await ciEvidenceVerifier.verify(localValidation);
      return {
        status: ciVerification.status,
        localValidation,
        ciVerification,
        independentAcceptance: 'NOT_ESTABLISHED',
        lifecyclePromotion: false,
      };
    },
    reconcile,
    reconcileIntoRoadmap(roadmapEngine) {
      if (!roadmapEngine || typeof roadmapEngine.ingestReconciliationProposals !== 'function') {
        throw Object.assign(new TypeError(
          'roadmapEngine.ingestReconciliationProposals is required',
        ), { code: 'control_plane.roadmap_intake_unavailable' });
      }
      const report = reconcile();
      const intake = roadmapEngine.ingestReconciliationProposals(report);
      return Object.freeze({
        status: 'RECONCILED_AND_INGESTED_PROPOSAL_ONLY',
        report,
        intake,
        admissionState: 'NOT_ADMITTED',
        executionState: 'NOT_EXECUTED',
        lifecyclePromotion: false,
      });
    },
  });
}

module.exports = { createControlPlaneReconciler, reconcileArchitecture, scanStructuredEvidenceArtifacts, validateEvidenceCandidate, migrateEvidenceCandidates, validateSourceReferences, createTrustedCiEvidenceVerifier, createPublicGitHubActionsVerifier };

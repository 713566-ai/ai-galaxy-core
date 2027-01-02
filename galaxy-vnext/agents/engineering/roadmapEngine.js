'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { evaluatePhase73Gate } = require('./phase73Gate');

const BEGIN = '<!-- GALAXY_ENGINEERING_STATUS:BEGIN -->';
const END = '<!-- GALAXY_ENGINEERING_STATUS:END -->';
const CANONICAL_LIFECYCLE = Object.freeze([
  'SPECIFIED',
  'PLANNED',
  'IMPLEMENTED',
  'VERIFIED_BOUNDED',
  'INTEGRATED',
  'OPERATIONALLY_QUALIFIED',
]);
const LIFECYCLE_RANK = Object.freeze(Object.fromEntries(
  CANONICAL_LIFECYCLE.map((state, index) => [state, index])));
const LIFECYCLE_TRANSITIONS = Object.freeze({
  SPECIFIED: 'PLANNED',
  PLANNED: 'IMPLEMENTED',
  IMPLEMENTED: 'VERIFIED_BOUNDED',
  VERIFIED_BOUNDED: 'INTEGRATED',
  INTEGRATED: 'OPERATIONALLY_QUALIFIED',
  OPERATIONALLY_QUALIFIED: null,
});
const LIFECYCLE_DECISION_STATES = Object.freeze([
  'ACCEPTED', 'AUTHORIZED', 'BLOCKED', 'DEFERRED',
]);
const SHA256 = /^[a-f0-9]{64}$/i;

function bufferSha(value) {
  return crypto.createHash('sha256').update(value).digest('hex');
}
function stableStringify(value) {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(',')}]`;
  const keys = Object.keys(value).sort();
  return `{${keys.map((key) => `${JSON.stringify(key)}:${stableStringify(value[key])}`).join(',')}}`;
}
function hashJson(value) { return bufferSha(stableStringify(value)); }
function cloneJson(value) { return JSON.parse(JSON.stringify(value)); }
function sensitiveAcceptancePaths(value, prefix = '', out = []) {
  if (!value || typeof value !== 'object') return out;
  for (const [key, item] of Object.entries(value)) {
    const current = prefix ? `${prefix}.${key}` : key;
    if (/secret|token|credential|private.?key|password|authorization/i.test(key)) {
      out.push(current);
    } else sensitiveAcceptancePaths(item, current, out);
  }
  return out;
}
function validSha(value) { return typeof value === 'string' && SHA256.test(value); }
function validTimestamp(value) {
  return typeof value === 'string' && value.length <= 64 && Number.isFinite(Date.parse(value));
}
function digestBodyFor(record) {
  if (!record || typeof record !== 'object' || Array.isArray(record)) {
    return record === undefined ? null : record;
  }
  const body = { ...record };
  delete body.recordDigest;
  delete body.digest;
  delete body.checksum;
  return body;
}
function digestMatchesFor(supplied, kind, record) {
  if (!validSha(supplied)) return false;
  const body = digestBodyFor(record);
  const values = [
    stableStringify(body),
    JSON.stringify(body),
    stableStringify({ kind, record: body }),
    JSON.stringify({ kind, record: body }),
  ];
  return new Set(values.map((value) => bufferSha(value))).has(supplied.toLowerCase());
}
function nestedEvidenceRecord(part) {
  return part && typeof part === 'object' && part.record &&
    typeof part.record === 'object' && !Array.isArray(part.record) ? part.record : part;
}
function provenanceIdentity(value) {
  if (typeof value === 'string') return value.trim() || null;
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  for (const key of ['id', 'actorId', 'agentId', 'operatorId', 'workerId', 'testerId',
    'reviewerId', 'provenanceId', 'authority']) {
    if (typeof value[key] === 'string' && value[key].trim()) return value[key].trim();
  }
  return null;
}
function provenancePresent(value) {
  if (typeof value === 'string') return Boolean(value.trim());
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  return Object.keys(value).length > 0 &&
    Object.values(value).some((item) => item !== null && item !== undefined &&
      (typeof item !== 'string' || item.trim()));
}
function upper(value) { return typeof value === 'string' ? value.trim().toUpperCase() : ''; }
function overlaps(a, b) {
  return a.some((left) => b.some((right) =>
    left === right || left.startsWith(`${right}/`) || right.startsWith(`${left}/`)));
}
function slug(value) {
  return String(value || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
}
function json(value) { return JSON.stringify(value); }
function artifactDigestForChanges(changes) {
  const normalized = (changes || []).map((item) => ({
    path: item.path,
    beforeDigest: item.beforeDigest,
    afterDigest: item.afterDigest,
    kind: item.kind,
  })).sort((a, b) => a.path < b.path ? -1 : a.path > b.path ? 1 : 0);
  return bufferSha(JSON.stringify(normalized));
}
function taskStatus(record, integration) {
  if (!record) return { status: 'planned', verified: false, integrated: false };
  if (record.workflowState && record.workflowState.phase === 'RECOVERY_REQUIRED') {
    return { status: 'recovery_required', verified: false, integrated: false };
  }
  if (record.status === 'READY' && record.workflowState &&
      !['READY', 'ADMITTED', 'BLOCKED'].includes(record.workflowState.phase)) {
    return { status: 'recovery_required', verified: false, integrated: false };
  }
  if (record.workerFence || ['RUNNING', 'PAUSED', 'ASSIGNED'].includes(record.status) ||
      (record.status === 'READY' && (record.attemptCount > 0 || record.workerAttempt))) {
    return { status: 'uncertain_execution', verified: false, integrated: false };
  }
  if (record.status === 'COMPLETED') {
    const verified = Boolean(record.verificationResult && record.verificationResult.verified === true &&
      record.reviewResult && record.reviewResult.decision === 'accept');
    const integrated = Boolean(integration && integration.state === 'APPLIED');
    return {
      status: verified && integrated ? 'completed_verified' : 'completed_unverified',
      verified,
      integrated,
    };
  }
  if (record.status === 'APPROVED') return { status: 'awaiting_integration_approval', verified: true, integrated: false };
  if (record.status === 'BLOCKED' || record.status === 'PENDING') return { status: 'blocked', verified: false, integrated: false };
  if (record.status === 'FAILED' || record.status === 'CANCELLED') return { status: 'failed', verified: false, integrated: false };
  if (record.status === 'READY' && (!record.workflowState ||
      record.workflowState.phase !== 'READY' || !record.workflowState.plan)) {
    return { status: 'admitted', verified: false, integrated: false };
  }
  if (record.status === 'READY') return { status: 'ready', verified: false, integrated: false };
  return { status: 'in_progress', verified: false, integrated: false };
}

function milestoneDependencyIds(milestone, knownIds) {
  const found = new Set();
  const raw = [milestone.prerequisites, milestone.roadmapPrerequisites]
    .filter((value) => typeof value === 'string' && value).join('; ');
  const addToken = (value) => {
    if (typeof value !== 'string') return;
    let token = value.trim().toUpperCase();
    if (token.startsWith('DEV-')) token = `GALAXY-${token}`;
    if (knownIds.has(token) && token !== milestone.id) found.add(token);
  };
  for (const match of raw.matchAll(/\b([A-Za-z][A-Za-z0-9]*(?:-[A-Za-z0-9]+)*)-(\d{2,3})\s*(?:\.\.|[–—-])\s*(\d{2,3})\b/g)) {
    const prefix = match[1].toUpperCase();
    const width = match[2].length;
    const start = Number(match[2]);
    const end = Number(match[3]);
    if (Number.isSafeInteger(start) && Number.isSafeInteger(end) && end >= start && end - start <= 32) {
      for (let number = start; number <= end; number += 1) {
        addToken(`${prefix}-${String(number).padStart(width, '0')}`);
      }
    }
  }
  for (const match of raw.matchAll(/\b([A-Za-z][A-Za-z0-9]*(?:-[A-Za-z0-9]+)*)-(\d{2,3}(?:\/\d{2,3})+)\b/g)) {
    const prefix = match[1].toUpperCase();
    const parts = match[2].split('/');
    const width = parts[0].length;
    for (const part of parts) {
      addToken(`${prefix}-${String(Number(part)).padStart(width, '0')}`);
    }
  }
  for (const match of raw.matchAll(/\b([A-Z][A-Z0-9]*(?:-[A-Z0-9]+)+)\b/g)) {
    addToken(match[1]);
  }
  for (const match of raw.matchAll(/\b([A-Za-z][A-Za-z0-9]*(?:-[A-Za-z0-9]+)*-\d{2,3})\b/g)) {
    addToken(match[1]);
  }
  return Array.from(found).sort();
}

function milestoneDecisionState(statusText) {
  const text = String(statusText || '');
  if (/\bBLOCKED\b/i.test(text)) return 'BLOCKED';
  if (/\bDEFERRED\b/i.test(text)) return 'DEFERRED';
  if (/\bAUTHORIZED\b/i.test(text)) return 'AUTHORIZED';
  if (/\bACCEPTED\b/i.test(text)) return 'ACCEPTED';
  if (/\bNO-GO\b/i.test(text)) return 'BLOCKED';
  return 'STATUS_TEXT_ONLY';
}

function simplifyState(value) {
  if (value === undefined) return null;
  if (value === null || typeof value !== 'object') return value;
  if (Array.isArray(value)) return value.map(simplifyState);
  return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, simplifyState(item)]));
}

function validateLifecycleTransition(input, toState, rawEvidence) {
  const from = typeof input === 'object' && input !== null ? input.from : input;
  const to = typeof input === 'object' && input !== null ? input.to : toState;
  const evidence = typeof input === 'object' && input !== null
    ? (input.evidence || {}) : (rawEvidence || {});
  const fromUpper = upper(from);
  const toUpper = upper(to);
  const reasons = [];
  if (LIFECYCLE_DECISION_STATES.includes(fromUpper) || LIFECYCLE_DECISION_STATES.includes(toUpper)) {
    reasons.push('lifecycle.decision_state_not_lifecycle');
  }
  if (!CANONICAL_LIFECYCLE.includes(fromUpper) || !CANONICAL_LIFECYCLE.includes(toUpper)) {
    reasons.push('lifecycle.unknown_state');
  }
  if (reasons.length) return { ok: false, code: reasons[0], reasons };
  if (fromUpper === toUpper) {
    return { ok: true, idempotent: true, from: fromUpper, to: toUpper, reasons: [] };
  }
  if (LIFECYCLE_TRANSITIONS[fromUpper] !== toUpper) {
    reasons.push('lifecycle.transition_not_permitted');
    return {
      ok: false, code: 'lifecycle.transition_not_permitted',
      from: fromUpper, to: toUpper, permittedNext: LIFECYCLE_TRANSITIONS[fromUpper], reasons,
    };
  }
  const required = lifecycleEvidenceIssues(toUpper, evidence);
  if (required.length) {
    reasons.push(...required);
    return {
      ok: false, code: required[0], from: fromUpper, to: toUpper,
      missingEvidence: required, reasons,
    };
  }
  return { ok: true, idempotent: false, from: fromUpper, to: toUpper, reasons: [] };
}

function lifecycleEvidenceIssues(state, evidence) {
  const issues = [];
  const target = CANONICAL_LIFECYCLE.indexOf(state);
  if (target < 0) return ['lifecycle.unknown_state'];
  const ev = evidence || {};
  const specReference = ev.specificationReference || ev.specRef || null;
  const specDigest = ev.specificationDigest || ev.specDigest || null;
  const artifactDigest = validSha(ev.artifactDigest) ? ev.artifactDigest.toLowerCase() : null;
  if (target >= 1) {
    if (!ev.taskId && !ev.plan && !ev.workPlan) issues.push('lifecycle.evidence.plan_missing');
    if (typeof specReference !== 'string' || !specReference.trim()) {
      issues.push('lifecycle.evidence.specification_reference_missing');
    }
    if (!validSha(specDigest)) issues.push('lifecycle.evidence.specification_digest_invalid');
  }
  if (target >= 2) {
    if (typeof ev.artifactPath !== 'string' || !ev.artifactPath.trim()) {
      issues.push('lifecycle.evidence.artifact_path_missing');
    }
    if (!validSha(ev.artifactDigest)) issues.push('lifecycle.evidence.artifact_digest_invalid');
  }
  const orderedTimestamps = [];
  const requireComponent = (name) => {
    const part = ev[name];
    if (!part || typeof part !== 'object' || Array.isArray(part)) {
      issues.push(`lifecycle.evidence.${name}_missing`);
      return null;
    }
    const rec = nestedEvidenceRecord(part);
    const supplied = part.recordDigest || part.digest || part.checksum ||
      rec.recordDigest || rec.digest || rec.checksum || null;
    if (!validSha(supplied)) issues.push(`lifecycle.evidence.${name}_digest_missing`);
    else if (!digestMatchesFor(supplied, name, rec) && !digestMatchesFor(supplied, name, part)) {
      issues.push(`lifecycle.evidence.${name}_digest_mismatch`);
    }
    const boundArtifact = part.artifactDigest || rec.artifactDigest || rec.changeDigest || null;
    if (!boundArtifact) issues.push(`lifecycle.evidence.${name}_artifact_unbound`);
    else if (!artifactDigest || String(boundArtifact).toLowerCase() !== artifactDigest) {
      issues.push(`lifecycle.evidence.${name}_artifact_mismatch`);
    }
    const provenance = part.provenance || part.provenanceId || part.testerId ||
      part.reviewerId || part.operatorId || part.workerId ||
      rec.provenance || rec.provenanceId || rec.testerId || rec.reviewerId ||
      rec.operatorId || rec.workerId || rec.authority || null;
    if (!provenancePresent(provenance)) {
      issues.push(`lifecycle.evidence.${name}_provenance_missing`);
    }
    const timestamp = part.timestamp || part.verifiedAt || part.reviewedAt ||
      part.updatedAt || part.completedAt || rec.timestamp || rec.verifiedAt ||
      rec.reviewedAt || rec.updatedAt || rec.completedAt || rec.acceptedAt || null;
    if (!validTimestamp(timestamp)) issues.push(`lifecycle.evidence.${name}_timestamp_missing`);
    else orderedTimestamps.push(Date.parse(timestamp));
    if (name === 'verification' && !(part.verified === true || rec.verified === true)) {
      issues.push('lifecycle.evidence.verification_not_passed');
    }
    if (name === 'review') {
      const decision = part.decision || rec.decision || null;
      if (!['accept', 'pass'].includes(decision)) issues.push('lifecycle.evidence.review_not_accepted');
    }
    if (name === 'integration' && (part.state || rec.state) !== 'APPLIED') {
      issues.push('lifecycle.evidence.integration_not_applied');
    }
    if (name === 'operational' && !(part.qualified === true || rec.qualified === true)) {
      issues.push('lifecycle.evidence.operational_not_qualified');
    }
    const nestedSpecDigest = part.specificationDigest || part.specDigest ||
      rec.specificationDigest || rec.specDigest || null;
    if (nestedSpecDigest && (!validSha(nestedSpecDigest) || !validSha(specDigest) ||
        nestedSpecDigest.toLowerCase() !== specDigest.toLowerCase())) {
      issues.push(`lifecycle.evidence.${name}_specification_digest_mismatch`);
    }
    const nestedSpecVersion = part.specificationVersion || part.canonicalSpecificationVersion ||
      rec.specificationVersion || rec.canonicalSpecificationVersion || null;
    if (nestedSpecVersion && nestedSpecVersion !== ev.specificationVersion) {
      issues.push(`lifecycle.evidence.${name}_specification_version_stale`);
    }
    const expiryValue = part.expiresAt || part.validUntil || rec.expiresAt ||
      rec.validUntil || null;
    if (expiryValue) {
      if (!validTimestamp(expiryValue)) {
        issues.push(`lifecycle.evidence.${name}_expiry_invalid`);
      } else {
        const reference = validTimestamp(ev.referenceTime)
          ? ev.referenceTime : new Date().toISOString();
        if (Date.parse(expiryValue) < Date.parse(reference)) {
          issues.push(`lifecycle.evidence.${name}_stale`);
        }
      }
    }
    return part;
  };
  if (target >= 3) requireComponent('verification');
  if (target >= 4) {
    requireComponent('review');
    requireComponent('integration');
  }
  if (target >= 5) requireComponent('operational');
  for (let index = 1; index < orderedTimestamps.length; index += 1) {
    if (orderedTimestamps[index] < orderedTimestamps[index - 1]) {
      issues.push('lifecycle.evidence.timestamp_order_inconsistent');
      break;
    }
  }
  return Array.from(new Set(issues));
}

function createRoadmapEngine(options = {}) {
  const { masterSpec, ledger, orchestrator, analyzer, integrationManager } = options;
  const taskGenerationPolicy = options.taskGenerationPolicy || null;
  if (!masterSpec || typeof masterSpec.ingest !== 'function' ||
       !ledger || !['list', 'get', 'getProjectState', 'snapshot', 'writeProjectState']
        .every((name) => typeof ledger[name] === 'function') ||
      !orchestrator || !['admitObjective', 'executeTask', 'approveIntegration', 'integrate']
        .every((name) => typeof orchestrator[name] === 'function') ||
      !analyzer || typeof analyzer.listSourceFiles !== 'function' ||
      !integrationManager || typeof integrationManager.get !== 'function') {
    throw new TypeError('master spec, persistent ledger, orchestrator, analyzer, and integration manager are required');
  }
  const repositoryRoot = options.repositoryRoot || analyzer.root;
  const docsRoot = path.join(repositoryRoot, 'docs');
  let specification = null;
  let current = null;
  let capabilityInventory = null;
  const now = () => {
    if (typeof options.now === 'function') {
      const value = options.now();
      return value instanceof Date ? value.toISOString() : new Date(value).toISOString();
    }
    return new Date().toISOString();
  };

  function inventory(nextAnalyzer = analyzer) {
    const files = nextAnalyzer.listSourceFiles();
    const modules = files.map((filePath) => ({
      path: filePath,
      facts: nextAnalyzer.analyzeFile(filePath),
    }));
    const material = modules.map((entry) => ({
      path: entry.path,
      imports: entry.facts.imports,
      exports: entry.facts.exports,
      declarations: entry.facts.declarations,
      unsupported: entry.facts.unsupported,
    }));
    const digest = hashJson(material);
    return {
      sourceFileCount: files.length,
      sourceFiles: files,
      moduleFactsDigest: digest,
      inventoryMethod: 'existing bounded RepositoryAnalyzer lexical scan',
      semanticCompletionInferred: false,
    };
  }

  function candidateDependencies(objective, workstreamById) {
    const ids = new Set();
    for (const dependencyId of objective.dependencies || []) {
      const dependent = workstreamById.get(dependencyId);
      if (dependent && dependent.tasks[0]) ids.add(dependent.tasks[0].taskId);
    }
    return Array.from(ids).sort();
  }

  function digestBody(record) {
    const body = record && typeof record === 'object' && !Array.isArray(record)
      ? { ...record } : record;
    if (body && typeof body === 'object') {
      delete body.recordDigest;
      delete body.digest;
      if (Object.prototype.hasOwnProperty.call(body, 'checksum')) delete body.checksum;
    }
    return body;
  }

  function digestCandidates(kind, record) {
    const body = digestBody(record);
    const values = [
      stableStringify(body === undefined ? null : body),
      JSON.stringify(body === undefined ? null : body),
      stableStringify({ kind, record: body === undefined ? null : body }),
      JSON.stringify({ kind, record: body === undefined ? null : body }),
    ];
    return new Set(values.map((value) => bufferSha(value)));
  }

  function digestMatches(suppliedDigest, kind, record) {
    if (!validSha(suppliedDigest)) return false;
    return digestCandidates(kind, record).has(suppliedDigest.toLowerCase());
  }

  function evidenceDigestFor(kind, record) {
    const body = digestBody(record);
    return bufferSha(stableStringify({ kind, record: body === undefined ? null : body }));
  }

  function jsonDigestMatches(suppliedDigest, value) {
    if (!validSha(suppliedDigest)) return false;
    const candidates = new Set([
      bufferSha(stableStringify(value)),
      bufferSha(JSON.stringify(value)),
    ]);
    return candidates.has(suppliedDigest.toLowerCase());
  }

  function extractReferenceLines(text) {
    const numbers = [];
    const value = String(text || '');
    for (const match of value.matchAll(/(?::|#L|line\s+)(\d+)\b/gi)) {
      numbers.push(Number(match[1]));
    }
    return numbers;
  }

  function specificationReferenceIsExact(reference, feature) {
    if (typeof reference !== 'string' || !reference.trim()) return false;
    const lines = feature.traceability &&
      Array.isArray(feature.traceability.allCanonicalReferenceLines)
      ? feature.traceability.allCanonicalReferenceLines : [];
    if (!lines.length) return false;
    const referencedLines = extractReferenceLines(reference);
    if (referencedLines.some((line) => lines.includes(line))) return true;
    return new RegExp(`(^|[^A-Z0-9-])${feature.id}([^A-Z0-9-]|$)`).test(reference);
  }

  function verifyRecordDigest(record, suppliedDigest, kind, label, issues) {
    if (!record || typeof record !== 'object' || Array.isArray(record)) {
      issues.push(`${kind}.record_missing`);
      return null;
    }
    if (!validSha(suppliedDigest)) {
      issues.push(`${kind}.digest_missing`);
      return null;
    }
    if (!digestMatches(suppliedDigest, kind, record)) {
      issues.push(`${kind}.digest_mismatch`);
      return suppliedDigest.toLowerCase();
    }
    return suppliedDigest.toLowerCase();
  }

  function validateSubEvidence(spec, artifactDigest, expectedArtifactPath, issues, prefix,
    fallback = {}) {
    if (!spec || typeof spec !== 'object' || Array.isArray(spec)) {
      issues.push(`${prefix}.${'missing'}`);
      return null;
    }
    const record = spec.record && typeof spec.record === 'object' && !Array.isArray(spec.record)
      ? spec.record : spec;
    const suppliedDigest = spec.recordDigest || spec.digest || spec.checksum || null;
    const digest = validSha(suppliedDigest) ? suppliedDigest.toLowerCase() : null;
    if (!validSha(suppliedDigest)) issues.push(`${prefix}.digest_missing`);
    if (digest && !digestMatches(digest, prefix, record) &&
        !digestMatches(digest, prefix, spec)) {
      issues.push(`${prefix}.digest_mismatch`);
    }
    const artifactDigestRaw = spec.artifactDigest || record.artifactDigest || record.changeDigest;
    const artifactDigestValue = validSha(artifactDigestRaw)
      ? artifactDigestRaw.toLowerCase() : artifactDigestRaw || null;
    if (artifactDigestValue && artifactDigestValue !== artifactDigest) {
      issues.push(`${prefix}.artifact_digest_mismatch`);
    }
    if (!artifactDigestValue) issues.push(`${prefix}.artifact_unbound`);
    const provenance = spec.provenance || record.provenance || record.provenanceId ||
      record.testerId || record.reviewerId || record.operatorId || record.workerId ||
      record.authority || fallback.provenance || null;
    if (!provenancePresent(provenance)) {
      issues.push(`${prefix}.provenance_missing`);
    }
    const timestamp = spec.timestamp || spec.verifiedAt || spec.reviewedAt ||
      spec.updatedAt || spec.completedAt || record.timestamp || record.verifiedAt ||
      record.reviewedAt || record.updatedAt || record.completedAt || record.acceptedAt ||
      fallback.timestamp || null;
    if (!validTimestamp(timestamp)) issues.push(`${prefix}.timestamp_missing`);
    const expiryValue = spec.expiresAt || spec.validUntil || record.expiresAt || record.validUntil || null;
    if (expiryValue) {
      if (!validTimestamp(expiryValue)) issues.push(`${prefix}.expiry_invalid`);
      else {
        const reference = validTimestamp(options.referenceTime) ? options.referenceTime : now();
        if (Date.parse(expiryValue) < Date.parse(reference)) issues.push(`${prefix}.stale`);
      }
    }
    if (fallback.specificationVersion) {
      const nestedVersion = spec.specificationVersion || spec.canonicalSpecificationVersion ||
        record.specificationVersion || record.canonicalSpecificationVersion || null;
      if (nestedVersion && nestedVersion !== fallback.specificationVersion) {
        issues.push(`${prefix}.specification_version_stale`);
      }
    }
    if (fallback.specificationDigest) {
      const nestedDigest = spec.specificationDigest || spec.specDigest ||
        record.specificationDigest || record.specDigest || null;
      if (nestedDigest && (!validSha(nestedDigest) ||
          nestedDigest.toLowerCase() !== fallback.specificationDigest.toLowerCase())) {
        issues.push(`${prefix}.specification_digest_mismatch`);
      }
    }
    if (expectedArtifactPath && record.files) {
      // Integration manifests carry the exact file set; enforce artifact identity.
      if (!Array.isArray(record.files) || !record.files.some((item) => item && item.path === expectedArtifactPath)) {
        issues.push(`${prefix}.artifact_path_mismatch`);
      }
    }
    return {
      record: simplifyState(record),
      recordDigest: digest,
      artifactDigest: artifactDigestValue || null,
      provenance: simplifyState(provenance || null),
      provenanceIdentity: provenanceIdentity(provenance),
      timestamp: validTimestamp(timestamp) ? timestamp : null,
      verified: record.verified === true || spec.verified === true,
      decision: spec.decision || record.decision || null,
      state: spec.state || record.state || null,
      qualified: record.qualified === true || spec.qualified === true,
    };
  }

  function validateExplicitEvidenceItem(feature, record, item, context) {
    const issues = [];
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      return { issues: ['evidence.item_malformed'], evidence: null };
    }
    if (item.featureId !== feature.id) issues.push('evidence.feature_binding_mismatch');
    const artifactPath = typeof item.artifactPath === 'string' && item.artifactPath.trim()
      ? item.artifactPath.trim() : null;
    if (!artifactPath) issues.push('artifact.path_missing');
    const artifactDigest = validSha(item.artifactDigest) ? item.artifactDigest.toLowerCase() : null;
    if (!artifactDigest) issues.push('artifact.digest_invalid');
    if (artifactPath && artifactDigest) {
      try {
        const actual = context.analyzer.artifactDigest(artifactPath);
        if (actual.digest !== artifactDigest) issues.push('artifact.digest_mismatch');
      } catch (_) {
        issues.push('artifact.missing');
      }
    }
    const specReference = item.specificationReference || item.specRef || null;
    if (typeof specReference !== 'string' || !specReference.trim()) {
      issues.push('specification.reference_missing');
    } else if (!specificationReferenceIsExact(specReference, feature)) {
      issues.push('specification.reference_not_feature_level');
    }
    const specDigest = item.specificationDigest || item.specDigest || null;
    const currentSpecDigest = context.specification.sourceDocuments?.['docs/SUBSYSTEM_SPECIFICATIONS.md'] || null;
    if (!validSha(specDigest)) issues.push('specification.digest_missing');
    else if (currentSpecDigest && specDigest.toLowerCase() !== currentSpecDigest) {
      issues.push('specification.digest_mismatch');
    }
    if (!feature.traceability || !Array.isArray(feature.traceability.allCanonicalReferenceLines) ||
        !feature.traceability.allCanonicalReferenceLines.length) {
      issues.push('specification.feature_traceability_missing');
    }
    const specVersion = item.specificationVersion || item.canonicalSpecificationVersion ||
      record.canonicalSpecificationVersion || null;
    if (specVersion !== context.specification.specVersion) {
      issues.push(specVersion ? 'specification.version_stale' : 'specification.version_missing');
    }
    const itemVersion = item.specificationVersion || item.canonicalSpecificationVersion || null;
    if (itemVersion && record.canonicalSpecificationVersion &&
        itemVersion !== record.canonicalSpecificationVersion) {
      issues.push('evidence.specification_version_contradiction');
    }
    const provenance = item.provenance || item.evidenceProvenance;
    if (!provenancePresent(provenance)) {
      issues.push('evidence.provenance_missing');
    }
    const inferred = {};
    const vTime = item.verification && (item.verification.timestamp ||
      item.verification.verifiedAt || item.verification.record?.timestamp ||
      item.verification.record?.verifiedAt || item.timestamp);
    const rTime = item.review && (item.review.timestamp ||
      item.review.reviewedAt || item.review.record?.timestamp ||
      item.review.record?.reviewedAt || item.timestamp);
    const iTime = item.integration && (item.integration.timestamp ||
      item.integration.updatedAt || item.integration.record?.timestamp ||
      item.integration.record?.updatedAt || item.timestamp);
    if (vTime) inferred.verifiedAt = vTime;
    if (rTime) inferred.reviewedAt = rTime;
    if (iTime) inferred.integratedAt = iTime;
    let timestamps = item.timestamps;
    if (!timestamps || typeof timestamps !== 'object' || Array.isArray(timestamps)) {
      if (Object.keys(inferred).length) timestamps = inferred;
      else {
        timestamps = {};
        issues.push('evidence.timestamps_missing');
      }
    } else if (Object.keys(timestamps).length === 0) {
      if (Object.keys(inferred).length) timestamps = inferred;
      else issues.push('evidence.timestamps_missing');
    } else if (Object.entries(timestamps).some(([key, value]) =>
      value !== null && value !== undefined && !validTimestamp(value))) {
      issues.push('evidence.timestamps_invalid');
    }
    if (item.expiresAt || item.validUntil) {
      const expiry = item.expiresAt || item.validUntil;
      const reference = validTimestamp(options.referenceTime) ? options.referenceTime : now();
      if (!validTimestamp(expiry)) issues.push('evidence.expiry_invalid');
      else if (Date.parse(expiry) < Date.parse(reference)) issues.push('evidence.stale');
    }
    const fallback = {
      provenance: provenance || null,
      specificationVersion: specVersion,
      specificationDigest: validSha(specDigest) ? specDigest.toLowerCase() : null,
    };
    const timestampFor = (prefix) => {
      if (!timestamps || typeof timestamps !== 'object') return null;
      if (prefix === 'verification') return timestamps.verifiedAt || timestamps.verification || timestamps.timestamp || null;
      if (prefix === 'review') return timestamps.reviewedAt || timestamps.review || timestamps.timestamp || null;
      if (prefix === 'integration') return timestamps.integratedAt || timestamps.integration || timestamps.updatedAt || timestamps.timestamp || null;
      return timestamps.qualifiedAt || timestamps.operational || timestamps.completedAt || timestamps.timestamp || null;
    };
    const itemClaim = upper(item.claimedLifecycleState || item.lifecycleState || '');
    const featureClaim = upper(feature.lifecycleState || '');
    const targetRank = Math.max(
      LIFECYCLE_RANK[featureClaim] === undefined ? 0 : LIFECYCLE_RANK[featureClaim],
      LIFECYCLE_RANK[itemClaim] === undefined ? 0 : LIFECYCLE_RANK[itemClaim],
    );
    const verification = item.verification
      ? validateSubEvidence(item.verification, artifactDigest, artifactPath,
        issues, 'verification', { ...fallback, timestamp: timestampFor('verification') })
      : (targetRank >= 3 && issues.push('verification.missing'), null);
    const review = item.review
      ? validateSubEvidence(item.review, artifactDigest, artifactPath,
        issues, 'review', { ...fallback, timestamp: timestampFor('review') })
      : (targetRank >= 4 && issues.push('review.missing'), null);
    const integration = item.integration
      ? validateSubEvidence(item.integration, artifactDigest, artifactPath,
        issues, 'integration', { ...fallback, timestamp: timestampFor('integration') })
      : (targetRank >= 4 && issues.push('integration.missing'), null);
    let operational = null;
    if (item.operational) {
      operational = validateSubEvidence(item.operational, artifactDigest, artifactPath,
        issues, 'operational', { ...fallback, timestamp: timestampFor('operational') });
    } else if (targetRank >= 5) issues.push('operational.missing');
    if (verification) {
      if (!(item.verification.verified === true || item.verification.record?.verified === true ||
            verification.record?.verified === true || verification.verified === true)) {
        issues.push('verification.not_passed');
      }
    }
    if (review) {
      const decision = item.review.decision || review.record?.decision || review.decision;
      if (decision !== 'accept' && decision !== 'pass') issues.push('review.not_accepted');
    }
    if (integration) {
      const state = item.integration.state || integration.record?.state || integration.state;
      if (state !== 'APPLIED') issues.push('integration.not_applied');
    }
    const assignedAgent = record.assignedAgent || record.workerId || null;
    const verifierId = verification && verification.provenanceIdentity
      ? verification.provenanceIdentity : null;
    const reviewerId = review && review.provenanceIdentity ? review.provenanceIdentity : null;
    if (verifierId && assignedAgent && verifierId === assignedAgent) {
      issues.push('verification.not_independent');
    }
    if (reviewerId && assignedAgent && reviewerId === assignedAgent) {
      issues.push('review.not_independent');
    }
    if (reviewerId && verifierId && reviewerId === verifierId) {
      issues.push('review.not_independent');
    }
    const itemClaimed = upper(item.claimedLifecycleState || item.lifecycleState || '');
    if (itemClaimed) {
      if (LIFECYCLE_DECISION_STATES.includes(itemClaimed)) {
        issues.push('lifecycle.decision_state_not_lifecycle');
      } else if (!CANONICAL_LIFECYCLE.includes(itemClaimed)) {
        issues.push('lifecycle.unknown_state');
      } else {
        const claimedEvidence = {
          taskId: record.taskId,
          plan: record.acceptanceCriteria && record.acceptanceCriteria.length ? true : null,
          specificationReference: typeof specReference === 'string' ? specReference.trim() : null,
          specificationDigest: validSha(specDigest) ? specDigest.toLowerCase() : null,
          specificationVersion: specVersion,
          artifactPath,
          artifactDigest,
          verification, review, integration, operational,
        };
        const required = lifecycleEvidenceIssues(itemClaimed, claimedEvidence);
        if (required.length) issues.push(...required);
      }
    }
    // Contradictory internal records: verification/review/integration digests must agree.
    if (verification && review && verification.artifactDigest && review.artifactDigest &&
        verification.artifactDigest !== review.artifactDigest) {
      issues.push('evidence.contradictory_artifact_digest');
    }
    if (review && integration && review.artifactDigest && integration.artifactDigest &&
        review.artifactDigest !== integration.artifactDigest) {
      issues.push('evidence.contradictory_artifact_digest');
    }
    const provenanceTimestamps = [
      verification && verification.timestamp,
      review && review.timestamp,
      integration && integration.timestamp,
      operational && operational.timestamp,
    ].filter(Boolean).map((value) => Date.parse(value));
    if (provenanceTimestamps.length > 1) {
      for (let index = 1; index < provenanceTimestamps.length; index += 1) {
        if (provenanceTimestamps[index] < provenanceTimestamps[index - 1]) {
          issues.push('evidence.timestamp_order_inconsistent');
          break;
        }
      }
    }
    const planValid = Boolean(record.taskId && record.title &&
      Array.isArray(record.acceptanceCriteria) && record.acceptanceCriteria.length &&
      record.canonicalSpecificationVersion === context.specification.specVersion);
    return {
      issues: Array.from(new Set(issues)),
      planValid,
      evidence: {
        taskId: record.taskId,
        featureId: feature.id,
        source: 'explicit_feature_evidence',
        claimedLifecycleState: upper(item.claimedLifecycleState || item.lifecycleState) || null,
        artifactPath,
        artifactDigest,
        specificationReference: typeof specReference === 'string' ? specReference.trim() : null,
        specificationDigest: validSha(specDigest) ? specDigest.toLowerCase() : null,
        specificationVersion: specVersion,
        provenance: simplifyState(provenance || null),
        timestamps: simplifyState(timestamps),
        verification,
        review,
        integration,
        operational,
      },
    };
  }

  function deriveTaskEvidence(feature, record, manifest, context) {
    const issues = [];
    const ws = record.workflowState || {};
    const recordClaim = upper(record.claimedLifecycleState || ws.claimedLifecycleState || '');
    const featureClaim = upper(feature.lifecycleState || '');
    const targetRank = Math.max(
      LIFECYCLE_RANK[featureClaim] === undefined ? 0 : LIFECYCLE_RANK[featureClaim],
      LIFECYCLE_RANK[recordClaim] === undefined ? 0 : LIFECYCLE_RANK[recordClaim],
    );
    const changedFiles = Array.isArray(ws.changedFiles) ? ws.changedFiles : [];
    const artifactDigest = validSha(ws.artifactDigest) ? ws.artifactDigest.toLowerCase() : null;
    const currentSpecDigest = context.specification.sourceDocuments?.['docs/SUBSYSTEM_SPECIFICATIONS.md'] || null;
    const checkNestedSpec = (prefix, value, nestedIssues) => {
      if (!value || typeof value !== 'object') return;
      const nestedVersion = value.specificationVersion || value.canonicalSpecificationVersion || null;
      if (nestedVersion !== null && nestedVersion !== context.specification.specVersion) {
        nestedIssues.push(`${prefix}.specification_version_stale`);
      }
      const nestedDigest = value.specificationDigest || value.specDigest || null;
      if (nestedDigest !== null) {
        if (!validSha(nestedDigest) || !currentSpecDigest ||
            nestedDigest.toLowerCase() !== currentSpecDigest.toLowerCase()) {
          nestedIssues.push(`${prefix}.specification_digest_mismatch`);
        }
      }
      const expiryValue = value.expiresAt || value.validUntil || null;
      if (expiryValue) {
        if (!validTimestamp(expiryValue)) nestedIssues.push(`${prefix}.expiry_invalid`);
        else {
          const reference = validTimestamp(options.referenceTime) ? options.referenceTime : now();
          if (Date.parse(expiryValue) < Date.parse(reference)) nestedIssues.push(`${prefix}.stale`);
        }
      }
    };
    if (targetRank >= 2 && !artifactDigest) issues.push('artifact.digest_missing');
    if (targetRank >= 2 && !changedFiles.length) issues.push('artifact.path_missing');
    if (changedFiles.length) {
      const expected = artifactDigestForChanges(changedFiles);
      const singleMatches = changedFiles.length === 1 &&
        changedFiles[0] && changedFiles[0].afterDigest === artifactDigest;
      if (artifactDigest && artifactDigest !== expected && !singleMatches) {
        issues.push('artifact.digest_mismatch');
      }
      for (const change of changedFiles) {
        if (!change || typeof change.path !== 'string' || !change.path) {
          issues.push('artifact.path_invalid');
          continue;
        }
        if (!validSha(change.afterDigest)) issues.push('artifact.file_digest_invalid');
        if (change.kind === 'deleted') continue;
        try {
          const actual = context.analyzer.artifactDigest(change.path);
          if (change.afterDigest && actual.digest !== change.afterDigest) {
            issues.push('artifact.digest_mismatch');
          }
        } catch (_) {
          issues.push('artifact.missing');
        }
      }
    }
    const artifactPath = changedFiles.length === 1 && changedFiles[0].path
      ? changedFiles[0].path : changedFiles.map((item) => item && item.path).filter(Boolean).join(',');
    const traceLines = feature.traceability && Array.isArray(feature.traceability.allCanonicalReferenceLines)
      ? feature.traceability.allCanonicalReferenceLines : [];
    if (!traceLines.length) issues.push('specification.feature_traceability_missing');
    const specReference = record.specificationReference || ws.specificationReference ||
      (traceLines.length ? traceLines.map((line) => `docs/SUBSYSTEM_SPECIFICATIONS.md:${line}`).join(',') : null);
    if (!specReference) issues.push('specification.reference_missing');
    else if (!specificationReferenceIsExact(specReference, feature)) {
      issues.push('specification.reference_not_feature_level');
    }
    const specDigest = record.specificationDigest || ws.specificationDigest || currentSpecDigest;
    if (!validSha(specDigest)) issues.push('specification.digest_missing');
    else if (currentSpecDigest && specDigest.toLowerCase() !== currentSpecDigest) {
      issues.push('specification.digest_mismatch');
    }
    if (!record.canonicalSpecificationVersion) issues.push('specification.version_missing');
    else if (record.canonicalSpecificationVersion !== context.specification.specVersion) {
      issues.push('specification.version_stale');
    }
    // Planning evidence is the linked task record itself plus explicit task identity.
    const planValid = Boolean(record.taskId && record.title && Array.isArray(record.acceptanceCriteria) &&
      record.acceptanceCriteria.length && record.canonicalSpecificationVersion === context.specification.specVersion);

    let verification = null;
    if (record.verificationResult) {
      const v = record.verificationResult;
      const vIssues = [];
      if (v.verified !== true) vIssues.push('verification.not_passed');
      const vDigest = validSha(v.recordDigest) ? v.recordDigest.toLowerCase() : evidenceDigestFor('verification', v);
      if (v.recordDigest !== undefined && v.recordDigest !== null &&
          (!validSha(v.recordDigest) || !digestMatches(v.recordDigest, 'verification', v))) {
        vIssues.push('verification.digest_mismatch');
      }
      checkNestedSpec('verification', v, vIssues);
      const boundDigest = v.artifactDigest || (Array.isArray(v.changedFiles) && v.changedFiles.length
        ? artifactDigestForChanges(v.changedFiles) : null) ||
        (v.result && Array.isArray(v.result.changedFiles) && v.result.changedFiles.length
          ? artifactDigestForChanges(v.result.changedFiles) : null);
      const normalizedBoundDigest = boundDigest && validSha(boundDigest) ? boundDigest.toLowerCase() : boundDigest;
      if (!boundDigest) vIssues.push('verification.artifact_unbound');
      else if (normalizedBoundDigest !== artifactDigest) vIssues.push('verification.artifact_digest_mismatch');
      const testerId = v.testerId || ws.testerId || (v.result && v.result.testerId) || null;
      if (!testerId) vIssues.push('verification.provenance_missing');
      if (testerId && record.assignedAgent && testerId === record.assignedAgent) {
        vIssues.push('verification.not_independent');
      }
      const timestamp = v.timestamp || v.verifiedAt || v.completedAt ||
        record.timestamps?.reviewedAt || record.timestamps?.updatedAt || null;
      if (!validTimestamp(timestamp)) vIssues.push('verification.timestamp_missing');
      if (v.expiresAt && validTimestamp(v.expiresAt) &&
          Date.parse(v.expiresAt) < Date.parse(validTimestamp(options.referenceTime) ? options.referenceTime : now())) {
        vIssues.push('verification.stale');
      }
      if (vIssues.length) issues.push(...vIssues.map((code) => code.startsWith('verification.') ? code : `verification.${code}`));
      verification = {
        record: simplifyState(v),
        recordDigest: vDigest,
        artifactDigest: normalizedBoundDigest || null,
        provenance: testerId,
        timestamp: validTimestamp(timestamp) ? timestamp : null,
      };
    } else if (targetRank >= 3) {
      issues.push('verification.missing');
    }

    let review = null;
    if (record.reviewResult) {
      const r = record.reviewResult;
      const rIssues = [];
      if (!['accept', 'pass'].includes(r.decision)) rIssues.push('review.not_accepted');
      const rDigest = validSha(r.recordDigest) ? r.recordDigest.toLowerCase() : evidenceDigestFor('review', r);
      if (r.recordDigest !== undefined && r.recordDigest !== null &&
          (!validSha(r.recordDigest) || !digestMatches(r.recordDigest, 'review', r))) {
        rIssues.push('review.digest_mismatch');
      }
      checkNestedSpec('review', r, rIssues);
      if (!validSha(r.artifactDigest)) rIssues.push('review.artifact_unbound');
      else if (r.artifactDigest.toLowerCase() !== artifactDigest) rIssues.push('review.artifact_digest_mismatch');
      const reviewerId = r.reviewerId || ws.reviewerId || null;
      if (!reviewerId) rIssues.push('review.provenance_missing');
      if (reviewerId && (reviewerId === record.assignedAgent ||
          (verification && verification.provenance === reviewerId))) rIssues.push('review.not_independent');
      const timestamp = r.reviewedAt || r.timestamp || record.timestamps?.reviewedAt || record.timestamps?.updatedAt || null;
      if (!validTimestamp(timestamp)) rIssues.push('review.timestamp_missing');
      if (rIssues.length) issues.push(...rIssues.map((code) => code.startsWith('review.') ? code : `review.${code}`));
      review = {
        record: simplifyState(r),
        recordDigest: rDigest,
        decision: r.decision,
        artifactDigest: validSha(r.artifactDigest) ? r.artifactDigest.toLowerCase() : null,
        provenance: reviewerId,
        timestamp: validTimestamp(timestamp) ? timestamp : null,
      };
    } else if (targetRank >= 4) {
      issues.push('review.missing');
    }

    let integration = null;
    if (manifest) {
      const iIssues = [];
      if (manifest.state !== 'APPLIED') iIssues.push('integration.not_applied');
      const manifestDigest = validSha(manifest.checksum)
        ? manifest.checksum.toLowerCase() : evidenceDigestFor('integration', manifest);
      if (manifest.checksum === undefined || manifest.checksum === null ||
          manifest.checksum === '') {
        iIssues.push('integration.digest_missing');
      } else if (!validSha(manifest.checksum) ||
          !digestMatches(manifest.checksum, 'integration', manifest)) {
        iIssues.push('integration.digest_mismatch');
      }
      if (manifest.taskId && manifest.taskId !== record.taskId) {
        iIssues.push('integration.task_mismatch');
      }
      checkNestedSpec('integration', manifest, iIssues);
      const boundDigest = manifest.changeDigest || null;
      if (!boundDigest) iIssues.push('integration.artifact_unbound');
      else if (boundDigest !== artifactDigest) iIssues.push('integration.artifact_digest_mismatch');
      if (Array.isArray(manifest.files) && changedFiles.length) {
        const manifestFiles = manifest.files.slice().sort((a, b) => a.path < b.path ? -1 : a.path > b.path ? 1 : 0);
        const expectedFiles = changedFiles.slice().sort((a, b) => a.path < b.path ? -1 : a.path > b.path ? 1 : 0);
        if (manifestFiles.length !== expectedFiles.length ||
            manifestFiles.some((item, index) => item.path !== expectedFiles[index].path ||
              item.afterDigest !== expectedFiles[index].afterDigest)) {
          iIssues.push('integration.files_mismatch');
        }
      } else if (!Array.isArray(manifest.files)) {
        iIssues.push('integration.files_missing');
      }
      if (manifest.reviewerId && review && review.provenance && manifest.reviewerId !== review.provenance) {
        iIssues.push('integration.reviewer_mismatch');
      }
      if (!provenancePresent(manifest.workerId || manifest.reviewerId || manifest.provenance || null)) {
        iIssues.push('integration.provenance_missing');
      }
      const timestamp = manifest.updatedAt || manifest.createdAt || null;
      if (!validTimestamp(timestamp)) iIssues.push('integration.timestamp_missing');
      if (iIssues.length) issues.push(...iIssues.map((code) => code.startsWith('integration.') ? code : `integration.${code}`));
      integration = {
        record: simplifyState(manifest),
        recordDigest: manifestDigest,
        state: manifest.state,
        artifactDigest: boundDigest,
        provenance: manifest.workerId || manifest.reviewerId || null,
        timestamp: validTimestamp(timestamp) ? timestamp : null,
      };
    } else if (targetRank >= 4) {
      issues.push('integration.missing');
    }

    let operational = null;
    const operationalRaw = record.operationalEvidence || ws.operationalEvidence ||
      record.operationalQualification || null;
    if (!operationalRaw && targetRank >= 5) issues.push('operational.missing');
    if (operationalRaw) {
      const oIssues = [];
      if (operationalRaw.qualified !== true) oIssues.push('operational.not_qualified');
      if (!validSha(operationalRaw.recordDigest)) oIssues.push('operational.digest_missing');
      else if (!digestMatches(operationalRaw.recordDigest, 'operational', operationalRaw)) {
        oIssues.push('operational.digest_mismatch');
      }
      const operationalArtifact = validSha(operationalRaw.artifactDigest)
        ? operationalRaw.artifactDigest.toLowerCase() : operationalRaw.artifactDigest;
      if (operationalArtifact !== artifactDigest) oIssues.push('operational.artifact_digest_mismatch');
      if (!provenancePresent(operationalRaw.provenance)) oIssues.push('operational.provenance_missing');
      checkNestedSpec('operational', operationalRaw, oIssues);
      const timestamp = operationalRaw.timestamp || operationalRaw.completedAt || null;
      if (!validTimestamp(timestamp)) oIssues.push('operational.timestamp_missing');
      if (oIssues.length) issues.push(...oIssues.map((code) => code.startsWith('operational.') ? code : `operational.${code}`));
      operational = {
        record: simplifyState(operationalRaw),
        recordDigest: validSha(operationalRaw.recordDigest) ? operationalRaw.recordDigest.toLowerCase() : null,
        artifactDigest: operationalRaw.artifactDigest || null,
        provenance: simplifyState(operationalRaw.provenance || null),
        timestamp: validTimestamp(timestamp) ? timestamp : null,
      };
    }

    const timestamps = [
      verification && verification.timestamp,
      review && review.timestamp,
      integration && integration.timestamp,
      operational && operational.timestamp,
    ].filter(Boolean).map((value) => Date.parse(value));
    if (timestamps.length > 1) {
      for (let index = 1; index < timestamps.length; index += 1) {
        if (timestamps[index] < timestamps[index - 1]) {
          issues.push('evidence.timestamp_order_inconsistent');
          break;
        }
      }
    }
    if (verification && review && verification.artifactDigest && review.artifactDigest &&
        verification.artifactDigest !== review.artifactDigest) {
      issues.push('evidence.contradictory_artifact_digest');
    }
    if (review && integration && review.artifactDigest && integration.artifactDigest &&
        review.artifactDigest !== integration.artifactDigest) {
      issues.push('evidence.contradictory_artifact_digest');
    }
    const claimed = upper(record.claimedLifecycleState || ws.claimedLifecycleState);
    if (claimed && LIFECYCLE_DECISION_STATES.includes(claimed)) {
      issues.push('lifecycle.decision_state_not_lifecycle');
    } else if (claimed && !CANONICAL_LIFECYCLE.includes(claimed)) {
      issues.push('lifecycle.unknown_state');
    }
    return {
      issues: Array.from(new Set(issues)),
      planValid,
      evidence: {
        taskId: record.taskId,
        featureId: feature.id,
        source: 'persistent_task_record',
        claimedLifecycleState: claimed || null,
        artifactPath,
        artifactDigest,
        artifactPaths: changedFiles.map((item) => item && item.path).filter(Boolean),
        specificationReference: specReference,
        specificationDigest: validSha(specDigest) ? specDigest.toLowerCase() : null,
        specificationVersion: record.canonicalSpecificationVersion || null,
        provenance: {
          taskProvenance: {
            createdAt: record.timestamps?.createdAt || null,
            assignedAgent: record.assignedAgent || null,
          },
        },
        timestamps: {
          createdAt: record.timestamps?.createdAt || null,
          updatedAt: record.timestamps?.updatedAt || null,
          reviewedAt: record.timestamps?.reviewedAt || null,
        },
        verification,
        review,
        integration,
        operational,
      },
    };
  }

  function supportedEvidenceState(feature, evaluatedItems) {
    const traceable = feature.traceability &&
      Array.isArray(feature.traceability.allCanonicalReferenceLines) &&
      feature.traceability.allCanonicalReferenceLines.length > 0;
    if (!traceable) return { state: 'NOT_ESTABLISHED', rank: -1 };
    let best = 0; // SPECIFIED if canonical traceability exists
    for (const item of evaluatedItems) {
      const issues = new Set(item.issues || []);
      const hasSpec = item.evidence &&
        typeof (item.evidence.specificationReference || item.evidence.specRef) === 'string' &&
        Boolean(String(item.evidence.specificationReference || item.evidence.specRef).trim()) &&
        validSha(item.evidence.specificationDigest) &&
        item.evidence.specificationVersion &&
        !issues.has('specification.version_stale') &&
        !issues.has('specification.version_missing') &&
        !issues.has('specification.reference_missing') &&
        !issues.has('specification.reference_not_feature_level') &&
        !issues.has('specification.digest_missing') &&
        !issues.has('specification.digest_mismatch') &&
        !issues.has('specification.feature_traceability_missing');
      if (!hasSpec) continue;
      const issueList = Array.from(issues);
      const cleanPrefix = (prefix) => !issueList.some((code) =>
        code === prefix || code.startsWith(`${prefix}.`));
      const usableEvidence = !issueList.some((code) =>
        code === 'evidence.provenance_missing' || code === 'evidence.timestamps_missing' ||
        code === 'evidence.timestamps_invalid' || code === 'evidence.stale' ||
        code === 'evidence.expiry_invalid' || code === 'evidence.timestamps_missing' ||
        code === 'evidence.contradictory_artifact_digest' ||
        code === 'evidence.timestamp_order_inconsistent' ||
        code.startsWith('specification.'));
      let rank = item.planValid ? 1 : 0;
      const artifactOk = Boolean(item.evidence.artifactPath) && validSha(item.evidence.artifactDigest) &&
        !issues.has('artifact.path_missing') && !issues.has('artifact.digest_missing') &&
        !issues.has('artifact.digest_invalid') && !issues.has('artifact.digest_mismatch') &&
        !issues.has('artifact.missing') && !issues.has('artifact.file_digest_invalid') &&
        !issues.has('artifact.path_invalid');
      if (rank >= 1 && artifactOk && usableEvidence) rank = 2;
      if (rank >= 2) {
        const verificationOk = Boolean(item.evidence.verification) &&
          item.evidence.verification.recordDigest &&
          cleanPrefix('verification') && usableEvidence;
        if (verificationOk) rank = 3;
      }
      if (rank >= 3) {
        const reviewOk = Boolean(item.evidence.review) && item.evidence.review.recordDigest &&
          ['accept', 'pass'].includes(item.evidence.review.decision || item.evidence.review.record?.decision) &&
          cleanPrefix('review') && usableEvidence;
        const integrationOk = Boolean(item.evidence.integration) && item.evidence.integration.recordDigest &&
          (item.evidence.integration.state || item.evidence.integration.record?.state) === 'APPLIED' &&
          cleanPrefix('integration') && usableEvidence;
        if (reviewOk && integrationOk) rank = 4;
      }
      if (rank >= 4) {
        const operationalOk = Boolean(item.evidence.operational) &&
          item.evidence.operational.recordDigest &&
          cleanPrefix('operational') && usableEvidence;
        if (operationalOk) rank = 5;
      }
      if (rank > best) best = rank;
    }
    return { state: CANONICAL_LIFECYCLE[best], rank: best };
  }

  function issueReconciliation(issues, claimedState, repositoryEvidenceState) {
    const codes = new Set(issues);
    if (codes.has('evidence.feature_binding_mismatch')) {
      return 'INVALID_FEATURE_EVIDENCE_BINDING';
    }
    if (codes.has('lifecycle.decision_state_not_lifecycle')) {
      return 'LIFECYCLE_DECISION_STATE_NOT_LIFECYCLE';
    }
    if (codes.has('lifecycle.unknown_state')) {
      return 'UNKNOWN_LIFECYCLE_STATE';
    }
    if (codes.has('evidence.contradictory_artifact_digest') ||
        codes.has('evidence.timestamp_order_inconsistent') ||
        codes.has('lifecycle.evidence.timestamp_order_inconsistent')) {
      return 'CONTRADICTORY_EVIDENCE';
    }
    if (codes.has('artifact.missing') || codes.has('artifact.path_missing') ||
        codes.has('artifact.digest_missing')) {
      return 'MISSING_ARTIFACT_EVIDENCE';
    }
    if (codes.has('artifact.digest_mismatch') || codes.has('artifact.digest_invalid') ||
        codes.has('review.artifact_digest_mismatch') || codes.has('integration.artifact_digest_mismatch') ||
        codes.has('verification.artifact_digest_mismatch') || codes.has('specification.digest_mismatch') ||
        codes.has('verification.digest_mismatch') || codes.has('review.digest_mismatch') ||
        codes.has('integration.digest_mismatch') || codes.has('operational.digest_mismatch') ||
        codes.has('artifact.file_digest_invalid') || codes.has('evidence.digest_mismatch') ||
        Array.from(codes).some((code) =>
          code.endsWith('.specification_digest_mismatch') ||
          code.endsWith('.digest_mismatch') || code.includes('_digest_mismatch'))) {
      return 'EVIDENCE_DIGEST_MISMATCH';
    }
    if (codes.has('specification.version_stale') || codes.has('evidence.stale') ||
        Array.from(codes).some((code) => code.endsWith('.stale') ||
          code.endsWith('.expiry_invalid') || code.endsWith('_stale') ||
          code.includes('_specification_version_stale') ||
          code.includes('specification_version_contradiction'))) {
      return 'STALE_EVIDENCE';
    }
    if (codes.has('verification.missing') || codes.has('verification.not_passed') ||
        codes.has('verification.digest_mismatch') || codes.has('verification.not_independent')) {
      return 'MISSING_OR_INVALID_VERIFICATION';
    }
    if (codes.has('review.missing') || codes.has('review.not_accepted') ||
        codes.has('review.digest_mismatch') || codes.has('review.not_independent')) {
      return 'MISSING_OR_INVALID_REVIEW';
    }
    if (codes.has('integration.missing') || codes.has('integration.not_applied') ||
        codes.has('integration.digest_mismatch') || codes.has('integration.files_mismatch')) {
      return 'MISSING_OR_INVALID_INTEGRATION';
    }
    if (codes.has('artifact.missing') || codes.has('artifact.path_missing')) {
      return 'MISSING_ARTIFACT_EVIDENCE';
    }
    if (codes.has('operational.digest_mismatch') || codes.has('operational.not_qualified') ||
        codes.has('operational.missing')) {
      return 'MISSING_OR_INVALID_OPERATIONAL_EVIDENCE';
    }
    const supportedRank = LIFECYCLE_RANK[repositoryEvidenceState] === undefined
      ? -1 : LIFECYCLE_RANK[repositoryEvidenceState];
    if (claimedState && LIFECYCLE_RANK[claimedState] !== undefined &&
        LIFECYCLE_RANK[claimedState] > supportedRank) {
      if (repositoryEvidenceState === 'NOT_ESTABLISHED') {
        if (claimedState === 'SPECIFIED') return 'MISSING_OR_INVALID_SPECIFICATION_TRACEABILITY';
        if (claimedState === 'IMPLEMENTED') return 'IMPLEMENTATION_CLAIM_WITHOUT_LINKED_ARTIFACT';
        if (claimedState === 'VERIFIED_BOUNDED') return 'VERIFICATION_CLAIM_WITHOUT_LINKED_EVIDENCE';
        if (claimedState === 'INTEGRATED') return 'INTEGRATION_CLAIM_WITHOUT_LINKED_EVIDENCE';
        if (claimedState === 'OPERATIONALLY_QUALIFIED') return 'OPERATIONAL_CLAIM_WITHOUT_LINKED_EVIDENCE';
      }
      return 'UNSUPPORTED_LIFECYCLE_PROMOTION';
    }
    if (codes.has('specification.reference_missing') ||
        codes.has('specification.reference_not_feature_level') ||
        codes.has('specification.feature_traceability_missing') ||
        codes.has('specification.digest_missing')) {
      return 'MISSING_OR_INVALID_SPECIFICATION_TRACEABILITY';
    }
    return 'UNRECONCILED_EVIDENCE';
  }

  function evaluateFeature(feature, records, context) {
    const linkedRecords = Array.from(records.values()).filter((record) =>
      Array.isArray(record.canonicalFeatureIds) &&
      record.canonicalFeatureIds.includes(feature.id));
    const evaluatedItems = [];
    for (const record of linkedRecords) {
      const manifest = context.integrationManager.get(record.taskId);
      const explicit = Array.isArray(record.featureEvidence) ? record.featureEvidence : [];
      if (explicit.length) {
        let matched = 0;
        for (const item of explicit) {
          if (item && item.featureId && item.featureId !== feature.id) continue;
          matched += 1;
          const result = validateExplicitEvidenceItem(feature, record, item, context);
          evaluatedItems.push({ ...result, taskId: record.taskId });
        }
        if (!matched) {
          evaluatedItems.push({
            issues: ['evidence.feature_binding_mismatch'], planValid: false,
            evidence: { taskId: record.taskId, featureId: feature.id, source: 'explicit_feature_evidence' },
          });
        }
      } else {
        const derived = deriveTaskEvidence(feature, record, manifest, context);
        evaluatedItems.push({ ...derived, taskId: record.taskId });
      }
    }
    // Evidence from different tasks for one feature must not assert conflicting
    // current artifacts without an explicit higher-version supersession record.
    const artifactDigests = Array.from(new Set(evaluatedItems
      .map((item) => item.evidence && item.evidence.artifactDigest)
      .filter(Boolean)));
    const featureIssues = [];
    if (artifactDigests.length > 1) {
      const hasSupersession = evaluatedItems.some((item) =>
        item.evidence && item.evidence.supersedes);
      if (!hasSupersession) featureIssues.push('evidence.contradictory_artifact_digest');
    }
    const traceLines = feature.traceability && Array.isArray(feature.traceability.allCanonicalReferenceLines)
      ? feature.traceability.allCanonicalReferenceLines : [];
    const traceable = traceLines.length > 0;
    const support = supportedEvidenceState(feature, evaluatedItems);
    const claimedState = feature.lifecycleState || null;
    if (claimedState && LIFECYCLE_DECISION_STATES.includes(claimedState)) {
      featureIssues.push('lifecycle.decision_state_not_lifecycle');
    } else if (feature.decisionState) {
      featureIssues.push('lifecycle.decision_state_not_lifecycle');
    } else if (feature.invalidLifecycleState) {
      featureIssues.push('lifecycle.unknown_state');
    } else if (claimedState && !CANONICAL_LIFECYCLE.includes(claimedState)) {
      featureIssues.push('lifecycle.unknown_state');
    }
    const claimedRank = LIFECYCLE_RANK[claimedState];
    const unsupported = claimedRank !== undefined && claimedRank > support.rank;
    if (unsupported) {
      const transitionTo = claimedState;
      const lifecycleEvidence = {
        taskId: evaluatedItems[0] && evaluatedItems[0].taskId,
        plan: evaluatedItems[0] && evaluatedItems[0].planValid ? true : null,
        specificationReference: traceable ? traceLines.map((line) => `docs/SUBSYSTEM_SPECIFICATIONS.md:${line}`).join(',') : null,
        specificationDigest: context.specification.sourceDocuments?.['docs/SUBSYSTEM_SPECIFICATIONS.md'],
        specificationVersion: context.specification.specVersion,
        artifactPath: evaluatedItems[0] && evaluatedItems[0].evidence?.artifactPath,
        artifactDigest: evaluatedItems[0] && evaluatedItems[0].evidence?.artifactDigest,
        provenance: evaluatedItems[0] && evaluatedItems[0].evidence?.provenance,
        timestamps: evaluatedItems[0] && evaluatedItems[0].evidence?.timestamps,
        verification: evaluatedItems[0] && evaluatedItems[0].evidence?.verification,
        review: evaluatedItems[0] && evaluatedItems[0].evidence?.review,
        integration: evaluatedItems[0] && evaluatedItems[0].evidence?.integration,
        operational: evaluatedItems[0] && evaluatedItems[0].evidence?.operational,
      };
      const missing = lifecycleEvidenceIssues(transitionTo, lifecycleEvidence);
      if (missing.length) featureIssues.push(...missing);
      if (CANONICAL_LIFECYCLE.includes(support.state)) {
        const transition = validateLifecycleTransition(support.state, transitionTo, lifecycleEvidence);
        if (!transition.ok) featureIssues.push(...transition.reasons);
      }
      if (!featureIssues.length) featureIssues.push('lifecycle.unsupported_promotion');
    }
    const finalIssues = Array.from(new Set([
      ...featureIssues,
      ...evaluatedItems.flatMap((item) => item.issues || []),
      ...(!traceable ? ['specification.feature_traceability_missing'] : []),
    ]));
    const repositoryEvidenceState = support.rank < 0 ? 'NOT_ESTABLISHED'
      : support.rank === 0 ? 'NOT_ESTABLISHED'
        : CANONICAL_LIFECYCLE[support.rank];
    const valid = finalIssues.length === 0 && !unsupported;
    const reconciliation = finalIssues.length
      ? issueReconciliation(finalIssues, claimedState, support.state)
      : 'LIFECYCLE_RECONCILED';
    const findings = finalIssues.map((code) => ({
      id: `feature.evidence.${slug(code)}.${slug(feature.id)}`,
      severity: 'blocking_for_feature_evidence',
      status: 'unresolved',
      evidence: [{
        featureId: feature.id,
        code,
        taskIds: Array.from(new Set(evaluatedItems.map((item) => item.taskId).filter(Boolean))).sort(),
        claimedLifecycleState: claimedState,
        validatedLifecycleState: support.state,
        localId: code.startsWith('review.') || code.startsWith('verification.') ||
          code.startsWith('integration.') || code.startsWith('artifact.') ||
          code.startsWith('specification.') || code.startsWith('evidence.') ?
          code : slug(code),
      }],
      conclusion: `Feature ${feature.id} evidence failed ${code}.`,
    }));
    return {
      featureId: feature.id,
      subsystemIds: feature.subsystemIds,
      canonicalLifecycleState: claimedState,
      validatedLifecycleState: support.state,
      repositoryEvidenceState,
      reconciliation,
      lifecycleCompliant: !unsupported && finalIssues.length === 0,
      evidenceIntegrity: {
        valid,
        issues: finalIssues,
        linkedTaskIds: Array.from(new Set(evaluatedItems.map((item) => item.taskId).filter(Boolean))).sort(),
      },
      directEvidence: linkedRecords.map((record) => {
        const manifest = context.integrationManager.get(record.taskId);
        const live = taskStatus(record, manifest);
        return {
          taskId: record.taskId,
          evidenceState: support.state,
          status: record.status,
          liveStatus: live.status,
          artifactDigest: record.workflowState && record.workflowState.artifactDigest || null,
          changedFiles: record.workflowState && record.workflowState.changedFiles || [],
          verification: record.verificationResult || null,
          review: record.reviewResult || null,
          integration: manifest || null,
          checkpointRef: record.checkpointRef || null,
          history: record.history || [],
          issues: evaluatedItems.filter((item) => item.taskId === record.taskId)
            .flatMap((item) => item.issues || []),
        };
      }),
      repositoryEvidenceMethod: linkedRecords.length
        ? 'explicit canonicalFeatureIds on persistent task records with feature-scoped artifact, specification, verification, review and integration binding'
        : 'no explicitly feature-linked persistent task evidence; repository file inventory is not treated as capability proof',
      sourceTraceability: feature.traceability,
      findings,
    };
  }

  function validateAcceptanceRecord(record, context) {
    const issues = [];
    if (!record || typeof record !== 'object' || Array.isArray(record)) {
      return { valid: false, issues: ['acceptance.record_malformed'], record: null };
    }
    let rawRecord;
    let originalRecordDigest = null;
    if (record.rawRecordOmitted === true) {
      issues.push('acceptance.record_retention_bound_exceeded');
      if (Array.isArray(record.priorIssues)) issues.push(...record.priorIssues);
      rawRecord = cloneJson(record);
    } else try {
      const serialized = JSON.stringify(record);
      if (typeof serialized !== 'string') throw new TypeError('not JSON serializable');
      originalRecordDigest = bufferSha(serialized);
      const bytes = Buffer.byteLength(serialized, 'utf8');
      if (bytes > 64 * 1024) {
        issues.push('acceptance.record_retention_bound_exceeded');
        rawRecord = {
          recordId: typeof record.recordId === 'string' ? record.recordId.slice(0, 128) : null,
          originalRecordDigest,
          originalRecordBytes: bytes,
          rawRecordOmitted: true,
        };
      } else {
        const sensitivePaths = sensitiveAcceptancePaths(record);
        if (sensitivePaths.length) {
          issues.push('acceptance.record_sensitive_fields_rejected');
          rawRecord = {
            recordId: typeof record.recordId === 'string' ? record.recordId.slice(0, 128) : null,
            originalRecordDigest,
            originalRecordBytes: bytes,
            rawRecordOmitted: true,
            sensitiveFieldsRedacted: sensitivePaths,
            priorIssues: ['acceptance.record_sensitive_fields_rejected'],
          };
        } else rawRecord = JSON.parse(serialized);
      }
    } catch (_) {
      issues.push('acceptance.record_not_json_serializable');
      rawRecord = {
        recordId: typeof record.recordId === 'string' ? record.recordId.slice(0, 128) : null,
        rawRecordOmitted: true,
        serializationFailed: true,
      };
    }
    const milestoneId = record.milestoneId || record.milestone;
    if (typeof milestoneId !== 'string' || !context.milestoneIds.has(milestoneId)) {
      issues.push('acceptance.milestone_unknown');
    }
    const decision = record.decision || record.status;
    if (decision !== 'ACCEPTED') issues.push('acceptance.decision_not_accepted');
    if (typeof record.recordId !== 'string' || !record.recordId.trim()) issues.push('acceptance.record_id_missing');
    if (!validSha(record.evidenceDigest)) issues.push('acceptance.evidence_digest_invalid');
    if (typeof record.evidenceArtifactPath !== 'string' || !record.evidenceArtifactPath.trim()) {
      issues.push('acceptance.evidence_artifact_missing');
    } else {
      try {
        const artifact = analyzer.artifactDigest(record.evidenceArtifactPath);
        if (!artifact || artifact.digest !== String(record.evidenceDigest || '').toLowerCase()) {
          issues.push('acceptance.evidence_artifact_digest_mismatch');
        }
      } catch (_) {
        issues.push('acceptance.evidence_artifact_unavailable');
      }
    }
    if (!validSha(record.recordDigest)) issues.push('acceptance.record_digest_invalid');
    const acceptedAt = record.acceptedAt || record.timestamp || record.decidedAt;
    if (!validTimestamp(acceptedAt)) issues.push('acceptance.timestamp_invalid');
    else if (Date.parse(acceptedAt) > Date.parse(now())) issues.push('acceptance.timestamp_in_future');
    const provenance = record.provenance || record.reviewerId || record.authority ||
      record.approvedBy || record.operatorId;
    if (!provenance) issues.push('acceptance.provenance_missing');
    let authorityVerified = false;
    if (typeof options.verifyAcceptanceAuthority === 'function') {
      try {
        authorityVerified = options.verifyAcceptanceAuthority(record) === true;
      } catch (_) {
        authorityVerified = false;
      }
    }
    if (!authorityVerified) issues.push('acceptance.authority_unverified');
    const specVersion = record.specificationVersion || record.canonicalSpecificationVersion ||
      record.acceptanceSpecificationVersion;
    if (specVersion !== context.specification.specVersion) {
      issues.push('acceptance.specification_version_stale');
    }
    if (typeof record.sourceDocument !== 'string' || !record.sourceDocument) {
      issues.push('acceptance.source_document_missing');
    } else {
      const currentDigest = context.specification.sourceDocuments?.[record.sourceDocument];
      if (!validSha(record.sourceDigest) || !currentDigest ||
          record.sourceDigest.toLowerCase() !== currentDigest) {
        issues.push('acceptance.source_digest_mismatch');
      }
    }
    if (record.recordDigest && validSha(record.recordDigest)) {
      const body = { ...record };
      delete body.recordDigest;
      if (!jsonDigestMatches(record.recordDigest, body)) {
        issues.push('acceptance.record_digest_mismatch');
      }
    }
    return {
      valid: issues.length === 0,
      issues: Array.from(new Set(issues)),
      record: {
        milestoneId,
        recordId: record.recordId || null,
        decision: decision || null,
        evidenceDigest: record.evidenceDigest || null,
        evidenceArtifactPath: record.evidenceArtifactPath || null,
        recordDigest: record.recordDigest || null,
        specificationVersion: specVersion || null,
        acceptanceSpecificationVersion: specVersion || null,
        sourceDocument: record.sourceDocument || null,
        sourceDigest: record.sourceDigest || null,
        acceptedAt: acceptedAt || null,
        provenance: simplifyState(provenance || null),
      },
      rawRecord,
    };
  }

  function resolveAcceptanceRecords(spec, previousState) {
    const context = {
      specification: spec,
      milestoneIds: new Set([
        ...(spec.canonicalArchitecture?.milestones || []).map((item) => item.id),
        ...(spec.canonicalArchitecture?.roadmapProgramMilestones || []).map((item) => item.id),
      ]),
    };
    const raw = [];
    if (Array.isArray(options.milestoneAcceptanceRecords)) raw.push(...options.milestoneAcceptanceRecords);
    if (Array.isArray(spec.milestoneAcceptanceRecords)) raw.push(...spec.milestoneAcceptanceRecords);
    const hasExactRecord = (candidate) => raw.some((item) =>
      item && candidate && item.recordId === candidate.recordId &&
      stableStringify(item) === stableStringify(candidate));
    if (previousState && previousState.milestoneAcceptanceEvidence &&
        Array.isArray(previousState.milestoneAcceptanceEvidence.rawRecords)) {
      for (const record of previousState.milestoneAcceptanceEvidence.rawRecords) {
        if (record && record.rawRecordOmitted === true) {
          if (!raw.some((item) => item && item.recordId === record.recordId)) raw.push(record);
        } else if (!hasExactRecord(record)) raw.push(record);
      }
    }
    if (previousState && Array.isArray(previousState.milestoneAcceptanceRecords)) {
      for (const record of previousState.milestoneAcceptanceRecords) {
        if (!hasExactRecord(record)) {
          // Normalized records cannot be revalidated against their original
          // digest; only use them when raw source evidence is unavailable.
          if (!previousState.milestoneAcceptanceEvidence ||
              !Array.isArray(previousState.milestoneAcceptanceEvidence.rawRecords)) {
            raw.push(record);
          }
        }
      }
    }
    if (previousState && previousState.milestoneAcceptanceEvidence &&
        Array.isArray(previousState.milestoneAcceptanceEvidence.records) &&
        (!Array.isArray(previousState.milestoneAcceptanceEvidence.rawRecords) ||
         !previousState.milestoneAcceptanceEvidence.rawRecords.length)) {
      for (const record of previousState.milestoneAcceptanceEvidence.records) {
        if (!hasExactRecord(record)) raw.push(record);
      }
    }
    const validated = raw.map((record) => validateAcceptanceRecord(record, context));
    const recordIdCounts = new Map();
    for (const result of validated) {
      const id = result.rawRecord && result.rawRecord.recordId;
      if (typeof id === 'string' && id.trim()) recordIdCounts.set(id, (recordIdCounts.get(id) || 0) + 1);
    }
    for (const result of validated) {
      const id = result.rawRecord && result.rawRecord.recordId;
      if (typeof id === 'string' && recordIdCounts.get(id) > 1) {
        result.valid = false;
        result.issues = Array.from(new Set([...result.issues, 'acceptance.record_id_duplicate']));
      }
    }
    const byMilestone = new Map();
    for (const result of validated) {
      if (!result.valid) continue;
      const id = result.record.milestoneId;
      if (!byMilestone.has(id)) byMilestone.set(id, []);
      byMilestone.get(id).push(result.record);
    }
    for (const list of byMilestone.values()) {
      list.sort((a, b) => String(a.acceptedAt).localeCompare(String(b.acceptedAt)) ||
        String(a.recordId).localeCompare(String(b.recordId)));
    }
    return { validated, byMilestone };
  }

  function findingAffectsMilestone(finding, milestoneId, requiredFeatureIds = null) {
    const evidence = Array.isArray(finding.evidence) ? finding.evidence : [];
    const explicit = new Set();
    const featureIds = new Set();
    for (const item of evidence) {
      if (!item || typeof item !== 'object') continue;
      if (typeof item.milestoneId === 'string') explicit.add(item.milestoneId);
      if (Array.isArray(item.milestoneIds)) {
        for (const id of item.milestoneIds) if (typeof id === 'string') explicit.add(id);
      }
      if (Array.isArray(item.affectedMilestones)) {
        for (const id of item.affectedMilestones) if (typeof id === 'string') explicit.add(id);
      }
      if (typeof item.milestone === 'string') explicit.add(item.milestone);
      if (typeof item.featureId === 'string') featureIds.add(item.featureId);
      if (Array.isArray(item.featureIds)) {
        for (const id of item.featureIds) if (typeof id === 'string') featureIds.add(id);
      }
    }
    if (typeof finding.milestoneId === 'string') explicit.add(finding.milestoneId);
    if (Array.isArray(finding.milestoneIds)) {
      for (const id of finding.milestoneIds) if (typeof id === 'string') explicit.add(id);
    }
    if (Array.isArray(finding.affectedMilestones)) {
      for (const id of finding.affectedMilestones) if (typeof id === 'string') explicit.add(id);
    }
    if (explicit.size) return explicit.has(milestoneId);
    if (featureIds.size) {
      if (!Array.isArray(requiredFeatureIds)) return true;
      return requiredFeatureIds.some((id) => featureIds.has(id));
    }
    if (typeof finding.featureId === 'string') {
      if (!Array.isArray(requiredFeatureIds)) return true;
      return requiredFeatureIds.includes(finding.featureId);
    }
    // Findings without an explicit milestone or feature scope are global
    // canonical integrity findings and therefore affect every milestone.
    return true;
  }

  function unresolved(finding) {
    if (!finding) return false;
    if (finding.status === 'resolved' || finding.status === 'closed') return false;
    const severity = String(finding.severity || '');
    return severity === 'needs_reconciliation' || severity.startsWith('blocking') ||
      finding.status === 'blocked' || finding.status === 'unresolved' || !finding.status;
  }

  function milestoneRequiredFeatures(milestone, featureIds) {
    const explicit = Array.isArray(milestone.requiredFeatureIds) ? milestone.requiredFeatureIds.slice() : [];
    const fromText = [];
    for (const field of ['objective', 'prerequisites', 'deliverables', 'acceptanceCriteria', 'requiredEvidence']) {
      const text = typeof milestone[field] === 'string' ? milestone[field] : '';
      for (const match of text.matchAll(/`?(F-[A-Z0-9]+(?:-[A-Z0-9]+)+)`?/g)) fromText.push(match[1]);
    }
    return Array.from(new Set([...explicit, ...fromText])).sort();
  }

  function buildState(nextSpec, nextInventory, previousState) {
    const records = new Map(ledger.list().map((record) => [record.taskId, record]));
    const workstreamById = new Map((nextSpec.workstreams || []).map((item) => [item.id, item]));
    const objectives = (nextSpec.workstreams || []).map((workstream) => {
      const tasks = workstream.tasks.map((candidate) => {
        const record = records.get(candidate.taskId) || null;
        const manifest = record ? integrationManager.get(candidate.taskId) : null;
        const live = taskStatus(record, manifest);
        const dependencies = candidateDependencies(workstream, workstreamById);
        const unmet = dependencies.filter((dependencyId) => {
          const dependencyRecord = records.get(dependencyId);
          const dependencyManifest = dependencyRecord
            ? integrationManager.get(dependencyId) : null;
          return taskStatus(dependencyRecord, dependencyManifest).status !== 'completed_verified';
        });
        return {
          ...candidate,
          dependencies,
          status: live.status,
          verified: live.verified,
          integrated: live.integrated,
          admissionApproval: record && record.workflowState
            ? record.workflowState.admissionApproval || null : null,
          checkpointRef: record ? record.checkpointRef || null : null,
          allowedFileScope: record ? record.allowedFileScope.slice() : null,
          worker: record ? {
            contour: record.workflowState && record.workflowState.executionContour || null,
            agentId: record.assignedAgent,
            providerId: record.executionProvider,
            modelId: record.workflowState && record.workflowState.executionModel || null,
            sessionId: record.workerAttempt && record.workerAttempt.sessionId || null,
            attemptId: record.workerAttempt && record.workerAttempt.attemptId || null,
          } : null,
          changedFiles: record && record.workflowState
            ? record.workflowState.changedFiles || [] : [],
          artifactDigest: record && record.workflowState
            ? record.workflowState.artifactDigest || null : null,
          verification: record && record.verificationResult || null,
          review: record && record.reviewResult || null,
          integration: manifest,
          canonicalSpecificationVersion: record ? record.canonicalSpecificationVersion || null : null,
          blockers: [
            ...unmet.map((dependencyId) => `dependency_not_verified:${dependencyId}`),
            ...(!record ? ['operator_file_scope_required'] : []),
            ...(record && record.workerFence ? ['worker_uncertainty_fence'] : []),
            ...(live.status === 'recovery_required' ? ['manual_recovery_required'] : []),
            ...(live.status === 'admitted' ? ['explicit_preparation_required'] : []),
          ],
        };
      });
      const complete = tasks.filter((task) => task.status === 'completed_verified').length;
      return {
        ...workstream,
        tasks,
        verifiedCompletedTasks: complete,
        totalExecutableTaskCandidates: tasks.length,
        progress: tasks.length ? complete / tasks.length : 0,
        state: complete === tasks.length && tasks.length
          ? 'completed_verified'
          : tasks.some((task) => task.status === 'uncertain_execution')
            ? 'uncertain_execution'
            : tasks.some((task) => task.status === 'awaiting_integration_approval')
              ? 'awaiting_approval'
              : tasks.some((task) => task.status === 'in_progress')
                ? 'in_progress'
                : tasks.some((task) => task.status === 'blocked')
                  ? 'blocked' : 'planned',
      };
    });
    const candidateTasks = objectives.flatMap((objective) => objective.tasks);
    const architecture = nextSpec.canonicalArchitecture || {
      subsystems: [], features: [], milestones: [], interactions: [],
      roadmapProgramMilestones: [], wholeEcosystemWorkstreams: [],
      lifecycle: [], unresolvedHistorical: [], findings: [],
    };
    const context = {
      specification: nextSpec,
      architecture,
      analyzer,
      integrationManager,
      milestoneIds: new Set([
        ...(architecture.milestones || []).map((item) => item.id),
        ...(architecture.roadmapProgramMilestones || []).map((item) => item.id),
      ]),
    };
    const featureReconciliation = (architecture.features || []).map((feature) =>
      evaluateFeature(feature, records, context));
    const featureEvidenceFindings = featureReconciliation.flatMap((item) => item.findings);
    const featureById = new Map((architecture.features || []).map((item) => [item.id, item]));
    const featureEligibility = Object.fromEntries(featureReconciliation.map((item) => [
      item.featureId,
      {
        eligible: item.evidenceIntegrity.valid && item.lifecycleCompliant,
        canonicalLifecycleState: item.canonicalLifecycleState,
        validatedLifecycleState: item.validatedLifecycleState,
        issues: item.evidenceIntegrity.issues.slice(),
      },
    ]));
    const featureReconciliationSummary = Object.fromEntries([
      'LIFECYCLE_RECONCILED',
      'EVIDENCE_DIGEST_MISMATCH',
      'STALE_EVIDENCE',
      'CONTRADICTORY_EVIDENCE',
      'MISSING_OR_INVALID_VERIFICATION',
      'MISSING_OR_INVALID_REVIEW',
      'MISSING_OR_INVALID_INTEGRATION',
      'MISSING_ARTIFACT_EVIDENCE',
      'MISSING_OR_INVALID_OPERATIONAL_EVIDENCE',
      'UNSUPPORTED_LIFECYCLE_PROMOTION',
      'MISSING_OR_INVALID_SPECIFICATION_TRACEABILITY',
      'INVALID_FEATURE_EVIDENCE_BINDING',
      'UNRECONCILED_EVIDENCE',
      'IMPLEMENTATION_CLAIM_WITHOUT_LINKED_ARTIFACT',
      'VERIFICATION_CLAIM_WITHOUT_LINKED_EVIDENCE',
      'INTEGRATION_CLAIM_WITHOUT_LINKED_EVIDENCE',
      'OPERATIONAL_CLAIM_WITHOUT_LINKED_EVIDENCE',
    ].map((state) => [state, featureReconciliation.filter((item) =>
      item.reconciliation === state).length]));

    const reconciliationProposalInbox = previousState &&
      Array.isArray(previousState.reconciliationProposalInbox)
      ? previousState.reconciliationProposalInbox : [];
    const reconciliationProposalSummary = {
      total: reconciliationProposalInbox.length,
      latestInReport: reconciliationProposalInbox.filter((item) =>
        item.latestInReport === true).length,
      supersededOrAbsentFromLatestReport: reconciliationProposalInbox.filter((item) =>
        item.latestInReport !== true).length,
      supersededByNewGapRevision: reconciliationProposalInbox.filter((item) =>
        item.reconciliationStatus === 'SUPERSEDED_BY_NEW_GAP_REVISION').length,
      absentFromLatestReportUnresolved: reconciliationProposalInbox.filter((item) =>
        item.reconciliationStatus === 'ABSENT_FROM_LATEST_REPORT_UNRESOLVED').length,
      staleSourceSnapshot: reconciliationProposalInbox.filter((item) =>
        !SHA256.test(String(item.sourceSnapshotDigest || '')) ||
        item.sourceSnapshotDigest !== hashJson(sourceDigests)).length,
      admitted: reconciliationProposalInbox.filter((item) =>
        item.admissionState !== 'NOT_ADMITTED').length,
      executed: reconciliationProposalInbox.filter((item) =>
        item.executionState !== 'NOT_EXECUTED').length,
      lifecyclePromoted: reconciliationProposalInbox.filter((item) =>
        item.lifecyclePromotion === true).length,
    };
    const acceptance = resolveAcceptanceRecords(nextSpec, previousState);
    const acceptanceEvidenceFindings = acceptance.validated.filter((item) => !item.valid)
      .map((item, index) => ({
        id: `milestone.acceptance_evidence_invalid.${slug(item.record?.milestoneId || 'unknown')}.${slug(item.record?.recordId || `record-${index + 1}`)}`,
        severity: 'blocking_for_milestone_acceptance',
        status: 'unresolved',
        evidence: [{
          milestoneId: item.record?.milestoneId || null,
          recordId: item.record?.recordId || null,
          issues: item.issues,
        }],
        conclusion: 'Milestone acceptance evidence was rejected because it is incomplete, stale, or not independently traceable.',
      }));
    const allFindings = [
      ...(nextSpec.findings || []),
      ...featureEvidenceFindings,
      ...acceptanceEvidenceFindings,
    ];
    const blockingFindings = allFindings.filter((finding) =>
      String(finding.severity || '').startsWith('blocking') && unresolved(finding));
    const needsReconciliationFindings = allFindings.filter((finding) =>
      finding.severity === 'needs_reconciliation' && unresolved(finding));
    const allUnresolvedFindings = allFindings.filter((finding) =>
      (String(finding.severity || '').startsWith('blocking') || finding.severity === 'needs_reconciliation') &&
      unresolved(finding));
    const dependencyMismatches = architecture.dependencyGraph?.mismatches || [];
    const dependencyGraphConsistent = dependencyMismatches.length === 0 &&
      !allUnresolvedFindings.some((finding) => String(finding.id || '').startsWith('dependency.'));
    const milestoneIds = new Set([
      ...(architecture.milestones || []).map((item) => item.id),
      ...(architecture.roadmapProgramMilestones || []).map((item) => item.id),
    ]);
    const matrixMilestoneIds = new Set((architecture.milestones || []).map((item) => item.id));
    const roadmapOnlyMilestones = (architecture.roadmapProgramMilestones || [])
      .filter((item) => !matrixMilestoneIds.has(item.id))
      .map((item) => ({
        id: item.id,
        objective: item.objective,
        prerequisites: item.prerequisites,
        deliverables: item.deliverables,
        acceptanceCriteria: item.acceptanceCriteria,
        requiredEvidence: '',
        blockers: item.blockers,
        statusText: item.blockers || '',
        next: item.next || '',
        kind: 'roadmap_milestone',
        sourceRef: null,
        roadmapRef: item.sourceRef,
        roadmapPrerequisites: item.prerequisites,
        matrixMissing: true,
        matrixParseState: 'MISSING_ACCEPTANCE_MATRIX_ENTRY',
      }));
    const milestoneEligibility = [
      ...(architecture.milestones || []).map((item) => ({ ...item, roadmapOnly: false })),
      ...roadmapOnlyMilestones.map((item) => ({ ...item, roadmapOnly: true })),
    ].map((milestone, index) => {
      const dependencyIds = milestoneDependencyIds(milestone, milestoneIds);
      const decisionState = milestoneDecisionState(milestone.statusText);
      const statusBlocked = decisionState === 'BLOCKED';
      const statusDeferred = decisionState === 'DEFERRED';
      const documentaryAcceptanceClaim = decisionState === 'ACCEPTED';
      const acceptanceRecords = acceptance.byMilestone.get(milestone.id) || [];
      const accepted = acceptanceRecords.length > 0;
      const missingCanonicalReferences = [];
      if (!milestone.sourceRef || milestone.sourceRef.document !== 'docs/MILESTONE_AND_ACCEPTANCE_MATRIX.md') {
        missingCanonicalReferences.push('sourceRef');
      } else {
        const expectedDigest = nextSpec.sourceDocuments?.[milestone.sourceRef.document];
        if (!expectedDigest || milestone.sourceRef.digest !== expectedDigest) {
          missingCanonicalReferences.push('sourceRef.digest');
        }
      }
      if (!milestone.roadmapRef) missingCanonicalReferences.push('roadmapRef');
      if (!milestone.requiredEvidence) missingCanonicalReferences.push('requiredEvidence');
      if (!milestone.acceptanceCriteria) missingCanonicalReferences.push('acceptanceCriteria');
      if (milestone.matrixMissing) missingCanonicalReferences.push('acceptanceMatrix');
      if (milestone.matrixParseState) missingCanonicalReferences.push(`matrix:${milestone.matrixParseState}`);
      const prerequisiteEvidence = dependencyIds.map((dependencyId) => {
        const dependencyRecords = acceptance.byMilestone.get(dependencyId) || [];
        const dependency = (architecture.milestones || []).find((item) => item.id === dependencyId) ||
          (architecture.roadmapProgramMilestones || []).find((item) => item.id === dependencyId);
        const documentaryAccepted = dependency ? milestoneDecisionState(dependency.statusText) === 'ACCEPTED' : false;
        return {
          milestoneId: dependencyId,
          accepted: dependencyRecords.length > 0,
          documentaryAcceptanceClaim: documentaryAccepted,
          acceptanceEvidence: dependencyRecords.slice(),
          definitionPresent: Boolean(dependency),
        };
      });
      const unmetDependencies = prerequisiteEvidence
        .filter((item) => !item.accepted).map((item) => item.milestoneId);
      const requiredFeatureIds = milestoneRequiredFeatures(milestone, new Set(featureById.keys()));
      const ineligibleFeatures = requiredFeatureIds.map((featureId) => {
        const feature = featureById.get(featureId);
        const eligibility = featureEligibility[featureId] || null;
        return {
          featureId,
          canonicalFeaturePresent: Boolean(feature),
          eligible: Boolean(feature) && Boolean(eligibility && eligibility.eligible),
          issues: feature ? (eligibility?.issues || []) : ['feature.not_in_registry'],
        };
      }).filter((item) => !item.eligible);
      const milestoneFindings = allUnresolvedFindings.filter((finding) =>
        findingAffectsMilestone(finding, milestone.id, requiredFeatureIds));
      const milestoneNeedsReconciliationFindings = milestoneFindings.filter((finding) =>
        finding.severity === 'needs_reconciliation');
      const milestoneBlockingFindings = milestoneFindings.filter((finding) =>
        String(finding.severity || '').startsWith('blocking'));
      const blockerReasons = [];
      if (accepted) blockerReasons.push('milestone_already_accepted');
      if (statusBlocked) blockerReasons.push('status_blocked');
      if (statusDeferred) blockerReasons.push('status_deferred');
      if (milestone.matrixMissing) blockerReasons.push('acceptance_matrix_entry_missing');
      if (milestoneFindings.length) blockerReasons.push('unresolved_canonical_findings');
      for (const dependencyId of unmetDependencies) {
        blockerReasons.push(`prerequisite_acceptance_evidence_missing:${dependencyId}`);
      }
      if (missingCanonicalReferences.length) blockerReasons.push('canonical_references_missing');
      if (ineligibleFeatures.length) blockerReasons.push('required_feature_capabilities_ineligible');
      if (!dependencyGraphConsistent) blockerReasons.push('dependency_graph_inconsistent');
      if (blockingFindings.length || needsReconciliationFindings.length) {
        blockerReasons.push('canonical_integrity_fail_closed');
      }
      if (documentaryAcceptanceClaim && !accepted) {
        blockerReasons.push('acceptance_status_text_without_traceable_evidence');
      }
      const eligible = blockerReasons.length === 0;
      return {
        milestoneId: milestone.id,
        priorityOrder: index + 1,
        statusText: milestone.statusText,
        decisionState,
        statusBlocked,
        statusDeferred,
        documentaryAcceptanceClaim,
        acceptanceEvidence: acceptanceRecords,
        dependencyIds,
        unmetDependencies,
        prerequisiteEvidence,
        requiredFeatureIds,
        ineligibleFeatures,
        missingCanonicalReferences,
        unresolvedFindingIds: milestoneFindings.map((finding) => finding.id).sort(),
        unresolvedFindingCount: milestoneFindings.length,
        unresolvedNeedsReconciliationCount: milestoneNeedsReconciliationFindings.length,
        unresolvedBlockingFindingCount: milestoneBlockingFindings.length,
        unresolvedNeedsReconciliationFindingIds: milestoneNeedsReconciliationFindings
          .map((finding) => finding.id).sort(),
        blockerReasons: Array.from(new Set(blockerReasons)),
        eligible,
        linkedTaskEvidence: Array.from(records.values())
          .filter((record) => Array.isArray(record.canonicalMilestoneIds) &&
            record.canonicalMilestoneIds.includes(milestone.id))
          .map((record) => {
            const manifest = integrationManager.get(record.taskId);
            return {
              taskId: record.taskId,
              evidenceStatus: taskStatus(record, manifest).status,
              ledgerStatus: record.status,
            };
          }),
        executionAuthorized: false,
        sourceRef: milestone.sourceRef,
        roadmapRef: milestone.roadmapRef || null,
        roadmapOnly: Boolean(milestone.roadmapOnly),
        acceptanceMatrixPresent: !milestone.matrixMissing,
        matrixParseState: milestone.matrixParseState || null,
        blockerEvidence: milestone.blockers,
      };
    });
    const importBlockers = [];
    if (nextSpec.missingCanonicalDocuments && nextSpec.missingCanonicalDocuments.length) {
      importBlockers.push({
        code: 'canonical_documents_missing',
        paths: nextSpec.missingCanonicalDocuments,
      });
    }
    if (architecture.versionMismatches && architecture.versionMismatches.length) {
      importBlockers.push({
        code: 'canonical_version_mismatch',
        mismatches: architecture.versionMismatches,
      });
    }
    if (blockingFindings.length) {
      importBlockers.push({
        code: 'canonical_structure_blockers',
        findingIds: blockingFindings.map((finding) => finding.id).sort(),
      });
    }
    if (needsReconciliationFindings.length) {
      importBlockers.push({
        code: 'canonical_needs_reconciliation',
        findingIds: needsReconciliationFindings.map((finding) => finding.id).sort(),
      });
    }
    if (!dependencyGraphConsistent) {
      importBlockers.push({
        code: 'canonical_dependency_graph_inconsistent',
        mismatchIds: dependencyMismatches.map((item) => item.subsystemId).sort(),
      });
    }
    if (!architecture.masterPlanVersion || architecture.subsystems.length !== 19 ||
        architecture.subsystemCount !== 18 || !architecture.includesExternalEconomy ||
        architecture.lifecycle.length !== 6 || architecture.milestones.length === 0 ||
        architecture.wholeEcosystemWorkstreams.length !== 19 ||
        architecture.roadmapProgramMilestones.length === 0) {
      importBlockers.push({
        code: 'canonical_architecture_incomplete',
        version: architecture.masterPlanVersion || null,
        subsystemCount: architecture.subsystems.length,
        domainCount: architecture.subsystemCount,
        lifecycleCount: architecture.lifecycle.length,
        milestoneCount: architecture.milestones.length,
        workstreamCount: architecture.wholeEcosystemWorkstreams.length,
        roadmapProgramMilestoneCount: architecture.roadmapProgramMilestones.length,
      });
    }
    const canonicalIntegritySufficient = importBlockers.length === 0 &&
      allUnresolvedFindings.length === 0;
    const selectedMilestone = canonicalIntegritySufficient
      ? milestoneEligibility.find((item) => item.eligible) : null;
    const selectedDefinition = selectedMilestone
      ? ((architecture.milestones || []).find((item) => item.id === selectedMilestone.milestoneId) ||
        (architecture.roadmapProgramMilestones || []).find((item) =>
          item.id === selectedMilestone.milestoneId) || null)
      : null;
    const recommendationBasis = selectedMilestone ? {
      milestoneId: selectedMilestone.milestoneId,
      priorityOrder: selectedMilestone.priorityOrder,
      statusText: selectedMilestone.statusText,
      dependencyIds: selectedMilestone.dependencyIds,
      unmetDependencies: selectedMilestone.unmetDependencies,
      requiredFeatureIds: selectedMilestone.requiredFeatureIds,
      sourceRef: selectedMilestone.sourceRef,
      acceptanceCriteria: selectedDefinition.acceptanceCriteria,
      blockerText: selectedMilestone.blockerEvidence,
      specificationVersion: nextSpec.specVersion,
      sourceDocuments: nextSpec.sourceDocuments,
    } : {
      milestoneId: null,
      reason: importBlockers.length
        ? 'Canonical import integrity is insufficient; recommendation fails closed until canonical findings and dependency inconsistencies are resolved.'
        : 'No canonical milestone is currently eligible under independently traceable acceptance evidence and capability gates.',
      blockers: importBlockers,
      specificationVersion: nextSpec.specVersion,
      sourceDocuments: nextSpec.sourceDocuments,
    };
    const nextDevelopmentObjective = selectedMilestone ? {
      recommendationId: `recommendation-${hashJson(recommendationBasis).slice(0, 24)}`,
      specificationVersion: nextSpec.specVersion,
      milestoneId: selectedMilestone.milestoneId,
      objective: selectedDefinition.objective,
      rationale: `Selected by canonical milestone order: the earliest non-accepted milestone with independently traceable prerequisite acceptance evidence, complete canonical references, eligible required capabilities and a consistent dependency graph.`,
      dependencyTrace: selectedMilestone.prerequisiteEvidence.map((dependency) => ({
        milestoneId: dependency.milestoneId,
        accepted: dependency.accepted,
        acceptanceEvidence: dependency.acceptanceEvidence,
        sourceRef: architecture.milestones.find((item) => item.id === dependency.milestoneId)?.sourceRef,
      })),
      evidence: {
        milestone: selectedMilestone.sourceRef,
        acceptanceCriteria: selectedDefinition.acceptanceCriteria,
        sourceDocuments: nextSpec.sourceDocuments,
        selectionMethod: 'canonical matrix order, independently traceable prerequisite acceptance evidence, fail-closed canonical integrity; stable ID tie-break implicit in source order',
        executable: false,
        informationalOnly: true,
        requiresOperatorRegistrationAndApproval: true,
      },
      status: 'RECOMMENDATION_ONLY',
    } : {
      recommendationId: `recommendation-none-${hashJson(recommendationBasis).slice(0, 24)}`,
      specificationVersion: nextSpec.specVersion,
      milestoneId: null,
      objective: null,
      rationale: recommendationBasis.reason,
      dependencyTrace: [],
      evidence: {
        sourceDocuments: nextSpec.sourceDocuments,
        executable: false,
        informationalOnly: true,
        canonicalIntegritySufficient,
      },
      status: 'NO_ELIGIBLE_MILESTONE',
    };
    const ready = candidateTasks.filter((task) => task.status === 'ready' && task.blockers.length === 0);
    const planned = candidateTasks.filter((task) =>
      task.status === 'planned' && task.blockers.length === 0)
      .sort((a, b) =>
        objectivePriority(objectives, a.taskId) - objectivePriority(objectives, b.taskId) ||
        a.taskId.localeCompare(b.taskId));
    const parallelGroups = [];
    const remaining = ready.slice().sort((a, b) =>
      (objectivePriority(objectives, a.taskId) - objectivePriority(objectives, b.taskId)) ||
      a.taskId.localeCompare(b.taskId));
    while (remaining.length) {
      const group = [];
      const usedScopes = [];
      for (let index = 0; index < remaining.length;) {
        const task = remaining[index];
        if (task.allowedFileScope && !overlaps(task.allowedFileScope, usedScopes)) {
          group.push(task.taskId);
          usedScopes.push(...task.allowedFileScope);
          remaining.splice(index, 1);
        } else index += 1;
      }
      if (!group.length) break;
      parallelGroups.push(group);
    }

    const sourceDigests = nextSpec.sourceDocuments || {};
    const importId = hashJson({ specificationVersion: nextSpec.specVersion, sourceDocuments: sourceDigests });
    const previous = previousState && Array.isArray(previousState.history) ? previousState.history : [];
    const recoveringInterruptedImport = Boolean(previousState && previousState.importReconciliation &&
      (previousState.importReconciliation.committed === false ||
       ['COMMITTING', 'PENDING', 'INTERRUPTED', 'IN_PROGRESS'].includes(previousState.importReconciliation.status)));
    const recoveredInterruptedImport = recoveringInterruptedImport || Boolean(previousState &&
      previousState.importReconciliation &&
      previousState.importReconciliation.recoveredFromInterrupted === true &&
      previousState.importReconciliation.importId === importId);
    const previousFeatureMap = new Map((previousState?.featureReconciliation || [])
      .map((item) => [item.featureId, item]));
    const evidenceChanges = [];
    for (const item of featureReconciliation) {
      const prior = previousFeatureMap.get(item.featureId);
      const currentSummary = {
        canonicalLifecycleState: item.canonicalLifecycleState,
        validatedLifecycleState: item.validatedLifecycleState,
        repositoryEvidenceState: item.repositoryEvidenceState,
        reconciliation: item.reconciliation,
        evidenceValid: item.evidenceIntegrity.valid,
        evidenceIssues: item.evidenceIntegrity.issues.slice().sort(),
      };
      if (!prior) {
        evidenceChanges.push({ featureId: item.featureId, change: 'added', newValue: currentSummary });
      } else {
        const priorSummary = {
          canonicalLifecycleState: prior.canonicalLifecycleState,
          validatedLifecycleState: prior.validatedLifecycleState,
          repositoryEvidenceState: prior.repositoryEvidenceState,
          reconciliation: prior.reconciliation,
          evidenceValid: prior.evidenceIntegrity && prior.evidenceIntegrity.valid,
          evidenceIssues: (prior.evidenceIntegrity && prior.evidenceIntegrity.issues || []).slice().sort(),
        };
        if (stableStringify(priorSummary) !== stableStringify(currentSummary)) {
          evidenceChanges.push({
            featureId: item.featureId,
            change: 'changed',
            previousValue: priorSummary,
            newValue: currentSummary,
          });
        }
      }
    }
    for (const prior of previousState?.featureReconciliation || []) {
      if (!featureReconciliation.some((item) => item.featureId === prior.featureId)) {
        evidenceChanges.push({ featureId: prior.featureId, change: 'removed' });
      }
    }

    const dependencyChanges = [];
    const previousObjectives = new Map((previousState?.objectives || [])
      .map((item) => [item.id, item]));
    for (const objective of objectives) {
      const prior = previousObjectives.get(objective.id);
      if (!prior) {
        dependencyChanges.push({ objectiveId: objective.id, change: 'added', dependencies: objective.dependencies });
      } else if (stableStringify(prior.dependencies) !== stableStringify(objective.dependencies)) {
        dependencyChanges.push({
          objectiveId: objective.id, change: 'changed',
          previousDependencies: prior.dependencies, dependencies: objective.dependencies,
        });
      }
    }
    const previousMilestones = new Map((previousState?.milestoneEligibility || [])
      .map((item) => [item.milestoneId, item]));
    for (const item of milestoneEligibility) {
      const prior = previousMilestones.get(item.milestoneId);
      if (!prior || stableStringify(prior.dependencyIds) !== stableStringify(item.dependencyIds) ||
          stableStringify(prior.unmetDependencies) !== stableStringify(item.unmetDependencies) ||
          stableStringify(prior.prerequisiteEvidence) !== stableStringify(item.prerequisiteEvidence)) {
        dependencyChanges.push({
          milestoneId: item.milestoneId,
          change: prior ? 'changed' : 'added',
          previousDependencyIds: prior ? prior.dependencyIds : null,
          dependencyIds: item.dependencyIds,
          previousUnmetDependencies: prior ? prior.unmetDependencies : null,
          unmetDependencies: item.unmetDependencies,
        });
      }
    }
    if (previousState && stableStringify(previousState.canonicalDependencyGraph) !==
        stableStringify(architecture.dependencyGraph || null)) {
      dependencyChanges.push({
        change: 'canonical_dependency_graph_changed',
        previousMismatchSubsystems: (previousState.canonicalDependencyGraph?.mismatches || [])
          .map((item) => item.subsystemId).sort(),
        mismatches: dependencyMismatches.map((item) => item.subsystemId).sort(),
      });
    }

    const blockerChanges = [];
    const previousImportBlockers = new Map((previousState?.canonicalImportBlockers || [])
      .map((item) => [item.code, item]));
    for (const blocker of importBlockers) {
      const prior = previousImportBlockers.get(blocker.code);
      if (!prior || stableStringify(prior) !== stableStringify(blocker)) {
        blockerChanges.push({
          scope: 'canonical_import', code: blocker.code,
          change: prior ? 'changed' : 'added',
          previousValue: prior || null, newValue: blocker,
        });
      }
    }
    for (const prior of previousState?.canonicalImportBlockers || []) {
      if (!importBlockers.some((item) => item.code === prior.code)) {
        blockerChanges.push({ scope: 'canonical_import', code: prior.code, change: 'removed', previousValue: prior });
      }
    }
    const previousTaskBlockers = (previousState?.blockers || []).map((item) => `${item.taskId}:${item.reason}`).sort();
    const nextTaskBlockers = candidateTasks.flatMap((task) =>
      task.blockers.map((reason) => ({ taskId: task.taskId, reason })));
    const nextTaskBlockerKeys = nextTaskBlockers.map((item) => `${item.taskId}:${item.reason}`).sort();
    if (stableStringify(previousTaskBlockers) !== stableStringify(nextTaskBlockerKeys)) {
      blockerChanges.push({
        scope: 'tasks', change: 'changed',
        added: nextTaskBlockerKeys.filter((item) => !previousTaskBlockers.includes(item)),
        removed: previousTaskBlockers.filter((item) => !nextTaskBlockerKeys.includes(item)),
      });
    }
    const previousMilestoneBlockers = new Map((previousState?.milestoneEligibility || [])
      .map((item) => [item.milestoneId, item.blockerReasons || []]));
    for (const item of milestoneEligibility) {
      const prior = previousMilestoneBlockers.get(item.milestoneId) || [];
      if (stableStringify(prior) !== stableStringify(item.blockerReasons)) {
        blockerChanges.push({
          scope: 'milestone', milestoneId: item.milestoneId, change: 'changed',
          previousReasons: prior, reasons: item.blockerReasons,
        });
      }
    }

    const previousDocumentDigests = previousState?.importReconciliation?.sourceDocuments || null;
    const sourceDocumentChanges = [];
    if (previousDocumentDigests) {
      for (const relative of Array.from(new Set([
        ...Object.keys(previousDocumentDigests), ...Object.keys(sourceDigests),
      ])).sort()) {
        if (previousDocumentDigests[relative] !== sourceDigests[relative]) {
          sourceDocumentChanges.push({
            document: relative,
            previousDigest: previousDocumentDigests[relative] || null,
            digest: sourceDigests[relative] || null,
          });
        }
      }
    }

    const previousRecommendation = previousState?.nextDevelopmentObjective || null;
    const summaryRecommendation = (recommendation) => recommendation ? {
      recommendationId: recommendation.recommendationId,
      milestoneId: recommendation.milestoneId,
      objective: recommendation.objective || null,
      status: recommendation.status,
      rationale: recommendation.rationale || null,
    } : null;
    const recommendationChanged = !previousRecommendation ||
      previousRecommendation.recommendationId !== nextDevelopmentObjective.recommendationId ||
      previousRecommendation.milestoneId !== nextDevelopmentObjective.milestoneId ||
      previousRecommendation.status !== nextDevelopmentObjective.status;
    const specificationChanged = Boolean(previousState &&
      previousState.specificationVersion !== nextSpec.specVersion);
    const anyChange = !previousState || recommendationChanged || specificationChanged ||
      evidenceChanges.length > 0 || dependencyChanges.length > 0 ||
      blockerChanges.length > 0 || sourceDocumentChanges.length > 0 ||
      recoveringInterruptedImport ||
      !previousState.phase73RReadiness ||
      previousState.phase73RReadiness.decisionId !== evaluatePhase73Gate({
        repositoryRoot,
        implementationStatus: 'partial',
        verificationStatus: 'bounded_component_evidence',
      }).decisionId;
    const generatedAt = previousState && !anyChange
      ? previousState.generatedAt || now() : now();
    const history = previous.slice(-128);
    const provenance = {
      method: 'deterministic canonical specification + persistent ledger reconciliation',
      specificationVersion: nextSpec.specVersion,
      importId,
      sourceDocuments: sourceDigests,
      executable: false,
    };
    const pushHistory = (event, extra = {}) => {
      history.push({
        at: generatedAt,
        roadmapVersion: nextSpec.masterPlanVersion || nextSpec.specVersion,
        canonicalSpecificationVersion: nextSpec.specVersion,
        event,
        previousRecommendation: summaryRecommendation(previousRecommendation),
        newRecommendation: summaryRecommendation(nextDevelopmentObjective),
        evidenceChanges: cloneJson(evidenceChanges),
        dependencyChanges: cloneJson(dependencyChanges),
        blockerChanges: cloneJson(blockerChanges),
        sourceDocumentChanges: cloneJson(sourceDocumentChanges),
        rationale: nextDevelopmentObjective.rationale,
        provenance: cloneJson(provenance),
        ...extra,
      });
    };
    if (anyChange) {
      const eventNames = [];
      if (recoveringInterruptedImport) eventNames.push('interrupted_import_recovered');
      if (specificationChanged || !previousState) eventNames.push('master_specification_updated');
      if (evidenceChanges.length) eventNames.push('evidence_state_recalculated');
      if (dependencyChanges.length) eventNames.push('dependency_state_recalculated');
      if (blockerChanges.length) eventNames.push('blocker_state_recalculated');
      if (recommendationChanged) eventNames.push('next_development_objective_recalculated');
      if (!eventNames.length) eventNames.push('planning_state_recalculated');
      const primaryEvent = recoveringInterruptedImport
        ? 'interrupted_import_recovered'
        : recommendationChanged
          ? 'next_development_objective_recalculated'
          : specificationChanged || !previousState
            ? 'master_specification_updated'
            : eventNames[0];
      pushHistory(primaryEvent, {
        events: eventNames,
        previousSpecificationVersion: previousState?.specificationVersion || null,
        specificationVersion: nextSpec.specVersion,
        stableSpecificationIdentity: importId,
        recoveredInterruptedImport: recoveringInterruptedImport,
        previousImportState: previousState?.importReconciliation?.status || null,
        recommendationId: nextDevelopmentObjective.recommendationId,
        milestoneId: nextDevelopmentObjective.milestoneId,
        status: nextDevelopmentObjective.status,
      });
    }
    const phase73RReadiness = evaluatePhase73Gate({
      repositoryRoot,
      implementationStatus: 'partial',
      verificationStatus: 'bounded_component_evidence',
    });
    const trimmedHistory = history.slice(-128);
    const base = {
      schemaVersion: 1,
      roadmapVersion: nextSpec.masterPlanVersion || nextSpec.specVersion,
      specificationVersion: nextSpec.specVersion,
      generatedAt,
      sourceDocuments: sourceDigests,
      specificationHierarchy: nextSpec.specificationHierarchy || nextSpec.hierarchy || [],
      specificationFindings: allFindings,
      canonicalFindings: allFindings,
      phase73RReadiness,
      autonomousExecutionPolicy: {
        authorized: false,
        state: 'disabled_by_roadmap_gate',
        evidence: {
          document: 'docs/DEVELOPMENT_ROADMAP.md',
          requirement: 'Autonomous cycles remain disabled until Gate 1 is PASS.',
        },
      },
      missingCanonicalSources: nextSpec.missingCanonicalSources || [],
      implementationEvidencePolicy: nextSpec.implementationEvidencePolicy,
      priorityGates: nextSpec.priorityGates || [],
      architectureDocuments: (nextSpec.architectureDocuments || []).map((item) => ({
        path: item.path,
        digest: item.digest,
      })),
      canonicalArchitecture: {
        masterPlanVersion: architecture.masterPlanVersion,
        versions: architecture.versions,
        versionMismatches: architecture.versionMismatches,
        subsystemCount: architecture.subsystemCount,
        includesExternalEconomy: architecture.includesExternalEconomy,
        subsystems: architecture.subsystems,
        features: architecture.features,
        milestones: architecture.milestones,
        roadmapProgramMilestones: architecture.roadmapProgramMilestones,
        roadmapMilestoneReconciliation: architecture.roadmapMilestoneReconciliation || [],
        wholeEcosystemWorkstreams: architecture.wholeEcosystemWorkstreams,
        interactions: architecture.interactions,
        architectureSlices: architecture.architectureSlices,
        networkModes: architecture.networkModes,
        distributedNodeCivilization: architecture.distributedNodeCivilization,
        lifecycle: architecture.lifecycle,
        unresolvedHistorical: architecture.unresolvedHistorical,
        integrity: architecture.integrity,
        dependencyGraph: architecture.dependencyGraph || null,
      },
      canonicalDependencyGraph: architecture.dependencyGraph || null,
      dependencyGraphConsistent,
      featureReconciliation,
      featureReconciliationSummary,
      featureEligibility,
      featureEvidenceFindings,
      milestoneEligibility,
      nextDevelopmentObjective,
      canonicalImportBlockers: importBlockers,
      canonicalIntegrity: {
        sufficient: canonicalIntegritySufficient,
        unresolvedBlockingFindingIds: blockingFindings.map((finding) => finding.id).sort(),
        unresolvedNeedsReconciliationFindingIds: needsReconciliationFindings.map((finding) => finding.id).sort(),
        allUnresolvedFindingIds: allUnresolvedFindings.map((finding) => finding.id).sort(),
        dependencyGraphConsistent,
        importBlockers,
      },
      milestoneAcceptanceRecords: acceptance.validated.filter((item) => item.valid).map((item) => item.record),
      milestoneAcceptanceEvidence: {
        records: acceptance.validated.filter((item) => item.valid).map((item) => item.record),
        rawRecords: acceptance.validated.map((item) => item.rawRecord),
        rejectedRecords: acceptance.validated.filter((item) => !item.valid).map((item) => ({
          record: item.rawRecord,
          issues: item.issues,
        })),
        rejectedCount: acceptance.validated.filter((item) => !item.valid).length,
      },
      capabilityInventory: nextInventory,
      objectives,
      dependencyGraph: objectives.map((objective) => ({
        objectiveId: objective.id,
        dependencies: objective.dependencies,
        evidence: objective.dependencyEvidence,
      })),
      parallelTaskGroups: parallelGroups,
      nextTaskRecommendation: planned.length ? {
        taskId: planned[0].taskId,
        objectiveId: objectives.find((objective) =>
          objective.tasks.some((task) => task.taskId === planned[0].taskId)).id,
        selectionMethod: 'roadmap priority, then stable task id; only currently unblocked planned tasks',
        executable: false,
        reason: 'recommendation only; scope, lifecycle and autonomous-cycle gates remain in force',
      } : null,
      blockers: nextTaskBlockers,
      importReconciliation: {
        schemaVersion: 1,
        status: 'COMMITTED',
        committed: true,
        importId,
        specificationVersion: nextSpec.specVersion,
        completeSourceSet: (nextSpec.missingCanonicalDocuments || []).length === 0 &&
          (!nextSpec.canonicalImportIntegrity || nextSpec.canonicalImportIntegrity.completeSourceSet !== false),
        sourceDocuments: sourceDigests,
        stableSpecificationIdentity: importId,
        recoveredFromInterrupted: recoveredInterruptedImport,
        idempotentReimport: Boolean(previousState && !anyChange),
        compatibility: {
          schemaVersion: 1,
          legacyProjectStatePreserved: Boolean(previousState),
          tasksPreservedExternallyInLedger: true,
          previousHistoryEntriesPreserved: previous.length,
        },
      },
      reconciliationProposalInbox,
      reconciliationProposalSummary,
      history: trimmedHistory,
    };
    return base;
  }

  function objectivePriority(objectives, taskId) {
    const item = objectives.find((objective) => objective.tasks.some((task) => task.taskId === taskId));
    return item ? item.priority : Number.MAX_SAFE_INTEGER;
  }

  function verifySnapshot(nextSpec) {
    const snapshot = nextSpec.sourceDocuments || {};
    if (typeof masterSpec.verifySourceSnapshot === 'function') {
      const result = masterSpec.verifySourceSnapshot(snapshot);
      if (result && result.ok === false) {
        throw Object.assign(new Error(
          `canonical documents changed during import: ${(result.changedPaths || []).join(', ')}`,
        ), {
          code: 'master_spec.concurrent_source_change',
          paths: result.changedPaths || [],
        });
      }
    } else if (Object.keys(snapshot).length) {
      const latest = masterSpec.ingest();
      if (!latest || latest.specVersion !== nextSpec.specVersion) {
        throw Object.assign(new Error('canonical documents changed during import'), {
          code: 'master_spec.concurrent_source_change',
          paths: [],
        });
      }
    }
  }

  function refresh() {
    const nextSpec = masterSpec.ingest();
    if (!nextSpec || typeof nextSpec !== 'object' || !nextSpec.canonicalArchitecture) {
      throw Object.assign(new Error('canonical specification import is malformed'), {
        code: 'master_spec.malformed_import',
      });
    }
    if (Array.isArray(nextSpec.missingCanonicalDocuments) && nextSpec.missingCanonicalDocuments.length) {
      throw Object.assign(new Error(
        `canonical specification source set is incomplete: ${nextSpec.missingCanonicalDocuments.join(', ')}`,
      ), {
        code: 'master_spec.incomplete_source_set',
        paths: nextSpec.missingCanonicalDocuments,
      });
    }
    if (nextSpec.canonicalImportIntegrity &&
        nextSpec.canonicalImportIntegrity.completeSourceSet === false) {
      throw Object.assign(new Error('canonical specification source set is incomplete'), {
        code: 'master_spec.incomplete_source_set',
        paths: nextSpec.missingCanonicalDocuments || [],
      });
    }
    const nextInventory = inventory();
    const ledgerSnapshot = ledger.snapshot();
    const previousState = ledgerSnapshot.projectState;
    const nextState = buildState(nextSpec, nextInventory, previousState);
    if (typeof options.beforeCommit === 'function') {
      options.beforeCommit({ specification: nextSpec, state: cloneJson(nextState) });
    }
    verifySnapshot(nextSpec);
    ledger.writeProjectState(nextState, () => verifySnapshot(nextSpec), ledgerSnapshot.revision);
    specification = nextSpec;
    capabilityInventory = nextInventory;
    current = nextState;
    return cloneJson(nextState);
  }

  function state() {
    return refresh();
  }

  function listReconciliationProposals() {
    const snapshot = state();
    return cloneJson(snapshot.reconciliationProposalInbox || []);
  }

  function ingestReconciliationProposals(report) {
    if (!report || typeof report !== 'object' || Array.isArray(report) ||
        !Array.isArray(report.gaps) ||
        !Array.isArray(report.taskProposals) ||
        !SHA256.test(String(report.reconciliationDigest || ''))) {
      throw Object.assign(new Error('a complete, digested control-plane reconciliation report is required'), {
        code: 'roadmap.reconciliation_report_invalid',
      });
    }
    const reportBody = { ...report };
    delete reportBody.reconciliationDigest;
    if (hashJson(reportBody) !== report.reconciliationDigest.toLowerCase()) {
      throw Object.assign(new Error('control-plane reconciliation digest mismatch'), {
        code: 'roadmap.reconciliation_digest_mismatch',
      });
    }
    const acceptedProposals = report.taskProposals.filter((proposal) => {
      if (!proposal || proposal.status !== 'PROPOSAL_ONLY' ||
          proposal.admissionState !== 'NOT_ADMITTED' ||
          proposal.executionState !== 'NOT_EXECUTED' ||
          proposal.lifecyclePromotion !== false ||
          typeof proposal.proposalId !== 'string' || !proposal.proposalId ||
          typeof proposal.sourceGapId !== 'string' || !proposal.sourceGapId ||
          !SHA256.test(String(proposal.proposalDigest || '')) ||
          !SHA256.test(String(proposal.sourceGapDigest || ''))) return false;
      const proposalBody = { ...proposal };
      delete proposalBody.proposalDigest;
      return hashJson(proposalBody) === proposal.proposalDigest.toLowerCase() &&
        proposal.proposalId === `GAP-${hashJson({
          gapId: proposal.sourceGapId,
          gapDigest: proposal.sourceGapDigest,
        }).slice(0, 20).toUpperCase()}`;
    });
    if (acceptedProposals.length !== report.taskProposals.length) {
      throw Object.assign(new Error('reconciliation report contains a proposal outside the proposal-only contract'), {
        code: 'roadmap.reconciliation_proposal_contract_invalid',
      });
    }
    if (new Set(acceptedProposals.map((proposal) => proposal.proposalDigest)).size !==
        acceptedProposals.length ||
        new Set(acceptedProposals.map((proposal) => proposal.sourceGapId)).size !==
        acceptedProposals.length) {
      throw Object.assign(new Error('reconciliation report contains duplicate proposal or source-gap identities'), {
        code: 'roadmap.reconciliation_proposal_duplicate',
      });
    }
    const currentState = state();
    if (report.schemaVersion !== 1 ||
        report.specificationVersion !== currentState.specificationVersion ||
        !report.sourceDocuments ||
        hashJson(report.sourceDocuments) !== hashJson(currentState.sourceDocuments || {})) {
      throw Object.assign(new Error(
        'control-plane reconciliation source snapshot is stale or does not match the current canonical import',
      ), { code: 'roadmap.reconciliation_source_snapshot_stale' });
    }
    const architecture = currentState.canonicalArchitecture || {};
    const knownSubsystemIds = new Set((architecture.subsystems || []).map((item) => item.id));
    const knownMilestoneIds = new Set([
      ...(architecture.milestones || []).map((item) => item.id),
      ...(architecture.roadmapProgramMilestones || []).map((item) => item.id),
    ]);
    const validGapSourceRef = (reference) => reference &&
      typeof reference.document === 'string' && reference.document.length > 0 &&
      (reference.line === undefined || reference.line === null ||
        (Number.isSafeInteger(reference.line) && reference.line > 0)) &&
      (reference.digest === undefined || reference.digest === null ||
        SHA256.test(String(reference.digest)));
    const validCanonicalSourceRef = (reference) => validGapSourceRef(reference) &&
      Object.prototype.hasOwnProperty.call(currentState.sourceDocuments || {}, reference.document) &&
      (reference.digest === undefined || reference.digest === null ||
        reference.digest === currentState.sourceDocuments[reference.document]);
    const gapsById = new Map();
    for (const item of report.gaps) {
      if (!item || typeof item.id !== 'string' || gapsById.has(item.id) ||
          typeof item.kind !== 'string' || typeof item.subjectId !== 'string' ||
          typeof item.reason !== 'string' || !Array.isArray(item.evidence) ||
          !SHA256.test(String(item.gapDigest || ''))) {
        throw Object.assign(new Error('reconciliation report contains an invalid or duplicate source gap'), {
          code: 'roadmap.reconciliation_source_gap_invalid',
        });
      }
      const gapBody = {
        id: item.id, kind: item.kind, subjectId: item.subjectId,
        reason: item.reason, evidence: item.evidence,
      };
      if (hashJson(gapBody) !== item.gapDigest.toLowerCase() ||
          item.evidence.some((reference) => !validGapSourceRef(reference))) {
        throw Object.assign(new Error('source gap digest or source reference is invalid'), {
          code: 'roadmap.reconciliation_source_gap_evidence_invalid',
        });
      }
      gapsById.set(item.id, item);
    }
    if (acceptedProposals.length !== gapsById.size) {
      throw Object.assign(new Error('every source gap must have exactly one proposal-only record'), {
        code: 'roadmap.reconciliation_gap_proposal_count_mismatch',
      });
    }
    for (const proposal of acceptedProposals) {
      const gap = gapsById.get(proposal.sourceGapId);
      const trace = proposal.roadmapTrace;
      if (!gap || gap.gapDigest.toLowerCase() !== proposal.sourceGapDigest.toLowerCase() ||
          proposal.kind !== gap.kind || proposal.subjectId !== gap.subjectId ||
          proposal.rationale !== gap.reason ||
          stableStringify(proposal.sourceRefs || []) !== stableStringify(gap.evidence || []) ||
          proposal.requiresOwnerOrGovernanceReview !== true ||
          !proposal.remediation || typeof proposal.remediation.workType !== 'string' ||
          !proposal.remediation.workType || typeof proposal.remediation.action !== 'string' ||
          !proposal.remediation.action ||
          !Array.isArray(proposal.remediation.requiredEvidence) ||
          !proposal.remediation.requiredEvidence.length ||
          proposal.remediation.requiredEvidence.some((item) =>
            typeof item !== 'string' || !item.trim()) ||
          typeof proposal.remediation.completionCondition !== 'string' ||
          !proposal.remediation.completionCondition ||
          !Array.isArray(proposal.sourceDocumentDigests) ||
          stableStringify(proposal.sourceDocumentDigests) !== stableStringify(
            Array.from(new Set((gap.evidence || []).map((reference) =>
              reference && reference.digest).filter((digest) =>
              typeof digest === 'string' && SHA256.test(digest)))).sort())) {
        throw Object.assign(new Error('proposal does not reconcile exactly to its source gap and evidence'), {
          code: 'roadmap.reconciliation_proposal_source_gap_mismatch',
        });
      }
      if (!trace || typeof trace !== 'object' || Array.isArray(trace) ||
          !SHA256.test(String(trace.traceDigest || ''))) {
        throw Object.assign(new Error('proposal roadmap trace is missing or invalid'), {
          code: 'roadmap.reconciliation_roadmap_trace_invalid',
        });
      }
      const traceBody = { ...trace };
      delete traceBody.traceDigest;
      const validIdList = (values, known) => Array.isArray(values) &&
        new Set(values).size === values.length &&
        values.every((id) => typeof id === 'string' && known.has(id));
      const traceArraysValid = validIdList(trace.subsystemIds, knownSubsystemIds) &&
        validIdList(trace.milestoneIds, knownMilestoneIds) &&
        Array.isArray(trace.dependencyContracts) &&
        Array.isArray(trace.workstreams) &&
        Array.isArray(trace.subsystemDependencyEdges) &&
        Array.isArray(trace.milestoneDependencyEdges) &&
        Array.isArray(trace.sourceRefs) &&
        trace.sourceRefs.every(validCanonicalSourceRef) &&
        trace.dependencyContracts.every((item) => item &&
          trace.subsystemIds.includes(item.subsystemId)) &&
        trace.workstreams.every((item) => item &&
          trace.subsystemIds.includes(item.subsystemId) &&
          (item.source === null || validCanonicalSourceRef(item.source))) &&
        trace.subsystemDependencyEdges.every((edge) => edge &&
          knownSubsystemIds.has(edge.from) && knownSubsystemIds.has(edge.to) &&
          (edge.source === null || validCanonicalSourceRef(edge.source))) &&
        trace.milestoneDependencyEdges.every((edge) => edge &&
          knownMilestoneIds.has(edge.from) && knownMilestoneIds.has(edge.to) &&
          (edge.source === null || validCanonicalSourceRef(edge.source)));
      const hasCanonicalTarget = trace.subsystemIds.length > 0 || trace.milestoneIds.length > 0;
      const expectedTraceStatus = !hasCanonicalTarget
        ? 'NO_EXACT_CANONICAL_ROADMAP_TARGET'
        : trace.workstreams.length || trace.milestoneIds.length
          ? 'EXACT_CANONICAL_ROADMAP_LINK'
          : 'CANONICAL_TARGET_WITHOUT_WORKSTREAM';
      if (hashJson(traceBody) !== trace.traceDigest.toLowerCase() ||
          !traceArraysValid || trace.status !== expectedTraceStatus ||
          trace.inferencePolicy !== 'EXACT_CANONICAL_IDS_ONLY_NO_DESCRIPTIVE_TEXT_EDGE_INFERENCE') {
        throw Object.assign(new Error('proposal roadmap trace does not match the current canonical roadmap identifiers'), {
          code: 'roadmap.reconciliation_roadmap_trace_mismatch',
        });
      }
    }
    const ledgerSnapshot = ledger.snapshot();
    const existing = currentState.reconciliationProposalInbox || [];
    const byKey = new Map(existing.map((item) => [item.proposalDigest, {
      ...item,
      latestInReport: false,
      sourceGapPresentInLatestReport: false,
      reconciliationStatus: item.supersededByProposalDigest
        ? 'SUPERSEDED_BY_NEW_GAP_REVISION'
        : 'ABSENT_FROM_LATEST_REPORT_UNRESOLVED',
    }]));
    let inserted = 0;
    for (const proposal of acceptedProposals) {
      for (const [existingDigest, previousProposal] of byKey) {
        if (previousProposal.sourceGapId === proposal.sourceGapId &&
            previousProposal.sourceGapDigest !== proposal.sourceGapDigest) {
          byKey.set(existingDigest, {
            ...previousProposal,
            latestInReport: false,
            sourceGapPresentInLatestReport: true,
            reconciliationStatus: 'SUPERSEDED_BY_NEW_GAP_REVISION',
            supersededByProposalId: proposal.proposalId,
            supersededByProposalDigest: proposal.proposalDigest.toLowerCase(),
          });
        }
      }
      const key = proposal.proposalDigest.toLowerCase();
      const existingItem = byKey.get(key);
      const nextItem = {
        proposalDigest: key,
        sourceGapDigest: proposal.sourceGapDigest.toLowerCase(),
        reconciliationDigest: report.reconciliationDigest.toLowerCase(),
        specificationVersion: report.specificationVersion,
        sourceSnapshotDigest: hashJson(report.sourceDocuments),
        sourceDocumentDigests: cloneJson(proposal.sourceDocumentDigests || []),
        proposalId: proposal.proposalId,
        sourceGapId: proposal.sourceGapId,
        kind: proposal.kind || null,
        subjectId: proposal.subjectId || null,
        title: proposal.title || null,
        rationale: proposal.rationale || null,
        requiresOwnerOrGovernanceReview: proposal.requiresOwnerOrGovernanceReview === true,
        remediation: cloneJson(proposal.remediation || null),
        roadmapTrace: cloneJson(proposal.roadmapTrace || null),
        sourceRefs: cloneJson(proposal.sourceRefs || []),
        status: 'PROPOSAL_ONLY',
        admissionState: 'NOT_ADMITTED',
        executionState: 'NOT_EXECUTED',
        lifecyclePromotion: false,
        latestInReport: true,
        sourceGapPresentInLatestReport: true,
        reconciliationStatus: 'CURRENT_IN_LATEST_REPORT',
        supersededByProposalId: null,
        supersededByProposalDigest: null,
      };
      if (!existingItem) {
        byKey.set(key, nextItem);
        inserted += 1;
      } else if (existingItem.proposalId !== nextItem.proposalId ||
          existingItem.sourceGapId !== nextItem.sourceGapId ||
          existingItem.sourceGapDigest !== nextItem.sourceGapDigest ||
          existingItem.kind !== nextItem.kind || existingItem.subjectId !== nextItem.subjectId) {
        throw Object.assign(new Error('proposal digest collision across different source gaps'), {
          code: 'roadmap.reconciliation_proposal_digest_collision',
        });
      } else {
        byKey.set(key, { ...existingItem, latestInReport: true,
          sourceGapPresentInLatestReport: true,
          reconciliationStatus: 'CURRENT_IN_LATEST_REPORT',
          supersededByProposalId: null,
          supersededByProposalDigest: null,
          reconciliationDigest: report.reconciliationDigest.toLowerCase(),
          specificationVersion: report.specificationVersion,
          sourceSnapshotDigest: hashJson(report.sourceDocuments),
          sourceDocumentDigests: cloneJson(proposal.sourceDocumentDigests || []) });
      }
    }
    const inbox = Array.from(byKey.values()).sort((a, b) =>
      a.proposalDigest.localeCompare(b.proposalDigest));
    const nextState = { ...currentState, reconciliationProposalInbox: inbox };
    verifySnapshot(specification);
    ledger.writeProjectState(nextState, () => verifySnapshot(specification), ledgerSnapshot.revision);
    current = nextState;
    return {
      status: 'INGESTED_PROPOSAL_ONLY',
      reportDigest: report.reconciliationDigest.toLowerCase(),
      received: acceptedProposals.length,
      inserted,
      total: inbox.length,
      idempotent: inserted === 0,
      admissionState: 'NOT_ADMITTED',
      executionState: 'NOT_EXECUTED',
      lifecyclePromotion: false,
    };
  }

  function task(taskId) {
    return state().objectives.flatMap((item) => item.tasks)
      .find((candidate) => candidate.taskId === taskId) || null;
  }

  async function submitTask(taskId, input = {}) {
    const candidate = task(taskId);
    if (!candidate) throw Object.assign(new Error(`roadmap task not found: ${taskId}`), {
      code: 'roadmap.task_not_found',
    });
    if (candidate.status !== 'planned' && candidate.status !== 'blocked') {
      throw Object.assign(new Error(`roadmap task is not admissible from ${candidate.status}`), {
        code: 'roadmap.task_not_admissible',
      });
    }
    if (!Array.isArray(input.allowedFileScope) || !input.allowedFileScope.length) {
      throw Object.assign(new Error('operator-approved explicit file scope is required'), {
        code: 'roadmap.file_scope_required',
      });
    }
    const deps = candidate.dependencies;
    const architecture = specification.canonicalArchitecture || {};
    const knownFeatureIds = new Set((architecture.features || []).map((feature) => feature.id));
    const knownSubsystemIds = new Set((architecture.subsystems || []).map((item) => item.id));
    const knownMilestoneIds = new Set([
      ...(architecture.milestones || []).map((item) => item.id),
      ...(architecture.roadmapProgramMilestones || []).map((item) => item.id),
    ]);
    const canonicalFeatureIds = input.canonicalFeatureIds || candidate.canonicalFeatureIds || [];
    const canonicalSubsystemIds = input.canonicalSubsystemIds || candidate.canonicalSubsystemIds || [];
    const canonicalMilestoneIds = input.canonicalMilestoneIds || candidate.canonicalMilestoneIds || [];
    if (!Array.isArray(canonicalFeatureIds) || canonicalFeatureIds.some((id) => !knownFeatureIds.has(id)) ||
        !Array.isArray(canonicalSubsystemIds) || canonicalSubsystemIds.some((id) => !knownSubsystemIds.has(id)) ||
        !Array.isArray(canonicalMilestoneIds) || canonicalMilestoneIds.some((id) => !knownMilestoneIds.has(id))) {
      throw Object.assign(new Error('task canonical references must resolve in the imported v1.2.0 specification'), {
        code: 'roadmap.canonical_reference_invalid',
      });
    }
    const unknownDeps = deps.filter((id) => !ledger.get(id));
    if (unknownDeps.length) {
      throw Object.assign(new Error(`documented dependencies must be admitted first: ${unknownDeps.join(', ')}`), {
        code: 'roadmap.dependencies_not_admitted',
      });
    }
    const submitted = orchestrator.admitObjective({
      taskId,
      objective: candidate.objective,
      parentTaskId: candidate.taskId,
      allowedFileScope: input.allowedFileScope,
      acceptanceCriteria: Array.isArray(input.acceptanceCriteria) && input.acceptanceCriteria.length
        ? input.acceptanceCriteria : candidate.acceptanceCriteria,
      dependencies: deps,
      canonicalFeatureIds,
      canonicalSubsystemIds,
      canonicalMilestoneIds,
      canonicalSpecificationVersion: specification.specVersion,
      requiredTests: input.requiredTests || [],
      featureEvidence: input.featureEvidence || [],
      priority: Math.max(0, 1000 - (objectivePriority(state().objectives, taskId) * 10)),
      executionProvider: input.executionProvider,
      executionModel: input.executionModel,
      executionContour: input.executionContour,
      prohibitedOperations: input.prohibitedOperations || [
        'No Legacy changes.',
        'No provider discovery or credential inspection.',
        'No commit, push, deployment, or integration without operator approval.',
      ],
      approved: input.approved === true,
      approvedBy: input.approvedBy,
    });
    refresh();
    return submitted;
  }

  function generateNextTask() {
    const snapshot = state();
    if (!snapshot.importReconciliation ||
        snapshot.importReconciliation.completeSourceSet !== true ||
        !snapshot.specificationVersion) {
      return {
        status: 'BLOCKED',
        reason: 'canonical_plan_source_set_unavailable',
        blockers: ['complete_versioned_canonical_source_set_required'],
        taskId: null,
      };
    }
    if (typeof taskGenerationPolicy !== 'function') {
      return {
        status: 'BLOCKED',
        reason: 'authorized_task_generation_policy_not_configured',
        blockers: ['task_scope_and_admission_authority_required'],
        taskId: null,
      };
    }
    const candidates = snapshot.objectives.flatMap((objective) =>
      objective.tasks.map((task) => ({
        ...task,
        objectiveId: objective.id,
        objectivePriority: objectivePriority(snapshot.objectives, task.taskId),
      })))
      .filter((task) => !ledger.get(task.taskId))
      .sort((a, b) => a.objectivePriority - b.objectivePriority ||
        a.taskId.localeCompare(b.taskId));
    const eligibleCandidates = candidates.filter((task) => task.status === 'planned' &&
      task.blockers.every((blocker) =>
        blocker === 'operator_file_scope_required' ||
        blocker.startsWith('operator_scope')));

    if (!eligibleCandidates.length) {
      return {
        status: 'BLOCKED',
        reason: 'no_unblocked_canonical_task_candidate',
        blockers: candidates.length
          ? Array.from(new Set(candidates.flatMap((task) => task.blockers))).slice(0, 64)
          : ['no_unadmitted_canonical_task_candidate'],
        taskId: null,
      };
    }
    const inventorySnapshot = inventory();
    const authorized = (decision) => Boolean(decision && decision.approved === true &&
      typeof decision.approvedBy === 'string' && decision.approvedBy.trim() &&
      Array.isArray(decision.allowedFileScope) && decision.allowedFileScope.length &&
      Array.isArray(decision.acceptanceCriteria) && decision.acceptanceCriteria.length);
    const admit = (candidate, decision) => {
      if (!authorized(decision)) {
        return tryCandidate(eligibleCandidates.indexOf(candidate) + 1);
      }
      const admitted = submitTask(candidate.taskId, {
        approved: true,
        approvedBy: decision.approvedBy,
        ...(decision.governanceReceipt
          ? { governanceReceipt: decision.governanceReceipt } : {}),
        allowedFileScope: decision.allowedFileScope,
        acceptanceCriteria: decision.acceptanceCriteria,
        requiredTests: decision.requiredTests || [],
        prohibitedOperations: decision.prohibitedOperations,
        canonicalFeatureIds: decision.canonicalFeatureIds || [],
        canonicalSubsystemIds: decision.canonicalSubsystemIds || [],
        canonicalMilestoneIds: decision.canonicalMilestoneIds || [],
        executionProvider: decision.executionProvider,
        executionModel: decision.executionModel,
        executionContour: decision.executionContour,
        featureEvidence: [{
          kind: 'canonical_roadmap_source',
          workstreamId: candidate.objectiveId,
          taskId: candidate.taskId,
          sourceRequirement: candidate.sourceRequirement || null,
          canonicalSpecificationVersion: snapshot.specificationVersion,
          sourceDocuments: snapshot.importReconciliation.sourceDocuments,
          repositoryInventoryDigest: inventorySnapshot.moduleFactsDigest,
        }],
      });
      return admitted && typeof admitted.then === 'function'
        ? admitted.then((task) => ({
          status: 'ADMITTED',
          taskId: candidate.taskId,
          task,
          deduplicationKey: candidate.taskId,
        }))
        : {
          status: 'ADMITTED',
          taskId: candidate.taskId,
          task: admitted,
          deduplicationKey: candidate.taskId,
        };
    };
    const tryCandidate = (index) => {
      if (index >= eligibleCandidates.length) {
        return {
          status: 'BLOCKED',
          reason: 'task_policy_did_not_authorize_admission',
          blockers: ['explicit_approval_scope_and_acceptance_decomposition_required'],
          candidateTaskId: eligibleCandidates[0].taskId,
          taskId: null,
        };
      }
      const candidate = eligibleCandidates[index];
      const policyDecision = taskGenerationPolicy({
        candidate: cloneJson(candidate),
        projectState: cloneJson(snapshot),
        repositoryRoot,
        sourceDocuments: cloneJson(snapshot.importReconciliation.sourceDocuments),
        repositoryInventory: cloneJson(inventorySnapshot),
        canonicalIntegrity: cloneJson(snapshot.canonicalIntegrity),
      });
      if (policyDecision && typeof policyDecision.then === 'function') {
        return policyDecision.then((decision) =>
          authorized(decision) ? admit(candidate, decision) : tryCandidate(index + 1));
      }
      return authorized(policyDecision)
        ? admit(candidate, policyDecision) : tryCandidate(index + 1);
    };
    return tryCandidate(0);
  }

  async function executeTask(taskId, approval) {
    const result = await orchestrator.executeTask(taskId, {
      ...(approval || {}),
      supervisorApproved: Boolean(approval && approval.approved === true),
      operatorId: approval && approval.operatorId,
      ...(approval && approval.executionContour
        ? { executionContour: approval.executionContour } : {}),
    });
    refresh();
    return result;
  }

  async function prepareTask(taskId) {
    const admitted = ledger.get(taskId);
    if (!admitted || !admitted.workflowState || !admitted.workflowState.admissionApproval) {
      throw Object.assign(new Error('persisted operator admission approval is required before preparation'), {
        code: 'roadmap.admission_approval_required',
      });
    }
    const result = await orchestrator.prepareTask(taskId);
    refresh();
    return result;
  }

  function approveIntegration(taskId, approval) {
    const result = orchestrator.approveIntegration(taskId, approval);
    refresh();
    return result;
  }

  function integrate(taskId) {
    const result = orchestrator.integrate(taskId);
    refresh();
    return result;
  }

  async function resumeEligible() {
    refresh();
    return {
      prepared: [],
      ready: orchestrator.listReadyTasks(),
      recovery: orchestrator.recoveryStatus(),
      automaticPreparationPerformed: false,
    };
  }

  async function step(input = {}) {
    await resumeEligible();
    const currentState = refresh();
    const taskGeneration = input.generateTask === false
      ? { status: 'SKIPPED', reason: 'task_generation_disabled_for_cycle', taskId: null }
      : await generateNextTask();
    if (!input.executionApproval) {
      return {
        state: refresh(),
        nextEligibleTasks: orchestrator.listReadyTasks(),
        executed: false,
        reason: 'per-task operator execution approval is required',
        taskGeneration,
      };
    }
    const selected = input.taskId
      ? orchestrator.getTask(input.taskId)
      : orchestrator.listReadyTasks()[0];
    if (!selected) return {
      state: refresh(), nextEligibleTasks: [], executed: false, reason: 'no ready task',
      taskGeneration,
    };
    const result = await executeTask(selected.taskId, input.executionApproval);
    return { state: refresh(), result, executed: true, taskGeneration };
  }

  function blockers() {
    return state().blockers;
  }

  function writeStatusDocuments() {
    const snapshot = refresh();
    const content = [
      '## Engineering control-plane snapshot',
      '',
      `Roadmap version: \`${snapshot.roadmapVersion}\``,
      '',
      'Generated from canonical vNext documents and persistent ledger evidence. A task is completed only after verified tests, accepted independent review, and an APPLIED integration manifest.',
      '',
      '| Workstream | Documented baseline | Verified task progress | State |',
      '| --- | --- | ---: | --- |',
      ...snapshot.objectives.map((objective) =>
        `| ${safeCell(objective.title)} | ${safeCell(objective.documentedStatus)} | ${objective.verifiedCompletedTasks}/${objective.totalExecutableTaskCandidates} | ${objective.state} |`),
      '',
      `Canonical Master Task source: ${snapshot.missingCanonicalSources.length ? 'NOT FOUND; see missingCanonicalSources' : 'present'}.`,
      '',
      `Recovery-required tasks: ${snapshot.blockers.filter((item) => item.reason === 'worker_uncertainty_fence').length}.`,
    ].join('\n');
    const outputs = [];
    for (const relative of ['docs/PROJECT_TIMELINE.md', 'docs/IMPLEMENTATION_STATUS.md']) {
      const filename = path.join(repositoryRoot, relative);
      const stat = fs.lstatSync(filename);
      if (!stat.isFile() || stat.isSymbolicLink()) throw new Error(`status document is unsafe: ${relative}`);
      const original = fs.readFileSync(filename, 'utf8');
      const start = original.indexOf(BEGIN);
      const finish = original.indexOf(END);
      if ((start >= 0) !== (finish >= 0) || (start >= 0 && finish < start)) {
        throw new Error(`status document generated section is malformed: ${relative}`);
      }
      const managed = `${BEGIN}\n${content}\n${END}`;
      const next = start < 0
        ? `${original.trimEnd()}\n\n${managed}\n`
        : `${original.slice(0, start)}${managed}${original.slice(finish + END.length)}`;
      const temp = `${filename}.${process.pid}.${crypto.randomBytes(6).toString('hex')}.tmp`;
      let fd;
      try {
        fd = fs.openSync(temp, 'wx', 0o600);
        fs.writeFileSync(fd, next);
        fs.fsyncSync(fd);
        fs.closeSync(fd);
        fd = undefined;
        fs.renameSync(temp, filename);
      } catch (error) {
        if (fd !== undefined) try { fs.closeSync(fd); } catch (_) {}
        try { fs.unlinkSync(temp); } catch (_) {}
        throw error;
      }
      outputs.push(relative);
    }
    return { updated: outputs, roadmapVersion: snapshot.roadmapVersion };
  }

  function validateFeatureLifecycle(featureId, targetState, evidence = {}) {
    const snapshot = state();
    const feature = snapshot.canonicalArchitecture.features.find((item) => item.id === featureId);
    if (!feature) {
      return { ok: false, code: 'lifecycle.feature_unknown', reasons: ['lifecycle.feature_unknown'] };
    }
    const currentState = snapshot.featureReconciliation.find((item) => item.featureId === featureId);
    const from = currentState?.validatedLifecycleState === 'NOT_ESTABLISHED'
      ? 'SPECIFIED' : currentState?.validatedLifecycleState;
    const target = upper(targetState);
    const transition = validateLifecycleTransition(from, target, evidence);
    if (!transition.ok || transition.idempotent) return transition;
    const targetRank = LIFECYCLE_RANK[target];
    if (targetRank === undefined || targetRank < 1) return transition;
    const failures = [];
    const specReference = evidence.specificationReference || evidence.specRef || null;
    if (!specificationReferenceIsExact(specReference, feature)) {
      failures.push('specification.reference_not_feature_level');
    }
    const specDigest = evidence.specificationDigest || evidence.specDigest || null;
    const currentSpecDigest = snapshot.sourceDocuments?.['docs/SUBSYSTEM_SPECIFICATIONS.md'] || null;
    if (!validSha(specDigest) || !currentSpecDigest ||
        specDigest.toLowerCase() !== currentSpecDigest) {
      failures.push('specification.digest_mismatch');
    }
    const specVersion = evidence.specificationVersion || evidence.canonicalSpecificationVersion || null;
    if (specVersion && specVersion !== snapshot.specificationVersion) {
      failures.push('specification.version_stale');
    }
    if (targetRank >= 2) {
      const artifactPath = typeof evidence.artifactPath === 'string' ? evidence.artifactPath.trim() : '';
      const artifactDigest = validSha(evidence.artifactDigest)
        ? evidence.artifactDigest.toLowerCase() : null;
      if (artifactPath && artifactDigest) {
        try {
          const actual = analyzer.artifactDigest(artifactPath);
          if (actual.digest !== artifactDigest) failures.push('artifact.digest_mismatch');
        } catch (_) {
          failures.push('artifact.missing');
        }
      }
    }
    if (failures.length) {
      return {
        ok: false, code: failures[0], from: transition.from, to: transition.to,
        reasons: Array.from(new Set(failures)),
      };
    }
    return transition;
  }

  refresh();

  return Object.freeze({
    refresh,
    state,
    listReconciliationProposals,
    ingestReconciliationProposals,
    task,
      submitTask,
      generateNextTask,
    prepareTask,
    executeTask,
    approveIntegration,
    integrate,
    resumeEligible,
    step,
    blockers,
    writeStatusDocuments,
    validateFeatureLifecycle,
  });
}

function safeCell(value) {
  return String(value || '').replace(/\|/g, '\\|').replace(/\r?\n/g, ' ');
}

module.exports = {
  createRoadmapEngine,
  taskStatus,
  CANONICAL_LIFECYCLE,
  LIFECYCLE_TRANSITIONS,
  LIFECYCLE_DECISION_STATES,
  validateLifecycleTransition,
  lifecycleEvidenceIssues,
  artifactDigestForChanges,
};

'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const REQUIRED_CRITERIA = Object.freeze([
  'trusted_kernel_provenance',
  'durable_ingress_acceptance_and_acknowledgement',
  'ordered_idempotent_restart_recovery',
  'shutdown_pending_work_fencing',
  'kernel_journal_and_event_integrity',
  'coordinated_backup_and_restore_consistency',
  'retention_gap_recovery_policy',
  'writer_and_lock_recovery_safety',
  'root_supervisor_api_lifecycle_evidence',
  'independent_gate_review',
]);
const EXPECTED_EVIDENCE = Object.freeze({
  trusted_kernel_provenance: [
    'civilization/kernelEventAdapter.js',
    'civilization/compositionRoot.js',
    'tests/phase7-3-subsystem-ingress.js',
  ],
  durable_ingress_acceptance_and_acknowledgement: [
    'civilization/ingress/subsystemIngress.js',
    'persistence/persistence.js',
    'tests/phase7-3-subsystem-ingress.js',
  ],
  ordered_idempotent_restart_recovery: [
    'civilization/kernelEventAdapter.js',
    'civilization/ingress/subsystemIngress.js',
    'kernel/recovery.js',
    'tests/phase7-3-subsystem-ingress.js',
  ],
  shutdown_pending_work_fencing: [
    'events/civilizationEventBus.js',
    'civilization/ingress/subsystemIngress.js',
    'civilization/compositionRoot.js',
    'tests/phase7-3-subsystem-ingress.js',
  ],
  kernel_journal_and_event_integrity: [
    'persistence/persistence.js',
    'kernel/recovery.js',
    'tests/phase7-3-subsystem-ingress.js',
  ],
  coordinated_backup_and_restore_consistency: [
    'runtime/backupManager.js',
    'persistence/persistence.js',
    'tests/phase7-3-subsystem-ingress.js',
  ],
  retention_gap_recovery_policy: [
    'civilization/kernelEventAdapter.js',
    'civilization/compositionRoot.js',
    'docs/STORAGE_AND_RECOVERY.md',
    'tests/phase7-3-subsystem-ingress.js',
  ],
  writer_and_lock_recovery_safety: [
    'scripts/recover-ingress-lock.js',
    'civilization/ingress/subsystemIngress.js',
    'persistence/persistence.js',
    'tests/phase7-3-subsystem-ingress.js',
  ],
  root_supervisor_api_lifecycle_evidence: [
    'civilization/compositionRoot.js',
    'runtime/supervisor.js',
    'api/server.js',
    'tests/phase7-4-root-runtime.js',
  ],
  independent_gate_review: [
    'docs/IMPLEMENTATION_STATUS.md',
    'docs/PHASE_7_3_R_ACCEPTANCE.md',
  ],
});
for (const paths of Object.values(EXPECTED_EVIDENCE)) Object.freeze(paths);

function sha256(bytes) {
  return crypto.createHash('sha256').update(bytes).digest('hex');
}

function evaluatePhase73Gate(options = {}) {
  const root = options.repositoryRoot;
  const supplied = options.evidence && typeof options.evidence === 'object'
    ? options.evidence : {};
  const verifier = options.verifyEvidence;
  const implemented = options.implementationStatus || 'partial';
  const verification = options.verificationStatus || 'bounded_or_unavailable';
  const criteria = REQUIRED_CRITERIA.map((criterionId) => {
    const record = supplied[criterionId];
    const errors = [];
    if (!record || record.status !== 'satisfied') {
      errors.push('required evidence record is absent or not satisfied');
    }
    const references = record && Array.isArray(record.references) ? record.references : [];
    if (!references.length) errors.push('at least one evidence reference is required');
    const expectedPaths = EXPECTED_EVIDENCE[criterionId] || [];
    const suppliedPaths = new Set(references.map((reference) =>
      reference && typeof reference.path === 'string' ? reference.path : null).filter(Boolean));
    for (const expectedPath of expectedPaths) {
      if (!suppliedPaths.has(expectedPath)) {
        errors.push(`required criterion evidence is missing: ${expectedPath}`);
      }
    }
    if (typeof root !== 'string' || !path.isAbsolute(root)) {
      errors.push('canonical repository root is unavailable');
    } else if (typeof verifier !== 'function') {
      errors.push('trusted evidence verifier is unavailable');
    } else {
      for (const reference of references) {
        const validation = validateReference(root, reference, verifier, criterionId, record);
        if (!validation.ok) errors.push(validation.reason);
      }
    }
    if (criterionId === 'independent_gate_review' && record) {
      if (typeof record.implementerId !== 'string' || !record.implementerId.trim() ||
          typeof record.reviewerId !== 'string' || !record.reviewerId.trim() ||
          record.reviewerId === record.implementerId) {
        errors.push('reviewer must be identified and distinct from the implementer');
      }
      if (record.decision !== 'accept') errors.push('independent reviewer has not accepted the gate');
    }
    return {
      criterionId,
      status: errors.length ? 'unresolved' : 'satisfied',
      expectedEvidence: EXPECTED_EVIDENCE[criterionId],
      evidence: references.map((reference) => ({
        path: reference && reference.path || null,
        sha256: reference && reference.sha256 || null,
        kind: reference && reference.kind || null,
      })),
      reasons: errors,
    };
  });
  const blockers = criteria.filter((criterion) => criterion.status !== 'satisfied')
    .map((criterion) => ({
      criterionId: criterion.criterionId,
      reasons: criterion.reasons,
    }));
  const prerequisiteBlockers = [];
  if (implemented !== 'complete') {
    prerequisiteBlockers.push('implementation status is not complete');
  }
  if (verification !== 'independently_verified') {
    prerequisiteBlockers.push('verification status is not independently verified');
  }
  if (prerequisiteBlockers.length) {
    blockers.push({
      criterionId: 'gate_level_implementation_and_verification',
      reasons: prerequisiteBlockers,
    });
  }
  const acceptedDecision = blockers.length ? 'NO_GO' : 'PASS';
  const decisionAt = options.evaluatedAt || new Date().toISOString();
  const record = {
    schemaVersion: 1,
    gate: 'Phase 7.3-R',
    decision: acceptedDecision,
    implementationStatus: implemented,
    verificationStatus: verification,
    acceptanceStatus: acceptedDecision === 'PASS' ? 'accepted' : 'not_accepted',
    autonomousExecutionAuthorized: false,
    criteria,
    blockers,
    decisionAt,
  };
  record.decisionId = sha256(Buffer.from(JSON.stringify({
    gate: record.gate,
    decision: record.decision,
    implementationStatus: record.implementationStatus,
    verificationStatus: record.verificationStatus,
    acceptanceStatus: record.acceptanceStatus,
    criteria: record.criteria,
    blockers: record.blockers,
  }), 'utf8'));
  return Object.freeze(record);
}

function validateReference(root, reference, verifier, criterionId, record) {
  if (!reference || typeof reference.path !== 'string' ||
      typeof reference.sha256 !== 'string' || !/^[a-f0-9]{64}$/.test(reference.sha256) ||
      typeof reference.kind !== 'string' || !reference.kind) {
    return { ok: false, reason: 'evidence reference path, kind, or digest is invalid' };
  }
  let canonicalRoot;
  let absolute;
  try {
    canonicalRoot = fs.realpathSync(root);
    absolute = path.resolve(canonicalRoot, reference.path);
  } catch (error) {
    return { ok: false, reason: `repository root is unavailable: ${error.code || error.message}` };
  }
  if (absolute !== canonicalRoot && !absolute.startsWith(`${canonicalRoot}${path.sep}`)) {
    return { ok: false, reason: 'evidence reference escapes repository root' };
  }
  let bytes;
  try {
    const stat = fs.lstatSync(absolute);
    if (!stat.isFile() || stat.isSymbolicLink()) {
      return { ok: false, reason: 'evidence reference is not a regular non-symlink file' };
    }
    const canonicalFile = fs.realpathSync(absolute);
    if (canonicalFile !== canonicalRoot &&
        !canonicalFile.startsWith(`${canonicalRoot}${path.sep}`)) {
      return { ok: false, reason: 'evidence reference resolves outside repository root' };
    }
    bytes = fs.readFileSync(absolute);
  } catch (error) {
    return { ok: false, reason: `evidence reference is unavailable: ${error.code || error.message}` };
  }
  if (sha256(bytes) !== reference.sha256) {
    return { ok: false, reason: 'evidence reference digest does not match current bytes' };
  }
  try {
    if (verifier({
      criterionId,
      reference: { ...reference },
      reviewerId: record && record.reviewerId || null,
      implementerId: record && record.implementerId || null,
      bytes,
    }) !== true) {
      return { ok: false, reason: 'trusted evidence verifier did not validate the reference' };
    }
  } catch (_) {
    return { ok: false, reason: 'trusted evidence verifier failed closed' };
  }
  return { ok: true };
}

module.exports = { REQUIRED_CRITERIA, EXPECTED_EVIDENCE, evaluatePhase73Gate };

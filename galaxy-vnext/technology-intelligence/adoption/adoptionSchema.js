'use strict';

const crypto = require('crypto');
const path = require('path');

const ADOPTION_STATUSES = Object.freeze([
  'proposed',
  'policy_check',
  'awaiting_approval',
  'approved',
  'rejected',
  'staging',
  'applying',
  'verification',
  'canary',
  'completed',
  'failed',
  'rollback_pending',
  'rolled_back',
  'verification_incomplete',
  'blocked',
]);

const ALLOWED_ADOPTION_TRANSITIONS = Object.freeze({
  proposed: Object.freeze(['policy_check', 'rejected', 'blocked']),
  policy_check: Object.freeze(['awaiting_approval', 'rejected', 'blocked']),
  awaiting_approval: Object.freeze(['approved', 'rejected', 'blocked']),
  approved: Object.freeze(['staging', 'rejected', 'blocked']),
  rejected: Object.freeze(['awaiting_approval']),
  staging: Object.freeze(['applying', 'failed', 'rollback_pending']),
  applying: Object.freeze(['verification', 'failed', 'rollback_pending']),
  verification: Object.freeze(['canary', 'completed', 'verification_incomplete', 'failed', 'rollback_pending']),
  canary: Object.freeze(['completed', 'failed', 'rollback_pending']),
  completed: Object.freeze([]), // Cannot re-apply without a new approval cycle / new adoption
  failed: Object.freeze(['rollback_pending', 'rolled_back']),
  rollback_pending: Object.freeze(['rolled_back', 'failed']),
  rolled_back: Object.freeze([]),
  verification_incomplete: Object.freeze(['rollback_pending', 'completed', 'failed']),
  blocked: Object.freeze(['policy_check', 'rejected']),
});

function canTransitionAdoptionStatus(from, to) {
  const allowed = ALLOWED_ADOPTION_TRANSITIONS[from];
  return Array.isArray(allowed) && allowed.includes(to);
}

function sha256Text(text) {
  return crypto.createHash('sha256').update(String(text || ''), 'utf8').digest('hex');
}

function computeProposalContentHash(proposalId, version, filesManifest = [], filePatches = [], workspaceRoot = null) {
  const canonical = JSON.stringify({
    proposalId,
    version,
    workspaceRoot: typeof workspaceRoot === 'string' && workspaceRoot
      ? path.resolve(workspaceRoot) : null,
    files: [...filesManifest].sort(),
    patches: [...filePatches]
      .map(p => ({ path: p.path, contentHash: sha256Text(p.content || ''), expectedBaseHash: p.expectedBaseHash || null }))
      .sort((a, b) => a.path.localeCompare(b.path)),
  });
  return sha256Text(canonical);
}

function validateAdoptionRecord(rec) {
  const errors = [];
  if (!rec || typeof rec !== 'object') return { valid: false, errors: ['adoption_must_be_object'] };
  if (typeof rec.adoptionId !== 'string' || !rec.adoptionId.trim()) errors.push('invalid_adoption_id');
  if (typeof rec.proposalId !== 'string' || !rec.proposalId.trim()) errors.push('invalid_proposal_id');
  if (!ADOPTION_STATUSES.includes(rec.status)) errors.push('invalid_status');
  if (!Array.isArray(rec.filesManifest)) errors.push('missing_files_manifest');
  if (typeof rec.contentHash !== 'string' || !rec.contentHash) errors.push('missing_content_hash');
  if (!Array.isArray(rec.history)) errors.push('missing_history');
  return { valid: errors.length === 0, errors };
}

module.exports = {
  ADOPTION_STATUSES,
  ALLOWED_ADOPTION_TRANSITIONS,
  canTransitionAdoptionStatus,
  sha256Text,
  computeProposalContentHash,
  validateAdoptionRecord,
};

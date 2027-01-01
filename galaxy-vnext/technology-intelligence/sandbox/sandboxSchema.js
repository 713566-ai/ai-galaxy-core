'use strict';

const SANDBOX_STATUSES = Object.freeze([
  'proposed',
  'planning',
  'validation_pending',
  'validation_passed',
  'validation_failed',
  'simulated',
  'awaiting_approval',
  'approved',
  'rejected',
  'archived',
]);

const ALLOWED_STATUS_TRANSITIONS = Object.freeze({
  proposed: Object.freeze(['planning', 'rejected', 'archived']),
  planning: Object.freeze(['validation_pending', 'rejected', 'archived']),
  validation_pending: Object.freeze(['validation_passed', 'validation_failed', 'rejected', 'archived']),
  validation_passed: Object.freeze(['simulated', 'awaiting_approval', 'rejected', 'archived']),
  validation_failed: Object.freeze(['planning', 'rejected', 'archived']),
  simulated: Object.freeze(['awaiting_approval', 'rejected', 'archived']),
  awaiting_approval: Object.freeze(['approved', 'rejected', 'archived']),
  approved: Object.freeze(['archived']),
  rejected: Object.freeze(['archived']),
  archived: Object.freeze([]),
});

const PROTECTED_AREAS = Object.freeze([
  'kernel/kernel.js',
  'domain/worldState.js',
  'persistence/',
  'wal',
  'snapshots',
  'recovery',
  'c1-c20',
]);

function canTransitionStatus(fromStatus, toStatus) {
  const allowed = ALLOWED_STATUS_TRANSITIONS[fromStatus];
  return Array.isArray(allowed) && allowed.includes(toStatus);
}

function validateProposal(proposal) {
  const errors = [];
  if (!proposal || typeof proposal !== 'object') {
    return { valid: false, errors: ['proposal_must_be_object'] };
  }
  if (typeof proposal.id !== 'string' || !proposal.id.trim()) errors.push('invalid_id');
  if (typeof proposal.knowledgeId !== 'string' || !proposal.knowledgeId.trim()) errors.push('invalid_knowledge_id');
  if (typeof proposal.technologyName !== 'string' || !proposal.technologyName.trim()) errors.push('invalid_technology_name');
  if (typeof proposal.targetSubsystem !== 'string' || !proposal.targetSubsystem.trim()) errors.push('invalid_target_subsystem');
  if (!SANDBOX_STATUSES.includes(proposal.status)) errors.push('invalid_status');
  if (!Array.isArray(proposal.statusHistory)) errors.push('missing_status_history');
  if (!proposal.provenance || typeof proposal.provenance !== 'object') errors.push('missing_provenance');
  if (typeof proposal.createdAt !== 'string' || typeof proposal.updatedAt !== 'string') errors.push('missing_timestamps');
  return { valid: errors.length === 0, errors };
}

module.exports = {
  SANDBOX_STATUSES,
  ALLOWED_STATUS_TRANSITIONS,
  PROTECTED_AREAS,
  canTransitionStatus,
  validateProposal,
};

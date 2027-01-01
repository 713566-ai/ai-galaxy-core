'use strict';

const ENGINEERING_TASK_STATUSES = Object.freeze([
  'open',
  'assigned',
  'in_analysis',
  'planned',
  'proposed',
  'completed',
  'blocked',
  'rejected',
]);

const CHANGE_PROPOSAL_STATUSES = Object.freeze([
  'draft',
  'reviewed',
  'awaiting_approval',
  'rejected',
  'archived',
]);

const OPPORTUNITY_AREAS = Object.freeze([
  'performance',
  'agent_autonomy',
  'memory',
  'civilization_economy',
  'simulation',
  'networking',
  'distributed_systems',
  'security',
  'developer_tooling',
  'android_termux_resources',
]);

function validateEngineeringTask(task) {
  const errors = [];
  if (!task || typeof task !== 'object') return { valid: false, errors: ['task_must_be_object'] };
  if (typeof task.taskId !== 'string' || !task.taskId.trim()) errors.push('invalid_task_id');
  if (typeof task.knowledgeId !== 'string' || !task.knowledgeId.trim()) errors.push('invalid_knowledge_id');
  if (typeof task.goal !== 'string' || !task.goal.trim()) errors.push('invalid_goal');
  if (typeof task.targetSubsystem !== 'string' || !task.targetSubsystem.trim()) errors.push('invalid_target_subsystem');
  if (!ENGINEERING_TASK_STATUSES.includes(task.status)) errors.push('invalid_status');
  if (!task.provenance || typeof task.provenance !== 'object') errors.push('missing_provenance');
  if (!Array.isArray(task.history)) errors.push('missing_history');
  return { valid: errors.length === 0, errors };
}

function validateChangeProposal(proposal) {
  const errors = [];
  if (!proposal || typeof proposal !== 'object') return { valid: false, errors: ['proposal_must_be_object'] };
  if (typeof proposal.proposalId !== 'string' || !proposal.proposalId.trim()) errors.push('invalid_proposal_id');
  if (typeof proposal.engineeringTaskId !== 'string' || !proposal.engineeringTaskId.trim()) errors.push('invalid_task_id');
  if (!Array.isArray(proposal.affectedFiles)) errors.push('missing_affected_files');
  if (!Array.isArray(proposal.proposedChanges)) errors.push('missing_proposed_changes');
  if (!CHANGE_PROPOSAL_STATUSES.includes(proposal.status)) errors.push('invalid_status');
  if (proposal.autoApplyAllowed !== false) errors.push('auto_apply_must_be_false');
  if (!Array.isArray(proposal.history)) errors.push('missing_history');
  return { valid: errors.length === 0, errors };
}

module.exports = {
  ENGINEERING_TASK_STATUSES,
  CHANGE_PROPOSAL_STATUSES,
  OPPORTUNITY_AREAS,
  validateEngineeringTask,
  validateChangeProposal,
};

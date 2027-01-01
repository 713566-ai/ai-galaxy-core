'use strict';

const { err } = require('../../../../kernel/errors');

const TASK_STATUSES = Object.freeze([
  'pending',
  'assigned',
  'in_progress',
  'completed',
  'failed',
  'blocked',
]);

const VERIFICATION_STATUSES = Object.freeze([
  'unverified',
  'passed',
  'failed',
  'adapter_unavailable',
]);

const BUILD_STATUSES = Object.freeze([
  'proposed',
  'specified',
  'planned',
  'building',
  'testing',
  'quality_review',
  'ready_for_release',
  'blocked',
  'failed',
  'paused',
]);

function validateEngineeringTask(task) {
  if (!task || typeof task !== 'object') throw err('schema.invalid', 'engineering task must be an object');
  for (const f of ['taskId', 'productId', 'title', 'description']) {
    if (typeof task[f] !== 'string' || !task[f].trim()) {
      throw err('schema.invalid', `task.${f} is required`);
    }
  }
  if (!Array.isArray(task.dependencies) || !Array.isArray(task.acceptanceCriteria) || !Array.isArray(task.requiredCapabilities)) {
    throw err('schema.invalid', 'task dependencies, acceptanceCriteria, requiredCapabilities must be arrays');
  }
  if (!TASK_STATUSES.includes(task.status)) {
    throw err('schema.invalid', `invalid task status: ${task.status}`);
  }
  if (!VERIFICATION_STATUSES.includes(task.verificationStatus)) {
    throw err('schema.invalid', `invalid task verificationStatus: ${task.verificationStatus}`);
  }
  return task;
}

function validateBuild(build) {
  if (!build || typeof build !== 'object') throw err('schema.invalid', 'build must be an object');
  if (typeof build.buildId !== 'string' || !build.buildId.trim()) {
    throw err('schema.invalid', 'build.buildId is required');
  }
  if (typeof build.productId !== 'string' || !build.productId.trim()) {
    throw err('schema.invalid', 'build.productId is required');
  }
  if (!BUILD_STATUSES.includes(build.status)) {
    throw err('schema.invalid', `invalid build status: ${build.status}`);
  }
  return build;
}

module.exports = {
  TASK_STATUSES,
  VERIFICATION_STATUSES,
  BUILD_STATUSES,
  validateEngineeringTask,
  validateBuild,
};

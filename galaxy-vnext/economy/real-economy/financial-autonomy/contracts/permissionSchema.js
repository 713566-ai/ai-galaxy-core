'use strict';

const { err } = require('../../../../kernel/errors');

const PERMISSION_LEVELS = Object.freeze([
  'OBSERVE',
  'PLAN',
  'PROPOSE',
  'APPROVE_LOCAL',
  'EXECUTE_LOCAL',
  'EXTERNAL_EXECUTION',
]);

function levelIndex(level) {
  return PERMISSION_LEVELS.indexOf(level);
}

function validatePermissionGrant(grant) {
  if (!grant || typeof grant !== 'object') throw err('schema.invalid', 'permission grant must be an object');
  if (typeof grant.grantId !== 'string' || !grant.grantId.trim()) throw err('schema.invalid', 'grant.grantId is required');
  if (!PERMISSION_LEVELS.includes(grant.maxLevel)) throw err('schema.invalid', `invalid permission level: ${grant.maxLevel}`);
  return grant;
}

module.exports = {
  PERMISSION_LEVELS,
  levelIndex,
  validatePermissionGrant,
};

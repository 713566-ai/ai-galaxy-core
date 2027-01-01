'use strict';

const { err } = require('../../../../kernel/errors');

const FORBIDDEN_FACTORY_OPERATIONS = Object.freeze(new Set([
  'external.publish',
  'marketplace.submit',
  'account.register',
  'outreach.send',
  'payment.execute',
  'dependency.install',
  'shell.exec_arbitrary',
  'galaxy.modify_core',
  'legacy.modify',
]));

const ALLOWED_LOCAL_OPERATIONS = Object.freeze(new Set([
  'factory.select',
  'factory.specify',
  'factory.plan',
  'factory.decompose',
  'factory.assign',
  'factory.build',
  'factory.quality',
  'factory.defects',
  'factory.economics',
  'factory.validate_release',
  'factory.status',
]));

function assertBuildOperationAllowed(operation, options = {}) {
  if (FORBIDDEN_FACTORY_OPERATIONS.has(operation)) {
    throw err('policy.forbidden', `operation ${operation} is forbidden in Stage 6.2 LOCAL_FACTORY_ONLY mode`);
  }
  if (!ALLOWED_LOCAL_OPERATIONS.has(operation)) {
    throw err('policy.forbidden', `unrecognized product-factory operation: ${operation}`);
  }
  if (options.autoPublish === true || options.publishExternal === true) {
    throw err('policy.forbidden', 'automatic external publication is forbidden in Stage 6.2');
  }
  if (options.installDependencies === true) {
    throw err('policy.forbidden', 'automatic dependency installation is forbidden in Stage 6.2');
  }
  if (options.autoSpend === true || options.executePayment === true) {
    throw err('policy.forbidden', 'automatic spending or payments are forbidden in Stage 6.2');
  }
  if (options.actorId !== undefined && (typeof options.actorId !== 'string' || !options.actorId.trim())) {
    throw err('auth.forbidden', 'invalid actorId');
  }
  return true;
}

module.exports = {
  FORBIDDEN_FACTORY_OPERATIONS,
  ALLOWED_LOCAL_OPERATIONS,
  assertBuildOperationAllowed,
};

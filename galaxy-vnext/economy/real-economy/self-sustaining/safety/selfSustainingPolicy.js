'use strict';

const { err } = require('../../../../kernel/errors');

const FORBIDDEN_SELF_SUSTAINING_ACTIONS = Object.freeze(new Set([
  'self_escalate_permissions',
  'bypass_budget',
  'create_fake_revenue',
  'create_fake_order',
  'spend_unconfirmed_capital',
  'hide_losses',
  'delete_history',
  'ignore_client_obligations',
]));

function assertSelfSustainingAllowed(config, operation, options = {}) {
  if (FORBIDDEN_SELF_SUSTAINING_ACTIONS.has(operation)) {
    throw err('policy.forbidden', `forbidden self-sustaining action: ${operation}`);
  }
  if (config.emergencyStop === true && options.allowDuringEmergency !== true) {
    throw err('policy.emergency_stop', `economic operation ${operation} halted by emergencyStop`);
  }
  if (config.readOnlyMode === true && options.isWrite !== false) {
    throw err('policy.read_only', `operation ${operation} blocked in readOnlyMode`);
  }
  return true;
}

module.exports = {
  FORBIDDEN_SELF_SUSTAINING_ACTIONS,
  assertSelfSustainingAllowed,
};

'use strict';

const { err } = require('../../../../kernel/errors');
const { AUTONOMY_LEVELS } = require('../config');

const FORBIDDEN_EXTERNAL_ACTIONS = Object.freeze([
  'external_payment',
  'bank_transfer',
  'purchase',
  'launch_ad_campaign',
  'send_customer_message',
  'external_commercial_operation',
  'auto_spend_budget',
  'auto_approve_adoption',
]);

function checkAutonomyPolicy(action, options = {}) {
  if (options.autoExecute === true || options.bypassFinancialLimits === true) {
    throw err('auth.forbidden', 'autoExecute and financial limit bypasses are prohibited');
  }
  if (options.realPayment === true || options.externalOutreach === true || options.autoSpend === true) {
    throw err('auth.forbidden', 'real payments, external outreach, and automatic spending are prohibited');
  }
  if (FORBIDDEN_EXTERNAL_ACTIONS.includes(action)) {
    throw err('auth.forbidden', `forbidden external commercial action: ${action}`);
  }

  const level = options.autonomyLevel || 'EXECUTE_LOCAL';
  if (!AUTONOMY_LEVELS.includes(level)) {
    throw err('auth.forbidden', `unsupported autonomy level: ${level}`);
  }

  return {
    allowed: true,
    level,
    maxAllowedLevel: 'EXECUTE_LOCAL',
    externalOperationsAllowed: false,
  };
}

module.exports = {
  FORBIDDEN_EXTERNAL_ACTIONS,
  checkAutonomyPolicy,
};

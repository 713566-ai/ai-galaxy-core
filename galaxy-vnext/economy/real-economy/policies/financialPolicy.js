'use strict';

const { REAL_ECONOMY_MODE } = require('../config');

const ALLOWED_LOCAL_OPERATIONS = Object.freeze([
  'project.create',
  'project.update',
  'project.transition',
  'project.read',
  'budget.create',
  'budget.allocate',
  'budget.reserve',
  'budget.release',
  'budget.read',
  'ledger.record_revenue',
  'ledger.record_expense',
  'ledger.record_refund',
  'ledger.record_adjustment',
  'ledger.confirm_local',
  'ledger.read',
  'report.read',
  'economy.status',
]);

const FORBIDDEN_EXTERNAL_OPERATIONS = Object.freeze([
  'payment.send',
  'payment.charge',
  'bank.transfer',
  'purchase.execute',
  'subscription.create',
  'budget.auto_spend',
  'account.manage_real',
  'obligation.create',
  'provider.connect',
  'crypto.send',
]);

function isOperationAllowedInMode(operation, mode = REAL_ECONOMY_MODE) {
  if (mode !== REAL_ECONOMY_MODE) return false;
  return ALLOWED_LOCAL_OPERATIONS.includes(operation);
}

module.exports = {
  ALLOWED_LOCAL_OPERATIONS,
  FORBIDDEN_EXTERNAL_OPERATIONS,
  isOperationAllowedInMode,
};

'use strict';

const { err } = require('../../../kernel/errors');
const { REAL_ECONOMY_MODE } = require('../config');
const { isOperationAllowedInMode, FORBIDDEN_EXTERNAL_OPERATIONS } = require('./financialPolicy');

function assertOperationAllowed(operation, context = {}) {
  const mode = REAL_ECONOMY_MODE;

  if (context.autoSpend === true || context.realPayment === true || context.externalProvider) {
    throw err(
      'auth.forbidden',
      'real payments, external providers, and automatic budget spending are prohibited in Stage 6.0',
      { mode, operation }
    );
  }

  if (FORBIDDEN_EXTERNAL_OPERATIONS.includes(operation)) {
    throw err(
      'auth.forbidden',
      `operation "${operation}" is explicitly forbidden in ${mode} mode`,
      { mode, operation }
    );
  }

  if (!isOperationAllowedInMode(operation, mode)) {
    throw err(
      'auth.forbidden',
      `operation "${operation}" denied by default in ${mode} mode`,
      { mode, operation }
    );
  }

  if (context.evidenceStatus === 'externally_verified') {
    throw err(
      'auth.forbidden',
      'evidenceStatus "externally_verified" cannot be assigned automatically in Stage 6.0',
      { mode, operation }
    );
  }

  return { allowed: true, mode, operation };
}

module.exports = { assertOperationAllowed };

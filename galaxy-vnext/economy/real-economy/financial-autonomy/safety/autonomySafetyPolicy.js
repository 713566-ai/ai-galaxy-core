'use strict';

const { err } = require('../../../../kernel/errors');

const SECRET_KEY_PATTERNS = [/password/i, /secret/i, /private_?key/i, /api_?token/i, /auth_?token/i];

function assertNoSecretsInPayload(obj) {
  if (!obj || typeof obj !== 'object') return;
  for (const k of Object.keys(obj)) {
    if (SECRET_KEY_PATTERNS.some(p => p.test(k)) && obj[k]) {
      throw err('security.secret_forbidden', `storing secret/credential field "${k}" is forbidden`);
    }
  }
}

function assertAutonomySafety(config, operation, options = {}) {
  if (config.readOnlyMode === true && options.isWrite !== false) {
    throw err('policy.read_only', `operation ${operation} blocked in readOnlyMode`);
  }
  if (config.emergencyStopExternal === true && options.isExternal === true) {
    throw err('policy.emergency_stop', `external operation ${operation} halted by emergencyStopExternal`);
  }
  if (options.isExternal === true && config.externalExecutionEnabled !== true) {
    throw err('policy.forbidden', `external financial operation ${operation} is blocked in ${config.mode} mode`);
  }
  assertNoSecretsInPayload(options);
  return true;
}

module.exports = {
  assertNoSecretsInPayload,
  assertAutonomySafety,
};

'use strict';

const { err } = require('../../../../kernel/errors');

class KernelIntegrationBridge {
  constructor({ kernel = null, opAuth = null }) {
    this.kernel = kernel;
    this.opAuth = opAuth;
  }

  recordNormalizedEconomyEventToKernel(cmdInput = {}) {
    if (!this.kernel || !this.opAuth) {
      return { ok: false, reason: 'kernel_not_attached' };
    }
    if (cmdInput.directWorldStateMutation) {
      throw err('security.kernel_bypass_forbidden', 'direct WorldState mutation from financial adapters is strictly forbidden');
    }
    if (!cmdInput.fromEmpireId || !cmdInput.toEmpireId || !Number.isInteger(cmdInput.amount) || cmdInput.amount <= 0) {
      throw err('validation.invalid', 'valid fromEmpireId, toEmpireId, and positive integer amount required');
    }
    const res = this.kernel.submitCommand({
      commandId: cmdInput.commandId || `cmd_gw_${Date.now()}`,
      type: 'economy.trade',
      payload: {
        fromEmpireId: cmdInput.fromEmpireId,
        toEmpireId: cmdInput.toEmpireId,
        amount: cmdInput.amount,
      },
    }, this.opAuth);
    return { ok: res.applied && res.applied.status === 'applied', applied: res.applied };
  }
}

module.exports = { KernelIntegrationBridge };

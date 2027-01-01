'use strict';

const { err } = require('../../../../kernel/errors');

class PermissionGuard {
  constructor({ config, financialAutonomy = null }) {
    this.config = config;
    this.financialAutonomy = financialAutonomy;
  }

  assertReadAllowed() {
    return true;
  }

  assertPrepareOperationAllowed(request = {}, options = {}) {
    if (options.isAutonomousAgent === true && options.executeRealTransfer === true) {
      throw err('auth.forbidden', 'autonomous agents cannot sign or execute real financial transfers');
    }
    if (this.financialAutonomy && typeof this.financialAutonomy.checkAuthorization === 'function') {
      const auth = this.financialAutonomy.checkAuthorization({
        requiredLevel: options.executeRealTransfer ? 'EXTERNAL_EXECUTION' : 'PROPOSE',
        scope: 'transaction_local',
        amountMinor: request.amountMinor || 0,
        currency: request.currency || 'USD',
        grantId: options.grantId,
        isExternal: Boolean(options.executeRealTransfer),
        ownerConfirmed: Boolean(options.ownerConfirmed),
        providerId: request.providerId,
      });
      if (!auth.allowed) {
        throw err('auth.forbidden', `gateway permission denied: ${auth.reason}`);
      }
    } else if (options.executeRealTransfer && (!options.ownerConfirmed || !this.config.realTransfersEnabled)) {
      throw err('auth.forbidden', 'real transfer blocked: owner confirmation and explicit gateway enablement required');
    }
    return true;
  }
}

module.exports = { PermissionGuard };

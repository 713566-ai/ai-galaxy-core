'use strict';

const { redactSecrets } = require('./credentialManager');

class AuditLogger {
  constructor(store) {
    this.store = store;
  }

  log(kind, details = {}) {
    const safeDetails = redactSecrets(details);
    return this.store.appendAudit({
      kind,
      details: safeDetails,
      timestamp: new Date().toISOString(),
    });
  }
}

module.exports = { AuditLogger };

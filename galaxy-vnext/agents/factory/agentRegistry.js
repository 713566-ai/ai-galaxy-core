'use strict';

// Minimal Agent Factory registry entrypoint.
//
// The canonical persistent implementation remains
// agents/engineering/agentRegistry.js. This module is a thin compatibility
// facade at the Domain #4 requested path; it does not create a second registry
// format, storage file, checksum scheme, or agent identity store.

const canonicalRegistry = require('../engineering/agentRegistry');

function createAgentRegistry(filePath, options = {}) {
  const registry = canonicalRegistry.createAgentRegistry(filePath, options);

  return Object.freeze({
    ...registry,
    restore() {
      return Object.freeze({
        restoredAt: new Date().toISOString(),
        status: registry.status(),
        agents: registry.list(),
      });
    },
  });
}

function restoreAgentRegistry(filePath, options = {}) {
  return createAgentRegistry(filePath, options).restore();
}

module.exports = {
  ...canonicalRegistry,
  createAgentRegistry,
  restoreAgentRegistry,
};

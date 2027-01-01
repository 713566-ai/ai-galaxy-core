'use strict';

// Compatibility adapters (stubs) for legacy V136/V137/V138 data shapes.
// IMPORTANT: Do not import legacy monolithic servers here.

function fromLegacyEmpire(raw = {}) {
  return {
    empireId: String(raw.id || raw.empireId || ''),
    name: String(raw.name || 'Unknown Empire'),
    civilizationId: raw.civilizationId || null,
  };
}

function fromLegacyAgent(raw = {}) {
  return {
    agentId: String(raw.id || raw.agentId || ''),
    name: String(raw.name || 'Unknown Agent'),
    empireId: String(raw.empireId || raw.empire || ''),
    role: raw.role || 'scout',
  };
}


function fromLegacyPeerCandidate(raw = {}) {
  const host = typeof raw.host === 'string' ? raw.host : raw.address;
  const port = Number(raw.port);
  if (typeof host !== 'string' || !host.trim() || host.length > 255 ||
      /[\\s]/.test(host) || !Number.isInteger(port) || port < 1 || port > 65535) {
    return null;
  }
  return Object.freeze({
    legacyNodeId: String(raw.nodeId || raw.id || ''),
    host: host.trim(),
    port,
    observedAt: Number.isSafeInteger(raw.lastSeen) ? raw.lastSeen : null,
    trust: 'unverified',
    requiresAuthenticatedHandshake: true,
  });
}

module.exports = { fromLegacyEmpire, fromLegacyAgent, fromLegacyPeerCandidate };

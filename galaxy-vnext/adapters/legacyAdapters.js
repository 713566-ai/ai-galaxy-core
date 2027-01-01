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
  const legacyRole = typeof raw.role === 'string' && raw.role.trim() ? raw.role.trim() : 'scout';
  return {
    agentId: String(raw.id || raw.agentId || ''),
    name: String(raw.name || 'Unknown Agent'),
    empireId: String(raw.empireId || raw.empire || ''),
    role: legacyRole,
    legacyRole,
    legacyPower: Number.isFinite(raw.power) ? raw.power : null,
    legacyExperience: Number.isFinite(raw.experience) ? raw.experience : null,
    legacyLoyalty: raw.loyalty === undefined ? null : raw.loyalty,
  };
}

// Historical p2p-discovery.js stored peers as { nodeId, address, port,
// lastSeen, connected }. These are bootstrap hints only: the old record has
// no proof of key ownership and must never enter the authenticated peer set.
function fromLegacyPeerCandidate(raw = {}) {
  const host = typeof raw.host === 'string' ? raw.host : raw.address;
  const port = Number(raw.port);
  if (typeof host !== 'string' || !host.trim() || host.length > 255 ||
      /\\s/.test(host) || !Number.isInteger(port) || port < 1 || port > 65535) {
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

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

module.exports = { fromLegacyEmpire, fromLegacyAgent };

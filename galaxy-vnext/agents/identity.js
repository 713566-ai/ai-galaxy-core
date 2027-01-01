'use strict';

const { hashObject } = require('../kernel/canonical');
const { err } = require('../kernel/errors');
const { deterministicId, shortId } = require('./state');
const { RNG_STREAM, CAPS } = require('./constants');

/**
 * Agent identity is derived deterministically from the kernel RNG stream and
 * immutable identity attributes. No wall-clock or Math.random is used.
 */
function createIdentity({ agentId, kind, name, empireId, civilizationId, tick, rng }) {
  const salt = rng.nextUint32(RNG_STREAM);
  const identityId = deterministicId('ident', agentId, kind, salt);
  const handleSuffix = (salt >>> 0).toString(16).padStart(8, '0');
  const handle = `@${String(agentId).replace(/[^A-Za-z0-9_]/g, '').slice(0, 24).toLowerCase()}.${handleSuffix}`;
  return {
    id: identityId,
    handle,
    displayName: name,
    kind,
    empireId: empireId || null,
    civilizationId: civilizationId || null,
    origin: 'kernel-command',
    createdTick: tick,
    fingerprint: hashObject({ identityId, agentId, kind, empireId, salt }).slice(0, 32),
  };
}

function assertOwnership(command, agentId) {
  const actor = command.actor || {};
  const source = command.source || {};
  if (actor.role === 'agent') {
    if (source.kind !== 'agent') throw err('auth.forbidden', 'agent role requires agent sourceKind');
    if (source.id !== agentId) throw err('auth.forbidden', 'agent may only act on its own identity');
  }
}

function lookupAgent(state, agentId) {
  const id = shortId(agentId, 'agentId');
  const base = state.agents[id];
  const ac = state.agentCivilization && state.agentCivilization.agents[id];
  if (!base) throw err('schema.invalid', 'base agent not found');
  return { id, base, ac: ac || null };
}

module.exports = { createIdentity, assertOwnership, lookupAgent };

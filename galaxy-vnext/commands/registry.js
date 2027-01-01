'use strict';

const { err } = require('../kernel/errors');
const limits = require('../kernel/limits');
const { canonicalJSON, hashObject } = require('../kernel/canonical');

const COMMAND_TYPES = {
  'world.create':        { class: 'critical', minRole: 'admin', allowedSources: ['api','system'], allowsNetworkSource: false },
  'system.advance_tick': { class: 'critical', minRole: 'system', allowedSources: ['api','system'], allowsNetworkSource: false, systemTickOnly: true },
  'empire.create':       { class: 'normal',   minRole: 'operator', allowedSources: ['api','agent','system'], allowsNetworkSource: true },
  'civilization.create': { class: 'normal',   minRole: 'operator', allowedSources: ['api','agent','system'], allowsNetworkSource: true },
  'agent.create':        { class: 'normal',   minRole: 'operator', allowedSources: ['api','agent','system'], allowsNetworkSource: true },
  'agent.set_goal':      { class: 'normal',   minRole: 'operator', allowedSources: ['api','agent','system'], allowsNetworkSource: true },
  'empire.set_policy':   { class: 'normal',   minRole: 'operator', allowedSources: ['api','agent','system'], allowsNetworkSource: true },
  'relation.set':        { class: 'normal',   minRole: 'operator', allowedSources: ['api','agent','system'], allowsNetworkSource: true },
  'economy.trade':       { class: 'critical', minRole: 'operator', allowedSources: ['api','agent','system'], allowsNetworkSource: true },
  'tech.research':       { class: 'normal',   minRole: 'operator', allowedSources: ['api','agent','system'], allowsNetworkSource: true },
  'sim.noop':            { class: 'normal',   minRole: 'user',     allowedSources: ['api','agent','system'], allowsNetworkSource: false },
  // Phase 4: autonomous agents act only through the kernel command pipeline.
  // Role 'agent' + sourceKind 'agent' are server-assigned; assertOwnership binds sourceId to agentId.
  'agent.command':       { class: 'normal',   minRole: 'agent',    allowedSources: ['agent','api','system'], allowsNetworkSource: false },
  'dev.command':         { class: 'normal',   minRole: 'agent',    allowedSources: ['agent','api','system'], allowsNetworkSource: false },
};

const ROLE_RANK = { user: 1, agent: 2, operator: 3, admin: 4, system: 5 };

function getCommandDef(type) {
  const def = COMMAND_TYPES[type];
  if (!def) throw err('command.unknown', `Unknown command type: ${type}`);
  return def;
}

function computeRequestCanonicalHash(envelope) {
  return hashObject({
    commandId: envelope.commandId,
    type: envelope.type,
    expectedTick: envelope.expectedTick ?? null,
    payload: envelope.payload ?? {},
    meta: { traceId: envelope.meta?.traceId ?? null },
  });
}

function assertObject(v, name) {
  if (!v || typeof v !== 'object' || Array.isArray(v)) throw err('schema.invalid', `${name} must be object`);
}

function validateEnvelopeShape(envelope) {
  assertObject(envelope, 'command');
  if (typeof envelope.commandId !== 'string' || envelope.commandId.length < 8 || envelope.commandId.length > 128) {
    throw err('schema.invalid', 'commandId must be string 8..128');
  }
  if (typeof envelope.type !== 'string') throw err('schema.invalid', 'type required');
  getCommandDef(envelope.type);
  if (envelope.expectedTick !== undefined && envelope.expectedTick !== null) {
    if (!Number.isInteger(envelope.expectedTick) || envelope.expectedTick < 0) throw err('schema.invalid', 'expectedTick invalid');
  }
  if (envelope.payload !== undefined) assertObject(envelope.payload, 'payload');
  if (envelope.meta !== undefined) assertObject(envelope.meta, 'meta');
  const serialized = canonicalJSON(envelope);
  if (Buffer.byteLength(serialized, 'utf8') > limits.MAX_COMMAND_ENVELOPE_BYTES) throw err('command.too_large', `command envelope exceeds ${limits.MAX_COMMAND_ENVELOPE_BYTES} bytes`);
  const payloadSerialized = canonicalJSON(envelope.payload ?? {});
  if (Buffer.byteLength(payloadSerialized, 'utf8') > limits.MAX_PAYLOAD_BYTES) throw err('payload.too_large', `payload exceeds ${limits.MAX_PAYLOAD_BYTES} bytes`);
  return true;
}

function normalizeAndAuthorize(envelope, authContext) {
  validateEnvelopeShape(envelope);
  const def = getCommandDef(envelope.type);
  // Role/source/scopes must be assigned by the server; never infer an implicit role.
  if (typeof authContext.role !== 'string' || typeof authContext.sourceKind !== 'string') {
    throw err('auth.unauthorized', 'explicit server-assigned role and sourceKind required');
  }
  const sourceKind = authContext.sourceKind;
  const actorRole = authContext.role;
  const tokenId = authContext.tokenId || null;
  const sourceId = authContext.sourceId || 'server';
  const scopes = authContext.scopes || [];

  if (!def.allowedSources.includes(sourceKind)) throw err('auth.forbidden', `source ${sourceKind} not allowed for ${envelope.type}`);
  if (envelope.type === 'system.advance_tick') {
    if (!scopes.includes('system:tick') || !['admin', 'system'].includes(actorRole)) {
      throw err('auth.forbidden', 'system.advance_tick requires admin/system role and system:tick scope');
    }
    if (!Number.isInteger(envelope.expectedTick)) throw err('schema.invalid', 'system.advance_tick requires expectedTick');
  } else if ((ROLE_RANK[actorRole] || 0) < (ROLE_RANK[def.minRole] || 0)) {
    throw err('auth.forbidden', `role ${actorRole} not allowed for ${envelope.type}`);
  }
  if (sourceKind === 'network' && !def.allowsNetworkSource) throw err('auth.forbidden', 'network source not allowed');

  const priorityClass = actorRole === 'system' ? 'system' : (actorRole === 'admin' ? 'admin' : (actorRole === 'operator' ? 'operator' : (actorRole === 'agent' ? 'agent' : 'user')));
  return {
    commandId: envelope.commandId,
    type: envelope.type,
    class: def.class,
    priorityClass,
    expectedTick: envelope.expectedTick ?? null,
    source: { kind: sourceKind, id: sourceId },
    actor: { role: actorRole, tokenId },
    payload: envelope.payload ?? {},
    meta: { traceId: envelope.meta?.traceId ?? null },
    requestCanonicalHash: computeRequestCanonicalHash(envelope),
  };
}

function roleRank(role) { return ROLE_RANK[role] || 0; }

module.exports = { COMMAND_TYPES, getCommandDef, computeRequestCanonicalHash, validateEnvelopeShape, normalizeAndAuthorize, roleRank };

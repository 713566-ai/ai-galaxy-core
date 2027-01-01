'use strict';

const { hashObject } = require('../kernel/canonical');
const { err } = require('../kernel/errors');
const { AGENT_CIVILIZATION_VERSION, CAPS } = require('./constants');

function emptyAgentCivilization(initializedTick = 0) {
  return {
    version: AGENT_CIVILIZATION_VERSION,
    initializedTick,
    agents: {},
    tasks: {},
    groups: {},
    messages: {},
    messageOrder: [],
    sharedKnowledge: [],
    strategies: {},
    dev: {
      modules: [],
      specs: {},
      proposals: {},
      testReports: {},
      tools: {},
      metrics: { analyses: 0, moduleResearch: 0, specsCreated: 0, proposalsCreated: 0, testsRun: 0, approvals: 0, rejections: 0, toolsRegistered: 0 },
    },
    scheduler: { cursor: 0, lastTick: null, decisionsThisTick: 0, tickCounter: 0 },
    metrics: { cycles: 0, decisions: 0, proposals: 0, executed: 0, rejected: 0, messagesSent: 0, messagesDelivered: 0, learnEvents: 0, consolidations: 0 },
  };
}

// Additive to canonical WorldState. Existing snapshots without this key stay valid
// and receive the empty structure on load (computeDomainStateHash handles absence).
function ensureAgentCivilizationState(state) {
  if (!state || typeof state !== 'object') throw err('schema.invalid', 'state required');
  if (!state.agentCivilization || state.agentCivilization.version !== AGENT_CIVILIZATION_VERSION) {
    state.agentCivilization = emptyAgentCivilization(state.meta ? state.meta.tick : 0);
  }
  const ac = state.agentCivilization;
  if (!ac.agents || !ac.groups || !ac.messages || !Array.isArray(ac.messageOrder)) {
    throw err('recovery.hash_mismatch', 'invalid agentCivilization state');
  }
  if (!ac.tasks || typeof ac.tasks !== 'object') ac.tasks = {};
  if (!ac.dev) ac.dev = emptyAgentCivilization(state.meta.tick).dev;
  if (!ac.scheduler) ac.scheduler = emptyAgentCivilization(state.meta.tick).scheduler;
  if (!Number.isInteger(ac.scheduler.tickCounter)) ac.scheduler.tickCounter = 0;
  if (!ac.metrics) ac.metrics = emptyAgentCivilization(state.meta.tick).metrics;
  if (!Array.isArray(ac.sharedKnowledge)) ac.sharedKnowledge = [];
  if (!ac.strategies || typeof ac.strategies !== 'object') ac.strategies = {};
  return ac;
}

function boundedPush(arr, item, max) {
  arr.push(item);
  while (arr.length > max) arr.shift();
  return arr;
}

function deterministicId(prefix, ...parts) {
  return `${prefix}_${hashObject(parts.map(p => String(p)).join('|')).slice(0, 16)}`;
}

function shortText(value, name = 'text', max = CAPS.MAX_TEXT_LEN) {
  if (typeof value !== 'string' || value.trim().length === 0) throw err('schema.invalid', `${name} must be non-empty string`);
  if (value.length > max) throw err('schema.invalid', `${name} exceeds ${max} chars`);
  return value.trim();
}

function shortId(value, name = 'id', max = CAPS.MAX_ID_LEN) {
  if (typeof value !== 'string' || !/^[A-Za-z0-9_.:-]{2,}$/.test(value) || value.length > max) {
    throw err('schema.invalid', `invalid ${name}`);
  }
  return value;
}

function sortedObjectIds(obj) {
  return Object.keys(obj || {}).sort();
}

function clamp01(v) {
  return Math.max(0, Math.min(1, Number(v)));
}

function finiteNumber(v, name, min, max) {
  if (typeof v !== 'number' || !Number.isFinite(v) || v < min || v > max) {
    throw err('schema.invalid', `${name} must be finite number in [${min},${max}]`);
  }
  return v;
}

module.exports = {
  emptyAgentCivilization,
  ensureAgentCivilizationState,
  boundedPush,
  deterministicId,
  shortText,
  shortId,
  sortedObjectIds,
  clamp01,
  finiteNumber,
};

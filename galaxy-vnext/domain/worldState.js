'use strict';

const { createRng, restoreRng } = require('../rng/rng');
const { canonicalJSON, hashObject, deepClone } = require('../kernel/canonical');

function emptyStorageMeta() {
  return {
    nextEventSeq: 1,
    lastCommittedEventSeq: 0,
    baseSeq: 0,
    retainedEventCount: 0,
    nextReceivedSeq: 1,
    commandQueue: [],
    idempotencyRing: [],
    durableIdempotency: [],
    lastTxId: null,
    compactionCounter: 0,
    scheduler: null, // initialized by ensureSchedulerState in commandQueue
  };
}

function createInitialWorldState({ worldId, seed, tickStepMs = 1000 }) {
  const rng = createRng(seed);
  const state = {
    schemaVersion: 1,
    meta: {
      worldId,
      seed,
      tick: 0,
      tickStepMs,
      simTimeMs: 0,
      createdAtSimMs: 0,
    },
    world: {
      entropy: 0.2,
      stability: 0.8,
      techLevel: 0,
      economy: { credits: 1000, resources: 1000 },
    },
    empires: {},
    civilizations: {},
    agents: {},
    relations: {}, // key "a|b" sorted
    technologies: {},
    eventsSummary: { wars: 0, trades: 0, treaties: 0, discoveries: 0 },
    runtime: {
      rng: rng.getState(),
    }
  };
  return state;
}

function computeDomainStateHash(state) {
  const domain = {
    schemaVersion: state.schemaVersion,
    meta: state.meta,
    world: state.world,
    empires: state.empires,
    civilizations: state.civilizations,
    agents: state.agents,
    relations: state.relations,
    technologies: state.technologies,
    eventsSummary: state.eventsSummary,
    runtime: { rng: state.runtime.rng },
  };
  // Phase 4: hash autonomous agent civilization state when present, while keeping
  // pre-Phase-4 snapshots byte-for-byte identical (backward compatibility).
  if (state.agentCivilization !== undefined) domain.agentCivilization = state.agentCivilization;
  return hashObject(domain);
}

function computeStorageMetaHash(storageMeta) {
  return hashObject(storageMeta);
}

function computeCommitHash(domainStateHash, storageMetaHash) {
  return hashObject({ schemaVersion: 1, domainStateHash, storageMetaHash });
}

function validateWorldStateShape(state) {
  if (!state || typeof state !== 'object') return 'state not object';
  if (state.schemaVersion !== 1) return 'schemaVersion must be 1';
  if (!state.meta || !state.meta.worldId || typeof state.meta.seed !== 'string') return 'invalid meta';
  if (!Number.isInteger(state.meta.tick) || state.meta.tick < 0) return 'invalid tick';
  if (!Number.isInteger(state.meta.tickStepMs) || state.meta.tickStepMs <= 0) return 'invalid tickStepMs';
  if (!state.world || !state.empires || !state.civilizations || !state.agents) return 'missing domain collections';
  if (state.agentCivilization !== undefined) {
    const ac = state.agentCivilization;
    if (!ac || typeof ac !== 'object' || ac.version !== 1) return 'invalid agentCivilization version';
    if (!ac.agents || !ac.groups || !ac.messages || !Array.isArray(ac.messageOrder)) return 'invalid agentCivilization collections';
  }
  return null;
}

function relationKey(a, b) {
  return [a, b].sort().join('|');
}

function ensureRelation(state, a, b) {
  const key = relationKey(a, b);
  if (!state.relations[key]) {
    state.relations[key] = { a: [a,b].sort()[0], b: [a,b].sort()[1], trust: 0.5, trade: 0, hostility: 0, treaty: null, lastUpdatedTick: state.meta.tick };
  }
  return state.relations[key];
}

function restoreRngFromState(state) {
  return restoreRng(state.runtime.rng);
}

function setRngState(state, rng) {
  state.runtime.rng = rng.getState();
}

module.exports = {
  createInitialWorldState,
  emptyStorageMeta,
  computeDomainStateHash,
  computeStorageMetaHash,
  computeCommitHash,
  validateWorldStateShape,
  relationKey,
  ensureRelation,
  restoreRngFromState,
  setRngState,
  deepClone,
  canonicalJSON,
};

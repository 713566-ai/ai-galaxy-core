'use strict';

const { createInitialWorldState, emptyStorageMeta } = require('./worldState');

// Minimal deterministic world bootstrap helper. Does not persist by itself.
function buildNewWorld({ worldId = 'world-1', seed = 'galaxy-seed-v1', tickStepMs = 1000 } = {}) {
  return {
    state: createInitialWorldState({ worldId, seed, tickStepMs }),
    storageMeta: emptyStorageMeta(),
  };
}

module.exports = { buildNewWorld };

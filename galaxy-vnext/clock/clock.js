'use strict';

function createClock(tick = 0, tickStepMs = 1000) {
  let currentTick = Number.isInteger(tick) && tick >= 0 ? tick : 0;
  const step = Number.isInteger(tickStepMs) && tickStepMs > 0 ? tickStepMs : 1000;
  return {
    tick() { return currentTick; },
    tickStepMs() { return step; },
    simTimeMs() { return currentTick * step; },
    setTick(nextTick) {
      if (!Number.isInteger(nextTick) || nextTick < 0) throw new Error('invalid tick');
      currentTick = nextTick;
      return currentTick;
    },
    advance() {
      currentTick += 1;
      return { tick: currentTick, simTimeMs: currentTick * step };
    },
    snapshot() { return { tick: currentTick, tickStepMs: step, simTimeMs: currentTick * step }; }
  };
}

module.exports = { createClock };

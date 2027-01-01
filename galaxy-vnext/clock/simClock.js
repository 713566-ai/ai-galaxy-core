'use strict';

class SimulationClock {
  constructor(tick = 0, tickStepMs = 1000) {
    this._tick = Number.isInteger(tick) ? tick : 0;
    this._tickStepMs = Number.isInteger(tickStepMs) ? tickStepMs : 1000;
  }
  tick() { return this._tick; }
  tickStepMs() { return this._tickStepMs; }
  simTimeMs() { return this._tick * this._tickStepMs; }
  simTimeMsForTick(tick) { return tick * this._tickStepMs; }
  setTick(tick) {
    if (!Number.isInteger(tick) || tick < 0) throw new Error('invalid tick');
    this._tick = tick;
  }
  snapshot() { return { tick: this._tick, tickStepMs: this._tickStepMs, simTimeMs: this.simTimeMs() }; }
}

module.exports = { SimulationClock };

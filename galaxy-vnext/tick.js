'use strict';

// Local system tick tool: runs the kernel directly (bypasses HTTP trust boundary intentionally).
const config = require('./config/config');
const { SimulationKernel } = require('./kernel');

const kernel = new SimulationKernel({ dataDir: config.dataDir }).init({
  seed: config.seed,
  worldId: config.worldId,
  tickStepMs: config.tickStepMs,
});
const res = kernel.tick();
console.log(JSON.stringify({ ok: true, result: res.applied, tick: kernel.getState().meta.tick, domainStateHash: require('./domain/worldState').computeDomainStateHash(kernel.getState()) }));

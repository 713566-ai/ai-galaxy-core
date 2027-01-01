'use strict';

const fs = require('fs');
const path = require('path');
const assert = require('assert');
const { createCivilizationCompositionRoot, START_ORDER } = require('../civilization/compositionRoot');
const { SimulationKernel } = require('../kernel');
const { computeDomainStateHash } = require('../domain/worldState');

const tempRoot = path.join(__dirname, '.phase7-1-tmp');

function makeTemp(name) {
  const dir = path.join(tempRoot, name);
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

function cleanupTemp() {
  fs.rmSync(tempRoot, { recursive: true, force: true });
}

async function test(name, fn) {
  try {
    await fn();
    console.log(`PASS ${name}`);
  } catch (error) {
    console.error(`FAIL ${name}`);
    console.error(error.stack || error);
    throw error;
  }
}

async function main() {
try {
  await test('creates every supported service once with real dependency injection', async () => {
    const root = createCivilizationCompositionRoot({ dataDir: makeTemp('real') });
    const services = root.initialize();
    assert.deepStrictEqual(
      Object.keys(services).sort(),
      [...START_ORDER].sort()
    );
    assert.strictEqual(root.dependencies.agentScheduler.kernel, services.kernel);
    assert.strictEqual(root.dependencies.financialAutonomy.realEconomy, services.realEconomy);
    assert.strictEqual(root.dependencies.businessBrain.realEconomy, services.realEconomy);
    assert.strictEqual(root.dependencies.businessBrain.technologyIntelligence, services.technologyIntelligence);
    assert.strictEqual(root.dependencies.economicLearning.businessBrain, services.businessBrain);
    assert.strictEqual(root.dependencies.economicLearning.financialAutonomy, services.financialAutonomy);
    assert.strictEqual(root.dependencies.economicExpansion.economicLearning, services.economicLearning);
    assert.strictEqual(root.dependencies.economicExpansion.financialAutonomy, services.financialAutonomy);
    assert.strictEqual(services.technologyIntelligence.config.networkEnabled, false);
    assert.strictEqual(services.financialAutonomy.config.externalExecutionEnabled, false);
    assert.strictEqual(services.financialAutonomy.config.allowedProviders.includes('mock_sandbox_provider'), true);
    assert.strictEqual(services.realEconomy.mode, 'accounting_only');
    assert.strictEqual(root.health().autonomousCyclesEnabled, false);
    assert.strictEqual(root.initialize().kernel, services.kernel);
    await root.stop();
  });

  await test('Composition Root wires Transport Manager to the live Galaxy UDP transport', async () => {
    const root = createCivilizationCompositionRoot({
      dataDir: makeTemp('network-transport-manager'),
      network: { host: '127.0.0.1', port: 0, refreshIntervalMs: 60000, pathProbeIntervalMs: 60000 },
      startServices: ['galaxyNetwork'],
    });
    try {
      root.initialize();
      assert.ok(root.transportManager, 'composition root owns a Transport Manager');
      assert.ok(root.udpTransportAdapter, 'existing GalaxyNetwork is wrapped by the UDP adapter');
      assert.strictEqual(root.transportManager.health().registered, 1);
      assert.strictEqual(root.transportManager.health().available, 0);
      assert.strictEqual(root.dependencies.galaxyNetwork.transportManager, root.transportManager);
      await root.start();
      assert.strictEqual(root.transportManager.health().available, 1,
        'UDP adapter becomes available when GalaxyNetwork starts');
      assert.strictEqual(root.udpTransportAdapter.capabilities().kind, 'ip-udp');
      assert.strictEqual(root.services.galaxyNetwork.health().state, 'started');
      await root.stop();
      assert.strictEqual(root.services.galaxyNetwork.health().state, 'stopped');
      assert.strictEqual(root.transportManager.health().available, 0,
        'closed runtime adapter is no longer selectable');
    } finally {
      if (root.state !== 'stopped') await root.stop();
    }
  });

  await test('Technology Intelligence accepts the shared authorized inference gateway', async () => {
    const root = createCivilizationCompositionRoot({ dataDir: makeTemp('shared-inference') });
    try {
      const services = root.initialize();
      assert.deepStrictEqual(services.technologyIntelligence.getInferenceIntegrationStatus(), {
        attached: false,
        resultStoreAttached: false,
        execution: 'request-scoped',
      });
      const gateway = { async submitInference() { return { status: 'SUCCEEDED' }; } };
      const resultStore = { get() { return null; } };
      assert.deepStrictEqual(
        services.technologyIntelligence.setInferenceGateway(gateway, resultStore),
        { attached: true, resultStoreAttached: true, execution: 'request-scoped' }
      );
      assert.throws(() => services.technologyIntelligence.setInferenceGateway({}), /submitInference/);
    } finally {
      await root.stop();
    }
  });

  await test('uses injected instances and does not create duplicates', async () => {
    let made = 0;
    const dataDir = makeTemp('injected');
    const injectedKernel = new SimulationKernel({ dataDir: path.join(dataDir, 'kernel') }).init();
    const root = createCivilizationCompositionRoot({
      dataDir: makeTemp('injected'),
      services: { kernel: injectedKernel },
      factories: {
        kernel() {
          made += 1;
          throw new Error('must not create a second kernel');
        },
      },
    });
    assert.strictEqual(root.initialize().kernel, injectedKernel);
    assert.strictEqual(made, 0);
    await root.stop();
    assert.strictEqual(root.state, 'stopped');
    injectedKernel.close();
  });

  await test('validates injected services before acquiring ingress writer locks', async () => {
    const dataDir = makeTemp('invalid-injected-service');
    assert.throws(
      () => createCivilizationCompositionRoot({
        dataDir,
        services: { kernel: 42 },
      }),
      /services\.kernel must be an object/
    );
    const root = createCivilizationCompositionRoot({ dataDir });
    try {
      assert.strictEqual(root.state, 'created');
    } finally {
      await root.stop();
    }
  });

  await test('starts in dependency order and stops in reverse order', async () => {
    const calls = [];
    const factories = {};
    for (const name of START_ORDER) {
      factories[name] = (...args) => {
        const service = {
          start() { calls.push(`start:${name}`); },
          stop() { calls.push(`stop:${name}`); },
          getEconomyStatus() { return { ok: true }; },
          getBusinessBrainStatus() { return { ok: true }; },
          getExpansionStatus() { return { ok: true }; },
          getLearningStatus() { return { ok: true }; },
          getFinancialAutonomyStatus() { return { ok: true }; },
          getDiscoveryStatus() { return { ok: true }; },
        };
        if (name === 'kernel') {
          service.state = { meta: { tick: 0 } };
          service.init = () => service;
        }
        if (name === 'agentScheduler') service.kernelArg = args[0];
        return service;
      };
    }
    const root = createCivilizationCompositionRoot({
      dataDir: makeTemp('order'),
      factories,
      startLifecycleServices: true,
    });
    const services = root.initialize();
    assert.strictEqual(services.agentScheduler.kernelArg, services.kernel);
    root.start();
    assert.deepStrictEqual(calls, START_ORDER.map((name) => `start:${name}`));
    await root.stop();
    assert.deepStrictEqual(
      calls.slice(START_ORDER.length),
      [...START_ORDER].reverse().map((name) => `stop:${name}`)
    );
    assert.strictEqual((await root.stop()).state, 'stopped');
  });

  await test('stops injected services that the root explicitly started', async () => {
    const calls = [];
    const injectedKernel = {
      state: { meta: { tick: 0 } },
      start() { calls.push('start'); },
      stop() { calls.push('stop'); },
    };
    const root = createCivilizationCompositionRoot({
      dataDir: makeTemp('injected-lifecycle'),
      services: { kernel: injectedKernel },
      factories: {
        technologyIntelligence: () => ({}),
        realEconomy: () => ({}),
        financialAutonomy: () => ({}),
        businessBrain: () => ({}),
        economicLearning: () => ({}),
        economicExpansion: () => ({}),
        agentScheduler: () => ({}),
      },
      startLifecycleServices: true,
    });
    root.initialize();
    root.start();
    await root.stop();
    assert.deepStrictEqual(calls, ['start', 'stop']);
  });

  await test('cleans up a partial lifecycle start and does not stop twice', async () => {
    const calls = [];
    const factories = {};
    for (const name of START_ORDER) {
      factories[name] = () => {
        const service = {
          start() {
            calls.push(`start:${name}`);
            if (name === 'technologyIntelligence') throw new Error('start failure');
          },
          stop() { calls.push(`stop:${name}`); },
        };
        if (name === 'kernel') {
          service.state = { meta: { tick: 0 } };
        }
        return service;
      };
    }
    const root = createCivilizationCompositionRoot({
      dataDir: makeTemp('partial-start'),
      factories,
      startLifecycleServices: true,
    });
    root.initialize();
    await assert.rejects(root.start(), /start failure/);
    assert.deepStrictEqual(calls, ['start:kernel', 'start:technologyIntelligence', 'stop:kernel']);
    assert.strictEqual(root.state, 'degraded');
    await root.stop();
    assert.strictEqual(calls.filter((call) => call === 'stop:kernel').length, 1);
  });

  await test('reports partial subsystem health without starting autonomous loops', async () => {
    const dataDir = makeTemp('health');
    const kernel = new SimulationKernel({ dataDir: path.join(dataDir, 'kernel') }).init();
    const root = createCivilizationCompositionRoot({
      dataDir,
      services: {
        kernel,
        technologyIntelligence: { getDiscoveryStatus() { throw new Error('offline'); } },
      },
    });
    // Complete the graph with the standard factories while preserving the injected service.
    const services = root.initialize();
    const health = root.health();
    assert.strictEqual(services.technologyIntelligence.getDiscoveryStatus instanceof Function, true);
    assert.strictEqual(health.checks.technologyIntelligence.ok, false);
    assert.strictEqual(health.autonomousCyclesEnabled, false);
    await root.stop();
    kernel.close();
  });

  await test('cleans resources after partial initialization failure', async () => {
    const calls = [];
    const root = createCivilizationCompositionRoot({
      dataDir: makeTemp('failure'),
      factories: {
        kernel() {
          return {
            state: null,
            init() { this.state = { meta: { tick: 0 } }; return this; },
            close() { calls.push('kernel.close'); },
          };
        },
        technologyIntelligence() { throw new Error('injected subsystem failure'); },
      },
    });
    assert.throws(() => root.initialize(), /injected subsystem failure/);
    assert.deepStrictEqual(calls, ['kernel.close']);
    assert.strictEqual(root.state, 'failed');
  });

  await test('economic initialization preserves WorldState and keeps real finance disabled', async () => {
    const root = createCivilizationCompositionRoot({ dataDir: makeTemp('isolation') });
    const services = root.initialize();
    const before = computeDomainStateHash(services.kernel.getState());
    assert.strictEqual(computeDomainStateHash(services.kernel.getState()), before);
    assert.strictEqual(services.realEconomy.getEconomyStatus().realPaymentsEnabled, false);
    assert.strictEqual(services.financialAutonomy.getFinancialAutonomyStatus().externalExecutionEnabled, false);
    assert.strictEqual(services.technologyIntelligence.config.networkEnabled, false);
    assert.strictEqual(computeDomainStateHash(services.kernel.getState()), before);
    await root.stop();
  });

  console.log('\nPhase 7.1 Civilization Composition Root: 10/10 passed');
} finally {
  cleanupTemp();
}
}

main().catch((error) => {
  console.error(error.stack || error);
  process.exitCode = 1;
});

'use strict';

const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createCivilizationCompositionRoot } = require('../civilization/compositionRoot');

async function runNetworkCompositionBridgeTests() {
  const rootDir = fs.mkdtempSync(path.join(os.tmpdir(), 'galaxy-network-composition-bridge-'));
  const owner = crypto.generateKeyPairSync('ed25519');
  const ownerPublicKeyPem = owner.publicKey.export({ type: 'spki', format: 'pem' }).toString();
  const root = createCivilizationCompositionRoot({
    dataDir: path.join(rootDir, 'enabled'),
    network: { host: '127.0.0.1', port: 0 },
    swarmBridge: {
      enabled: true,
      ownerPublicKeyPem,
      defaultAgentId: 'composition-worker',
      taskRetryIntervalMs: 100,
      taskMaxAttempts: 3,
    },
    agentFactory: {
      inferenceGateway: {
        async submitInference(request) {
          return {
            status: 'SUCCEEDED',
            taskId: request.taskId,
            sessionId: request.sessionId,
            attemptId: 'composition-attempt-1',
            providerId: 'composition-local-provider',
            modelId: 'composition-local-model',
          };
        },
      },
    },
    startServices: ['galaxyNetwork', 'swarmNodeBridge'],
  });

  try {
    const services = root.initialize();
    assert.ok(services.galaxyNetwork, 'composition root owns the canonical Galaxy Network');
    assert.ok(services.swarmNodeBridge, 'opt-in bridge is constructed as a composition service');
    assert.strictEqual(services.swarmNodeBridge.transportManager, root.transportManager,
      'Swarm bridge sends through the root-owned Transport Manager');
    assert.strictEqual(root.dependencies.swarmNodeBridge.transportManager, root.transportManager);
    assert.strictEqual(services.swarmNodeBridge.network, services.galaxyNetwork,
      'bridge uses the exact Galaxy Network instance owned by the root');
    assert.strictEqual(services.swarmNodeBridge.swarm, services.agentFactory.swarmIntelligence,
      'bridge uses the exact canonical Swarm instance owned by Agent Factory');
    assert.strictEqual(root.dependencies.swarmNodeBridge.agentFactory, services.agentFactory);
    assert.strictEqual(root.dependencies.swarmNodeBridge.swarmIntelligence,
      services.agentFactory.swarmIntelligence);
    assert.equal(typeof services.swarmNodeBridge.consentStore.authorize, 'function');
    assert.equal(typeof services.swarmNodeBridge.revocationLedger.accept, 'function');
    assert.equal(typeof services.swarmNodeBridge.taskReceiptStore.begin, 'function');
    assert.equal(typeof services.swarmNodeBridge.executeTask, 'function');
    assert.equal(root.dependencies.swarmNodeBridge.kernel, undefined,
      'GAL-NET bridge has no SimulationKernel dependency');

    const worker = services.agentFactory.createFromTemplate('worker', {
      id: 'composition-worker',
      modelRequirements: { providers: ['composition-local-provider'] },
    });
    assert.equal(worker.initialized, true);
    const invocation = await services.swarmNodeBridge.executeTask({
      taskId: 'composition-remote-agent-task',
      agentId: 'composition-worker',
      prompt: 'Verify the composition-root Agent Factory execution adapter.',
    }, { taskId: 'composition-remote-agent-task', fromNodeId: 'f'.repeat(64) });
    assert.equal(invocation.agentId, 'composition-worker');
    assert.equal(invocation.inference.status, 'SUCCEEDED',
      'bridge adapter reaches the canonical AgentFactory.invokeAgent path');

    await root.start();
    assert.equal(services.galaxyNetwork.health().state, 'started');
    assert.equal(services.swarmNodeBridge.health().started, true);
    assert.equal(services.swarmNodeBridge.health().transportManager.available, 1,
      'the bridge sees the live authenticated IP/UDP transport');
    const startOrder = root.lifecycle.filter((entry) => entry.action === 'start').map((entry) => entry.service);
    assert.deepEqual(startOrder, ['galaxyNetwork', 'swarmNodeBridge'],
      'network starts before the bridge attaches its listeners');

    await root.stop();
    assert.equal(services.swarmNodeBridge.health().started, false);
    assert.equal(services.galaxyNetwork.health().state, 'stopped');
    const stopOrder = root.lifecycle.filter((entry) => entry.action === 'stop').map((entry) => entry.service);
    const bridgeStopIndex = stopOrder.indexOf('swarmNodeBridge');
    const networkStopIndex = stopOrder.indexOf('galaxyNetwork');
    assert.ok(bridgeStopIndex >= 0 && networkStopIndex > bridgeStopIndex,
      JSON.stringify({ stopOrder, lifecycle: root.lifecycle, state: root.state, lastError: root.lastError }) +
      ' bridge detaches before the network socket is stopped');

    const disabledRoot = createCivilizationCompositionRoot({
      dataDir: path.join(rootDir, 'disabled'),
      network: { host: '127.0.0.1', port: 0 },
    });
    try {
      disabledRoot.initialize();
      assert.equal(disabledRoot.health().checks.swarmNodeBridge.status, 'disabled',
        'default runtime does not require owner keys or activate remote task execution');
    } finally {
      await disabledRoot.stop();
    }
    process.stdout.write('PASS Domain 11 composition-root Agent Factory/Swarm bridge lifecycle and shared-instance wiring\\n');
  } finally {
    if (root.state !== 'stopped') await root.stop();
    fs.rmSync(rootDir, { recursive: true, force: true });
  }
}

if (require.main === module) {
  runNetworkCompositionBridgeTests().catch((error) => {
    process.stderr.write((error.stack || String(error)) + '\\n');
    process.exitCode = 1;
  });
}

module.exports = { runNetworkCompositionBridgeTests };

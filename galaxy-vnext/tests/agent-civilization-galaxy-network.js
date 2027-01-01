'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { NodeIdentity } = require('../agents/network/nodeIdentity');
const { NodeRegistry } = require('../agents/network/nodeRegistry');
const { GalaxyNetwork } = require('../network');
const { LoopbackDiscovery } = require('../agents/network/loopbackDiscovery');
const { createCivilizationNetworkBridge } = require('../civilization/networkBridge');

const sleep = (ms) => new Promise(resolve => setTimeout(resolve, ms));

async function waitFor(predicate, timeoutMs = 7000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const value = predicate();
    if (value) return value;
    await sleep(25);
  }
  throw new Error('timed out waiting for authenticated Galaxy Network presence');
}

async function main() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'galaxy-civ-network-'));
  const discoveryDirectory = path.join(root, 'discovery');
  const nodes = [];
  const bridges = [];
  try {
    function createNode(name) {
      const base = path.join(root, name);
      fs.mkdirSync(base, { recursive: true, mode: 0o700 });
      const identity = NodeIdentity.loadOrCreate(path.join(base, 'identity.json'), {
        profile: { capabilities: ['civilization-presence'], roles: ['civilization-node'] },
      });
      const registry = new NodeRegistry({ filePath: path.join(base, 'registry.json') });
      const network = new GalaxyNetwork({
        identity,
        registry,
        host: '127.0.0.1',
        port: 0,
        refreshIntervalMs: 60000,
        pathProbeIntervalMs: 60000,
        handshakeTimeoutMs: 3000,
      });
      const discovery = new LoopbackDiscovery({
        identity,
        registry,
        network,
        discoveryDirectory,
        intervalMs: 150,
        timeoutMs: 1200,
      });
      const node = { identity, registry, network, discovery };
      nodes.push(node);
      return node;
    }

    const a = createNode('node-a');
    const b = createNode('node-b');
    await a.discovery.start();
    await b.discovery.start();

    await waitFor(() =>
      a.network.directory.get(b.identity.id) &&
      b.network.directory.get(a.identity.id) &&
      a.network.secureChannels.get(b.identity.id)?.state === 'established' &&
      a.network.secureChannels.get(b.identity.id)?.localHelloAcknowledged === true &&
      b.network.secureChannels.get(a.identity.id)?.state === 'established' &&
      b.network.secureChannels.get(a.identity.id)?.localHelloAcknowledged === true
    );

    assert.equal(a.registry.find(b.identity.id).authenticated, true);
    assert.equal(b.registry.find(a.identity.id).authenticated, true);

    const bridgeA = createCivilizationNetworkBridge({
      network: a.network,
      civilizationProvider: () => [{ civilizationId: 'civ-a', name: 'A', agentCount: 1 }],
      agentProvider: () => [{ agentId: 'agent-a', civilizationId: 'civ-a', role: 'scout', capabilities: ['survey'] }],
    });
    const bridgeB = createCivilizationNetworkBridge({
      network: b.network,
      civilizationProvider: () => [{ civilizationId: 'civ-b', name: 'B', agentCount: 1 }],
      agentProvider: () => [{ agentId: 'agent-b', civilizationId: 'civ-b', role: 'builder', capabilities: ['build'] }],
    });
    bridges.push(bridgeA, bridgeB);
    assert.equal(bridgeA.start().ok, true);
    assert.equal(bridgeB.start().ok, true);

    const [sentA, sentB] = await Promise.all([bridgeA.publishAll(), bridgeB.publishAll()]);
    assert.equal(sentA.sent, 1);
    assert.equal(sentB.sent, 1);
    assert.equal(sentA.failed, 0);
    assert.equal(sentB.failed, 0);

    const presenceAtA = await waitFor(() => bridgeA.getPeerPresence(b.identity.id));
    const presenceAtB = await waitFor(() => bridgeB.getPeerPresence(a.identity.id));
    assert.equal(presenceAtA.civilizations[0].civilizationId, 'civ-b');
    assert.equal(presenceAtA.agents[0].agentId, 'agent-b');
    assert.equal(presenceAtB.civilizations[0].civilizationId, 'civ-a');
    assert.equal(presenceAtB.agents[0].agentId, 'agent-a');

    assert.equal(bridgeA.health().ok, true);
    assert.equal(bridgeB.health().ok, true);
    process.stdout.write('PASS: real two-node Galaxy Network secure presence integration (14 assertions)\\n');
  } finally {
    for (const bridge of bridges) {
      try { bridge.stop(); } catch (_) {}
    }
    for (const node of nodes.reverse()) {
      try { await node.discovery.stop(); } catch (_) {}
      try { node.registry.close(); } catch (_) {}
    }
    fs.rmSync(root, { recursive: true, force: true });
  }
}

main().catch(error => {
  process.stderr.write(String(error && error.stack || error) + '\\n');
  process.exitCode = 1;
});

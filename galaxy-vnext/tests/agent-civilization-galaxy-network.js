'use strict';

const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { NodeIdentity } = require('../agents/network/nodeIdentity');
const {
  NodeIdentityLifecycle,
  IDENTITY_ENROLL_CONTEXT,
  IDENTITY_NODE_PROOF_CONTEXT,
  identityKeyFingerprint,
  signIdentityLifecyclePayload,
} = require('../agents/network/nodeIdentityLifecycle');
const { NodeRegistry } = require('../agents/network/nodeRegistry');
const { GalaxyNetwork } = require('../network');
const { EventBus } = require('../events/eventBus');
const { LoopbackDiscovery } = require('../agents/network/loopbackDiscovery');
const { createCivilizationNetworkBridge } = require('../civilization/networkBridge');


function createOwnerEnrolledLifecycle(base, identity) {
  const owner = crypto.generateKeyPairSync('ed25519');
  const ownerPublicKeyPem = owner.publicKey.export({ type: 'spki', format: 'pem' }).toString();
  const lifecycle = new NodeIdentityLifecycle({
    filePath: path.join(base, 'identity-lifecycle.json'),
    identity,
    ownerPublicKeyPem,
  });
  const issuedAt = new Date().toISOString();
  const expiresAt = new Date(Date.now() + 60 * 60 * 1000).toISOString();
  const nonce = crypto.randomBytes(16).toString('hex');
  const payload = {
    schemaVersion: 'galnet-identity-enroll-v1',
    nodeId: identity.id,
    publicKeyPem: identity.publicKeyPem,
    profile: identity.profile,
    ownerKeyFingerprint: identityKeyFingerprint(ownerPublicKeyPem),
    sequence: 1,
    issuedAt,
    expiresAt,
    nonce,
  };
  const result = lifecycle.enroll({
    sequence: 1,
    issuedAt,
    expiresAt,
    nonce,
    ownerSignature: signIdentityLifecyclePayload(owner.privateKey, IDENTITY_ENROLL_CONTEXT, payload),
    nodeSignature: signIdentityLifecyclePayload(identity.privateKey, IDENTITY_NODE_PROOF_CONTEXT, payload),
  });
  assert.equal(result.accepted, true, 'node identity must be owner-authorized before network start');
  assert.equal(lifecycle.resolve(identity.id).status, 'active');
  return lifecycle;
}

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
      const identityLifecycle = createOwnerEnrolledLifecycle(base, identity);
      const network = new GalaxyNetwork({
        identity,
        identityLifecycle,
        registry,
        host: '127.0.0.1',
        port: 0,
        refreshIntervalMs: 60000,
        pathProbeIntervalMs: 60000,
        handshakeTimeoutMs: 3000,
      });
      const discovery = new LoopbackDiscovery({
        identity,
        identityLifecycle,
        registry,
        network,
        discoveryDirectory,
        intervalMs: 150,
        timeoutMs: 1200,
      });
      const node = { identity, identityLifecycle, registry, network, discovery };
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

    assert.equal(a.identityLifecycle.resolve(a.identity.id).status, 'active');
    assert.equal(b.identityLifecycle.resolve(b.identity.id).status, 'active');
    assert.equal(a.registry.find(b.identity.id).authenticated, true);
    assert.equal(b.registry.find(a.identity.id).authenticated, true);

    const eventBusA = new EventBus();
    const eventBusB = new EventBus();
    let agentsA = [{ agentId: 'agent-a', civilizationId: 'civ-a', role: 'scout', capabilities: ['survey'] }];
    const bridgeA = createCivilizationNetworkBridge({
      network: a.network,
      eventBus: eventBusA,
      civilizationProvider: () => [{ civilizationId: 'civ-a', name: 'A', agentCount: agentsA.length }],
      agentProvider: () => agentsA,
    });
    const bridgeB = createCivilizationNetworkBridge({
      network: b.network,
      eventBus: eventBusB,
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
    assert.throws(() => { presenceAtA.agents[0].agentId = 'agent-forged'; }, TypeError);
    assert.equal(presenceAtB.civilizations[0].civilizationId, 'civ-a');
    assert.equal(presenceAtB.agents[0].agentId, 'agent-a');

    // Replayed authenticated envelopes must not roll peer presence backwards.
    a.network.emit('secure-message', {
      from: b.identity.id,
      value: {
        protocol: 'galaxy-civilization/1', type: 'civilization_presence',
        senderNodeId: b.identity.id, sentAt: Date.now(), sequence: 1,
        data: {
          civilizations: [{ civilizationId: 'civ-forged', name: 'Replay', agentCount: 99 }],
          agents: [{ agentId: 'agent-forged', civilizationId: 'civ-forged' }],
        },
      },
    });
    assert.equal(bridgeA.getPeerPresence(b.identity.id).civilizations[0].civilizationId, 'civ-b');
    // Even a higher sequence is rejected when its envelope timestamp is stale.
    a.network.emit('secure-message', {
      from: b.identity.id,
      value: {
        protocol: 'galaxy-civilization/1', type: 'civilization_presence',
        senderNodeId: b.identity.id, sentAt: Date.now() - 10 * 60 * 1000, sequence: 999,
        data: {
          civilizations: [{ civilizationId: 'civ-stale', name: 'Stale', agentCount: 99 }],
          agents: [],
        },
      },
    });
    assert.equal(bridgeA.getPeerPresence(b.identity.id).civilizations[0].civilizationId, 'civ-b');

    // A newly authenticated peer session starts a fresh replay window. A peer
    // process may legitimately restart its outbound sequence at one.
    a.network.emit('secure-peer-established', { nodeId: b.identity.id, sessionId: a.network.secureChannels.get(b.identity.id).health().sessionId });
    a.network.emit('secure-message', {
      from: b.identity.id,
      value: {
        protocol: 'galaxy-civilization/1', type: 'civilization_presence',
        senderNodeId: b.identity.id, sentAt: Date.now(), sequence: 1,
        data: {
          civilizations: [{ civilizationId: 'civ-b-reconnected', name: 'B Reconnected', agentCount: 1 }],
          agents: [{ agentId: 'agent-b', civilizationId: 'civ-b-reconnected' }],
        },
      },
    });
    assert.equal(bridgeA.getPeerPresence(b.identity.id).civilizations[0].civilizationId, 'civ-b-reconnected');

    assert.equal(bridgeA.health().ok, true);
    assert.equal(bridgeB.health().ok, true);

    // A committed Kernel lifecycle event refreshes the advertised snapshot
    // without requiring an explicit caller to invoke publishAll().
    agentsA = agentsA.concat([{
      agentId: 'agent-a2', civilizationId: 'civ-a', role: 'researcher', capabilities: ['research'],
    }]);
    eventBusA.publish({ type: 'agent.spawned', payload: { agentId: 'agent-a2' } });
    const refreshedPresenceAtB = await waitFor(() => {
      const presence = bridgeB.getPeerPresence(a.identity.id);
      return presence && presence.agents.length === 2 ? presence : null;
    });
    assert.equal(refreshedPresenceAtB.agents.some(agent => agent.agentId === 'agent-a2'), true);

    // Blocked or path-suspect peers must immediately lose cached presence,
    // even while their discovery-directory entry has not expired.
    a.network.emit('peer-blocked', { nodeId: b.identity.id, reason: 'test-block' });
    assert.equal(bridgeA.getPeerPresence(b.identity.id), null);
    assert.equal(bridgeA.health().peerPresenceCount, 0);
    assert.equal(bridgeA.health().quarantinedPeerCount, 1);
    a.network.emit('secure-message', {
      from: b.identity.id,
      value: {
        protocol: 'galaxy-civilization/1', type: 'civilization_presence',
        senderNodeId: b.identity.id, sentAt: Date.now(), sequence: 1,
        data: {
          civilizations: [{ civilizationId: 'civ-b-blocked-delayed', name: 'Blocked Delayed', agentCount: 1 }],
          agents: [{ agentId: 'agent-b', civilizationId: 'civ-b-blocked-delayed' }],
        },
      },
    });
    assert.equal(bridgeA.getPeerPresence(b.identity.id), null);
    a.network.emit('secure-peer-established', { nodeId: b.identity.id, sessionId: a.network.secureChannels.get(b.identity.id).health().sessionId });
    assert.equal(bridgeA.health().quarantinedPeerCount, 0);
    a.network.emit('secure-message', {
      from: b.identity.id,
      value: {
        protocol: 'galaxy-civilization/1', type: 'civilization_presence',
        senderNodeId: b.identity.id, sentAt: Date.now(), sequence: 1,
        data: {
          civilizations: [{ civilizationId: 'civ-b-recovered', name: 'B Recovered', agentCount: 1 }],
          agents: [{ agentId: 'agent-b', civilizationId: 'civ-b-recovered' }],
        },
      },
    });
    assert.equal(bridgeA.getPeerPresence(b.identity.id).civilizations[0].civilizationId, 'civ-b-recovered');
    a.network.emit('peer-path-suspect', { nodeId: b.identity.id, missedProbes: 3 });
    assert.equal(bridgeA.getPeerPresence(b.identity.id), null);
    assert.equal(bridgeA.health().quarantinedPeerCount, 1);
    // A path-suspect peer stays quarantined even if a delayed secure-message
    // event arrives while the old channel object still reports established.
    a.network.emit('secure-message', {
      from: b.identity.id,
      value: {
        protocol: 'galaxy-civilization/1', type: 'civilization_presence',
        senderNodeId: b.identity.id, sentAt: Date.now(), sequence: 2,
        data: {
          civilizations: [{ civilizationId: 'civ-b-after-suspect', name: 'Stale Path', agentCount: 1 }],
          agents: [{ agentId: 'agent-b', civilizationId: 'civ-b-after-suspect' }],
        },
      },
    });
    assert.equal(bridgeA.getPeerPresence(b.identity.id), null);
    // An establishment notification without an established channel cannot
    // clear quarantine. Restoring the authenticated channel models a new
    // handshake and is the only event allowed to open the replay window.
    const pathChannel = a.network.secureChannels.get(b.identity.id);
    a.network.secureChannels.delete(b.identity.id);
    a.network.emit('secure-peer-established', { nodeId: b.identity.id, sessionId: 'synthetic-no-channel' });
    assert.equal(bridgeA.health().quarantinedPeerCount, 1);
    a.network.secureChannels.set(b.identity.id, pathChannel);
    a.network.emit('secure-peer-established', { nodeId: b.identity.id, sessionId: 'stale-session-id' });
    assert.equal(bridgeA.health().quarantinedPeerCount, 1);
    a.network.emit('secure-peer-established', {
      nodeId: b.identity.id,
      sessionId: a.network.secureChannels.get(b.identity.id).health().sessionId,
    });
    assert.equal(bridgeA.health().quarantinedPeerCount, 0);
    a.network.emit('secure-message', {
      from: b.identity.id,
      value: {
        protocol: 'galaxy-civilization/1', type: 'civilization_presence',
        senderNodeId: b.identity.id, sentAt: Date.now(), sequence: 1,
        data: {
          civilizations: [{ civilizationId: 'civ-b-path-recovered', name: 'B Path Recovered', agentCount: 1 }],
          agents: [{ agentId: 'agent-b', civilizationId: 'civ-b-path-recovered' }],
        },
      },
    });
    // Once the real channel is established and the authenticated event is
    // accepted, the peer can publish a fresh sequence in the new session.
    assert.equal(
      bridgeA.getPeerPresence(b.identity.id).civilizations[0].civilizationId,
      'civ-b-path-recovered',
    );

    // A message event without a currently established secure channel is not
    // sufficient evidence of an authenticated peer.
    const savedChannel = a.network.secureChannels.get(b.identity.id);
    a.network.secureChannels.delete(b.identity.id);
    a.network.emit('secure-message', {
      from: b.identity.id,
      value: {
        protocol: 'galaxy-civilization/1', type: 'civilization_presence',
        senderNodeId: b.identity.id, sentAt: Date.now(), sequence: 1,
        data: { civilizations: [{ civilizationId: 'civ-unsecured' }], agents: [] },
      },
    });
    assert.equal(bridgeA.getPeerPresence(b.identity.id), null);
    a.network.secureChannels.set(b.identity.id, savedChannel);

    // Expired peers must not leave stale civilization/agent presence retained.
    a.network.directory.prune(Date.now() + 10 * 60 * 1000);
    assert.equal(bridgeA.getPeerPresence(b.identity.id), null);
    assert.equal(bridgeA.health().peerPresenceCount, 0);
    assert.equal(bridgeA.health().quarantinedPeerCount, 0);

    // Stopping the bridge detaches Kernel event listeners; later lifecycle
    // events must not publish from a stopped node.
    assert.equal(bridgeA.stop().started, false);
    agentsA = agentsA.concat([{
      agentId: 'agent-a3', civilizationId: 'civ-a', role: 'engineer', capabilities: ['build'],
    }]);
    eventBusA.publish({ type: 'agent.spawned', payload: { agentId: 'agent-a3' } });
    await sleep(100);
    assert.equal(bridgeB.getPeerPresence(a.identity.id).agents.length, 2);

    process.stdout.write('PASS: real two-node Galaxy Network secure presence integration (44 assertions)\\n');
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

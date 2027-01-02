'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { NodeIdentity, PeerDirectory, GalaxyNetwork } = require('../network');
const { SecureChannel } = require('../network/secureChannel');

function test(name, fn) {
  fn();
  process.stdout.write('PASS ' + name + '\n');
}

const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'galaxy-net-'));
try {
  test('persistent Ed25519 node identity is stable and private', () => {
    const file = path.join(temp, 'node', 'identity.json');
    const first = NodeIdentity.loadOrCreate(file);
    const second = NodeIdentity.loadOrCreate(file);
    assert.equal(first.nodeId, second.nodeId);
    assert.equal(fs.statSync(file).mode & 0o777, 0o600);
    assert.equal(first.publicKeyPem, second.publicKeyPem);
  });

  test('GAL-NET remains independent, loopback-only by default and relay opt-in', () => {
    const network = new GalaxyNetwork();
    assert.equal(network.host, '127.0.0.1');
    assert.equal(network.relayForwarder, null);
    assert.equal(network.state, 'stopped', 'constructing GAL-NET never starts a listener');
    assert.equal(typeof network.sendViaRelay, 'function');
    const exports = require('../network');
    assert.equal(exports.VpnModeService, undefined, 'VPN remains a separate unimplemented mode');
    assert.equal(exports.OnionModeService, undefined, 'onion remains a separate unimplemented mode');
    const source = fs.readFileSync(require.resolve('../network/index'), 'utf8');
    assert.doesNotMatch(source, /require\(['"][^'"]*kernel/i,
      'GAL-NET must not depend on SimulationKernel');
  });

  test('signed peer advertisement is verified and indexed', () => {
    const identity = NodeIdentity.loadOrCreate();
    const directory = new PeerDirectory();
    const ad = identity.createAdvertisement({ host: '127.0.0.1', port: 4100, capabilities: ['agent-factory'] });
    const result = directory.accept(ad);
    assert.equal(result.accepted, true);
    assert.equal(result.isNew, true);
    assert.equal(directory.get(identity.nodeId).capabilities[0], 'agent-factory');
  });

  test('peer advertisement replay is rejected', () => {
    const identity = NodeIdentity.loadOrCreate();
    const directory = new PeerDirectory();
    const ad = identity.createAdvertisement({ host: '127.0.0.1', port: 4101 });
    assert.equal(directory.accept(ad).accepted, true);
    assert.deepEqual(directory.accept(ad), { accepted: false, reason: 'replay' });
  });

  test('tampered and expired advertisements are rejected', () => {
    const identity = NodeIdentity.loadOrCreate();
    const directory = new PeerDirectory();
    const ad = identity.createAdvertisement({ host: '127.0.0.1', port: 4102, now: 1000, ttlMs: 5000 });
    assert.equal(directory.accept({ ...ad, host: '127.0.0.2' }, { now: 2000 }).accepted, false);
    assert.equal(directory.accept(ad, { now: 7000 }).accepted, false);
  });

  test('node ID cannot be substituted for a different public key', () => {
    const first = NodeIdentity.loadOrCreate();
    const second = NodeIdentity.loadOrCreate();
    const ad = first.createAdvertisement({ host: '127.0.0.1', port: 4103 });
    assert.equal(PeerDirectory && NodeIdentity.verifyAdvertisement({ ...ad, nodeId: second.nodeId }), false);
  });

  test('directory enforces capacity and removes expired peers', () => {
    const directory = new PeerDirectory({ maxPeers: 1 });
    const a = NodeIdentity.loadOrCreate().createAdvertisement({ host: '127.0.0.1', port: 4104, now: 1000, ttlMs: 5000 });
    const b = NodeIdentity.loadOrCreate().createAdvertisement({ host: '127.0.0.1', port: 4105, now: 1000, ttlMs: 5000 });
    assert.equal(directory.accept(a, { now: 2000 }).accepted, true);
    assert.equal(directory.accept(b, { now: 2000 }).reason, 'directory_full');
    directory.prune(7000);
    assert.equal(directory.stats().peerCount, 0);
    assert.equal(directory.accept(b, { now: 7000 }).accepted, false);
  });

  test('legacy AI Galaxy agent records migrate into the canonical Agent Factory', () => {
    const { createAgentFactory } = require('../agents/factory/agentFactory');
    const factory = createAgentFactory({ registryPath: path.join(temp, 'legacy-agent-registry.json') });
    const result = factory.importLegacyAgents([
      { id: 'legacy-scout-01', name: 'Old Scout', power: 0.72, experience: 19, loyalty: 'Aurora' },
      { id: 'legacy-builder-02', name: 'Old Builder', role: 'builder', power: 0.81, experience: 44 },
      { id: 'legacy-scout-01', name: 'Duplicate Scout' },
      { id: '../unsafe-id', name: 'Invalid ID' },
    ]);
    assert.equal(result.imported.length, 2);
    assert.equal(result.imported[0].role, 'analyst');
    assert.equal(result.imported[1].role, 'worker');
    assert.equal(result.skipped.length, 1);
    assert.equal(result.rejected.length, 1);
    const migrated = factory.registry.find('legacy-scout-01');
    assert.equal(migrated.creationMetadata.sourceTemplate, 'legacy-agent-import');
    assert.equal(migrated.configuration.legacy.empireId, '');
    assert.equal(migrated.configuration.legacy.power, 0.72);
    assert.equal(migrated.configuration.legacy.experience, 19);
  });

  test('historical P2P peer records become untrusted bootstrap hints only', () => {
    const network = new GalaxyNetwork({
      legacyPeers: [
        { nodeId: 'legacy-peer-1', address: '127.0.0.1', port: 4210, lastSeen: 1234, connected: true },
        { nodeId: 'invalid-peer', address: ' ', port: 0 },
      ],
    });
    assert.equal(network.legacyPeerCandidates.size, 1);
    assert.equal(network.seedNodes.length, 1);
    assert.equal(network.seedNodes[0].host, '127.0.0.1');
    assert.equal(network.legacyPeerCandidates.get('127.0.0.1:4210').trust, 'unverified');
    assert.equal(network.directory.list().length, 0, 'legacy records are never trusted as authenticated peers');
  });


  test('X25519 authenticated handshake derives matching AES-GCM channels', () => {
    const alice = NodeIdentity.loadOrCreate();
    const bob = NodeIdentity.loadOrCreate();
    const alicePeer = { nodeId: bob.nodeId, publicKeyPem: bob.publicKeyPem };
    const bobPeer = { nodeId: alice.nodeId, publicKeyPem: alice.publicKeyPem };
    const aliceChannel = new SecureChannel(alice, alicePeer);
    const bobChannel = new SecureChannel(bob, bobPeer);
    const aliceHello = aliceChannel.createHello();
    const bobHello = bobChannel.createHello();
    const aliceResult = aliceChannel.acceptHello(bobHello);
    const bobResult = bobChannel.acceptHello(aliceHello);
    assert.equal(aliceResult.accepted, true);
    assert.equal(bobResult.accepted, true);
    assert.equal(aliceChannel.health().sessionId, bobChannel.health().sessionId);
    const envelope = aliceChannel.encrypt({ type: 'agent.task', payload: { id: 'task-1' } });
    const opened = bobChannel.decrypt(envelope);
    assert.equal(opened.accepted, true);
    assert.deepEqual(opened.value, { type: 'agent.task', payload: { id: 'task-1' } });
    assert.equal(bobChannel.decrypt(envelope).reason, 'replay');
  });

  test('secure channel rejects identity substitution, tampering and replayed hellos', () => {
    const alice = NodeIdentity.loadOrCreate();
    const bob = NodeIdentity.loadOrCreate();
    const mallory = NodeIdentity.loadOrCreate();
    const channel = new SecureChannel(alice, { nodeId: bob.nodeId, publicKeyPem: bob.publicKeyPem });
    const forged = new SecureChannel(mallory, { nodeId: alice.nodeId, publicKeyPem: alice.publicKeyPem }).createHello();
    assert.equal(channel.acceptHello(forged).accepted, false);
    const bobChannel = new SecureChannel(bob, { nodeId: alice.nodeId, publicKeyPem: alice.publicKeyPem });
    const hello = bobChannel.createHello();
    const first = channel.acceptHello(hello);
    assert.equal(first.accepted, true);
    const duplicate = channel.acceptHello(hello);
    assert.equal(duplicate.accepted, true);
    assert.equal(duplicate.duplicate, true);
    assert.deepEqual(duplicate.response, channel.localHello,
      'an exact duplicate hello returns the cached response for safe UDP retransmission');
    const aliceChannel = new SecureChannel(alice, { nodeId: bob.nodeId, publicKeyPem: bob.publicKeyPem });
    aliceChannel.acceptHello(bobChannel.localHello);
    const packet = aliceChannel.encrypt({ value: 7 });
    assert.equal(channel.decrypt({ ...packet, ciphertext: Buffer.from('tampered').toString('base64') }).accepted, false);
  });

  test('network capability advertisement composes with Domain 4 factory metadata', () => {
    const network = new GalaxyNetwork({
      identity: NodeIdentity.loadOrCreate(),
      port: 4106,
      capabilityProvider: () => ['galaxy-node', 'agent-factory', 'agent-specialization'],
    });
    const ad = network.advertisement();
    assert.deepEqual(ad.capabilities, ['galaxy-node', 'agent-factory', 'agent-specialization']);
    assert.equal(NodeIdentity.verifyAdvertisement(ad), true);
  });
} finally {
  fs.rmSync(temp, { recursive: true, force: true });
}

async function testIngressAdmissionLimits() {
  const network = new GalaxyNetwork({ ingressRateLimitPerMinute: 2, maxIngressRateSources: 2 });
  let helloCount = 0;
  network._handleSecureHello = () => { helloCount += 1; };
  const hello = Buffer.from(JSON.stringify({ type: 'SECURE_HELLO', hello: {} }));
  await network._onMessage(hello, { address: '192.0.2.10', port: 41001 });
  await network._onMessage(hello, { address: '192.0.2.10', port: 41002 });
  await network._onMessage(hello, { address: '192.0.2.10', port: 41003 });
  assert.equal(helloCount, 2, 'changing UDP source ports must not bypass per-address admission');
  assert.equal(network.health().ingressAdmission.rateLimited, 1);
  await network._onMessage(hello, { address: '192.0.2.11', port: 41004 });
  await network._onMessage(hello, { address: '192.0.2.12', port: 41005 });
  assert.ok(network.health().ingressAdmission.trackedSources <= 2,
    'source tracking remains bounded under address churn');
  await network._onMessage(hello, null);
  assert.equal(network.health().ingressAdmission.invalidSource, 1);
  await network.stop();
  assert.equal(network.health().ingressAdmission.trackedSources, 0,
    'source admission state is cleared on shutdown');
  process.stdout.write('PASS bounded per-source UDP ingress admission\\n');
}

async function testEncryptedUdpTransport() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'galaxy-secure-udp-'));
  const left = new GalaxyNetwork({ host: '127.0.0.1', port: 0, identityPath: path.join(root, 'left.json') });
  const right = new GalaxyNetwork({ host: '127.0.0.1', port: 0, identityPath: path.join(root, 'right.json') });
  try {
    await left.start();
    right.seedNodes.push({ host: '127.0.0.1', port: left.port });
    await right.start();
    const deadline = Date.now() + 2000;
    while (Date.now() < deadline &&
      (!left.directory.get(right.identity.nodeId) || !right.directory.get(left.identity.nodeId))) {
      await new Promise((resolve) => setTimeout(resolve, 15));
    }
    assert.ok(left.directory.get(right.identity.nodeId));
    assert.ok(right.directory.get(left.identity.nodeId));
    const received = new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('encrypted UDP delivery timed out')), 3000);
      right.once('secure-message', (message) => {
        clearTimeout(timer);
        resolve(message);
      });
    });
    const sent = await left.sendSecure(right.identity.nodeId, { type: 'civilization.agent-event', payload: { agentId: 'agent-7' } });
    assert.equal(sent.sent, true);
    const message = await received;
    assert.equal(message.from, left.identity.nodeId);
    assert.deepEqual(message.value, {
      type: 'civilization.agent-event',
      payload: { agentId: 'agent-7' },
    });
    assert.equal(left.health().secureChannels, 1);
    assert.equal(right.health().secureChannels, 1);
    process.stdout.write('PASS live UDP peer handshake and encrypted message delivery\\n');
  } finally {
    await Promise.all([left.stop(), right.stop()]);
    fs.rmSync(root, { recursive: true, force: true });
  }
}

testEncryptedUdpTransport()
  .then(testIngressAdmissionLimits)
  .catch((error) => {
    process.stderr.write((error.stack || String(error)) + '\\n');
    process.exitCode = 1;
  });

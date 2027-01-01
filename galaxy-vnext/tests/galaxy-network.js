'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { NodeIdentity, PeerDirectory, GalaxyNetwork } = require('../network');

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

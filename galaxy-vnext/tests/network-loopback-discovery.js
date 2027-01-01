'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { NodeIdentity } = require('../agents/network/nodeIdentity');
const { NodeRegistry } = require('../agents/network/nodeRegistry');
const { LoopbackDiscovery } = require('../agents/network/loopbackDiscovery');

async function runNetworkLoopbackDiscoveryTests() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'galaxy-loopback-discovery-'));
  const leftDir = path.join(root, 'left');
  const rightDir = path.join(root, 'right');
  fs.mkdirSync(leftDir, { recursive: true });
  fs.mkdirSync(rightDir, { recursive: true });
  const leftIdentity = NodeIdentity.loadOrCreate(path.join(leftDir, 'identity.json'), {
    profile: { capabilities: ['compute', 'agent-execution'], roles: ['worker'] },
  });
  const rightIdentity = NodeIdentity.loadOrCreate(path.join(rightDir, 'identity.json'), {
    profile: { capabilities: ['inference', 'storage'], roles: ['provider', 'relay-candidate'] },
  });
  const leftRegistryPath = path.join(leftDir, 'registry.json');
  const rightRegistryPath = path.join(rightDir, 'registry.json');
  const leftRegistry = new NodeRegistry({ filePath: leftRegistryPath });
  const rightRegistry = new NodeRegistry({ filePath: rightRegistryPath });
  const discoveryDirectory = path.join(root, 'loopback-registry');
  const left = new LoopbackDiscovery({ identity: leftIdentity, registry: leftRegistry, discoveryDirectory, intervalMs: 50, timeoutMs: 5000 });
  const right = new LoopbackDiscovery({ identity: rightIdentity, registry: rightRegistry, discoveryDirectory, intervalMs: 50, timeoutMs: 5000 });
  try {
    assert.notEqual(leftIdentity.id, rightIdentity.id, 'nodes must have distinct cryptographic identities');
    assert.equal(NodeIdentity.verifyIdentity(leftIdentity), true);
    assert.equal(NodeIdentity.verifyIdentity(rightIdentity), true);
    const signedAdvertisement = rightIdentity.createAdvertisement({ port: 12345 });
    assert.equal(NodeIdentity.verifyAdvertisement(signedAdvertisement), true, 'peer advertisement is signed by its Ed25519 identity');
    assert.equal(NodeIdentity.verifyAdvertisement({ ...signedAdvertisement, capabilities: ['forged'] }), false,
      'tampered advertisement must fail signature verification');
    assert.equal(fs.statSync(path.join(leftDir, 'identity.json')).mode & 0o777, 0o600);
    const reloadedLeftIdentity = NodeIdentity.loadOrCreate(path.join(leftDir, 'identity.json'));
    const reloadedRightIdentity = NodeIdentity.loadOrCreate(path.join(rightDir, 'identity.json'));
    assert.equal(reloadedLeftIdentity.id, leftIdentity.id, 'identity survives process restart');
    assert.equal(reloadedRightIdentity.id, rightIdentity.id, 'second identity survives process restart');
    assert.deepEqual(reloadedLeftIdentity.profile, leftIdentity.profile, 'identity profile persists');
    const symlinkTarget = path.join(root, 'symlink-target');
    fs.mkdirSync(symlinkTarget);
    const symlinkDirectory = path.join(root, 'symlink-discovery');
    fs.symlinkSync(symlinkTarget, symlinkDirectory, 'dir');
    const symlinkDiscovery = new LoopbackDiscovery({
      identity: NodeIdentity.create(), registry: new NodeRegistry({ filePath: path.join(root, 'symlink-registry.json') }),
      discoveryDirectory: symlinkDirectory,
    });
    await assert.rejects(symlinkDiscovery.start(), /must be a real directory|EEXIST|file exists/i,
      'discovery refuses symlinked shared directories');
    assert.equal(symlinkDiscovery.network.state, 'stopped');
    await Promise.all([left.start(), right.start()]);
    const discoveryDeadline = Date.now() + 3000;
    while (Date.now() < discoveryDeadline &&
      (!leftRegistry.find(rightIdentity.id) || !rightRegistry.find(leftIdentity.id))) {
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    const leftFound = leftRegistry.find(rightIdentity.id);
    assert.ok(leftFound, 'left node must automatically discover right node');
    assert.equal(leftFound.nodeId, rightIdentity.id);
    assert.equal(leftFound.authenticated, true, 'registry entry follows authenticated signed handshake');
    assert.ok(right.network.directory.get(leftIdentity.id), 'right node must discover left node from the signed reply');
    assert.equal(rightRegistry.find(leftIdentity.id).publicKeyPem, leftIdentity.publicKeyPem);
    assert.equal(leftRegistry.find(rightIdentity.id).publicKeyPem, rightIdentity.publicKeyPem);

    const restoredLeft = new NodeRegistry({ filePath: leftRegistryPath });
    const restoredRight = new NodeRegistry({ filePath: rightRegistryPath });
    assert.equal(restoredLeft.find(rightIdentity.id).nodeId, rightIdentity.id);
    assert.equal(restoredRight.find(leftIdentity.id).nodeId, leftIdentity.id);
    assert.equal(restoredLeft.list().length, 1);
    assert.equal(restoredRight.list().length, 1);

    const forged = { ...leftFound[0], id: 'f'.repeat(64), nodeId: 'f'.repeat(64) };
    assert.throws(() => restoredLeft.register(forged), /identity|validation/i);
    assert.throws(() => restoredLeft.register({ ...leftFound[0], authenticated: false }), /identity|validation/i);
    const before = restoredLeft.find(rightIdentity.id);
    assert.throws(() => restoredLeft.update(rightIdentity.id, { publicKeyPem: leftIdentity.publicKeyPem }), /unsupported/i);
    const updated = restoredLeft.update(rightIdentity.id, { lastSeenAt: Date.now() });
    assert.ok(updated.lastSeenAt >= before.lastSeenAt, 'registry update refreshes observation metadata');
    assert.equal(restoredLeft.find(rightIdentity.id).publicKeyPem, before.publicKeyPem);
    const temporaryIdentity = NodeIdentity.create({ profile: { capabilities: ['temporary'], roles: ['test'] } });
    const temporaryAdvertisement = temporaryIdentity.createAdvertisement({ host: '127.0.0.1', port: 45999 });
    const temporaryRecord = { ...temporaryAdvertisement, id: temporaryIdentity.id, authenticated: true };
    assert.equal(NodeIdentity.verifyIdentity(temporaryRecord), true, 'temporary registry identity key binding is valid');
    assert.equal(typeof temporaryRecord.host, 'string');
    assert.ok(Number.isInteger(temporaryRecord.port) && temporaryRecord.port > 0);
    assert.ok(Number.isSafeInteger(temporaryRecord.expiresAt));
    assert.ok(Array.isArray(temporaryRecord.capabilities));
    assert.equal(temporaryRecord.authenticated, true);
    restoredLeft.register(temporaryRecord);
    assert.equal(restoredLeft.find(temporaryIdentity.id).nodeId, temporaryIdentity.id);
    assert.equal(restoredLeft.remove(temporaryIdentity.id), true);
    assert.equal(restoredLeft.find(temporaryIdentity.id), null);
    assert.equal(restoredLeft.remove(temporaryIdentity.id), false);

    const thirdIdentity = NodeIdentity.create({ profile: { capabilities: ['test'], roles: ['observer'] } });
    const thirdAdvertisement = thirdIdentity.createAdvertisement({ host: '127.0.0.1', port: 12346 });
    const registeredThird = restoredLeft.register({ ...thirdAdvertisement, authenticated: true });
    assert.equal(restoredLeft.find(thirdIdentity.id).nodeId, thirdIdentity.id, 'registry register/find works');
    const updatedThird = restoredLeft.update(thirdIdentity.id, { lastSeenAt: Date.now() });
    assert.ok(updatedThird.lastSeenAt > 0, 'registry update persists observation metadata');
    assert.equal(restoredLeft.remove(thirdIdentity.id), true, 'registry remove reports successful removal');
    assert.equal(restoredLeft.find(thirdIdentity.id), null, 'removed peer is absent');
    process.stdout.write('PASS Domain 11 loopback identity, signed handshake, registry and restart persistence\n');
  } finally {
    await Promise.all([left.stop(), right.stop()]);
    leftRegistry.close();
    rightRegistry.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
}

if (require.main === module) {
  runNetworkLoopbackDiscoveryTests().catch((error) => {
    process.stderr.write((error.stack || String(error)) + '\n');
    process.exitCode = 1;
  });
}

module.exports = { runNetworkLoopbackDiscoveryTests };

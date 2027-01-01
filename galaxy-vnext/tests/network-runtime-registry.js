'use strict';

const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { GalaxyNetwork, NodeIdentity: RuntimeNodeIdentity } = require('../network');
const { NodeIdentity } = require('../agents/network/nodeIdentity');
const { NodeRegistry } = require('../agents/network/nodeRegistry');

function sleep(ms) { return new Promise((resolve) => setTimeout(resolve, ms)); }

async function runNetworkRuntimeRegistryTests() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'galaxy-runtime-node-registry-'));
  const legacyIdentityPath = path.join(root, 'legacy-runtime-identity.json');
  const legacyPair = crypto.generateKeyPairSync('ed25519');
  fs.writeFileSync(legacyIdentityPath, JSON.stringify({
    version: 1,
    algorithm: 'Ed25519',
    privateKeyPem: legacyPair.privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
    publicKeyPem: legacyPair.publicKey.export({ type: 'spki', format: 'pem' }).toString(),
  }), { mode: 0o600 });
  const migratedIdentity = RuntimeNodeIdentity.loadOrCreate(legacyIdentityPath, {
    profile: { capabilities: ['galaxy-node'], roles: ['migrated-node'], services: ['peer-discovery'] },
  });
  const migratedDocument = JSON.parse(fs.readFileSync(legacyIdentityPath, 'utf8'));
  assert.equal(migratedDocument.id, migratedIdentity.nodeId, 'legacy runtime identity gains its stable key-derived ID');
  assert.deepEqual(migratedIdentity.profile.roles, ['migrated-node'], 'legacy runtime identity receives its initial role profile');
  assert.deepEqual(migratedDocument.profile.services, ['peer-discovery'], 'identity profile is persisted during migration');

  const leftIdentity = NodeIdentity.loadOrCreate(path.join(root, 'left-identity.json'), {
    profile: { capabilities: ['compute'], roles: ['worker'], services: ['agent-execution'] },
  });
  const rightIdentity = NodeIdentity.loadOrCreate(path.join(root, 'right-identity.json'), {
    profile: { capabilities: ['inference'], roles: ['provider'], services: ['model-inference'] },
  });
  const leftRegistryPath = path.join(root, 'left-registry.json');
  const rightRegistryPath = path.join(root, 'right-registry.json');
  const left = new GalaxyNetwork({
    identity: leftIdentity, host: '127.0.0.1', port: 0,
    registryPath: leftRegistryPath, refreshIntervalMs: 30000,
  });
  const right = new GalaxyNetwork({
    identity: rightIdentity, host: '127.0.0.1', port: 0,
    registryPath: rightRegistryPath, refreshIntervalMs: 30000,
  });
  try {
    await left.start();
    right.seedNodes.push({ host: '127.0.0.1', port: left.port });
    await right.start();
    const deadline = Date.now() + 2000;
    while (Date.now() < deadline &&
      (!left.directory.get(rightIdentity.id) || !right.directory.get(leftIdentity.id))) {
      await sleep(10);
    }
    assert.ok(left.directory.get(rightIdentity.id), 'left network learns the right signed advertisement');
    assert.ok(right.directory.get(leftIdentity.id), 'right network learns the left signed advertisement');
    await right.connectSecure(leftIdentity.id);
    const handshakeDeadline = Date.now() + 2000;
    while (Date.now() < handshakeDeadline &&
      (!left.registry.find(rightIdentity.id) || !right.registry.find(leftIdentity.id))) {
      await sleep(10);
    }
    assert.equal(left.registry.find(rightIdentity.id).authenticated, true);
    assert.equal(right.registry.find(leftIdentity.id).authenticated, true);
    assert.deepEqual(left.registry.find(rightIdentity.id).roles, ['provider']);
    assert.deepEqual(left.registry.find(rightIdentity.id).capabilities, ['inference']);
    assert.deepEqual(left.registry.find(rightIdentity.id).profile.services, ['model-inference']);
    assert.deepEqual(right.registry.find(leftIdentity.id).roles, ['worker']);
    assert.equal(left.health().registry.nodeCount, 1);
    assert.equal(right.health().registry.nodeCount, 1);
    process.stdout.write('PASS GalaxyNetwork runtime persists only authenticated peers and signed profiles\n');
  } finally {
    await Promise.all([left.stop(), right.stop()]);
  }

  try {
    const restoredLeft = new NodeRegistry({ filePath: leftRegistryPath });
    const restoredRight = new NodeRegistry({ filePath: rightRegistryPath });
    assert.equal(restoredLeft.find(rightIdentity.id).authenticated, true);
    assert.equal(restoredRight.find(leftIdentity.id).authenticated, true);
    assert.deepEqual(restoredLeft.find(rightIdentity.id).profile.services, ['model-inference']);
    assert.deepEqual(restoredRight.find(leftIdentity.id).roles, ['worker']);
    process.stdout.write('PASS GalaxyNetwork peer registry survives runtime restart\n');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
}

if (require.main === module) {
  runNetworkRuntimeRegistryTests().catch((error) => {
    process.stderr.write((error.stack || String(error)) + '\\n');
    process.exitCode = 1;
  });
}

module.exports = { runNetworkRuntimeRegistryTests };

'use strict';

const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { NodeIdentity } = require('../agents/network/nodeIdentity');
const { NodeRegistry } = require('../agents/network/nodeRegistry');
const { LoopbackDiscovery } = require('../agents/network/loopbackDiscovery');
const { GalaxyNetwork } = require('../network');
const { NodeConsentStore, CONSENT_GRANT_CONTEXT, consentKeyFingerprint, signConsentPayload } = require('../agents/network/nodeConsentStore');
const {
  NodeIdentityLifecycle,
  IDENTITY_ENROLL_CONTEXT,
  IDENTITY_NODE_PROOF_CONTEXT,
  IDENTITY_ROTATE_CONTEXT,
  IDENTITY_TRANSITION_CONTEXT,
  IDENTITY_RECOVER_CONTEXT,
  IDENTITY_REVOKE_CONTEXT,
  identityKeyFingerprint,
  signIdentityLifecyclePayload,
} = require('../agents/network/nodeIdentityLifecycle');

function basePayload(identity, owner, sequence, schemaVersion, extras = {}) {
  return {
    schemaVersion,
    ownerKeyFingerprint: identityKeyFingerprint(owner.publicKey),
    sequence,
    issuedAt: new Date().toISOString(),
    expiresAt: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
    nonce: crypto.randomBytes(16).toString('hex'),
    ...extras,
  };
}
function signOwner(owner, context, payload) {
  return signIdentityLifecyclePayload(owner.privateKey, context, payload);
}
function signNode(identity, context, payload) {
  return signIdentityLifecyclePayload(identity.privateKey, context, payload);
}

async function runNetworkIdentityLifecycleTests() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'galaxy-identity-lifecycle-'));
  const filePath = path.join(root, 'identity-lifecycle.json');
  const owner = crypto.generateKeyPairSync('ed25519');
  const identityA = NodeIdentity.create({ profile: { capabilities: ['mesh'], roles: ['worker'] } });
  let lifecycle;
  try {
    lifecycle = new NodeIdentityLifecycle({
      filePath, identity: identityA,
      ownerPublicKeyPem: owner.publicKey.export({ type: 'spki', format: 'pem' }).toString(),
    });
    const enrollment = basePayload(identityA, owner, 1, 'galnet-identity-enroll-v1', {
      nodeId: identityA.id, publicKeyPem: identityA.publicKeyPem, profile: identityA.profile,
    });
    const enrollmentResult = lifecycle.enroll({
      ...enrollment,
      ownerSignature: signOwner(owner, IDENTITY_ENROLL_CONTEXT, enrollment),
      nodeSignature: signNode(identityA, IDENTITY_NODE_PROOF_CONTEXT, enrollment),
    });
    assert.equal(enrollmentResult.accepted, true, 'owner and node proofs enroll identity');
    const lifecycleDocument = fs.readFileSync(filePath, 'utf8');
    assert.ok(!lifecycleDocument.includes(identityA.privateKey.export({ type: 'pkcs8', format: 'pem' }).toString()),
      'identity lifecycle store contains public records only, never private key material');
    assert.equal(lifecycle.resolve(identityA.id).status, 'active');
    const activeNetwork = new GalaxyNetwork({
      identity: identityA, identityLifecycle: lifecycle, host: '127.0.0.1', port: 0,
    });
    await activeNetwork.start();
    assert.equal(activeNetwork.state, 'started', 'active identity may start network transport');
    assert.equal(activeNetwork.health().identityStatus, 'active', 'network health exposes current identity status');
    await activeNetwork.stop();
    const ownerPublicKeyPem = owner.publicKey.export({ type: 'spki', format: 'pem' }).toString();
    const consentStore = new NodeConsentStore({
      filePath: path.join(root, 'identity-a-consent.json'),
      nodeId: identityA.id, ownerPublicKeyPem, identityLifecycle: lifecycle,
    });
    const consentPayload = {
      schemaVersion: 'galnet-consent-grant-v1',
      grantId: 'cg-' + crypto.randomBytes(16).toString('hex'),
      sequence: 1, nodeId: identityA.id,
      ownerKeyFingerprint: consentKeyFingerprint(ownerPublicKeyPem),
      roles: [{ role: 'mesh-relay', mode: 'p2p/mesh', allowedDestinations: ['peer:1'], dataClasses: ['galaxy-internal'] }],
      validFrom: new Date(Date.now() - 1000).toISOString(),
      expiresAt: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
      nonce: crypto.randomBytes(16).toString('hex'), policyVersion: 'lifecycle-test-v1',
    };
    const consentGrant = {
      ...consentPayload,
      signature: { alg: 'Ed25519', context: CONSENT_GRANT_CONTEXT,
        value: signConsentPayload(owner.privateKey, CONSENT_GRANT_CONTEXT, consentPayload) },
    };
    assert.equal(consentStore.applyGrant(consentGrant).accepted, true);
    assert.equal(consentStore.hasValidRole('mesh-relay', 'p2p/mesh'), true);
    const mismatchedOwner = crypto.generateKeyPairSync('ed25519');
    assert.throws(() => new NodeConsentStore({
      filePath: path.join(root, 'mismatched-owner-consent.json'),
      nodeId: identityA.id,
      ownerPublicKeyPem: mismatchedOwner.publicKey.export({ type: 'spki', format: 'pem' }).toString(),
      identityLifecycle: lifecycle,
    }), /does not match node identity lifecycle owner binding/i,
    'consent owner key must match the lifecycle owner binding');
    assert.equal(lifecycle.enroll({
      ...enrollment,
      ownerSignature: signOwner(owner, IDENTITY_ENROLL_CONTEXT, enrollment),
      nodeSignature: signNode(identityA, IDENTITY_NODE_PROOF_CONTEXT, enrollment),
    }).accepted, false, 'identity enrollment replay is rejected');

    const identityB = NodeIdentity.create({ profile: { capabilities: ['mesh', 'inference'], roles: ['relay-candidate'] } });
    const rotation = basePayload(identityB, owner, 2, 'galnet-identity-rotate-v1', {
      oldNodeId: identityA.id, newNodeId: identityB.id,
      newPublicKeyPem: identityB.publicKeyPem, profile: identityB.profile,
    });
    const rotationResult = lifecycle.rotate(identityB, {
      ...rotation,
      ownerSignature: signOwner(owner, IDENTITY_ROTATE_CONTEXT, rotation),
      oldKeySignature: signNode(identityA, IDENTITY_TRANSITION_CONTEXT, rotation),
      newKeySignature: signNode(identityB, IDENTITY_NODE_PROOF_CONTEXT, rotation),
    });
    assert.equal(rotationResult.accepted, true, 'rotation requires owner, old-key and new-key proofs');
    assert.equal(lifecycle.resolve(identityA.id).status, 'rotated');
    assert.equal(lifecycle.resolve(identityA.id).successorNodeId, identityB.id);
    assert.equal(lifecycle.resolve(identityB.id).status, 'active');
    assert.equal(consentStore.hasValidRole('mesh-relay', 'p2p/mesh'), false,
      'rotation of a node identity disables grants bound to the old node ID');
    assert.equal(consentStore.authorize({ role: 'mesh-relay', mode: 'p2p/mesh' }).allowed, false,
      'rotated identity cannot continue using the old consent grant');

    const revocation = basePayload(identityB, owner, 3, 'galnet-identity-revoke-v1', {
      nodeId: identityB.id, reason: 'owner revoked compromised node key',
    });
    assert.equal(lifecycle.revoke({
      ...revocation,
      ownerSignature: signOwner(owner, IDENTITY_REVOKE_CONTEXT, revocation),
    }).accepted, true, 'owner-signed revocation is accepted');
    assert.equal(lifecycle.resolve(identityB.id).status, 'revoked');
    const revokedRegistry = new NodeRegistry({ filePath: path.join(root, 'revoked-registry.json') });
    const revokedDiscovery = new LoopbackDiscovery({
      identity: identityB, registry: revokedRegistry,
      discoveryDirectory: path.join(root, 'revoked-discovery'),
      identityLifecycle: lifecycle,
    });
    await assert.rejects(revokedDiscovery.start(), /identity is not active/i,
      'revoked identity cannot start discovery or publish a node advertisement');
    const revokedNetwork = new GalaxyNetwork({
      identity: identityB, identityLifecycle: lifecycle, host: '127.0.0.1', port: 0,
    });
    await assert.rejects(revokedNetwork.start(), /identity is not active/i,
      'revoked identity cannot start the Galaxy Network transport');
    assert.equal(revokedNetwork.state, 'stopped');

    lifecycle = new NodeIdentityLifecycle({
      filePath, identity: identityB,
      ownerPublicKeyPem: owner.publicKey.export({ type: 'spki', format: 'pem' }).toString(),
    });
    assert.equal(lifecycle.resolve(identityA.id).status, 'rotated', 'rotation survives restart');
    assert.equal(lifecycle.resolve(identityB.id).status, 'revoked', 'revocation survives restart');

    const identityC = NodeIdentity.create({ profile: { capabilities: ['mesh'], roles: ['recovered-node'] } });
    const recovery = basePayload(identityC, owner, 4, 'galnet-identity-recover-v1', {
      oldNodeId: identityB.id, newNodeId: identityC.id,
      newPublicKeyPem: identityC.publicKeyPem, profile: identityC.profile,
    });
    const recoveryResult = lifecycle.recover(identityC, {
      ...recovery,
      ownerSignature: signOwner(owner, IDENTITY_RECOVER_CONTEXT, recovery),
      newKeySignature: signNode(identityC, IDENTITY_NODE_PROOF_CONTEXT, recovery),
    });
    assert.equal(recoveryResult.accepted, true, 'owner can recover a revoked identity with a replacement key');
    assert.equal(lifecycle.resolve(identityB.id).status, 'recovered');
    assert.equal(lifecycle.resolve(identityB.id).successorNodeId, identityC.id);
    assert.equal(lifecycle.resolve(identityC.id).status, 'active');

    const restored = new NodeIdentityLifecycle({
      filePath, identity: identityC,
      ownerPublicKeyPem: owner.publicKey.export({ type: 'spki', format: 'pem' }).toString(),
    });
    assert.equal(restored.status().status, 'active');
    assert.equal(restored.status().ownerSequence, 4);
    assert.equal(restored.resolve(identityA.id).successorNodeId, identityB.id);

    const tamperedPath = path.join(root, 'tampered.json');
    fs.copyFileSync(filePath, tamperedPath);
    let tampered = fs.readFileSync(tamperedPath, 'utf8');
    tampered = tampered.replace('owner revoked compromised node key', 'owner revoked altered node key');
    fs.writeFileSync(tamperedPath, tampered);
    assert.throws(() => new NodeIdentityLifecycle({
      filePath: tamperedPath, identity: identityC,
      ownerPublicKeyPem: owner.publicKey.export({ type: 'spki', format: 'pem' }).toString(),
    }), /hash mismatch|proof invalid/i, 'tampered identity lifecycle history is rejected');

    const wrongOwner = crypto.generateKeyPairSync('ed25519');
    assert.throws(() => new NodeIdentityLifecycle({
      filePath, identity: identityC,
      ownerPublicKeyPem: wrongOwner.publicKey.export({ type: 'spki', format: 'pem' }).toString(),
    }), /owner key fingerprint/i, 'identity history cannot be opened under another owner key');

    process.stdout.write('PASS node identity lifecycle: enrollment, dual-proof rotation, owner revocation, recovery and tamper-evident persistence\n');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
}

if (require.main === module) {
  runNetworkIdentityLifecycleTests().catch((error) => {
    process.stderr.write((error.stack || String(error)) + '\n');
    process.exitCode = 1;
  });
}

module.exports = { runNetworkIdentityLifecycleTests };

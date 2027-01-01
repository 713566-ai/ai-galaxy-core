'use strict';

const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { NodeIdentity } = require('../agents/network/nodeIdentity');
const { GalaxyNetwork } = require('../network');
const {
  NodeConsentStore,
  CONSENT_GRANT_CONTEXT,
  CONSENT_REVOKE_CONTEXT,
  consentKeyFingerprint,
  signConsentPayload,
} = require('../agents/network/nodeConsentStore');

function signedGrant(owner, nodeId, sequence = 1) {
  const payload = {
    schemaVersion: 'galnet-consent-grant-v1',
    grantId: 'cg-' + crypto.randomBytes(16).toString('hex'),
    sequence,
    nodeId,
    ownerKeyFingerprint: consentKeyFingerprint(owner.publicKey),
    roles: [{
      role: 'mesh-relay',
      mode: 'p2p/mesh',
      allowedDestinations: ['node:peer-1'],
      allowedSegments: ['10.42.0.0/24'],
      egressPolicy: 'deny-all-except-declared-segments',
      dutyWindow: { timezone: 'UTC', hours: '00:00-24:00' },
      dataClasses: ['galaxy-internal'],
      quotas: { maxSessions: 2, maxBandwidthBps: 1000000, maxBytesPerDay: 5000000 },
    }],
    validFrom: new Date(Date.now() - 1000).toISOString(),
    expiresAt: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
    nonce: crypto.randomBytes(16).toString('hex'),
    policyVersion: 'v1',
  };
  return {
    ...payload,
    signature: {
      alg: 'Ed25519',
      context: CONSENT_GRANT_CONTEXT,
      value: signConsentPayload(owner.privateKey, CONSENT_GRANT_CONTEXT, payload),
    },
  };
}

function signedRevocation(owner, nodeId, grantId, sequence = 2) {
  const payload = {
    schemaVersion: 'galnet-consent-revoke-v1',
    revocationId: 'cr-' + crypto.randomBytes(16).toString('hex'),
    grantId,
    nodeId,
    ownerKeyFingerprint: consentKeyFingerprint(owner.publicKey),
    sequence,
    reason: 'owner withdrew relay consent',
    effectiveAt: new Date().toISOString(),
    nonce: crypto.randomBytes(16).toString('hex'),
  };
  return {
    ...payload,
    signature: {
      alg: 'Ed25519',
      context: CONSENT_REVOKE_CONTEXT,
      value: signConsentPayload(owner.privateKey, CONSENT_REVOKE_CONTEXT, payload),
    },
  };
}

async function runNetworkNodeConsentTests() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'galaxy-node-consent-'));
  const identity = NodeIdentity.create({ profile: { capabilities: ['relay-forwarding'], roles: ['mesh-relay'] } });
  const owner = crypto.generateKeyPairSync('ed25519');
  const filePath = path.join(root, 'consent.json');
  try {
    const store = new NodeConsentStore({
      filePath, nodeId: identity.id,
      ownerPublicKeyPem: owner.publicKey.export({ type: 'spki', format: 'pem' }).toString(),
    });
    assert.equal(store.status().ownerBound, true);
    assert.equal(store.authorize({ role: 'mesh-relay', mode: 'p2p/mesh' }).allowed, false,
      'default policy denies when no explicit owner grant exists');

    const grant = signedGrant(owner, identity.id);
    const accepted = store.applyGrant(grant);
    assert.equal(accepted.accepted, true, 'owner-signed grant is accepted');
    const persistedConsent = fs.readFileSync(filePath, 'utf8');
    assert.ok(!persistedConsent.includes(owner.privateKey.export({ type: 'pkcs8', format: 'pem' }).toString()),
      'consent store never persists the owner private key');
    assert.equal(store.hasValidRole('mesh-relay', 'p2p/mesh'), true, 'valid grant enables role advertisement');
    const relayNetwork = new GalaxyNetwork({
      identity, relay: { enabled: true, consentStore: store },
    });
    assert.ok(relayNetwork.advertisement().capabilities.includes('relay-forwarding'),
      'active owner grant enables relay capability advertisement');
    grant.roles[0].allowedDestinations.push('node:peer-2');
    const exposedGrant = store.listGrants()[0];
    exposedGrant.roles[0].allowedDestinations.push('node:peer-3');
    assert.equal(store.authorize({
      role: 'mesh-relay', mode: 'p2p/mesh',
      destination: 'node:peer-1', segment: '10.42.0.0/24', dataClass: 'galaxy-internal',
      usage: { activeSessions: 1, bandwidthBps: 1000, bytesToday: 1000 },
    }).allowed, true, 'matching scoped request is authorized');
    assert.equal(store.authorize({
      role: 'mesh-relay', mode: 'p2p/mesh',
      destination: 'node:peer-2', segment: '10.42.0.0/24', dataClass: 'galaxy-internal',
      usage: { activeSessions: 1, bandwidthBps: 1000, bytesToday: 1000 },
    }).allowed, false, 'destination outside the owner grant is denied');
    assert.equal(store.authorize({
      role: 'mesh-relay', mode: 'p2p/mesh',
      destination: 'node:peer-1', segment: '10.42.0.0/24', dataClass: 'galaxy-internal',
      usage: { activeSessions: 2, bandwidthBps: 1000, bytesToday: 1000 },
    }).allowed, false, 'session quota is enforced');
    assert.equal(store.authorize({
      role: 'mesh-relay', mode: 'p2p/mesh',
      destination: 'node:peer-1', segment: '10.42.0.0/24', dataClass: 'galaxy-internal',
    }).allowed, false, 'missing quota telemetry fails closed');

    const forged = { ...grant, roles: [{ role: 'onion-exit', mode: 'onion' }] };
    assert.equal(store.applyGrant(forged).accepted, false, 'tampered grant signature is rejected');
    assert.equal(store.applyGrant(grant).accepted, false, 'grant replay is rejected');

    const restored = new NodeConsentStore({
      filePath, nodeId: identity.id,
      ownerPublicKeyPem: owner.publicKey.export({ type: 'spki', format: 'pem' }).toString(),
    });
    assert.equal(restored.listGrants().length, 1, 'signed grant survives restart');
    assert.equal(store.authorize({
      role: 'mesh-relay', mode: 'p2p/mesh',
      destination: 'node:peer-1', segment: '10.42.0.0/24', dataClass: 'galaxy-internal',
      usage: { activeSessions: 0, bandwidthBps: 1000, bytesToday: 1000 },
    }).allowed, true);

    const revocation = signedRevocation(owner, identity.id, grant.grantId, 2);
    assert.equal(store.revoke(revocation).accepted, true, 'owner-signed revocation is accepted by the live network policy store');
    assert.equal(store.hasValidRole('mesh-relay', 'p2p/mesh'), false, 'revocation withdraws role advertisement');
    const revokedAdvertisement = relayNetwork.advertisement();
    assert.ok(!revokedAdvertisement.capabilities.includes('relay-forwarding'),
      'revocation withdraws relay capability from signed advertisements');
    assert.ok(!revokedAdvertisement.roles.includes('mesh-relay'),
      'revocation withdraws relay role from signed advertisements');
    await relayNetwork.stop();
    assert.equal(store.authorize({
      role: 'mesh-relay', mode: 'p2p/mesh',
      destination: 'node:peer-1', segment: '10.42.0.0/24', dataClass: 'galaxy-internal',
      usage: { activeSessions: 0, bandwidthBps: 1000, bytesToday: 1000 },
    }).allowed, false, 'revocation immediately overrides a previously valid grant');

    const restoredAfterRevocation = new NodeConsentStore({
      filePath, nodeId: identity.id,
      ownerPublicKeyPem: owner.publicKey.export({ type: 'spki', format: 'pem' }).toString(),
    });
    assert.equal(restoredAfterRevocation.listGrants()[0].revoked, true,
      'revocation survives restart and is replayed from the audit chain');
    assert.equal(restoredAfterRevocation.status().ownerSequence, 2,
      'owner sequence is independent of admission audit sequence');

    const noOwnerStore = new NodeConsentStore({ filePath: path.join(root, 'unbound.json'), nodeId: identity.id });
    assert.equal(noOwnerStore.applyGrant(grant).accepted, false, 'unbound owner key cannot issue grants');
    assert.equal(noOwnerStore.authorize({ role: 'mesh-relay', mode: 'p2p/mesh' }).allowed, false,
      'unbound owner state remains default deny');
    const expiringGrant = signedGrant(owner, identity.id, 1);
    const expiringStore = new NodeConsentStore({
      filePath: path.join(root, 'expiring-consent.json'), nodeId: identity.id,
      ownerPublicKeyPem: owner.publicKey.export({ type: 'spki', format: 'pem' }).toString(),
    });
    assert.equal(expiringStore.applyGrant(expiringGrant).accepted, true);
    const afterExpiry = Date.parse(expiringGrant.expiresAt) + 1;
    assert.equal(expiringStore.hasValidRole('mesh-relay', 'p2p/mesh', afterExpiry), false,
      'expired grant cannot advertise the relay role');
    assert.equal(expiringStore.authorize({
      role: 'mesh-relay', mode: 'p2p/mesh', destination: 'node:peer-1',
      dataClass: 'galaxy-internal', usage: { activeSessions: 0, bandwidthBps: 1, bytesToday: 1 },
      now: afterExpiry,
    }).allowed, false, 'expired grant cannot authorize forwarding');

    const tamperedPath = path.join(root, 'tampered.json');
    const tamperedStore = new NodeConsentStore({
      filePath: tamperedPath, nodeId: identity.id,
      ownerPublicKeyPem: owner.publicKey.export({ type: 'spki', format: 'pem' }).toString(),
    });
    tamperedStore.applyGrant(signedGrant(owner, identity.id));
    let tamperedText = fs.readFileSync(tamperedPath, 'utf8');
    tamperedText = tamperedText.replace('galnet-consent-grant-v1', 'galnet-consent-grant-x');
    fs.writeFileSync(tamperedPath, tamperedText);
    assert.throws(() => new NodeConsentStore({
      filePath: tamperedPath, nodeId: identity.id,
      ownerPublicKeyPem: owner.publicKey.export({ type: 'spki', format: 'pem' }).toString(),
    }), /hash mismatch|signature is invalid/i, 'tampered audit history is rejected');

    process.stdout.write('PASS node consent: owner signatures, scoped default-deny admission, quotas, revocation and tamper-evident persistence\n');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
}

if (require.main === module) {
  runNetworkNodeConsentTests().catch((error) => {
    process.stderr.write((error.stack || String(error)) + '\\n');
    process.exitCode = 1;
  });
}

module.exports = { runNetworkNodeConsentTests };

'use strict';

const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn, spawnSync } = require('node:child_process');
const { NodeIdentity } = require('../network');
const {
  NodeConsentStore, CONSENT_GRANT_CONTEXT, consentKeyFingerprint, signConsentPayload,
} = require('../agents/network/nodeConsentStore');

function createVpnGatewayGrant(owner, nodeId, sequence = 3) {
  const payload = {
    schemaVersion: 'galnet-consent-grant-v1',
    grantId: 'cg-' + crypto.randomBytes(16).toString('hex'),
    sequence,
    nodeId,
    ownerKeyFingerprint: consentKeyFingerprint(owner.publicKey),
    roles: [{ role: 'vpn-gateway', mode: 'vpn',
      allowedDestinations: ['client-node'],
      allowedSegments: ['127.0.0.1'],
      egressPolicy: 'deny-all-except-declared-segments',
      dataClasses: ['galaxy-internal'] }],
    validFrom: new Date(Date.now() - 1000).toISOString(),
    expiresAt: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
    nonce: crypto.randomBytes(16).toString('hex'),
    policyVersion: 'runtime-vpn-test-v1',
  };
  return { ...payload, signature: { alg: 'Ed25519', context: CONSENT_GRANT_CONTEXT,
    value: signConsentPayload(owner.privateKey, CONSENT_GRANT_CONTEXT, payload) } };
}

function createOnionGrant(owner, nodeId, sequence = 2) {
  const payload = {
    schemaVersion: 'galnet-consent-grant-v1',
    grantId: 'cg-' + crypto.randomBytes(16).toString('hex'),
    sequence,
    nodeId,
    ownerKeyFingerprint: consentKeyFingerprint(owner.publicKey),
    roles: [{ role: 'onion-relay', mode: 'onion',
      allowedDestinations: ['destination-node'],
      dataClasses: ['galaxy-internal'] }],
    validFrom: new Date(Date.now() - 1000).toISOString(),
    expiresAt: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
    nonce: crypto.randomBytes(16).toString('hex'),
    policyVersion: 'runtime-onion-test-v1',
  };
  return { ...payload, signature: { alg: 'Ed25519', context: CONSENT_GRANT_CONTEXT,
    value: signConsentPayload(owner.privateKey, CONSENT_GRANT_CONTEXT, payload) } };
}

function createRelayGrant(owner, nodeId) {
  const payload = {
    schemaVersion: 'galnet-consent-grant-v1',
    grantId: 'cg-' + crypto.randomBytes(16).toString('hex'),
    sequence: 1,
    nodeId,
    ownerKeyFingerprint: consentKeyFingerprint(owner.publicKey),
    roles: [{ role: 'mesh-relay', mode: 'p2p/mesh',
      allowedDestinations: ['destination-node'],
      dataClasses: ['galaxy-internal'] }],
    validFrom: new Date(Date.now() - 1000).toISOString(),
    expiresAt: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
    nonce: crypto.randomBytes(16).toString('hex'),
    policyVersion: 'runtime-relay-test-v1',
  };
  return { ...payload, signature: { alg: 'Ed25519', context: CONSENT_GRANT_CONTEXT,
    value: signConsentPayload(owner.privateKey, CONSENT_GRANT_CONTEXT, payload) } };
}

async function startRuntime(env) {
  const child = spawn(process.execPath, [path.join(__dirname, '..', 'run-network.js')], {
    env: { ...process.env, ...env }, stdio: ['ignore', 'pipe', 'pipe'],
  });
  let stdout = '';
  let stderr = '';
  child.stdout.setEncoding('utf8');
  child.stderr.setEncoding('utf8');
  child.stdout.on('data', (chunk) => { stdout += chunk; });
  child.stderr.on('data', (chunk) => { stderr += chunk; });
  const started = await new Promise((resolve, reject) => {
    let buffer = '';
    const onData = (chunk) => {
      buffer += chunk;
      const newline = buffer.indexOf('\n');
      if (newline < 0) return;
      child.stdout.off('data', onData);
      try { resolve(JSON.parse(buffer.slice(0, newline))); }
      catch (error) { reject(new Error('invalid network runtime startup JSON: ' + error.message + '; stderr=' + stderr)); }
    };
    child.stdout.on('data', onData);
    child.once('error', reject);
    child.once('close', (code) => {
      if (code !== 0) reject(new Error('network runtime exited before startup: ' + code + '; stderr=' + stderr));
    });
  });
  return {
    child, started,
    async stop() {
      if (child.exitCode !== null) return;
      const closed = new Promise((resolve) => child.once('close', (code, signal) => resolve({ code, signal })));
      child.kill('SIGTERM');
      const exit = await closed;
      assert.equal(exit.signal, null, 'runtime must handle SIGTERM and stop gracefully');
      assert.equal(exit.code, 0, 'runtime must exit successfully after graceful shutdown');
    },
  };
}

async function runNetworkRuntimeRelayConfigTests() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'galaxy-network-runtime-relay-'));
  try {
    const missingOwner = spawnSync(process.execPath, [path.join(__dirname, '..', 'run-network.js')], {
      encoding: 'utf8',
      env: { ...process.env, GALAXY_NET_RELAY_ENABLED: '1',
        GALAXY_NET_DATA_DIR: path.join(root, 'missing-owner') },
    });
    assert.equal(missingOwner.status, 1);
    assert.match(missingOwner.stderr, /requires GALAXY_NET_OWNER_PUBLIC_KEY_FILE/);

    const missingOnionOwner = spawnSync(process.execPath, [path.join(__dirname, '..', 'run-network.js')], {
      encoding: 'utf8',
      env: { ...process.env, GALAXY_NET_ONION_ENABLED: '1',
        GALAXY_NET_DATA_DIR: path.join(root, 'missing-onion-owner') },
    });
    assert.equal(missingOnionOwner.status, 1);
    assert.match(missingOnionOwner.stderr, /requires GALAXY_NET_OWNER_PUBLIC_KEY_FILE/);

    const dataDir = path.join(root, 'node');
    fs.mkdirSync(dataDir, { recursive: true });
    const identity = NodeIdentity.loadOrCreate(path.join(dataDir, 'node-identity.json'));
    const owner = crypto.generateKeyPairSync('ed25519');
    const ownerPublicKeyPem = owner.publicKey.export({ type: 'spki', format: 'pem' }).toString();
    const ownerPublicKeyFile = path.join(root, 'owner-public.pem');
    fs.writeFileSync(ownerPublicKeyFile, ownerPublicKeyPem, { mode: 0o600 });
    const consentFile = path.join(dataDir, 'node-consent.json');
    const store = new NodeConsentStore({ filePath: consentFile, nodeId: identity.nodeId, ownerPublicKeyPem });

    const baseEnv = {
      GALAXY_NET_RELAY_ENABLED: '1',
      GALAXY_NET_OWNER_PUBLIC_KEY_FILE: ownerPublicKeyFile,
      GALAXY_NET_CONSENT_FILE: consentFile,
      GALAXY_NET_DATA_DIR: dataDir,
      GALAXY_NET_HOST: '127.0.0.1',
      GALAXY_NET_PORT: '0',
    };
    const denied = await startRuntime(baseEnv);
    try {
      assert.equal(denied.started.transportManager.registered, 1);
      assert.equal(denied.started.transportManager.available, 1);
      assert.equal(denied.started.transportManager.transports[0].kind, 'ip-udp',
        'standalone runtime exposes the live IP/UDP adapter through Transport Manager');
      assert.equal(denied.started.relay.enabled, true);
      assert.equal(denied.started.relay.consentConfigured, true);
      assert.equal(denied.started.relay.consentActive, false);
      assert.ok(!denied.started.advertisementCapabilities.includes('relay-forwarding'),
        'runtime must not advertise relay capability without an owner grant');
    } finally { await denied.stop(); }

    assert.equal(store.applyGrant(createRelayGrant(owner, identity.nodeId)).accepted, true);
    const authorized = await startRuntime(baseEnv);
    try {
      assert.equal(authorized.started.relay.consentActive, true);
      assert.ok(authorized.started.advertisementCapabilities.includes('relay-forwarding'),
        'runtime advertises relay only after loading a valid owner-signed grant');
    } finally { await authorized.stop(); }
    const onionOnlyEnv = { ...baseEnv, GALAXY_NET_ONION_ENABLED: '1' };
    delete onionOnlyEnv.GALAXY_NET_RELAY_ENABLED;
    const onionDenied = await startRuntime(onionOnlyEnv);
    try {
      assert.equal(onionDenied.started.onion.enabled, true);
      assert.equal(onionDenied.started.onion.relayAuthorized, false);
      assert.ok(onionDenied.started.advertisementCapabilities.includes('onion-endpoint'));
      assert.ok(!onionDenied.started.advertisementCapabilities.includes('onion-routing'));
    } finally { await onionDenied.stop(); }

    assert.equal(store.applyGrant(createOnionGrant(owner, identity.nodeId, 2)).accepted, true);
    const onionAuthorized = await startRuntime(onionOnlyEnv);
    try {
      assert.equal(onionAuthorized.started.onion.relayAuthorized, true);
      assert.ok(onionAuthorized.started.advertisementCapabilities.includes('onion-routing'));
    } finally { await onionAuthorized.stop(); }

    const tunnelTargetsFile = path.join(root, 'tunnel-targets.json');
    fs.writeFileSync(tunnelTargetsFile, JSON.stringify([{ host: '127.0.0.1', port: 54321 }]));
    const tunnelGatewayEnv = { ...baseEnv, GALAXY_NET_TUNNEL_GATEWAY_ENABLED: '1',
      GALAXY_NET_TUNNEL_TARGETS_FILE: tunnelTargetsFile, GALAXY_NET_RELAY_ENABLED: '0',
      GALAXY_NET_ONION_ENABLED: '0' };
    const missingTunnelOwner = spawnSync(process.execPath, [path.join(__dirname, '..', 'run-network.js')], {
      encoding: 'utf8', env: { ...process.env, GALAXY_NET_TUNNEL_GATEWAY_ENABLED: '1',
        GALAXY_NET_TUNNEL_TARGETS_FILE: tunnelTargetsFile,
        GALAXY_NET_DATA_DIR: path.join(root, 'missing-tunnel-owner') },
    });
    assert.equal(missingTunnelOwner.status, 1);
    assert.match(missingTunnelOwner.stderr, /requires GALAXY_NET_OWNER_PUBLIC_KEY_FILE/);
    const missingTargets = spawnSync(process.execPath, [path.join(__dirname, '..', 'run-network.js')], {
      encoding: 'utf8', env: { ...tunnelGatewayEnv, GALAXY_NET_TUNNEL_TARGETS_FILE: '',
        GALAXY_NET_DATA_DIR: path.join(root, 'missing-tunnel-targets') },
    });
    assert.equal(missingTargets.status, 1);
    assert.match(missingTargets.stderr, /requires GALAXY_NET_TUNNEL_TARGETS_FILE/);
    const tunnelDenied = await startRuntime(tunnelGatewayEnv);
    try {
      assert.equal(tunnelDenied.started.tunnelGateway.enabled, true);
      assert.equal(tunnelDenied.started.tunnelGateway.authorized, false);
      assert.ok(!tunnelDenied.started.advertisementCapabilities.includes('secure-tunnel-gateway'));
    } finally { await tunnelDenied.stop(); }
    assert.equal(store.applyGrant(createVpnGatewayGrant(owner, identity.nodeId, 3)).accepted, true);
    const tunnelAuthorized = await startRuntime(tunnelGatewayEnv);
    try {
      assert.equal(tunnelAuthorized.started.tunnelGateway.authorized, true);
      assert.ok(tunnelAuthorized.started.advertisementCapabilities.includes('secure-tunnel-gateway'));
    } finally { await tunnelAuthorized.stop(); }

    store.close();
    process.stdout.write('PASS Domain 11 standalone runtime owner-consented relay configuration and default-deny\n');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
}

if (require.main === module) runNetworkRuntimeRelayConfigTests().catch((error) => {
  process.stderr.write((error.stack || String(error)) + '\n');
  process.exitCode = 1;
});
module.exports = { runNetworkRuntimeRelayConfigTests };

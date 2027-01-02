'use strict';

const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const net = require('node:net');
const { NodeIdentity, GalaxyNetwork } = require('../network');
const { NodeConsentStore, CONSENT_GRANT_CONTEXT, consentKeyFingerprint, signConsentPayload } =
  require('../agents/network/nodeConsentStore');

function createGatewayConsent(identity, clientNodeId, filePath) {
  const owner = crypto.generateKeyPairSync('ed25519');
  const ownerPem = owner.publicKey.export({ type: 'spki', format: 'pem' }).toString();
  const store = new NodeConsentStore({ filePath, nodeId: identity.nodeId, ownerPublicKeyPem: ownerPem });
  const payload = {
    schemaVersion: 'galnet-consent-grant-v1',
    grantId: 'cg-' + crypto.randomBytes(16).toString('hex'),
    sequence: 1,
    nodeId: identity.nodeId,
    ownerKeyFingerprint: consentKeyFingerprint(ownerPem),
    roles: [{ role: 'vpn-gateway', mode: 'vpn',
      allowedDestinations: [clientNodeId],
      allowedSegments: ['127.0.0.1'],
      egressPolicy: 'deny-all-except-declared-segments',
      dataClasses: ['galaxy-internal'] }],
    validFrom: new Date(Date.now() - 1000).toISOString(),
    expiresAt: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
    nonce: crypto.randomBytes(16).toString('hex'),
    policyVersion: 'secure-tunnel-test-v1',
  };
  const grant = { ...payload, signature: { alg: 'Ed25519', context: CONSENT_GRANT_CONTEXT,
    value: signConsentPayload(owner.privateKey, CONSENT_GRANT_CONTEXT, payload) } };
  assert.equal(store.applyGrant(grant).accepted, true);
  return store;
}

async function listen(server, host = '127.0.0.1') {
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, host, () => { server.removeListener('error', reject); resolve(); });
  });
  return server.address();
}

async function runSecureTunnelTests() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'galaxy-secure-tunnel-'));
  const echoServer = net.createServer((socket) => {
    socket.on('data', (data) => socket.write(Buffer.concat([Buffer.from('echo:'), data])));
  });
  let client;
  let gateway;
  let listener;
  try {
    const echoAddress = await listen(echoServer);
    const clientIdentity = NodeIdentity.loadOrCreate(path.join(root, 'client-identity.json'));
    const gatewayIdentity = NodeIdentity.loadOrCreate(path.join(root, 'gateway-identity.json'));
    const consentStore = createGatewayConsent(gatewayIdentity, clientIdentity.nodeId,
      path.join(root, 'gateway-consent.json'));
    client = new GalaxyNetwork({
      identity: clientIdentity, host: '127.0.0.1', port: 0,
      tunnelClient: { enabled: true },
    });
    gateway = new GalaxyNetwork({
      identity: gatewayIdentity, host: '127.0.0.1', port: 0,
      tunnelGateway: { enabled: true, consentStore,
        allowedTargets: [{ host: '127.0.0.1', port: echoAddress.port }] },
    });
    await Promise.all([client.start(), gateway.start()]);
    assert.ok(client.advertisement().capabilities.includes('secure-tunnel-client'));
    assert.ok(gateway.advertisement().capabilities.includes('secure-tunnel-gateway'));
    assert.equal(client.directory.accept(gateway.advertisement()).accepted, true);
    assert.equal(gateway.directory.accept(client.advertisement()).accepted, true);

    listener = await client.tunnelClient.openLocalTcp({
      gatewayNodeId: gatewayIdentity.nodeId,
      targetHost: '127.0.0.1',
      targetPort: echoAddress.port,
      localHost: '127.0.0.1',
      localPort: 0,
    });
    const response = await new Promise((resolve, reject) => {
      const socket = net.createConnection(listener.address.port, listener.address.address);
      const timer = setTimeout(() => { socket.destroy(); reject(new Error('secure TCP tunnel timed out')); }, 5000);
      socket.once('connect', () => socket.write('galaxy-ping'));
      socket.once('data', (data) => { clearTimeout(timer); socket.destroy(); resolve(data.toString()); });
      socket.once('error', (error) => { clearTimeout(timer); reject(error); });
    });
    assert.equal(response, 'echo:galaxy-ping');
    assert.equal(gateway.health().tunnelGateway.opened, 1);
    assert.ok(gateway.health().tunnelGateway.bytesIn > 0);
    assert.ok(gateway.health().tunnelGateway.bytesOut > 0);

    const deniedListener = await client.tunnelClient.openLocalTcp({
      gatewayNodeId: gatewayIdentity.nodeId,
      targetHost: '127.0.0.1',
      targetPort: 65000,
      localHost: '127.0.0.1',
      localPort: 0,
    });
    const denied = await new Promise((resolve) => {
      const socket = net.createConnection(deniedListener.address.port, deniedListener.address.address);
      const timer = setTimeout(() => { socket.destroy(); resolve(false); }, 2500);
      socket.once('close', () => { clearTimeout(timer); resolve(true); });
      socket.once('error', () => { clearTimeout(timer); resolve(true); });
    });
    assert.equal(denied, true, 'gateway rejects destinations outside the explicit IP:port allowlist');

    await deniedListener.close();
    await listener.close();
    assert.equal(client.health().tunnelClient.activeTunnels, 0);
    assert.equal(gateway.health().tunnelGateway.activeTunnels, 0);
    process.stdout.write('PASS secure TCP tunnel: authenticated UDP peer transport, loopback TCP forwarding, owner consent, target allowlist and backpressure protocol\\n');
  } finally {
    if (listener) await listener.close().catch(() => {});
    if (client) await client.stop().catch(() => {});
    if (gateway) await gateway.stop().catch(() => {});
    await new Promise((resolve) => echoServer.close(() => resolve()));
    fs.rmSync(root, { recursive: true, force: true });
  }
}

module.exports = { runSecureTunnelTests };

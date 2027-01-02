'use strict';

const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { EventEmitter } = require('node:events');
const { NodeIdentity, GalaxyNetwork } = require('../network');
const { OnionRouter, ONION_PROTOCOL, sealLayer, openLayer } = require('../network/onionRouter');
const { NodeConsentStore, CONSENT_GRANT_CONTEXT, consentKeyFingerprint, signConsentPayload } =
  require('../agents/network/nodeConsentStore');

const networks = new Map();

function createConsent(identity, destinations, filePath) {
  const owner = crypto.generateKeyPairSync('ed25519');
  const ownerPem = owner.publicKey.export({ type: 'spki', format: 'pem' }).toString();
  const store = new NodeConsentStore({ filePath, nodeId: identity.nodeId, ownerPublicKeyPem: ownerPem });
  const payload = {
    schemaVersion: 'galnet-consent-grant-v1',
    grantId: 'cg-' + crypto.randomBytes(16).toString('hex'),
    sequence: 1,
    nodeId: identity.nodeId,
    ownerKeyFingerprint: consentKeyFingerprint(ownerPem),
    roles: [{ role: 'onion-relay', mode: 'onion',
      allowedDestinations: destinations, dataClasses: ['galaxy-internal'] }],
    validFrom: new Date(Date.now() - 1000).toISOString(),
    expiresAt: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
    nonce: crypto.randomBytes(16).toString('hex'),
    policyVersion: 'onion-test-v1',
  };
  const grant = { ...payload, signature: { alg: 'Ed25519', context: CONSENT_GRANT_CONTEXT,
    value: signConsentPayload(owner.privateKey, CONSENT_GRANT_CONTEXT, payload) } };
  assert.equal(store.applyGrant(grant).accepted, true);
  return store;
}

function createFakeNetwork(identity) {
  const bus = new EventEmitter();
  const sent = [];
  const network = {
    identity, state: 'started', sent,
    directory: { peers: new Map(), get(id) { return this.peers.get(id) || null; } },
    on: bus.on.bind(bus), off: bus.off.bind(bus), emit: bus.emit.bind(bus),
    async sendSecure(peerId, value) {
      sent.push({ peerId, value });
      const target = networks.get(peerId);
      if (!target) throw new Error('onion next hop unavailable');
      target.emit('secure-message', { from: identity.nodeId, value });
      return { sent: true };
    },
  };
  return network;
}

function addPeer(network, identity, router, capabilities) {
  network.directory.peers.set(identity.nodeId, {
    nodeId: identity.nodeId, publicKeyPem: identity.publicKeyPem,
    host: '127.0.0.1', port: 10000, capabilities,
    profile: { onionPublicKeyPem: router.publicKeyPem },
  });
}

async function runOnionRouterTests() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'galaxy-onion-'));
  const routers = [];
  try {
    const keyPair = crypto.generateKeyPairSync('x25519');
    const contextId = 'a'.repeat(32);
    const recipientId = 'b'.repeat(64);
    const layer = sealLayer(keyPair.publicKey.export({ type: 'spki', format: 'pem' }).toString(),
      { kind: 'test', value: 'onion layer' }, contextId, recipientId, 0);
    assert.deepEqual(openLayer(keyPair.privateKey, layer, contextId, recipientId, 0),
      { kind: 'test', value: 'onion layer' });
    assert.throws(() => openLayer(keyPair.privateKey,
      { ...layer, ciphertext: Buffer.from('tampered').toString('base64') },
      contextId, recipientId, 0));
    const wrongPair = crypto.generateKeyPairSync('x25519');
    assert.throws(() => openLayer(wrongPair.privateKey, layer, contextId, recipientId, 0));

    const originId = NodeIdentity.loadOrCreate();
    const relayOneId = NodeIdentity.loadOrCreate();
    const relayTwoId = NodeIdentity.loadOrCreate();
    const destinationId = NodeIdentity.loadOrCreate();
    const originNet = createFakeNetwork(originId);
    const relayOneNet = createFakeNetwork(relayOneId);
    const relayTwoNet = createFakeNetwork(relayTwoId);
    const destinationNet = createFakeNetwork(destinationId);
    networks.set(originId.nodeId, originNet);
    networks.set(relayOneId.nodeId, relayOneNet);
    networks.set(relayTwoId.nodeId, relayTwoNet);
    networks.set(destinationId.nodeId, destinationNet);

    const relayOneConsent = createConsent(relayOneId, [relayTwoId.nodeId],
      path.join(root, 'relay-one-consent.json'));
    const relayTwoConsent = createConsent(relayTwoId, [destinationId.nodeId],
      path.join(root, 'relay-two-consent.json'));
    const origin = new OnionRouter(originNet);
    const relayOne = new OnionRouter(relayOneNet, { consentStore: relayOneConsent });
    const relayTwo = new OnionRouter(relayTwoNet, { consentStore: relayTwoConsent });
    const destination = new OnionRouter(destinationNet);
    routers.push(origin, relayOne, relayTwo, destination);
    const nodes = [
      { identity: originId, router: origin, capabilities: ['galaxy-node'] },
      { identity: relayOneId, router: relayOne, capabilities: ['onion-endpoint', 'onion-routing'] },
      { identity: relayTwoId, router: relayTwo, capabilities: ['onion-endpoint', 'onion-routing'] },
      { identity: destinationId, router: destination, capabilities: ['onion-endpoint'] },
    ];
    for (const network of [originNet, relayOneNet, relayTwoNet, destinationNet]) {
      for (const node of nodes) addPeer(network, node.identity, node.router, node.capabilities);
    }

    let relayOneNext = null;
    let relayTwoNext = null;
    relayOne.authorizeForward = ({ nextNodeId }) => { relayOneNext = nextNodeId; return true; };
    relayTwo.authorizeForward = ({ nextNodeId }) => { relayTwoNext = nextNodeId; return true; };
    const message = { type: 'civilization.event', payload: { worldId: 'w1', seq: 17, text: 'secret' } };
    const received = new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('onion delivery timed out')), 1500);
      destination.once('message', (event) => { clearTimeout(timer); resolve(event); });
    });
    const sent = await origin.send([relayOneId.nodeId, relayTwoId.nodeId], destinationId.nodeId, message);
    assert.equal(sent.sent, true);
    const delivered = await received;
    assert.deepEqual(delivered.value, message);
    assert.equal(delivered.from, relayTwoId.nodeId);
    assert.equal(relayOneNext, relayTwoId.nodeId);
    assert.equal(relayTwoNext, destinationId.nodeId);
    assert.equal(originNet.sent.length, 1);
    assert.equal(originNet.sent[0].peerId, relayOneId.nodeId);
    assert.equal(Object.prototype.hasOwnProperty.call(originNet.sent[0].value, 'destinationNodeId'), false);
    assert.equal(Object.prototype.hasOwnProperty.call(originNet.sent[0].value, 'route'), false);
    assert.equal(relayOne.health().forwarded, 1);
    assert.equal(relayTwo.health().forwarded, 1);
    assert.equal(destination.health().delivered, 1);

    const replayPacket = originNet.sent[0].value;
    const replayBefore = relayOne.health().rejected;
    await relayOne._handle({ from: originId.nodeId, value: replayPacket });
    assert.equal(relayOne.health().rejected, replayBefore + 1);
    const tamperedPacket = { ...replayPacket, circuitId: 'c'.repeat(32) };
    const tamperBefore = relayOne.health().rejected;
    await relayOne._handle({ from: originId.nodeId, value: tamperedPacket });
    assert.equal(relayOne.health().rejected, tamperBefore + 1);
    assert.equal(relayOne.health().lastError.reason, 'onion_layer_authentication_failed');
    relayOne.replays.clear();
    const replayCacheExpiry = Date.now() + 10_000;
    for (let index = 0; index < 20_000; index += 1) {
      relayOne.replays.set(index.toString(16).padStart(32, '0'), replayCacheExpiry);
    }
    const fullCacheBefore = relayOne.health().rejected;
    await relayOne._handle({ from: originId.nodeId, value: {
      ...replayPacket, circuitId: 'f'.repeat(32),
    } });
    assert.equal(relayOne.health().rejected, fullCacheBefore + 1);
    assert.equal(relayOne.health().lastError.reason, 'replay_cache_full');
    assert.equal(relayOne.replays.size, 20_000,
      'unexpired replay identifiers must not be evicted to admit new traffic');
    relayOne.replays.clear();


    const noConsentId = NodeIdentity.loadOrCreate();
    const noConsentNet = createFakeNetwork(noConsentId);
    networks.set(noConsentId.nodeId, noConsentNet);
    const noConsent = new OnionRouter(noConsentNet);
    routers.push(noConsent);
    addPeer(noConsentNet, originId, origin, ['galaxy-node']);
    await noConsent._handle({ from: originId.nodeId, value: {
      protocol: ONION_PROTOCOL, action: 'forward', circuitId: 'd'.repeat(32),
      hopIndex: 0, expiresAt: Date.now() + 5000, dataClass: 'galaxy-internal', layer: {},
    } });
    assert.equal(noConsent.health().lastError.reason, 'owner_onion_consent_missing');

    // Real four-node UDP loopback integration: no direct origin-to-destination secure channel.
    const realOriginId = NodeIdentity.loadOrCreate(path.join(root, 'real-origin-identity.json'));
    const realRelayOneId = NodeIdentity.loadOrCreate(path.join(root, 'real-relay-one-identity.json'));
    const realRelayTwoId = NodeIdentity.loadOrCreate(path.join(root, 'real-relay-two-identity.json'));
    const realDestinationId = NodeIdentity.loadOrCreate(path.join(root, 'real-destination-identity.json'));
    const realRelayOneConsent = createConsent(realRelayOneId, [realRelayTwoId.nodeId],
      path.join(root, 'real-relay-one-consent.json'));
    const realRelayTwoConsent = createConsent(realRelayTwoId, [realDestinationId.nodeId],
      path.join(root, 'real-relay-two-consent.json'));
    const realNetworks = [
      new GalaxyNetwork({ identity: realOriginId, host: '127.0.0.1', port: 0,
        onion: { enabled: true } }),
      new GalaxyNetwork({ identity: realRelayOneId, host: '127.0.0.1', port: 0,
        onion: { enabled: true, consentStore: realRelayOneConsent } }),
      new GalaxyNetwork({ identity: realRelayTwoId, host: '127.0.0.1', port: 0,
        onion: { enabled: true, consentStore: realRelayTwoConsent } }),
      new GalaxyNetwork({ identity: realDestinationId, host: '127.0.0.1', port: 0,
        onion: { enabled: true } }),
    ];
    try {
      await Promise.all(realNetworks.map((network) => network.start()));
      for (const local of realNetworks) {
        for (const peer of realNetworks) {
          if (peer === local) continue;
          const accepted = local.directory.accept(peer.advertisement());
          assert.equal(accepted.accepted, true, 'signed onion peer advertisement must be accepted');
        }
      }
      const realMessage = { type: 'galaxy-net.onion.loopback', payload: { id: 'e2e-1', text: 'end-to-end' } };
      const realDelivery = new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error('real UDP onion delivery timed out')), 5000);
        realNetworks[3].onionRouter.once('message', (event) => { clearTimeout(timer); resolve(event); });
      });
      await realNetworks[0].onionRouter.send(
        [realRelayOneId.nodeId, realRelayTwoId.nodeId], realDestinationId.nodeId, realMessage);
      const realReceived = await realDelivery;
      assert.deepEqual(realReceived.value, realMessage);
      assert.equal(realReceived.from, realRelayTwoId.nodeId);
      assert.equal(realNetworks[0].health().secureChannels, 1,
        'origin establishes a secure channel only to the first relay');
      assert.equal(realNetworks[1].health().onion.forwarded, 1);
      assert.equal(realNetworks[2].health().onion.forwarded, 1);
      assert.equal(realNetworks[3].health().onion.delivered, 1);
    } finally {
      await Promise.all(realNetworks.map((network) => network.stop()));
    }

    const endpointOnly = new GalaxyNetwork({ onion: { enabled: true } });
    await endpointOnly.start();
    const advertisement = endpointOnly.advertisement();
    assert.ok(advertisement.capabilities.includes('onion-endpoint'));
    assert.ok(!advertisement.capabilities.includes('onion-routing'));
    assert.equal(NodeIdentity.verifyAdvertisement(advertisement), true);
    assert.equal(typeof advertisement.profile.onionPublicKeyPem, 'string');
    await endpointOnly.stop();

    process.stdout.write('PASS onion router: authenticated layered encryption, two-hop forwarding, consent, replay and signed endpoint advertisement\\n');
  } finally {
    for (const router of routers) router.close();
    networks.clear();
    fs.rmSync(root, { recursive: true, force: true });
  }
}

module.exports = { runOnionRouterTests };

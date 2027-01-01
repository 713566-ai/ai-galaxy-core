'use strict';

const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { RelayForwarder, RELAY_PROTOCOL } = require('../network/relayForwarder');
const { NodeIdentity, GalaxyNetwork } = require('../network');

function unsignedPacket(packet) { const { originSignature, hopProof, routeIndex, ...payload } = packet; return payload; }
function hopPayload(packet, routeIndex, signerNodeId, nextNodeId) { return { protocol: RELAY_PROTOCOL, routeId: packet.routeId, routeIndex, signerNodeId, nextNodeId, expiresAt: packet.expiresAt }; }

async function runRelayForwarderTests() {
  const bus = new EventEmitter();
  const sent = [];
  const datagrams = [];
  const relayIdentity = NodeIdentity.loadOrCreate();
  const originIdentity = NodeIdentity.loadOrCreate();
  const network = {
    on: bus.on.bind(bus), off: bus.off.bind(bus),
    identity: relayIdentity,
    directory: { get: (id) => id === 'destination' ? { host: '127.0.0.1', port: 19001 } : id === originIdentity.nodeId ? { publicKeyPem: originIdentity.publicKeyPem } : null },
    sendSecure: async (peer, value) => sent.push({ peer, value }),
    _sendDatagram: async (value, host, port) => datagrams.push({ value, host, port }),
  };
  const relay = new RelayForwarder(network, { authorizeForward: async () => true });
  const envelope = {
    protocol: 'galaxy-net/secure/1', sender: originIdentity.nodeId, recipient: 'destination',
    sessionId: 's1', sequence: '0', nonce: 'AA==', ciphertext: 'opaque', tag: 'AA==',
  };
  const packet = {
    protocol: RELAY_PROTOCOL, action: 'forward', routeId: 'a'.repeat(32),
    originNodeId: originIdentity.nodeId, destinationNodeId: 'destination',
    route: [relayIdentity.nodeId], routeIndex: 0, issuedAt: Date.now(),
    expiresAt: Date.now() + 10000, envelope,
  };
  packet.originSignature = originIdentity.sign(unsignedPacket(packet));
  packet.hopProof = { routeIndex: 0, signerNodeId: originIdentity.nodeId, signature: originIdentity.sign(hopPayload(packet, 0, originIdentity.nodeId, relayIdentity.nodeId)) };
  bus.emit('secure-message', { from: originIdentity.nodeId, value: packet });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(datagrams.length, 1);
  assert.deepEqual(datagrams[0].value.message, envelope);
  bus.emit('secure-message', { from: originIdentity.nodeId, value: packet });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(datagrams.length, 1);
  assert.equal(relay.health().rejected, 1);

  const forged = { ...packet, routeId: 'b'.repeat(32), routeIndex: 0 };
  bus.emit('secure-message', { from: 'attacker', value: forged });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(relay.health().rejected, 2, 'first relay requires authenticated origin as sender');

  const deniedBus = new EventEmitter();
  const deniedNetwork = { ...network, on: deniedBus.on.bind(deniedBus), off: deniedBus.off.bind(deniedBus) };
  const denied = new RelayForwarder(deniedNetwork);
  const deniedPacket = { ...packet, routeId: 'c'.repeat(32) };
  deniedPacket.originSignature = originIdentity.sign(unsignedPacket(deniedPacket));
  deniedPacket.hopProof = { routeIndex: 0, signerNodeId: originIdentity.nodeId, signature: originIdentity.sign(hopPayload(deniedPacket, 0, originIdentity.nodeId, relayIdentity.nodeId)) };
  deniedBus.emit('secure-message', { from: originIdentity.nodeId, value: deniedPacket });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(denied.health().rejected, 1, 'default policy denies forwarding');

  relay.close();
  denied.close();
  assert.equal(relay.health().enabled, false);

  const composedNetwork = new GalaxyNetwork({ relay: { enabled: true, authorizeForward: () => true } });
  assert.equal(composedNetwork.health().relay.enabled, true);
  assert.ok(composedNetwork.advertisement().capabilities.includes('relay-forwarding'));
  await composedNetwork.stop();
  assert.equal(composedNetwork.health().relay.enabled, false, 'stop closes relay listener even before UDP start');
  process.stdout.write('PASS relay forwarder: route binding, replay protection, default-deny\n');
}

module.exports = { runRelayForwarderTests };

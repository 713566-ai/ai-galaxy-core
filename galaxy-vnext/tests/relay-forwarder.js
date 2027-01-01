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

  // A real two-hop forwarding chain verifies the per-hop signatures.
  const relayTwoBus = new EventEmitter();
  const relayTwoIdentity = NodeIdentity.loadOrCreate();
  const relayTwoDatagrams = [];
  const relayTwoNetwork = {
    on: relayTwoBus.on.bind(relayTwoBus), off: relayTwoBus.off.bind(relayTwoBus),
    identity: relayTwoIdentity,
    directory: { get: (id) => id === originIdentity.nodeId
      ? { publicKeyPem: originIdentity.publicKeyPem }
      : id === relayIdentity.nodeId ? { publicKeyPem: relayIdentity.publicKeyPem }
      : id === 'destination' ? { host: '127.0.0.1', port: 19002 } : null },
    sendSecure: async () => { throw new Error('last relay must not forward to another hop'); },
    _sendDatagram: async (value, host, port) => relayTwoDatagrams.push({ value, host, port }),
  };
  const relayTwo = new RelayForwarder(relayTwoNetwork, { authorizeForward: async () => true });
  const relayOneBus = new EventEmitter();
  const relayOneNetwork = {
    on: relayOneBus.on.bind(relayOneBus), off: relayOneBus.off.bind(relayOneBus),
    identity: relayIdentity,
    directory: { get: (id) => id === originIdentity.nodeId
      ? { publicKeyPem: originIdentity.publicKeyPem }
      : id === relayTwoIdentity.nodeId ? { publicKeyPem: relayTwoIdentity.publicKeyPem } : null },
    sendSecure: async (peer, value) => {
      assert.equal(peer, relayTwoIdentity.nodeId);
      relayTwoBus.emit('secure-message', { from: relayIdentity.nodeId, value });
    },
    _sendDatagram: async () => { throw new Error('first relay must not deliver directly'); },
  };
  const relayOne = new RelayForwarder(relayOneNetwork, { authorizeForward: async () => true });
  const multiPacket = {
    ...packet, routeId: 'd'.repeat(32), route: [relayIdentity.nodeId, relayTwoIdentity.nodeId],
    routeIndex: 0, issuedAt: Date.now(), expiresAt: Date.now() + 10000,
  };
  multiPacket.originSignature = originIdentity.sign(unsignedPacket(multiPacket));
  multiPacket.hopProof = { routeIndex: 0, signerNodeId: originIdentity.nodeId,
    signature: originIdentity.sign(hopPayload(multiPacket, 0, originIdentity.nodeId, relayIdentity.nodeId)) };
  relayOneBus.emit('secure-message', { from: originIdentity.nodeId, value: multiPacket });
  await new Promise((resolve) => setImmediate(resolve));
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(relayTwoDatagrams.length, 1, 'two-hop chain reaches final destination');
  assert.deepEqual(relayTwoDatagrams[0].value.message, envelope);
  assert.equal(relayOne.health().forwarded, 1);
  assert.equal(relayTwo.health().forwarded, 1);
  relayOne.close();
  relayTwo.close();

  // Full UDP integration: origin -> relay A -> relay B -> destination.
  const udpA = new GalaxyNetwork({
    host: '127.0.0.1', port: 0,
    relay: { enabled: true, authorizeForward: () => true },
  });
  const udpNodes = [udpA];
  try {
    await udpA.start();
    const udpB = new GalaxyNetwork({
      host: '127.0.0.1', port: 0,
      seedNodes: [{ host: '127.0.0.1', port: udpA.port }],
      relay: { enabled: true, authorizeForward: () => true },
    });
    udpNodes.push(udpB);
    await udpB.start();
    const udpDestination = new GalaxyNetwork({
      host: '127.0.0.1', port: 0,
      seedNodes: [
        { host: '127.0.0.1', port: udpA.port },
        { host: '127.0.0.1', port: udpB.port },
      ],
    });
    udpNodes.push(udpDestination);
    await udpDestination.start();
    const udpOrigin = new GalaxyNetwork({
      host: '127.0.0.1', port: 0,
      seedNodes: [
        { host: '127.0.0.1', port: udpA.port },
        { host: '127.0.0.1', port: udpB.port },
        { host: '127.0.0.1', port: udpDestination.port },
      ],
    });
    udpNodes.push(udpOrigin);
    await udpOrigin.start();

    const discoveryDeadline = Date.now() + 2500;
    while (Date.now() < discoveryDeadline &&
      (!udpOrigin.directory.get(udpA.identity.nodeId) ||
       !udpOrigin.directory.get(udpDestination.identity.nodeId) ||
       !udpA.directory.get(udpB.identity.nodeId) ||
       !udpB.directory.get(udpDestination.identity.nodeId))) {
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    assert.ok(udpOrigin.directory.get(udpA.identity.nodeId), 'origin discovers first relay');
    assert.ok(udpOrigin.directory.get(udpDestination.identity.nodeId), 'origin discovers destination for E2E session');
    assert.ok(udpA.directory.get(udpB.identity.nodeId), 'first relay discovers second relay');
    assert.ok(udpB.directory.get(udpDestination.identity.nodeId), 'exit relay discovers destination');

    let receiveResolve;
    const received = new Promise((resolve) => { receiveResolve = resolve; });
    udpDestination.once('secure-message', receiveResolve);
    const payload = { type: 'relay.integration', value: 'end-to-end payload' };
    await udpOrigin.sendViaRelay(
      [udpA.identity.nodeId, udpB.identity.nodeId],
      udpDestination.identity.nodeId,
      payload,
    );
    const event = await Promise.race([
      received,
      new Promise((_, reject) => setTimeout(() => reject(new Error('multi-hop UDP relay delivery timed out')), 3000)),
    ]);
    assert.deepEqual(event.value, payload);
    assert.equal(udpA.health().relay.forwarded, 1);
    assert.equal(udpB.health().relay.forwarded, 1);
  } finally {
    await Promise.all(udpNodes.reverse().map((node) => node.stop().catch(() => {})));
  }

  // Duplicate packets arriving while async policy authorization is pending
  // must not both pass through to the forwarding operation.
  const concurrentBus = new EventEmitter();
  const concurrentDatagrams = [];
  let releaseAuthorization;
  let markAuthorizationStarted;
  const authorizationGate = new Promise((resolve) => { releaseAuthorization = resolve; });
  const authorizationStarted = new Promise((resolve) => { markAuthorizationStarted = resolve; });
  const concurrentNetwork = {
    ...network,
    on: concurrentBus.on.bind(concurrentBus), off: concurrentBus.off.bind(concurrentBus),
    _sendDatagram: async (value, host, port) => concurrentDatagrams.push({ value, host, port }),
  };
  const concurrentRelay = new RelayForwarder(concurrentNetwork, {
    authorizeForward: async () => { markAuthorizationStarted(); await authorizationGate; return true; },
  });
  const concurrentPacket = { ...packet, routeId: 'e'.repeat(32) };
  concurrentPacket.originSignature = originIdentity.sign(unsignedPacket(concurrentPacket));
  concurrentPacket.hopProof = { routeIndex: 0, signerNodeId: originIdentity.nodeId,
    signature: originIdentity.sign(hopPayload(concurrentPacket, 0, originIdentity.nodeId, relayIdentity.nodeId)) };
  concurrentBus.emit('secure-message', { from: originIdentity.nodeId, value: concurrentPacket });
  await authorizationStarted;
  concurrentBus.emit('secure-message', { from: originIdentity.nodeId, value: concurrentPacket });
  await new Promise((resolve) => setImmediate(resolve));
  releaseAuthorization();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(concurrentDatagrams.length, 1, 'concurrent replay is forwarded only once');
  assert.equal(concurrentRelay.health().rejected, 1);
  concurrentRelay.close();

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

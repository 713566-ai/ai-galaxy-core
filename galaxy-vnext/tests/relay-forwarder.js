'use strict';

const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { RelayForwarder, RELAY_PROTOCOL } = require('../network/relayForwarder');

async function runRelayForwarderTests() {
  const bus = new EventEmitter();
  const sent = [];
  const datagrams = [];
  const network = {
    on: bus.on.bind(bus), off: bus.off.bind(bus),
    identity: { nodeId: 'relay-a' },
    directory: { get: (id) => id === 'destination' ? { host: '127.0.0.1', port: 19001 } : null },
    sendSecure: async (peer, value) => sent.push({ peer, value }),
    _sendDatagram: async (value, host, port) => datagrams.push({ value, host, port }),
  };
  const relay = new RelayForwarder(network, { authorizeForward: async () => true });
  const envelope = {
    protocol: 'galaxy-net/secure/1', sender: 'origin', recipient: 'destination',
    sessionId: 's1', sequence: '0', nonce: 'AA==', ciphertext: 'opaque', tag: 'AA==',
  };
  const packet = {
    protocol: RELAY_PROTOCOL, action: 'forward', routeId: 'a'.repeat(32),
    originNodeId: 'origin', destinationNodeId: 'destination',
    route: ['relay-a'], routeIndex: 0, issuedAt: Date.now(),
    expiresAt: Date.now() + 10000, envelope,
  };
  bus.emit('secure-message', { from: 'origin', value: packet });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(datagrams.length, 1);
  assert.deepEqual(datagrams[0].value.message, envelope);
  bus.emit('secure-message', { from: 'origin', value: packet });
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
  deniedBus.emit('secure-message', { from: 'origin', value: { ...packet, routeId: 'c'.repeat(32) } });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(denied.health().rejected, 1, 'default policy denies forwarding');

  relay.close();
  denied.close();
  assert.equal(relay.health().enabled, false);
  process.stdout.write('PASS relay forwarder: route binding, replay protection, default-deny\n');
}

module.exports = { runRelayForwarderTests };

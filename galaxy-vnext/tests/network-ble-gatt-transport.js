'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { NodeIdentity } = require('../network');
const { SecureChannel } = require('../network/secureChannel');
const { BleFragmentReassembler, decodeFragment, encodeMessage } = require('../agents/network/bleFrameCodec');
const { BleGattTransportAdapter } = require('../agents/network/bleGattTransportAdapter');

function makePlugin() {
  const listeners = new Map();
  return {
    native: { bleGattAvailable: true, gattConnectedPeers: 1 },
    sent: [],
    async capabilities() { return { ...this.native }; },
    async addListener(name, callback) {
      if (!listeners.has(name)) listeners.set(name, new Set());
      listeners.get(name).add(callback);
      return { remove: () => listeners.get(name).delete(callback) };
    },
    async startBleDiscovery(options) { return { started: true, ...options }; },
    async sendGattFrame(frame) { this.sent.push(frame); return { accepted: true }; },
    emit(name, value) {
      for (const callback of listeners.get(name) || []) callback(value);
    },
    listenerCount(name) { return (listeners.get(name) || new Set()).size; },
  };
}

function makeSecureProvider(options = {}) {
  const address = options.address || 'AA:BB:CC:DD:EE:FF';
  const localNode = 'local-node';
  const peerNode = options.peerNode || 'peer-node';
  const authenticated = options.authenticated !== false;
  return {
    identityBindingVerified: options.identityBindingVerified !== false,
    encryptForNode: async (nodeId, value) => ({
      address,
      frame: Buffer.from(JSON.stringify({ sender: localNode, recipient: nodeId, value })),
    }),
    decryptFromAddress: async (peerAddress, frame) => {
      const decoded = JSON.parse(Buffer.from(frame).toString('utf8'));
      return { nodeId: decoded.sender, value: decoded.value };
    },
    isPeerAuthenticated: (nodeId, peerAddress) =>
      authenticated && peerAddress === address && nodeId === peerNode,
    mtuForAddress: () => 48,
  };
}

async function flush() {
  await new Promise((resolve) => setImmediate(resolve));
}

async function runBleGattTransportTests() {
  const payload = Buffer.from('A'.repeat(180));
  const encoded = encodeMessage(payload, { mtu: 48, messageId: 0x12345678 });
  assert.ok(encoded.fragmentCount > 1);
  assert.equal(encoded.payloadBytes, payload.length);
  assert.ok(encoded.frames.every((frame) => frame.length <= 45));
  assert.equal(decodeFragment(encoded.frames[0], { mtu: 48 }).accepted, true);

  const reassembler = new BleFragmentReassembler();
  let completed = null;
  for (const frame of encoded.frames.slice().reverse()) {
    const result = reassembler.accept('peer-A', frame, { mtu: 48 });
    assert.equal(result.accepted, true);
    if (result.complete) completed = result.payload;
  }
  assert.deepEqual(completed, payload);
  assert.equal(reassembler.health().pendingMessages, 0);
  assert.equal(reassembler.health().bufferedBytes, 0);

  const duplicateSet = encodeMessage(Buffer.from('duplicate test payload'), { mtu: 32, messageId: 7 });
  const duplicateAssembler = new BleFragmentReassembler();
  assert.equal(duplicateAssembler.accept('peer-A', duplicateSet.frames[0], { mtu: 32 }).accepted, true);
  const duplicate = duplicateAssembler.accept('peer-A', duplicateSet.frames[0], { mtu: 32 });
  assert.equal(duplicate.accepted, true);
  assert.equal(duplicate.duplicate, true);

  const conflictingSet = encodeMessage(Buffer.from('conflict test payload'), { mtu: 32, messageId: 8 });
  const conflictAssembler = new BleFragmentReassembler();
  assert.equal(conflictAssembler.accept('peer-A', conflictingSet.frames[0], { mtu: 32 }).accepted, true);
  const changed = Buffer.from(conflictingSet.frames[0]);
  changed[changed.length - 1] ^= 0x01;
  assert.deepEqual(conflictAssembler.accept('peer-A', changed, { mtu: 32 }),
    { accepted: false, reason: 'fragment_content_conflict' });
  assert.equal(conflictAssembler.health().pendingMessages, 0);

  const invalidHeader = Buffer.from(encoded.frames[0]);
  invalidHeader[0] = 0;
  assert.equal(decodeFragment(invalidHeader, { mtu: 48 }).reason, 'invalid_frame_header');
  assert.equal(decodeFragment(Buffer.alloc(3), { mtu: 48 }).reason, 'invalid_frame_length');
  assert.throws(() => encodeMessage(Buffer.alloc(4096), { mtu: 23 }),
    /too many fragments/);

  let now = 1000;
  const expiryAssembler = new BleFragmentReassembler({ ttlMs: 1000, clock: () => now });
  const expiring = encodeMessage(Buffer.from('expire this message'), { mtu: 32, messageId: 9 });
  assert.ok(expiring.frames.length > 1);
  assert.equal(expiryAssembler.accept('peer-A', expiring.frames[0], { mtu: 32 }).accepted, true);
  now += 1001;
  expiryAssembler.prune();
  assert.equal(expiryAssembler.health().pendingMessages, 0);
  assert.equal(expiryAssembler.health().expiredMessages, 1);

  const capacityAssembler = new BleFragmentReassembler({ maxConcurrentMessages: 1 });
  const first = encodeMessage(Buffer.from('first payload long enough'), { mtu: 32, messageId: 10 });
  const second = encodeMessage(Buffer.from('second payload long enough'), { mtu: 32, messageId: 11 });
  assert.equal(capacityAssembler.accept('peer-A', first.frames[0], { mtu: 32 }).accepted, true);
  assert.deepEqual(capacityAssembler.accept('peer-A', second.frames[0], { mtu: 32 }),
    { accepted: false, reason: 'reassembly_capacity' });

  const identityRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'galnet-ble-identities-'));
  try {
    const localIdentity = NodeIdentity.loadOrCreate(path.join(identityRoot, 'local', 'identity.json'));
    const peerIdentity = NodeIdentity.loadOrCreate(path.join(identityRoot, 'peer', 'identity.json'));
    const localChannel = new SecureChannel(localIdentity, {
      nodeId: peerIdentity.nodeId, publicKeyPem: peerIdentity.publicKeyPem,
    });
    const peerChannel = new SecureChannel(peerIdentity, {
      nodeId: localIdentity.nodeId, publicKeyPem: localIdentity.publicKeyPem,
    });
    const localHello = localChannel.createHello();
    const peerHello = peerChannel.createHello();
    assert.equal(localChannel.acceptHello(peerHello).accepted, true);
    assert.equal(peerChannel.acceptHello(localHello).accepted, true);
    const localAck = localChannel.createHelloAck();
    const peerAck = peerChannel.createHelloAck();
    assert.equal(localChannel.acceptHelloAck(peerAck).accepted, true);
    assert.equal(peerChannel.acceptHelloAck(localAck).accepted, true);
    const secureAddress = '12:34:56:78:9A:BC';
    const secureProvider = {
      identityBindingVerified: true,
      encryptForNode: async (nodeId, value) => {
        assert.equal(nodeId, peerIdentity.nodeId);
        return {
          address: secureAddress,
          frame: Buffer.from(JSON.stringify(localChannel.encrypt(value))),
        };
      },
      decryptFromAddress: async (address, bytes) => {
        assert.equal(address, secureAddress);
        const envelope = JSON.parse(Buffer.from(bytes).toString('utf8'));
        assert.equal(envelope.sender, peerIdentity.nodeId);
        assert.equal(envelope.recipient, localIdentity.nodeId);
        const opened = localChannel.decrypt(envelope);
        if (!opened.accepted) throw new Error('GAL-NET secure-channel rejected BLE envelope: ' + opened.reason);
        return { nodeId: envelope.sender, value: opened.value };
      },
      isPeerAuthenticated: (nodeId, address) =>
        nodeId === peerIdentity.nodeId && address === secureAddress &&
        localChannel.state === 'established' && peerChannel.state === 'established' &&
        localChannel.localHelloAcknowledged && peerChannel.localHelloAcknowledged,
      mtuForAddress: () => 48,
    };
    const securePlugin = makePlugin();
    const secureAdapter = new BleGattTransportAdapter({
      plugin: securePlugin, secureChannelProvider: secureProvider,
    });
    await secureAdapter.ready;
    const sentSecure = await secureAdapter.send(peerIdentity.nodeId, {
      type: 'ble.secure.test', payload: { sequence: 1 },
    });
    const outboundReassembler = new BleFragmentReassembler();
    let outboundEnvelope = null;
    for (const item of securePlugin.sent) {
      const result = outboundReassembler.accept(secureAddress,
        Buffer.from(item.value, 'base64'), { mtu: 48 });
      if (result.complete) outboundEnvelope = JSON.parse(result.payload.toString('utf8'));
    }
    assert.ok(outboundEnvelope);
    assert.equal(outboundEnvelope.sender, localIdentity.nodeId);
    assert.equal(outboundEnvelope.recipient, peerIdentity.nodeId);
    const peerOpened = peerChannel.decrypt(outboundEnvelope);
    assert.equal(peerOpened.accepted, true);
    assert.deepEqual(peerOpened.value, {
      type: 'ble.secure.test', payload: { sequence: 1 },
    });

    const inboundEnvelope = peerChannel.encrypt({ type: 'ble.secure.reply', payload: { ok: true } });
    const inboundFrames = encodeMessage(Buffer.from(JSON.stringify(inboundEnvelope)),
      { mtu: 48, messageId: 0x0badcafe });
    for (const frame of inboundFrames.frames.slice().reverse()) {
      securePlugin.emit('gattFrameReceived', {
        address: secureAddress, mtu: 48, value: frame.toString('base64'),
      });
      await flush();
    }
    const secureReceived = await secureAdapter.receive({ timeoutMs: 100 });
    assert.equal(secureReceived.from, peerIdentity.nodeId);
    assert.deepEqual(secureReceived.value, {
      type: 'ble.secure.reply', payload: { ok: true },
    });

    for (const frame of inboundFrames.frames) {
      securePlugin.emit('gattFrameReceived', {
        address: secureAddress, mtu: 48, value: frame.toString('base64'),
      });
      await flush();
    }
    assert.ok(secureAdapter.rejectedMessages > 0,
      'replayed GAL-NET secure envelopes must be rejected after BLE reassembly');
    secureAdapter.close();
  } finally {
    fs.rmSync(identityRoot, { recursive: true, force: true });
  }

  const plugin = makePlugin();
  const provider = makeSecureProvider();
  const adapter = new BleGattTransportAdapter({ plugin, secureChannelProvider: provider, maxQueue: 2 });
  await adapter.ready;
  assert.equal(adapter.capabilities().available, true);
  assert.equal(adapter.capabilities().identityBound, true);
  const discovery = await adapter.discover({ durationMs: 2000 });
  assert.deepEqual(discovery, { started: true, durationMs: 2000 });

  plugin.native.bleGattAvailable = false;
  await adapter.refreshCapabilities();
  assert.equal(adapter.capabilities().available, false);
  await assert.rejects(adapter.send('peer-node', { hello: 'world' }),
    (error) => error.code === 'galaxy_net.ble_gatt_unavailable');
  plugin.native.bleGattAvailable = true;
  await adapter.refreshCapabilities();

  const sent = await adapter.send('peer-node', { hello: 'world' });
  assert.equal(sent.nodeId, 'peer-node');
  assert.ok(sent.fragmentsSent > 1);
  assert.equal(plugin.sent.length, sent.fragmentsSent);
  assert.ok(plugin.sent.every((item) => item.address === 'AA:BB:CC:DD:EE:FF'));

  const inbound = Buffer.from(JSON.stringify({ sender: 'peer-node', value: { reply: 'secure' } }));
  const inboundFrames = encodeMessage(inbound, { mtu: 48, messageId: 101 });
  for (const frame of inboundFrames.frames.slice().reverse()) {
    plugin.emit('gattFrameReceived', {
      address: 'AA:BB:CC:DD:EE:FF',
      mtu: 48,
      value: frame.toString('base64'),
    });
    await flush();
  }
  const received = await adapter.receive({ timeoutMs: 100 });
  assert.deepEqual(received.value, { reply: 'secure' });
  assert.equal(received.from, 'peer-node');

  const unboundPlugin = makePlugin();
  const unboundAdapter = new BleGattTransportAdapter({
    plugin: unboundPlugin,
    secureChannelProvider: makeSecureProvider({ identityBindingVerified: false }),
  });
  await unboundAdapter.ready;
  assert.equal(unboundAdapter.capabilities().available, false);
  assert.equal(unboundAdapter.capabilities().identityBound, false);
  await assert.rejects(unboundAdapter.send('peer-node', { x: 1 }),
    (error) => error.code === 'galaxy_net.ble_identity_binding_unavailable');
  unboundAdapter.close();

  const unauthenticatedPlugin = makePlugin();
  const unauthenticatedAdapter = new BleGattTransportAdapter({
    plugin: unauthenticatedPlugin,
    secureChannelProvider: makeSecureProvider({ authenticated: false }),
  });
  await unauthenticatedAdapter.ready;
  const unauthInbound = encodeMessage(inbound, { mtu: 48, messageId: 102 });
  for (const frame of unauthInbound.frames) {
    unauthenticatedPlugin.emit('gattFrameReceived', {
      address: 'AA:BB:CC:DD:EE:FF', mtu: 48, value: frame.toString('base64'),
    });
    await flush();
  }
  assert.equal(unauthenticatedAdapter.queue.length, 0);
  assert.ok(unauthenticatedAdapter.rejectedMessages > 0);
  await assert.rejects(unauthenticatedAdapter.send('peer-node', { x: 1 }),
    (error) => error.code === 'galaxy_net.ble_peer_not_authenticated');

  const queuePlugin = makePlugin();
  const queueAdapter = new BleGattTransportAdapter({
    plugin: queuePlugin, secureChannelProvider: provider, maxQueue: 1,
  });
  await queueAdapter.ready;
  for (const [messageId, value] of [[201, 'one'], [202, 'two']]) {
    const bytes = Buffer.from(JSON.stringify({ sender: 'peer-node', value }));
    const frames = encodeMessage(bytes, { mtu: 48, messageId });
    for (const frame of frames.frames) {
      queuePlugin.emit('gattFrameReceived', {
        address: 'AA:BB:CC:DD:EE:FF', mtu: 48, value: frame.toString('base64'),
      });
      await flush();
    }
  }
  assert.equal(queueAdapter.queue.length, 1);
  assert.equal(queueAdapter.droppedMessages, 1);

  const disconnectPlugin = makePlugin();
  const disconnectAdapter = new BleGattTransportAdapter({
    plugin: disconnectPlugin, secureChannelProvider: provider,
  });
  await disconnectAdapter.ready;
  const partial = encodeMessage(Buffer.from('partial frame that will not complete'), {
    mtu: 32, messageId: 303,
  });
  disconnectPlugin.emit('gattFrameReceived', {
    address: 'AA:BB:CC:DD:EE:FF', mtu: 32, value: partial.frames[0].toString('base64'),
  });
  await flush();
  assert.equal(disconnectAdapter.reassembler.health().pendingMessages, 1);
  disconnectPlugin.emit('gattPeerDisconnected', { address: 'AA:BB:CC:DD:EE:FF' });
  assert.equal(disconnectAdapter.reassembler.health().pendingMessages, 0);

  const pendingReceive = disconnectAdapter.receive();
  disconnectAdapter.close();
  assert.equal(await pendingReceive, null);
  assert.equal(disconnectPlugin.listenerCount('gattFrameReceived'), 0);
  assert.equal(disconnectPlugin.listenerCount('gattPeerDisconnected'), 0);
  adapter.close();
  unauthenticatedAdapter.close();
  queueAdapter.close();
  return true;
}

if (require.main === module) {
  runBleGattTransportTests().then(() => {
    console.log('Domain 11 BLE GATT frame transport tests: passed');
  }).catch((error) => {
    console.error(error && error.stack ? error.stack : error);
    process.exitCode = 1;
  });
}

module.exports = { runBleGattTransportTests };

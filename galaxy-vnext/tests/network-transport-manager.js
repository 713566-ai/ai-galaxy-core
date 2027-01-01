'use strict';

const assert = require('node:assert/strict');
const { TransportAbstraction } = require('../agents/network/transportAbstraction');
const { TransportManager } = require('../agents/network/transportManager');
const { UdpTransportAdapter } = require('../agents/network/udpTransportAdapter');
const { GalaxyNetwork, NodeIdentity } = require('../network');

class TestAdapter extends TransportAbstraction {
  constructor(id, options = {}) {
    super({ id, kind: options.kind || 'test', cost: options.cost ?? 1,
      speed: options.speed ?? 1, reliability: options.reliability ?? 1 });
    this.available = options.available !== false;
    this.fail = options.fail === true;
    this.sent = [];
    this.messages = [];
  }
  async send(nodeId, data) {
    if (this.fail) throw new Error(this.id + ' simulated adapter failure');
    this.sent.push({ nodeId, data });
    return { accepted: true, transportId: this.id };
  }
  async receive() { return this.messages.shift() || null; }
  async discover() { return { transportId: this.id, discovered: true }; }
  capabilities() {
    return { ...super.capabilities(), available: this.available };
  }
}

async function waitFor(predicate, timeoutMs = 5000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (predicate()) return;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  assert.fail('timed out waiting for condition');
}

async function runNetworkTransportManagerTests() {
  assert.throws(() => TransportAbstraction.validate({ send() {} }), /must implement receive/);
  const preferred = new TestAdapter('preferred', { cost: 1, speed: 10, reliability: 0.99 });
  const backup = new TestAdapter('backup', { cost: 3, speed: 2, reliability: 0.8 });
  const unavailable = new TestAdapter('offline', { available: false });
  const manager = new TransportManager({ failureCooldownMs: 10000 });
  manager.register(preferred);
  manager.register(backup);
  manager.register(unavailable);
  assert.deepEqual(manager.selectTransports().map((item) => item.id), ['preferred', 'backup'],
    'manager ranks available transports by reliability, speed and cost');
  assert.equal(manager.selectTransports()[0].id, 'preferred');

  preferred.fail = true;
  const failover = await manager.send('node-1', { type: 'probe', value: 7 });
  assert.equal(failover.transportId, 'backup', 'failed preferred transport falls back to the next eligible transport');
  assert.equal(failover.previousFailures[0].transportId, 'preferred');
  assert.equal(backup.sent.length, 1);
  assert.equal(manager.selectTransports()[0].id, 'backup', 'failed transport enters cooldown');

  const parallelA = new TestAdapter('parallel-a', { cost: 1, speed: 3, reliability: 0.9 });
  const parallelB = new TestAdapter('parallel-b', { cost: 2, speed: 2, reliability: 0.8 });
  const parallel = new TransportManager({ parallelTransports: true, maxParallel: 2 });
  parallel.register(parallelA);
  parallel.register(parallelB);
  const fanout = await parallel.send('node-2', { type: 'fanout' });
  assert.equal(fanout.mode, 'parallel');
  assert.equal(fanout.sent, 2, 'parallel mode delivers through both available adapters');
  assert.equal(parallelA.sent.length, 1);
  assert.equal(parallelB.sent.length, 1);

  const right = new GalaxyNetwork({ identity: NodeIdentity.loadOrCreate(), host: '127.0.0.1', port: 0,
    refreshIntervalMs: 60000, pathProbeIntervalMs: 60000 });
  await right.start();
  const left = new GalaxyNetwork({ identity: NodeIdentity.loadOrCreate(), host: '127.0.0.1', port: 0,
    seedNodes: [{ host: '127.0.0.1', port: right.port }],
    refreshIntervalMs: 60000, pathProbeIntervalMs: 60000 });
  const udpLeft = new UdpTransportAdapter(left);
  const udpRight = new UdpTransportAdapter(right, { maxQueue: 2 });
  const realManager = new TransportManager();
  const realReceiverManager = new TransportManager();
  realManager.register(udpLeft);
  realReceiverManager.register(udpRight);
  try {
    await left.start();
    await waitFor(() => {
      const l = left.secureChannels.get(right.identity.nodeId);
      const r = right.secureChannels.get(left.identity.nodeId);
      return l && r && l.state === 'established' && r.state === 'established' &&
        l.localHelloAcknowledged && r.localHelloAcknowledged;
    }, 7000);
    const payload = { protocol: 'transport-manager-test/1', nonce: 'udp-real-001' };
    const delivered = realReceiverManager.receive({ timeoutMs: 3000 });
    const sent = await realManager.send(right.identity.nodeId, payload);
    assert.equal(sent.transportId, udpLeft.id, 'real IP/UDP adapter is selected by the manager');
    const received = await delivered;
    assert.ok(received, 'real UDP secure message is received through Transport Manager');
    assert.equal(received.transportId, udpRight.id);
    assert.equal(received.message.from, left.identity.nodeId);
    assert.deepEqual(received.message.value, payload);
    for (let index = 0; index < 3; index += 1) {
      await realManager.send(right.identity.nodeId, {
        protocol: 'transport-manager-test/1', nonce: 'buffered-' + index,
      });
    }
    await waitFor(() => udpRight.capabilities().receiveQueueDepth === 2 &&
      udpRight.capabilities().droppedMessages === 1);
    const bufferedFirst = await udpRight.receive({ timeoutMs: 1000 });
    const bufferedSecond = await udpRight.receive({ timeoutMs: 1000 });
    assert.equal(bufferedFirst.value.nonce, 'buffered-0');
    assert.equal(bufferedSecond.value.nonce, 'buffered-1');
    assert.equal(udpRight.capabilities().receiveQueueLimit, 2);
    assert.equal(udpRight.capabilities().droppedMessages, 1,
      'bounded receive queue drops newest overflow without reordering accepted messages');
    assert.equal(udpLeft.capabilities().kind, 'ip-udp');
    assert.equal(udpLeft.capabilities().secure, true);
    assert.equal(realManager.health().available, 1);
    const discovery = await udpLeft.discover();
    assert.ok(discovery.topology.some((peer) => peer.nodeId === right.identity.nodeId),
      'UDP adapter delegates peer discovery to the live Galaxy Network');
    process.stdout.write('PASS Domain 11 transport abstraction, selection, failover, parallel fan-out and real secure UDP adapter\\n');
  } finally {
    udpLeft.close();
    udpRight.close();
    await Promise.all([left.stop(), right.stop()]);
  }
}

if (require.main === module) {
  runNetworkTransportManagerTests().catch((error) => {
    process.stderr.write((error.stack || String(error)) + '\\n');
    process.exitCode = 1;
  });
}

module.exports = { runNetworkTransportManagerTests };

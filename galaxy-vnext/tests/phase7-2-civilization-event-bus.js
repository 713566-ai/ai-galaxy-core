'use strict';

const assert = require('assert');
const path = require('path');
const fs = require('fs');
const { CivilizationEventBus } = require('../events/civilizationEventBus');
const { createCivilizationCompositionRoot } = require('../civilization/compositionRoot');
const { computeDomainStateHash } = require('../domain/worldState');

function event(eventId, type = 'agent.action', seq = 1, payload = {}) {
  return {
    eventId,
    eventCanonicalHash: `hash_${eventId}`,
    txId: `tx_${seq}`,
    seq,
    type,
    tick: 1,
    simTimeMs: 1000,
    source: { kind: 'kernel', name: 'core' },
    causationId: null,
    correlationId: null,
    payload,
    prevDomainStateHash: 'prev',
    nextDomainStateHash: 'next',
  };
}

async function test(name, fn) {
  await fn();
  console.log(`PASS ${name}`);
}

async function main() {
  await test('publish/subscribe routes one event to multiple subscribers in order', async () => {
    const bus = new CivilizationEventBus();
    const seen = [];
    bus.subscribe('agent.action', async (value) => { seen.push(`a:${value.eventId}`); }, { id: 'a' });
    bus.subscribe(['agent.action', 'agent.learn'], (value) => { seen.push(`b:${value.eventId}`); }, { id: 'b' });
    await bus.publish(event('ordered-1'));
    await bus.publish(event('ordered-2', 'agent.learn', 2));
    await bus.drain();
    assert.deepStrictEqual(seen, ['a:ordered-1', 'b:ordered-1', 'b:ordered-2']);
    assert.strictEqual(bus.stats().delivered, 3);
  });

  await test('duplicate delivery is idempotent and conflicting IDs are rejected', async () => {
    const bus = new CivilizationEventBus();
    let count = 0;
    bus.subscribe('*', () => { count += 1; });
    const one = event('duplicate-1');
    await bus.publish(one);
    assert.strictEqual((await bus.publish(one)).status, 'duplicate');
    await bus.drain();
    assert.strictEqual(count, 1);
    await assert.rejects(bus.publish(event('duplicate-1', 'agent.learn')), { code: 'event.id_conflict' });
    assert.strictEqual(bus.stats().duplicate, 1);
  });

  await test('subscriber failure is retained and retry skips already completed subscribers', async () => {
    const bus = new CivilizationEventBus();
    let first = 0;
    let second = 0;
    let fail = true;
    bus.subscribe('*', () => { first += 1; }, { id: 'first' });
    bus.subscribe('*', () => { second += 1; if (fail) throw new Error('temporary'); }, { id: 'second' });
    await bus.publish(event('retry-1'));
    await bus.drain();
    assert.strictEqual(bus.stats().failedPending, 1);
    assert.strictEqual(first, 1);
    fail = false;
    const result = await bus.retryFailed();
    assert.strictEqual(result.pending, 0);
    assert.strictEqual(first, 1);
    assert.strictEqual(second, 2);
    assert.strictEqual(bus.stats().errors, 1);
  });

  await test('shutdown remains closing with failed event retained; explicit retry closes cleanly', async () => {
    const bus = new CivilizationEventBus();
    let available = false;
    bus.subscribe('*', () => {
      if (!available) throw new Error('not ready');
    });
    await bus.publish(event('shutdown-failure'));
    const stopped = await bus.shutdown();
    assert.strictEqual(stopped.closed, false);
    assert.strictEqual(stopped.state, 'closing');
    assert.strictEqual(stopped.pendingEvents, 1);
    assert.strictEqual(bus.stats().failedPending, 1);
    available = true;
    const retry = await bus.retryFailed();
    assert.strictEqual(retry.state, 'closed');
    assert.strictEqual(retry.retried, 1);
    assert.strictEqual(bus.stats().closed, true);
    assert.strictEqual(bus.stats().failedPending, 0);
    await assert.rejects(bus.publish(event('after-retry-close')), { code: 'event.bus_closed' });
  });

  await test('bounded queue applies backpressure including in-flight work', async () => {
    const bus = new CivilizationEventBus({ maxQueueSize: 1 });
    let unblock;
    bus.subscribe('*', () => new Promise((resolve) => { unblock = resolve; }));
    await bus.publish(event('capacity-1'));
    await new Promise((resolve) => setImmediate(resolve));
    await assert.rejects(bus.publish(event('capacity-2', 'agent.learn', 2)), { code: 'event.backpressure' });
    unblock();
    await bus.drain();
    assert.strictEqual(bus.stats().outstanding, 0);
    assert.strictEqual(bus.stats().rejected, 1);
  });

  await test('unsubscribe prevents later deliveries; shutdown rejects further publish', async () => {
    const bus = new CivilizationEventBus();
    let count = 0;
    const unsubscribe = bus.subscribe('*', () => { count += 1; }, { id: 'remove-me' });
    assert.strictEqual(unsubscribe(), true);
    assert.strictEqual(unsubscribe(), false);
    await bus.publish(event('unsubscribe-1'));
    await bus.drain();
    await bus.shutdown();
    await assert.rejects(bus.publish(event('after-close')), { code: 'event.bus_closed' });
    assert.strictEqual(count, 0);
    assert.strictEqual(bus.stats().closed, true);
  });

  await test('recursive publication is rejected to prevent event loops', async () => {
    const bus = new CivilizationEventBus();
    let code;
    bus.subscribe('*', async () => {
      try { await bus.publish(event('loop-child')); } catch (error) { code = error.code; }
    });
    await bus.publish(event('loop-parent'));
    await bus.drain();
    assert.strictEqual(code, 'event.reentrant_publish_forbidden');
    assert.strictEqual(bus.stats().accepted, 1);
  });

  await test('Composition Root forwards committed kernel events without mutating WorldState', async () => {
    const dataDir = path.join(__dirname, '.phase7-2-tmp');
    fs.rmSync(dataDir, { recursive: true, force: true });
    const root = createCivilizationCompositionRoot({ dataDir, eventBusOptions: { maxQueueSize: 32 } });
    try {
      const services = root.initialize();
      assert.strictEqual(root.initialize().kernel, services.kernel);
      const received = [];
      root.eventBus.subscribe(['tick.started', 'tick.completed'], (value) => received.push(value), { id: 'audit' });
      root.start();
      root.start();
      services.kernel.tick();
      const before = computeDomainStateHash(services.kernel.getState());
      await root.eventBus.drain();
      const after = computeDomainStateHash(services.kernel.getState());
      assert.deepStrictEqual(received.map((value) => value.type), ['tick.started', 'tick.completed']);
      assert.deepStrictEqual(received.map((value) => value.seq), [1, 2]);
      assert.strictEqual(before, after);
      assert.strictEqual(root.health().kernelEventAdapter.forwarded, 2);
      assert.strictEqual(root.health().downstreamEventRoutes.businessBrain, false);
      assert.strictEqual(root.health().downstreamEventRoutes.economicLearning, false);
    } finally {
      await root.stop();
      fs.rmSync(dataDir, { recursive: true, force: true });
    }
  });

  console.log('\nPhase 7.2 Civilization Event Bus: 8/8 passed');
}

main().catch((error) => {
  console.error(error.stack || error);
  process.exitCode = 1;
});

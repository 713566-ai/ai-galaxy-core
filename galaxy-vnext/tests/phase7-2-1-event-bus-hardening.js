'use strict';

const assert = require('assert');
const path = require('path');
const { EventBus } = require('../events/eventBus');
const { CivilizationEventBus, STATES } = require('../events/civilizationEventBus');
const { createCivilizationCompositionRoot, START_ORDER } = require('../civilization/compositionRoot');

function event(id, seq = 1) {
  return {
    eventId: id, eventCanonicalHash: `hash-${id}`, txId: `tx-${seq}`, seq,
    type: 'agent.action', tick: 1, simTimeMs: 1000,
    source: { kind: 'kernel', name: 'core' }, causationId: null, correlationId: null,
    payload: {}, prevDomainStateHash: 'prev', nextDomainStateHash: 'next',
  };
}

const turn = () => new Promise((resolve) => setImmediate(resolve));
async function test(name, run) {
  await run();
  console.log(`PASS ${name}`);
}

async function main() {
  let passed = 0;
  const check = async (name, run) => { await test(name, run); passed += 1; };

  await check('retry after unsubscribe keeps the original recipient snapshot', async () => {
    const bus = new CivilizationEventBus();
    let successful = 0;
    let failing = 0;
    let shouldFail = true;
    bus.subscribe('*', () => { successful += 1; }, { id: 'stable' });
    const removeFailing = bus.subscribe('*', () => {
      failing += 1;
      if (shouldFail) throw new Error('temporary failure');
    }, { id: 'retry-target' });
    await bus.publish(event('retry-unsubscribe'));
    await bus.drain();
    assert.strictEqual(removeFailing(), true);
    shouldFail = false;
    await bus.retryFailed();
    assert.strictEqual(successful, 1);
    assert.strictEqual(failing, 2);
    assert.strictEqual(bus.stats().outstanding, 0);
  });

  await check('same-ID registration has a new token and old disposer cannot remove it', async () => {
    const bus = new CivilizationEventBus();
    let oldCalls = 0;
    let newCalls = 0;
    let shouldFail = true;
    const oldDisposer = bus.subscribe('*', () => {
      oldCalls += 1;
      if (shouldFail) throw new Error('retry old registration');
    }, { id: 'reused' });
    await bus.publish(event('same-id-old'));
    await bus.drain();
    assert.strictEqual(oldDisposer(), true);
    const newDisposer = bus.subscribe('*', () => { newCalls += 1; }, { id: 'reused' });
    assert.strictEqual(oldDisposer(), false);
    shouldFail = false;
    await bus.retryFailed();
    assert.strictEqual(oldCalls, 2);
    assert.strictEqual(newCalls, 0);
    await bus.publish(event('same-id-new', 2));
    await bus.drain();
    assert.strictEqual(newCalls, 1);
    assert.strictEqual(newDisposer(), true);
  });

  await check('successful recipient is not repeated after a later recipient errors', async () => {
    const bus = new CivilizationEventBus();
    let first = 0;
    let second = 0;
    let fail = true;
    bus.subscribe('*', () => { first += 1; }, { id: 'first' });
    bus.subscribe('*', () => { second += 1; if (fail) throw Error('failure'); }, { id: 'second' });
    await bus.publish(event('ordered-retry'));
    await bus.drain();
    fail = false;
    await bus.retryFailed();
    assert.deepStrictEqual([first, second], [1, 2]);
  });

  await check('close waits for an async handler and rejects publish while closing', async () => {
    const bus = new CivilizationEventBus();
    let release;
    bus.subscribe('*', () => new Promise((resolve) => { release = resolve; }));
    await bus.publish(event('close-wait'));
    await turn();
    const stopping = bus.close({ timeoutMs: 1000 });
    assert.strictEqual(bus.stats().state, STATES.CLOSING);
    await assert.rejects(bus.publish(event('during-close', 2)), { code: 'event.bus_closed' });
    release();
    const result = await stopping;
    assert.strictEqual(result.state, STATES.CLOSED);
    assert.strictEqual(result.timedOut, false);
  });

  await check('shutdown timeout reports active work and never reports closed early', async () => {
    const bus = new CivilizationEventBus();
    let release;
    bus.subscribe('*', () => new Promise((resolve) => { release = resolve; }));
    await bus.publish(event('timeout-active'));
    await turn();
    const result = await bus.stop({ timeoutMs: 10 });
    assert.strictEqual(result.timedOut, true);
    assert.strictEqual(result.activeHandlers, 1);
    assert.strictEqual(result.state, STATES.CLOSING);
    assert.strictEqual(bus.stats().closed, false);
    release();
    await bus.drain();
    assert.strictEqual(bus.stats().state, STATES.CLOSED);
  });

  await check('handler failure during closing remains pending until explicit closing-state retry', async () => {
    const bus = new CivilizationEventBus();
    let release;
    let shouldFail = true;
    bus.subscribe('*', () => {
      if (!shouldFail) return Promise.resolve();
      return new Promise((resolve, reject) => { release = () => reject(Error('late failure')); });
    });
    await bus.publish(event('late-failure'));
    await turn();
    const stopping = bus.stop({ timeoutMs: 1000 });
    release();
    const result = await stopping;
    assert.strictEqual(result.state, STATES.CLOSING);
    assert.strictEqual(result.closed, false);
    assert.strictEqual(result.failedPending, 1);
    assert.strictEqual(result.pendingEvents, 1);
    shouldFail = false;
    const retry = await bus.retryFailed();
    assert.strictEqual(retry.state, STATES.CLOSED);
    assert.strictEqual(retry.pending, 0);
    assert.strictEqual(bus.stats().state, STATES.CLOSED);
  });

  await check('failed event plus later queued event remain pending through shutdown and retry in order', async () => {
    const bus = new CivilizationEventBus();
    let failFirst = true;
    const seen = [];
    bus.subscribe('*', (item) => {
      seen.push(item.eventId);
      if (item.eventId === 'shutdown-first' && failFirst) throw Error('first must retry');
    });
    await bus.publish(event('shutdown-first', 1));
    await bus.publish(event('shutdown-second', 2));
    await bus.drain();
    const stopped = await bus.stop();
    assert.strictEqual(stopped.state, STATES.CLOSING);
    assert.strictEqual(stopped.pendingEvents, 2);
    assert.deepStrictEqual(stopped.pendingEventIds, ['shutdown-first', 'shutdown-second']);
    failFirst = false;
    const retried = await bus.retryFailed();
    assert.strictEqual(retried.state, STATES.CLOSED);
    assert.deepStrictEqual(seen, ['shutdown-first', 'shutdown-first', 'shutdown-second']);
    assert.strictEqual(bus.stats().pendingEvents, 0);
  });

  await check('repeated close is idempotent and closed bus cannot publish or reopen', async () => {
    const bus = new CivilizationEventBus();
    const first = await bus.close();
    const second = await bus.close();
    assert.strictEqual(first.state, STATES.CLOSED);
    assert.strictEqual(second.state, STATES.CLOSED);
    assert.strictEqual(await bus.retryFailed().then((r) => r.state), STATES.CLOSED);
    await assert.rejects(bus.publish(event('after-close')), { code: 'event.bus_closed' });
    assert.strictEqual(bus.stats().state, STATES.CLOSED);
  });

  await check('no unhandled rejection from rejected publish or internal handler failure', async () => {
    const unhandled = [];
    const listener = (reason) => unhandled.push(reason);
    process.on('unhandledRejection', listener);
    try {
      const bus = new CivilizationEventBus();
      bus.subscribe('*', () => { throw Error('subscriber failure'); });
      await bus.publish(event('observed-failure'));
      await bus.drain();
      await bus.close();
      await assert.rejects(bus.publish(event('rejected-after-close', 2)), { code: 'event.bus_closed' });
      await turn();
      assert.deepStrictEqual(unhandled, []);
    } finally {
      process.removeListener('unhandledRejection', listener);
    }
  });

  await check('CompositionRoot awaits async service stop, keeps reverse order, and detaches kernel listener', async () => {
    const calls = [];
    let finishAsyncStop;
    const kernelBus = new EventBus();
    const kernel = {
      state: { meta: { tick: 0 } },
      eventBus: kernelBus,
      start() { calls.push('start:kernel'); },
      stop() { calls.push('stop:kernel:begin'); calls.push('stop:kernel:end'); },
    };
    const factories = {};
    for (const name of START_ORDER) {
      factories[name] = () => ({
        start() { calls.push(`start:${name}`); },
        async stop() {
          calls.push(`stop:${name}:begin`);
          if (name === 'economicExpansion') {
            await new Promise((resolve) => { finishAsyncStop = resolve; });
          }
          calls.push(`stop:${name}:end`);
        },
      });
    }
    const root = createCivilizationCompositionRoot({
      dataDir: path.join(__dirname, '.phase7-2-1-root-tmp'),
      services: { kernel },
      factories,
      startLifecycleServices: true,
    });
    root.initialize();
    root.start();
    assert.strictEqual(kernelBus._listeners.size, 1);
    const stopping = root.stop({ eventBus: { timeoutMs: 1000 } });
    await turn();
    assert.strictEqual(root.state, 'stopping');
    assert.strictEqual(kernelBus._listeners.size, 0);
    assert.strictEqual(calls.includes('stop:economicExpansion:begin'), true);
    assert.strictEqual(calls.includes('stop:businessBrain:begin'), false);
    finishAsyncStop();
    const result = await stopping;
    assert.strictEqual(result.state, 'stopped');
    assert.strictEqual(calls.includes('stop:businessBrain:begin'), true);
    const reverseStops = calls.filter((value) => value.startsWith('stop:') && value.endsWith(':begin')).map((value) => value.split(':')[1]);
    assert.deepStrictEqual(reverseStops, [...START_ORDER].reverse());
    assert.strictEqual(kernelBus._listeners.size, 0);
  });

  await check('CompositionRoot timeout stays stopping and a later stop completes cleanup', async () => {
    let release;
    const kernelBus = new EventBus();
    const kernel = { state: {}, eventBus: kernelBus, stop() {} };
    const factories = {};
    for (const name of START_ORDER) factories[name] = () => ({});
    const root = createCivilizationCompositionRoot({
      dataDir: path.join(__dirname, '.phase7-2-1-timeout-root'),
      services: { kernel }, factories, startLifecycleServices: true,
    });
    root.initialize();
    root.eventBus.subscribe('*', () => new Promise((resolve) => { release = resolve; }));
    root.start();
    await root.eventBus.publish(event('root-bus-timeout'));
    await turn();
    const timedOut = await root.stop({ eventBus: { timeoutMs: 20 } });
    assert.strictEqual(root.state, 'stopping');
    assert.strictEqual(timedOut.state, 'stopping');
    release();
    const done = await root.stop();
    assert.strictEqual(done.state, 'stopped');
    assert.strictEqual(kernelBus._listeners.size, 0);
  });

  await check('CompositionRoot continues after service stop failure and retries only failed service', async () => {
    const stopped = [];
    let fail = true;
    const kernel = {
      state: {},
      eventBus: new EventBus(),
      start() {},
      stop() { stopped.push('kernel'); },
    };
    const factories = {};
    for (const name of START_ORDER) {
      factories[name] = () => ({
        start() {},
        stop() {
          stopped.push(name);
          if (name === 'economicExpansion' && fail) throw Error('stop failure');
        },
      });
    }
    const root = createCivilizationCompositionRoot({
      dataDir: path.join(__dirname, '.phase7-2-1-failure-root'),
      services: { kernel }, factories, startLifecycleServices: true,
    });
    root.initialize();
    root.start();
    const first = await root.stop();
    assert.strictEqual(first.state, 'degraded');
    assert.deepStrictEqual(stopped, [...START_ORDER].reverse());
    fail = false;
    const second = await root.stop();
    assert.strictEqual(second.state, 'stopped');
    assert.strictEqual(stopped.filter((name) => name === 'economicExpansion').length, 2);
    assert.strictEqual(stopped.filter((name) => name === 'kernel').length, 1);
  });

  console.log(`\nPhase 7.2.1 Event Bus Reliability Hardening: ${passed}/12 passed`);
}

main().catch((error) => {
  console.error(error.stack || error);
  process.exitCode = 1;
});

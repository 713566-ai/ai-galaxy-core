'use strict';

const { assert, mkTmp, rmrf, test, opAuth } = require('./harness');
const { SimulationKernel } = require('../kernel');
const { Persistence } = require('../persistence/persistence');
const { buildNewWorld } = require('../domain/worldBuilder');
const { buildEvent } = require('../events/eventBus');
const { canonicalJSON, hashObject } = require('../kernel/canonical');
const limits = require('../kernel/limits');

function realisticIdempotencyRecord(i, cls = 'normal') {
  return {
    commandId: `cmd_android_idem_${String(i).padStart(6, '0')}`,
    requestCanonicalHash: hashObject({ commandId: `cmd_android_idem_${String(i).padStart(6, '0')}`, type: 'sim.noop' }),
    type: 'sim.noop',
    class: cls,
    status: 'applied',
    code: 'ok',
    tick: i % 1000,
    lastCommittedEventSeq: i,
    domainStateHashAfter: hashObject({ seq: i }),
    txId: `tx_apply_cmd_android_idem_${String(i).padStart(6, '0')}_${i}`,
  };
}
function realisticQueueItem(i, priorityClass = 'operator') {
  return {
    commandId: `cmd_android_queue_${String(i).padStart(6, '0')}`,
    type: 'sim.noop',
    class: 'normal',
    priorityClass,
    expectedTick: null,
    source: { kind: 'api', id: 'server-api-token' },
    actor: { role: priorityClass, tokenId: 'api-token' },
    payload: { note: 'queued command payload' },
    meta: { traceId: null },
    requestCanonicalHash: hashObject({ i }),
    receivedSeq: i + 1,
    enqueuedTick: i,
  };
}

function buildMaxWorldFixture() {
  const { state, storageMeta } = buildNewWorld({ worldId: 'w-max', seed: 'android-max' });
  for (let i = 0; i < limits.CIVILIZATIONS_MAX; i++) {
    state.civilizations[`civ${i}`] = { id: `civ${i}`, name: `Civilization ${i}`, cultureTag: 'default', memberEmpireIds: [], status: 'active', foundedTick: 0, history: [] };
  }
  for (let i = 0; i < limits.EMPIRES_MAX; i++) {
    state.empires[`emp${i}`] = { id: `emp${i}`, name: `Empire ${i}`, civilizationId: `civ${i % limits.CIVILIZATIONS_MAX}`, treasury: 100, resources: 100, stability: 0.7, techLevel: 0, policy: 'neutral', lastUpdatedTick: 0 };
  }
  for (let i = 0; i < limits.TOTAL_AGENTS_MAX; i++) {
    state.agents[`ag${i}`] = { id: `ag${i}`, name: `Agent ${i}`, empireId: `emp${i % limits.EMPIRES_MAX}`, civilizationId: `civ${i % limits.CIVILIZATIONS_MAX}`, role: 'scout', goals: [], status: 'active', createdTick: 0, lastTickActed: null };
  }
  for (let i = 0; i < limits.IDEMPOTENCY_RING_MAX; i++) storageMeta.idempotencyRing.push(realisticIdempotencyRecord(i));
  for (let i = 0; i < limits.IDEMPOTENCY_DURABLE_MAX; i++) storageMeta.durableIdempotency.push(realisticIdempotencyRecord(i, 'critical'));
  for (let i = 0; i < limits.MAX_QUEUE_ITEMS; i++) storageMeta.commandQueue.push(realisticQueueItem(i));
  storageMeta.nextReceivedSeq = limits.MAX_QUEUE_ITEMS + 1;
  storageMeta.scheduler = require('../commands/commandQueue').createSchedulerState();

  const events = [];
  const seqStart = 1;
  for (let i = 0; i < limits.MAX_RETAINED_EVENTS_COMMITTED_HARD; i++) {
    const seq = seqStart + i;
    events.push(buildEvent({
      seq, txId: `tx_apply_max_${seq}`, type: 'sim.noop', tick: seq, simTimeMs: seq * 1000,
      source: { kind: 'kernel', name: 'core' }, causationId: `cmd_max_${seq}`, correlationId: null,
      payload: { ok: true, index: seq },
      prevDomainStateHash: hashObject({ prev: seq }), nextDomainStateHash: hashObject({ next: seq }),
    }));
  }
  storageMeta.baseSeq = seqStart;
  storageMeta.lastCommittedEventSeq = seqStart + events.length - 1;
  storageMeta.nextEventSeq = storageMeta.lastCommittedEventSeq + 1;
  storageMeta.retainedEventCount = events.length;
  return { state, storageMeta, events };
}

async function androidLimitTests() {
  const results = [];

  results.push(await test('Android limits: threshold ordering is consistent', async () => {
    assert.ok(limits.RETENTION_TARGET < limits.COMPACTION_HIGH_WATER);
    assert.ok(limits.COMPACTION_HIGH_WATER < limits.MAX_RETAINED_EVENTS_COMMITTED_HARD);
    assert.ok(limits.COMPACTION_LOG_BYTES_HIGH <= limits.MAX_EVENT_LOG_BYTES_HARD);
    assert.ok(limits.MAX_QUEUE_ITEMS * 4096 <= limits.MAX_QUEUE_BYTES);
    assert.ok(limits.MAX_EVENTS_PER_TX * limits.MAX_EVENT_BYTES <= limits.MAX_TX_EVENTS_BYTES);
    assert.ok(limits.MAX_SNAPSHOT_BYTES < limits.MAX_JOURNAL_BYTES);
  }));

  results.push(await test('Android limits: real serialized sizes of max world fit Android-safe budgets', async () => {
    const { state, storageMeta, events } = buildMaxWorldFixture();
    const p = new Persistence(mkTmp() + '/measure');
    const snapshotObj = p.buildSnapshotObject(state, storageMeta, 0);
    const snapshotBytes = Buffer.byteLength(canonicalJSON(snapshotObj), 'utf8');
    const journal = { ...snapshotObj, kind: 'TX-APPLY', txId: 'tx_measure', commandId: null, requestCanonicalHash: null,
      prevDomainStateHash: '', prevStorageMetaHash: '', prevBaseSeq: 0, prevLastCommittedEventSeq: 0,
      nextBaseSeq: storageMeta.baseSeq, nextLastCommittedEventSeq: storageMeta.lastCommittedEventSeq,
      events, checksumSha256: '' };
    const journalBytes = Buffer.byteLength(canonicalJSON(journal), 'utf8');
    const eventLogBytes = Buffer.byteLength(events.map(e => canonicalJSON(e)).join('\n') + '\n', 'utf8');
    const queueBytes = Buffer.byteLength(canonicalJSON(storageMeta.commandQueue), 'utf8');
    const idempotencyBytes = Buffer.byteLength(canonicalJSON({ ring: storageMeta.idempotencyRing, durable: storageMeta.durableIdempotency }), 'utf8');
    console.log(`  measured: snapshot=${snapshotBytes} journal=${journalBytes} events=${eventLogBytes} queue=${queueBytes} idempotency=${idempotencyBytes}`);
    assert.ok(snapshotBytes <= limits.MAX_SNAPSHOT_BYTES, `snapshot ${snapshotBytes} > ${limits.MAX_SNAPSHOT_BYTES}`);
    assert.ok(journalBytes <= limits.MAX_JOURNAL_BYTES, `journal ${journalBytes} > ${limits.MAX_JOURNAL_BYTES}`);
    assert.ok(eventLogBytes <= limits.MAX_EVENT_LOG_BYTES_HARD, `event log ${eventLogBytes} > ${limits.MAX_EVENT_LOG_BYTES_HARD}`);
    assert.ok(queueBytes <= limits.MAX_QUEUE_BYTES, `queue ${queueBytes} > ${limits.MAX_QUEUE_BYTES}`);
    assert.ok(idempotencyBytes < limits.MAX_SNAPSHOT_BYTES, 'idempotency must not dominate snapshot budget');
  }));

  results.push(await test('Android limits: real on-disk files (snapshot, journal, event log) fit budgets', async () => {
    const dir = mkTmp();
    try {
      const k = new SimulationKernel({ dataDir: dir }).init({ seed: 'android-disk', worldId: 'w' });
      let n = 0;
      const send = (type, payload) => k.submitCommand({ commandId: `cmd_ad_${String(++n).padStart(6, '0')}`, type, payload }, opAuth());
      for (let i = 0; i < limits.COMPACTION_HIGH_WATER + 2; i++) send('sim.noop', { i });
      const p = k.persistence;
      const snapBytes = require('fs').statSync(p.snapshotPath).size;
      const eventsBytes = require('fs').statSync(p.eventsPath).size;
      assert.ok(snapBytes <= limits.MAX_SNAPSHOT_BYTES, `snapshot on disk ${snapBytes} > ${limits.MAX_SNAPSHOT_BYTES}`);
      assert.ok(eventsBytes <= limits.MAX_EVENT_LOG_BYTES_HARD, `events on disk ${eventsBytes} > ${limits.MAX_EVENT_LOG_BYTES_HARD}`);
      // Measure real journal file at crash stage S3 (journal committed, no cleanup).
      k.hooks = { crashAt: 'S3' };
      try { send('sim.noop', { crash: true }); } catch (e) { assert.equal(e.stage, 'S3'); }
      k.close();
      const journalBytes = require('fs').statSync(p.journalPath).size;
      assert.ok(journalBytes <= limits.MAX_JOURNAL_BYTES, `journal on disk ${journalBytes} > ${limits.MAX_JOURNAL_BYTES}`);
      console.log(`  on-disk: snapshot=${snapBytes} events=${eventsBytes} journal=${journalBytes}`);
      const k2 = new SimulationKernel({ dataDir: dir }).init();
      assert.equal(k2.getEvents(0, 1000).length, k2.getStorageMeta().retainedEventCount);
      k2.close();
    } finally { rmrf(dir); }
  }));

  results.push(await test('Android limits: max-entity live world still commits, queues, survives restart', async () => {
    const dir = mkTmp();
    try {
      const k = new SimulationKernel({ dataDir: dir }).init({ seed: 'android-live', worldId: 'w' });
      let n = 0;
      const send = (type, payload) => k.submitCommand({ commandId: `cmd_al_${String(++n).padStart(6, '0')}`, type, payload }, opAuth());
      assert.equal(send('civilization.create', { civilizationId: 'civMax', name: 'Civ Max' }).applied.status, 'applied');
      for (let i = 0; i < limits.EMPIRES_MAX; i++) {
        assert.equal(send('empire.create', { empireId: `emp${i}`, name: `Empire ${i}`, civilizationId: 'civMax' }).applied.status, 'applied');
      }
      for (let i = 0; i < limits.TOTAL_AGENTS_MAX; i++) {
        assert.equal(send('agent.create', { agentId: `ag${i}`, name: `Agent ${i}`, empireId: `emp${i % limits.EMPIRES_MAX}` }).applied.status, 'applied');
      }
      // Fill queue to MAX_QUEUE_ITEMS without applying
      const beforeQueue = k.getStorageMeta().nextReceivedSeq;
      for (let i = 0; i < limits.MAX_QUEUE_ITEMS; i++) {
        const r = k.proposeCommand({ commandId: `cmd_al_q_${String(i).padStart(6, '0')}`, type: 'sim.noop', payload: { i } }, opAuth());
        assert.equal(r.status, 'queued');
      }
      assert.equal(k.getStorageMeta().commandQueue.length, limits.MAX_QUEUE_ITEMS);
      let overflow = null;
      try { k.proposeCommand({ commandId: 'cmd_al_overflow', type: 'sim.noop', payload: {} }, opAuth()); } catch (e) { overflow = e; }
      assert.ok(overflow);
      assert.equal(overflow.code, 'queue.full');
      k.close();

      const k2 = new SimulationKernel({ dataDir: dir }).init();
      assert.equal(k2.getStorageMeta().commandQueue.length, limits.MAX_QUEUE_ITEMS);
      assert.equal(k2.getStorageMeta().nextReceivedSeq, beforeQueue + limits.MAX_QUEUE_ITEMS);
      assert.equal(Object.keys(k2.getState().empires).length, limits.EMPIRES_MAX);
      assert.equal(Object.keys(k2.getState().agents).length, limits.TOTAL_AGENTS_MAX);
      assert.equal(k2.applyNext().status, 'applied');
      k2.close();
    } finally { rmrf(dir); }
  }));

  return results;
}

module.exports = { androidLimitTests };

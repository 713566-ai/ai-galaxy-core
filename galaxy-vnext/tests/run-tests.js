'use strict';

const fs = require('fs');
const path = require('path');
const os = require('os');
const assert = require('assert');

const { SimulationKernel } = require('../kernel');
const { Persistence } = require('../persistence/persistence');
const { recover } = require('../kernel/recovery');
const { computeDomainStateHash, computeStorageMetaHash, computeCommitHash } = require('../domain/worldState');
const { hashObject } = require('../kernel/canonical');
const { securityTests } = require('./phase2-security');
const { wdrrTests } = require('./phase2-wdrr');
const { walCrashTests } = require('./phase2-wal-crash');
const { storageTests } = require('./phase2-storage');
const { compactionTests } = require('./phase2-compaction');
const { androidLimitTests } = require('./phase2-android-limits');
const { phase3RuntimeTests } = require('./phase3-runtime');
const { phase3HardeningTests } = require('./phase3-hardening');
const { phase4AgentTests } = require('./phase4-agents');
const { phase41RuntimeTests } = require('./phase4-1-runtime');
const { runRelayForwarderTests } = require('./relay-forwarder');
const { runOnionRouterTests } = require('./onion-router');
const { runSecureTunnelTests } = require('./secure-tunnel');
const { runNetworkLoopbackDiscoveryTests } = require('./network-loopback-discovery');
const { runNetworkNodeConsentTests } = require('./network-node-consent');
const { runNetworkIdentityLifecycleTests } = require('./network-identity-lifecycle');
const { runNetworkRuntimeRegistryTests } = require('./network-runtime-registry');
const { runInterNetworkDiscoveryTests } = require('./network-inter-network-discovery');
const { runStunTests } = require('./network-stun');
const { runNetworkRuntimeRelayConfigTests } = require('./network-runtime-relay-config');
const { runNetworkPathLivenessTests } = require('./network-path-liveness');
const { runLanDiscoveryTests } = require('./network-lan-discovery');
const { runTransportRecoveryTests } = require('./network-transport-recovery');
const { runSwarmNodeBridgeTests } = require('./network-swarm-node-bridge');
const { runNetworkCompositionBridgeTests } = require('./network-composition-bridge');
const { runNetworkRuntimeSwarmBridgeTests } = require('./network-runtime-swarm-bridge');
const { runSwarmTaskReceiptStoreTests } = require('./network-task-receipt-store');
const { runNetworkTransportManagerTests } = require('./network-transport-manager');
const { runBleGattTransportTests } = require('./network-ble-gatt-transport');

function mkTmp() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'galaxy-vnext-'));
}
function rmrf(dir) { fs.rmSync(dir, { recursive: true, force: true }); }

async function test(name, fn) {
  const t0 = Date.now();
  try {
    await fn();
    console.log(`PASS ${name} (${Date.now() - t0}ms)`);
    return { name, ok: true };
  } catch (e) {
    console.error(`FAIL ${name}`);
    console.error(e && e.stack ? e.stack : e);
    return { name, ok: false, error: e };
  }
}

function opAuth() { return { role: 'operator', sourceKind: 'api', sourceId: 'test', tokenId: 't', scopes: [] }; }
function sysAuth() { return { role: 'system', sourceKind: 'system', sourceId: 'test', tokenId: 'sys', scopes: ['system:tick'] }; }

(async () => {
  const results = [];

  results.push(await test('create world/empire/civilization/agent + apply command', async () => {
    const dir = mkTmp();
    try {
      const k = new SimulationKernel({ dataDir: dir }).init({ seed: 'seed-a', worldId: 'w1' });
      let r = k.submitCommand({ commandId: 'cmd_civ_1', type: 'civilization.create', payload: { civilizationId: 'civ1', name: 'Civ One' } }, opAuth());
      assert.equal(r.applied.status, 'applied');
      r = k.submitCommand({ commandId: 'cmd_emp_1', type: 'empire.create', payload: { empireId: 'emp1', name: 'Empire One', civilizationId: 'civ1' } }, opAuth());
      assert.equal(r.applied.status, 'applied');
      r = k.submitCommand({ commandId: 'cmd_agent_1', type: 'agent.create', payload: { agentId: 'ag1', name: 'Scout', empireId: 'emp1', role: 'scout' } }, opAuth());
      assert.equal(r.applied.status, 'applied');
      const state = k.getState();
      assert.ok(state.civilizations.civ1);
      assert.ok(state.empires.emp1);
      assert.ok(state.agents.ag1);
      assert.equal(state.agents.ag1.empireId, 'emp1');
    } finally { rmrf(dir); }
  }));

  results.push(await test('tick advances world and emits ordered events', async () => {
    const dir = mkTmp();
    try {
      const k = new SimulationKernel({ dataDir: dir }).init({ seed: 'seed-a', worldId: 'w1' });
      k.submitCommand({ commandId: 'cmd_civ_1', type: 'civilization.create', payload: { civilizationId: 'civ1', name: 'Civ One' } }, opAuth());
      k.submitCommand({ commandId: 'cmd_emp_1', type: 'empire.create', payload: { empireId: 'emp1', name: 'Empire One', civilizationId: 'civ1' } }, opAuth());
      const before = k.getState();
      const t = k.tick(sysAuth());
      assert.equal(t.applied.status, 'applied');
      const after = k.getState();
      assert.equal(after.meta.tick, before.meta.tick + 1);
      const events = k.getEvents(0, 1000);
      for (let i = 1; i < events.length; i++) assert.equal(events[i].seq, events[i-1].seq + 1);
      assert.ok(events.some(e => e.type === 'tick.started'));
      assert.ok(events.some(e => e.type === 'tick.completed'));
    } finally { rmrf(dir); }
  }));

  results.push(await test('determinism: same seed + same commands => same hash', async () => {
    const d1 = mkTmp(); const d2 = mkTmp();
    try {
      const run = (dir) => {
        const k = new SimulationKernel({ dataDir: dir }).init({ seed: 'same-seed', worldId: 'w1' });
        k.submitCommand({ commandId: 'cmd_civ_1', type: 'civilization.create', payload: { civilizationId: 'civ1', name: 'Civ One' } }, opAuth());
        k.submitCommand({ commandId: 'cmd_emp_1', type: 'empire.create', payload: { empireId: 'emp1', name: 'Empire One', civilizationId: 'civ1' } }, opAuth());
        k.submitCommand({ commandId: 'cmd_emp_2', type: 'empire.create', payload: { empireId: 'emp2', name: 'Empire Two', civilizationId: 'civ1' } }, opAuth());
        k.submitCommand({ commandId: 'cmd_agent_1', type: 'agent.create', payload: { agentId: 'ag1', name: 'Scout', empireId: 'emp1' } }, opAuth());
        k.submitCommand({ commandId: 'cmd_trade_1', type: 'economy.trade', payload: { fromEmpireId: 'emp1', toEmpireId: 'emp2', amount: 10 } }, opAuth());
        k.tick(sysAuth());
        k.tick(sysAuth());
        k.submitCommand({ commandId: 'cmd_research_1', type: 'tech.research', payload: { empireId: 'emp2', techId: 'tech-1' } }, opAuth());
        k.tick(sysAuth());
        return { hash: computeDomainStateHash(k.getState()), state: k.getState(), events: k.getEvents(0, 1000) };
      };
      const a = run(d1); const b = run(d2);
      assert.equal(a.hash, b.hash);
      assert.deepEqual(a.state, b.state);
      assert.deepEqual(a.events.map(e => ({eventId:e.eventId,eventCanonicalHash:e.eventCanonicalHash,txId:e.txId,seq:e.seq,type:e.type,tick:e.tick,payload:e.payload,prev:e.prevDomainStateHash,next:e.nextDomainStateHash})),
                       b.events.map(e => ({eventId:e.eventId,eventCanonicalHash:e.eventCanonicalHash,txId:e.txId,seq:e.seq,type:e.type,tick:e.tick,payload:e.payload,prev:e.prevDomainStateHash,next:e.nextDomainStateHash})));
    } finally { rmrf(d1); rmrf(d2); }
  }));

  results.push(await test('idempotency: same commandId+same payload => duplicate, different payload => conflict', async () => {
    const dir = mkTmp();
    try {
      const k = new SimulationKernel({ dataDir: dir }).init({ seed: 'seed-a', worldId: 'w1' });
      const cmd = { commandId: 'cmd_civ_1', type: 'civilization.create', payload: { civilizationId: 'civ1', name: 'Civ One' } };
      const r1 = k.submitCommand(cmd, opAuth());
      assert.equal(r1.applied.status, 'applied');
      const r2 = k.submitCommand(cmd, opAuth());
      assert.equal(r2.enqueue.status, 'duplicate');
      let threw = null;
      try {
        k.submitCommand({ ...cmd, payload: { civilizationId: 'civ1', name: 'DIFFERENT' } }, opAuth());
      } catch (e) { threw = e; }
      assert.ok(threw);
      assert.equal(threw.code, 'idempotency.key_conflict');
    } finally { rmrf(dir); }
  }));

  results.push(await test('save/restore preserves state and continues', async () => {
    const dir = mkTmp();
    try {
      const k1 = new SimulationKernel({ dataDir: dir }).init({ seed: 'seed-a', worldId: 'w1' });
      k1.submitCommand({ commandId: 'cmd_civ_1', type: 'civilization.create', payload: { civilizationId: 'civ1', name: 'Civ One' } }, opAuth());
      k1.submitCommand({ commandId: 'cmd_emp_1', type: 'empire.create', payload: { empireId: 'emp1', name: 'Empire One', civilizationId: 'civ1' } }, opAuth());
      k1.tick(sysAuth());
      const hash1 = computeDomainStateHash(k1.getState());
      // "restart"
      const k2 = new SimulationKernel({ dataDir: dir }).init({ seed: 'ignored-seed', worldId: 'ignored' });
      const hash2 = computeDomainStateHash(k2.getState());
      assert.equal(hash2, hash1);
      assert.equal(k2.getState().meta.seed, 'seed-a');
      const t = k2.tick(sysAuth());
      assert.equal(t.applied.status, 'applied');
      assert.equal(k2.getState().meta.tick, 2);
    } finally { rmrf(dir); }
  }));

  results.push(await test('recovery: unfinished TX-APPLY journal is rolled forward (next state present)', async () => {
    const dir = mkTmp();
    try {
      const k = new SimulationKernel({ dataDir: dir }).init({ seed: 'seed-a', worldId: 'w1' });
      k.submitCommand({ commandId: 'cmd_civ_1', type: 'civilization.create', payload: { civilizationId: 'civ1', name: 'Civ One' } }, opAuth());
      // Prepare a manual unfinished apply: snapshot is prev, journal+event appended, but snapshot not updated to next.
      const p = new Persistence(dir);
      const snap = p.loadSnapshot();
      const state = JSON.parse(JSON.stringify(snap.domainState));
      const meta = JSON.parse(JSON.stringify(snap.storageMeta));
      const prevDomainHash = computeDomainStateHash(state);
      const prevMetaHash = computeStorageMetaHash(meta);
      // simulate apply empire.create
      state.empires.empX = { id:'empX', name:'X', civilizationId:'civ1', treasury:100, resources:100, stability:0.7, techLevel:0, policy:'neutral', lastUpdatedTick: state.meta.tick };
      const nextSeq = meta.lastCommittedEventSeq + 1;
      const txId = 'tx_manual_unfinished';
      const nextDomainHash = computeDomainStateHash(state);
      const event = {
        eventId: 'evt_manual_1', txId, seq: nextSeq, type: 'empire.created', tick: state.meta.tick, simTimeMs: state.meta.simTimeMs,
        source: { kind:'kernel', name:'core' }, causationId: 'cmd_emp_x', correlationId: null,
        payload: { empireId:'empX', name:'X' }, prevDomainStateHash: prevDomainHash, nextDomainStateHash: nextDomainHash
      };
      event.eventCanonicalHash = hashObject(event);
      meta.lastCommittedEventSeq = nextSeq;
      meta.nextEventSeq = nextSeq + 1;
      if (meta.baseSeq === 0) meta.baseSeq = nextSeq;
      meta.retainedEventCount = meta.lastCommittedEventSeq - meta.baseSeq + 1;
      const nextMetaHash = computeStorageMetaHash(meta);
      const journal = {
        schemaVersion:1, kind:'TX-APPLY', txId, commandId:'cmd_emp_x', requestCanonicalHash: hashObject({commandId:'cmd_emp_x',type:'empire.create',expectedTick:null,payload:{empireId:'empX',name:'X'},meta:{traceId:null}}),
        prevDomainStateHash: prevDomainHash, nextDomainStateHash: nextDomainHash,
        prevStorageMetaHash: prevMetaHash, nextStorageMetaHash: nextMetaHash,
        prevBaseSeq: snap.storageMeta.baseSeq, nextBaseSeq: meta.baseSeq,
        prevLastCommittedEventSeq: snap.storageMeta.lastCommittedEventSeq, nextLastCommittedEventSeq: meta.lastCommittedEventSeq,
        events: [event], nextState: state, nextStorageMeta: meta, checksumSha256: null
      };
      journal.checksumSha256 = hashObject({ ...journal, checksumSha256: null });
      // simulate crash after S4 but before S5/S8: append event and save journal, keep old snapshot
      p.saveJournal(journal);
      p.appendEvents([event]);
      // recover should roll forward (matchesNext? no, snapshot is prev) -> matchesPrev => rollback path removes orphan event
      // But we want unfinished apply scenario: better simulate snapshot already next but journal remains.
      // Adjust: write next snapshot too, keep journal (crash after S6 before S8)
      const nextSnap = p.buildSnapshotObject(state, meta, Date.now());
      p.saveSnapshot(nextSnap);
      // now recovery should roll-forward/clear journal
      const rec = recover(p);
      assert.ok(rec.recovered);
      const k2 = new SimulationKernel({ dataDir: dir }).init();
      const st = k2.getState();
      assert.ok(st.empires.empX);
      assert.equal(k2.getStorageMeta().lastCommittedEventSeq, nextSeq);
      assert.equal(p.loadJournal(), null);
    } finally { rmrf(dir); }
  }));

  results.push(await test('recovery: unfinished TX-APPLY rolled back when snapshot still prev', async () => {
    const dir = mkTmp();
    try {
      const k = new SimulationKernel({ dataDir: dir }).init({ seed: 'seed-a', worldId: 'w1' });
      k.submitCommand({ commandId: 'cmd_civ_1', type: 'civilization.create', payload: { civilizationId: 'civ1', name: 'Civ One' } }, opAuth());
      const p = new Persistence(dir);
      const snap = p.loadSnapshot();
      const state = JSON.parse(JSON.stringify(snap.domainState));
      const meta = JSON.parse(JSON.stringify(snap.storageMeta));
      const prevDomainHash = computeDomainStateHash(state);
      const prevMetaHash = computeStorageMetaHash(meta);
      state.empires.empY = { id:'empY', name:'Y', civilizationId:'civ1', treasury:100, resources:100, stability:0.7, techLevel:0, policy:'neutral', lastUpdatedTick: state.meta.tick };
      const nextSeq = meta.lastCommittedEventSeq + 1;
      const txId = 'tx_manual_unfinished_rb';
      const nextDomainHash = computeDomainStateHash(state);
      const event = {
        eventId: 'evt_manual_rb_1', txId, seq: nextSeq, type: 'empire.created', tick: state.meta.tick, simTimeMs: state.meta.simTimeMs,
        source: { kind:'kernel', name:'core' }, causationId: 'cmd_emp_y', correlationId: null,
        payload: { empireId:'empY', name:'Y' }, prevDomainStateHash: prevDomainHash, nextDomainStateHash: nextDomainHash
      };
      event.eventCanonicalHash = hashObject(event);
      meta.lastCommittedEventSeq = nextSeq;
      meta.nextEventSeq = nextSeq + 1;
      if (meta.baseSeq === 0) meta.baseSeq = nextSeq;
      meta.retainedEventCount = meta.lastCommittedEventSeq - meta.baseSeq + 1;
      const nextMetaHash = computeStorageMetaHash(meta);
      const journal = {
        schemaVersion:1, kind:'TX-APPLY', txId, commandId:'cmd_emp_y', requestCanonicalHash: hashObject({commandId:'cmd_emp_y',type:'empire.create',expectedTick:null,payload:{empireId:'empY',name:'Y'},meta:{traceId:null}}),
        prevDomainStateHash: prevDomainHash, nextDomainStateHash: nextDomainHash,
        prevStorageMetaHash: prevMetaHash, nextStorageMetaHash: nextMetaHash,
        prevBaseSeq: snap.storageMeta.baseSeq, nextBaseSeq: meta.baseSeq,
        prevLastCommittedEventSeq: snap.storageMeta.lastCommittedEventSeq, nextLastCommittedEventSeq: meta.lastCommittedEventSeq,
        events: [event], nextState: state, nextStorageMeta: meta, checksumSha256: null
      };
      journal.checksumSha256 = hashObject({ ...journal, checksumSha256: null });
      // crash after S4 before S5: journal exists, event appended, snapshot still prev
      p.saveJournal(journal);
      p.appendEvents([event]);
      const rec = recover(p);
      assert.ok(rec.recovered);
      const k2 = new SimulationKernel({ dataDir: dir }).init();
      const st = k2.getState();
      assert.ok(!st.empires.empY);
      assert.equal(k2.getStorageMeta().lastCommittedEventSeq, snap.storageMeta.lastCommittedEventSeq);
      const events = k2.getEvents(0, 1000);
      assert.ok(!events.find(e => e.seq === nextSeq));
    } finally { rmrf(dir); }
  }));

  results.push(await test('state invariants: hashes match and event chain contiguous', async () => {
    const dir = mkTmp();
    try {
      const k = new SimulationKernel({ dataDir: dir }).init({ seed: 'seed-a', worldId: 'w1' });
      k.submitCommand({ commandId: 'cmd_civ_1', type: 'civilization.create', payload: { civilizationId: 'civ1', name: 'Civ One' } }, opAuth());
      k.submitCommand({ commandId: 'cmd_emp_1', type: 'empire.create', payload: { empireId: 'emp1', name: 'Empire One', civilizationId: 'civ1' } }, opAuth());
      k.tick(sysAuth());
      const p = new Persistence(dir);
      const snap = p.loadSnapshot();
      assert.equal(snap.domainStateHash, computeDomainStateHash(snap.domainState));
      assert.equal(snap.storageMetaHash, computeStorageMetaHash(snap.storageMeta));
      assert.equal(snap.commitHash, computeCommitHash(snap.domainStateHash, snap.storageMetaHash));
      const ev = p.loadEvents().events;
      for (let i=0;i<ev.length;i++) {
        assert.equal(ev[i].seq, snap.storageMeta.baseSeq + i);
      }
      assert.equal(ev[ev.length-1].seq, snap.storageMeta.lastCommittedEventSeq);
    } finally { rmrf(dir); }
  }));

  console.log('--- Phase 2 suites ---');
  results.push(...await securityTests());
  results.push(...await wdrrTests());
  results.push(...await walCrashTests());
  results.push(...await storageTests());
  results.push(...await compactionTests());
  results.push(...await androidLimitTests());
  console.log('--- Phase 3 suites ---');
  results.push(...await phase3RuntimeTests());
  results.push(...await phase3HardeningTests());
  console.log('--- Phase 4 suites ---');
  results.push(...await phase4AgentTests());
  console.log('--- Galaxy Network relay suite ---');
  results.push(await test('Galaxy Network opaque relay forwarding security', runRelayForwarderTests));
  results.push(await test('Galaxy Network multi-hop onion routing', runOnionRouterTests));
  results.push(await test('Galaxy Network secure TCP tunnel', runSecureTunnelTests));
  results.push(await test('Domain 11 loopback node identity, discovery and persistent registry', runNetworkLoopbackDiscoveryTests));
  results.push(await test('Domain 11 owner-signed node consent and revocation', runNetworkNodeConsentTests));
  results.push(await test('Domain 11 owner-authorized identity lifecycle', runNetworkIdentityLifecycleTests));
  results.push(await test('Domain 11 authenticated runtime peer registry integration', runNetworkRuntimeRegistryTests));
  results.push(await test('Domain 11 inter-network discovery, dynamic topology and UDP hole-punch', runInterNetworkDiscoveryTests));
  results.push(await test('Domain 11 RFC 5389 STUN binding and source/transaction validation', runStunTests));
  results.push(await test('Domain 11 standalone runtime owner-consented relay configuration', runNetworkRuntimeRelayConfigTests));
  results.push(await test('Domain 11 authenticated peer path liveness and restart recovery', runNetworkPathLivenessTests));
  results.push(await test('Domain 11 real UDP LAN multicast discovery and authenticated topology', runLanDiscoveryTests));
  results.push(await test('Domain 11 UDP packet-loss retry and post-restart recovery', runTransportRecoveryTests));
  results.push(await test('Domain 11 authenticated node-to-node Agent Factory/Swarm task bridge', runSwarmNodeBridgeTests));
  results.push(await test('Domain 11 composition-root Agent Factory/Swarm bridge lifecycle', runNetworkCompositionBridgeTests));
  results.push(await test('Domain 11 runtime opt-in Agent Factory/Swarm bridge lifecycle', runNetworkRuntimeSwarmBridgeTests));
  results.push(await test('Domain 11 durable Swarm task receipts and crash recovery', runSwarmTaskReceiptStoreTests));
  results.push(await test('Domain 11 transport abstraction, manager receive/failover and real secure UDP adapter', runNetworkTransportManagerTests));
  results.push(await test('Domain 11 BLE GATT fragmentation, bounded reassembly and identity-gated transport', runBleGattTransportTests));

  console.log('--- Phase 4.1 suites ---');
  results.push(...await phase41RuntimeTests());

  const failed = results.filter(r => !r.ok);
  console.log(`\n${results.length - failed.length}/${results.length} tests passed`);
  process.exit(failed.length ? 1 : 0);
})();

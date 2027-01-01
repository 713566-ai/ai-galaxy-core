'use strict';

const { assert, mkTmp, rmrf, test, opAuth, adminAuth, sysAuth, agentAuth, userAuth } = require('./harness');
const { SimulationKernel } = require('../kernel');
const { WDRR_WEIGHTS, WDRR_ORDER, WDRR_QUANTUM, createSchedulerState, commandCost, selectNextWDRR } = require('../commands/commandQueue');
const { canonicalJSON } = require('../kernel/canonical');

function enqueue(k, commandId, auth, type = 'sim.noop', payload = {}) {
  return k.proposeCommand({ commandId, type, payload, meta: { traceId: null } }, auth);
}
function drain(k, limit = 200) {
  const out = [];
  for (let i = 0; i < limit; i++) {
    const r = k.applyNext();
    if (!r || r.status === 'idle') break;
    out.push(r);
  }
  return out;
}

async function wdrrTests() {
  const results = [];

  results.push(await test('WDRR: weights, order, quantum and cost function', async () => {
    assert.deepEqual(WDRR_WEIGHTS, { system: 4, admin: 2, operator: 2, agent: 1, user: 1 });
    assert.deepEqual(WDRR_ORDER, ['system', 'admin', 'operator', 'agent', 'user']);
    assert.ok(WDRR_QUANTUM > 0);
    const small = { commandId: 'cmd_wdrr_cost_0001', payload: {} };
    const big = { commandId: 'cmd_wdrr_cost_0002', payload: { pad: 'x'.repeat(3000) } };
    assert.equal(commandCost(small), 1);
    assert.equal(commandCost(big), Math.max(1, Math.ceil(Buffer.byteLength(canonicalJSON(big)) / WDRR_QUANTUM)));
    assert.ok(commandCost(big) > commandCost(small));
  }));

  results.push(await test('WDRR: deterministic order when system queue empty (cursor starts at system)', async () => {
    const dir = mkTmp();
    try {
      const k = new SimulationKernel({ dataDir: dir }).init({ seed: 'wdrr-1', worldId: 'w' });
      const items = [
        ['cmd_w_user', userAuth()],
        ['cmd_w_agent', agentAuth()],
        ['cmd_w_oper', opAuth()],
        ['cmd_w_admin', adminAuth()],
      ];
      for (const [id, auth] of items) enqueue(k, id, auth);
      const q = k.getStorageMeta().commandQueue;
      const classOf = Object.fromEntries(q.map(c => [c.commandId, c.priorityClass]));
      const applied = drain(k);
      assert.deepEqual(applied.map(r => classOf[r.commandId]), ['admin', 'operator', 'agent', 'user']);
      k.close();
    } finally { rmrf(dir); }
  }));

  results.push(await test('WDRR: weighted share admin(2):operator(2):user(1) over saturated queue', async () => {
    const dir = mkTmp();
    try {
      const k = new SimulationKernel({ dataDir: dir }).init({ seed: 'wdrr-w', worldId: 'w' });
      const classOf = {};
      const add = (n, prefix, auth, cls) => {
        for (let i = 0; i < n; i++) {
          const id = `cmd_${prefix}_${String(i).padStart(4, '0')}`;
          enqueue(k, id, auth);
          classOf[id] = cls;
        }
      };
      add(4, 'admin', adminAuth(), 'admin');
      add(2, 'oper', opAuth(), 'operator');
      add(2, 'user', userAuth(), 'user');
      const applied = drain(k);
      assert.equal(applied.length, 8);
      const counts = {};
      for (const r of applied) counts[classOf[r.commandId]] = (counts[classOf[r.commandId]] || 0) + 1;
      assert.deepEqual(counts, { admin: 4, operator: 2, user: 2 });
      k.close();
    } finally { rmrf(dir); }
  }));

  results.push(await test('WDRR: deterministic scheduling with same seed and identical queue', async () => {
    const d1 = mkTmp(), d2 = mkTmp();
    try {
      const run = (dir) => {
        const k = new SimulationKernel({ dataDir: dir }).init({ seed: 'wdrr-det', worldId: 'w' });
        const list = [
          ['cmd_d_user1', userAuth()], ['cmd_d_admin1', adminAuth()],
          ['cmd_d_ag1', agentAuth()], ['cmd_d_op1', opAuth()],
          ['cmd_d_user2', userAuth()], ['cmd_d_admin2', adminAuth()],
          ['cmd_d_ag2', agentAuth()], ['cmd_d_op2', opAuth()],
        ];
        for (const [id, auth] of list) enqueue(k, id, auth);
        const order = drain(k).map(r => r.commandId);
        const sched = k.getStorageMeta().scheduler;
        k.close();
        return { order, sched };
      };
      assert.deepEqual(run(d1), run(d2));
    } finally { rmrf(d1); rmrf(d2); }
  }));

  results.push(await test('WDRR: no starvation of low-weight class under continuous high-priority load', async () => {
    const dir = mkTmp();
    try {
      const k = new SimulationKernel({ dataDir: dir }).init({ seed: 'wdrr-starve', worldId: 'w' });
      for (let i = 0; i < 20; i++) enqueue(k, `cmd_admin_${String(i).padStart(4, '0')}`, adminAuth());
      enqueue(k, 'cmd_user_low', userAuth());
      const applied = drain(k);
      assert.equal(applied.length, 21);
      const idxUser = applied.findIndex(r => r.commandId === 'cmd_user_low');
      assert.ok(idxUser >= 0 && idxUser < applied.length - 1, 'user command must not be starved');
      k.close();
    } finally { rmrf(dir); }
  }));

  results.push(await test('WDRR: scheduler state persists across restart and replay is identical', async () => {
    const d1 = mkTmp(), d2 = mkTmp();
    try {
      const setup = (dir) => {
        const k = new SimulationKernel({ dataDir: dir }).init({ seed: 'wdrr-persist', worldId: 'w' });
        const list = [
          ['cmd_p_adm_0001', adminAuth()], ['cmd_p_usr_0001', userAuth()],
          ['cmd_p_opr_0001', opAuth()], ['cmd_p_ag_0001', agentAuth()],
          ['cmd_p_adm_0002', adminAuth()], ['cmd_p_usr_0002', userAuth()],
        ];
        for (const [id, auth] of list) enqueue(k, id, auth);
        return k;
      };
      const k1 = setup(d1), k2 = setup(d2);
      const a1 = drain(k1, 2), b1 = drain(k2, 2);
      assert.deepEqual(a1.map(r => r.commandId), b1.map(r => r.commandId));
      const schedBefore = k1.getStorageMeta().scheduler;
      k1.close();
      const k1r = new SimulationKernel({ dataDir: d1 }).init({ seed: 'ignored', worldId: 'ignored' });
      assert.deepEqual(k1r.getStorageMeta().scheduler, schedBefore);
      const rest1 = drain(k1r), rest2 = drain(k2);
      assert.deepEqual(rest1.map(r => r.commandId), rest2.map(r => r.commandId));
      assert.deepEqual(k1r.getStorageMeta().scheduler, k2.getStorageMeta().scheduler);
      k1r.close(); k2.close();
    } finally { rmrf(d1); rmrf(d2); }
  }));

  results.push(await test('WDRR: empty classes keep zero deficit, scheduler has no wall-clock fields', async () => {
    const sched = createSchedulerState();
    const q = [{ commandId: 'cmd_empty_0001', priorityClass: 'user', receivedSeq: 1, payload: {} }];
    const picked = selectNextWDRR(sched, q);
    assert.equal(picked.commandId, 'cmd_empty_0001');
    for (const cls of ['system', 'admin', 'operator', 'agent']) assert.equal(sched.deficit[cls], 0);
    assert.ok(!JSON.stringify(sched).includes('Date') && !('now' in sched) && !('time' in sched));
  }));

  return results;
}

module.exports = { wdrrTests };

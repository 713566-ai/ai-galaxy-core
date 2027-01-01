'use strict';

const { assert, fs, path, mkTmp, rmrf, test } = require('./harness');
const { spawn, execFileSync } = require('child_process');
const { Supervisor } = require('../runtime/supervisor');
const { AgentScheduler } = require('../agents/scheduler');
const { computeDomainStateHash } = require('../domain/worldState');
const { canonicalJSON } = require('../kernel/canonical');
const { DECISION_PHASES } = require('../agents/constants');
const {
  OP_AUTH, SYS_AUTH, assertEventChainIntegrity, measureMemory,
} = require('./phase4-1-helpers');

function seed(k, sched, agents = 2, dev = 0) {
  let n = 0;
  const cmd = (type, payload, auth = OP_AUTH) => {
    n += 1;
    return k.submitCommand({ commandId: `p41_t_cmd_${String(n).padStart(5, '0')}`, type, payload }, auth);
  };
  cmd('civilization.create', { civilizationId: 'civ1', name: 'Civ One' });
  cmd('empire.create', { empireId: 'emp1', name: 'Empire One', civilizationId: 'civ1' });
  cmd('empire.create', { empireId: 'emp2', name: 'Empire Two', civilizationId: 'civ1' });
  const ids = [];
  for (let i = 1; i <= agents; i++) {
    const id = `a${i}`;
    ids.push(id);
    const kind = i <= dev ? 'dev' : 'world';
    cmd('agent.create', { agentId: id, name: id, empireId: i % 2 ? 'emp1' : 'emp2', role: kind });
    const r = k.submitCommand({
      commandId: `p41_t_spawn_${id}`,
      type: kind === 'dev' ? 'dev.command' : 'agent.command',
      payload: { agentId: id, op: 'spawn', kind },
    }, sched.agentAuth(id));
    assert.equal(r.applied.status, 'applied', `spawn ${id}: ${r.applied.code}`);
  }
  return ids;
}

function sleep(ms) { return new Promise(r => setTimeout(r, ms)); }
function ev(k, res, type) {
  const commandId = res.enqueue && res.enqueue.commandId ? res.enqueue.commandId : res.applied.commandId;
  return k.getEvents(0, 5000).find(e => e.causationId === commandId && e.type === type) || null;
}
function newKey(before, after) {
  const b = new Set(Object.keys(before || {}));
  return Object.keys(after || {}).find(k => !b.has(k)) || null;
}
function newItem(beforeArr, afterArr) {
  const b = new Set(beforeArr || []);
  return (afterArr || []).find(x => !b.has(x)) || null;
}

async function phase41RuntimeTests() {
  const results = [];

  results.push(await test('Phase4.1: headless autonomous runtime stays alive and advances ticks (GALAXY_AGENTS_AUTO_RUN=1)', async () => {
    const dir = mkTmp();
    const statusPath = path.join(dir, 'status.json');
    const sup0 = new Supervisor({ dataDir: dir, serveHttp: false, backupOnStart: false, backupOnStop: false, handleSignals: false, agentAutoRun: false });
    await sup0.start();
    seed(sup0.kernel, new AgentScheduler(sup0.kernel), 2);
    await sup0.stop();
    const child = spawn(process.execPath, [path.join(__dirname, '..', 'run-runtime.js')], {
      env: {
        ...process.env, GALAXY_DATA_DIR: dir, GALAXY_SERVE_HTTP: '0',
        GALAXY_AGENTS_AUTO_RUN: '1', GALAXY_AUTO_TICK: '1', GALAXY_AUTO_TICK_MS: '150',
        GALAXY_HEALTH_INTERVAL_MS: '5000', GALAXY_RUNTIME_STATUS_PATH: statusPath,
        GALAXY_BACKUP_ON_START: '0', GALAXY_BACKUP_ON_STOP: '0', GALAXY_WATCHDOG_INTERVAL_MS: '60000',
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let stderr = '';
    child.stderr.on('data', d => { stderr += d.toString(); });
    try {
      let status = null;
      for (let i = 0; i < 60; i++) {
        await sleep(200);
        try { status = JSON.parse(fs.readFileSync(statusPath, 'utf8')); } catch (_) {}
        if (status && status.agentAutonomy && status.agentAutonomy.lastReport &&
            status.agentAutonomy.lastReport.cycles > 0 && status.ticksExecuted > 0) break;
      }
      assert.equal(child.exitCode, null, `process exited prematurely: ${stderr}`);
      assert.ok(status && status.agentAutonomy && status.agentAutonomy.enabled);
      assert.ok(status.ticksExecuted > 0);
      assert.ok(status.agentAutonomy.lastReport.cycles > 0);
      assert.equal(status.agentAutonomy.lastReport.errors.length, 0);
      assert.equal(status.agentAutonomy.lastReport.schedulerStatus, 'applied');
      const exited = new Promise(resolve => child.once('exit', resolve));
      child.kill('SIGTERM');
      await exited;
      assert.equal(child.exitCode, 0);
    } finally {
      if (child.exitCode === null) child.kill('SIGKILL');
      rmrf(dir);
    }
  }));

  results.push(await test('Phase4.1: autonomy default off; supervisor stop/restart resumes full decision cycle chain', async () => {
    const env = { ...process.env };
    delete env.GALAXY_AGENTS_AUTO_RUN;
    const def = execFileSync(process.execPath, ['-e', 'console.log(require("./config/config").agentAutoRun)'],
      { cwd: path.join(__dirname, '..'), env, encoding: 'utf8' }).trim();
    assert.equal(def, 'false');

    const dir = mkTmp();
    const sup = new Supervisor({
      dataDir: dir, serveHttp: false, backupOnStart: false, backupOnStop: false,
      handleSignals: false, autoTick: false, agentAutoRun: true, watchdogIntervalMs: 60000,
    });
    try {
      await sup.start();
      const ids = seed(sup.kernel, sup.agentScheduler, 2);
      const r1 = await sup.runAgentCycle();
      assert.equal(r1.cycles, 2);
      assert.equal(r1.actions, 2);
      assert.equal(r1.learned, 2);
      assert.equal(r1.errors.length, 0);
      const rec = sup.kernel.getState().agentCivilization.agents[ids[0]];
      assert.deepEqual(rec.status.lastDecision.phases.map(p => p.phase), DECISION_PHASES);
      assert.ok(sup.kernel.getEvents(0, 2000).some(e => e.type === 'agent.decision'));
      assert.ok(sup.kernel.getEvents(0, 2000).some(e => e.type === 'agent.action'));
      assert.ok(sup.kernel.getEvents(0, 2000).some(e => e.type === 'agent.learn'));
      assertEventChainIntegrity(sup.kernel);
      const hash = computeDomainStateHash(sup.kernel.getState());
      await sup.stop();
      assert.equal(sup.status().agentAutonomy.enabled, false);
      assert.equal(sup.kernel, null);
      await sup.start();
      assert.equal(computeDomainStateHash(sup.kernel.getState()), hash);
      const r2 = await sup.runAgentCycle();
      assert.equal(r2.cycles, 2);
      assert.equal(r2.errors.length, 0);
      assertEventChainIntegrity(sup.kernel);
    } finally {
      if (sup.running) await sup.stop();
      rmrf(dir);
    }
  }));

  results.push(await test('Phase4.1: 10 WorldAgent interaction scenarios change kernel state measurably', async () => {
    const dir = mkTmp();
    const k = new (require('../kernel').SimulationKernel)({ dataDir: dir }).init({ seed: 'p41-w-scen', worldId: 'w' });
    const sched = new AgentScheduler(k);
    try {
      const [a1, a2, a3, a4] = seed(k, sched, 4);
      let n = 0;
      const act = (id, type, args = {}) => {
        n += 1;
        return k.submitCommand({
          commandId: `p41_w_${String(n).padStart(5, '0')}`,
          type: 'agent.command', payload: { agentId: id, op: 'act', action: { type, args } },
        }, sched.agentAuth(id));
      };
      const tick = () => k.tick(SYS_AUTH);

      const beforeTreasury = Object.fromEntries(Object.entries(k.getState().empires).map(([id, e]) => [id, e.treasury]));
      const t = act(a1, 'trade');
      const afterTreasury = Object.fromEntries(Object.entries(k.getState().empires).map(([id, e]) => [id, e.treasury]));
      assert.equal(ev(k,t, 'agent.action').payload.success, true);
      assert.notDeepEqual(beforeTreasury, afterTreasury);
      assert.equal(Object.values(beforeTreasury).reduce((a, b) => a + b, 0), Object.values(afterTreasury).reduce((a, b) => a + b, 0));
      tick();

      const emp = k.getState().agentCivilization.agents[a2].identity.empireId;
      const techBefore = k.getState().empires[emp].techLevel;
      assert.equal(ev(k,act(a2, 'research'), 'agent.action').payload.success, true);
      assert.ok(k.getState().empires[emp].techLevel > techBefore);
      tick();

      const orderBefore = k.getState().agentCivilization.messageOrder.slice();
      assert.equal(ev(k,act(a1, 'send_message', { to: a3 }), 'agent.action').payload.success, true);
      const msgId = newItem(orderBefore, k.getState().agentCivilization.messageOrder);
      assert.equal(k.getState().agentCivilization.messages[msgId].status, 'delivered');
      tick();

      const orderBefore2 = k.getState().agentCivilization.messageOrder.slice();
      assert.equal(ev(k,act(a3, 'reply_message'), 'agent.action').payload.success, true);
      const replyId = newItem(orderBefore2, k.getState().agentCivilization.messageOrder);
      assert.equal(k.getState().agentCivilization.messages[replyId].causationId, msgId);
      tick();

      const skBefore = k.getState().agentCivilization.sharedKnowledge.length;
      assert.equal(act(a1, 'share_knowledge').applied.status, 'applied');
      assert.equal(k.getState().agentCivilization.sharedKnowledge.length, skBefore + 1);
      tick();

      const groupsBefore = Object.keys(k.getState().agentCivilization.groups);
      assert.equal(ev(k,act(a1, 'group_form'), 'agent.action').payload.success, true);
      const groupId = newKey(groupsBefore, k.getState().agentCivilization.groups);
      assert.equal(k.getState().agentCivilization.groups[groupId].leaderId, a1);
      tick();

      assert.equal(act(a2, 'group_join').applied.status, 'applied');
      assert.ok(k.getState().agentCivilization.groups[groupId].members.includes(a2));
      tick();

      const tasksBefore = Object.keys(k.getState().agentCivilization.tasks);
      act(a1, 'task_delegate');
      const taskId = newKey(tasksBefore, k.getState().agentCivilization.tasks);
      const assignee = k.getState().agentCivilization.tasks[taskId].assigneeId;
      assert.equal(act(assignee, 'task_execute').applied.status, 'applied');
      assert.equal(k.getState().agentCivilization.tasks[taskId].status, 'done');
      tick();

      n += 1;
      const goal = k.submitCommand({ commandId: `p41_w_${String(n).padStart(5, '0')}`, type: 'agent.command',
        payload: { agentId: a4, op: 'goal', action: 'create', type: 'build_knowledge', target: 2 } }, sched.agentAuth(a4));
      assert.equal(goal.applied.status, 'applied');
      assert.equal(act(a4, 'share_knowledge').applied.status, 'applied');
      assert.ok(k.getState().agentCivilization.agents[a4].goals.find(g => g.id === ev(k,goal, 'agent.goal_created').payload.goalId).progress > 0);
      tick();

      assert.equal(act(a3, 'memory_consolidate').applied.status, 'applied');
      assert.equal(act(a4, 'skill_focus').applied.status, 'applied');
      assert.equal(act(a2, 'adapt_strategy').applied.status, 'applied');
      assertEventChainIntegrity(k);
      assert.ok(measureMemory(k.getState().agentCivilization).items > 0);
    } finally { k.close(); rmrf(dir); }
  }));

  results.push(await test('Phase4.1: DevAgents full pipeline, peer approval, operator confirmation and anti-bypass', async () => {
    const dir = mkTmp();
    const k = new (require('../kernel').SimulationKernel)({ dataDir: dir }).init({ seed: 'p41-d-scen', worldId: 'w' });
    const sched = new AgentScheduler(k);
    try {
      const [d1, d2, d3] = seed(k, sched, 3, 3);
      let n = 0;
      const devAct = (id, type, args = {}) => {
        n += 1;
        return k.submitCommand({ commandId: `p41_d_${String(n).padStart(5, '0')}`, type: 'dev.command',
          payload: { agentId: id, op: 'act', action: { type, args } } }, sched.agentAuth(id));
      };
      const devCmd = (payload, auth) => {
        n += 1;
        return k.submitCommand({ commandId: `p41_d_${String(n).padStart(5, '0')}`, type: 'dev.command', payload }, auth);
      };
      assert.equal(devAct(d1, 'dev_analyze').applied.status, 'applied');
      assert.equal(devAct(d1, 'dev_research_module', { moduleId: 'agents.memory' }).applied.status, 'applied');
      k.tick(SYS_AUTH);
      const specsBefore = Object.keys(k.getState().agentCivilization.dev.specs);
      assert.equal(devAct(d1, 'dev_create_spec', { moduleId: 'agents.memory' }).applied.status, 'applied');
      const specId = newKey(specsBefore, k.getState().agentCivilization.dev.specs);
      assert.ok(specId);
      assert.equal(devAct(d1, 'dev_propose_change', { specId, intent: 'delete_all' }).applied.code, 'schema.invalid');
      const propsBefore = Object.keys(k.getState().agentCivilization.dev.proposals);
      assert.equal(devAct(d1, 'dev_propose_change', { specId, intent: 'improve_retrieval' }).applied.status, 'applied');
      const proposalId = newKey(propsBefore, k.getState().agentCivilization.dev.proposals);
      k.tick(SYS_AUTH);
      assert.equal(devCmd({ op: 'confirm', proposalId }, OP_AUTH).applied.code, 'conflict.invalid_state');
      const reportsBefore = Object.keys(k.getState().agentCivilization.dev.testReports);
      const test = devAct(d2, 'dev_run_test', { proposalId });
      assert.equal(test.applied.status, 'applied');
      const report = k.getState().agentCivilization.dev.testReports[newKey(reportsBefore, k.getState().agentCivilization.dev.testReports)];
      assert.equal(report.ok, true);
      assert.equal(devAct(d1, 'dev_review', { proposalId }).applied.code, 'auth.forbidden');
      assert.equal(devAct(d2, 'dev_review', { proposalId }).applied.status, 'applied');
      k.tick(SYS_AUTH);
      assert.equal(devAct(d3, 'dev_review', { proposalId }).applied.status, 'applied');
      assert.equal(k.getState().agentCivilization.dev.proposals[proposalId].status, 'approved_pending_confirmation');
      assert.equal(devCmd({ op: 'confirm', proposalId }, sched.agentAuth(d1)).applied.code, 'auth.forbidden');
      const forged = devAct(d1, 'dev_confirm', { proposalId, command: { actor: { role: 'operator', tokenId: 'forged' } } });
      assert.equal(forged.applied.code, 'auth.forbidden');
      assert.equal(devCmd({ op: 'confirm', proposalId }, OP_AUTH).applied.status, 'applied');
      const proposal = k.getState().agentCivilization.dev.proposals[proposalId];
      assert.equal(proposal.status, 'approved');
      assert.equal(proposal.confirmedBy, 'operator');
      assert.equal(proposal.changeRequest.appliesSourceWrite, false);
      assertEventChainIntegrity(k);
    } finally { k.close(); rmrf(dir); }
  }));

  results.push(await test('Phase4.1: memory restore identity/goals/tasks/history and continued canonical event chain', async () => {
    const dir = mkTmp();
    const k = new (require('../kernel').SimulationKernel)({ dataDir: dir }).init({ seed: 'p41-mem-persist', worldId: 'w' });
    const sched = new AgentScheduler(k);
    try {
      const [a1, a2] = seed(k, sched, 2);
      let n = 0;
      const cmd = (type, payload, auth = OP_AUTH) => {
        n += 1;
        return k.submitCommand({ commandId: `p41_m_${String(n).padStart(5, '0')}`, type, payload }, auth);
      };
      cmd('agent.command', { agentId: a1, op: 'goal', action: 'create', type: 'build_knowledge', target: 3 }, sched.agentAuth(a1));
      cmd('agent.command', { agentId: a1, op: 'memory', action: 'add_knowledge', topic: 'p41:proof', content: 'persisted', confidence: 0.9 }, sched.agentAuth(a1));
      cmd('agent.command', { agentId: a1, op: 'message', action: 'publish_knowledge', topic: 'p41:shared', content: 'shared' }, sched.agentAuth(a1));
      cmd('agent.command', { agentId: a1, op: 'message', action: 'send', message: { to: a2, body: 'hello', subject: 'h' } }, sched.agentAuth(a1));
      cmd('agent.command', { agentId: a1, op: 'task', action: 'delegate', to: a2, task: { kind: 'share_knowledge', title: 't' } }, sched.agentAuth(a1));
      cmd('agent.command', { agentId: a1, op: 'act', action: { type: 'share_knowledge', args: {} } }, sched.agentAuth(a1));
      cmd('agent.command', { agentId: a1, op: 'learn' }, sched.agentAuth(a1));
      cmd('agent.command', { agentId: a1, op: 'memory', action: 'consolidate' }, sched.agentAuth(a1));
      k.tick(SYS_AUTH);
      await sched.runTick({ maxAgents: 2 });
      k.tick(SYS_AUTH);
      const before = canonicalJSON(k.getState().agentCivilization);
      const hashBefore = computeDomainStateHash(k.getState());
      const chainBefore = assertEventChainIntegrity(k);
      k.close();
      const k2 = new (require('../kernel').SimulationKernel)({ dataDir: dir }).init({ seed: 'ignored', worldId: 'ignored' });
      try {
        assert.equal(canonicalJSON(k2.getState().agentCivilization), before);
        assert.equal(computeDomainStateHash(k2.getState()), hashBefore);
        assert.equal(assertEventChainIntegrity(k2).count, chainBefore.count);
        await new AgentScheduler(k2).runTick({ maxAgents: 2 });
        k2.tick(SYS_AUTH);
        assert.ok(assertEventChainIntegrity(k2).lastSeq > chainBefore.lastSeq);
        assert.notEqual(computeDomainStateHash(k2.getState()), hashBefore);
      } finally { k2.close(); }
    } finally { rmrf(dir); }
  }));

  results.push(await test('Phase4.1: two independent runs with identical seed and commands are canonically byte-identical', async () => {
    const runOnce = () => {
      const dir = mkTmp();
      const k = new (require('../kernel').SimulationKernel)({ dataDir: dir }).init({ seed: 'p41-det', worldId: 'w' });
      const sched = new AgentScheduler(k);
      try {
        const [a1, a2] = seed(k, sched, 2);
        let n = 0;
        const cmd = (type, payload, auth = OP_AUTH) => {
          n += 1;
          return k.submitCommand({ commandId: `p41_c_${String(n).padStart(5, '0')}`, type, payload }, auth);
        };
        cmd('agent.command', { agentId: a1, op: 'goal', action: 'create', type: 'build_knowledge' }, sched.agentAuth(a1));
        cmd('agent.command', { agentId: a1, op: 'message', action: 'send', message: { to: a2, body: 'det', subject: 'd' } }, sched.agentAuth(a1));
        k.tick(SYS_AUTH);
        cmd('agent.command', { agentId: a1, op: 'act', action: { type: 'trade', args: {} } }, sched.agentAuth(a1));
        cmd('agent.command', { agentId: a2, op: 'act', action: { type: 'research', args: {} } }, sched.agentAuth(a2));
        k.tick(SYS_AUTH);
        return {
          domain: canonicalJSON(k.getState()),
          domainHash: computeDomainStateHash(k.getState()),
          meta: canonicalJSON(k.getStorageMeta()),
          events: canonicalJSON(k.getEvents(0, 2000)),
        };
      } finally { k.close(); rmrf(dir); }
    };
    const a = runOnce();
    const b = runOnce();
    assert.equal(a.domain, b.domain);
    assert.equal(a.domainHash, b.domainHash);
    assert.equal(a.meta, b.meta);
    assert.equal(a.events, b.events);
  }));

  return results;
}

module.exports = { phase41RuntimeTests };

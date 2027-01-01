'use strict';

const fs = require('fs');
const { assert, mkTmp, rmrf, test, opAuth, adminAuth, sysAuth } = require('./harness');
const { SimulationKernel } = require('../kernel');
const { computeDomainStateHash } = require('../domain/worldState');
const { AgentScheduler } = require('../agents/scheduler');
const { createFunctionLlmProvider } = require('../agents/llmProvider');
const { CAPS, LIFECYCLE_STATE, MESSAGE_STATUS, TASK_STATUS, GOAL_STATUS } = require('../agents/constants');
const { publishSharedKnowledge, sendMessage, delegateTask, deliverPending } = require('../agents/communication');
const { createGoal } = require('../agents/goals');
const { createTask } = require('../agents/tasks');
const { joinGroup } = require('../agents/world');
const { recordOutcome, transferKnowledge } = require('../agents/evolution');
const limits = require('../kernel/limits');

function makeWorld(seed = 'phase4-seed', { empires = 2, agents = 2, dev = 0 } = {}) {
  const dir = mkTmp();
  const k = new SimulationKernel({ dataDir: dir }).init({ seed, worldId: 'w-phase4' });
  let seq = 0;
  const cmd = (type, payload, auth = opAuth()) => {
    seq += 1;
    const commandId = `cmd_p4_${String(seq).padStart(6, '0')}`;
    const r = k.submitCommand({ commandId, type, payload }, auth);
    return r;
  };
  k.submitCommand({ commandId: 'cmd_p4_civ_1', type: 'civilization.create', payload: { civilizationId: 'civ1', name: 'Civ One' } }, opAuth());
  for (let i = 1; i <= empires; i++) {
    const r = k.submitCommand({ commandId: `cmd_p4_emp_${i}`, type: 'empire.create', payload: { empireId: `emp${i}`, name: `Empire ${i}`, civilizationId: 'civ1' } }, opAuth());
    assert.equal(r.applied.status, 'applied', `empire ${i}: ${r.applied.code}`);
  }
  const sched = new AgentScheduler(k);
  const ids = [];
  for (let i = 1; i <= agents; i++) {
    const id = `ag${i}`;
    ids.push(id);
    const r = cmd('agent.create', { agentId: id, name: `Agent ${i}`, empireId: `emp${((i - 1) % empires) + 1}`, role: i <= dev ? 'dev' : 'scout' });
    assert.equal(r.applied.status, 'applied');
  }
  for (let idx = 0; idx < ids.length; idx++) {
    const id = ids[idx];
    const kind = idx < dev ? 'dev' : 'world';
    const r = cmd(kind === 'dev' ? 'dev.command' : 'agent.command', { agentId: id, op: 'spawn', kind }, sched.agentAuth(id));
    assert.equal(r.applied.status, 'applied', `spawn ${id}: ${r.applied.code}`);
  }
  return { dir, k, sched, cmd, ids, seqRef: () => seq };
}

function agentCmd(ctx, agentId, op, extra = {}, type = 'agent.command') {
  return ctx.cmd(type, { agentId, op, ...extra }, ctx.sched.agentAuth(agentId));
}

function assertEventChain(k) {
  const meta = k.getStorageMeta();
  const events = k.getEvents(0, 1000);
  for (let i = 0; i < events.length; i++) assert.equal(events[i].seq, meta.baseSeq + i);
  if (events.length > 1) {
    for (let i = 1; i < events.length; i++) {
      assert.equal(events[i].prevDomainStateHash, events[i - 1].nextDomainStateHash);
    }
  }
  assert.equal(events[events.length - 1].seq, meta.lastCommittedEventSeq);
}

async function phase4AgentTests() {
  const results = [];

  results.push(await test('Phase4: joining an existing full group is idempotent but new members are rejected', async () => {
    const memberIds = Array.from({ length: CAPS.AGENT_COUNT }, (_, i) => `ag${i + 1}`);
    const members = memberIds.slice();
    const roles = Object.fromEntries(memberIds.map((id, i) => [id, i === 0 ? 'leader' : `role-${i}`]));
    const ac = {
      agents: Object.fromEntries([...memberIds, 'ag_new'].map(id => [id, {
        id, lifecycle: { state: LIFECYCLE_STATE.ACTIVE }, status: { focus: 'test' }, groupIds: [],
      }])),
      groups: {
        grp_full: {
          id: 'grp_full', status: 'active', leaderId: memberIds[0],
          members, roles, lastUpdatedTick: 7,
        },
      },
    };
    const group = ac.groups.grp_full;
    const beforeMembers = [...group.members];
    const beforeRoles = { ...group.roles };
    assert.doesNotThrow(() => joinGroup(ac, group.id, memberIds[0], 99));
    assert.deepEqual(group.members, beforeMembers);
    assert.deepEqual(group.roles, beforeRoles);
    assert.equal(group.lastUpdatedTick, 7);
    assert.throws(() => joinGroup(ac, group.id, 'ag_new', 99), e => e && e.code === 'limit.exceeded');
    assert.deepEqual(group.members, beforeMembers);
    assert.deepEqual(group.roles, beforeRoles);
    assert.equal(group.lastUpdatedTick, 7);
  }));

  results.push(await test('Phase4: createTask rejects a full active assignee queue without mutation', async () => {
    const assigneeId = 'ag_assignee';
    const creatorId = 'ag_creator';
    const ac = {
      agents: {
        [assigneeId]: { tasks: Array.from({ length: CAPS.TASKS }, (_, i) => `active_${i}`) },
        [creatorId]: { tasks: [] },
      },
      tasks: Object.fromEntries(Array.from({ length: CAPS.TASKS }, (_, i) => [`active_${i}`, {
        id: `active_${i}`, status: TASK_STATUS.IN_PROGRESS,
      }])),
    };
    const beforeTasks = { ...ac.tasks };
    const beforeAssigneeTasks = [...ac.agents[assigneeId].tasks];
    assert.throws(() => createTask(ac, {
      kind: 'share_knowledge', creatorId, assigneeId,
    }, 1), e => e && e.code === 'limit.exceeded');
    assert.deepEqual(ac.tasks, beforeTasks);
    assert.deepEqual(ac.agents[assigneeId].tasks, beforeAssigneeTasks);
  }));

  results.push(await test('Phase4: agent creation and deletion through kernel commands', async () => {
    const ctx = makeWorld('p4-spawn');
    try {
      const { k, cmd, sched } = ctx;
      const r = cmd('agent.create', { agentId: 'ag3', name: 'Agent 3', empireId: 'emp1' });
      assert.equal(r.applied.status, 'applied');
      let s = k.submitCommand({ commandId: 'cmd_p4_spawn_3', type: 'agent.command', payload: { agentId: 'ag3', op: 'spawn', kind: 'world', specialization: 'trading' } }, sched.agentAuth('ag3'));
      assert.equal(s.applied.status, 'applied');
      const ac = k.getState().agentCivilization;
      assert.equal(ac.agents.ag3.identity.kind, 'world');
      assert.equal(ac.agents.ag3.lifecycle.state, 'active');
      assert.ok(ac.agents.ag3.skills.trading);
      assert.ok(ac.agents.ag3.identity.fingerprint.length === 32);
      // Group membership and pending messages are cleaned up on deletion.
      let g = agentCmd(ctx, 'ag3', 'group', { action: 'create', group: { name: 'Traders' } });
      assert.equal(g.applied.status, 'applied');
      const groupId = g.applied.events >= 0 ? k.getState().agentCivilization.agents.ag3.groupIds[0] : null;
      assert.ok(groupId);
      let m = agentCmd(ctx, 'ag1', 'message', { action: 'send', message: { to: 'ag3', body: 'hello', subject: 'hi' } });
      assert.equal(m.applied.status, 'applied');
      const d = agentCmd(ctx, 'ag3', 'delete');
      assert.equal(d.applied.status, 'applied');
      const after = k.getState();
      assert.equal(after.agents.ag3, undefined);
      assert.equal(after.agentCivilization.agents.ag3, undefined);
      assert.equal(after.agentCivilization.groups[groupId], undefined);
      assert.ok(k.getEvents(0, 1000).some(e => e.type === 'agent.deleted'));
      assertEventChain(k);
    } finally { rmrf(ctx.dir); }
  }));

  results.push(await test('Phase4: agent lifecycle transitions and invalid transition rejection', async () => {
    const ctx = makeWorld('p4-lc', { agents: 1 });
    try {
      assert.equal(agentCmd(ctx, 'ag1', 'transition', { target: 'suspended', reason: 'maintenance' }).applied.status, 'applied');
      assert.equal(kOf(ctx).getState().agentCivilization.agents.ag1.lifecycle.state, 'suspended');
      // Suspended agent cannot act.
      const denied = agentCmd(ctx, 'ag1', 'goal', { action: 'create', type: 'build_knowledge' });
      assert.equal(denied.applied.code, 'conflict.inactive_agent');
      assert.equal(agentCmd(ctx, 'ag1', 'transition', { target: 'active' }).applied.status, 'applied');
      assert.equal(agentCmd(ctx, 'ag1', 'transition', { target: 'retired' }).applied.status, 'applied');
      assert.equal(agentCmd(ctx, 'ag1', 'transition', { target: 'archived' }).applied.status, 'applied');
      const bad = agentCmd(ctx, 'ag1', 'transition', { target: 'active' });
      assert.equal(bad.applied.code, 'conflict.invalid_transition');
      const lc = kOf(ctx).getState().agentCivilization.agents.ag1.lifecycle;
      assert.equal(lc.state, 'archived');
      assert.equal(lc.transitions.length, 5);
      assertEventChain(kOf(ctx));
    } finally { rmrf(ctx.dir); }
  }));

  results.push(await test('Phase4: explicit and autonomous goals with measurable progress', async () => {
    const ctx = makeWorld('p4-goals', { agents: 1 });
    try {
      const k = kOf(ctx);
      let r = agentCmd(ctx, 'ag1', 'goal', { action: 'create', type: 'build_knowledge', priority: 0.8, target: 2 });
      assert.equal(r.applied.status, 'applied');
      const goalId = k.getState().agentCivilization.agents.ag1.goals[0].id;
      // Unmeasured delta does not advance progress.
      const { applyMeasuredProgress } = require('../agents/goals');
      const rec = k.getState().agentCivilization.agents.ag1;
      assert.equal(applyMeasuredProgress(rec, 'knowledge_count', 0, 0).length, 0);
      assert.equal(applyMeasuredProgress(rec, 'knowledge_count', 1, 1)[0].after, 1);
      assert.equal(applyMeasuredProgress(rec, 'knowledge_count', 1, 2)[0].status, GOAL_STATUS.COMPLETED);
      // Cycle command can adopt autonomous goals.
      const before = k.getState().agentCivilization.agents.ag1.goals.length;
      r = agentCmd(ctx, 'ag1', 'cycle');
      assert.equal(r.applied.status, 'applied');
      assert.ok(k.getState().agentCivilization.agents.ag1.status.lastDecision.chosen);
      assert.ok(k.getState().agentCivilization.agents.ag1.goals.length >= before);
      assert.ok(k.getEvents(0, 1000).some(e => e.type === 'agent.goal_created'));
    } finally { rmrf(ctx.dir); }
  }));

  results.push(await test('Phase4: tasks, delegation, execution and measured completion', async () => {
    const ctx = makeWorld('p4-tasks');
    try {
      const k = kOf(ctx);
      const ac0 = k.getState().agentCivilization;
      const delegated = delegateTask(ac0, { from: 'ag1', to: 'ag2', kind: 'share_knowledge', title: 'share observations' }, 0);
      assert.equal(delegated.task.status, TASK_STATUS.ASSIGNED);
      assert.equal(delegated.message.status, MESSAGE_STATUS.DELIVERED);
      // Persist the same task via a kernel command (no direct WorldState write in real usage).
      const r = agentCmd(ctx, 'ag1', 'task', {
        action: 'delegate',
        task: { kind: 'share_knowledge', title: 'share world status' },
        to: 'ag2',
      });
      assert.equal(r.applied.status, 'applied');
      const ac = k.getState().agentCivilization;
      const taskId = r.applied.code === 'ok' ? Object.keys(ac.tasks).sort().pop() : null;
      assert.ok(taskId);
      assert.equal(ac.tasks[taskId].assigneeId, 'ag2');
      assert.ok(ac.agents.ag2.tasks.includes(taskId));
      assert.equal(agentCmd(ctx, 'ag2', 'task', { action: 'start', taskId }).applied.status, 'applied');
      const fin = agentCmd(ctx, 'ag2', 'task', { action: 'finish', taskId, result: { success: true, measuredDelta: 1, summary: 'knowledge shared' } });
      assert.equal(fin.applied.status, 'applied');
      assert.equal(k.getState().agentCivilization.tasks[taskId].status, TASK_STATUS.DONE);
      assert.equal(k.getState().agentCivilization.tasks[taskId].result.measuredDelta, 1);
      assertEventChain(k);
    } finally { rmrf(ctx.dir); }
  }));

  results.push(await test('Phase4: memory architecture, retrieval, consolidation and caps', async () => {
    const ctx = makeWorld('p4-mem', { agents: 1 });
    try {
      const k = kOf(ctx);
      const ac = k.getState().agentCivilization;
      const rec = ac.agents.ag1;
      const { addWorking, addEpisode, upsertSemantic, upsertProcedural, addKnowledge, retrieveMemory, consolidateMemory } = require('../agents/memory');
      addWorking(rec, { key: 'focus', text: 'trade route', salience: 0.9, tags: ['trade'] }, 0);
      upsertSemantic(rec, { key: 'empire.wealth', value: 'medium', confidence: 0.8, source: 'observation' }, 0);
      upsertProcedural(rec, { actionType: 'trade', condition: 'favorable', successes: 3, samples: 4 }, 0);
      addKnowledge(rec, { topic: 'trade:routes', content: 'emp1<->emp2', confidence: 0.8 }, 0);
      addEpisode(rec, { type: 'trade', summary: 'traded 5', success: true, measuredDelta: 5 }, 0);
      addEpisode(rec, { type: 'trade', summary: 'traded 7', success: true, measuredDelta: 7 }, 1);
      const found = retrieveMemory(rec, { terms: 'trade' }, { limit: 4 });
      assert.ok(found.episodic.length >= 1);
      assert.ok(found.semantic.length >= 1);
      assert.equal(rec.memory.stats.retrievalCount, 1);
      const cons = consolidateMemory(rec, ac, 2);
      assert.equal(cons.consolidatedFacts, 1);
      assert.ok(rec.memory.semantic.find(f => f.key === 'outcome.trade'));
      assert.ok(rec.memory.procedural.find(p => p.actionType === 'trade'));
      assert.equal(rec.memory.stats.consolidationCount, 1);
      // Persist memory through kernel command and check caps.
      for (let i = 0; i < CAPS.EPISODIC_EVENTS + 10; i++) {
        addEpisode(rec, { type: 'noop', summary: `e${i}`, success: false, measuredDelta: 0 }, 3);
      }
      assert.ok(rec.memory.episodic.length <= CAPS.EPISODIC_EVENTS);
      const r = agentCmd(ctx, 'ag1', 'memory', { action: 'consolidate' });
      assert.equal(r.applied.status, 'applied');
      assert.ok(k.getEvents(0, 1000).some(e => e.type === 'agent.memory_consolidated'));
      assert.ok(agentCmd(ctx, 'ag1', 'memory', { action: 'retrieve', terms: 'trade' }).applied.status === 'applied');
    } finally { rmrf(ctx.dir); }
  }));

  results.push(await test('Phase4: communication, priority, delivery guarantees and loop protection', async () => {
    const ctx = makeWorld('p4-comm');
    try {
      const k = kOf(ctx);
      let ac = k.getState().agentCivilization;
      // Direct A2A message with priority.
      const low = sendMessage({ agentCivilization: ac }, ac, { from: 'ag1', to: 'ag2', body: 'low priority', subject: 'low', priority: 'low' }, 0);
      const urgent = sendMessage({ agentCivilization: ac }, ac, { from: 'ag1', to: 'ag2', body: 'urgent priority', subject: 'urgent', priority: 'urgent' }, 0);
      assert.equal(low.status, MESSAGE_STATUS.DELIVERED);
      assert.equal(urgent.status, MESSAGE_STATUS.DELIVERED);
      const inbox = ac.agents.ag2.communication.inbox;
      assert.equal(inbox[0], urgent.id);
      // Pending delivery guarantee: suspended recipient receives on reactivation + deliverPending.
      assert.equal(agentCmd(ctx, 'ag2', 'transition', { target: 'suspended' }).applied.status, 'applied');
      const pendingRes = agentCmd(ctx, 'ag1', 'message', { action: 'send', message: { to: 'ag2', body: 'hold until active', subject: 'hold' } });
      assert.equal(pendingRes.applied.status, 'applied');
      ac = k.getState().agentCivilization;
      const pendingId = ac.messageOrder.find(id => ac.messages[id].body === 'hold until active');
      assert.ok(pendingId);
      assert.equal(ac.messages[pendingId].status, MESSAGE_STATUS.PENDING);
      assert.equal(agentCmd(ctx, 'ag2', 'transition', { target: 'active' }).applied.status, 'applied');
      const d = agentCmd(ctx, 'ag2', 'message', { action: 'deliver_pending' });
      assert.equal(d.applied.status, 'applied');
      ac = k.getState().agentCivilization;
      assert.equal(ac.messages[pendingId].status, MESSAGE_STATUS.DELIVERED);
      assert.ok(k.getEvents(0, 1000).some(e => e.type === 'agent.messages_delivered'));
      // Group fanout.
      const g = agentCmd(ctx, 'ag1', 'group', { action: 'create', group: { kind: 'organization', name: 'Guild' } });
      const groupId = k.getState().agentCivilization.agents.ag1.groupIds[0];
      const j = agentCmd(ctx, 'ag2', 'group', { action: 'join', groupId });
      assert.equal(j.applied.status, 'applied');
      assert.equal(k.getState().agentCivilization.groups[groupId].kind, 'organization');
      const gm = agentCmd(ctx, 'ag1', 'message', { action: 'send', message: { groupId, body: 'group brief', subject: 'brief', priority: 'high' } });
      assert.equal(gm.applied.status, 'applied');
      assert.equal(gm.applied.code, 'ok');
      // Loop protection: hop ceiling and repeated-body / causation dedupe.
      ac = k.getState().agentCivilization;
      const hop = sendMessage({ agentCivilization: ac }, ac, { from: 'ag1', to: 'ag2', body: 'hop test', subject: 'hop', hopCount: CAPS.MAX_MESSAGE_HOPS + 1 }, 2);
      assert.equal(hop.status, MESSAGE_STATUS.DROPPED);
      assert.equal(hop.deliveryReason, 'max_hops');
      const c1 = sendMessage({ agentCivilization: ac }, ac, { from: 'ag1', to: 'ag2', body: 'causation test', subject: 'c', causationId: 'evt_loop_1' }, 2);
      const c2 = sendMessage({ agentCivilization: ac }, ac, { from: 'ag1', to: 'ag2', body: 'causation test', subject: 'c', causationId: 'evt_loop_1' }, 2);
      assert.equal(c1.status, MESSAGE_STATUS.DELIVERED);
      assert.equal(c2.status, MESSAGE_STATUS.DROPPED);
      assert.equal(c2.deliveryReason, 'loop_causation_duplicate');
      const pub = publishSharedKnowledge(ac, { from: 'ag1', topic: 'world:treasury', content: 'emp1=100', confidence: 0.9 }, 2);
      assert.equal(pub.confidence, 0.9);
      assert.ok(ac.messageOrder.length > 0);
      assert.ok(ac.messageOrder.length <= CAPS.MESSAGES + 2);
    } finally { rmrf(ctx.dir); }
  }));

  results.push(await test('Phase4: memory and civilization state survive restart', async () => {
    const ctx = makeWorld('p4-restart');
    try {
      agentCmd(ctx, 'ag1', 'goal', { action: 'create', type: 'build_knowledge', priority: 0.7 });
      agentCmd(ctx, 'ag1', 'message', { action: 'publish_knowledge', topic: 'restart:proof', content: 'persisted across kernel restart' });
      agentCmd(ctx, 'ag1', 'group', { action: 'create', group: { name: 'Survivors' } });
      const before = ctx.k.getState();
      const hashBefore = computeDomainStateHash(before);
      const tickBefore = before.meta.tick;
      const rngBefore = before.runtime.rng;
      const acBefore = before.agentCivilization;
      ctx.k.close();
      const k2 = new SimulationKernel({ dataDir: ctx.dir }).init({ seed: 'ignored', worldId: 'ignored' });
      const after = k2.getState();
      assert.equal(computeDomainStateHash(after), hashBefore);
      assert.deepEqual(after.agentCivilization, acBefore);
      assert.deepEqual(after.runtime.rng, rngBefore);
      assert.equal(after.meta.tick, tickBefore);
      const sched2 = new AgentScheduler(k2);
      const cycle = k2.submitCommand({ commandId: 'cmd_p4_after_restart', type: 'agent.command', payload: { agentId: 'ag1', op: 'cycle' } }, sched2.agentAuth('ag1'));
      assert.equal(cycle.applied.status, 'applied');
      assert.equal(k2.getState().meta.tick, tickBefore);
      assert.equal(k2.getState().agentCivilization.metrics.cycles, before.agentCivilization.metrics.cycles + 1);
      k2.close();
    } finally { rmrf(ctx.dir); }
  }));

  results.push(await test('Phase4: determinism with identical seed and command sequence', async () => {
    const run = (seed) => {
      const ctx = makeWorld(seed, { agents: 2, empires: 2 });
      try {
        const steps = [];
        for (let t = 0; t < 3; t++) {
          const rep = ctx.sched.runTickSync ? ctx.sched.runTickSync({ maxAgents: 2 }) : null;
          steps.push(rep);
        }
        return { hash: computeDomainStateHash(ctx.k.getState()), state: ctx.k.getState(), events: ctx.k.getEvents(0, 1000), steps };
      } finally { ctx.k.close(); rmrf(ctx.dir); }
    };
    const a = run('same-seed-p4');
    const b = run('same-seed-p4');
    assert.equal(a.hash, b.hash);
    assert.deepEqual(a.state, b.state);
    assert.deepEqual(a.events.map(e => e.eventCanonicalHash), b.events.map(e => e.eventCanonicalHash));
  }));

  results.push(await test('Phase4: deterministic scheduler cycle yields identical state and events', async () => {
    const run = async (seed) => {
      const ctx = makeWorld(seed, { agents: 2, empires: 2 });
      try {
        const reports = [];
        for (let i = 0; i < 3; i++) {
          reports.push(await ctx.sched.runTick({ maxAgents: 2 }));
          const t = ctx.k.tick(sysAuth());
          assert.equal(t.applied.status, 'applied');
        }
        return { hash: computeDomainStateHash(ctx.k.getState()), state: ctx.k.getState(), events: ctx.k.getEvents(0, 1000), reports };
      } finally { ctx.k.close(); rmrf(ctx.dir); }
    };
    const a = await run('det-p4');
    const b = await run('det-p4');
    assert.equal(a.hash, b.hash);
    assert.deepEqual(a.state, b.state);
    assert.deepEqual(a.reports, b.reports);
    assert.deepEqual(a.events.map(e => [e.seq, e.type, e.eventCanonicalHash]), b.events.map(e => [e.seq, e.type, e.eventCanonicalHash]));
    assert.ok(a.reports.every(r => r.errors.length === 0 && r.cycles === 2 && r.learned === 2));
  }));

  results.push(await test('Phase4: skill evolution requires measured results; strategy and specialization', async () => {
    const ctx = makeWorld('p4-evo', { agents: 1 });
    try {
      const k = kOf(ctx);
      const ac = k.getState().agentCivilization;
      const rec = ac.agents.ag1;
      // Unmeasured "success" must not grant skill growth.
      let r = recordOutcome(ac, rec, { actionType: 'trade', success: true, measuredDelta: 0 }, 0);
      assert.equal(r.success, false);
      assert.equal(r.leveledUp, false);
      assert.equal(rec.experience.successfulActions, 0);
      // Measured successes raise XP and eventually level and specialization.
      for (let i = 1; i <= 5; i++) {
        r = recordOutcome(ac, rec, { actionType: 'trade', success: true, measuredDelta: 3 + i }, i);
      }
      assert.equal(rec.experience.successfulActions, 5);
      assert.ok(rec.skills.trade_economy.level >= 2);
      assert.equal(rec.status.focus, 'trade_economy');
      assert.ok(ac.sharedKnowledge.some(k => k.topic === 'skill:trade_economy'));
      assert.ok(rec.actionHistory.length <= CAPS.ACTION_HISTORY);
      assert.ok(rec.memory.procedural.some(p => p.actionType === 'trade'));
      // Strategy switch only after >=3 measured samples and >=0.10 improvement.
      for (let i = 0; i < 4; i++) {
        recordOutcome(ac, rec, { actionType: 'send_message', success: true, measuredDelta: 1 }, 10 + i);
      }
      assert.equal(rec.experience.strategyId, 'strategy_baseline'); // baseline also high; no false switch
      // Knowledge transfer to a peer only when source actually knows the topic.
      const { createIdentity } = require('../agents/identity');
      const peer = require('../agents/lifecycle').emptyAgentRecord(createIdentity({
        agentId: 'ag2', kind: 'world', name: 'Peer', empireId: 'emp1', tick: 12, rng: require('../rng/rng').createRng('x'),
      }), { cooperation: 0.5, curiosity: 0.5, risk: 0.5, sociability: 0.5, diligence: 0.5, adaptability: 0.5 }, 12);
      peer.id = 'ag2';
      ac.agents.ag2 = peer;
      const transferred = transferKnowledge(ac, 'ag1', 'ag2', 'skill:trade_economy', 13);
      assert.ok(transferred);
      assert.equal(transferred.originAgentId, 'ag1');
      assert.equal(transferKnowledge(ac, 'ag1', 'ag2', 'skill:nonexistent', 13), null);
      assert.ok(ac.strategies.world_collective.samples >= 9);
    } finally { rmrf(ctx.dir); }
  }));

  results.push(await test('Phase4: WorldAgents act through kernel commands (economy, research, groups, adaptation)', async () => {
    const ctx = makeWorld('p4-world', { agents: 3, empires: 2 });
    try {
      const k = kOf(ctx);
      const before = k.getState();
      const treasuryBefore = before.empires.emp1.treasury;
      const trade = agentCmd(ctx, 'ag1', 'act', { action: { type: 'trade', args: {}, reason: 'test' } });
      assert.equal(trade.applied.status, 'applied');
      assert.equal(trade.applied.code, 'ok');
      const afterTrade = k.getState();
      assert.notEqual(afterTrade.empires.emp1.treasury, treasuryBefore);
      assert.ok(k.getEvents(0, 1000).some(e => e.type === 'economy.trade' && e.causationId === k.getStorageMeta().lastTxId.split('_').pop() || e.type === 'economy.trade'));
      const research = agentCmd(ctx, 'ag1', 'act', { action: { type: 'research', args: {}, reason: 'test' } });
      assert.equal(research.applied.status, 'applied');
      assert.ok(k.getState().empires.emp1.techLevel >= 1);
      assert.ok(k.getEvents(0, 1000).some(e => e.type === 'tech.researched'));
      assert.equal(k.tick(sysAuth()).applied.status, 'applied');
      const grp = agentCmd(ctx, 'ag1', 'act', { action: { type: 'group_form', args: {}, reason: 'test' } });
      assert.equal(grp.applied.status, 'applied');
      const groupId = Object.keys(k.getState().agentCivilization.groups)[0];
      assert.ok(groupId);
      const join = agentCmd(ctx, 'ag2', 'act', { action: { type: 'group_join', args: { groupId }, reason: 'test' } });
      assert.equal(join.applied.status, 'applied');
      assert.equal(k.getState().agentCivilization.groups[groupId].members.length, 2);
      const learn = agentCmd(ctx, 'ag1', 'learn', {});
      assert.equal(learn.applied.status, 'applied');
      assert.equal(k.getState().agentCivilization.metrics.learnEvents, 1);
      // Adaptation weights respond to world changes.
      const { adaptationWeights } = require('../agents/world');
      const st = k.getState();
      const rec = st.agentCivilization.agents.ag1;
      const w1 = adaptationWeights(st, rec);
      const volatile = JSON.parse(JSON.stringify(st));
      volatile.world.entropy = 0.95;
      volatile.world.stability = 0.2;
      const w2 = adaptationWeights(volatile, rec);
      assert.ok(w2.reflection > w1.reflection);
      assertEventChain(k);
    } finally { rmrf(ctx.dir); }
  }));

  results.push(await test('Phase4: DevAgents research, spec, propose, verify, review and controlled confirmation', async () => {
    const dir = mkTmp();
    const k = new SimulationKernel({ dataDir: dir }).init({ seed: 'dev-pipeline' });
    try {
      const sched = new AgentScheduler(k);
      let seq = 0;
      const c = (type, payload, auth = opAuth()) => {
        seq += 1;
        return k.submitCommand({ commandId: `cmd_dev_${String(seq).padStart(5, '0')}`, type, payload }, auth);
      };
      c('civilization.create', { civilizationId: 'c1', name: 'C1' });
      c('empire.create', { empireId: 'e1', name: 'E1', civilizationId: 'c1' });
      for (const id of ['d1', 'd2', 'd3']) c('agent.create', { agentId: id, name: id, empireId: 'e1', role: 'dev' });
      for (const id of ['d1', 'd2', 'd3']) {
        const r = c('dev.command', { agentId: id, op: 'spawn', kind: 'dev' }, sched.agentAuth(id));
        assert.equal(r.applied.status, 'applied', `${id}: ${r.applied.code}`);
      }
      assert.equal(c('dev.command', { agentId: 'd1', op: 'act', action: { type: 'dev_research_module', args: { moduleId: 'agents.memory' } } }, sched.agentAuth('d1')).applied.status, 'applied');
      assert.equal(c('dev.command', { agentId: 'd1', op: 'act', action: { type: 'dev_create_spec', args: { moduleId: 'agents.memory' } } }, sched.agentAuth('d1')).applied.status, 'applied');
      assert.equal(k.tick(sysAuth()).applied.status, 'applied');
      const ac1 = k.getState().agentCivilization;
      const specId = Object.keys(ac1.dev.specs)[0];
      assert.ok(specId);
      assert.equal(c('dev.command', { agentId: 'd1', op: 'act', action: { type: 'dev_propose_change', args: { specId, intent: 'improve_retrieval' } } }, sched.agentAuth('d1')).applied.status, 'applied');
      const proposalId = Object.keys(k.getState().agentCivilization.dev.proposals)[0];
      assert.ok(proposalId);
      assert.equal(k.tick(sysAuth()).applied.status, 'applied');
      // Dev agent cannot confirm code changes.
      const badConfirm = c('dev.command', { agentId: 'd1', op: 'confirm', proposalId }, sched.agentAuth('d1'));
      assert.equal(badConfirm.applied.code, 'auth.forbidden');
      // Run read-only static verification.
      const test = c('dev.command', { agentId: 'd2', op: 'act', action: { type: 'dev_run_test', args: { proposalId } } }, sched.agentAuth('d2'));
      assert.equal(test.applied.status, 'applied');
      const report = k.getState().agentCivilization.dev.testReports[Object.keys(k.getState().agentCivilization.dev.testReports)[0]];
      assert.equal(report.ok, true);
      assert.equal(report.failed, 0);
      // Author cannot self-review; two distinct peer approvals required.
      const selfReview = c('dev.command', { agentId: 'd1', op: 'act', action: { type: 'dev_review', args: { proposalId } } }, sched.agentAuth('d1'));
      assert.equal(selfReview.applied.code, 'auth.forbidden');
      assert.equal(c('dev.command', { agentId: 'd2', op: 'act', action: { type: 'dev_review', args: { proposalId } } }, sched.agentAuth('d2')).applied.status, 'applied');
      assert.equal(c('dev.command', { agentId: 'd3', op: 'act', action: { type: 'dev_review', args: { proposalId } } }, sched.agentAuth('d3')).applied.status, 'applied');
      assert.equal(k.getState().agentCivilization.dev.proposals[proposalId].status, 'approved_pending_confirmation');
      const confirmed = c('dev.command', { op: 'confirm', proposalId }, opAuth());
      assert.equal(confirmed.applied.status, 'applied');
      assert.equal(k.getState().agentCivilization.dev.proposals[proposalId].status, 'approved');
      assert.equal(k.getState().agentCivilization.dev.proposals[proposalId].changeRequest.appliesSourceWrite, false);
      // Tool registration and read-only verification contribution.
      assert.equal(c('dev.command', { agentId: 'd1', op: 'act', action: { type: 'dev_register_tool', args: { name: 'criteria_check' } } }, sched.agentAuth('d1')).applied.status, 'applied');
      assert.ok(Object.keys(k.getState().agentCivilization.dev.tools).length >= 1);
      assertEventChain(k);
    } finally { k.close(); rmrf(dir); }
  }));

  results.push(await test('Phase4: DevAgents collaborate autonomously without touching WorldState directly', async () => {
    const ctx = makeWorld('p4-dev-auto', { agents: 2, dev: 2 });
    try {
      const k = kOf(ctx);
      const beforeHash = computeDomainStateHash(k.getState());
      assert.ok(beforeHash);
      for (let i = 0; i < 12; i++) {
        await ctx.sched.runTick({ maxAgents: 2 });
        const t = k.tick(sysAuth());
        assert.equal(t.applied.status, 'applied');
      }
      const ac = k.getState().agentCivilization;
      assert.ok(ac.dev.metrics.analyses + ac.dev.metrics.moduleResearch > 0);
      assert.ok(ac.dev.metrics.moduleResearch > 0);
      assert.ok(ac.dev.metrics.testsRun > 0);
      assert.ok(ac.dev.metrics.specsCreated > 0);
      assert.ok(ac.dev.metrics.proposalsCreated > 0);
      assert.ok(Object.values(ac.dev.proposals).every(p => p.status !== 'approved'));
      assert.ok(ac.messageOrder.length > 0);
      assert.ok(ac.sharedKnowledge.length > 0);
      assertEventChain(k);
    } finally { rmrf(ctx.dir); }
  }));

  results.push(await test('Phase4: security - ownership, role boundaries, kernel bypass prevention and hash integrity', async () => {
    const ctx = makeWorld('p4-sec');
    try {
      const k = kOf(ctx);
      const a1 = ctx.sched.agentAuth('ag1');
      const a2 = ctx.sched.agentAuth('ag2');
      // Agent cannot act on another agent's identity.
      const cross = ctx.cmd('agent.command', { agentId: 'ag2', op: 'goal', action: 'create', type: 'build_knowledge' }, a1);
      assert.equal(cross.applied.code, 'auth.forbidden');
      // Agent cannot invoke operator-level domain commands directly.
      assert.throws(() => ctx.cmd('empire.create', { empireId: 'evil', name: 'Evil' }, a1), e => e.code === 'auth.forbidden');
      assert.equal(k.getState().empires.evil, undefined);
      // Agent cannot set scheduler state directly with role agent.
      const schedEsc = ctx.cmd('agent.command', { op: 'scheduler_tick', cursor: 0 }, a1);
      assert.equal(schedEsc.applied.code, 'auth.forbidden');
      // Agent cannot bypass pending decision with arbitrary act using forged decisionId.
      const cycle = agentCmd(ctx, 'ag1', 'cycle');
      assert.equal(cycle.applied.status, 'applied');
      const decisionId = k.getState().agentCivilization.agents.ag1.status.lastDecision.id;
      const chosen = k.getState().agentCivilization.agents.ag1.status.pendingProposal.payload.action.type;
      const forged = agentCmd(ctx, 'ag1', 'act', { action: { type: chosen === 'trade' ? 'research' : 'trade', args: {}, decisionId } });
      assert.equal(forged.applied.status, 'rejected');
      assert.equal(forged.applied.code, 'conflict.decision_mismatch');
      // Tampering with agentCivilization is detected by domain hash.
      const snap = k.persistence.loadSnapshot();
      const tampered = JSON.parse(JSON.stringify(snap.domainState));
      tampered.agentCivilization.agents.ag1.experience.totalActions += 1;
      assert.notEqual(computeDomainStateHash(tampered), snap.domainStateHash);
      // Ownership check helper rejects malformed agent sources.
      const { assertOwnership } = require('../agents/identity');
      assert.throws(() => assertOwnership({ actor: { role: 'agent' }, source: { kind: 'api', id: 'ag1' } }, 'ag1'), /agent sourceKind/);
      assert.equal(a2.sourceId, 'ag2');
    } finally { rmrf(ctx.dir); }
  }));

  results.push(await test('Phase4: optional LLM provider acts only as candidate hint', async () => {
    const dir = mkTmp();
    const k = new SimulationKernel({ dataDir: dir }).init({ seed: 'p4-llm' });
    try {
      const llm = createFunctionLlmProvider(async (context) => {
        assert.ok(Array.isArray(context.candidates) && context.candidates.length > 0);
        const admissible = context.candidates.filter(c => c.admissible !== false);
        return { actionType: admissible[admissible.length - 1].type, reason: 'test hint' };
      }, 'test-llm');
      const sched = new AgentScheduler(k, { llmProvider: llm });
      const op = opAuth();
      k.submitCommand({ commandId: 'cmd_llm_civ', type: 'civilization.create', payload: { civilizationId: 'c1', name: 'C1' } }, op);
      k.submitCommand({ commandId: 'cmd_llm_emp', type: 'empire.create', payload: { empireId: 'e1', name: 'E1' } }, op);
      k.submitCommand({ commandId: 'cmd_llm_ag', type: 'agent.create', payload: { agentId: 'a1', name: 'A1', empireId: 'e1' } }, op);
      k.submitCommand({ commandId: 'cmd_llm_spawn', type: 'agent.command', payload: { agentId: 'a1', op: 'spawn' } }, sched.agentAuth('a1'));
      const rep = await sched.runTick({ useLlm: true, maxAgents: 1 });
      assert.equal(rep.errors.length, 0);
      assert.equal(rep.cycles, 1);
      assert.equal(k.getState().agentCivilization.agents.a1.status.lastDecision.llmHintApplied, true);
    } finally { k.close(); rmrf(dir); }
  }));

  results.push(await test('Phase4: load test with 64 agents - caps, snapshot budgets, restart and determinism', async () => {
    const dir = mkTmp();
    const run = async () => {
      const k = new SimulationKernel({ dataDir: dir }).init({ seed: 'p4-load', worldId: 'load' });
      const op = opAuth();
      const sys = sysAuth();
      k.submitCommand({ commandId: 'load_civ_1', type: 'civilization.create', payload: { civilizationId: 'c1', name: 'C1' } }, op);
      for (let i = 1; i <= 4; i++) {
        k.submitCommand({ commandId: `load_emp_${i}`, type: 'empire.create', payload: { empireId: `emp${i}`, name: `E${i}`, civilizationId: 'c1' } }, op);
      }
      const sched = new AgentScheduler(k, { maxAgents: CAPS.AGENT_COUNT });
      const ids = [];
      for (let i = 1; i <= CAPS.AGENT_COUNT; i++) {
        const id = `load_ag_${String(i).padStart(2, '0')}`;
        ids.push(id);
        const r = k.submitCommand({ commandId: `load_create_${i}`, type: 'agent.create', payload: { agentId: id, name: id, empireId: `emp${((i - 1) % 4) + 1}` } }, op);
        assert.equal(r.applied.status, 'applied', `create ${id}: ${r.applied.code}`);
        const s = k.submitCommand({ commandId: `load_spawn_${i}`, type: 'agent.command', payload: { agentId: id, op: 'spawn', kind: 'world' } }, sched.agentAuth(id));
        if (i <= limits.ACTIVE_AGENTS_MAX) {
          assert.equal(s.applied.status, 'applied', `spawn ${id}: ${s.applied.code}`);
        } else {
          assert.equal(s.applied.code, 'limit.exceeded', `spawn ${id} beyond ACTIVE_AGENTS_MAX must reject`);
        }
      }
      const reports = [];
      for (let t = 0; t < 1; t++) {
        reports.push(await sched.runTick({ maxAgents: limits.ACTIVE_AGENTS_MAX }));
        const tk = k.tick(sys);
        assert.equal(tk.applied.status, 'applied');
      }
      const state = k.getState();
      const hash = computeDomainStateHash(state);
      const ac = state.agentCivilization;
      const snapBytes = fs.statSync(k.persistence.snapshotPath).size;
      assert.equal(Object.keys(state.agents).length, limits.TOTAL_AGENTS_MAX);
      assert.equal(Object.keys(ac.agents).length, limits.ACTIVE_AGENTS_MAX);
      assert.ok(Object.keys(state.agents).length <= limits.TOTAL_AGENTS_MAX);
      assert.ok(snapBytes < limits.MAX_SNAPSHOT_BYTES);
      assert.ok(ac.messageOrder.length <= CAPS.MESSAGES + 2);
      assert.ok(Object.keys(ac.groups).length <= CAPS.GROUPS);
      assert.ok(Object.values(ac.agents).every(a => a.actionHistory.length <= CAPS.ACTION_HISTORY));
      assert.ok(Object.values(ac.agents).every(a => a.memory.episodic.length <= CAPS.EPISODIC_EVENTS));
      assert.ok(reports.every(r => r.errors.length === 0 && r.cycles === limits.ACTIVE_AGENTS_MAX && r.learned === limits.ACTIVE_AGENTS_MAX));
      assertEventChain(k);
      k.close();
      return { hash, reports, snapBytes, metrics: ac.metrics };
    };
    try {
      const res = await run();
      console.log(`  64 total / 32 active agents: cycles=${res.reports.reduce((s, r) => s + r.cycles, 0)}, actions=${res.reports.reduce((s, r) => s + r.actions, 0)}, snapshot=${res.snapBytes}B`);
      // Restart preserves all agents.
      const k2 = new SimulationKernel({ dataDir: dir }).init();
      assert.equal(computeDomainStateHash(k2.getState()), res.hash);
      assert.equal(Object.keys(k2.getState().agents).length, limits.TOTAL_AGENTS_MAX);
      assert.equal(Object.keys(k2.getState().agentCivilization.agents).length, limits.ACTIVE_AGENTS_MAX);
      k2.close();
      // Independent identical run produces the same state hash and reports.
      const dir2 = mkTmp();
      try {
        const k3 = new SimulationKernel({ dataDir: dir2 }).init({ seed: 'p4-load', worldId: 'load' });
        const op = opAuth();
        k3.submitCommand({ commandId: 'load_civ_1', type: 'civilization.create', payload: { civilizationId: 'c1', name: 'C1' } }, op);
        for (let i = 1; i <= 4; i++) {
          k3.submitCommand({ commandId: `load_emp_${i}`, type: 'empire.create', payload: { empireId: `emp${i}`, name: `E${i}`, civilizationId: 'c1' } }, op);
        }
        const s3 = new AgentScheduler(k3, { maxAgents: CAPS.AGENT_COUNT });
        for (let i = 1; i <= CAPS.AGENT_COUNT; i++) {
          const id = `load_ag_${String(i).padStart(2, '0')}`;
          k3.submitCommand({ commandId: `load_create_${i}`, type: 'agent.create', payload: { agentId: id, name: id, empireId: `emp${((i - 1) % 4) + 1}` } }, op);
          k3.submitCommand({ commandId: `load_spawn_${i}`, type: 'agent.command', payload: { agentId: id, op: 'spawn', kind: 'world' } }, s3.agentAuth(id));
        }
        const rep3 = [];
        for (let t = 0; t < 1; t++) {
          rep3.push(await s3.runTick({ maxAgents: limits.ACTIVE_AGENTS_MAX }));
          k3.tick(sysAuth());
        }
        assert.equal(computeDomainStateHash(k3.getState()), res.hash);
        assert.deepEqual(rep3, res.reports);
        k3.close();
      } finally { rmrf(dir2); }
    } finally {
      try { require('./harness').fs.readdirSync(dir); } catch (_) {}
      rmrf(dir);
    }
  }));

  results.push(await test('Phase4: supervisor optional autonomous agent autonomy runs through kernel', async () => {
    const { Supervisor } = require('../runtime/supervisor');
    const dir = mkTmp();
    const sup = new Supervisor({
      dataDir: dir, serveHttp: false, backupOnStart: false, backupOnStop: false,
      handleSignals: false, autoTick: false, agentAutoRun: true,
      watchdogIntervalMs: 60000, autoTickMs: 60000,
    });
    try {
      await sup.start();
      assert.equal(sup.status().agentAutonomy.enabled, true);
      const k = sup.kernel;
      const op = opAuth();
      k.submitCommand({ commandId: 'sup_civ_1', type: 'civilization.create', payload: { civilizationId: 'c1', name: 'C1' } }, op);
      k.submitCommand({ commandId: 'sup_emp_1', type: 'empire.create', payload: { empireId: 'e1', name: 'E1', civilizationId: 'c1' } }, op);
      const auth = sup.agentScheduler.agentAuth('ag1');
      k.submitCommand({ commandId: 'sup_ag_1', type: 'agent.create', payload: { agentId: 'ag1', name: 'Autonomous', empireId: 'e1' } }, op);
      k.submitCommand({ commandId: 'sup_spawn_1', type: 'agent.command', payload: { agentId: 'ag1', op: 'spawn', kind: 'world' } }, auth);
      const report = await sup.runAgentCycle();
      assert.ok(report);
      assert.equal(report.cycles, 1);
      assert.equal(report.actions, 1);
      assert.equal(report.learned, 1);
      assert.equal(sup.status().agentAutonomy.lastReport.cycles, 1);
      assertEventChain(k);
      await sup.stop();
      assert.equal(sup.status().agentAutonomy.enabled, false);
    } finally {
      if (sup.running) await sup.stop();
      rmrf(dir);
    }
  }));

  results.push(await test('Phase4.2 FIX-1: share_knowledge avoids NaN when focus or skill is missing', async () => {
    const ctx = makeWorld('p42-fix1', { agents: 0 });
    try {
      const k = kOf(ctx);
      const auth = ctx.sched.agentAuth('ag_tr');
      k.submitCommand({ commandId: 'p42_f1_create', type: 'agent.create', payload: { agentId: 'ag_tr', name: 'Trader', empireId: 'emp1', role: 'trader' } }, opAuth());
      k.submitCommand({ commandId: 'p42_f1_spawn', type: 'agent.command', payload: { agentId: 'ag_tr', op: 'spawn', kind: 'world', specialization: 'trader' } }, auth);
      // With focus === null and no 'general' skill, old formula returned NaN and broke canonicalJSON.
      const before = k.getState().agentCivilization.agents.ag_tr;
      assert.equal(before.status.focus, null);
      assert.equal(before.skills.general, undefined);
      const r = agentCmd(ctx, 'ag_tr', 'act', { action: { type: 'share_knowledge', args: {} } });
      assert.equal(r.applied.status, 'applied');
      const afterState = k.getState();
      const afterAgent = afterState.agentCivilization.agents.ag_tr;
      assert.equal(afterAgent.skills.general, undefined, 'must not create artificial general skill');
      const sk = afterState.agentCivilization.sharedKnowledge.find(x => x.from === 'ag_tr');
      assert.ok(sk && Number.isFinite(sk.confidence) && sk.confidence === 0.6);
      assert.equal(afterAgent.memory.knowledge[0].confidence, 0.6);

      // Direct unit check for focus undefined, missing key, and valid existing skill.
      const { executeAction } = require('../agents/world');
      const { restoreRngFromState } = require('../domain/worldState');
      const ac = afterState.agentCivilization;
      const rec = ac.agents.ag_tr;
      const rng = restoreRngFromState(afterState);
      rec.status.focus = undefined;
      const resUndef = executeAction(afterState, ac, rec, { type: 'share_knowledge', args: {} }, 2, rng, {}, () => {});
      assert.equal(resUndef.success, true);
      assert.equal(rec.memory.knowledge[rec.memory.knowledge.length - 1].confidence, 0.6);
      rec.status.focus = 'missing_skill';
      const resMissing = executeAction(afterState, ac, rec, { type: 'share_knowledge', args: {} }, 3, rng, {}, () => {});
      assert.equal(resMissing.success, true);
      assert.equal(rec.memory.knowledge[rec.memory.knowledge.length - 1].confidence, 0.6);
      assert.equal(rec.skills.missing_skill, undefined);
      rec.skills.trader.level = 2;
      rec.status.focus = 'trader';
      const resValid = executeAction(afterState, ac, rec, { type: 'share_knowledge', args: {} }, 4, rng, {}, () => {});
      assert.equal(resValid.success, true);
      assert.equal(rec.memory.knowledge[rec.memory.knowledge.length - 1].confidence, 0.7);
      assertEventChain(k);
    } finally { rmrf(ctx.dir); }
  }));

  results.push(await test('Phase4.2 FIX-2: upsertProcedural computes weighted successRate before incrementing samples', async () => {
    const ctx = makeWorld('p42-fix2', { agents: 1 });
    try {
      const { upsertProcedural } = require('../agents/memory');
      const rec = kOf(ctx).getState().agentCivilization.agents.ag1;
      // 1/2 -> 0.5; +(1/2) -> 2/4 = 0.5 (old bug produced 0.75); +(1/1) -> 3/5 = 0.6; +(0/1) -> 3/6 = 0.5.
      upsertProcedural(rec, { actionType: 'trade', condition: 'favorable', successes: 1, samples: 2 }, 0);
      let entry = upsertProcedural(rec, { actionType: 'trade', condition: 'favorable', successes: 1, samples: 2 }, 1);
      assert.equal(entry.samples, 4);
      assert.equal(entry.successRate, 0.5);
      entry = upsertProcedural(rec, { actionType: 'trade', condition: 'favorable', successes: 1, samples: 1 }, 2);
      assert.equal(entry.samples, 5);
      assert.equal(entry.successRate, 0.6);
      entry = upsertProcedural(rec, { actionType: 'trade', condition: 'favorable', successes: 0, samples: 1 }, 3);
      assert.equal(entry.samples, 6);
      assert.equal(entry.successRate, 0.5);

      // Consecutive successes must never exceed 1.0 (old bug produced 1.5).
      upsertProcedural(rec, { actionType: 'research', condition: 'favorable', successes: 1, samples: 1 }, 0);
      const perfect = upsertProcedural(rec, { actionType: 'research', condition: 'favorable', successes: 1, samples: 1 }, 1);
      assert.equal(perfect.samples, 2);
      assert.equal(perfect.successRate, 1);

      // Legacy / corrupt entry compatibility: missing or non-finite values stay bounded in [0, 1].
      rec.memory.procedural.push({ id: 'proc_legacy', key: 'legacy:default', actionType: 'legacy', condition: 'default', samples: undefined, successRate: NaN, tick: 0 });
      const legacy = upsertProcedural(rec, { actionType: 'legacy', condition: 'default', successes: 1, samples: 2 }, 4);
      assert.equal(legacy.samples, 2);
      assert.equal(legacy.successRate, 0.5);
    } finally { rmrf(ctx.dir); }
  }));

  results.push(await test('Phase4.2 FIX-3: adapt_strategy records previous strategyId in strategyHistory.from', async () => {
    const ctx = makeWorld('p42-fix3', { agents: 1 });
    try {
      const { executeAction } = require('../agents/world');
      const { restoreRngFromState } = require('../domain/worldState');
      const state = kOf(ctx).getState();
      const ac = state.agentCivilization;
      const rec = ac.agents.ag1;
      const rng = restoreRngFromState(state);

      // Case 1: beforeRate > 0 (strategy_competitive 1/3 -> strategy_cooperative 3/3).
      rec.experience.strategyId = 'strategy_competitive';
      rec.actionHistory = [
        { tick: 1, strategyId: 'strategy_competitive', success: true },
        { tick: 2, strategyId: 'strategy_competitive', success: false },
        { tick: 3, strategyId: 'strategy_competitive', success: false },
        { tick: 4, strategyId: 'strategy_cooperative', success: true },
        { tick: 5, strategyId: 'strategy_cooperative', success: true },
        { tick: 6, strategyId: 'strategy_cooperative', success: true },
      ];
      const r1 = executeAction(state, ac, rec, { type: 'adapt_strategy', args: {} }, 7, rng, {}, () => {});
      assert.equal(r1.success, true);
      assert.equal(rec.experience.strategyId, 'strategy_cooperative');
      const h1 = rec.experience.strategyHistory[rec.experience.strategyHistory.length - 1];
      assert.equal(h1.from, 'strategy_competitive');
      assert.equal(h1.to, 'strategy_cooperative');
      assert.equal(h1.reason, 'measured');
      assert.equal(h1.measuredSuccessRate, 1);

      // Case 2: beforeRate === 0 (strategy_explorer 0/3 -> strategy_specialist 3/3).
      rec.experience.strategyId = 'strategy_explorer';
      rec.actionHistory = [
        { tick: 8, strategyId: 'strategy_explorer', success: false },
        { tick: 9, strategyId: 'strategy_explorer', success: false },
        { tick: 10, strategyId: 'strategy_explorer', success: false },
        { tick: 11, strategyId: 'strategy_specialist', success: true },
        { tick: 12, strategyId: 'strategy_specialist', success: true },
        { tick: 13, strategyId: 'strategy_specialist', success: true },
      ];
      const r2 = executeAction(state, ac, rec, { type: 'adapt_strategy', args: {} }, 14, rng, {}, () => {});
      assert.equal(r2.success, true);
      const h2 = rec.experience.strategyHistory[rec.experience.strategyHistory.length - 1];
      assert.equal(h2.from, 'strategy_explorer');
      assert.equal(h2.to, 'strategy_specialist');
    } finally { rmrf(ctx.dir); }
  }));

  results.push(await test('Phase4.2 FIX-4: agent.decision event reports candidateCount from decision.candidates.length', async () => {
    const ctx = makeWorld('p42-fix4', { agents: 1 });
    try {
      const k = kOf(ctx);
      const r = agentCmd(ctx, 'ag1', 'cycle');
      assert.equal(r.applied.status, 'applied');
      const ev = k.getEvents(0, 1000).find(e => e.type === 'agent.decision' && e.payload.agentId === 'ag1');
      const lastDecision = k.getState().agentCivilization.agents.ag1.status.lastDecision;
      assert.ok(ev, 'agent.decision event must be emitted');
      assert.ok(Number.isInteger(ev.payload.candidateCount) && ev.payload.candidateCount > 0);
      assert.equal(ev.payload.candidateCount, lastDecision.candidateCount);
      assert.deepEqual(Object.keys(ev.payload).sort(), ['agentId', 'candidateCount', 'chosen', 'decisionId', 'expectedUtility', 'kind']);
      assertEventChain(k);
    } finally { rmrf(ctx.dir); }
  }));

  return results;
}

function kOf(ctx) { return ctx.k; }

module.exports = { phase4AgentTests };

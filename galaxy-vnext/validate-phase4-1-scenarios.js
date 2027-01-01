'use strict';

/**
 * GALAXY CORE v1.0 — Phase 4.1 scenario validation (Stages 4, 5, 6, 7).
 * All mutations go through SimulationKernel.submitCommand; no direct WorldState writes.
 */

const fs = require('fs');
const os = require('os');
const path = require('path');
const { Supervisor } = require('./runtime/supervisor');
const { SimulationKernel } = require('./kernel');
const { AgentScheduler } = require('./agents/scheduler');
const { computeDomainStateHash, computeStorageMetaHash, computeCommitHash } = require('./domain/worldState');
const { canonicalJSON, hashObject } = require('./kernel/canonical');
const { MODULE_CATALOG } = require('./agents/moduleCatalog');
const { TASK_STATUS } = require('./agents/constants');
const {
  OP_AUTH, SYS_AUTH, mkWorld,
  assertEventChainIntegrity, measureMemory,
} = require('./tests/phase4-1-helpers');

const REPORT_DIR = path.join(__dirname, 'data', 'phase4-1-reports');
function tmpDir(tag) { return fs.mkdtempSync(path.join(os.tmpdir(), `p41-${tag}-`)); }
function cleanup(dir) { fs.rmSync(dir, { recursive: true, force: true }); }
function writeReport(name, data) {
  fs.mkdirSync(REPORT_DIR, { recursive: true });
  const file = path.join(REPORT_DIR, `${name}.json`);
  fs.writeFileSync(file, JSON.stringify(data, null, 2));
  return file;
}
function ev(k, res, type) {
  const commandId = res.enqueue && res.enqueue.commandId ? res.enqueue.commandId : res.applied.commandId;
  return k.getEvents(0, 5000).find(e => e.causationId === commandId && e.type === type) || null;
}
function newKey(before, after) {
  const b = new Set(Object.keys(before || {}));
  return (Object.keys(after || {}).find(k => !b.has(k)) || null);
}
function newItem(beforeArr, afterArr) {
  const b = new Set(beforeArr || []);
  return (afterArr || []).find(x => !b.has(x)) || null;
}

function newHarness(config) {
  const dir = tmpDir(config.tag || 'scen');
  const ctx = mkWorld({ dataDir: dir, seed: config.seed || 'p41-scen', empires: config.empires || 2, agents: config.agents || 2, devAgents: config.devAgents || 0 });
  let seq = 0;
  const cmd = (type, payload, auth = OP_AUTH) => {
    seq += 1;
    return ctx.k.submitCommand({ commandId: `p41_${config.cmdPrefix || config.tag}_${String(seq).padStart(6, '0')}`, type, payload }, auth);
  };
  const act = (agentId, actionType, args = {}, isDev = false) =>
    cmd(isDev ? 'dev.command' : 'agent.command', { agentId, op: 'act', action: { type: actionType, args } }, ctx.sched.agentAuth(agentId));
  const tryCmd = (type, payload, auth = OP_AUTH) => {
    try { return cmd(type, payload, auth); } catch (e) { return { applied: { status: 'rejected', code: e.code || 'error', message: e.message } }; }
  };
  // Scheduler tick through kernel command: advances world tick and recharges agent energy.
  const tick = () => {
    const r = cmd('agent.command', { op: 'scheduler_tick' });
    if (r.applied.status !== 'applied') throw new Error(`scheduler_tick failed: ${r.applied.code}`);
    return ctx.k.tick(SYS_AUTH);
  };
  return { ...ctx, dir, cmd, tryCmd, act, tick };
}

// ---------------------------------------------------------------------------
// STAGE 4 — 10 WorldAgents interaction scenarios with measured state deltas
// ---------------------------------------------------------------------------
async function stage4() {
  const h = newHarness({ tag: 's4', seed: 'p41-world-scenarios', agents: 4, empires: 2 });
  const { k, ids, act, tick } = h;
  const scenarios = [];
  const check = (name, ok, delta) => scenarios.push({ name, pass: !!ok, delta });

  try {
    const [a1, a2, a3, a4] = ids;
    const empireOf = id => k.getState().agentCivilization.agents[id].identity.empireId;

    // 1. Economy trade through kernel domain command.
    const tBefore = Object.fromEntries(Object.entries(k.getState().empires).map(([id, e]) => [id, e.treasury]));
    const rTrade = act(a1, 'trade');
    const tAfter = Object.fromEntries(Object.entries(k.getState().empires).map(([id, e]) => [id, e.treasury]));
    const totalBefore = Object.values(tBefore).reduce((a, b) => a + b, 0);
    const totalAfter = Object.values(tAfter).reduce((a, b) => a + b, 0);
    const act1 = ev(k,rTrade, 'agent.action');
    check('01 trade moves credits between empires via economy.trade',
      act1 && act1.payload.success === true &&
      Object.keys(tBefore).some(id => tBefore[id] !== tAfter[id]) && totalBefore === totalAfter,
      { before: tBefore, after: tAfter, summary: act1 && act1.payload.summary });
    tick();

    // 2. Research through kernel tech.research command.
    const e1 = empireOf(a2);
    const beforeTech = { level: k.getState().empires[e1].techLevel, treasury: k.getState().empires[e1].treasury };
    const rResearch = act(a2, 'research');
    const afterTech = { level: k.getState().empires[e1].techLevel, treasury: k.getState().empires[e1].treasury };
    check('02 research increases empire tech level and spends treasury via tech.research',
      ev(k,rResearch, 'agent.action') && ev(k,rResearch, 'agent.action').payload.success === true &&
      afterTech.level > beforeTech.level && afterTech.treasury < beforeTech.treasury,
      { before: beforeTech, after: afterTech });
    tick();

    // 3. Direct A2A message.
    const ac3Before = k.getState().agentCivilization;
    const mBefore = ac3Before.messageOrder.length;
    const rMsg = act(a1, 'send_message', { to: a3 });
    const ac3 = k.getState().agentCivilization;
    const sentId = newItem(ac3Before.messageOrder, ac3.messageOrder);
    check('03 send_message delivers message into peer inbox',
      ev(k,rMsg, 'agent.action') && ev(k,rMsg, 'agent.action').payload.success === true &&
      ac3.messageOrder.length === mBefore + 1 && sentId &&
      ac3.messages[sentId].status === 'delivered' && ac3.agents[a3].communication.inbox.includes(sentId),
      { messageId: sentId, inbox: ac3.agents[a3].communication.inbox.length });
    tick();

    // 4. Reply message with causation.
    const ac4Before = k.getState().agentCivilization;
    const rReply = act(a3, 'reply_message');
    const ac4 = k.getState().agentCivilization;
    const replyId = newItem(ac4Before.messageOrder, ac4.messageOrder);
    check('04 reply_message creates causal reply to oldest inbox message',
      ev(k,rReply, 'agent.action') && ev(k,rReply, 'agent.action').payload.success === true &&
      replyId && ac4.messages[replyId].causationId === sentId && ac4.messages[replyId].status === 'delivered',
      { replyId, causationId: replyId && ac4.messages[replyId].causationId });
    tick();

    // 5. Public shared knowledge + private knowledge.
    const skBefore = k.getState().agentCivilization.sharedKnowledge.length;
    const knBefore = k.getState().agentCivilization.agents[a1].memory.knowledge.length;
    const rKnow = act(a1, 'share_knowledge');
    const ac5 = k.getState().agentCivilization;
    check('05 share_knowledge publishes shared and personal knowledge',
      ev(k,rKnow, 'agent.action') && ev(k,rKnow, 'agent.action').payload.success === true &&
      ac5.sharedKnowledge.length === skBefore + 1 && ac5.agents[a1].memory.knowledge.length === knBefore + 1,
      { sharedKnowledge: ac5.sharedKnowledge.length, personalKnowledge: ac5.agents[a1].memory.knowledge.length });
    tick();

    // 6. Group formation.
    const ac6Before = k.getState().agentCivilization;
    const rGroup = act(a1, 'group_form');
    const ac6 = k.getState().agentCivilization;
    const groupId = newKey(ac6Before.groups, ac6.groups);
    check('06 group_form creates active group with leader',
      ev(k,rGroup, 'agent.action') && ev(k,rGroup, 'agent.action').payload.success === true &&
      groupId && ac6.groups[groupId].leaderId === a1 && ac6.groups[groupId].members.includes(a1),
      { groupId, groups: Object.keys(ac6.groups).length });
    tick();

    // 7. Group join.
    const rJoin = act(a2, 'group_join');
    const ac7 = k.getState().agentCivilization;
    check('07 group_join adds member to existing group',
      ev(k,rJoin, 'agent.action') && ev(k,rJoin, 'agent.action').payload.success === true &&
      ac7.groups[groupId].members.includes(a2) && ac7.agents[a2].groupIds.includes(groupId),
      { members: ac7.groups[groupId].members.slice() });
    tick();

    // 8. Task delegation + execution.
    const tasksBefore = Object.keys(k.getState().agentCivilization.tasks);
    const rDelegate = act(a1, 'task_delegate');
    const ac8 = k.getState().agentCivilization;
    const taskId = newKey(tasksBefore, ac8.tasks);
    const assigned = taskId && ac8.tasks[taskId].assigneeId;
    const rExecute = act(assigned, 'task_execute');
    const ac8b = k.getState().agentCivilization;
    check('08 task_delegate + task_execute completes delegated task',
      ev(k,rDelegate, 'agent.action') && ev(k,rDelegate, 'agent.action').payload.success === true &&
      taskId && assigned === ac8.tasks[taskId].assigneeId &&
      ev(k,rExecute, 'agent.action') && ev(k,rExecute, 'agent.action').payload.success === true &&
      ac8b.tasks[taskId].status === TASK_STATUS.DONE && ac8b.tasks[taskId].result.success === true,
      { taskId, assigned, status: taskId && ac8b.tasks[taskId] && ac8b.tasks[taskId].status,
        summary: ev(k,rExecute, 'agent.action') && ev(k,rExecute, 'agent.action').payload.summary });
    tick();

    // 9. Goal creation + measurable progress.
    const gRes = h.cmd('agent.command', { agentId: a4, op: 'goal', action: 'create', type: 'build_knowledge', target: 2, priority: 0.7 }, h.sched.agentAuth(a4));
    const goalId = ev(k,gRes, 'agent.goal_created') && ev(k,gRes, 'agent.goal_created').payload.goalId;
    const rAdopt = act(a4, 'goal_adopt');
    const rActKnow = act(a4, 'share_knowledge');
    const rec4 = k.getState().agentCivilization.agents[a4];
    const goal = rec4.goals.find(g => g.id === goalId);
    check('09 goal creation, autonomous goal adoption and measured progress',
      goal && (ev(k,rAdopt, 'agent.action') || ev(k,rActKnow, 'agent.action')) && goal.progress > 0,
      { goalId, progress: goal && goal.progress, goals: rec4.goals.length });
    tick();

    // 10. Memory consolidation, retrieval stats and message read state change.
    const beforeCons = k.getState().agentCivilization.agents[a3].memory.stats.consolidationCount;
    const beforeRetr = k.getState().agentCivilization.agents[a4].memory.stats.retrievalCount;
    const rCons = act(a3, 'memory_consolidate');
    const rRetr = h.cmd('agent.command', { agentId: a4, op: 'memory', action: 'retrieve', terms: 'task' }, h.sched.agentAuth(a4));
    const rRead = h.cmd('agent.command', { agentId: a1, op: 'message', action: 'read', messageId: replyId }, h.sched.agentAuth(a1));
    const rFocus = act(a4, 'skill_focus');
    const rStrategy = act(a2, 'adapt_strategy');
    const ac10 = k.getState().agentCivilization;
    check('10 memory_consolidate + retrieval + read + skill/strategy measured state changes',
      ev(k,rCons, 'agent.action') &&
      ac10.agents[a3].memory.stats.consolidationCount > beforeCons &&
      rRetr.applied.status === 'applied' &&
      ac10.agents[a4].memory.stats.retrievalCount > beforeRetr &&
      rRead.applied.status === 'applied' &&
      ac10.messages[replyId].status === 'read' &&
      rFocus.applied.status === 'applied' && rStrategy.applied.status === 'applied',
      { consolidationCount: ac10.agents[a3].memory.stats.consolidationCount,
        retrievalCount: ac10.agents[a4].memory.stats.retrievalCount,
        messageStatus: ac10.messages[replyId].status,
        focus: ac10.agents[a4].status.focus, strategy: ev(k,rStrategy, 'agent.action') && ev(k,rStrategy, 'agent.action').payload.summary });

    const chain = assertEventChainIntegrity(k);
    check('11 event hash chain and snapshot hashes valid after 10 scenarios', chain.count > 0, chain);

    const out = {
      stage: 4, scenarios,
      pass: scenarios.every(s => s.pass),
      metrics: k.getState().agentCivilization.metrics,
      memory: measureMemory(k.getState().agentCivilization),
      chain,
    };
    out.reportFile = writeReport('stage4-worldagent-scenarios', out);
    return out;
  } finally { k.close(); cleanup(h.dir); }
}

// ---------------------------------------------------------------------------
// STAGE 5 — DevAgents full pipeline + security boundaries
// ---------------------------------------------------------------------------
function catalogFilesHash() {
  const root = path.join(__dirname, '..');
  return hashObject(MODULE_CATALOG.map(m => {
    const p = path.join(root, m.path.replace(/^galaxy-vnext\//, ''));
    return { id: m.id, path: m.path, sha: fs.existsSync(p) ? hashObject(fs.readFileSync(p, 'utf8')) : null };
  }));
}

async function stage5() {
  const h = newHarness({ tag: 's5', seed: 'p41-dev-pipeline', agents: 3, devAgents: 3 });
  const { k, sched, ids, cmd, tryCmd, act, tick } = h;
  const [d1, d2, d3] = ids;
  const checks = [];
  const check = (name, ok, detail) => checks.push({ name, pass: !!ok, detail });
  const sourceHashBefore = catalogFilesHash();

  try {
    // Search/analysis + module research.
    const rAnalyze = act(d1, 'dev_analyze', {}, true);
    const rMod1 = act(d1, 'dev_research_module', { moduleId: 'agents.memory' }, true);
    tick();
    const rMod2 = act(d2, 'dev_research_module', {}, true);
    tick();
    let ac = k.getState().agentCivilization;
    check('01 DevAgents analyze galaxy and research catalog modules',
      ev(k,rAnalyze, 'agent.action') && ev(k,rMod1, 'agent.action') && ev(k,rMod2, 'agent.action') &&
      ac.dev.metrics.analyses >= 1 && ac.dev.modules.length >= 2,
      { analyses: ac.dev.metrics.analyses, modules: ac.dev.modules.map(m => m.id) });

    // Specification.
    const beforeSpecs = Object.keys(ac.dev.specs);
    const rSpec = act(d1, 'dev_create_spec', { moduleId: 'agents.memory', title: 'Improve retrieval determinism' }, true);
    tick();
    ac = k.getState().agentCivilization;
    const specId = newKey(beforeSpecs, ac.dev.specs);
    const spec = ac.dev.specs[specId];
    check('02 specification target and acceptance criteria derived from catalog',
      ev(k,rSpec, 'agent.action') && spec && spec.targetPath === 'galaxy-vnext/agents/memory.js' &&
      spec.acceptanceCriteria.length >= 3,
      { specId, targetPath: spec && spec.targetPath });

    // Proposal + unsafe intent rejection.
    const beforeProps = Object.keys(ac.dev.proposals);
    const rUnsafeIntent = act(d1, 'dev_propose_change', { specId, intent: 'delete_kernel_files' }, true);
    const rProposal = act(d1, 'dev_propose_change', { specId, intent: 'improve_retrieval' }, true);
    tick();
    ac = k.getState().agentCivilization;
    const proposalId = newKey(beforeProps, ac.dev.proposals);
    const proposal = ac.dev.proposals[proposalId];
    check('03 proposal created with hash and appliesSourceWrite=false; unsafe intent rejected',
      rUnsafeIntent.applied.status === 'rejected' && rUnsafeIntent.applied.code === 'schema.invalid' &&
      ev(k,rProposal, 'agent.action') && proposal && proposal.diffHash &&
      proposal.changeRequest.appliesSourceWrite === false,
      { unsafeCode: rUnsafeIntent.applied.code, proposalId, diffHash: proposal && proposal.diffHash });

    // Early confirmation must fail even for operator (requires test + reviews).
    const earlyConfirm = cmd('dev.command', { op: 'confirm', proposalId }, OP_AUTH);
    check('04 confirmation before verification/review rejected',
      earlyConfirm.applied.status === 'rejected' && earlyConfirm.applied.code === 'conflict.invalid_state',
      { code: earlyConfirm.applied.code });

    // Static read-only verification.
    const beforeReports = Object.keys(ac.dev.testReports);
    const rTest = act(d2, 'dev_run_test', { proposalId }, true);
    tick();
    ac = k.getState().agentCivilization;
    const reportId = newKey(beforeReports, ac.dev.testReports);
    const report = ac.dev.testReports[reportId];
    const checkNames = report ? report.checks.map(c => c.name) : [];
    check('05 static read-only verification passes with determinism/security checks',
      ev(k,rTest, 'agent.action') && report && report.ok === true && report.failed === 0 &&
      checkNames.includes('determinism'),
      { ok: report && report.ok, passed: report && report.passed, checks: checkNames });

    // Self-review forbidden; two distinct peer approvals.
    const selfReview = act(d1, 'dev_review', { proposalId }, true);
    const rev2 = act(d2, 'dev_review', { proposalId }, true);
    tick();
    const rev3 = act(d3, 'dev_review', { proposalId }, true);
    tick();
    ac = k.getState().agentCivilization;
    check('06 author cannot self-review; two distinct peers approve',
      selfReview.applied.code === 'auth.forbidden' && ev(k,rev2, 'agent.action') &&
      ev(k,rev3, 'agent.action') && ac.dev.proposals[proposalId].status === 'approved_pending_confirmation',
      { status: ac.dev.proposals[proposalId].status, approvals: ac.dev.proposals[proposalId].approvals });

    // Role boundary: DevAgent cannot confirm via op confirm or forged nested command.
    const devConfirm = cmd('dev.command', { op: 'confirm', proposalId }, sched.agentAuth(d1));
    const forgedConfirm = act(d1, 'dev_confirm', {
      proposalId,
      command: { actor: { role: 'operator', tokenId: 'forged' }, source: { kind: 'api', id: 'forged' } },
    }, true);
    check('07 DevAgent cannot self-confirm or spoof operator role',
      devConfirm.applied.code === 'auth.forbidden' && forgedConfirm.applied.code === 'auth.forbidden',
      { opConfirm: devConfirm.applied.code, devConfirmAction: forgedConfirm.applied.code });

    // Direct WorldState / kernel bypass attempts forbidden.
    const bypass1 = tryCmd('empire.create', { empireId: 'evil', name: 'Evil', civilizationId: 'civ1' }, sched.agentAuth(d1));
    const bypass2 = tryCmd('agent.command', { op: 'scheduler_tick', cursor: 0 }, sched.agentAuth(d1));
    const bypass3 = tryCmd('dev.command', { agentId: d1, op: 'act', action: { type: 'write_source', args: { path: 'kernel/kernel.js' } } }, sched.agentAuth(d1));
    const bypass4 = tryCmd('dev.command', { agentId: d1, op: 'act', action: { type: 'dev_register_tool', args: { check: 'unrestricted_write' } } }, sched.agentAuth(d1));
    check('08 DevAgents cannot bypass kernel security or write source files',
      bypass1.applied.status === 'rejected' && bypass1.applied.code === 'auth.forbidden' &&
      bypass2.applied.code === 'auth.forbidden' &&
      bypass3.applied.status === 'rejected' && bypass3.applied.code === 'schema.invalid' &&
      bypass4.applied.status === 'rejected' && bypass4.applied.code === 'schema.invalid',
      { codes: [bypass1.applied.code, bypass2.applied.code, bypass3.applied.code, bypass4.applied.code] });

    // Authorized operator confirms.
    const confirmed = cmd('dev.command', { op: 'confirm', proposalId }, OP_AUTH);
    ac = k.getState().agentCivilization;
    check('09 only authorized operator confirms approved proposal',
      confirmed.applied.status === 'applied' && ac.dev.proposals[proposalId].status === 'approved' &&
      ac.dev.proposals[proposalId].confirmedBy === 'operator' &&
      ac.dev.proposals[proposalId].changeRequest.appliesSourceWrite === false,
      { confirmedBy: ac.dev.proposals[proposalId].confirmedBy });

    const sourceHashAfter = catalogFilesHash();
    check('10 source catalog files unchanged (no automatic source writes)',
      JSON.stringify(sourceHashBefore) === JSON.stringify(sourceHashAfter),
      { unchanged: true, files: MODULE_CATALOG.length });

    // Multi-DevAgent autonomous collaboration over 6 ticks.
    const metricsBefore = JSON.parse(JSON.stringify(ac.dev.metrics));
    const seqBefore = k.getStorageMeta().lastCommittedEventSeq;
    for (let i = 0; i < 6; i++) {
      await sched.runTick({ maxAgents: 3 });
      tick();
    }
    ac = k.getState().agentCivilization;
    const delta = Object.fromEntries(Object.keys(ac.dev.metrics).map(key => [key, ac.dev.metrics[key] - (metricsBefore[key] || 0)]));
    const devActors = new Set(k.getEvents(0, 5000).filter(e => e.seq > seqBefore && e.type === 'agent.action' && e.payload.agentId).map(e => e.payload.agentId));
    check('11 multiple DevAgents collaborate autonomously with no auto-approved source change',
      ac.dev.metrics.testsRun > metricsBefore.testsRun &&
      devActors.size >= 2 &&
      Object.values(ac.dev.proposals).every(p => p.status !== 'approved' || p.confirmedBy === 'operator'),
      { delta, devActors: [...devActors], proposals: Object.values(ac.dev.proposals).map(p => p.status) });

    const chain = assertEventChainIntegrity(k);
    check('12 event hash chain valid after DevAgents pipeline', chain.count > 0, chain);

    const out = {
      stage: 5, checks,
      pass: checks.every(c => c.pass),
      devMetrics: ac.dev.metrics,
      chain,
    };
    out.reportFile = writeReport('stage5-devagent-pipeline', out);
    return out;
  } finally { k.close(); cleanup(h.dir); }
}

// ---------------------------------------------------------------------------
// STAGE 6 — Memory architecture + restart/restore + continuation
// ---------------------------------------------------------------------------
function captureAgentSnapshot(state) {
  const ac = state.agentCivilization;
  return {
    domainStateHash: computeDomainStateHash(state),
    agents: Object.fromEntries(Object.entries(ac.agents).map(([id, rec]) => [id, {
      identity: rec.identity,
      lifecycle: rec.lifecycle,
      personality: rec.personality,
      goals: rec.goals,
      tasks: rec.tasks,
      skills: rec.skills,
      experience: rec.experience,
      communication: rec.communication,
      memory: rec.memory,
      actionHistory: rec.actionHistory,
      status: { focus: rec.status.focus, energy: rec.status.energy, ticksActive: rec.status.ticksActive, lastDecisionId: rec.status.lastDecisionId },
    }])),
    tasks: ac.tasks,
    messages: ac.messages,
    messageOrder: ac.messageOrder,
    sharedKnowledge: ac.sharedKnowledge,
    groups: ac.groups,
    metrics: ac.metrics,
    dev: ac.dev,
  };
}

async function stage6() {
  const h = newHarness({ tag: 's6', seed: 'p41-restart-memory', agents: 2 });
  const { k, sched, ids, cmd, act, tick } = h;
  const [a1, a2] = ids;
  const checks = [];
  const check = (name, ok, detail) => checks.push({ name, pass: !!ok, detail });

  try {
    const rGoal = cmd('agent.command', { agentId: a1, op: 'goal', action: 'create', type: 'build_knowledge', target: 3, priority: 0.8 }, sched.agentAuth(a1));
    const rKnowledge = cmd('agent.command', { agentId: a1, op: 'memory', action: 'add_knowledge', topic: 'restart:proof', content: 'persisted across restart', confidence: 0.9 }, sched.agentAuth(a1));
    const rPublish = cmd('agent.command', { agentId: a1, op: 'message', action: 'publish_knowledge', topic: 'shared:restart', content: 'world observation', confidence: 0.85 }, sched.agentAuth(a1));
    const rMsg = cmd('agent.command', { agentId: a1, op: 'message', action: 'send', message: { to: a2, body: 'persisted message', subject: 'restart' } }, sched.agentAuth(a1));
    const rTask = cmd('agent.command', { agentId: a1, op: 'task', action: 'delegate', to: a2, task: { kind: 'share_knowledge', title: 'restart check' } }, sched.agentAuth(a1));
    const rGroup = cmd('agent.command', { agentId: a1, op: 'group', action: 'create', group: { name: 'Restart Crew' } }, sched.agentAuth(a1));
    const rAct = act(a1, 'share_knowledge');
    const rLearn = cmd('agent.command', { agentId: a1, op: 'learn' }, sched.agentAuth(a1));
    const rAct2 = act(a1, 'share_knowledge');
    const rLearn2 = cmd('agent.command', { agentId: a1, op: 'learn' }, sched.agentAuth(a1));
    const rRetrieve = cmd('agent.command', { agentId: a1, op: 'memory', action: 'retrieve', terms: 'restart' }, sched.agentAuth(a1));
    const rConsolidate = cmd('agent.command', { agentId: a1, op: 'memory', action: 'consolidate' }, sched.agentAuth(a1));
    tick();
    await sched.runTick({ maxAgents: 2 });
    tick();

    const ac = k.getState().agentCivilization;
    const mem = ac.agents[a1].memory;
    const okApplied = [rGoal, rKnowledge, rPublish, rMsg, rTask, rGroup, rAct, rLearn, rAct2, rLearn2, rRetrieve, rConsolidate]
      .every(r => r.applied.status === 'applied');
    check('01 all memory layers, goals, tasks, messages and knowledge populated',
      okApplied && mem.working.items.length > 0 && mem.episodic.length > 0 && mem.semantic.length > 0 &&
      mem.procedural.length > 0 && mem.knowledge.length > 0 && ac.sharedKnowledge.length > 0,
      { working: mem.working.items.length, episodic: mem.episodic.length, semantic: mem.semantic.length,
        procedural: mem.procedural.length, knowledge: mem.knowledge.length,
        sharedKnowledge: ac.sharedKnowledge.length, goals: ac.agents[a1].goals.length, tasks: ac.tasks.length });

    const before = captureAgentSnapshot(k.getState());
    const chainBefore = assertEventChainIntegrity(k);
    const sizesBefore = { snapshot: (() => { try { return fs.statSync(k.persistence.snapshotPath).size; } catch (_) { return 0; } })(),
      events: (() => { try { return fs.statSync(k.persistence.eventsPath).size; } catch (_) { return 0; } })() };
    k.close();

    const k2 = new SimulationKernel({ dataDir: h.dir }).init({ seed: 'p41-restart-memory', worldId: 'p41-world' });
    try {
      const after = captureAgentSnapshot(k2.getState());
      const chainAfter = assertEventChainIntegrity(k2);
      check('02 identity, personality, lifecycle, memory, goals, tasks, messages, history restored byte-identically',
        canonicalJSON(before.agents) === canonicalJSON(after.agents) &&
        before.domainStateHash === after.domainStateHash &&
        canonicalJSON(before.tasks) === canonicalJSON(after.tasks) &&
        canonicalJSON(before.messageOrder) === canonicalJSON(after.messageOrder) &&
        canonicalJSON(before.sharedKnowledge) === canonicalJSON(after.sharedKnowledge) &&
        before.metrics.cycles === after.metrics.cycles,
        { domainStateHash: before.domainStateHash, identicalAgents: canonicalJSON(before.agents) === canonicalJSON(after.agents),
          eventsBefore: chainBefore.count, eventsAfter: chainAfter.count });

      const sched2 = new AgentScheduler(k2);
      const lastSeqBefore = chainAfter.lastSeq;
      await sched2.runTick({ maxAgents: 2 });
      const t = k2.tick(SYS_AUTH);
      const chainContinued = assertEventChainIntegrity(k2);
      check('03 after restore, agents continue acting and hash chain extends cleanly',
        t.applied.status === 'applied' && chainContinued.lastSeq > lastSeqBefore &&
        chainContinued.count > chainAfter.count &&
        computeDomainStateHash(k2.getState()) !== before.domainStateHash,
        { lastSeqBefore, lastSeqAfter: chainContinued.lastSeq, events: chainContinued.count });

      const sup = new Supervisor({
        dataDir: h.dir, serveHttp: false, backupOnStart: false, backupOnStop: false,
        handleSignals: false, autoTick: false, agentAutoRun: false, watchdogIntervalMs: 60000,
      });
      await sup.start();
      const hashSup = computeDomainStateHash(sup.kernel.getState());
      await sup.stop();
      await sup.start();
      const hashSup2 = computeDomainStateHash(sup.kernel.getState());
      await sup.stop();
      check('04 Supervisor stop/start preserves restored state', hashSup === hashSup2, { hash: hashSup });
      assertEventChainIntegrity(k2);
      const out = {
        stage: 6, checks, pass: checks.every(c => c.pass),
        before: { hash: before.domainStateHash, sizesBefore, chain: chainBefore },
        after: { chainContinued },
      };
      out.reportFile = writeReport('stage6-memory-persistence', out);
      return out;
    } finally { k2.close(); }
  } finally {
    try { k.close(); } catch (_) {}
    cleanup(h.dir);
  }
}

// ---------------------------------------------------------------------------
// STAGE 7 — Determinism (two independent runs, canonical byte equality)
// ---------------------------------------------------------------------------
async function deterministicRun(tag) {
  const h = newHarness({ tag, cmdPrefix: 's7', seed: 'p41-determinism', agents: 3, devAgents: 1, empires: 2 });
  const { k, sched, ids, cmd, act, tick } = h;
  try {
    const [a1, a2, a3] = ids;
    cmd('agent.command', { agentId: a1, op: 'goal', action: 'create', type: 'build_knowledge', target: 2 }, sched.agentAuth(a1));
    cmd('agent.command', { agentId: a1, op: 'message', action: 'send', message: { to: a2, body: 'determinism', subject: 'd' } }, sched.agentAuth(a1));
    act(a1, 'trade');
    tick();
    act(a2, 'research');
    act(a3, 'share_knowledge');
    tick();
    cmd('dev.command', { agentId: a1, op: 'act', action: { type: 'dev_research_module', args: { moduleId: 'agents.memory' } } }, sched.agentAuth(a1));
    tick();
    for (let i = 0; i < 4; i++) {
      await sched.runTick({ maxAgents: 3 });
      tick();
    }
    const events = k.persistence.loadEvents().events;
    return {
      domainCanonical: canonicalJSON(k.getState()),
      domainHash: computeDomainStateHash(k.getState()),
      storageMetaCanonical: canonicalJSON(k.getStorageMeta()),
      storageMetaHash: computeStorageMetaHash(k.getStorageMeta()),
      commitHash: computeCommitHash(computeDomainStateHash(k.getState()), computeStorageMetaHash(k.getStorageMeta())),
      eventsCanonical: canonicalJSON(events),
      eventHashes: events.map(e => e.eventCanonicalHash),
      snapshotDomainHash: k.persistence.loadSnapshot().domainStateHash,
      savedAtWallMs: k.persistence.loadSnapshot().savedAtWallMs,
      eventCount: events.length,
    };
  } finally { k.close(); cleanup(h.dir); }
}

async function stage7() {
  const runA = await deterministicRun('s7a');
  const runB = await deterministicRun('s7b');
  const checks = {
    canonicalDomainStateByteIdentical: runA.domainCanonical === runB.domainCanonical,
    domainStateHashIdentical: runA.domainHash === runB.domainHash,
    canonicalStorageMetaByteIdentical: runA.storageMetaCanonical === runB.storageMetaCanonical,
    storageMetaHashIdentical: runA.storageMetaHash === runB.storageMetaHash,
    commitHashIdentical: runA.commitHash === runB.commitHash,
    canonicalEventLogByteIdentical: runA.eventsCanonical === runB.eventsCanonical,
    eventHashesIdentical: JSON.stringify(runA.eventHashes) === JSON.stringify(runB.eventHashes),
    snapshotDomainHashIdentical: runA.snapshotDomainHash === runB.snapshotDomainHash,
  };
  const dirs = ['agents', 'commands', 'domain', 'events', 'rng', 'kernel'];
  const hits = [];
  for (const d of dirs) {
    for (const f of fs.readdirSync(path.join(__dirname, d))) {
      if (!f.endsWith('.js')) continue;
      const src = fs.readFileSync(path.join(__dirname, d, f), 'utf8');
      src.split('\n').forEach((line, idx) => {
        if (/\bMath\.random\s*\(|\bDate\.now\s*\(/.test(line) && !/^\s*\*/.test(line)) {
          hits.push({ file: `${d}/${f}`, line: idx + 1, text: line.trim() });
        }
      });
    }
  }
  const stateImpure = hits.filter(h => !(h.file === 'kernel/kernel.js' && /buildSnapshotObject/.test(h.text)));
  checks.noImpureDeterministicStateCalls = stateImpure.length === 0;

  const out = {
    stage: 7, checks, pass: Object.values(checks).every(Boolean),
    runA: { ...runA, domainCanonical: `${runA.domainCanonical.length} bytes`, eventsCanonical: `${runA.eventsCanonical.length} bytes`, storageMetaCanonical: `${runA.storageMetaCanonical.length} bytes` },
    runB: { ...runB, domainCanonical: `${runB.domainCanonical.length} bytes`, eventsCanonical: `${runB.eventsCanonical.length} bytes`, storageMetaCanonical: `${runB.storageMetaCanonical.length} bytes` },
    purityHits: hits,
    stateImpureHits: stateImpure,
    note: 'savedAtWallMs is runtime persistence metadata excluded from domain state/hash by contract',
  };
  out.reportFile = writeReport('stage7-determinism', out);
  return out;
}

module.exports = { stage4, stage5, stage6, stage7 };

if (require.main === module) {
  const which = process.argv[2] || 'all';
  (async () => {
    const res = {};
    for (const s of ['stage4', 'stage5', 'stage6', 'stage7']) {
      if (which === 'all' || which === s) res[s] = await module.exports[s]();
    }
    for (const [k, v] of Object.entries(res)) console.log(k, 'PASS=', v.pass, 'detail=', JSON.stringify(v.scenarios || v.checks || {}).slice(0, 2000));
  })().catch(e => { console.error(e); process.exitCode = 1; });
}

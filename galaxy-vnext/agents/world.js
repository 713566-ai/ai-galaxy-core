'use strict';

const { err } = require('../kernel/errors');
const { CAPS, LIFECYCLE_STATE, RNG_STREAM } = require('./constants');
const { boundedPush, deterministicId, shortId, shortText } = require('./state');
const { createIdentity } = require('./identity');
const { activeGoals, createGoal, applyMeasuredProgress, ensureAutonomousGoal } = require('./goals');
const { openTasksFor, startTask, finishTask, getTask, pruneTerminalTasks } = require('./tasks');
const { addWorking, addKnowledge, consolidateMemory, retrieveMemory } = require('./memory');
const { sendMessage, deliverPending, publishSharedKnowledge, delegateTask } = require('./communication');
const { temperament } = require('./personality');
const {
  findCooperationPartners, proposeCooperation, respondCooperationProposal,
  assignTeamRoles, initTeamMetadata, evaluateCompatibility,
} = require('./cooperation');
const {
  upgradeGroupToOrganization, contributeToOrganization, contributeResourcesToOrganization,
  proposeOrgDecision, voteOrgDecision, runOrganizationCycle,
} = require('./organizations');

const GROUP_KINDS = Object.freeze(['team', 'guild', 'organization']);

function pruneDissolvedGroups(ac) {
  if (!ac || !ac.groups) return 0;
  let removed = 0;
  for (const [gid, g] of Object.entries(ac.groups)) {
    if (!g || g.status === 'dissolved' || !Array.isArray(g.members) || g.members.length === 0) {
      delete ac.groups[gid];
      for (const rec of Object.values(ac.agents || {})) {
        if (Array.isArray(rec.groupIds)) {
          rec.groupIds = rec.groupIds.filter(id => id !== gid);
        }
      }
      removed += 1;
    }
  }
  return removed;
}

function createGroup(ac, input, tick) {
  const leaderId = shortId(input.leaderId, 'leaderId');
  const leader = ac.agents[leaderId];
  if (!leader || leader.lifecycle.state !== LIFECYCLE_STATE.ACTIVE) throw err('schema.invalid', 'group leader must be active');
  pruneDissolvedGroups(ac);
  if (Object.keys(ac.groups).length >= CAPS.GROUPS) throw err('limit.exceeded', 'groups limit');
  const kind = shortText(String(input.kind || 'team'), 'group.kind', 24);
  if (!GROUP_KINDS.includes(kind)) throw err('schema.invalid', 'invalid group kind');
  let id = input.id || deterministicId('grp', leaderId, kind, tick, Object.keys(ac.groups).length);
  if (!input.id) {
    let seq = Object.keys(ac.groups).length + 1;
    while (ac.groups[id]) {
      id = deterministicId('grp', leaderId, kind, tick, seq++);
    }
  }
  const group = {
    id,
    name: shortText(String(input.name || `${kind}-${leaderId}`), 'group.name', 80),
    kind,
    leaderId,
    members: [leaderId],
    roles: { [leaderId]: 'leader' },
    charter: shortText(String(input.charter || `Cooperate on ${kind} objectives`), 'group.charter', CAPS.MAX_TEXT_LEN),
    status: 'active',
    createdTick: tick,
    lastUpdatedTick: tick,
  };
  ac.groups[id] = group;
  leader.groupIds = Array.from(new Set([...(leader.groupIds || []), id])).slice(0, 8);
  return group;
}

function joinGroup(ac, groupIdRaw, agentId, tick) {
  const groupId = shortId(groupIdRaw, 'groupId');
  const group = ac.groups[groupId];
  if (!group || group.status !== 'active') throw err('schema.invalid', 'group not found');
  const rec = ac.agents[agentId];
  if (!rec || rec.lifecycle.state !== LIFECYCLE_STATE.ACTIVE) throw err('schema.invalid', 'agent must be active');
  if (group.members.includes(agentId)) return group;
  if (group.members.length >= CAPS.AGENT_COUNT) throw err('limit.exceeded', 'group full');
  if (!group.members.includes(agentId)) {
    group.members.push(agentId);
    group.roles[agentId] = inputRole(rec);
    group.lastUpdatedTick = tick;
    rec.groupIds = Array.from(new Set([...(rec.groupIds || []), groupId])).slice(0, 8);
    assignTeamRoles(ac, null, group, tick);
  }
  return group;
}

function inputRole(rec) {
  return rec.status.focus || 'member';
}

function leaveGroup(ac, groupIdRaw, agentId, tick) {
  const groupId = shortId(groupIdRaw, 'groupId');
  const group = ac.groups[groupId];
  if (!group) throw err('schema.invalid', 'group not found');
  group.members = group.members.filter(id => id !== agentId);
  delete group.roles[agentId];
  if (group.leaderId === agentId) group.leaderId = group.members[0] || null;
  if (group.leaderId) group.roles[group.leaderId] = 'leader';
  if (!group.members.length) {
    group.status = 'dissolved';
    delete ac.groups[groupId];
  } else {
    assignTeamRoles(ac, null, group, tick);
  }
  group.lastUpdatedTick = tick;
  const rec = ac.agents[agentId];
  if (rec) rec.groupIds = (rec.groupIds || []).filter(id => id !== groupId);
  return group;
}

function computeWorldSignals(state, record) {
  const empire = record.identity.empireId ? state.empires[record.identity.empireId] : null;
  const otherEmpires = Object.values(state.empires).filter(e => e.id !== record.identity.empireId);
  const relations = Object.values(state.relations).filter(r => r.a === record.identity.empireId || r.b === record.identity.empireId);
  return {
    tick: state.meta.tick,
    entropy: state.world.entropy || 0,
    stability: state.world.stability || 0.8,
    worldTechLevel: state.world.techLevel || 0,
    treasury: empire ? empire.treasury : 0,
    resources: empire ? empire.resources : 0,
    empireStability: empire ? empire.stability : 0,
    empireTechLevel: empire ? empire.techLevel : 0,
    policy: empire ? empire.policy : 'neutral',
    otherEmpires: otherEmpires.length,
    maxTrust: relations.length ? Math.max(...relations.map(r => r.trust)) : 0.5,
    maxHostility: relations.length ? Math.max(...relations.map(r => r.hostility)) : 0,
  };
}

function adaptationWeights(state, record) {
  const s = computeWorldSignals(state, record);
  const p = record.personality;
  return {
    economy: (s.treasury < 40 ? 0.5 : 0) + p.diligence * 0.4 + (s.policy === 'expansionist' ? 0.2 : 0),
    research: (s.worldTechLevel <= s.empireTechLevel ? 0.3 : 0) + p.curiosity * 0.5,
    social: p.sociability * 0.6 + (s.stability < 0.6 ? 0.25 : 0),
    cooperation: p.cooperation * 0.6 + (s.maxTrust > 0.6 ? 0.2 : 0),
    competition: (1 - p.cooperation) * 0.4 + s.maxHostility * 0.4 + (s.resources < 30 ? 0.2 : 0),
    reflection: p.adaptability * 0.4 + (s.entropy > 0.5 ? 0.25 : 0),
    risk: p.risk * 0.3,
  };
}

function choosePeer(ac, record, rng, preferCooperation = true) {
  const peers = Object.values(ac.agents)
    .filter(a => a.id !== record.id && a.lifecycle.state === LIFECYCLE_STATE.ACTIVE)
    .sort((a, b) => a.id.localeCompare(b.id));
  if (!peers.length) return null;
  const sameGroup = new Set((record.groupIds || []).flatMap(gid => (ac.groups[gid] && ac.groups[gid].members) || []));
  const scored = peers.map(p => {
    const sharedGroups = (p.groupIds || []).filter(g => (record.groupIds || []).includes(g)).length;
    const sameEmpire = p.identity.empireId === record.identity.empireId ? 1 : 0;
    const score = (preferCooperation ? 1 : -1) * (sharedGroups * 0.4 + sameEmpire * 0.2)
      + (sameGroup.has(p.id) ? 0.3 : 0)
      + (p.status.focus === record.status.focus ? 0.15 : 0)
      + rng.nextFloat(RNG_STREAM) * 0.05;
    return { id: p.id, score };
  }).sort((a, b) => (b.score - a.score) || a.id.localeCompare(b.id));
  return ac.agents[scored[0].id];
}

function ensureGroup(ac, record, tick) {
  const groups = (record.groupIds || [])
    .map(id => ac.groups[id])
    .filter(g => g && g.status === 'active' && g.members.includes(record.id));
  if (groups.length) return groups[0];
  pruneDissolvedGroups(ac);
  if (Object.keys(ac.groups).length >= CAPS.GROUPS) return null;
  return createGroup(ac, {
    leaderId: record.id,
    kind: record.identity.kind === 'dev' ? 'guild' : 'team',
    name: `${record.status.focus || 'general'}-${record.id.slice(-6)}`,
  }, tick);
}

function executeAction(state, ac, record, action, tick, rng, bridge, emit) {
  const type = shortText(String(action.type), 'action.type', 48);
  const args = action.args && typeof action.args === 'object' ? action.args : {};
  const before = {
    treasury: record.identity.empireId && state.empires[record.identity.empireId] ? state.empires[record.identity.empireId].treasury : 0,
    techLevel: record.identity.empireId && state.empires[record.identity.empireId] ? state.empires[record.identity.empireId].techLevel : 0,
  };

  const result = (success, measuredDelta, summary, extra = {}) => ({
    type, success, measuredDelta: Number.isFinite(measuredDelta) ? Math.round(measuredDelta * 1000) / 1000 : 0,
    summary: String(summary).slice(0, CAPS.MAX_TEXT_LEN), ...extra,
  });

  switch (type) {
    case 'goal_adopt': {
      const goal = ensureAutonomousGoal(record, ac, tick, rng);
      return goal ? result(true, 1, `adopted goal ${goal.type}`, { goalId: goal.id, goalType: goal.type }) : result(false, 0, 'no new goal adopted');
    }
    case 'send_message': {
      const peer = args.to ? ac.agents[args.to] : choosePeer(ac, record, rng, true);
      if (!peer) return result(false, 0, 'no peer available');
      const empire = state.empires[record.identity.empireId];
      const body = `tick=${tick};focus=${record.status.focus || 'general'};treasury=${empire ? empire.treasury : 0};tech=${empire ? empire.techLevel : 0}`;
      const msg = sendMessage(state, ac, {
        from: record.id, to: peer.id, kind: 'info', subject: `status-${tick}`, body,
        priority: args.priority || 'normal', causationId: args.causationId || null,
        hopCount: args.hopCount || 0,
      }, tick);
      const ok = msg.status === 'delivered';
      if (ok) applyMeasuredProgress(record, 'messages_sent', 1, tick);
      return result(ok, ok ? 1 : 0, `message ${msg.status} -> ${peer.id}`, { messageId: msg.id, recipientId: peer.id });
    }
    case 'reply_message': {
      const inbox = record.communication.inbox
        .map(id => ac.messages[id])
        .filter(m => m && (m.status === 'delivered' || m.status === 'read'))
        .sort((a, b) => (a.createdTick - b.createdTick) || a.id.localeCompare(b.id));
      if (!inbox.length) return result(false, 0, 'no messages to answer');
      const msg = inbox[0];
      const reply = sendMessage(state, ac, {
        from: record.id, to: msg.from, kind: 'reply', subject: `re:${msg.subject}`,
        body: `ack:${msg.id.slice(-8)};focus=${record.status.focus || 'general'}`,
        priority: msg.priority, causationId: msg.id, hopCount: (msg.hopCount || 0) + 1,
      }, tick);
      return result(reply.status === 'delivered', reply.status === 'delivered' ? 1 : 0, `reply ${reply.status}`, { messageId: reply.id });
    }
    case 'share_knowledge': {
      const topic = `observation.${record.status.focus || 'general'}`;
      const focusKey = record.status.focus || 'general';
      const focusSkill = record.skills && Object.prototype.hasOwnProperty.call(record.skills, focusKey)
        ? record.skills[focusKey]
        : null;
      const focusLevel = focusSkill && Number.isFinite(focusSkill.level) ? focusSkill.level : 0;
      const item = publishSharedKnowledge(ac, {
        from: record.id, topic,
        content: `t=${tick} entropy=${Math.round((state.world.entropy || 0) * 100)} tech=${before.techLevel}`,
        confidence: Math.min(0.95, 0.6 + focusLevel * 0.05),
      }, tick);
      const knowledge = addKnowledge(record, { topic: item.topic, content: item.content, confidence: item.confidence }, tick);
      const progress = applyMeasuredProgress(record, 'knowledge_count', 1, tick);
      return result(true, item.uses === 1 ? 1 : 0, `shared knowledge ${knowledge.topic}`, { knowledgeId: item.id, goals: progress.length });
    }
    case 'group_form': {
      const group = ensureGroup(ac, record, tick);
      if (!group) return result(false, 0, 'cannot create group');
      const gGoal = activeGoals(record)[0];
      initTeamMetadata(ac, state, group, (args && args.goalType) || (gGoal ? gGoal.type : 'cooperate_with_peers'), tick);
      const created = group.createdTick === tick;
      applyMeasuredProgress(record, 'group_members', 1, tick);
      return result(created, created ? 1 : 0, `group ${group.id} (${group.kind})`, { groupId: group.id });
    }
    case 'group_join': {
      const candidates = Object.values(ac.groups).filter(g => g.status === 'active' && !g.members.includes(record.id))
        .sort((a, b) => (b.members.length - a.members.length) || a.id.localeCompare(b.id));
      if (!candidates.length) return result(false, 0, 'no group to join');
      const group = joinGroup(ac, candidates[0].id, record.id, tick);
      const delta = group.members.length;
      applyMeasuredProgress(record, 'group_members', 1, tick);
      return result(true, delta, `joined ${group.id}`, { groupId: group.id });
    }
    case 'group_leave': {
      const gid = (args && args.groupId) || (record.groupIds && record.groupIds[0]);
      if (!gid || !ac.groups[gid]) return result(false, 0, 'not in group');
      leaveGroup(ac, gid, record.id, tick);
      return result(true, 1, `left ${gid}`, { groupId: gid });
    }
    case 'org_form': {
      const gid = (args && args.groupId) || (record.groupIds && record.groupIds[0]);
      if (!gid || !ac.groups[gid]) return result(false, 0, 'no group to upgrade');
      const spec = (args && args.specialization) || (record.identity.kind === 'dev' ? 'engineering' : 'trade');
      const org = upgradeGroupToOrganization(ac, state, gid, record.id, { specialization: spec, name: args && args.name }, tick);
      return result(true, 1, `formed organization ${org.id} (${org.org.specialization})`, { orgId: org.id, specialization: org.org.specialization });
    }
    case 'org_contribute': {
      const gid = (args && args.orgId) || (record.groupIds && record.groupIds.find(id => ac.groups[id] && ac.groups[id].kind === 'organization'));
      if (!gid) return result(false, 0, 'not in an organization');
      const resourceAmount = args && Number(args.resourceAmount);
      if (Number.isFinite(resourceAmount) && resourceAmount > 0) {
        const out = contributeResourcesToOrganization(ac, state, gid, record.id, resourceAmount, tick);
        return result(true, resourceAmount, `contributed ${resourceAmount} resources to ${gid}`, { orgId: gid, resources: out.resources });
      }
      const amount = (args && args.amount) || 10;
      const out = contributeToOrganization(ac, state, gid, record.id, amount, tick);
      return result(true, amount, `contributed ${amount} to ${gid}`, { orgId: gid, treasury: out.treasury });
    }
    case 'org_vote': {
      const gid = (args && args.orgId) || (record.groupIds && record.groupIds.find(id => ac.groups[id] && ac.groups[id].kind === 'organization'));
      if (!gid || !ac.groups[gid] || !ac.groups[gid].org) return result(false, 0, 'not in an organization');
      const votes = ac.groups[gid].org.governance.votes || {};
      const open = Object.values(votes).find(v => v.status === 'open' && !v.ballots[record.id]);
      if (open) {
        const res = voteOrgDecision(ac, state, gid, open.id, record.id, args && args.support !== undefined ? !!args.support : true, tick);
        return result(true, 1, `voted on ${open.id} (${res.status})`, { voteId: open.id, status: res.status });
      }
      const prop = proposeOrgDecision(ac, gid, record.id, { kind: (args && args.kind) || 'resolve_conflict', payload: args && args.payload }, tick);
      return result(true, 1, `proposed org decision ${prop.id}`, { voteId: prop.id, status: prop.status });
    }
    case 'org_cycle': {
      const gid = (args && args.orgId) || (record.groupIds && record.groupIds.find(id => ac.groups[id] && ac.groups[id].kind === 'organization'));
      if (!gid || !ac.groups[gid] || !ac.groups[gid].org) return result(false, 0, 'not in an organization');
      const out = runOrganizationCycle(ac, state, gid, tick);
      return result(out.action !== 'idle' && out.action !== 'already_ran', out.action !== 'idle' ? 1 : 0, `org cycle: ${out.action}`, out);
    }
    case 'coop_propose': {
      const partners = findCooperationPartners(state, ac, record, args && args.goalType, 3);
      const targetId = (args && args.toId) || (partners[0] && partners[0].agentId);
      if (!targetId) return result(false, 0, 'no compatible partner');
      const prop = proposeCooperation(state, ac, record.id, targetId, args || {}, tick);
      return result(true, 1, `proposed cooperation to ${targetId}`, { proposalId: prop.id, toId: targetId });
    }
    case 'coop_respond': {
      const store = ac.cooperationProposals || {};
      const pending = Object.values(store)
        .filter(p => p && p.toId === record.id && p.status === 'pending')
        .sort((a, b) => (b.compatibility - a.compatibility) || a.id.localeCompare(b.id));
      const prop = (args && args.proposalId) ? store[args.proposalId] : pending[0];
      if (!prop || prop.toId !== record.id || prop.status !== 'pending') return result(false, 0, 'no pending cooperation proposal');
      const accept = args && args.accept !== undefined
        ? !!args.accept
        : evaluateCompatibility(state, ac, record, ac.agents[prop.fromId]) >= 0.45;
      const out = respondCooperationProposal(state, ac, prop.id, record.id, accept, tick, createGroup, joinGroup);
      if (accept) applyMeasuredProgress(record, 'group_members', 1, tick);
      return result(true, accept ? 1 : 0, `${accept ? 'accepted' : 'rejected'} cooperation ${prop.id}`, {
        proposalId: prop.id, accepted: accept, groupId: out.group ? out.group.id : null,
      });
    }
    case 'task_delegate': {
      const peer = choosePeer(ac, record, rng, true);
      if (!peer) return result(false, 0, 'no peer for delegation');
      const goal = activeGoals(record)[0];
      const { task, message } = delegateTask(ac, {
        from: record.id, to: peer.id, kind: 'share_knowledge',
        title: `share world status with ${peer.id}`,
        goalId: goal ? goal.id : null,
      }, tick);
      return result(message.status === 'delivered', message.status === 'delivered' ? 1 : 0, `delegated ${task.id}`, { taskId: task.id, messageId: message.id });
    }
    case 'task_execute': {
      const tasks = openTasksFor(ac, record.id);
      if (!tasks.length) return result(false, 0, 'no assigned tasks');
      const task = startTask(ac, tasks[0].id, tick);
      let ok = false;
      let delta = 0;
      let summary = 'task executed';
      if (task.kind === 'share_knowledge') {
        const item = publishSharedKnowledge(ac, { from: record.id, topic: `task.${task.id}`, content: `completed by ${record.id} at tick ${tick}`, confidence: 0.8 }, tick);
        ok = item.uses === 1; delta = ok ? 1 : 0;
        summary = 'published task knowledge';
      } else if (task.kind === 'gather_resources' || task.kind === 'trade_execution') {
        const r = executeAction(state, ac, record, { type: 'trade', args: {} }, tick, rng, bridge, emit);
        ok = r.success; delta = r.measuredDelta; summary = r.summary;
      } else if (task.kind === 'group_coordination') {
        const group = ensureGroup(ac, record, tick);
        const msg = group ? sendMessage(state, ac, {
          from: record.id, groupId: group.id, kind: 'request',
          subject: `coord-${tick}`, body: `coordinate on ${task.title}`, priority: 'normal',
        }, tick) : null;
        ok = !!msg && (Array.isArray(msg.delivered) ? msg.delivered.length > 0 : msg.status === 'delivered');
        delta = ok ? 1 : 0;
        summary = 'group coordination message';
      } else if (task.kind === 'research_module') {
        const r = executeAction(state, ac, record, { type: 'research', args: {} }, tick, rng, bridge, emit);
        ok = r.success; delta = r.measuredDelta; summary = r.summary;
      } else {
        ok = true; delta = 1; summary = 'task acknowledged';
      }
      finishTask(ac, task.id, tick, { success: ok, measuredDelta: delta, summary });
      return result(ok, delta, `${task.id}: ${summary}`, { taskId: task.id });
    }
    case 'trade': {
      const others = Object.values(state.empires)
        .filter(e => e.id !== record.identity.empireId)
        .sort((a, b) => a.id.localeCompare(b.id));
      if (!others.length || !record.identity.empireId) return result(false, 0, 'no trade partner empire');
      const target = others[rng.nextInt(RNG_STREAM, 0, others.length - 1)];
      const own = state.empires[record.identity.empireId];
      const affordable = Math.max(1, Math.min(20, Math.floor((own.treasury - 10) / 4), Math.floor(target.treasury / 2)));
      if (affordable < 1) return result(false, 0, 'insufficient treasury for trade');
      const amount = rng.nextInt(RNG_STREAM, 1, affordable);
      const sub = { type: 'economy.trade', payload: { fromEmpireId: own.id, toEmpireId: target.id, amount } };
      bridge.validateDomainCommand(sub, state, {});
      bridge.applyDomainCommand(sub, state, emit);
      const delta = Math.max(0, state.empires[own.id].treasury - before.treasury);
      applyMeasuredProgress(record, 'treasury_delta', Math.max(1, amount * 0.1), tick);
      return result(true, Math.max(amount, delta), `traded ${amount} with ${target.id}`, { amount, toEmpireId: target.id });
    }
    case 'research': {
      if (!record.identity.empireId || !state.empires[record.identity.empireId]) return result(false, 0, 'no empire for research');
      const own = state.empires[record.identity.empireId];
      if (own.treasury < 10) return result(false, 0, 'insufficient treasury for research');
      const techId = `tech_${record.status.focus || 'general'}`;
      const sub = { type: 'tech.research', payload: { empireId: own.id, techId } };
      bridge.validateDomainCommand(sub, state, {});
      bridge.applyDomainCommand(sub, state, emit);
      const delta = state.empires[own.id].techLevel - before.techLevel;
      applyMeasuredProgress(record, 'tech_delta', delta, tick);
      return result(delta > 0, delta, `researched ${techId}`, { techId, techLevel: state.empires[own.id].techLevel });
    }
    case 'memory_consolidate': {
      const beforeCount = record.memory.working.items.length;
      const summary = consolidateMemory(record, ac, tick);
      const delta = summary.consolidatedFacts;
      return result(delta > 0, delta, `consolidated ${delta} facts (working ${beforeCount}->${summary.after.working})`);
    }
    case 'skill_focus': {
      const skills = Object.entries(record.skills).sort((a, b) => (b[1].level - a[1].level) || (b[1].xp - a[1].xp) || a[0].localeCompare(b[0]));
      const top = skills[0];
      if (!top || top[1].level < 2) return result(false, 0, 'no measured specialization yet');
      const changed = record.status.focus !== top[0];
      record.status.focus = top[0];
      return result(changed || top[1].level >= 2, top[1].level - 1, `focus=${top[0]} level=${top[1].level}`);
    }
    case 'adapt_strategy': {
      const exp = record.experience;
      const histories = record.actionHistory;
      const rates = ['strategy_cooperative', 'strategy_competitive', 'strategy_specialist', 'strategy_explorer', 'strategy_baseline']
        .map(s => {
          const samples = histories.filter(h => h.strategyId === s);
          return { id: s, rate: samples.length >= 3 ? samples.filter(h => h.success).length / samples.length : 0, count: samples.length };
        })
        .filter(x => x.count >= 3)
        .sort((a, b) => (b.rate - a.rate) || a.id.localeCompare(b.id));
      if (!rates.length) return result(false, 0, 'not enough measured samples for strategy change');
      const best = rates[0];
      if (best.id === exp.strategyId) return result(false, 0, 'strategy already optimal');
      const beforeRate = histories.filter(h => h.strategyId === exp.strategyId).filter(h => h.success).length
        / Math.max(1, histories.filter(h => h.strategyId === exp.strategyId).length);
      const improvement = Math.round((best.rate - beforeRate) * 1000) / 1000;
      if (improvement < 0.1) return result(false, 0, 'improvement below threshold');
      const previous = exp.strategyId;
      exp.strategyId = best.id;
      exp.strategyHistory.push({ tick, from: previous, to: best.id, reason: 'measured', measuredSuccessRate: best.rate });
      while (exp.strategyHistory.length > CAPS.STRATEGY_HISTORY) exp.strategyHistory.shift();
      return result(true, improvement, `strategy -> ${best.id} (+${improvement})`, { strategyId: best.id });
    }
    default:
      throw err('schema.invalid', `unsupported world action: ${type}`);
  }
}

function onWorldTick(ac, tick) {
  deliverPending(ac, tick);
  pruneTerminalTasks(ac, CAPS.TASKS);
  pruneDissolvedGroups(ac);
  for (const rec of Object.values(ac.agents)) {
    if (rec.lifecycle.state === LIFECYCLE_STATE.ACTIVE) {
      rec.status.energy = Math.min(1, Math.round((rec.status.energy + 0.25) * 100) / 100);
    }
  }
}

module.exports = {
  GROUP_KINDS, createGroup, joinGroup, leaveGroup, pruneDissolvedGroups,
  computeWorldSignals, adaptationWeights, choosePeer, ensureGroup,
  executeAction, onWorldTick,
};

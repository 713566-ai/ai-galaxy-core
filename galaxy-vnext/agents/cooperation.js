'use strict';

const { err } = require('../kernel/errors');
const { CAPS, LIFECYCLE_STATE, GOAL_STATUS } = require('./constants');
const { deterministicId, shortId, shortText, clamp01 } = require('./state');
const { GOAL_DEFINITIONS, activeGoals } = require('./goals');
const { createTask, openTasksFor } = require('./tasks');
const { sendMessage } = require('./communication');

const MAX_ACTIVE_PROPOSALS_PER_AGENT = 4;
const PROPOSAL_TTL_TICKS = 6;
const PROPOSAL_COOLDOWN_TICKS = 3;
const TEAM_INACTIVE_TTL_TICKS = 10;
const TEAM_ROLES = Object.freeze(['leader', 'coordinator', 'researcher', 'executor', 'specialist']);

function _ensureProposalStore(ac) {
  if (!ac.cooperationProposals || typeof ac.cooperationProposals !== 'object') {
    ac.cooperationProposals = {};
  }
  return ac.cooperationProposals;
}

function pruneCooperationProposals(ac, tick) {
  const store = _ensureProposalStore(ac);
  const maxStore = CAPS.GROUPS * 4;
  for (const [id, p] of Object.entries(store)) {
    if (!p) { delete store[id]; continue; }
    if (p.status === 'pending' && (tick - p.createdTick) > PROPOSAL_TTL_TICKS) {
      p.status = 'expired';
      p.updatedTick = tick;
    }
  }
  const ids = Object.keys(store);
  if (ids.length <= maxStore) return 0;
  const terminal = ids
    .map(id => store[id])
    .filter(p => p.status !== 'pending')
    .sort((a, b) => (a.updatedTick - b.updatedTick) || a.id.localeCompare(b.id));
  let removed = 0;
  for (const p of terminal) {
    if (Object.keys(store).length <= maxStore) break;
    delete store[p.id];
    removed += 1;
  }
  return removed;
}

function evaluateCompatibility(state, ac, agentA, agentB) {
  if (!agentA || !agentB || agentA.id === agentB.id) return 0;
  if (agentA.lifecycle.state !== LIFECYCLE_STATE.ACTIVE || agentB.lifecycle.state !== LIFECYCLE_STATE.ACTIVE) return 0;

  const pa = agentA.personality || {};
  const pb = agentB.personality || {};
  let score = 0.3 + ((pa.cooperation || 0.5) + (pb.cooperation || 0.5)) * 0.15
    + ((pa.sociability || 0.5) + (pb.sociability || 0.5)) * 0.08;

  if (agentA.identity.empireId && agentA.identity.empireId === agentB.identity.empireId) {
    score += 0.15;
  } else if (state && state.relations && agentA.identity.empireId && agentB.identity.empireId) {
    const key = [agentA.identity.empireId, agentB.identity.empireId].sort().join('|');
    const rel = state.relations[key];
    if (rel) score += (rel.trust - rel.hostility) * 0.2;
  }

  // Complementary specialization bonus
  const focusA = agentA.status && agentA.status.focus;
  const focusB = agentB.status && agentB.status.focus;
  if (focusA && focusB && focusA !== focusB) score += 0.1;

  // Shared active goal type bonus
  const goalsA = new Set(activeGoals(agentA).map(g => g.type));
  if (activeGoals(agentB).some(g => goalsA.has(g.type))) score += 0.1;

  return Math.round(clamp01(score) * 1000) / 1000;
}

function _hasRecentOrPendingProposal(ac, fromId, toId, tick) {
  const store = _ensureProposalStore(ac);
  for (const p of Object.values(store)) {
    if (!p) continue;
    const samePair = (p.fromId === fromId && p.toId === toId) || (p.fromId === toId && p.toId === fromId);
    if (!samePair) continue;
    if (p.status === 'pending') return true;
    if ((p.status === 'rejected' || p.status === 'expired') && (tick - p.updatedTick) < PROPOSAL_COOLDOWN_TICKS) return true;
  }
  return false;
}

function findCooperationPartners(state, ac, record, goalType = null, limit = 3) {
  const tick = state && state.meta ? state.meta.tick : 0;
  const peers = Object.values(ac.agents || {})
    .filter(a => a.id !== record.id && a.lifecycle.state === LIFECYCLE_STATE.ACTIVE)
    .filter(a => !_hasRecentOrPendingProposal(ac, record.id, a.id, tick))
    .map(a => {
      let compat = evaluateCompatibility(state, ac, record, a);
      if (goalType && activeGoals(a).some(g => g.type === goalType)) compat = Math.min(1, compat + 0.08);
      return { agentId: a.id, compatibility: Math.round(compat * 1000) / 1000 };
    })
    .filter(x => x.compatibility >= 0.35)
    .sort((a, b) => (b.compatibility - a.compatibility) || a.agentId.localeCompare(b.agentId));
  return peers.slice(0, Math.max(1, Math.min(8, limit)));
}

function proposeCooperation(state, ac, fromIdRaw, toIdRaw, input = {}, tick = 0) {
  const fromId = shortId(fromIdRaw, 'fromId');
  const toId = shortId(toIdRaw, 'toId');
  if (fromId === toId) throw err('schema.invalid', 'cannot propose cooperation to self');
  const fromRec = ac.agents[fromId];
  const toRec = ac.agents[toId];
  if (!fromRec || fromRec.lifecycle.state !== LIFECYCLE_STATE.ACTIVE) throw err('schema.invalid', 'proposer must be active');
  if (!toRec || toRec.lifecycle.state !== LIFECYCLE_STATE.ACTIVE) throw err('schema.invalid', 'target must be active');

  pruneCooperationProposals(ac, tick);
  const store = _ensureProposalStore(ac);
  const activeFrom = Object.values(store).filter(p => p.fromId === fromId && p.status === 'pending');
  if (activeFrom.length >= MAX_ACTIVE_PROPOSALS_PER_AGENT) {
    throw err('limit.exceeded', 'active cooperation proposals limit reached');
  }
  if (_hasRecentOrPendingProposal(ac, fromId, toId, tick)) {
    throw err('conflict.duplicate', 'pending or cooldown cooperation proposal exists');
  }

  const goalType = input.goalType && GOAL_DEFINITIONS[input.goalType]
    ? input.goalType
    : (activeGoals(fromRec)[0] ? activeGoals(fromRec)[0].type : 'cooperate_with_peers');
  const compatibility = evaluateCompatibility(state, ac, fromRec, toRec);
  const id = deterministicId('coop', fromId, toId, goalType, tick);
  const proposal = {
    id,
    fromId,
    toId,
    goalType,
    groupId: input.groupId || (fromRec.groupIds && fromRec.groupIds[0]) || null,
    compatibility,
    status: 'pending',
    createdTick: tick,
    updatedTick: tick,
  };
  store[id] = proposal;

  try {
    sendMessage(ac, {
      from: fromId,
      to: toId,
      subject: shortText(`Cooperation: ${goalType}`, 'subject', 80),
      body: shortText(`Propose team on ${goalType} (compat=${compatibility})`, 'body', CAPS.MAX_TEXT_LEN),
      priority: 'normal',
    }, tick);
  } catch (_) { /* message cap must not break proposal creation */ }

  return proposal;
}

function assignTeamRoles(ac, state, group, tick) {
  if (!group || !Array.isArray(group.members) || !group.members.length) return {};
  const activeMembers = group.members
    .map(id => ac.agents[id])
    .filter(r => r && r.lifecycle.state === LIFECYCLE_STATE.ACTIVE);
  if (!activeMembers.length) return {};

  if (!group.leaderId || !activeMembers.some(r => r.id === group.leaderId)) {
    group.leaderId = activeMembers[0].id;
  }

  const roles = { [group.leaderId]: 'leader' };
  const remaining = activeMembers.filter(r => r.id !== group.leaderId);

  const scoreForRole = (rec, role) => {
    const exp = rec.experience || {};
    const total = Math.max(1, exp.totalActions || 0);
    const successRate = (exp.successCount || 0) / total;
    const workload = openTasksFor(ac, rec.id).length;
    const own = state && state.empires && rec.identity.empireId ? state.empires[rec.identity.empireId] : null;
    const resScore = (rec.status.energy || 0) * 0.5 + (own ? Math.min(1, (own.treasury || 0) / 100) * 0.5 : 0);
    const p = rec.personality || {};
    const maxSkill = Math.max(1, ...Object.values(rec.skills || {}).map(s => s.level || 1));

    if (role === 'researcher') {
      return (rec.identity.kind === 'dev' ? 0.3 : 0) + maxSkill * 0.15 + (p.curiosity || 0.5) * 0.2 - workload * 0.08;
    }
    if (role === 'coordinator') {
      return (p.cooperation || 0.5) * 0.3 + (p.sociability || 0.5) * 0.3 - workload * 0.1;
    }
    if (role === 'executor') {
      return resScore * 0.35 + successRate * 0.35 - workload * 0.08;
    }
    return successRate * 0.3 + maxSkill * 0.1 - workload * 0.05;
  };

  const assignable = ['researcher', 'coordinator', 'executor', 'specialist'];
  const assigned = new Set([group.leaderId]);
  for (const role of assignable) {
    const candidates = remaining
      .filter(r => !assigned.has(r.id))
      .sort((a, b) => (scoreForRole(b, role) - scoreForRole(a, role)) || a.id.localeCompare(b.id));
    if (candidates.length) {
      roles[candidates[0].id] = role;
      assigned.add(candidates[0].id);
    }
  }
  for (const r of remaining) {
    if (!assigned.has(r.id)) roles[r.id] = 'specialist';
  }
  group.roles = roles;
  group.lastUpdatedTick = tick;
  return roles;
}

function initTeamMetadata(ac, state, group, goalType, tick) {
  const def = GOAL_DEFINITIONS[goalType] || GOAL_DEFINITIONS.cooperate_with_peers;
  if (!group.collectiveGoal) {
    group.collectiveGoal = {
      type: goalType,
      metric: def.metric,
      target: def.target,
      progress: 0,
      status: GOAL_STATUS.ACTIVE,
      createdTick: tick,
      updatedTick: tick,
      completedTick: null,
    };
  }
  if (!Array.isArray(group.taskIds)) group.taskIds = [];
  if (!group.contributions || typeof group.contributions !== 'object') group.contributions = {};
  if (!group.plan || typeof group.plan !== 'object') {
    group.plan = { step: 0, revisedCount: 0, lastRevisedTick: tick, blockers: [] };
  }
  if (!Number.isInteger(group.inactiveTicks)) group.inactiveTicks = 0;

  if (group.taskIds.length === 0 && group.members.length >= 2 && group.leaderId && ac.agents[group.leaderId]) {
    try {
      const t = createTask(ac, {
        creatorId: group.leaderId,
        assigneeId: group.members[1],
        kind: 'group_coordination',
        title: shortText(`Team ${group.name}: ${goalType}`, 'task.title', 120),
        priority: 0.35,
      }, tick);
      group.taskIds.push(t.id);
    } catch (_) { /* task store cap must not fail team init */ }
  }
  assignTeamRoles(ac, state, group, tick);
  return group;
}

function respondCooperationProposal(state, ac, proposalIdRaw, responderIdRaw, accept, tick, createGroupFn, joinGroupFn) {
  const proposalId = shortId(proposalIdRaw, 'proposalId');
  const responderId = shortId(responderIdRaw, 'responderId');
  const store = _ensureProposalStore(ac);
  const proposal = store[proposalId];
  if (!proposal) throw err('schema.invalid', 'cooperation proposal not found');
  if (proposal.toId !== responderId) throw err('auth.forbidden', 'only recipient can respond');
  if (proposal.status !== 'pending') throw err('conflict.invalid_state', `proposal already ${proposal.status}`);

  if (!accept) {
    proposal.status = 'rejected';
    proposal.updatedTick = tick;
    return { proposal, group: null };
  }

  proposal.status = 'accepted';
  proposal.updatedTick = tick;

  let group = proposal.groupId && ac.groups[proposal.groupId] && ac.groups[proposal.groupId].status === 'active'
    ? ac.groups[proposal.groupId]
    : null;

  if (!group) {
    group = createGroupFn(ac, {
      leaderId: proposal.fromId,
      kind: 'team',
      name: `team-${proposal.goalType.slice(0, 20)}`,
      charter: `Collective goal: ${proposal.goalType}`,
    }, tick);
  }
  joinGroupFn(ac, group.id, responderId, tick);
  initTeamMetadata(ac, state, group, proposal.goalType, tick);
  return { proposal, group };
}

function recordTeamContribution(ac, state, agentId, actionType, success, measuredDelta, tick) {
  const rec = ac.agents[agentId];
  if (!rec || !Array.isArray(rec.groupIds) || !rec.groupIds.length) return [];
  const updates = [];
  for (const gid of rec.groupIds) {
    const group = ac.groups[gid];
    if (!group || group.status !== 'active') continue;
    if (!group.contributions) group.contributions = {};
    const c = group.contributions[agentId] || { actions: 0, delta: 0, failures: 0, lastTick: tick };
    c.actions += 1;
    c.lastTick = tick;
    if (success) {
      c.failures = 0;
      c.delta = Math.round((c.delta + Math.max(0, measuredDelta || 0)) * 1000) / 1000;
    } else {
      c.failures = (c.failures || 0) + 1;
    }
    group.contributions[agentId] = c;
    group.inactiveTicks = 0;
    group.lastUpdatedTick = tick;

    if (group.collectiveGoal && group.collectiveGoal.status === GOAL_STATUS.ACTIVE && success) {
      const gain = measuredDelta > 0 ? measuredDelta : (actionType.startsWith('group_') || actionType === 'send_message' || actionType === 'task_execute' ? 1 : 0);
      if (gain > 0) {
        group.collectiveGoal.progress = Math.min(
          group.collectiveGoal.target,
          Math.round((group.collectiveGoal.progress + gain) * 1000) / 1000
        );
        group.collectiveGoal.updatedTick = tick;
        if (group.collectiveGoal.progress >= group.collectiveGoal.target) {
          group.collectiveGoal.status = GOAL_STATUS.COMPLETED;
          group.collectiveGoal.completedTick = tick;
        }
      }
    }
    updates.push({ groupId: gid, progress: group.collectiveGoal ? group.collectiveGoal.progress : 0 });
  }
  return updates;
}

function resolveTeamConflict(ac, state, group, tick) {
  if (!group || group.status !== 'active' || !group.members.length) return { resolved: false };
  const blockers = [];
  let bestId = group.leaderId;
  let bestDelta = -1;

  for (const mid of group.members) {
    const rec = ac.agents[mid];
    const contrib = group.contributions && group.contributions[mid];
    const delta = contrib ? contrib.delta : 0;
    const failures = contrib ? (contrib.failures || 0) : 0;
    const inactive = contrib ? (tick - contrib.lastTick) >= 4 : (tick - group.createdTick) >= 4;
    if (!rec || rec.lifecycle.state !== LIFECYCLE_STATE.ACTIVE || (rec.status.energy || 0) < 0.2 || failures >= 2 || inactive) {
      blockers.push(mid);
    } else if (delta > bestDelta || (delta === bestDelta && mid.localeCompare(bestId || '') < 0)) {
      bestDelta = delta;
      bestId = mid;
    }
  }

  if (!group.plan) group.plan = { step: 0, revisedCount: 0, lastRevisedTick: tick, blockers: [] };
  group.plan.blockers = blockers.slice(0, 4);

  let changed = false;
  if (blockers.includes(group.leaderId) && bestId && bestId !== group.leaderId) {
    group.leaderId = bestId;
    changed = true;
  }
  if (blockers.length > 0 || changed) {
    assignTeamRoles(ac, state, group, tick);
    group.plan.revisedCount = Math.min(1000, (group.plan.revisedCount || 0) + 1);
    group.plan.lastRevisedTick = tick;
    group.lastUpdatedTick = tick;
  }
  return { resolved: changed || blockers.length > 0, leaderId: group.leaderId, blockers: group.plan.blockers };
}

function maintainTeams(ac, state, tick) {
  pruneCooperationProposals(ac, tick);
  const dissolved = [];
  for (const [gid, group] of Object.entries(ac.groups || {})) {
    if (!group || group.status !== 'active') continue;
    // Organizations have their own treasury, projects, governance and autonomous
    // lifecycle. The short-lived team inactivity TTL must never dissolve them.
    if (group.kind === 'organization') continue;
    const anyRecent = group.members.some(mid => {
      const c = group.contributions && group.contributions[mid];
      return c && (tick - c.lastTick) < 2;
    });
    if (!anyRecent && (tick - (group.lastUpdatedTick || group.createdTick)) > 0) {
      group.inactiveTicks = (group.inactiveTicks || 0) + 1;
    }
    if (group.inactiveTicks >= TEAM_INACTIVE_TTL_TICKS || group.members.length === 0) {
      group.status = 'dissolved';
      delete ac.groups[gid];
      for (const rec of Object.values(ac.agents || {})) {
        if (Array.isArray(rec.groupIds)) rec.groupIds = rec.groupIds.filter(id => id !== gid);
      }
      dissolved.push(gid);
      continue;
    }
    resolveTeamConflict(ac, state, group, tick);
  }
  return { dissolved };
}

module.exports = {
  MAX_ACTIVE_PROPOSALS_PER_AGENT,
  PROPOSAL_TTL_TICKS,
  PROPOSAL_COOLDOWN_TICKS,
  TEAM_INACTIVE_TTL_TICKS,
  TEAM_ROLES,
  pruneCooperationProposals,
  evaluateCompatibility,
  findCooperationPartners,
  proposeCooperation,
  respondCooperationProposal,
  assignTeamRoles,
  initTeamMetadata,
  recordTeamContribution,
  resolveTeamConflict,
  maintainTeams,
};

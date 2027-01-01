'use strict';

const { err } = require('../kernel/errors');
const { deepClone } = require('../kernel/canonical');
const { restoreRngFromState, setRngState } = require('../domain/worldState');
const { CAPS, LIFECYCLE_STATE } = require('./constants');
const { ensureAgentCivilizationState, deterministicId, shortId, shortText } = require('./state');
const { assertOwnership } = require('./identity');
const { spawnAgent, transitionAgent, deleteAgent } = require('./lifecycle');
const { createGoal, completeGoal, activeGoals, reviseGoals, ensureAutonomousGoal } = require('./goals');
const { recordTeamContribution, maintainTeams } = require('./cooperation');
const {
  runOrganizationCycle, upgradeGroupToOrganization, contributeResourcesToOrganization,
  contributeToOrganization, allocateProjectBudget, startProductionProject, startResearchProject,
  createOrgAlliance, joinOrgAlliance, proposeOrgTrade, shareTechBetweenOrgs,
} = require('./organizations');
const { createTask, assignTask, startTask, finishTask } = require('./tasks');
const { addWorking, addKnowledge, retrieveMemory, consolidateMemory } = require('./memory');
const { sendMessage, deliverPending, markRead, publishSharedKnowledge, delegateTask } = require('./communication');
const { createGroup, joinGroup, leaveGroup, executeAction: executeWorldAction, onWorldTick } = require('./world');
const { executeAction: executeDevAction, confirmProposal, onDevTick } = require('./dev');
const { runCycle } = require('./decisionEngine');
const { recordOutcome } = require('./evolution');

const AGENT_OPS = Object.freeze([
  'spawn', 'delete', 'transition', 'cycle', 'act', 'learn', 'goal', 'task',
  'memory', 'message', 'group', 'organization', 'scheduler_tick',
]);
const DEV_OPS = Object.freeze([...AGENT_OPS, 'confirm']);

function getPayload(command) {
  const p = command.payload || {};
  if (!p || typeof p !== 'object' || Array.isArray(p)) throw err('schema.invalid', 'payload must be object');
  return p;
}

function activeRecord(ac, agentId) {
  const record = ac.agents[agentId];
  if (!record) throw err('schema.invalid', 'agent not spawned');
  if (record.lifecycle.state !== LIFECYCLE_STATE.ACTIVE) throw err('conflict.inactive_agent', 'agent is not active');
  return record;
}

function createDispatcher(bridge) {
  function validate(command, _state, _meta) {
    const p = getPayload(command);
    const isDev = command.type === 'dev.command';
    const ops = isDev ? DEV_OPS : AGENT_OPS;
    const op = shortText(String(p.op || ''), 'op', 32);
    if (!ops.includes(op)) throw err('schema.invalid', `unsupported ${command.type} op: ${op}`);
    if (isDev && op === 'confirm') {
      const role = command.actor && command.actor.role;
      if (!['operator', 'admin'].includes(role)) {
        throw err('auth.forbidden', 'confirmation requires operator or admin role');
      }
      if (!p.proposalId) throw err('schema.invalid', 'proposalId required for confirmation');
      shortId(p.proposalId, 'proposalId');
      return;
    }
    if (op === 'scheduler_tick') {
      const role = command.actor && command.actor.role;
      if (!['operator', 'admin', 'system'].includes(role)) {
        throw err('auth.forbidden', 'scheduler_tick requires operator/admin/system role');
      }
      return;
    }
    const agentId = shortId(p.agentId, 'agentId');
    assertOwnership(command, agentId);
    if (op === 'transition') {
      const target = shortText(String(p.target || p.state || ''), 'target', 24);
      if (!Object.values(LIFECYCLE_STATE).includes(target)) throw err('schema.invalid', 'invalid lifecycle target');
    }
    if (op === 'goal' && p.action === 'create') shortText(String(p.type || ''), 'goal.type', 48);
    if (op === 'message' && (p.action || 'send') === 'send') {
      const m = p.message || p;
      if (!m.to && !m.groupId) throw err('schema.invalid', 'message requires to or groupId');
      shortText(String(m.body || m.subject || ''), 'message.body', CAPS.MAX_TEXT_LEN);
    }
    if (op === 'organization') {
      const action = shortText(String(p.action || ''), 'organization.action', 32);
      if (!['form', 'contribute_resources', 'contribute_treasury', 'allocate_project', 'start_production', 'start_research', 'create_alliance', 'join_alliance', 'propose_trade', 'share_technology'].includes(action)) {
        throw err('schema.invalid', 'invalid organization action');
      }
      if (action !== 'form') shortId(p.groupId, 'groupId');
      if (action === 'share_technology') {
        shortId(p.toOrgId, 'toOrgId');
        shortId(p.techId, 'techId');
      }
    }
    if (op === 'act') {
      const action = p.action;
      if (!action || typeof action !== 'object') throw err('schema.invalid', 'action object required');
      shortText(String(action.type || ''), 'action.type', 48);
    }
  }

  function applyUnprotected(command, state, emit) {
    const p = getPayload(command);
    const op = shortText(String(p.op || ''), 'op', 32);
    const ac = ensureAgentCivilizationState(state);
    const rng = restoreRngFromState(state);
    const tick = state.meta.tick;
    const isDev = command.type === 'dev.command';
    // Buffer events until all state mutations (including RNG sync) are complete so
    // the final event's nextDomainStateHash always matches the committed state.
    const pendingEvents = [];
    const bufferedEmit = (type, payload) => pendingEvents.push({ type, payload });
    let result = { op, ok: true };

    const finish = () => {
      setRngState(state, rng);
      // Every applied command must emit at least one event: the kernel anchors each
      // event's prevDomainStateHash to the prior committed event, so a state-changing
      // command with zero events (e.g. memory retrieval stats, counter sync on tick
      // change) would break the hash chain on the next event.
      if (pendingEvents.length === 0) {
        pendingEvents.push({
          type: 'agent.state_sync',
          payload: { agentId: p.agentId || null, op, commandType: command.type },
        });
      }
      for (const ev of pendingEvents) emit(ev.type, ev.payload);
      return result;
    };

    // Sync bounded per-tick counters when tick changes (no kernel tick rewrite needed).
    if (ac.scheduler.lastTick !== tick) {
      ac.scheduler.lastTick = tick;
      ac.scheduler.decisionsThisTick = 0;
      ac.scheduler.actionsThisTick = 0;
      for (const rec of Object.values(ac.agents)) {
        rec.status.actionsThisTick = 0;
        rec.status.messagesThisTick = 0;
      }
    }

    if (op === 'scheduler_tick') {
      deliverPending(ac, tick);
      onWorldTick(ac, tick);
      onDevTick(ac, tick);
      if (Number.isInteger(p.cursor)) ac.scheduler.cursor = p.cursor;
      ac.scheduler.tickCounter += 1;
      maintainTeams(ac, state, tick);
      const allOrgIds = Object.keys(ac.groups || {})
        .filter(id => ac.groups[id] && ac.groups[id].status === 'active' && ac.groups[id].kind === 'organization' && ac.groups[id].org)
        .sort();
      if (allOrgIds.length) {
        const start = ((ac.scheduler.orgCursor || 0) % allOrgIds.length + allOrgIds.length) % allOrgIds.length;
        const rotated = allOrgIds.slice(start).concat(allOrgIds.slice(0, start)).slice(0, 4);
        for (const oid of rotated) {
          try { runOrganizationCycle(ac, state, oid, tick); } catch (_) {}
        }
        ac.scheduler.orgCursor = (start + rotated.length) % allOrgIds.length;
      }
      bufferedEmit('agent.scheduler_tick', { tick, cursor: ac.scheduler.cursor, agents: Object.keys(ac.agents).length });
      return finish();
    }

    if (isDev && op === 'confirm') {
      const proposal = confirmProposal(ac, { proposalId: p.proposalId }, tick, command);
      bufferedEmit('dev.proposal_confirmed', { proposalId: proposal.id, confirmedBy: proposal.confirmedBy, tick });
      return finish();
    }

    const agentId = shortId(p.agentId, 'agentId');
    assertOwnership(command, agentId);

    switch (op) {
      case 'spawn': {
        result = spawnAgent(state, command, bufferedEmit, rng);
        const rec = ac.agents[agentId];
        rec.groupIds = [];
        rec.status.actionsThisTick = 0;
        rec.status.messagesThisTick = 0;
        break;
      }
      case 'delete': {
        result = deleteAgent(state, command, bufferedEmit);
        break;
      }
      case 'transition': {
        const target = shortText(String(p.target || p.state || ''), 'target', 24);
        result = transitionAgent(state, command, bufferedEmit, target);
        break;
      }
      case 'cycle': {
        const record = activeRecord(ac, agentId);
        reviseGoals(record, state, ac, tick);
        if (activeGoals(record).length === 0) {
          ensureAutonomousGoal(record, ac, tick, rng, state);
        }
        const llmHint = p.llmHint && typeof p.llmHint === 'object'
          ? { actionType: p.llmHint.actionType ? String(p.llmHint.actionType).slice(0, 48) : null, name: String(p.llmHint.name || 'llm').slice(0, 32) }
          : null;
        const { decision, proposal } = runCycle(state, ac, record, rng, { llmHint });
        ac.scheduler.decisionsThisTick += 1;
        ac.metrics.cycles += 1;
        ac.metrics.decisions += 1;
        record.status.lastDecisionId = decision.id;
        record.status.activePlan = decision.plan ? {
          goalId: decision.plan.goalId,
          goalType: decision.plan.goalType,
          steps: decision.plan.steps.map(s => s.actionType),
          totalEnergyCost: decision.plan.totalEnergyCost,
          totalTreasuryCost: decision.plan.totalTreasuryCost,
          avgRisk: decision.plan.avgRisk,
          revised: decision.plan.revised,
          revisionReason: decision.plan.revisionReason,
          tick: decision.plan.tick,
        } : null;
        record.status.lastDecision = {
          id: decision.id,
          tick: decision.tick,
          chosen: decision.chosen,
          expectedUtility: decision.expectedUtility,
          candidateCount: decision.candidates.length,
          proposalCommandId: decision.proposalCommandId,
          llmHintApplied: decision.llmHintApplied,
          phases: decision.phases.map(x => ({ phase: x.phase, status: x.status })),
        };
        record.status.pendingProposal = proposal;
        record.status.lastActionResult = null;
        addWorking(record, {
          key: `decision.${decision.tick}`,
          text: decision.chosen ? `chose ${decision.chosen.type} (${decision.chosen.score})` : 'no admissible action',
          salience: 0.6,
          tags: ['decision', decision.chosen ? decision.chosen.type : 'idle'],
        }, tick);
        result = { decisionId: decision.id, chosen: decision.chosen ? decision.chosen.type : null, proposalCommandId: decision.proposalCommandId };
        bufferedEmit('agent.decision', { agentId, kind: record.identity.kind, decisionId: decision.id, chosen: result.chosen, expectedUtility: decision.expectedUtility, candidateCount: decision.candidates.length });
        break;
      }
      case 'act': {
        const record = activeRecord(ac, agentId);
        if (record.status.energy < 0.2) throw err('limit.energy', 'insufficient agent energy');
        if ((record.status.actionsThisTick || 0) >= CAPS.MAX_ACTIONS_PER_TICK) throw err('limit.actions_per_tick', 'agent action cap reached');
        const action = p.action;
        const actionType = shortText(String(action.type), 'action.type', 48);
        const args = action.args && typeof action.args === 'object' ? action.args : {};
        const decisionId = action.decisionId || record.status.lastDecisionId || null;
        if (record.status.pendingProposal && decisionId) {
          const propAction = record.status.pendingProposal.payload.action;
          if (propAction.decisionId !== decisionId || propAction.type !== actionType) {
            throw err('conflict.decision_mismatch', 'action does not match pending decision');
          }
        }
        const outcome = isDev
          ? executeDevAction(state, ac, record, { type: actionType, args, command }, tick, rng)
          : executeWorldAction(state, ac, record, { type: actionType, args }, tick, rng, bridge, bufferedEmit);
        recordTeamContribution(ac, state, agentId, actionType, outcome.success, outcome.measuredDelta, tick);
        record.status.actionsThisTick = (record.status.actionsThisTick || 0) + 1;
        record.status.energy = Math.max(0, Math.round((record.status.energy - 0.2) * 100) / 100);
        record.status.currentAction = actionType;
        record.status.lastTickActed = tick;
        record.status.lastActionResult = {
          resultId: deterministicId('ar', agentId, tick, record.status.actionsThisTick + 1, actionType),
          decisionId, actionType, success: outcome.success,
          measuredDelta: outcome.measuredDelta, summary: outcome.summary, tick,
        };
        if (record.status.pendingProposal && record.status.pendingProposal.payload.action.decisionId === decisionId) {
          record.status.pendingProposal = null;
        }
        if (record.status.lastDecision && record.status.lastDecision.id === decisionId) {
          const execPhase = record.status.lastDecision.phases.find(x => x.phase === 'execute');
          if (execPhase) execPhase.status = outcome.success ? 'done' : 'failed';
        }
        ac.metrics.proposals += 1;
        ac.metrics.executed += 1;
        if (!outcome.success) ac.metrics.rejected += 1;
        result = { decisionId, ...outcome };
        bufferedEmit('agent.action', {
          agentId, kind: record.identity.kind, decisionId, actionType,
          success: outcome.success, measuredDelta: outcome.measuredDelta,
          summary: outcome.summary,
        });
        break;
      }
      case 'learn': {
        const record = activeRecord(ac, agentId);
        const res = record.status.lastActionResult;
        if (!res) throw err('conflict.prerequisite', 'no action result to learn from');
        const decisionId = p.decisionId || res.decisionId;
        if (record.status.lastLearnedResultId === res.resultId) {
          result = { decisionId, duplicate: true };
          break;
        }
        if (p.decisionId && p.decisionId !== res.decisionId) throw err('conflict.decision_mismatch', 'decisionId mismatch');
        const evolutionResult = recordOutcome(ac, record, {
          actionType: res.actionType,
          success: p.success !== undefined ? !!p.success : res.success,
          measuredDelta: p.measuredDelta !== undefined ? Number(p.measuredDelta) : res.measuredDelta,
          decisionId: res.decisionId,
        }, tick);
        record.status.lastLearnedDecisionId = res.decisionId;
        record.status.lastLearnedResultId = res.resultId;
        ac.metrics.learnEvents += 1;
        if (record.status.lastDecision && record.status.lastDecision.id === res.decisionId) {
          const learnPhase = record.status.lastDecision.phases.find(x => x.phase === 'learn');
          if (learnPhase) learnPhase.status = 'done';
        }
        result = { decisionId: res.decisionId, ...evolutionResult };
        bufferedEmit('agent.learn', {
          agentId, decisionId: res.decisionId, actionType: res.actionType,
          success: evolutionResult.success, measuredDelta: evolutionResult.measuredDelta,
          skillLevel: evolutionResult.skillLevel, leveledUp: evolutionResult.leveledUp,
        });
        break;
      }
      case 'goal': {
        const record = activeRecord(ac, agentId);
        const action = shortText(String(p.action || 'create'), 'goal.action', 24);
        if (action === 'create') {
          const goal = createGoal(record, {
            type: p.type, priority: p.priority, target: p.target, source: p.source || 'operator',
          }, tick);
          result = { goalId: goal.id, type: goal.type };
          bufferedEmit('agent.goal_created', { agentId, goalId: goal.id, type: goal.type, source: goal.source });
        } else if (action === 'complete') {
          const goal = completeGoal(record, shortId(p.goalId, 'goalId'), tick);
          result = { goalId: goal.id, status: goal.status };
          bufferedEmit('agent.goal_completed', { agentId, goalId: goal.id, status: goal.status });
        } else throw err('schema.invalid', 'invalid goal action');
        break;
      }
      case 'task': {
        const record = activeRecord(ac, agentId);
        const action = shortText(String(p.action || 'create'), 'task.action', 24);
        const input = p.task && typeof p.task === 'object' ? p.task : {};
        if (action === 'delegate') {
          const { task, message } = delegateTask(ac, { ...input, to: p.to || input.to, from: agentId }, tick);
          result = { taskId: task.id, messageId: message.id };
          bufferedEmit('agent.task_delegated', { agentId, taskId: task.id, to: task.assigneeId, messageId: message.id });
        } else if (action === 'create') {
          const task = createTask(ac, { ...input, creatorId: agentId }, tick);
          result = { taskId: task.id };
          bufferedEmit('agent.task_created', { agentId, taskId: task.id, kind: task.kind });
        } else if (action === 'assign') {
          const task = assignTask(ac, p.taskId, p.assigneeId, tick);
          result = { taskId: task.id, assigneeId: task.assigneeId };
          bufferedEmit('agent.task_assigned', { agentId, taskId: task.id, assigneeId: task.assigneeId });
        } else if (action === 'start') {
          const task = startTask(ac, p.taskId, tick);
          result = { taskId: task.id, status: task.status };
          bufferedEmit('agent.task_started', { agentId, taskId: task.id });
        } else if (action === 'finish') {
          const task = finishTask(ac, p.taskId, tick, p.result || {});
          result = { taskId: task.id, status: task.status, measuredDelta: task.result.measuredDelta };
          bufferedEmit('agent.task_finished', { agentId, taskId: task.id, status: task.status, measuredDelta: task.result.measuredDelta });
        } else throw err('schema.invalid', 'invalid task action');
        break;
      }
      case 'memory': {
        const record = activeRecord(ac, agentId);
        const action = shortText(String(p.action || 'retrieve'), 'memory.action', 24);
        if (action === 'consolidate') {
          result = consolidateMemory(record, ac, tick);
          bufferedEmit('agent.memory_consolidated', { agentId, consolidatedFacts: result.consolidatedFacts, tick });
        } else if (action === 'retrieve') {
          const found = retrieveMemory(record, { terms: p.terms || '' }, { limit: p.limit || 8 });
          result = { counts: Object.fromEntries(Object.entries(found).map(([k, v]) => [k, v.length])) };
        } else if (action === 'add_knowledge') {
          const item = addKnowledge(record, { topic: p.topic, content: p.content, confidence: p.confidence }, tick);
          result = { knowledgeId: item.id };
          bufferedEmit('agent.knowledge_added', { agentId, topic: item.topic });
        } else throw err('schema.invalid', 'invalid memory action');
        break;
      }
      case 'message': {
        activeRecord(ac, agentId);
        const action = shortText(String(p.action || 'send'), 'message.action', 24);
        if (action === 'send') {
          const msg = sendMessage(state, ac, { ...(p.message || {}), from: agentId }, tick);
          result = Array.isArray(msg.delivered)
            ? { groupId: msg.groupId, count: msg.delivered.length, messageIds: msg.delivered }
            : { messageId: msg.id, status: msg.status, deliveryReason: msg.deliveryReason };
          bufferedEmit('agent.message_sent', { agentId, to: msg.to || null, groupId: msg.groupId || null, status: msg.status || 'group', priority: msg.priority || 'normal' });
        } else if (action === 'deliver_pending') {
          result = deliverPending(ac, tick);
          bufferedEmit('agent.messages_delivered', { agentId, ...result });
        } else if (action === 'read') {
          const msg = markRead(ac, agentId, shortId(p.messageId, 'messageId'), tick);
          result = { messageId: msg.id, status: msg.status };
        } else if (action === 'publish_knowledge') {
          const item = publishSharedKnowledge(ac, { from: agentId, topic: p.topic, content: p.content, confidence: p.confidence }, tick);
          result = { knowledgeId: item.id, uses: item.uses };
          bufferedEmit('agent.shared_knowledge', { agentId, topic: item.topic });
        } else throw err('schema.invalid', 'invalid message action');
        break;
      }
      case 'group': {
        activeRecord(ac, agentId);
        const action = shortText(String(p.action || 'create'), 'group.action', 24);
        if (action === 'create') {
          const group = createGroup(ac, { ...(p.group || {}), leaderId: agentId }, tick);
          result = { groupId: group.id, kind: group.kind };
          bufferedEmit('agent.group_created', { agentId, groupId: group.id, kind: group.kind });
        } else if (action === 'join') {
          const group = joinGroup(ac, p.groupId, agentId, tick);
          result = { groupId: group.id, members: group.members.length };
          bufferedEmit('agent.group_joined', { agentId, groupId: group.id, members: group.members.length });
        } else if (action === 'leave') {
          const group = leaveGroup(ac, p.groupId, agentId, tick);
          result = { groupId: group.id, members: group.members.length, status: group.status };
          bufferedEmit('agent.group_left', { agentId, groupId: group.id });
        } else throw err('schema.invalid', 'invalid group action');
        break;
      }
      case 'organization': {
        activeRecord(ac, agentId);
        const action = p.action;
        if (action === 'form') {
          const group = upgradeGroupToOrganization(ac, state, p.groupId, agentId, {
            name: p.name, charter: p.charter, specialization: p.specialization,
          }, tick);
          result = { groupId: group.id, kind: group.kind, specialization: group.org.specialization };
        } else if (action === 'contribute_resources') {
          result = contributeResourcesToOrganization(ac, state, p.groupId, agentId, p.amount, tick);
          if (p.decisionId) {
            const entry = ac.groups[p.groupId].org.ledger[ac.groups[p.groupId].org.ledger.length - 1];
            if (entry && entry.actorId === agentId && entry.kind === 'resource_contribution') entry.decisionId = shortId(p.decisionId, 'decisionId');
          }
        } else if (action === 'contribute_treasury') {
          result = contributeToOrganization(ac, state, p.groupId, agentId, p.amount, tick);
          if (p.decisionId) {
            const entry = ac.groups[p.groupId].org.ledger[ac.groups[p.groupId].org.ledger.length - 1];
            if (entry && entry.actorId === agentId && entry.kind === 'contribution') entry.decisionId = shortId(p.decisionId, 'decisionId');
          }
        } else if (action === 'allocate_project') {
          result = allocateProjectBudget(ac, p.groupId, agentId, p.project || {}, tick);
          if (p.project && p.project.decisionId) result.decisionId = shortId(p.project.decisionId, 'decisionId');
        } else if (action === 'start_production') {
          result = startProductionProject(ac, state, p.groupId, agentId, p.project || {}, tick);
          if (p.project && p.project.decisionId) result.decisionId = shortId(p.project.decisionId, 'decisionId');
          if (p.project && p.project.jointProjectId) result.jointProjectId = shortId(p.project.jointProjectId, 'jointProjectId');
        } else if (action === 'start_research') {
          result = startResearchProject(ac, state, p.groupId, agentId, p.project || {}, tick);
        } else if (action === 'create_alliance') {
          result = createOrgAlliance(ac, p.groupId, agentId, p.alliance || {}, tick);
        } else if (action === 'join_alliance') {
          result = joinOrgAlliance(ac, p.allianceId, p.groupId, agentId, tick);
        } else if (action === 'propose_trade') {
          result = proposeOrgTrade(ac, state, p.groupId, p.toOrgId, agentId, p.terms || {}, tick);
          if (p.decisionId) result.decisionId = shortId(p.decisionId, 'decisionId');
        } else if (action === 'share_technology') {
          result = shareTechBetweenOrgs(ac, state, p.groupId, p.toOrgId, agentId, p.techId, tick, p.decisionId || null);
          if (p.decisionId) result.decisionId = shortId(p.decisionId, 'decisionId');
        } else throw err('schema.invalid', 'invalid organization action');
        bufferedEmit('agent.organization_action', {
          agentId, action, groupId: p.groupId || result.groupId || null,
          projectId: result.id || null, tick,
        });
        break;
      }
      default:
        throw err('schema.invalid', `unhandled op ${op}`);
    }

    return finish();
  }

  // A rejected command must leave the draft WorldState untouched: the kernel computes
  // domainStateHashAfter / rejection events from the same draft, so any partial mutation
  // (e.g. per-tick counter reset before confirmProposal throws) would break the hash chain.
  function apply(command, state, emit) {
    const acBefore = state.agentCivilization === undefined ? undefined : deepClone(state.agentCivilization);
    const rngBefore = state.runtime ? deepClone(state.runtime.rng) : undefined;
    try {
      return applyUnprotected(command, state, emit);
    } catch (e) {
      if (acBefore !== undefined) state.agentCivilization = acBefore;
      if (rngBefore !== undefined) state.runtime.rng = rngBefore;
      throw e;
    }
  }

  return { validate, apply };
}

function createAgentCommandDispatcher(bridge) {
  return createDispatcher(bridge);
}

module.exports = { createAgentCommandDispatcher, AGENT_OPS, DEV_OPS };

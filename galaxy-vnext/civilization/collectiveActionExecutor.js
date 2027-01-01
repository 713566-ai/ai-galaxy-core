'use strict';

const crypto = require('node:crypto');
const { ORG_TECH_TREE } = require('../agents/organizations');
const ALLOWED_GROUP_ACTIONS = new Set(['form_team']);
const ALLOWED_ORGANIZATION_ACTIONS = new Set(['form', 'pool_resources', 'pool_treasury', 'allocate_project', 'launch_production', 'launch_research', 'form_alliance', 'propose_trade', 'launch_joint_production', 'share_technology']);
const ALLOWED_TASKS = new Set([
  'gather_resources', 'research_module', 'share_knowledge', 'group_coordination',
  'trade_execution', 'dev_analysis', 'dev_spec', 'dev_test', 'dev_review',
]);
const ALLOWED_GOALS = new Set([
  'gather_resources', 'research_technology', 'build_knowledge',
  'cooperate_with_peers', 'strengthen_group', 'improve_specialization',
  'analyze_galaxy', 'propose_improvement',
]);

function collectiveGoalSource(decisionId) {
  return `collective:${crypto.createHash('sha256').update(String(decisionId)).digest('hex').slice(0, 24)}`;
}

function collectiveTaskSource(decisionId) {
  return `collective-task:${crypto.createHash('sha256').update(String(decisionId)).digest('hex').slice(0, 20)}`;
}

function collectiveGroupId(decisionId) {
  const digest = crypto.createHash('sha256').update(String(decisionId)).digest('hex').slice(0, 24);
  return `cgrp_${digest}`;
}

function collectiveGroupCommandId(decisionId, agentId, action) {
  const digest = crypto.createHash('sha256').update(`group:${decisionId}:${agentId}:${action}`).digest('hex').slice(0, 32);
  return `cmd_collective_group_${digest}`;
}

function collectiveTaskId(decisionId, agentId) {
  const digest = crypto.createHash('sha256').update(`${decisionId}:${agentId}`).digest('hex').slice(0, 24);
  return `ctask_${digest}`;
}

function collectiveTaskCommandId(decisionId, agentId) {
  const digest = crypto.createHash('sha256').update(`task:${decisionId}:${agentId}`).digest('hex').slice(0, 32);
  return `cmd_collective_task_${digest}`;
}

function activeTaskLoad(ac, agentId) {
  const agent = ac.agents[agentId];
  if (!agent || !Array.isArray(agent.tasks)) return 0;
  return agent.tasks.reduce((count, taskId) => {
    const task = ac.tasks && ac.tasks[taskId];
    return count + (task && task.status !== 'done' && task.status !== 'failed' ? 1 : 0);
  }, 0);
}

function inferOrganizationSpecialization(ac, memberIds) {
  const aliases = new Map([
    ['engineering', 'engineering'], ['code_analysis', 'engineering'],
    ['module_research', 'research'], ['research', 'research'],
    ['trade', 'trade'], ['governance', 'governance'],
    ['mutual_aid', 'mutual_aid'],
  ]);
  const counts = new Map([
    ['engineering', 0], ['research', 0], ['trade', 0],
    ['governance', 0], ['mutual_aid', 0],
  ]);
  for (const agentId of memberIds.slice().sort()) {
    const agent = ac[agentId];
    for (const [skillName, skill] of Object.entries((agent && agent.skills) || {}).sort(([a], [b]) => a.localeCompare(b))) {
      const specialization = aliases.get(skill && skill.specialization) || aliases.get(skillName);
      if (specialization) counts.set(specialization, counts.get(specialization) + Math.max(1, skill.level || 1));
    }
  }
  return Array.from(counts.entries()).sort((a, b) =>
    b[1] - a[1] || ['engineering', 'research', 'trade', 'governance', 'mutual_aid'].indexOf(a[0]) -
      ['engineering', 'research', 'trade', 'governance', 'mutual_aid'].indexOf(b[0]))[0][0];
}

function collectiveGoalCommandId(decisionId, agentId) {
  const digest = crypto.createHash('sha256').update(`${decisionId}:${agentId}`).digest('hex').slice(0, 32);
  return `cmd_collective_goal_${digest}`;
}

function createCollectiveActionExecutor(options = {}) {
  const scheduler = options.scheduler;
  const decisions = options.decisions;
  const memory = options.memory || null;
  if (!scheduler || typeof scheduler.command !== 'function' || !scheduler.kernel ||
      typeof scheduler.kernel.getState !== 'function') throw new TypeError('AgentScheduler with Kernel access is required');
  if (!decisions || typeof decisions.get !== 'function' || typeof decisions.list !== 'function') throw new TypeError('collective decision ledger is required');

  function execute(decisionId) {
    const decision = decisions.get(decisionId);
    if (!decision) throw Object.assign(new Error('collective decision not found'), { code: 'civ_action.decision_not_found' });
    if (decision.status !== 'accepted' || !decision.result) {
      throw Object.assign(new Error('only accepted collective decisions can execute'), { code: 'civ_action.decision_not_accepted' });
    }
    const goalMatch = /^goal:([a-z_]+)$/.exec(decision.result.option);
    const taskMatch = /^task:([a-z_]+)$/.exec(decision.result.option);
    const groupMatch = /^group:([a-z_]+)$/.exec(decision.result.option);
    const organizationMatch = /^organization:([a-z_]+)$/.exec(decision.result.option);
    const isGoal = Boolean(goalMatch && ALLOWED_GOALS.has(goalMatch[1]));
    const isTask = Boolean(taskMatch && ALLOWED_TASKS.has(taskMatch[1]));
    const isGroup = Boolean(groupMatch && ALLOWED_GROUP_ACTIONS.has(groupMatch[1]));
    const isOrganization = Boolean(organizationMatch && ALLOWED_ORGANIZATION_ACTIONS.has(organizationMatch[1]));
    if (!isGoal && !isTask && !isGroup && !isOrganization) {
      throw Object.assign(new Error('accepted option is not an executable organizational action'), {
        code: 'civ_action.unsupported_action',
      });
    }
    const actionType = isGoal ? goalMatch[1] : isTask ? taskMatch[1] : isGroup ? groupMatch[1] : organizationMatch[1];
    const state = scheduler.kernel.getState();
    const ac = state.agentCivilization && state.agentCivilization.agents || {};
    let targets = decision.electorate.filter(agentId => {
      const agent = ac[agentId];
      if (!agent || agent.lifecycle.state !== 'active' || !agent.identity.empireId) return false;
      const empire = state.empires[agent.identity.empireId];
      return Boolean(empire && empire.civilizationId === decision.civilizationId);
    }).sort();
    if (targets.length < 2) {
      throw Object.assign(new Error('at least two active electorate members in the civilization are required'), {
        code: 'civ_action.insufficient_active_members',
      });
    }
    // Organization and team actions must not spend resources or enroll dissenting
    // members. Only active electorate members who voted for the accepted option
    // participate in those stateful organizational actions.
    if (isGroup || isOrganization) {
      const supporters = new Set(Object.entries(decision.votes || {})
        .filter(([, vote]) => vote && vote.option === decision.result.option)
        .map(([agentId]) => agentId));
      targets = targets.filter(agentId => supporters.has(agentId));
      if (targets.length < 2) {
        throw Object.assign(new Error('at least two active affirmative voters are required for organizational execution'), {
          code: 'civ_action.insufficient_consenting_members',
        });
      }
    }
    const results = [];
    if (isGoal) {
      for (const agentId of targets) {
        const agent = ac[agentId];
        const result = scheduler.command(agentId,
          agent.identity.kind === 'dev' ? 'dev.command' : 'agent.command',
          {
            commandId: collectiveGoalCommandId(decision.id, agentId),
            op: 'goal', action: 'create', type: actionType,
            priority: 0.9, source: collectiveGoalSource(decision.id),
          });
        const applied = result.applied && result.applied.status === 'applied';
        results.push({ agentId, applied, code: applied ? null : result.applied && result.applied.code });
        if (!applied) {
          throw Object.assign(new Error(`Kernel rejected collective goal for ${agentId}`), {
            code: result.applied && result.applied.code || 'civ_action.kernel_rejected',
            partialResults: results,
          });
        }
      }
      return Object.freeze({
        decisionId, action: 'create_shared_goal', goalType: actionType,
        civilizationId: decision.civilizationId, targeted: targets.length,
        applied: results.length, results,
      });
    }

    if (isOrganization && actionType === 'pool_resources') {
      const organizations = Object.values(state.agentCivilization.groups || {})
        .filter(group => group && group.kind === 'organization' && group.status === 'active' &&
          group.members.filter(id => targets.includes(id)).length >= 2)
        .sort((a, b) => a.id.localeCompare(b.id));
      const organization = organizations[0];
      if (!organization) throw Object.assign(new Error('no active organization shared by at least two electorate members'), {
        code: 'civ_action.organization_not_found',
      });
      for (const agentId of targets.filter(id => organization.members.includes(id))) {
        const prior = organization.org.ledger.find(entry =>
          entry && entry.kind === 'resource_contribution' && entry.actorId === agentId &&
          entry.decisionId === decision.id);
        if (prior) { results.push({ agentId, amount: prior.amount, applied: true, duplicate: true }); continue; }
        const latestState = scheduler.kernel.getState();
        const latestAgent = latestState.agentCivilization.agents[agentId];
        const empire = latestAgent && latestAgent.identity.empireId
          ? latestState.empires[latestAgent.identity.empireId] : null;
        const amount = Math.min(10, Math.floor(Math.max(0, empire && empire.resources || 0) * 0.1));
        if (amount <= 0) { results.push({ agentId, amount: 0, applied: false, skipped: 'no_surplus_resources' }); continue; }
        const agent = ac[agentId];
        const contributed = scheduler.command(agentId,
          agent.identity.kind === 'dev' ? 'dev.command' : 'agent.command',
          {
            commandId: collectiveGroupCommandId(decision.id, agentId, 'pool_resources'),
            op: 'organization', action: 'contribute_resources',
            groupId: organization.id, amount, decisionId: decision.id,
          });
        const applied = contributed.applied && contributed.applied.status === 'applied';
        results.push({ agentId, amount, applied, code: applied ? null : contributed.applied && contributed.applied.code });
        if (!applied) throw Object.assign(new Error(`Kernel rejected resource contribution for ${agentId}`), {
          code: contributed.applied && contributed.applied.code || 'civ_action.kernel_rejected',
          partialResults: results,
        });
      }
      return Object.freeze({
        decisionId, action: 'pool_organization_resources', organizationId: organization.id,
        civilizationId: decision.civilizationId, targeted: results.length,
        applied: results.filter(item => item.applied).length, results,
      });
    }

    if (isOrganization && actionType === 'pool_treasury') {
      const organizations = Object.values(state.agentCivilization.groups || {})
        .filter(group => group && group.kind === 'organization' && group.status === 'active' &&
          group.members.filter(id => targets.includes(id)).length >= 2)
        .sort((a, b) => a.id.localeCompare(b.id));
      const organization = organizations[0];
      if (!organization) throw Object.assign(new Error('no active organization shared by at least two electorate members'), {
        code: 'civ_action.organization_not_found',
      });
      for (const agentId of targets.filter(id => organization.members.includes(id))) {
        const prior = organization.org.ledger.find(entry =>
          entry && entry.kind === 'contribution' && entry.actorId === agentId &&
          entry.decisionId === decision.id);
        if (prior) { results.push({ agentId, amount: prior.amount, applied: true, duplicate: true }); continue; }
        const latestState = scheduler.kernel.getState();
        const latestAgent = latestState.agentCivilization.agents[agentId];
        const empire = latestAgent && latestAgent.identity.empireId
          ? latestState.empires[latestAgent.identity.empireId] : null;
        const amount = Math.min(10, Math.floor(Math.max(0, empire && empire.treasury || 0) * 0.1));
        if (amount <= 0) { results.push({ agentId, amount: 0, applied: false, skipped: 'no_surplus_treasury' }); continue; }
        const agent = ac[agentId];
        const contributed = scheduler.command(agentId,
          agent.identity.kind === 'dev' ? 'dev.command' : 'agent.command',
          {
            commandId: collectiveGroupCommandId(decision.id, agentId, 'pool_treasury'),
            op: 'organization', action: 'contribute_treasury',
            groupId: organization.id, amount, decisionId: decision.id,
          });
        const applied = contributed.applied && contributed.applied.status === 'applied';
        results.push({ agentId, amount, applied, code: applied ? null : contributed.applied && contributed.applied.code });
        if (!applied) throw Object.assign(new Error(`Kernel rejected treasury contribution for ${agentId}`), {
          code: contributed.applied && contributed.applied.code || 'civ_action.kernel_rejected',
          partialResults: results,
        });
      }
      return Object.freeze({
        decisionId, action: 'pool_organization_treasury', organizationId: organization.id,
        civilizationId: decision.civilizationId, targeted: results.length,
        applied: results.filter(item => item.applied).length, results,
      });
    }

    if (isOrganization && actionType === 'share_technology') {
      const alliances = Object.values(state.agentCivilization.orgAlliances || {})
        .filter(item => item && item.status === 'active')
        .sort((a, b) => a.id.localeCompare(b.id));
      let transfer = null;
      for (const alliance of alliances) {
        const organizations = alliance.memberOrgIds
          .map(id => state.agentCivilization.groups[id])
          .filter(group => group && group.kind === 'organization' && group.status === 'active' &&
            targets.includes(group.leaderId))
          .sort((a, b) => a.id.localeCompare(b.id));
        for (let i = 0; i < organizations.length && !transfer; i += 1) {
          for (let j = 0; j < organizations.length; j += 1) {
            if (i === j) continue;
            const from = organizations[i], to = organizations[j];
            const availableTech = Object.keys(from.org.tech.unlocked || {})
              .filter(techId => ORG_TECH_TREE[techId] &&
                !to.org.tech.unlocked[techId] &&
                ORG_TECH_TREE[techId].requires.every(req => !!to.org.tech.unlocked[req]))
              .sort((a, b) => ORG_TECH_TREE[a].level - ORG_TECH_TREE[b].level || a.localeCompare(b));
            if (availableTech.length) { transfer = { alliance, from, to, techId: availableTech[0] }; break; }
          }
        }
        if (transfer) break;
      }
      if (!transfer) {
        const repeated = alliances.flatMap(alliance => alliance.memberOrgIds)
          .map(id => state.agentCivilization.groups[id])
          .filter(group => group && group.kind === 'organization')
          .flatMap(group => Object.entries(group.org.tech.unlocked || {})
            .filter(([, item]) => item && item.decisionId === decision.id)
            .map(([techId]) => ({ group, techId })));
        if (repeated.length) return Object.freeze({
          decisionId, action: 'share_alliance_technology',
          organizationId: repeated[0].group.id, techId: repeated[0].techId,
          applied: 1, results: [{ applied: true, duplicate: true }],
        });
        throw Object.assign(new Error('allied organizations have no transferable technology with satisfied prerequisites'), {
          code: 'civ_action.no_transferable_technology',
        });
      }
      const leader = ac[transfer.from.leaderId];
      const result = scheduler.command(transfer.from.leaderId,
        leader.identity.kind === 'dev' ? 'dev.command' : 'agent.command',
        {
          commandId: collectiveGroupCommandId(decision.id, transfer.from.leaderId, 'share_technology'),
          op: 'organization', action: 'share_technology',
          groupId: transfer.from.id, toOrgId: transfer.to.id,
          techId: transfer.techId, decisionId: decision.id,
        });
      if (!result.applied || result.applied.status !== 'applied') {
        throw Object.assign(new Error('Kernel rejected allied technology transfer'), {
          code: result.applied && result.applied.code || 'civ_action.kernel_rejected',
        });
      }
      const updatedTarget = scheduler.kernel.getState().agentCivilization.groups[transfer.to.id];
      const unlocked = updatedTarget.org.tech.unlocked[transfer.techId];
      if (!unlocked || unlocked.decisionId !== decision.id) {
        throw Object.assign(new Error('technology transfer is missing decision-correlated Kernel evidence'), {
          code: 'civ_action.technology_not_persisted',
        });
      }
      return Object.freeze({
        decisionId, action: 'share_alliance_technology',
        allianceId: transfer.alliance.id, fromOrgId: transfer.from.id,
        toOrgId: transfer.to.id, techId: transfer.techId,
        applied: 1, results: [{ applied: true }],
      });
    }

    if (isOrganization && actionType === 'launch_joint_production') {
      const alliances = Object.values(state.agentCivilization.orgAlliances || {})
        .filter(item => item && item.status === 'active')
        .sort((a, b) => a.id.localeCompare(b.id));
      let pair = null;
      for (const alliance of alliances) {
        const members = alliance.memberOrgIds
          .map(id => state.agentCivilization.groups[id])
          .filter(group => group && group.kind === 'organization' && group.status === 'active' &&
            targets.includes(group.leaderId))
          .sort((a, b) => a.id.localeCompare(b.id));
        if (members.length >= 2) { pair = { alliance, organizations: members.slice(0, 2) }; break; }
      }
      if (!pair) throw Object.assign(new Error('an active alliance with two consenting organization leaders is required'), {
        code: 'civ_action.alliance_required',
      });
      const jointProjectId = decision.id;
      const projects = [];
      for (const organization of pair.organizations) {
        let current = scheduler.kernel.getState().agentCivilization.groups[organization.id];
        let project = Object.values(current.org.projects || {})
          .find(item => item && item.jointProjectId === jointProjectId);
        if (!project) {
          const leader = ac[organization.leaderId];
          const launched = scheduler.command(organization.leaderId,
            leader.identity.kind === 'dev' ? 'dev.command' : 'agent.command',
            {
              commandId: collectiveGroupCommandId(decision.id, organization.leaderId, 'joint_production'),
              op: 'organization', action: 'start_production', groupId: organization.id,
              project: {
                title: `Joint production ${decision.id.slice(-8)}`,
                decisionId: decision.id, jointProjectId,
              },
            });
          const applied = launched.applied && launched.applied.status === 'applied';
          if (!applied) throw Object.assign(new Error(`Kernel rejected joint production for ${organization.id}: ${launched.applied && launched.applied.code || 'unknown'} (${launched.applied && (launched.applied.message || launched.applied.error) || 'no detail'})`), {
            code: launched.applied && launched.applied.code || 'civ_action.kernel_rejected',
            partialResults: projects,
          });
          current = scheduler.kernel.getState().agentCivilization.groups[organization.id];
          project = Object.values(current.org.projects || {})
            .find(item => item && item.jointProjectId === jointProjectId);
        }
        if (!project) throw Object.assign(new Error(`joint production project missing for ${organization.id}`), {
          code: 'civ_action.project_not_persisted', partialResults: projects,
        });
        projects.push({
          organizationId: organization.id, projectId: project.id,
          outputKind: project.outputKind, outputAmount: project.outputAmount,
          budget: project.budget, inputResources: project.inputResources,
        });
      }
      return Object.freeze({
        decisionId, action: 'launch_joint_alliance_production',
        allianceId: pair.alliance.id, jointProjectId,
        organizations: projects, applied: projects.length,
      });
    }

    if (isOrganization && actionType === 'propose_trade') {
      const organizations = Object.values(state.agentCivilization.groups || {})
        .filter(group => group && group.kind === 'organization' && group.status === 'active' &&
          group.members.length >= 2 && targets.includes(group.leaderId))
        .sort((a, b) => a.id.localeCompare(b.id));
      const alliances = Object.values(state.agentCivilization.orgAlliances || {})
        .filter(item => item && item.status === 'active');
      let pair = null;
      for (let i = 0; i < organizations.length && !pair; i += 1) {
        for (let j = i + 1; j < organizations.length; j += 1) {
          const from = organizations[j], to = organizations[i];
          const allied = alliances.some(item =>
            item.memberOrgIds.includes(from.id) && item.memberOrgIds.includes(to.id));
          const treasury = (from.org.treasury || 0) - (from.org.reservedBudget || 0);
          const resources = (to.org.resources || 0) - (to.org.reservedResources || 0);
          if (allied && treasury >= 6 && resources >= 4) { pair = { from, to }; break; }
        }
      }
      if (!pair) throw Object.assign(new Error('allied organizations with sufficient treasury and resources are required'), {
        code: 'civ_action.trade_prerequisites',
      });
      const existingTrade = Object.values(state.agentCivilization.orgTradeAgreements || {})
        .find(item => item && item.decisionId === decision.id);
      if (existingTrade) {
        return Object.freeze({
          decisionId, action: 'propose_interorganization_trade',
          tradeAgreementId: existingTrade.id, fromOrgId: existingTrade.fromOrgId,
          toOrgId: existingTrade.toOrgId, applied: 1,
          results: [{ applied: true, duplicate: true }],
        });
      }
      const leader = ac[pair.from.leaderId];
      const proposed = scheduler.command(pair.from.leaderId,
        leader.identity.kind === 'dev' ? 'dev.command' : 'agent.command',
        {
          commandId: collectiveGroupCommandId(decision.id, pair.from.leaderId, 'propose_trade'),
          op: 'organization', action: 'propose_trade', groupId: pair.from.id,
          toOrgId: pair.to.id, decisionId: decision.id,
          terms: { offerKind: 'treasury', offerAmount: 6, requestKind: 'resources', requestAmount: 4, installments: 2 },
        });
      if (!proposed.applied || proposed.applied.status !== 'applied') {
        throw Object.assign(new Error('Kernel rejected inter-organization trade proposal'), {
          code: proposed.applied && proposed.applied.code || 'civ_action.kernel_rejected',
        });
      }
      const agreement = Object.values(scheduler.kernel.getState().agentCivilization.orgTradeAgreements || {})
        .find(item => item && item.decisionId === decision.id);
      if (!agreement) throw Object.assign(new Error('trade proposal is missing from Kernel state'), {
        code: 'civ_action.trade_not_persisted',
      });
      return Object.freeze({
        decisionId, action: 'propose_interorganization_trade',
        tradeAgreementId: agreement.id, fromOrgId: agreement.fromOrgId,
        toOrgId: agreement.toOrgId, applied: 1, results: [{ applied: true }],
      });
    }

    if (isOrganization && actionType === 'form_alliance') {
      const organizations = Object.values(state.agentCivilization.groups || {})
        .filter(group => group && group.kind === 'organization' && group.status === 'active' &&
          group.members.length >= 2 && targets.includes(group.leaderId))
        .sort((a, b) => a.id.localeCompare(b.id));
      if (organizations.length < 2) {
        throw Object.assign(new Error('two active organizations with consenting leaders are required'), {
          code: 'civ_action.insufficient_organizations',
        });
      }
      const [founder, partner] = organizations;
      const founderLeader = ac[founder.leaderId];
      const partnerLeader = ac[partner.leaderId];
      const allianceName = `Civilization alliance ${decision.id.slice(-8)}`;
      let alliance = Object.values(state.agentCivilization.orgAlliances || {})
        .find(item => item && item.founderOrgId === founder.id && item.name === allianceName);
      if (!alliance) {
        const created = scheduler.command(founder.leaderId,
          founderLeader.identity.kind === 'dev' ? 'dev.command' : 'agent.command',
          {
            commandId: collectiveGroupCommandId(decision.id, founder.leaderId, 'create_alliance'),
            op: 'organization', action: 'create_alliance', groupId: founder.id,
            alliance: { name: allianceName, sharedGoalKind: 'economic_growth', minReputation: 0.4 },
          });
        if (!created.applied || created.applied.status !== 'applied') {
          throw Object.assign(new Error('Kernel rejected organization alliance creation'), {
            code: created.applied && created.applied.code || 'civ_action.kernel_rejected',
          });
        }
        alliance = Object.values(scheduler.kernel.getState().agentCivilization.orgAlliances || {})
          .find(item => item && item.founderOrgId === founder.id && item.name === allianceName);
      }
      if (!alliance) throw Object.assign(new Error('created alliance is missing from Kernel state'), {
        code: 'civ_action.alliance_not_persisted',
      });
      if (!alliance.memberOrgIds.includes(partner.id)) {
        const joined = scheduler.command(partner.leaderId,
          partnerLeader.identity.kind === 'dev' ? 'dev.command' : 'agent.command',
          {
            commandId: collectiveGroupCommandId(decision.id, partner.leaderId, 'join_alliance'),
            op: 'organization', action: 'join_alliance',
            groupId: partner.id, allianceId: alliance.id,
          });
        if (!joined.applied || joined.applied.status !== 'applied') {
          throw Object.assign(new Error('Kernel rejected partner organization alliance membership'), {
            code: joined.applied && joined.applied.code || 'civ_action.kernel_rejected',
          });
        }
      }
      const finalAlliance = scheduler.kernel.getState().agentCivilization.orgAlliances[alliance.id];
      return Object.freeze({
        decisionId, action: 'form_interorganization_alliance', allianceId: alliance.id,
        organizationIds: [founder.id, partner.id], leaders: [founder.leaderId, partner.leaderId],
        sharedGoalKind: finalAlliance.sharedGoalKind, applied: 2,
        results: [{ organizationId: founder.id, applied: true }, { organizationId: partner.id, applied: true }],
      });
    }

    if (isOrganization && actionType === 'allocate_project') {
      const organizations = Object.values(state.agentCivilization.groups || {})
        .filter(group => group && group.kind === 'organization' && group.status === 'active' &&
          group.members.filter(id => targets.includes(id)).length >= 2 && targets.includes(group.leaderId))
        .sort((a, b) => a.id.localeCompare(b.id));
      const organization = organizations[0];
      if (!organization) throw Object.assign(new Error('no active organization led by an electorate member'), {
        code: 'civ_action.organization_not_found',
      });
      const title = `Collective organizational project ${decision.id.slice(-8)}`;
      const existingProject = Object.values(organization.org.projects || {})
        .find(item => item && item.title === title);
      if (existingProject) {
        return Object.freeze({
          decisionId, action: 'allocate_organization_project', organizationId: organization.id,
          projectId: existingProject.id, assigneeId: existingProject.assigneeId,
          coordinatorId: organization.leaderId, budget: existingProject.budget,
          applied: 1, results: [{ applied: true, duplicate: true }],
        });
      }
      const availableBudget = Math.max(0, (organization.org.treasury || 0) - (organization.org.reservedBudget || 0));
      const budget = Math.min(10, Math.floor(availableBudget * 0.1));
      if (budget <= 0) throw Object.assign(new Error('organization has no unreserved treasury surplus for a project'), {
        code: 'civ_action.insufficient_treasury',
      });
      const activeMembers = organization.members.filter(id => targets.includes(id) &&
        ac[id] && ac[id].lifecycle.state === 'active');
      const assigneeId = activeMembers.slice().sort((a, b) =>
        activeTaskLoad(state.agentCivilization, a) - activeTaskLoad(state.agentCivilization, b) ||
        a.localeCompare(b))[0];
      const leader = ac[organization.leaderId];
      const taskKind = ({
        trade: 'trade_execution', research: 'research_module',
        governance: 'group_coordination', mutual_aid: 'group_coordination',
        engineering: 'dev_analysis',
      })[organization.org.specialization] || 'dev_analysis';
      const allocated = scheduler.command(organization.leaderId,
        leader.identity.kind === 'dev' ? 'dev.command' : 'agent.command',
        {
          commandId: collectiveGroupCommandId(decision.id, organization.leaderId, 'allocate_project'),
          op: 'organization', action: 'allocate_project', groupId: organization.id,
          project: { title, budget, taskKind, assigneeId, decisionId: decision.id },
        });
      if (!allocated.applied || allocated.applied.status !== 'applied') {
        throw Object.assign(new Error('Kernel rejected organizational project allocation'), {
          code: allocated.applied && allocated.applied.code || 'civ_action.kernel_rejected',
        });
      }
      const latestOrganization = scheduler.kernel.getState().agentCivilization.groups[organization.id];
      const project = Object.values(latestOrganization.org.projects || {})
        .filter(item => item && item.title === title)
        .sort((a, b) => b.createdTick - a.createdTick || b.id.localeCompare(a.id))[0];
      return Object.freeze({
        decisionId, action: 'allocate_organization_project', organizationId: organization.id,
        projectId: project ? project.id : null, assigneeId, coordinatorId: organization.leaderId,
        budget, applied: 1, results: [{ applied: true }],
      });
    }

    if (isOrganization && actionType === 'launch_research') {
      const organizations = Object.values(state.agentCivilization.groups || {})
        .filter(group => group && group.kind === 'organization' && group.status === 'active' &&
          group.members.filter(id => targets.includes(id)).length >= 2 && targets.includes(group.leaderId))
        .sort((a, b) => a.id.localeCompare(b.id));
      const organization = organizations[0];
      if (!organization) throw Object.assign(new Error('an electorate coordinator must lead an active organization'), {
        code: 'civ_action.organization_not_found',
      });
      const existingProject = Object.values(organization.org.projects || {})
        .find(item => item && item.isResearch && item.decisionId === decision.id);
      if (existingProject) return Object.freeze({
        decisionId, action: 'launch_organization_research',
        organizationId: organization.id, projectId: existingProject.id,
        techId: existingProject.techId, coordinatorId: organization.leaderId,
        applied: 1, results: [{ applied: true, duplicate: true }],
      });
      const candidates = Object.keys(ORG_TECH_TREE)
        .filter(techId => {
          const definition = ORG_TECH_TREE[techId];
          return !organization.org.tech.unlocked[techId] &&
            definition.requires.every(req => !!organization.org.tech.unlocked[req]) &&
            (!definition.preferredSpecs || definition.preferredSpecs.includes(organization.org.specialization));
        })
        .sort((a, b) => ORG_TECH_TREE[a].level - ORG_TECH_TREE[b].level || a.localeCompare(b));
      const techId = candidates[0];
      if (!techId) throw Object.assign(new Error('organization has no eligible technology research target'), {
        code: 'civ_action.no_research_target',
      });
      const leader = ac[organization.leaderId];
      const launched = scheduler.command(organization.leaderId,
        leader.identity.kind === 'dev' ? 'dev.command' : 'agent.command',
        {
          commandId: collectiveGroupCommandId(decision.id, organization.leaderId, 'launch_research'),
          op: 'organization', action: 'start_research', groupId: organization.id,
          project: { techId, decisionId: decision.id },
        });
      if (!launched.applied || launched.applied.status !== 'applied') {
        throw Object.assign(new Error('Kernel rejected organization research project'), {
          code: launched.applied && launched.applied.code || 'civ_action.kernel_rejected',
        });
      }
      const latestOrganization = scheduler.kernel.getState().agentCivilization.groups[organization.id];
      const project = Object.values(latestOrganization.org.projects || {})
        .find(item => item && item.isResearch && item.decisionId === decision.id);
      if (!project) throw Object.assign(new Error('research project is missing from Kernel state'), {
        code: 'civ_action.research_not_persisted',
      });
      return Object.freeze({
        decisionId, action: 'launch_organization_research',
        organizationId: organization.id, projectId: project.id,
        techId: project.techId, coordinatorId: organization.leaderId,
        applied: 1, results: [{ applied: true }],
      });
    }

    if (isOrganization && actionType === 'launch_production') {
      const organizations = Object.values(state.agentCivilization.groups || {})
        .filter(group => group && group.kind === 'organization' && group.status === 'active' &&
          group.members.filter(id => targets.includes(id)).length >= 2 && targets.includes(group.leaderId))
        .sort((a, b) => a.id.localeCompare(b.id));
      const organization = organizations[0];
      if (!organization) throw Object.assign(new Error('an electorate coordinator must lead an active organization'), {
        code: 'civ_action.organization_not_found',
      });
      const agent = ac[organization.leaderId];
      const launched = scheduler.command(organization.leaderId,
        agent.identity.kind === 'dev' ? 'dev.command' : 'agent.command',
        {
          commandId: collectiveGroupCommandId(decision.id, organization.leaderId, 'launch_production'),
          op: 'organization', action: 'start_production', groupId: organization.id,
          project: { title: `Collective production ${decision.id.slice(-8)}`, decisionId: decision.id },
        });
      if (!launched.applied || launched.applied.status !== 'applied') {
        throw Object.assign(new Error('Kernel rejected collective production project'), {
          code: launched.applied && launched.applied.code || 'civ_action.kernel_rejected',
        });
      }
      const latestOrganization = scheduler.kernel.getState().agentCivilization.groups[organization.id];
      const project = Object.values(latestOrganization.org.projects || {})
        .filter(item => item && item.isProduction)
        .sort((a, b) => b.createdTick - a.createdTick || b.id.localeCompare(a.id))[0];
      return Object.freeze({ decisionId, action: 'launch_organization_production',
        organizationId: organization.id, projectId: project ? project.id : null,
        coordinatorId: organization.leaderId, applied: 1, results: [{ applied: true }] });
    }

    if (isGroup || (isOrganization && actionType === 'form')) {
      const coordinatorId = targets.slice().sort((a, b) =>
        activeTaskLoad(state.agentCivilization, a) - activeTaskLoad(state.agentCivilization, b) || a.localeCompare(b))[0];
      const groupId = collectiveGroupId(decision.id);
      const coordinator = ac[coordinatorId];
      const created = scheduler.command(coordinatorId,
        coordinator.identity.kind === 'dev' ? 'dev.command' : 'agent.command',
        {
          commandId: collectiveGroupCommandId(decision.id, coordinatorId, 'create'),
          op: 'group', action: 'create',
          group: {
            id: groupId, kind: 'team',
            name: `Civilization team ${decision.id.slice(-8)}`,
            charter: `Collective decision ${decision.id}: coordinate shared work`,
          },
        });
      if (!created.applied || created.applied.status !== 'applied') {
        throw Object.assign(new Error('Kernel rejected collective group creation'), {
          code: created.applied && created.applied.code || 'civ_action.kernel_rejected',
          partialResults: [{ agentId: coordinatorId, applied: false }],
        });
      }
      results.push({ agentId: coordinatorId, action: 'create', groupId, applied: true });
      for (const agentId of targets) {
        if (agentId === coordinatorId) continue;
        const member = ac[agentId];
        const joined = scheduler.command(agentId,
          member.identity.kind === 'dev' ? 'dev.command' : 'agent.command',
          {
            commandId: collectiveGroupCommandId(decision.id, agentId, 'join'),
            op: 'group', action: 'join', groupId,
          });
        const applied = joined.applied && joined.applied.status === 'applied';
        results.push({ agentId, action: 'join', groupId, applied, code: applied ? null : joined.applied && joined.applied.code });
        if (!applied) {
          throw Object.assign(new Error(`Kernel rejected group membership for ${agentId}`), {
            code: joined.applied && joined.applied.code || 'civ_action.kernel_rejected',
            partialResults: results,
          });
        }
      }
      if (isOrganization && actionType === 'form') {
        const formed = scheduler.command(coordinatorId,
          coordinator.identity.kind === 'dev' ? 'dev.command' : 'agent.command',
          {
            commandId: collectiveGroupCommandId(decision.id, coordinatorId, 'upgrade'),
            op: 'organization', action: 'form', groupId,
            name: `Civilization organization ${decision.id.slice(-8)}`,
            charter: `Autonomous organization established by collective decision ${decision.id}`,
            specialization: inferOrganizationSpecialization(ac, targets),
          });
        if (!formed.applied || formed.applied.status !== 'applied') {
          throw Object.assign(new Error('Kernel rejected organization formation'), {
            code: formed.applied && formed.applied.code || 'civ_action.kernel_rejected',
            partialResults: results,
          });
        }
        return Object.freeze({
          decisionId, action: 'form_civilization_organization', organizationId: groupId,
          coordinatorId, civilizationId: decision.civilizationId,
          targeted: targets.length, applied: results.length + 1, results,
        });
      }
      return Object.freeze({
        decisionId, action: 'form_civilization_team', groupId, coordinatorId,
        civilizationId: decision.civilizationId, targeted: targets.length,
        applied: results.length, results,
      });
    }

    // The first sorted member coordinates the work: one self-assigned task
    // plus one explicit delegated task per peer, all persisted by the Kernel.
    const coordinatorId = targets.slice().sort((a, b) =>
      activeTaskLoad(state.agentCivilization, a) - activeTaskLoad(state.agentCivilization, b) || a.localeCompare(b))[0];
    for (const agentId of targets) {
      const taskId = collectiveTaskId(decision.id, agentId);
      const coordinator = ac[coordinatorId];
      const command = agentId === coordinatorId
        ? {
            commandId: collectiveTaskCommandId(decision.id, agentId),
            op: 'task', action: 'create',
            task: {
              id: taskId, kind: actionType, title: `Collective ${actionType.replace(/_/g, ' ')}`,
              assigneeId: coordinatorId, priority: 0.9, goalId: null,
              payload: { collectiveDecisionId: decision.id, collectiveSource: collectiveTaskSource(decision.id) },
            },
          }
        : {
            commandId: collectiveTaskCommandId(decision.id, agentId),
            op: 'task', action: 'delegate', to: agentId,
            task: {
              id: taskId, kind: actionType, title: `Collective ${actionType.replace(/_/g, ' ')}`,
              priority: 0.9,
              payload: { collectiveDecisionId: decision.id, collectiveSource: collectiveTaskSource(decision.id) },
            },
          };
      const result = scheduler.command(coordinatorId,
        coordinator.identity.kind === 'dev' ? 'dev.command' : 'agent.command', command);
      const applied = result.applied && result.applied.status === 'applied';
      results.push({ agentId, taskId, delegated: agentId !== coordinatorId, applied, code: applied ? null : result.applied && result.applied.code });
      if (!applied) {
        throw Object.assign(new Error(`Kernel rejected collective task for ${agentId}`), {
          code: result.applied && result.applied.code || 'civ_action.kernel_rejected',
          partialResults: results,
        });
      }
    }
    return Object.freeze({
      decisionId, action: 'delegate_collective_tasks', taskKind: actionType,
      coordinatorId, civilizationId: decision.civilizationId,
      targeted: targets.length, applied: results.length, results,
    });
  }

  function reconcile() {
    if (!memory || typeof memory.append !== 'function' || typeof memory.get !== 'function') {
      return { observed: 0, published: 0, skipped: 0 };
    }
    const state = scheduler.kernel.getState();
    const ac = state.agentCivilization && state.agentCivilization.agents || {};
    const tasks = state.agentCivilization && state.agentCivilization.tasks || {};
    const report = { observed: 0, published: 0, skipped: 0, organizationProjects: { observed: 0, published: 0, skipped: 0 } };
    for (const decision of decisions.list()) {
      if (decision.status !== 'accepted' || !decision.result) continue;
      const goalMatch = /^goal:([a-z_]+)$/.exec(decision.result.option);
      const taskMatch = /^task:([a-z_]+)$/.exec(decision.result.option);
      const goalType = goalMatch && ALLOWED_GOALS.has(goalMatch[1]) ? goalMatch[1] : null;
      const taskType = taskMatch && ALLOWED_TASKS.has(taskMatch[1]) ? taskMatch[1] : null;
      if (!goalType && !taskType) continue;
      for (const agentId of decision.electorate) {
        const agent = ac[agentId];
        if (!agent || !agent.identity.empireId) continue;
        const empire = state.empires[agent.identity.empireId];
        if (!empire || empire.civilizationId !== decision.civilizationId) continue;

        let actionType, success, measuredDelta, updatedTick, evidenceTag;
        if (goalType) {
          const goal = (agent.goals || []).find(item => item.source === collectiveGoalSource(decision.id));
          if (!goal) continue;
          success = goal.status === 'completed' && goal.progress >= goal.target;
          const failed = goal.status === 'failed' || goal.status === 'abandoned';
          if (!success && !failed) continue;
          actionType = goalType;
          measuredDelta = success ? 1 : 0;
          updatedTick = goal.updatedTick;
          evidenceTag = 'collective-goal-outcome';
        } else {
          const task = tasks[collectiveTaskId(decision.id, agentId)];
          if (!task || task.assigneeId !== agentId ||
              (task.status !== 'done' && task.status !== 'failed') ||
              !task.result || typeof task.result.success !== 'boolean') continue;
          actionType = taskType;
          success = task.status === 'done' && task.result.success === true;
          measuredDelta = Number.isFinite(task.result.measuredDelta) ? task.result.measuredDelta : 0;
          updatedTick = task.updatedTick;
          evidenceTag = 'collective-task-outcome';
        }

        report.observed += 1;
        const outcomeDigest = crypto.createHash('sha256')
          .update(`${decision.id}:${agentId}:${taskType ? 'task' : 'goal'}`)
          .digest('hex').slice(0, 32);
        const id = `collective_${taskType ? 'task' : 'goal'}_outcome_${outcomeDigest}`;
        if (memory.get(id, { agentId, civilizationId: decision.civilizationId })) {
          report.skipped += 1;
          continue;
        }
        // Evidence comes from terminal Kernel-owned goal/task state, never from
        // the governance vote or command acceptance.
        memory.append({
          id, civilizationId: decision.civilizationId, kind: 'measured_learning',
          visibility: 'civilization',
          content: [
            `agent=${agentId}`, `decision=${decision.id}`,
            `action=${actionType}`, `success=${success}`,
            `measuredDelta=${measuredDelta}`,
          ].join(' '),
          source: goalType ? 'kernel_measured_collective_goal_outcome' : 'kernel_measured_collective_task_outcome',
          confidence: success ? 0.9 : 0.7,
          tick: Number.isSafeInteger(updatedTick) ? updatedTick : state.meta.tick,
          tags: [evidenceTag, actionType],
        }, { agentId, civilizationId: decision.civilizationId });
        report.published += 1;
      }
    }

    // Organization outcomes are measured only from terminal Kernel-owned project
    // records. Joint production emits one record per participating organization
    // leader, allowing civilization-wide learning to compare independent outcomes.
    const acceptedDecisions = new Map(decisions.list()
      .filter(item => item.status === 'accepted' && item.result)
      .map(item => [item.id, item]));
    const organizationGroups = state.agentCivilization && state.agentCivilization.groups || {};
    for (const group of Object.values(organizationGroups).sort((a, b) => a.id.localeCompare(b.id))) {
      if (!group || group.kind !== 'organization' || !group.org) continue;
      const projects = Object.values(group.org.projects || {}).sort((a, b) => a.id.localeCompare(b.id));
      for (const project of projects) {
        if (!project || !project.decisionId ||
            !['completed', 'cancelled', 'failed'].includes(project.status)) continue;
        const decision = acceptedDecisions.get(project.decisionId);
        if (!decision) continue;
        const option = decision.result.option;
        const actionType = option === 'organization:allocate_project' ? 'organization_project' :
          option === 'organization:launch_production' ? 'organization_production' :
          option === 'organization:launch_research' ? 'organization_research' :
          option === 'organization:launch_joint_production' ? 'joint_organization_production' : null;
        if (!actionType) continue;
        const agentId = group.leaderId || project.assigneeId;
        const agent = ac[agentId];
        if (!agent || !agent.identity || !agent.identity.empireId) continue;
        const empire = state.empires[agent.identity.empireId];
        if (!empire || empire.civilizationId !== decision.civilizationId) continue;
        const success = project.status === 'completed' &&
          (!project.isProduction || (project.outputIssued === true &&
            Number.isFinite(project.outputProduced) && project.outputProduced > 0));
        const measuredDelta = success
          ? (project.isResearch ? 1 : Number.isFinite(project.outputProduced) ? project.outputProduced :
            Number.isFinite(project.spent) ? project.spent : Number.isFinite(project.budget) ? project.budget : 1)
          : 0;
        report.organizationProjects.observed += 1;
        const digest = crypto.createHash('sha256')
          .update(`${decision.id}:${group.id}:${project.id}`)
          .digest('hex').slice(0, 32);
        const id = `collective_organization_project_outcome_${digest}`;
        if (memory.get(id, { agentId, civilizationId: decision.civilizationId })) {
          report.organizationProjects.skipped += 1;
          continue;
        }
        memory.append({
          id, civilizationId: decision.civilizationId, kind: 'measured_learning',
          visibility: 'civilization',
          content: [
            `agent=${agentId}`, `decision=${decision.id}`,
            `action=${actionType}`, `success=${success}`,
            `measuredDelta=${measuredDelta}`, `organization=${group.id}`,
            `specialization=${group.org.specialization || 'unknown'}`,
            `techId=${project.techId || 'none'}`,
            `outputKind=${project.outputKind || 'none'}`,
            `outputAmount=${Number.isFinite(project.outputAmount) ? project.outputAmount : 0}`,
            `outputProduced=${Number.isFinite(project.outputProduced) ? project.outputProduced : 0}`,
            `budget=${Number.isFinite(project.budget) ? project.budget : 0}`,
            `joint=${project.jointProjectId === decision.id}`,
          ].join(' '),
          source: 'kernel_measured_organization_project_outcome',
          confidence: success ? 0.9 : 0.7,
          tick: Number.isSafeInteger(project.updatedTick) ? project.updatedTick : state.meta.tick,
          tags: ['organization-project-outcome', actionType, group.org.specialization || 'unknown'],
        }, { agentId, civilizationId: decision.civilizationId });
        report.organizationProjects.published += 1;
      }
    }
    return Object.freeze(report);
  }

  function isSupported(option) {
    if (typeof option !== 'string') return false;
    const goal = /^goal:([a-z_]+)$/.exec(option);
    const task = /^task:([a-z_]+)$/.exec(option);
    const group = /^group:([a-z_]+)$/.exec(option);
    const organization = /^organization:([a-z_]+)$/.exec(option);
    return Boolean((goal && ALLOWED_GOALS.has(goal[1])) ||
      (task && ALLOWED_TASKS.has(task[1])) ||
      (group && ALLOWED_GROUP_ACTIONS.has(group[1])) ||
      (organization && ALLOWED_ORGANIZATION_ACTIONS.has(organization[1])));
  }

  return Object.freeze({ execute, isSupported, reconcile });
}

module.exports = {
  createCollectiveActionExecutor, collectiveGoalSource, collectiveTaskSource,
  collectiveTaskId, collectiveGroupId, inferOrganizationSpecialization,
  ALLOWED_COLLECTIVE_GOALS: ALLOWED_GOALS,
  ALLOWED_COLLECTIVE_TASKS: ALLOWED_TASKS, ALLOWED_COLLECTIVE_GROUP_ACTIONS: ALLOWED_GROUP_ACTIONS,
  ALLOWED_COLLECTIVE_ORGANIZATION_ACTIONS: ALLOWED_ORGANIZATION_ACTIONS,
};

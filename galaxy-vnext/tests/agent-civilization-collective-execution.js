'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { SimulationKernel } = require('../kernel');
const { AgentScheduler } = require('../agents/scheduler');
const { buildMemoryContext, memoryScoreAdjustment } = require('../agents/decisionEngine');
const { createPersistentCivilizationMemory } = require('../civilization/persistentMemory');
const { createCollectiveKnowledge } = require('../civilization/collectiveKnowledge');
const { createCollectiveDecisionEngine } = require('../civilization/collectiveDecision');
const { createCollectiveActionExecutor, collectiveGoalSource, inferOrganizationSpecialization } = require('../civilization/collectiveActionExecutor');
const { createCollectiveGovernance } = require('../civilization/collectiveGovernance');
const { createCivilizationLearningCycle } = require('../civilization/learningCycle');

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'galaxy-collective-execution-'));
assert.equal(inferOrganizationSpecialization({
  'specialist-research-a': { skills: { module_research: { level: 3 } } },
  'specialist-research-b': { skills: { research: { level: 2 } } },
}, ['specialist-research-a', 'specialist-research-b']), 'research');
let kernel;
async function main() {
try {
  kernel = new SimulationKernel({ dataDir: path.join(root, 'kernel') }).init({
    seed: 'collective-execution-test', worldId: 'collective-execution-world',
  });
  const operator = { role: 'operator', sourceKind: 'api', sourceId: 'test', tokenId: 'collective-execution-test', scopes: [] };
  function submit(commandId, type, payload) {
    const result = kernel.submitCommand({ commandId, type, payload }, operator);
    assert.equal(result.applied.status, 'applied', result.applied.code);
    return result;
  }
  submit('create-civilization', 'civilization.create', { civilizationId: 'execution-civ', name: 'Execution Civilization' });
  submit('create-empire', 'empire.create', { empireId: 'execution-emp', name: 'Execution Empire A', civilizationId: 'execution-civ' });
  submit('create-empire-b', 'empire.create', { empireId: 'execution-emp-b', name: 'Execution Empire B', civilizationId: 'execution-civ' });
  const scheduler = new AgentScheduler(kernel);
  for (const agentId of ['execution-agent-a', 'execution-agent-b']) {
    submit('create-' + agentId, 'agent.create', { agentId, name: agentId, empireId: agentId.endsWith('-b') ? 'execution-emp-b' : 'execution-emp' });
    const spawned = scheduler.command(agentId, 'agent.command', { op: 'spawn', kind: 'world' });
    assert.equal(spawned.applied.status, 'applied', spawned.applied.code);
  }

  const memory = createPersistentCivilizationMemory({ statePath: path.join(root, 'memory.json') });
  memory.append({
    id: 'collective-trade-evidence', civilizationId: 'execution-civ',
    kind: 'collective_knowledge', visibility: 'civilization',
    content: 'action=trade samples=4 success_rate=0.7500 mean_delta=0.3000 contributors=execution-agent-a,execution-agent-b',
    source: 'test', confidence: 0.85, tick: 1, tags: ['collective-learning', 'trade'],
  }, { agentId: 'execution-agent-a', civilizationId: 'execution-civ' });
  scheduler.civilizationMemory = memory;
  const importedCount = scheduler._syncCollectiveKnowledge('execution-agent-a');
  assert.equal(importedCount, 1);
  const importedState = kernel.getState();
  const allKnowledge = Object.values(importedState.agentCivilization.agents).flatMap(a => a.memory.knowledge);
  const collectiveFact = allKnowledge.find(item => item.topic === 'trade' && item.content.includes('success_rate=0.7500'));
  assert.ok(collectiveFact);
  const planningAgent = Object.values(importedState.agentCivilization.agents)
    .find(agent => agent.memory.knowledge.some(item => item.id === collectiveFact.id));
  const planningContext = buildMemoryContext(planningAgent, 'trade');
  const collectiveScore = memoryScoreAdjustment('trade', planningContext);
  assert.ok(collectiveScore.delta > 0);
  assert.match(collectiveScore.reason, /collective:4@0.75/);

  const collective = createCollectiveKnowledge({ kernel, memory });
  const decisionFile = path.join(root, 'decisions.json');
  const decisions = createCollectiveDecisionEngine({ statePath: decisionFile });
  const executor = createCollectiveActionExecutor({ scheduler, decisions, memory });
  const governance = createCollectiveGovernance({ decisions, executor });
  const decision = governance.create({
    id: 'decision-execution-goal', civilizationId: 'execution-civ',
    topic: 'shared economic priority',
    options: ['goal:research_technology', 'goal:gather_resources'],
    quorum: 2, threshold: 0.66, tick: kernel.getState().meta.tick,
  }, ['execution-agent-a', 'execution-agent-b']);
  const firstVote = governance.vote(decision.id, 'execution-agent-a', 'goal:research_technology', 2);
  assert.equal(firstVote.execution, null);
  const finalVote = governance.vote(decision.id, 'execution-agent-b', 'goal:research_technology', 2);
  assert.equal(finalVote.decision.status, 'accepted');
  const executed = finalVote.execution;
  assert.equal(executed.applied, 2);
  for (const agentId of ['execution-agent-a', 'execution-agent-b']) {
    const agent = kernel.getState().agentCivilization.agents[agentId];
    assert.ok(agent.goals.some(goal => goal.type === 'research_technology' && goal.source === collectiveGoalSource('decision-execution-goal')));
  }
  const repeated = executor.execute(decision.id);
  assert.equal(repeated.applied, 2);
  for (const agentId of ['execution-agent-a', 'execution-agent-b']) {
    const agent = kernel.getState().agentCivilization.agents[agentId];
    assert.equal(agent.goals.filter(goal => goal.source === collectiveGoalSource('decision-execution-goal')).length, 1);
  }

  // Execute actual research actions. The world action applies measured tech_delta
  // to the Kernel-owned collective goal; no manual completion is fabricated.
  for (const agentId of ['execution-agent-a', 'execution-agent-b']) {
    const acted = scheduler.command(agentId, 'agent.command', {
      op: 'act', action: { type: 'research', decisionId: `collective-research-${agentId}` },
    });
    assert.equal(acted.applied.status, 'applied', acted.applied.code);
    const afterResearch = kernel.getState().agentCivilization.agents[agentId];
    assert.equal(afterResearch.status.lastActionResult.success, true);
    const goal = afterResearch.goals
      .find(item => item.source === collectiveGoalSource('decision-execution-goal'));
    assert.equal(goal.status, 'completed');
    assert.ok(goal.progress >= goal.target);
  }
  const learning = createCivilizationLearningCycle({
    scheduler, memory, collectiveKnowledge: collective, collectiveActionExecutor: executor,
  });
  const feedback = await learning.runTick({ maxAgents: 0 });
  assert.equal(feedback.collectiveActionOutcomes.published, 2);
  const retryFeedback = executor.reconcile();
  assert.equal(retryFeedback.published, 0);
  assert.equal(retryFeedback.skipped, 2);
  const feedbackKnowledge = memory.query({
    civilizationId: 'execution-civ', kind: 'collective_knowledge', limit: 100,
  }, { agentId: 'execution-agent-a', civilizationId: 'execution-civ' });
  assert.ok(feedbackKnowledge.some(entry =>
    entry.content.includes('action=research_technology') && entry.content.includes('samples=2') &&
    entry.content.includes('success_rate=1.0000')));
  const refreshedImport = scheduler._syncCollectiveKnowledge('execution-agent-a');
  assert.equal(refreshedImport, 1);
  const refreshedAgent = kernel.getState().agentCivilization.agents['execution-agent-a'];
  const refreshedScore = memoryScoreAdjustment('research_technology',
    buildMemoryContext(refreshedAgent, 'research technology'));
  assert.ok(refreshedScore.delta > 0);
  assert.match(refreshedScore.reason, /collective:2@1.00/);

  const unmeasuredDecision = governance.create({
    id: 'decision-unmeasured-goal', civilizationId: 'execution-civ',
    topic: 'pending action outcome guard',
    options: ['goal:research_technology', 'goal:gather_resources'],
    quorum: 2, threshold: 0.66, tick: kernel.getState().meta.tick,
  }, ['execution-agent-a', 'execution-agent-b']);
  governance.vote(unmeasuredDecision.id, 'execution-agent-a', 'goal:gather_resources', 3);
  governance.vote(unmeasuredDecision.id, 'execution-agent-b', 'goal:gather_resources', 3);
  for (const agentId of ['execution-agent-a', 'execution-agent-b']) {
    const goal = kernel.getState().agentCivilization.agents[agentId].goals
      .find(item => item.source === collectiveGoalSource(unmeasuredDecision.id));
    const manuallyClosed = scheduler.command(agentId, 'agent.command', {
      op: 'goal', action: 'complete', goalId: goal.id,
    });
    assert.equal(manuallyClosed.applied.status, 'applied', manuallyClosed.applied.code);
  }
  const unmeasured = executor.reconcile();
  assert.equal(unmeasured.published, 0);
  assert.equal(memory.query({
    civilizationId: 'execution-civ', kind: 'measured_learning', limit: 100,
  }, { agentId: 'execution-agent-a', civilizationId: 'execution-civ' })
    .filter(entry => entry.source === 'kernel_measured_collective_goal_outcome').length, 2);

  const seededLoad = scheduler.command('execution-agent-a', 'agent.command', {
    op: 'task', action: 'create',
    task: { id: 'preexisting-agent-a-load', kind: 'share_knowledge', assigneeId: 'execution-agent-a' },
  });
  assert.equal(seededLoad.applied.status, 'applied', seededLoad.applied.code);
  const taskDecision = governance.create({
    id: 'decision-collective-task', civilizationId: 'execution-civ',
    topic: 'coordinate a shared research work package',
    options: ['task:research_module', 'task:share_knowledge'],
    quorum: 2, threshold: 0.66, tick: kernel.getState().meta.tick,
  }, ['execution-agent-a', 'execution-agent-b']);
  governance.vote(taskDecision.id, 'execution-agent-a', 'task:research_module', 4);
  const delegated = governance.vote(taskDecision.id, 'execution-agent-b', 'task:research_module', 4);
  assert.equal(delegated.decision.status, 'accepted');
  assert.equal(delegated.execution.action, 'delegate_collective_tasks');
  assert.equal(delegated.execution.applied, 2);
  const taskState = kernel.getState().agentCivilization;
  const coordinatorTasks = taskState.agents['execution-agent-a'].tasks
    .map(id => taskState.tasks[id]).filter(task => task && task.payload.collectiveDecisionId === taskDecision.id);
  const peerTasks = taskState.agents['execution-agent-b'].tasks
    .map(id => taskState.tasks[id]).filter(task => task && task.payload.collectiveDecisionId === taskDecision.id);
  assert.equal(coordinatorTasks.length, 1);
  assert.equal(peerTasks.length, 1);
  assert.equal(coordinatorTasks[0].status, 'assigned');
  assert.equal(coordinatorTasks[0].assigneeId, 'execution-agent-a');
  assert.equal(coordinatorTasks[0].creatorId, 'execution-agent-b');
  assert.equal(coordinatorTasks[0].delegatedFrom, 'execution-agent-b');
  assert.ok(coordinatorTasks[0].payload.delegationMessageId);
  assert.equal(peerTasks[0].status, 'assigned');
  assert.equal(peerTasks[0].assigneeId, 'execution-agent-b');
  assert.equal(peerTasks[0].creatorId, 'execution-agent-b');
  assert.equal(peerTasks[0].delegatedFrom, null);
  const repeatedTasks = executor.execute(taskDecision.id);
  assert.equal(repeatedTasks.applied, 2);
  const afterRetry = kernel.getState().agentCivilization;
  assert.equal(Object.values(afterRetry.tasks).filter(task =>
    task && task.payload.collectiveDecisionId === taskDecision.id).length, 2);

  for (const agentId of ['execution-agent-a', 'execution-agent-b']) {
    const task = Object.values(kernel.getState().agentCivilization.tasks)
      .find(item => item.payload.collectiveDecisionId === taskDecision.id && item.assigneeId === agentId);
    const finished = scheduler.command(agentId, 'agent.command', {
      op: 'task', action: 'finish', taskId: task.id,
      result: { success: true, summary: 'research module work package completed', measuredDelta: 2 },
    });
    assert.equal(finished.applied.status, 'applied', finished.applied.code);
  }
  const taskLearning = await learning.runTick({ maxAgents: 0 });
  assert.equal(taskLearning.collectiveActionOutcomes.published, 2);
  assert.equal(executor.reconcile().skipped, 4);
  assert.ok(taskLearning.collectiveKnowledge.consolidated >= 1);
  collective.consolidate({ civilizationId: 'execution-civ' });
  const sharedTaskEvidence = memory.query({
    civilizationId: 'execution-civ', kind: 'collective_knowledge', limit: 100,
  }, { agentId: 'execution-agent-a', civilizationId: 'execution-civ' });
  assert.ok(sharedTaskEvidence.some(entry =>
    entry.content.includes('action=research_module') && entry.content.includes('samples=2') &&
    entry.content.includes('success_rate=1.0000')));

  const groupDecision = governance.create({
    id: 'decision-form-civilization-team', civilizationId: 'execution-civ',
    topic: 'form a durable working team',
    options: ['group:form_team', 'task:share_knowledge'],
    quorum: 2, threshold: 0.66, tick: kernel.getState().meta.tick,
  }, ['execution-agent-a', 'execution-agent-b']);
  governance.vote(groupDecision.id, 'execution-agent-a', 'group:form_team', 5);
  const formed = governance.vote(groupDecision.id, 'execution-agent-b', 'group:form_team', 5);
  assert.equal(formed.decision.status, 'accepted');
  assert.equal(formed.execution.action, 'form_civilization_team');
  assert.equal(formed.execution.coordinatorId, 'execution-agent-b');
  const formedGroup = kernel.getState().agentCivilization.groups[formed.execution.groupId];
  assert.ok(formedGroup);
  assert.equal(formedGroup.kind, 'team');
  assert.equal(formedGroup.leaderId, 'execution-agent-b');
  assert.deepEqual(formedGroup.members.slice().sort(), ['execution-agent-a', 'execution-agent-b']);
  const groupRetry = executor.execute(groupDecision.id);
  assert.equal(groupRetry.groupId, formedGroup.id);
  const groupsAfterRetry = kernel.getState().agentCivilization.groups;
  assert.equal(Object.values(groupsAfterRetry).filter(group => group.id === formedGroup.id).length, 1);

  const organizationDecision = governance.create({
    id: 'decision-form-civilization-organization', civilizationId: 'execution-civ',
    topic: 'establish an autonomous engineering organization',
    options: ['organization:form', 'group:form_team'],
    quorum: 2, threshold: 0.66, tick: kernel.getState().meta.tick,
  }, ['execution-agent-a', 'execution-agent-b']);
  governance.vote(organizationDecision.id, 'execution-agent-a', 'organization:form', 6);
  const organizationResult = governance.vote(organizationDecision.id, 'execution-agent-b', 'organization:form', 6);
  assert.equal(organizationResult.decision.status, 'accepted');
  assert.equal(organizationResult.execution.action, 'form_civilization_organization');
  const organizationId = organizationResult.execution.organizationId;
  let organizationState = kernel.getState().agentCivilization;
  const organization = organizationState.groups[organizationId];
  assert.ok(organization);
  assert.equal(organization.kind, 'organization');
  assert.equal(organization.org.specialization, 'engineering');
  assert.deepEqual(organization.members.slice().sort(), ['execution-agent-a', 'execution-agent-b']);
  assert.equal(executor.execute(organizationDecision.id).organizationId, organizationId);

  submit('create-empire-c', 'empire.create', {
    empireId: 'execution-emp-c', name: 'Execution Empire C', civilizationId: 'execution-civ',
  });
  submit('create-execution-agent-c', 'agent.create', {
    agentId: 'execution-agent-c', name: 'execution-agent-c', empireId: 'execution-emp-c',
  });
  const spawnedC = scheduler.command('execution-agent-c', 'agent.command', { op: 'spawn', kind: 'world' });
  assert.equal(spawnedC.applied.status, 'applied', spawnedC.applied.code);
  const joinedC = scheduler.command('execution-agent-c', 'agent.command', {
    op: 'group', action: 'join', groupId: organizationId,
  });
  assert.equal(joinedC.applied.status, 'applied', joinedC.applied.code);
  const dissentingResourcesBefore = kernel.getState().empires['execution-emp-c'].resources;

  const poolDecision = governance.create({
    id: 'decision-pool-organization-resources', civilizationId: 'execution-civ',
    topic: 'pool surplus resources for joint production',
    options: ['organization:pool_resources', 'task:share_knowledge'],
    quorum: 3, threshold: 0.66, tick: kernel.getState().meta.tick,
  }, ['execution-agent-a', 'execution-agent-b', 'execution-agent-c']);
  governance.vote(poolDecision.id, 'execution-agent-a', 'organization:pool_resources', 7);
  governance.vote(poolDecision.id, 'execution-agent-b', 'organization:pool_resources', 7);
  const pooled = governance.vote(poolDecision.id, 'execution-agent-c', 'task:share_knowledge', 7);
  assert.equal(pooled.decision.status, 'accepted');
  assert.equal(pooled.execution.action, 'pool_organization_resources');
  organizationState = kernel.getState().agentCivilization;
  const pooledOrganization = organizationState.groups[organizationId];
  assert.ok(pooledOrganization.org.resources > 0);
  assert.ok(pooledOrganization.org.ledger.some(entry => entry.kind === 'resource_contribution'));
  assert.equal(executor.execute(poolDecision.id).organizationId, organizationId);
  assert.equal(pooledOrganization.org.ledger.filter(entry => entry.kind === 'resource_contribution').length, 2);
  assert.equal(kernel.getState().empires['execution-emp-c'].resources, dissentingResourcesBefore);

  const treasuryDecision = governance.create({
    id: 'decision-pool-organization-treasury', civilizationId: 'execution-civ',
    topic: 'fund a shared production budget',
    options: ['organization:pool_treasury', 'task:share_knowledge'],
    quorum: 2, threshold: 0.66, tick: kernel.getState().meta.tick,
  }, ['execution-agent-a', 'execution-agent-b']);
  governance.vote(treasuryDecision.id, 'execution-agent-a', 'organization:pool_treasury', 8);
  const treasuryPooled = governance.vote(treasuryDecision.id, 'execution-agent-b', 'organization:pool_treasury', 8);
  assert.equal(treasuryPooled.execution.action, 'pool_organization_treasury');
  organizationState = kernel.getState().agentCivilization;
  const fundedOrganization = organizationState.groups[organizationId];
  assert.ok(fundedOrganization.org.treasury >= 8);
  assert.ok(fundedOrganization.org.ledger.some(entry => entry.kind === 'contribution'));

  const budgetDecision = governance.create({
    id: 'decision-allocate-organization-project', civilizationId: 'execution-civ',
    topic: 'allocate a shared organization work budget',
    options: ['organization:allocate_project', 'task:share_knowledge'],
    quorum: 2, threshold: 0.66, tick: kernel.getState().meta.tick,
  }, ['execution-agent-a', 'execution-agent-b']);
  governance.vote(budgetDecision.id, 'execution-agent-a', 'organization:allocate_project', 8);
  const budgeted = governance.vote(budgetDecision.id, 'execution-agent-b', 'organization:allocate_project', 8);
  assert.equal(budgeted.execution.action, 'allocate_organization_project');
  assert.ok(budgeted.execution.projectId);
  organizationState = kernel.getState().agentCivilization;
  const budgetedOrganization = organizationState.groups[organizationId];
  const allocatedProject = budgetedOrganization.org.projects[budgeted.execution.projectId];
  assert.ok(allocatedProject);
  assert.equal(allocatedProject.decisionId, budgetDecision.id);
  assert.equal(allocatedProject.status, 'active');
  assert.ok(allocatedProject.budget > 0);
  assert.ok(budgetedOrganization.org.reservedBudget >= allocatedProject.budget);
  assert.ok(budgetedOrganization.org.ledger.some(entry => entry.kind === 'budget_reserve'));
  assert.ok(allocatedProject.taskId);
  const failedProjectTask = scheduler.command(allocatedProject.assigneeId, 'agent.command', {
    op: 'task', action: 'finish', taskId: allocatedProject.taskId,
    result: { success: false, summary: 'required project deliverable could not be completed', measuredDelta: 0 },
  });
  assert.equal(failedProjectTask.applied.status, 'applied', failedProjectTask.applied.code);
  assert.equal(executor.execute(budgetDecision.id).projectId, allocatedProject.id);

  const productionDecision = governance.create({
    id: 'decision-launch-joint-production', civilizationId: 'execution-civ',
    topic: 'launch the first joint production project',
    options: ['organization:launch_production', 'task:share_knowledge'],
    quorum: 2, threshold: 0.66, tick: kernel.getState().meta.tick,
  }, ['execution-agent-a', 'execution-agent-b']);
  governance.vote(productionDecision.id, 'execution-agent-a', 'organization:launch_production', 9);
  const production = governance.vote(productionDecision.id, 'execution-agent-b', 'organization:launch_production', 9);
  assert.equal(production.execution.action, 'launch_organization_production');
  organizationState = kernel.getState().agentCivilization;
  const productionProject = organizationState.groups[organizationId].org.projects[production.execution.projectId];
  assert.ok(productionProject);
  assert.equal(productionProject.status, 'active');
  assert.equal(productionProject.isProduction, true);
  assert.equal(productionProject.decisionId, productionDecision.id);
  assert.ok(organizationState.groups[organizationId].org.reservedBudget > 0);
  assert.ok(organizationState.groups[organizationId].org.reservedResources > 0);
  assert.equal(executor.execute(productionDecision.id).projectId, productionProject.id);

  const researchTreasuryContribution = scheduler.command('execution-agent-c', 'agent.command', {
    op: 'organization', action: 'contribute_treasury', groupId: organizationId, amount: 20,
  });
  assert.equal(researchTreasuryContribution.applied.status, 'applied', researchTreasuryContribution.applied.code);
  const researchResourceContribution = scheduler.command('execution-agent-c', 'agent.command', {
    op: 'organization', action: 'contribute_resources', groupId: organizationId, amount: 10,
  });
  assert.equal(researchResourceContribution.applied.status, 'applied', researchResourceContribution.applied.code);
  const researchDecision = governance.create({
    id: 'decision-launch-organization-research', civilizationId: 'execution-civ',
    topic: 'research foundational engineering technology',
    options: ['organization:launch_research', 'task:share_knowledge'],
    quorum: 2, threshold: 0.66, tick: kernel.getState().meta.tick,
  }, ['execution-agent-a', 'execution-agent-b']);
  governance.vote(researchDecision.id, 'execution-agent-a', 'organization:launch_research', 9);
  const researchStarted = governance.vote(researchDecision.id, 'execution-agent-b', 'organization:launch_research', 9);
  assert.equal(researchStarted.execution.action, 'launch_organization_research');
  assert.equal(researchStarted.execution.techId, 'tech_basic_tooling');
  const researchProjectId = researchStarted.execution.projectId;
  assert.ok(kernel.getState().agentCivilization.groups[organizationId].org.projects[researchProjectId].decisionId === researchDecision.id);
  // Advance real Kernel ticks while the autonomous organization scheduler
  // completes its funded project portfolio, production chain, and research.
  for (let tick = 0; tick < 8; tick += 1) {
    const advanced = kernel.tick();
    assert.equal(advanced.applied.status, 'applied', advanced.applied.code);
    const orgCycle = submit(`organization-cycle-${tick}`, 'agent.command', { op: 'scheduler_tick' });
    assert.equal(orgCycle.applied.status, 'applied', orgCycle.applied.code);
  }
  organizationState = kernel.getState().agentCivilization;
  const completedProduction = organizationState.groups[organizationId].org.projects[productionProject.id];
  assert.equal(completedProduction.status, 'completed');
  assert.equal(completedProduction.outputIssued, true);
  assert.ok(Number.isFinite(completedProduction.outputProduced));
  assert.ok(completedProduction.outputProduced >= 0 && completedProduction.outputProduced <= completedProduction.outputAmount);
  assert.ok(organizationState.groups[organizationId].org.productionStats.completedProduction >= 1);
  assert.ok(organizationState.groups[organizationId].org.tech.unlocked.tech_basic_tooling);
  const projectLearning = await learning.runTick({ maxAgents: 0 });
  const budgetProjectOutcome = projectLearning.collectiveActionOutcomes;
  assert.ok(budgetProjectOutcome.organizationProjects.published >= 3);
  assert.ok(projectLearning.collectiveKnowledge);
  assert.ok(executor.reconcile().organizationProjects.skipped >= 3);
  const budgetProjectEvidence = memory.query({
    civilizationId: 'execution-civ', kind: 'measured_learning', limit: 100,
  }, { agentId: 'execution-agent-a', civilizationId: 'execution-civ' });
  const cancelledBudgetProject = kernel.getState().agentCivilization.groups[organizationId].org.projects[allocatedProject.id];
  assert.equal(cancelledBudgetProject.status, 'cancelled');
  assert.ok(kernel.getState().agentCivilization.groups[organizationId].org.ledger.some(entry =>
    entry.kind === 'budget_release' && entry.note.includes(allocatedProject.id)));
  assert.ok(budgetProjectEvidence.some(entry =>
    entry.content.includes(`decision=${budgetDecision.id}`) &&
    entry.content.includes('action=organization_project') &&
    entry.content.includes('success=false')));
  assert.ok(budgetProjectEvidence.some(entry =>
    entry.content.includes(`decision=${researchDecision.id}`) &&
    entry.content.includes('action=organization_research') &&
    entry.content.includes('techId=tech_basic_tooling') &&
    entry.content.includes('success=true')));
  assert.equal(executor.execute(researchDecision.id).projectId, researchProjectId);

  // Establish a second autonomous organization and form an inter-organization
  // alliance only after both organization leaders affirm the collective decision.
  submit('create-empire-d', 'empire.create', {
    empireId: 'execution-emp-d', name: 'Execution Empire D', civilizationId: 'execution-civ',
  });
  submit('create-execution-agent-d', 'agent.create', {
    agentId: 'execution-agent-d', name: 'execution-agent-d', empireId: 'execution-emp-d',
  });
  const spawnedD = scheduler.command('execution-agent-d', 'agent.command', { op: 'spawn', kind: 'world' });
  assert.equal(spawnedD.applied.status, 'applied', spawnedD.applied.code);
  submit('create-empire-e', 'empire.create', {
    empireId: 'execution-emp-e', name: 'Execution Empire E', civilizationId: 'execution-civ',
  });
  submit('create-execution-agent-e', 'agent.create', {
    agentId: 'execution-agent-e', name: 'execution-agent-e', empireId: 'execution-emp-e',
  });
  const spawnedE = scheduler.command('execution-agent-e', 'agent.command', { op: 'spawn', kind: 'world' });
  assert.equal(spawnedE.applied.status, 'applied', spawnedE.applied.code);
  const secondTeam = scheduler.command('execution-agent-d', 'agent.command', {
    op: 'group', action: 'create',
    group: { id: 'execution-second-organization-team', kind: 'team', name: 'Second Organization Team' },
  });
  assert.equal(secondTeam.applied.status, 'applied', secondTeam.applied.code);
  const joinedE = scheduler.command('execution-agent-e', 'agent.command', {
    op: 'group', action: 'join', groupId: 'execution-second-organization-team',
  });
  assert.equal(joinedE.applied.status, 'applied', joinedE.applied.code);
  const secondOrganizationFormed = scheduler.command('execution-agent-d', 'agent.command', {
    op: 'organization', action: 'form', groupId: 'execution-second-organization-team',
    name: 'Second Civilization Organization', specialization: 'research',
  });
  assert.equal(secondOrganizationFormed.applied.status, 'applied', secondOrganizationFormed.applied.code);
  organizationState = kernel.getState().agentCivilization;
  const secondOrganization = organizationState.groups['execution-second-organization-team'];
  assert.equal(secondOrganization.kind, 'organization');
  assert.equal(secondOrganization.org.specialization, 'research');

  const secondOrgResources = governance.create({
    id: 'decision-pool-second-org-resources', civilizationId: 'execution-civ',
    topic: 'pool resources for the research organization',
    options: ['organization:pool_resources', 'task:share_knowledge'],
    quorum: 2, threshold: 0.66, tick: kernel.getState().meta.tick,
  }, ['execution-agent-d', 'execution-agent-e']);
  governance.vote(secondOrgResources.id, 'execution-agent-d', 'organization:pool_resources', 10);
  const secondResourcesPooled = governance.vote(secondOrgResources.id, 'execution-agent-e', 'organization:pool_resources', 10);
  assert.equal(secondResourcesPooled.execution.action, 'pool_organization_resources');
  const secondOrgTreasury = governance.create({
    id: 'decision-pool-second-org-treasury', civilizationId: 'execution-civ',
    topic: 'fund the research organization treasury',
    options: ['organization:pool_treasury', 'task:share_knowledge'],
    quorum: 2, threshold: 0.66, tick: kernel.getState().meta.tick,
  }, ['execution-agent-d', 'execution-agent-e']);
  governance.vote(secondOrgTreasury.id, 'execution-agent-d', 'organization:pool_treasury', 30);
  const secondTreasuryPooled = governance.vote(secondOrgTreasury.id, 'execution-agent-e', 'organization:pool_treasury', 30);
  assert.equal(secondTreasuryPooled.execution.action, 'pool_organization_treasury');
  organizationState = kernel.getState().agentCivilization;
  assert.ok(organizationState.groups[secondOrganization.id].org.resources >= 4);
  assert.ok(organizationState.groups[secondOrganization.id].org.treasury >= 6);

  const allianceDecision = governance.create({
    id: 'decision-form-interorganization-alliance', civilizationId: 'execution-civ',
    topic: 'form a cooperative inter-organization alliance',
    options: ['organization:form_alliance', 'task:share_knowledge'],
    quorum: 2, threshold: 0.66, tick: kernel.getState().meta.tick,
  }, [organizationState.groups[organizationId].leaderId, secondOrganization.leaderId]);
  governance.vote(allianceDecision.id, organizationState.groups[organizationId].leaderId, 'organization:form_alliance', 12);
  const allied = governance.vote(allianceDecision.id, secondOrganization.leaderId, 'organization:form_alliance', 12);
  assert.equal(allied.decision.status, 'accepted');
  assert.equal(allied.execution.action, 'form_interorganization_alliance');
  const alliance = kernel.getState().agentCivilization.orgAlliances[allied.execution.allianceId];
  assert.ok(alliance);
  assert.equal(alliance.status, 'active');
  assert.deepEqual(alliance.memberOrgIds.slice().sort(), [organizationId, secondOrganization.id].sort());
  const allianceRetry = executor.execute(allianceDecision.id);
  assert.equal(allianceRetry.allianceId, alliance.id);
  assert.equal(kernel.getState().agentCivilization.orgAlliances[alliance.id].memberOrgIds.length, 2);

  const technologyDecision = governance.create({
    id: 'decision-share-allied-technology', civilizationId: 'execution-civ',
    topic: 'share engineering technology with the allied research organization',
    options: ['organization:share_technology', 'task:share_knowledge'],
    quorum: 2, threshold: 0.66, tick: kernel.getState().meta.tick,
  }, [organizationState.groups[organizationId].leaderId, organizationState.groups[secondOrganization.id].leaderId]);
  governance.vote(technologyDecision.id, organizationState.groups[organizationId].leaderId,
    'organization:share_technology', 12);
  const technologyShared = governance.vote(technologyDecision.id,
    organizationState.groups[secondOrganization.id].leaderId, 'organization:share_technology', 12);
  assert.equal(technologyShared.execution.action, 'share_alliance_technology');
  assert.equal(technologyShared.execution.techId, 'tech_basic_tooling');
  const technologyState = kernel.getState().agentCivilization;
  const sharedTech = technologyState.groups[secondOrganization.id].org.tech.unlocked.tech_basic_tooling;
  assert.ok(sharedTech);
  assert.equal(sharedTech.source, 'shared');
  assert.equal(sharedTech.decisionId, technologyDecision.id);
  const technologyRetry = executor.execute(technologyDecision.id);
  assert.equal(technologyRetry.techId, 'tech_basic_tooling');
  assert.equal(technologyRetry.results[0].duplicate, true);

  const tradeDecision = governance.create({
    id: 'decision-propose-interorganization-trade', civilizationId: 'execution-civ',
    topic: 'exchange treasury for research organization resources',
    options: ['organization:propose_trade', 'task:share_knowledge'],
    quorum: 2, threshold: 0.66, tick: kernel.getState().meta.tick,
  }, [organizationState.groups[organizationId].leaderId, secondOrganization.leaderId]);
  governance.vote(tradeDecision.id, organizationState.groups[organizationId].leaderId, 'organization:propose_trade', 13);
  const tradeProposal = governance.vote(tradeDecision.id, secondOrganization.leaderId, 'organization:propose_trade', 13);
  assert.equal(tradeProposal.execution.action, 'propose_interorganization_trade');
  let tradeState = kernel.getState().agentCivilization;
  let tradeAgreement = tradeState.orgTradeAgreements[tradeProposal.execution.tradeAgreementId];
  assert.ok(tradeAgreement);
  assert.equal(tradeAgreement.status, 'proposed');
  // The receiving organization autonomously evaluates and accepts the proposal;
  // both organizations then fulfill their reserved installments through Kernel ticks.
  for (let tick = 0; tick < 3; tick += 1) {
    const advanced = kernel.tick();
    assert.equal(advanced.applied.status, 'applied', advanced.applied.code);
    const cycle = submit(`interorg-trade-cycle-${tick}`, 'agent.command', { op: 'scheduler_tick' });
    assert.equal(cycle.applied.status, 'applied', cycle.applied.code);
  }
  tradeState = kernel.getState().agentCivilization;
  tradeAgreement = tradeState.orgTradeAgreements[tradeProposal.execution.tradeAgreementId];
  assert.equal(tradeAgreement.status, 'completed');
  assert.ok(tradeAgreement.history.some(item => item.kind === 'accepted'));
  assert.ok(tradeAgreement.history.filter(item => item.kind === 'fulfilled').length >= 4);
  assert.ok(tradeState.groups[organizationId].org.ledger.some(entry => entry.kind === 'trade_res_out'));
  assert.ok(tradeState.groups[secondOrganization.id].org.ledger.some(entry => entry.kind === 'trade_res_in'));

  const jointFundingDecision = governance.create({
    id: 'decision-refund-allied-production-treasury', civilizationId: 'execution-civ',
    topic: 'replenish the founding organization production treasury',
    options: ['organization:pool_treasury', 'task:share_knowledge'],
    quorum: 2, threshold: 0.66, tick: kernel.getState().meta.tick,
  }, [tradeState.groups[organizationId].leaderId, 'execution-agent-a']);
  governance.vote(jointFundingDecision.id, tradeState.groups[organizationId].leaderId,
    'organization:pool_treasury', 13);
  const jointFunded = governance.vote(jointFundingDecision.id, 'execution-agent-a',
    'organization:pool_treasury', 13);
  assert.equal(jointFunded.execution.action, 'pool_organization_treasury');

  for (const [agentId, groupId] of [
    ['execution-agent-d', secondOrganization.id],
    ['execution-agent-e', secondOrganization.id],
  ]) {
    const reserveTopUp = scheduler.command(agentId, 'agent.command', {
      op: 'organization', action: 'contribute_treasury', groupId, amount: 50,
    });
    assert.equal(reserveTopUp.applied.status, 'applied', reserveTopUp.applied.code);
    const resourceTopUp = scheduler.command(agentId, 'agent.command', {
      op: 'organization', action: 'contribute_resources', groupId, amount: 50,
    });
    assert.equal(resourceTopUp.applied.status, 'applied', resourceTopUp.applied.code);
  }

  const jointProductionDecision = governance.create({
    id: 'decision-launch-allied-joint-production', civilizationId: 'execution-civ',
    topic: 'launch a synchronized production program across allied organizations',
    options: ['organization:launch_joint_production', 'task:share_knowledge'],
    quorum: 2, threshold: 0.66, tick: kernel.getState().meta.tick,
  }, [tradeState.groups[organizationId].leaderId, tradeState.groups[secondOrganization.id].leaderId]);
  governance.vote(jointProductionDecision.id, tradeState.groups[organizationId].leaderId,
    'organization:launch_joint_production', 14);
  const jointLaunched = governance.vote(jointProductionDecision.id,
    tradeState.groups[secondOrganization.id].leaderId, 'organization:launch_joint_production', 14);
  assert.equal(jointLaunched.execution.action, 'launch_joint_alliance_production');
  assert.equal(jointLaunched.execution.applied, 2);
  assert.equal(jointLaunched.execution.organizations.length, 2);
  const jointProjects = jointLaunched.execution.organizations.map(item => {
    const project = kernel.getState().agentCivilization.groups[item.organizationId].org.projects[item.projectId];
    assert.ok(project);
    assert.equal(project.isProduction, true);
    assert.equal(project.jointProjectId, jointProductionDecision.id);
    assert.equal(project.decisionId, jointProductionDecision.id);
    return project.id;
  });
  const jointRetry = executor.execute(jointProductionDecision.id);
  assert.equal(jointRetry.applied, 2);
  assert.deepEqual(jointRetry.organizations.map(item => item.projectId).sort(), jointProjects.slice().sort());

  for (let tick = 0; tick < 12; tick += 1) {
    const current = kernel.getState().agentCivilization;
    const finished = jointLaunched.execution.organizations.every(item => {
      const group = current.groups[item.organizationId];
      assert.ok(group, `organization ${item.organizationId} must survive team maintenance`);
      const project = group.org.projects[item.projectId];
      return project.status === 'completed' && project.outputIssued === true;
    });
    if (finished) break;
    const advanced = kernel.tick();
    assert.equal(advanced.applied.status, 'applied', advanced.applied.code);
    const cycle = submit(`joint-production-cycle-${tick}`, 'agent.command', { op: 'scheduler_tick' });
    assert.equal(cycle.applied.status, 'applied', cycle.applied.code);
  }
  const completedJoint = kernel.getState().agentCivilization;
  for (const item of jointLaunched.execution.organizations) {
    const project = completedJoint.groups[item.organizationId].org.projects[item.projectId];
    assert.equal(project.status, 'completed');
    assert.equal(project.outputIssued, true);
    assert.ok(Number.isFinite(project.outputProduced));
    assert.ok(project.outputProduced >= 0 && project.outputProduced <= project.outputAmount);
  }
  const organizationOutcomes = executor.reconcile();
  assert.ok(organizationOutcomes.organizationProjects.published >= 2);
  const jointMeasuredOutcomes = memory.query({
    civilizationId: 'execution-civ', kind: 'measured_learning', limit: 100,
  }, { agentId: 'execution-agent-a', civilizationId: 'execution-civ' })
    .filter(entry => entry.content.includes(`decision=${jointProductionDecision.id}`));
  assert.equal(jointMeasuredOutcomes.length, 2);
  for (const item of jointLaunched.execution.organizations) {
    const project = completedJoint.groups[item.organizationId].org.projects[item.projectId];
    const evidence = jointMeasuredOutcomes.find(entry => entry.content.includes(`organization=${item.organizationId}`));
    assert.ok(evidence);
    assert.ok(evidence.content.includes(`measuredDelta=${project.outputProduced}`));
    assert.ok(evidence.content.includes(`outputProduced=${project.outputProduced}`));
  }
  collective.consolidate({ civilizationId: 'execution-civ' });
  const jointProductionKnowledge = memory.query({
    civilizationId: 'execution-civ', kind: 'collective_knowledge', limit: 100,
  }, { agentId: 'execution-agent-a', civilizationId: 'execution-civ' });
  assert.ok(jointProductionKnowledge.some(entry =>
    entry.content.includes('action=joint_organization_production') &&
    entry.content.includes('samples=2') && entry.content.includes('success_rate=1.0000')));
  assert.ok(executor.reconcile().organizationProjects.skipped >= 2);

  process.stdout.write('PASS collective civilization knowledge is imported into Kernel-owned agent memory before deterministic planning\\n');
  process.stdout.write('PASS accepted collective decision executes as a shared Kernel-backed goal for its electorate\n');
  process.stdout.write('PASS repeated collective action execution is idempotent\n');
  process.stdout.write('19/19 collective execution integration groups passed\n');
} finally {
  if (kernel) { try { kernel.close(); } catch (_) {} }
  fs.rmSync(root, { recursive: true, force: true });
}
}

main().catch(error => { console.error(error.stack || error); process.exitCode = 1; });

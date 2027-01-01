'use strict';

const { assert, mkTmp, rmrf, test, opAuth } = require('./harness');
const { SimulationKernel } = require('../kernel');
const { AgentScheduler } = require('../agents/scheduler');
const { computeDomainStateHash } = require('../domain/worldState');
const { createGroup, joinGroup } = require('../agents/world');
const {
  STRATEGIC_GOALS,
  MAX_STRATEGIC_PLAN_STEPS,
  MAX_STRATEGIC_HISTORY,
  upgradeGroupToOrganization,
  contributeToOrganization,
  contributeResourcesToOrganization,
  availableTreasury,
  availableResources,
  assessOrgSituation,
  planOrgStrategy,
  stepOrgStrategy,
  coordinateOrgStrategies,
  setOrgRelation,
  runOrganizationCycle,
} = require('../agents/organizations');

function setupTwoOrgs(seed = 'c17-seed') {
  const dir = mkTmp();
  const k = new SimulationKernel({ dataDir: dir }).init({ seed, worldId: 'w-c17' });
  const sched = new AgentScheduler(k);
  const op = opAuth();
  k.submitCommand({ commandId: 'c17_cmd_civ_1', type: 'civilization.create', payload: { civilizationId: 'civ1', name: 'Civ1' } }, op);
  k.submitCommand({ commandId: 'c17_cmd_emp_1', type: 'empire.create', payload: { empireId: 'emp1', name: 'Emp1', civilizationId: 'civ1' } }, op);
  k.submitCommand({ commandId: 'c17_cmd_emp_2', type: 'empire.create', payload: { empireId: 'emp2', name: 'Emp2', civilizationId: 'civ1' } }, op);
  for (let i = 1; i <= 4; i++) {
    const id = 'ag' + i;
    k.submitCommand({ commandId: 'c17_cmd_ca_' + i, type: 'agent.create', payload: { agentId: id, name: id, empireId: i <= 2 ? 'emp1' : 'emp2', role: i <= 2 ? 'dev' : 'scout' } }, op);
    k.submitCommand({ commandId: 'c17_cmd_sa_' + i, type: 'agent.command', payload: { agentId: id, op: 'spawn', kind: i <= 2 ? 'dev' : 'world' } }, sched.agentAuth(id));
  }
  const st = k.getState();
  const ac = st.agentCivilization;
  const gRes = createGroup(ac, { leaderId: 'ag1', name: 'ResearchOrg' }, 0);
  joinGroup(ac, gRes.id, 'ag2', 0);
  upgradeGroupToOrganization(ac, st, gRes.id, 'ag1', { specialization: 'research' }, 0);

  const gEng = createGroup(ac, { leaderId: 'ag3', name: 'EngineeringOrg' }, 0);
  joinGroup(ac, gEng.id, 'ag4', 0);
  upgradeGroupToOrganization(ac, st, gEng.id, 'ag3', { specialization: 'engineering' }, 0);

  return { dir, k, st, ac, gRes, gEng };
}

async function phase4C17StrategyTests() {
  const results = [];

  results.push(await test('C17-1 & C17-2 & C17-3: reachable strategic goal, prerequisites & budget/resources awareness', async () => {
    const { dir, k, st, ac, gRes, gEng } = setupTwoOrgs('c17-1');
    try {
      // With 0 treasury/resources, technological_advancement is NOT feasible; diplomatic_cooperation IS feasible.
      const s0 = planOrgStrategy(ac, st, gRes, 1);
      assert.ok(s0 && s0.activeGoal);
      assert.equal(s0.activeGoal.kind, 'diplomatic_cooperation');
      assert.ok(STRATEGIC_GOALS.includes(s0.activeGoal.kind));
      assert.ok(s0.plan.length >= 1 && s0.plan.length <= MAX_STRATEGIC_PLAN_STEPS);
      // Planning must NOT reserve treasury or resources
      assert.equal(gRes.org.reservedBudget, 0);
      assert.equal(gRes.org.reservedResources, 0);

      // Fund gRes and gEng -> gRes picks technological_advancement with L1 tech (prereqs met)
      contributeToOrganization(ac, st, gRes.id, 'ag1', 20, 2);
      contributeResourcesToOrganization(ac, st, gRes.id, 'ag1', 6, 2);
      gRes.org.strategy.activeGoal = null;
      gRes.org.strategy.plan = [];
      const s1 = planOrgStrategy(ac, st, gRes, 2);
      assert.equal(s1.activeGoal.kind, 'technological_advancement');
      const researchStep = s1.plan.find(p => p.stepType === 'research_tech');
      assert.ok(researchStep && researchStep.techId === 'tech_empirical_method');

      // gEng with resources & budget picks production_independence
      contributeToOrganization(ac, st, gEng.id, 'ag3', 20, 2);
      contributeResourcesToOrganization(ac, st, gEng.id, 'ag3', 8, 2);
      const sEng = planOrgStrategy(ac, st, gEng, 2);
      assert.equal(sEng.activeGoal.kind, 'production_independence');
      // Still zero reservations until execution starts
      assert.equal(gRes.org.reservedBudget, 0);
      assert.equal(gEng.org.reservedResources, 0);
    } finally { k.close(); rmrf(dir); }
  }));

  results.push(await test('C17-4 & C17-6 & C17-8: strategic plan execution, no double reserve & economic invariants', async () => {
    const { dir, k, st, ac, gRes, gEng } = setupTwoOrgs('c17-exec');
    try {
      contributeToOrganization(ac, st, gRes.id, 'ag1', 20, 0);
      contributeResourcesToOrganization(ac, st, gRes.id, 'ag1', 6, 0);
      const creditsBefore = st.world.economy.credits;
      const resBefore = st.world.economy.resources;

      const c1 = runOrganizationCycle(ac, st, gRes.id, 1);
      assert.equal(c1.action, 'research_started');
      assert.equal(gRes.org.strategy.activeGoal.kind, 'technological_advancement');
      // Reserved once for the active research project
      assert.equal(gRes.org.reservedBudget, 6);
      assert.equal(gRes.org.reservedResources, 1);
      // 1 decision per tick enforced
      assert.equal(runOrganizationCycle(ac, st, gRes.id, 1).action, 'already_ran');

      const c2 = runOrganizationCycle(ac, st, gRes.id, 2);
      assert.equal(c2.action, 'research_step');
      const c3 = runOrganizationCycle(ac, st, gRes.id, 3);
      assert.equal(c3.action, 'research_completed');
      assert.equal(c3.unlocked, true);
      // After completion, reserves for tech_empirical_method are 0
      assert.equal(gRes.org.reservedBudget, 0);
      assert.equal(gRes.org.reservedResources, 0);

      // Next cycle detects target reached, records completed in strategic memory & plans next goal
      const c4 = runOrganizationCycle(ac, st, gRes.id, 4);
      assert.ok(gRes.org.strategy.history.some(h => h.goalKind === 'technological_advancement' && h.outcome === 'completed'));
      assert.ok(gRes.org.strategy.history.length <= MAX_STRATEGIC_HISTORY);
      assert.equal(c4.action, 'research_started');
      assert.equal(st.world.economy.credits, creditsBefore + 6);
      assert.equal(st.world.economy.resources, resBefore + 1);
    } finally { k.close(); rmrf(dir); }
  }));

  results.push(await test('C17-5: strategy revision when conditions become unfeasible or horizon expires', async () => {
    const { dir, k, st, ac, gRes, gEng } = setupTwoOrgs('c17-rev');
    try {
      contributeToOrganization(ac, st, gRes.id, 'ag1', 20, 0);
      contributeResourcesToOrganization(ac, st, gRes.id, 'ag1', 6, 0);
      planOrgStrategy(ac, st, gRes, 1);
      assert.equal(gRes.org.strategy.activeGoal.kind, 'technological_advancement');

      // Drain funds & isolate so technological_advancement is no longer feasible
      gRes.org.treasury = 0;
      gRes.org.resources = 0;
      stepOrgStrategy(ac, st, gRes, 2);
      assert.ok(gRes.org.strategy.history.some(h => h.goalKind === 'technological_advancement' && h.outcome === 'abandoned'));
      assert.equal(gRes.org.strategy.activeGoal.kind, 'diplomatic_cooperation');

      // Test horizon expiration
      const deadline = gRes.org.strategy.activeGoal.deadlineTick;
      stepOrgStrategy(ac, st, gRes, deadline + 1);
      assert.ok(gRes.org.strategy.history.some(h => h.goalKind === 'diplomatic_cooperation' && h.outcome === 'expired'));
    } finally { k.close(); rmrf(dir); }
  }));

  results.push(await test('C17-7: deterministic strategic planning and execution across identical seeds', async () => {
    const runOne = () => {
      const { dir, k, st, ac, gRes, gEng } = setupTwoOrgs('c17-det');
      try {
        contributeToOrganization(ac, st, gRes.id, 'ag1', 20, 0);
        contributeResourcesToOrganization(ac, st, gRes.id, 'ag1', 6, 0);
        contributeToOrganization(ac, st, gEng.id, 'ag3', 20, 0);
        contributeResourcesToOrganization(ac, st, gEng.id, 'ag3', 8, 0);
        setOrgRelation(ac, gRes.id, gEng.id, 'ag1', 'cooperation', 0);
        for (let t = 1; t <= 6; t++) {
          runOrganizationCycle(ac, st, gRes.id, t);
          runOrganizationCycle(ac, st, gEng.id, t);
        }
        return { hash: computeDomainStateHash(st), resGoal: gRes.org.strategy, engGoal: gEng.org.strategy };
      } finally { k.close(); rmrf(dir); }
    };
    const a = runOne();
    const b = runOne();
    assert.equal(a.hash, b.hash);
    assert.deepEqual(a.resGoal, b.resGoal);
    assert.deepEqual(a.engGoal, b.engGoal);
  }));

  results.push(await test('C17-9: multi-organization coordination with distinct strategies without central controller', async () => {
    const { dir, k, st, ac, gRes, gEng } = setupTwoOrgs('c17-coord');
    try {
      contributeToOrganization(ac, st, gRes.id, 'ag1', 20, 0);
      contributeResourcesToOrganization(ac, st, gRes.id, 'ag1', 6, 0);
      contributeToOrganization(ac, st, gEng.id, 'ag3', 20, 0);
      contributeResourcesToOrganization(ac, st, gEng.id, 'ag3', 8, 0);
      setOrgRelation(ac, gRes.id, gEng.id, 'ag1', 'cooperation', 0);

      // gRes researches tech_empirical_method (ticks 1..3)
      runOrganizationCycle(ac, st, gRes.id, 1);
      runOrganizationCycle(ac, st, gRes.id, 2);
      runOrganizationCycle(ac, st, gRes.id, 3);
      assert.ok(gRes.org.tech.unlocked.tech_empirical_method);

      // gEng independently holds technological_advancement strategy while gRes holds another goal
      gEng.org.strategy.activeGoal = {
        id: 'sgoal_manual', kind: 'technological_advancement', priority: 0.9,
        status: 'active', startValue: 0, targetValue: 1, deadlineTick: 20, createdTick: 4, updatedTick: 4,
      };
      const coord = coordinateOrgStrategies(ac, st, gRes, 4);
      assert.equal(coord.coordinated, true);
      assert.equal(coord.kind, 'shared_tech');
      assert.equal(coord.techId, 'tech_empirical_method');
      assert.ok(gEng.org.tech.unlocked.tech_empirical_method);
      // Both orgs retain independent strategy state
      assert.notEqual(gRes.org.strategy.activeGoal?.id, gEng.org.strategy.activeGoal?.id);
    } finally { k.close(); rmrf(dir); }
  }));

  return results;
}

if (require.main === module) {
  (async () => {
    const res = await phase4C17StrategyTests();
    const failed = res.filter(r => !r.ok);
    console.log(`\n${res.length - failed.length}/${res.length} C17 strategy tests passed`);
    process.exit(failed.length ? 1 : 0);
  })();
}

module.exports = { phase4C17StrategyTests };

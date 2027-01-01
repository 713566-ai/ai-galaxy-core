'use strict';

const { assert, mkTmp, rmrf, test, opAuth } = require('./harness');
const { SimulationKernel } = require('../kernel');
const { AgentScheduler } = require('../agents/scheduler');
const { computeDomainStateHash } = require('../domain/worldState');
const { createGroup, joinGroup } = require('../agents/world');
const {
  MAX_EMERGENT_CLUSTERS,
  MAX_ACTIVE_SHOCKS,
  MAX_EVOLUTION_HISTORY,
  computeCivilizationMetrics,
  runCivilizationEmergence,
  getCivilizationEvolutionSummary,
  planOrgStrategy,
  upgradeGroupToOrganization,
  contributeToOrganization,
  contributeResourcesToOrganization,
  createInfraAsset,
  repairInfraAsset,
  startProductionProject,
  stepProductionProject,
  proposeOrgTrade,
  respondOrgTrade,
  executeTradeInstallment,
  setOrgRelation,
  terminateOrgRelation,
  runOrganizationCycle,
} = require('../agents/organizations');

function setupWorld(seed = 'c20-seed') {
  const dir = mkTmp();
  const k = new SimulationKernel({ dataDir: dir }).init({ seed, worldId: 'w-c20' });
  const sched = new AgentScheduler(k);
  const op = opAuth();
  k.submitCommand({ commandId: 'c20_cmd_civ_1', type: 'civilization.create', payload: { civilizationId: 'civ1', name: 'Civ1' } }, op);
  k.submitCommand({ commandId: 'c20_cmd_emp_1', type: 'empire.create', payload: { empireId: 'emp1', name: 'Emp1', civilizationId: 'civ1' } }, op);
  k.submitCommand({ commandId: 'c20_cmd_emp_2', type: 'empire.create', payload: { empireId: 'emp2', name: 'Emp2', civilizationId: 'civ1' } }, op);
  for (let i = 1; i <= 6; i++) {
    const id = 'ag' + i;
    k.submitCommand({ commandId: 'c20_cmd_ca_' + i, type: 'agent.create', payload: { agentId: id, name: id, empireId: i % 2 ? 'emp1' : 'emp2', role: i <= 2 ? 'dev' : 'scout' } }, op);
    k.submitCommand({ commandId: 'c20_cmd_sa_' + i, type: 'agent.command', payload: { agentId: id, op: 'spawn', kind: i <= 2 ? 'dev' : 'world' } }, sched.agentAuth(id));
  }
  const st = k.getState();
  const ac = st.agentCivilization;
  st.empires.emp1.treasury = 400;
  st.empires.emp2.treasury = 400;

  const org1 = createGroup(ac, { leaderId: 'ag1', name: 'AlphaProd' }, 0);
  joinGroup(ac, org1.id, 'ag2', 0);
  upgradeGroupToOrganization(ac, st, org1.id, 'ag1', { specialization: 'engineering' }, 0);

  const org2 = createGroup(ac, { leaderId: 'ag3', name: 'BetaTrade' }, 0);
  joinGroup(ac, org2.id, 'ag4', 0);
  upgradeGroupToOrganization(ac, st, org2.id, 'ag3', { specialization: 'trade' }, 0);

  const org3 = createGroup(ac, { leaderId: 'ag5', name: 'GammaTech' }, 0);
  joinGroup(ac, org3.id, 'ag6', 0);
  upgradeGroupToOrganization(ac, st, org3.id, 'ag5', { specialization: 'research' }, 0);

  contributeToOrganization(ac, st, org1.id, 'ag1', 80, 1);
  contributeResourcesToOrganization(ac, st, org1.id, 'ag1', 20, 1);
  contributeToOrganization(ac, st, org2.id, 'ag3', 80, 1);
  contributeResourcesToOrganization(ac, st, org2.id, 'ag3', 20, 1);
  contributeToOrganization(ac, st, org3.id, 'ag5', 80, 1);
  contributeResourcesToOrganization(ac, st, org3.id, 'ag5', 15, 1);

  return { dir, k, st, ac, org1, org2, org3 };
}

function totalEconomy(ac, st) {
  let credits = st.world.economy.credits;
  let resources = st.world.economy.resources;
  for (const e of Object.values(st.empires || {})) {
    if (e) credits += e.treasury || 0;
  }
  for (const g of Object.values(ac.groups)) {
    if (g && g.org) {
      credits += g.org.treasury || 0;
      resources += g.org.resources || 0;
    }
  }
  return { credits, resources };
}

async function phase4C20EmergenceTests() {
  const results = [];

  results.push(await test('C20-1 & C20-5: metrics on empty/populated world & no spurious crisis', async () => {
    const emptyMetrics = computeCivilizationMetrics({ groups: {} }, {}, 0);
    assert.strictEqual(emptyMetrics.activeOrgCount, 0);
    assert.strictEqual(emptyMetrics.infrastructureResilience, 1);

    const { dir, st, ac } = setupWorld('c20-metrics');
    try {
      const before = totalEconomy(ac, st);
      const res = runCivilizationEmergence(ac, st, 2);
      assert.strictEqual(res.metrics.activeOrgCount, 3);
      assert.strictEqual(res.metrics.economicDiversity, 1); // 3 distinct specs / 3 orgs
      assert.strictEqual(res.metrics.infrastructureResilience, 1);
      // Re-running on same tick must skip duplicate computation
      const resSame = runCivilizationEmergence(ac, st, 2);
      assert.strictEqual(resSame.skipped, true);

      // Healthy world must not invent any crisis
      const summary = getCivilizationEvolutionSummary(ac);
      assert.strictEqual(summary.activeShocks.length, 0);
      assert.deepStrictEqual(totalEconomy(ac, st), before);
    } finally { rmrf(dir); }
  }));

  results.push(await test('C20-2 & C20-3: emergent economic clusters form, update and dissolve with links', async () => {
    const { dir, st, ac, org1, org2 } = setupWorld('c20-cluster');
    try {
      createInfraAsset(ac, st, org1.id, 'ag1', 'extraction_facility', 2);
      const prod = startProductionProject(ac, st, org1.id, 'ag1', { chainId: 'chain_extraction' }, 2);
      stepProductionProject(ac, st, org1.id, prod.id, 'ag1', 3);
      stepProductionProject(ac, st, org1.id, prod.id, 'ag1', 4);

      setOrgRelation(ac, org1.id, org2.id, 'ag1', 'trade', 4);
      const ag = proposeOrgTrade(ac, st, org1.id, org2.id, 'ag1', {
        offerKind: 'resources', offerAmount: 4, requestKind: 'treasury', requestAmount: 6, installments: 1,
      }, 4);
      respondOrgTrade(ac, st, ag.id, org2.id, 'ag3', true, 4);

      const r1 = runCivilizationEmergence(ac, st, 5);
      const clusters = Object.values(r1.clusters);
      assert.strictEqual(clusters.length, 1);
      assert.strictEqual(clusters[0].type, 'production_cluster');
      assert.deepStrictEqual(clusters[0].memberOrgIds.slice().sort(), [org1.id, org2.id].sort());

      // Remove links -> cluster must dissolve and log dissolution event
      terminateOrgRelation(ac, org1.id, org2.id, 'ag1', 6);
      ag.status = 'cancelled';
      const r2 = runCivilizationEmergence(ac, st, 6);
      assert.strictEqual(Object.keys(r2.clusters).length, 0);
      assert.ok(r2.history.some(e => e.kind === 'emergence_of_economic_cluster'));
      assert.ok(r2.history.some(e => e.kind === 'dissolution_of_economic_cluster'));
    } finally { rmrf(dir); }
  }));

  results.push(await test('C20-4: crisis detected from real infrastructure failure and resolved on repair', async () => {
    const { dir, st, ac, org1 } = setupWorld('c20-shock');
    try {
      const ext = createInfraAsset(ac, st, org1.id, 'ag1', 'extraction_facility', 2);
      ext.status = 'offline';
      ext.efficiency = 0;

      const r1 = runCivilizationEmergence(ac, st, 3);
      const activeShocks = Object.values(r1.shocks).filter(s => s.status === 'active');
      assert.ok(activeShocks.some(s => s.type === 'infrastructure_failure'));
      assert.ok(r1.history.some(e => e.kind === 'civilization_crisis_detected'));

      // Repair asset -> shock resolves deterministically
      repairInfraAsset(ac, st, org1.id, 'ag1', ext.id, 4);
      const r2 = runCivilizationEmergence(ac, st, 5);
      const activeAfter = Object.values(r2.shocks).filter(s => s.status === 'active');
      assert.strictEqual(activeAfter.length, 0);
      assert.ok(r2.history.some(e => e.kind === 'crisis_resolved'));
    } finally { rmrf(dir); }
  }));

  results.push(await test('C20-6: organizations autonomously adapt strategies to civilization signals', async () => {
    const { dir, st, ac, org1, org2, org3 } = setupWorld('c20-adapt');
    try {
      // Create diplomatic fragmentation between org1 and org2 -> org3 (governance/research) adapts
      setOrgRelation(ac, org1.id, org2.id, 'ag1', 'conflict', 2);
      setOrgRelation(ac, org1.id, org3.id, 'ag1', 'competition', 2);
      runCivilizationEmergence(ac, st, 3);
      assert.strictEqual(ac.civilizationEmergence.metrics.diplomaticFragmentation, 1);

      const strat3 = planOrgStrategy(ac, st, org3, 4);
      assert.ok(strat3 && strat3.activeGoal);

      // Simulate severe tech asymmetry -> lagging org1 boosts technological_advancement
      org3.org.tech.unlocked = {
        basic_logistics: 2,
        resource_efficiency: 2,
        research_methodology: 2,
        industrial_tooling: 2,
      };
      runCivilizationEmergence(ac, st, 5);
      const activeShocks = Object.values(ac.civilizationEmergence.shocks).filter(s => s.status === 'active');
      assert.ok(activeShocks.some(s => s.type === 'tech_dependency_gap'));

      const strat1 = planOrgStrategy(ac, st, org1, 6);
      assert.ok(strat1 && strat1.activeGoal);
      assert.strictEqual(strat1.activeGoal.kind, 'technological_advancement');
    } finally { rmrf(dir); }
  }));

  results.push(await test('C20-7 & C20-9: history deduplication and state/compute bounds enforced', async () => {
    const { dir, st, ac, org1, org2 } = setupWorld('c20-bounds');
    try {
      const ext = createInfraAsset(ac, st, org1.id, 'ag1', 'extraction_facility', 2);
      setOrgRelation(ac, org1.id, org2.id, 'ag1', 'trade', 2);
      ext.status = 'offline';
      for (let t = 3; t <= 45; t++) {
        runCivilizationEmergence(ac, st, t);
      }
      const sum = getCivilizationEvolutionSummary(ac);
      assert.ok(sum.clusterCount <= MAX_EMERGENT_CLUSTERS);
      assert.ok(sum.activeShocks.length <= MAX_ACTIVE_SHOCKS);
      assert.ok(sum.historyCount <= MAX_EVOLUTION_HISTORY);
      // Repeated ticks with same offline shock must not duplicate crisis_detected
      const detEvents = sum.history.filter(e => e.kind === 'civilization_crisis_detected');
      assert.strictEqual(detEvents.length, 1);
    } finally { rmrf(dir); }
  }));

  results.push(await test('C20-8 & C20-10: determinism and conservation of C14-C19 balances', async () => {
    function runOnce() {
      const { dir, st, ac, org1, org2, org3 } = setupWorld('c20-det');
      try {
        const initBal = totalEconomy(ac, st);
        createInfraAsset(ac, st, org1.id, 'ag1', 'extraction_facility', 2);
        setOrgRelation(ac, org1.id, org2.id, 'ag1', 'trade', 2);
        const actions = [];
        for (let t = 3; t <= 14; t++) {
          actions.push(runOrganizationCycle(ac, st, org1.id, t).action);
          actions.push(runOrganizationCycle(ac, st, org2.id, t).action);
          actions.push(runOrganizationCycle(ac, st, org3.id, t).action);
        }
        const endBal = totalEconomy(ac, st);
        assert.deepStrictEqual(endBal, initBal);
        return {
          hash: computeDomainStateHash(st),
          cemJson: JSON.stringify(ac.civilizationEmergence),
          actions,
        };
      } finally { rmrf(dir); }
    }
    const r1 = runOnce();
    const r2 = runOnce();
    assert.strictEqual(r1.hash, r2.hash);
    assert.strictEqual(r1.cemJson, r2.cemJson);
    assert.deepStrictEqual(r1.actions, r2.actions);
  }));

  const passed = results.filter(r => r && r.ok).length;
  console.log(`\nPhase 4.2-C20 Emergent Civilization: ${passed}/${results.length} passed`);
  if (passed !== results.length) process.exit(1);
}

phase4C20EmergenceTests().catch(err => {
  console.error(err);
  process.exit(1);
});

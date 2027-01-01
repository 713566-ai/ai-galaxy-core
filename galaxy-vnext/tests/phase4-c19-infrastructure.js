'use strict';

const { assert, mkTmp, rmrf, test, opAuth } = require('./harness');
const { SimulationKernel } = require('../kernel');
const { AgentScheduler } = require('../agents/scheduler');
const { computeDomainStateHash } = require('../domain/worldState');
const { createGroup, joinGroup } = require('../agents/world');
const {
  INFRA_ASSET_TYPES,
  MAX_INFRA_PER_ORG,
  MAX_INFRA_LEVEL,
  BASE_LOGISTICS_CAPACITY,
  getInfraModifiers,
  evaluateLogisticsCapacity,
  createInfraAsset,
  upgradeInfraAsset,
  startInfraInvestment,
  stepInfraInvestment,
  completeOrCancelProject,
  maintainOrgInfrastructure,
  repairInfraAsset,
  startProductionProject,
  stepProductionProject,
  evaluateEconomicInterdependence,
  findSupplyPartners,
  proposeOrgTrade,
  respondOrgTrade,
  executeTradeInstallment,
  setOrgRelation,
  runOrganizationCycle,
  upgradeGroupToOrganization,
  contributeToOrganization,
  contributeResourcesToOrganization,
} = require('../agents/organizations');

function setupThreeOrgs(seed = 'c19-seed') {
  const dir = mkTmp();
  const k = new SimulationKernel({ dataDir: dir }).init({ seed, worldId: 'w-c19' });
  const sched = new AgentScheduler(k);
  const op = opAuth();
  k.submitCommand({ commandId: 'c19_cmd_civ_1', type: 'civilization.create', payload: { civilizationId: 'civ1', name: 'Civ1' } }, op);
  k.submitCommand({ commandId: 'c19_cmd_emp_1', type: 'empire.create', payload: { empireId: 'emp1', name: 'Emp1', civilizationId: 'civ1' } }, op);
  k.submitCommand({ commandId: 'c19_cmd_emp_2', type: 'empire.create', payload: { empireId: 'emp2', name: 'Emp2', civilizationId: 'civ1' } }, op);
  for (let i = 1; i <= 6; i++) {
    const id = 'ag' + i;
    k.submitCommand({ commandId: 'c19_cmd_ca_' + i, type: 'agent.create', payload: { agentId: id, name: id, empireId: i % 2 ? 'emp1' : 'emp2', role: i <= 2 ? 'dev' : 'scout' } }, op);
    k.submitCommand({ commandId: 'c19_cmd_sa_' + i, type: 'agent.command', payload: { agentId: id, op: 'spawn', kind: i <= 2 ? 'dev' : 'world' } }, sched.agentAuth(id));
  }
  const st = k.getState();
  const ac = st.agentCivilization;

  const org1 = createGroup(ac, { leaderId: 'ag1', name: 'AlphaExtraction' }, 0);
  joinGroup(ac, org1.id, 'ag2', 0);
  upgradeGroupToOrganization(ac, st, org1.id, 'ag1', { specialization: 'engineering' }, 0);

  const org2 = createGroup(ac, { leaderId: 'ag3', name: 'BetaLogistics' }, 0);
  joinGroup(ac, org2.id, 'ag4', 0);
  upgradeGroupToOrganization(ac, st, org2.id, 'ag3', { specialization: 'trade' }, 0);

  const org3 = createGroup(ac, { leaderId: 'ag5', name: 'GammaResearch' }, 0);
  joinGroup(ac, org3.id, 'ag6', 0);
  upgradeGroupToOrganization(ac, st, org3.id, 'ag5', { specialization: 'research' }, 0);

  st.empires.emp1.treasury = 400;
  st.empires.emp2.treasury = 400;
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

async function phase4C19InfrastructureTests() {
  const results = [];

  results.push(await test('C19-1 & C19-2: infra asset creation, count cap and level cap', async () => {
    const { dir, st, ac, org1 } = setupThreeOrgs('c19-cap');
    try {
      assert.ok(INFRA_ASSET_TYPES.includes('extraction_facility'));
      assert.ok(INFRA_ASSET_TYPES.includes('logistics_hub'));
      const first = createInfraAsset(ac, st, org1.id, 'ag1', 'extraction_facility', 2);
      assert.strictEqual(first.type, 'extraction_facility');
      assert.strictEqual(first.owner, org1.id);
      assert.strictEqual(first.level, 1);
      assert.strictEqual(first.status, 'operational');
      assert.strictEqual(org1.org.treasury, 60);
      assert.strictEqual(org1.org.resources, 18);

      org1.org.treasury = 500;
      org1.org.resources = 100;
      createInfraAsset(ac, st, org1.id, 'ag1', 'manufacturing_facility', 2);
      createInfraAsset(ac, st, org1.id, 'ag1', 'logistics_hub', 2);
      createInfraAsset(ac, st, org1.id, 'ag1', 'storage_facility', 2);
      assert.strictEqual(Object.keys(org1.org.infrastructure.assets).length, MAX_INFRA_PER_ORG);
      assert.throws(() => createInfraAsset(ac, st, org1.id, 'ag1', 'research_center', 2), /maximum infrastructure assets/);

      upgradeInfraAsset(ac, st, org1.id, 'ag1', first.id, 3);
      upgradeInfraAsset(ac, st, org1.id, 'ag1', first.id, 4);
      assert.strictEqual(first.level, MAX_INFRA_LEVEL);
      assert.throws(() => upgradeInfraAsset(ac, st, org1.id, 'ag1', first.id, 5), /maximum level/);
    } finally { rmrf(dir); }
  }));

  results.push(await test('C19-3: infrastructure investment and safe cancellation refund', async () => {
    const { dir, st, ac, org1 } = setupThreeOrgs('c19-inv');
    try {
      const inv1 = startInfraInvestment(ac, st, org1.id, 'ag1', { mode: 'build', assetType: 'manufacturing_facility' }, 2);
      assert.strictEqual(inv1.isInvestment, true);
      assert.strictEqual(org1.org.reservedBudget, inv1.budget);
      assert.strictEqual(org1.org.reservedResources, inv1.inputResources);

      stepInfraInvestment(ac, st, org1.id, inv1.id, 'ag1', 3);
      const cancelRes = completeOrCancelProject(ac, org1.id, inv1.id, 'ag1', 'cancelled', 4);
      assert.ok(cancelRes.released > 0);
      assert.ok(cancelRes.releasedResources > 0);
      assert.strictEqual(org1.org.reservedBudget, 0);
      assert.strictEqual(org1.org.reservedResources, 0);
      assert.strictEqual(Object.keys(org1.org.infrastructure.assets).length, 0);

      const inv2 = startInfraInvestment(ac, st, org1.id, 'ag1', { mode: 'build', assetType: 'manufacturing_facility' }, 5);
      stepInfraInvestment(ac, st, org1.id, inv2.id, 'ag1', 6);
      const step2 = stepInfraInvestment(ac, st, org1.id, inv2.id, 'ag1', 7);
      assert.strictEqual(inv2.status, 'completed');
      assert.ok(step2.asset && step2.asset.type === 'manufacturing_facility');
      assert.strictEqual(org1.org.reservedBudget, 0);
      assert.strictEqual(org1.org.reservedResources, 0);
    } finally { rmrf(dir); }
  }));

  results.push(await test('C19-4 & C19-5: infra impact on production, offline block and multi-org chain', async () => {
    const { dir, st, ac, org1, org2 } = setupThreeOrgs('c19-chain');
    try {
      const baseProd = startProductionProject(ac, st, org2.id, 'ag3', { outputKind: 'resources', outputAmount: 10, budget: 8, inputResources: 2, stages: 1 }, 2);
      const stepBase = stepProductionProject(ac, st, org2.id, baseProd.id, 'ag3', 3);

      const ext = createInfraAsset(ac, st, org1.id, 'ag1', 'extraction_facility', 2);
      assert.ok(getInfraModifiers(org1).productionMultiplier > 1);
      const pExt = startProductionProject(ac, st, org1.id, 'ag1', { chainId: 'chain_extraction' }, 3);
      const s1 = stepProductionProject(ac, st, org1.id, pExt.id, 'ag1', 4);
      const s2 = stepProductionProject(ac, st, org1.id, pExt.id, 'ag1', 5);
      assert.strictEqual(s1.produced, 0);
      assert.ok(s2.produced > stepBase.produced);

      // Multi-org chain: org1 trades extracted resources -> org2 manufactures finished goods
      createInfraAsset(ac, st, org2.id, 'ag3', 'manufacturing_facility', 2);
      org2.org.tech.unlocked.tech_industrial_assembly = { id: 'tech_industrial_assembly', level: 2 };
      const ag = proposeOrgTrade(ac, st, org1.id, org2.id, 'ag1', {
        offerKind: 'resources', offerAmount: 6, requestKind: 'treasury', requestAmount: 8, installments: 1,
      }, 6);
      respondOrgTrade(ac, st, ag.id, org2.id, 'ag3', true, 6);
      executeTradeInstallment(ac, st, ag.id, org1.id, 'ag1', 7);
      executeTradeInstallment(ac, st, ag.id, org2.id, 'ag3', 7);

      const pProc = startProductionProject(ac, st, org2.id, 'ag3', { chainId: 'chain_processing' }, 8);
      stepProductionProject(ac, st, org2.id, pProc.id, 'ag3', 9);
      stepProductionProject(ac, st, org2.id, pProc.id, 'ag3', 10);
      assert.strictEqual(pProc.status, 'completed');

      const pFin = startProductionProject(ac, st, org2.id, 'ag3', { chainId: 'chain_finished' }, 11);
      stepProductionProject(ac, st, org2.id, pFin.id, 'ag3', 12);
      const finOut = stepProductionProject(ac, st, org2.id, pFin.id, 'ag3', 13);
      assert.strictEqual(pFin.status, 'completed');
      assert.ok(finOut.produced > 0);

      // Offline asset cannot be exploited
      ext.status = 'offline';
      ext.efficiency = 0;
      assert.throws(() => startProductionProject(ac, st, org1.id, 'ag1', { chainId: 'chain_extraction' }, 14), /operational extraction_facility required/);
    } finally { rmrf(dir); }
  }));

  results.push(await test('C19-6 & C19-7: supplier selection and logistics capacity limit', async () => {
    const { dir, st, ac, org1, org2, org3 } = setupThreeOrgs('c19-log');
    try {
      org1.org.econReputation = 0.9;
      org1.org.resources = 60;
      org2.org.econReputation = 0.4;
      org2.org.resources = 10;
      const partners = findSupplyPartners(ac, st, org3, 'resources', 2);
      assert.ok(partners.length >= 2);
      assert.strictEqual(partners[0].partner.id, org1.id);

      assert.strictEqual(evaluateLogisticsCapacity(org1, 3).capacity, BASE_LOGISTICS_CAPACITY);
      const ag = proposeOrgTrade(ac, st, org1.id, org2.id, 'ag1', {
        offerKind: 'resources', offerAmount: 15, requestKind: 'treasury', requestAmount: 10, installments: 1,
      }, 3);
      respondOrgTrade(ac, st, ag.id, org2.id, 'ag3', true, 3);
      executeTradeInstallment(ac, st, ag.id, org1.id, 'ag1', 4);
      assert.strictEqual(ag.obligations.fromRemaining, 5); // capped at BASE_LOGISTICS_CAPACITY=10
      // Second delivery on another agreement in the same tick must fail due to exhausted logistics capacity
      const ag2 = proposeOrgTrade(ac, st, org1.id, org3.id, 'ag1', {
        offerKind: 'resources', offerAmount: 4, requestKind: 'treasury', requestAmount: 4, installments: 1,
      }, 4);
      respondOrgTrade(ac, st, ag2.id, org3.id, 'ag5', true, 4);
      assert.throws(() => executeTradeInstallment(ac, st, ag2.id, org1.id, 'ag1', 4), /insufficient logistics capacity/);

      createInfraAsset(ac, st, org1.id, 'ag1', 'logistics_hub', 5);
      assert.ok(evaluateLogisticsCapacity(org1, 6).capacity > BASE_LOGISTICS_CAPACITY);
      executeTradeInstallment(ac, st, ag.id, org1.id, 'ag1', 6);
      assert.strictEqual(ag.obligations.fromRemaining, 0);
    } finally { rmrf(dir); }
  }));

  results.push(await test('C19-8, C19-9 & C19-10: critical dependency, disruption and recovery', async () => {
    const { dir, st, ac, org1, org2, org3 } = setupThreeOrgs('c19-resil');
    try {
      const ext = createInfraAsset(ac, st, org1.id, 'ag1', 'extraction_facility', 2);
      const ag = proposeOrgTrade(ac, st, org1.id, org3.id, 'ag1', {
        offerKind: 'resources', offerAmount: 8, requestKind: 'treasury', requestAmount: 8, installments: 1,
      }, 2);
      respondOrgTrade(ac, st, ag.id, org3.id, 'ag5', true, 2);
      executeTradeInstallment(ac, st, ag.id, org1.id, 'ag1', 3);
      executeTradeInstallment(ac, st, ag.id, org3.id, 'ag5', 3);

      const dep1 = evaluateEconomicInterdependence(ac, st, org3, 4);
      assert.strictEqual(dep1.criticalDependencies.length, 1);
      assert.strictEqual(dep1.criticalDependencies[0].supplierOrgId, org1.id);
      assert.strictEqual(dep1.criticalDependencies[0].disrupted, false);

      const diversification = runOrganizationCycle(ac, st, org3.id, 4);
      assert.equal(diversification.action, 'supply_diversification_proposed');
      assert.equal(diversification.fromSupplierId, org1.id);
      assert.equal(diversification.toOrgId, org2.id);
      assert.equal(diversification.dependencyShare, 1);

      // Drain org1 treasury -> maintenance fails over 2 ticks -> degraded -> offline
      st.world.economy.credits += org1.org.treasury;
      org1.org.treasury = 0;
      const m1 = maintainOrgInfrastructure(ac, st, org1.id, 'ag1', 5);
      assert.strictEqual(m1.degraded, 1);
      assert.strictEqual(ext.status, 'degraded');
      const m2 = maintainOrgInfrastructure(ac, st, org1.id, 'ag1', 6);
      assert.strictEqual(m2.offline, 1);
      assert.strictEqual(ext.status, 'offline');

      const dep2 = evaluateEconomicInterdependence(ac, st, org3, 7);
      assert.strictEqual(dep2.criticalDependencies[0].disrupted, true);
      assert.ok(org3.org.infrastructure.events.some(e => e.kind === 'supply_disruption'));

      const alts = findSupplyPartners(ac, st, org3, 'resources', 7);
      assert.ok(alts.every(p => p.partner.id !== org1.id));
      assert.ok(alts.some(p => p.partner.id === org2.id));

      // Recovery: inject funds & repair asset -> dependency clears
      st.empires.emp1.treasury += 20;
      contributeToOrganization(ac, st, org1.id, 'ag1', 20, 8);
      const rep = repairInfraAsset(ac, st, org1.id, 'ag1', ext.id, 8);
      assert.strictEqual(rep.repaired, true);
      assert.strictEqual(ext.status, 'operational');
      const dep3 = evaluateEconomicInterdependence(ac, st, org3, 9);
      assert.strictEqual(dep3.criticalDependencies[0].disrupted, false);
    } finally { rmrf(dir); }
  }));

  results.push(await test('C19-14: production commitments cannot spend protected operating treasury', async () => {
    const { dir, st, ac, org1 } = setupThreeOrgs('c19-operating-reserve');
    try {
      org1.org.treasury = 13;
      org1.org.reservedBudget = 0;
      assert.throws(() => startProductionProject(ac, st, org1.id, 'ag1', {
        title: 'reserve-boundary-test', budget: 10, inputResources: 0, stages: 1,
      }, 2), /insufficient discretionary organization treasury/);
      assert.equal(org1.org.treasury, 13);
      assert.equal(org1.org.reservedBudget, 0);
      assert.equal(Object.values(org1.org.projects).some(project => project.title === 'reserve-boundary-test'), false);
    } finally { rmrf(dir); }
  }));

  results.push(await test('C19-13: zero-output production fails and is excluded from successful production metrics', async () => {
    const { dir, st, ac, org1 } = setupThreeOrgs('c19-zero-output');
    try {
      createInfraAsset(ac, st, org1.id, 'ag1', 'extraction_facility', 1);
      const project = startProductionProject(ac, st, org1.id, 'ag1', { chainId: 'chain_extraction' }, 2);
      st.world.economy.resources = 0;
      stepProductionProject(ac, st, org1.id, project.id, 'ag1', 3);
      const result = stepProductionProject(ac, st, org1.id, project.id, 'ag1', 4);
      assert.equal(result.project.status, 'failed');
      assert.equal(result.project.outputIssued, true);
      assert.equal(result.project.outputProduced, 0);
      assert.equal(org1.org.productionStats.completedProduction, 0);
      assert.equal(org1.org.productionStats.cancelledProduction, 1);
      assert.ok(org1.org.ledger.some(entry => entry.kind === 'prod_failed' && entry.note.includes(project.id)));
      assert.ok(org1.org.reputation < 0.5);
    } finally { rmrf(dir); }
  }));

  results.push(await test('C19-11 & C19-12: conservation and determinism', async () => {
    const { dir, st, ac, org1, org2 } = setupThreeOrgs('c19-cons');
    try {
      const initial = totalEconomy(ac, st);
      const ext = createInfraAsset(ac, st, org1.id, 'ag1', 'extraction_facility', 2);
      const inv = startInfraInvestment(ac, st, org2.id, 'ag3', { mode: 'build', assetType: 'logistics_hub' }, 2);
      stepInfraInvestment(ac, st, org2.id, inv.id, 'ag3', 3);
      stepInfraInvestment(ac, st, org2.id, inv.id, 'ag3', 4);
      maintainOrgInfrastructure(ac, st, org1.id, 'ag1', 5);
      const prod = startProductionProject(ac, st, org1.id, 'ag1', { chainId: 'chain_extraction' }, 5);
      stepProductionProject(ac, st, org1.id, prod.id, 'ag1', 6);
      stepProductionProject(ac, st, org1.id, prod.id, 'ag1', 7);
      ext.status = 'degraded';
      repairInfraAsset(ac, st, org1.id, 'ag1', ext.id, 8);

      const after = totalEconomy(ac, st);
      assert.strictEqual(after.credits, initial.credits);
      assert.strictEqual(after.resources, initial.resources);
    } finally { rmrf(dir); }

    function runOnce() {
      const { dir: d, st: s, ac: a, org1: o1, org2: o2, org3: o3 } = setupThreeOrgs('c19-det');
      try {
        createInfraAsset(a, s, o1.id, 'ag1', 'extraction_facility', 2);
        setOrgRelation(a, o1.id, o2.id, 'ag1', 'trade', 2);
        const acts = [];
        for (let t = 3; t <= 12; t++) {
          acts.push(runOrganizationCycle(a, s, o1.id, t).action);
          acts.push(runOrganizationCycle(a, s, o2.id, t).action);
          acts.push(runOrganizationCycle(a, s, o3.id, t).action);
        }
        return { hash: computeDomainStateHash(s), acJson: JSON.stringify(a), acts };
      } finally { rmrf(d); }
    }
    const r1 = runOnce();
    const r2 = runOnce();
    assert.strictEqual(r1.hash, r2.hash);
    assert.strictEqual(r1.acJson, r2.acJson);
    assert.deepStrictEqual(r1.acts, r2.acts);
  }));

  const passed = results.filter(r => r && r.ok).length;
  console.log(`\nPhase 4.2-C19 Infrastructure & Interdependence: ${passed}/${results.length} passed`);
  if (passed !== results.length) process.exit(1);
}

phase4C19InfrastructureTests().catch(err => {
  console.error(err);
  process.exit(1);
});

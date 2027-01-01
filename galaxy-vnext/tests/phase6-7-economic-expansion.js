'use strict';

const path = require('path');
const { assert, mkTmp, rmrf, test } = require('./harness');
const { SimulationKernel } = require('../kernel');
const { computeDomainStateHash } = require('../domain/worldState');
const { createRealEconomy } = require('../economy/real-economy');
const { createBusinessBrain } = require('../economy/real-economy/business-brain');
const { createProductFactory, createLocalFileBuildAdapter } = require('../economy/real-economy/product-factory');
const { createAutonomousSales } = require('../economy/real-economy/sales');
const { createFinancialAutonomy } = require('../economy/real-economy/financial-autonomy');
const { createSelfSustainingEconomy } = require('../economy/real-economy/self-sustaining');
const { createEconomicLearning } = require('../economy/real-economy/economic-learning');
const { createEconomicExpansion, EXPANSION_CYCLE_PHASES } = require('../economy/real-economy/economic-expansion');
const { ProductionNetworkExpander } = require('../economy/real-economy/economic-expansion/network/productionNetworkExpander');

async function phase67EconomicExpansionTests() {
  const results = [];

  results.push(await test('Production network enforces producer-wide capacity', async () => {
    const links = [];
    const store = {
      listNetworkLinks: () => links.slice(),
      upsertNetworkLink: link => {
        const index = links.findIndex(existing => existing.linkId === link.linkId);
        if (index < 0) links.push(link);
        else links[index] = link;
      },
    };
    const expander = new ProductionNetworkExpander({ config: { maxSingleConcentrationShare: 1 }, store });
    const result = expander.analyzeAndExpandNetwork({
      producers: [{ id: 'prod_capacity', outputKind: 'widget', availableCapacity: 10 }],
      consumers: [
        { id: 'cons_one', neededKind: 'widget', demandVolume: 6 },
        { id: 'cons_two', neededKind: 'widget', demandVolume: 6 },
      ],
    });
    assert.strictEqual(links.reduce((total, link) => total + link.allocatedCapacity, 0), 10);
    assert.strictEqual(result.bottlenecks[0].shortfall, 2);
    assert.deepStrictEqual(result.productionGaps[0], { consumerId: 'cons_two', missingKind: 'widget', demandVolume: 2 });

    const subsequent = expander.analyzeAndExpandNetwork({
      producers: [{ id: 'prod_capacity', outputKind: 'widget', availableCapacity: 10 }],
      consumers: [{ id: 'cons_three', neededKind: 'widget', demandVolume: 6 }],
    });
    assert.strictEqual(links.reduce((total, link) => total + link.allocatedCapacity, 0), 10);
    assert.strictEqual(subsequent.bottlenecks[0].shortfall, 6);
  }));

  results.push(await test('1-6. Opportunity Discovery, risk gating, Venture creation, existing agents & lifecycle', async () => {
    const dir = mkTmp();
    try {
      const agents = [{ agentId: 'ag_eng_1', role: 'dev' }];
      const ss = createSelfSustainingEconomy({ dataDir: path.join(dir, 'ss') }, { agentRegistry: { listAgents: () => agents } });
      const ee = createEconomicExpansion(
        { dataDir: path.join(dir, 'ee') },
        { selfSustaining: ss, agentRegistry: { listAgents: () => agents } }
      );

      // 1 & 2. High-risk/low-confidence opportunity rejected; valid one evaluated
      const opps = ee.discoverOpportunities({
        signals: [
          {
            type: 'risky_bet',
            source: 'unverified',
            rationale: 'Too risky',
            expectedProfitMinor: 9000,
            startupBudgetMinor: 4000,
            riskScore: 0.9,
            confidence: 0.2,
          },
          {
            type: 'utility_gap',
            source: 'sales_demand',
            rationale: 'Developers need local JSON schema validator',
            expectedProfitMinor: 6000,
            startupBudgetMinor: 3500,
            riskScore: 0.25,
            confidence: 0.85,
            specialization: 'engineering',
          },
        ],
      });
      assert.strictEqual(opps.length, 2);
      const rejected = opps.find(o => o.type === 'risky_bet');
      const valid = opps.find(o => o.type === 'utility_gap');
      assert.strictEqual(rejected.status, 'rejected');
      assert.strictEqual(valid.status, 'evaluated');

      // Cannot create venture from rejected opportunity
      assert.throws(() => ee.createVentureFromOpportunity(rejected.opportunityId), /rejected opportunity/);

      // 3, 5, 6. Create venture, assign existing agent, establish in Stage 6.5
      const vRes = ee.createVentureFromOpportunity(valid.opportunityId);
      assert.strictEqual(vRes.venture.leadAgentId, 'ag_eng_1');
      assert.strictEqual(vRes.venture.stage, 'EVALUATED');
      ee.transitionVentureStage(vRes.venture.ventureId, 'APPROVED');
      ee.transitionVentureStage(vRes.venture.ventureId, 'FUNDED');
      const est = ee.transitionVentureStage(vRes.venture.ventureId, 'ESTABLISHED');
      assert.ok(est.departmentId && est.selfSustainingVentureId);
    } finally { rmrf(dir); }
  }));

  results.push(await test('7-11. Production Network Expansion, Market Intelligence, Capital Allocation & Double-Funding Guard', async () => {
    const dir = mkTmp();
    try {
      const fa = createFinancialAutonomy({ dataDir: path.join(dir, 'fa') });
      const acc = fa.createTreasuryAccount({ currency: 'USD' });
      fa.depositTreasuryCapital(acc.accountId, 50000, 'USD', { kind: 'owner_contribution' });
      const grant = fa.grantPermission({ maxLevel: 'APPROVE_LOCAL', currency: 'USD', singleOpLimitMinor: 20000 }, { ownerApproved: true });

      const el = createEconomicLearning({ dataDir: path.join(dir, 'el') });
      const ee = createEconomicExpansion({ dataDir: path.join(dir, 'ee') }, { financialAutonomy: fa, economicLearning: el });

      // 7 & 11. Production network expansion & concentration resilience
      const net = ee.analyzeAndExpandNetwork({
        producers: [
          { id: 'prod_A', outputKind: 'json_tools', availableCapacity: 10 },
          { id: 'prod_B', outputKind: 'cli_tools', availableCapacity: 5 },
        ],
        consumers: [
          { id: 'cons_1', neededKind: 'json_tools', demandVolume: 6 },
          { id: 'cons_2', neededKind: 'cli_tools', demandVolume: 3 },
          { id: 'cons_3', neededKind: 'ai_audit', demandVolume: 4 },
        ],
      });
      assert.strictEqual(net.newLinksCreated, 2);
      assert.strictEqual(net.productionGaps.length, 1);
      assert.strictEqual(net.productionGaps[0].missingKind, 'ai_audit');
      assert.strictEqual(net.criticalDependencies.length, 0);

      // 8. Market expansion intelligence
      const mkts = ee.evaluateMarkets([
        { name: 'Local CLI Market', demandScore: 0.8, competitionScore: 0.3, avgPriceMinor: 4900, unitCostMinor: 1500, transportCostMinor: 200 },
        { name: 'Crowded Low Margin', demandScore: 0.3, competitionScore: 0.9, avgPriceMinor: 1000, unitCostMinor: 900, transportCostMinor: 200 },
      ]);
      assert.strictEqual(mkts[0].recommended, true);
      assert.strictEqual(mkts[1].recommended, false);

      // 4, 9, 10. Capital allocation respects Stage 6.4 permissions & blocks double-funding
      const opp = ee.discoverOpportunities({
        signals: [{ type: 'cli_pack', source: 'market', rationale: 'Strong demand', expectedProfitMinor: 5000, startupBudgetMinor: 4000, riskScore: 0.2, confidence: 0.8 }],
      })[0];
      const v = ee.createVentureFromOpportunity(opp.opportunityId).venture;

      assert.throws(() => ee.allocateCapitalForVenture(v), /denied by Stage 6.4/);
      const alloc = ee.allocateCapitalForVenture(v, { grantId: grant.grantId });
      assert.strictEqual(alloc.ok, true);
      assert.strictEqual(alloc.budget.status, 'active');

      // Double funding blocked
      assert.throws(() => ee.allocateCapitalForVenture(v, { grantId: grant.grantId }), /already been funded/);
    } finally { rmrf(dir); }
  }));

  results.push(await test('12-18. Stage 6.1-6.6 full cycle, Persistence, Idempotency, Determinism, Bounds & Kernel isolation', async () => {
    function runCycleDet(baseDir) {
      const fixedIso = '2026-12-27T00:00:00.000Z';
      const eco = createRealEconomy({ dataDir: path.join(baseDir, 'eco') });
      const bb = createBusinessBrain({ dataDir: path.join(baseDir, 'bb') }, { realEconomy: eco });
      const pf = createProductFactory({ dataDir: path.join(baseDir, 'pf') }, { devAgentAdapter: createLocalFileBuildAdapter(), realEconomy: eco });
      const sales = createAutonomousSales({ dataDir: path.join(baseDir, 'sales') }, { productFactory: pf, realEconomy: eco });
      const fa = createFinancialAutonomy({ dataDir: path.join(baseDir, 'fa') }, { realEconomy: eco });
      const acc = fa.createTreasuryAccount({ currency: 'USD' }, { nowIso: fixedIso });
      fa.depositTreasuryCapital(acc.accountId, 60000, 'USD', { kind: 'owner_contribution' }, { nowIso: fixedIso });
      const grant = fa.grantPermission({ grantId: 'perm_det', maxLevel: 'APPROVE_LOCAL', currency: 'USD', singleOpLimitMinor: 20000 }, { ownerApproved: true, nowIso: fixedIso });
      const ss = createSelfSustainingEconomy({ dataDir: path.join(baseDir, 'ss') }, { financialAutonomy: fa, productFactory: pf, sales, businessBrain: bb, realEconomy: eco });
      const el = createEconomicLearning({ dataDir: path.join(baseDir, 'el') }, { businessBrain: bb, productFactory: pf, sales, financialAutonomy: fa, selfSustaining: ss });

      const ee = createEconomicExpansion(
        { dataDir: path.join(baseDir, 'ee'), maxNewVenturesPerCycle: 1 },
        { businessBrain: bb, sales, financialAutonomy: fa, selfSustaining: ss, economicLearning: el }
      );

      const res = ee.runExpansionCycle({
        signals: [
          { type: 'opp_high', source: 'market', rationale: 'High ROI', expectedProfitMinor: 8000, startupBudgetMinor: 4000, riskScore: 0.2, confidence: 0.9 },
          { type: 'opp_second', source: 'market', rationale: 'Capped out by maxNewVenturesPerCycle=1', expectedProfitMinor: 3000, startupBudgetMinor: 3000, riskScore: 0.2, confidence: 0.8 },
        ],
        markets: [{ name: 'DevTools Local', demandScore: 0.85, competitionScore: 0.25, avgPriceMinor: 5000, unitCostMinor: 1500, transportCostMinor: 100 }],
      }, { grantId: grant.grantId, idempotencyKey: 'cyc_det_1', nowIso: fixedIso });

      return { ee, el, ss, res };
    }

    const d1 = mkTmp();
    const d2 = mkTmp();
    try {
      const k = new SimulationKernel({ dataDir: path.join(d1, 'kernel') }).init({ seed: 'ee-iso', worldId: 'w-ee' });
      const hashBefore = computeDomainStateHash(k.getState());

      const r1 = runCycleDet(d1);
      const r2 = runCycleDet(d2);

      // 15. Determinism
      assert.strictEqual(JSON.stringify(r1.res.cycle), JSON.stringify(r2.res.cycle));

      // 16. Expansion limits enforced (maxNewVenturesPerCycle = 1)
      assert.strictEqual(r1.res.cycle.establishedVentures.length, 1);
      assert.deepStrictEqual(r1.res.cycle.phasesExecuted, [...EXPANSION_CYCLE_PHASES]);

      // 12. Integrated with Stage 6.6 Learning
      assert.strictEqual(r1.el.getExperiences().length, 1);

      // 14. Cycle idempotency
      const dupCyc = r1.ee.runExpansionCycle({}, { idempotencyKey: 'cyc_det_1' });
      assert.strictEqual(dupCyc.deduplicated, true);

      // 13. Persistence & recovery across restart
      const eeReloaded = createEconomicExpansion({ dataDir: path.join(d1, 'ee') });
      assert.strictEqual(eeReloaded.listVentures().length, 1);
      assert.strictEqual(eeReloaded.listOpportunities().length, 2);
      assert.strictEqual(eeReloaded.listCycles().length, 1);

      // 17. SimulationKernel & WorldState untouched
      assert.strictEqual(computeDomainStateHash(k.getState()), hashBefore);
    } finally {
      rmrf(d1);
      rmrf(d2);
    }
  }));

  const passed = results.filter(r => r && r.ok).length;
  console.log(`\nPhase 6.7 Autonomous Economic Expansion Tests: ${passed}/${results.length} passed`);
  if (passed !== results.length) process.exit(1);
}

phase67EconomicExpansionTests().catch(err => {
  console.error(err);
  process.exit(1);
});

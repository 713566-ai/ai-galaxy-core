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
const { createEconomicLearning, IMPROVEMENT_PHASES } = require('../economy/real-economy/economic-learning');

async function phase66EconomicLearningTests() {
  const results = [];

  results.push(await test('1-4. Experience memory persistence, reload, outcome analysis & repeating error detection', async () => {
    const dir = mkTmp();
    try {
      const el = createEconomicLearning({ dataDir: path.join(dir, 'el') });

      el.recordExperience({
        category: 'sales',
        strategyName: 'direct_utility_license',
        departmentId: 'dept_sales',
        decisionSummary: 'Sold local config validator',
        expectedOutcomeMinor: 4000,
        actualOutcomeMinor: 5000,
        costMinor: 1000,
        success: true,
        idempotencyKey: 'exp_1',
      });
      el.recordExperience({
        category: 'sales',
        strategyName: 'direct_utility_license',
        departmentId: 'dept_sales',
        decisionSummary: 'Second utility sale',
        expectedOutcomeMinor: 4000,
        actualOutcomeMinor: 4500,
        costMinor: 1000,
        success: true,
        idempotencyKey: 'exp_2',
      });
      el.recordExperience({
        category: 'investment',
        strategyName: 'unvalidated_ads',
        departmentId: 'dept_mkt',
        decisionSummary: 'Ad experiment 1',
        expectedOutcomeMinor: 5000,
        actualOutcomeMinor: -3000,
        costMinor: 3000,
        success: false,
        rootCause: 'no_market_fit',
        idempotencyKey: 'exp_3',
      });
      el.recordExperience({
        category: 'investment',
        strategyName: 'unvalidated_ads',
        departmentId: 'dept_mkt',
        decisionSummary: 'Ad experiment 2',
        expectedOutcomeMinor: 5000,
        actualOutcomeMinor: -2500,
        costMinor: 2500,
        success: false,
        rootCause: 'no_market_fit',
        idempotencyKey: 'exp_4',
      });
      el.recordExperience({
        category: 'sales',
        strategyName: 'high_cost_sales',
        decisionSummary: 'High-cost successful sale 1',
        actualOutcomeMinor: 100,
        costMinor: 1000,
        success: true,
        idempotencyKey: 'exp_5',
      });
      el.recordExperience({
        category: 'sales',
        strategyName: 'high_cost_sales',
        decisionSummary: 'High-cost successful sale 2',
        actualOutcomeMinor: 100,
        costMinor: 1000,
        success: true,
        idempotencyKey: 'exp_6',
      });

      // 2. Reload after restart
      const elReloaded = createEconomicLearning({ dataDir: path.join(dir, 'el') });
      assert.strictEqual(elReloaded.getExperiences().length, 6);

      // 3 & 4. Analysis identifies profitable, unprofitable, repeating errors & ineffective dept
      const analysis = elReloaded.analyzeOutcomes();
      assert.strictEqual(analysis.status, 'analyzed');
      assert.strictEqual(analysis.profitableStrategies[0].strategyName, 'direct_utility_license');
      const highCostStrategy = analysis.unprofitableStrategies.find(s => s.strategyName === 'high_cost_sales');
      assert.ok(highCostStrategy);
      assert.strictEqual(highCostStrategy.netOutcomeMinor, -1800);
      assert.strictEqual(analysis.profitableStrategies.find(s => s.strategyName === 'direct_utility_license').netOutcomeMinor, 7500);
      assert.strictEqual(analysis.repeatingErrors[0].rootCause, 'no_market_fit');
      assert.strictEqual(analysis.repeatingErrors[0].occurrences, 2);
      assert.strictEqual(analysis.ineffectiveDepartments[0].departmentId, 'dept_mkt');
    } finally { rmrf(dir); }
  }));

  results.push(await test('5-9. Strategy learning, predictive intelligence, adaptive management, financial bounds & idempotency', async () => {
    const dir = mkTmp();
    try {
      const fa = createFinancialAutonomy({ dataDir: path.join(dir, 'fa') });
      const grant = fa.grantPermission({ maxLevel: 'APPROVE_LOCAL', currency: 'USD', singleOpLimitMinor: 10000 }, { ownerApproved: true });

      const el = createEconomicLearning({ dataDir: path.join(dir, 'el') }, { financialAutonomy: fa });
      el.recordExperience({ category: 'sales', strategyName: 'proven_strat', decisionSummary: 'Win 1', expectedOutcomeMinor: 2000, actualOutcomeMinor: 3000, costMinor: 500, success: true, idempotencyKey: 'k1' });
      el.recordExperience({ category: 'sales', strategyName: 'proven_strat', decisionSummary: 'Win 2', expectedOutcomeMinor: 2000, actualOutcomeMinor: 3500, costMinor: 500, success: true, idempotencyKey: 'k2' });
      el.recordExperience({ category: 'production', strategyName: 'bad_strat', decisionSummary: 'Loss 1', expectedOutcomeMinor: 1000, actualOutcomeMinor: -2000, costMinor: 2000, success: false, rootCause: 'overspend', idempotencyKey: 'k3' });
      el.recordExperience({ category: 'production', strategyName: 'bad_strat', decisionSummary: 'Loss 2', expectedOutcomeMinor: 1000, actualOutcomeMinor: -1500, costMinor: 1500, success: false, rootCause: 'overspend', idempotencyKey: 'k4' });

      // 5. Strategy learning & comparison
      const learned = el.learnStrategiesFromHistory();
      assert.ok(learned.proven.includes('proven_strat'));
      assert.ok(learned.deprecated.includes('bad_strat'));
      const cmp = el.compareStrategies();
      assert.strictEqual(cmp[0].strategyName, 'proven_strat');

      // 6. Predictive intelligence respects data size & never claims verified fact
      const pred = el.forecastEconomy({ strategyName: 'proven_strat' });
      assert.strictEqual(pred.isVerifiedFact, false);
      assert.strictEqual(pred.demandOutlook, 'growing');
      assert.strictEqual(pred.expansionViability, 'favorable');

      // 7 & 8. Adaptive business management enforces bounds & Stage 6.4 permissions
      assert.throws(() => el.applyBusinessAdaptation({
        idempotencyKey: 'bad_price', kind: 'price_adjustment', adjustmentRatio: 0.9,
      }), /exceeds maxPriceAdjustmentRatio/);

      assert.throws(() => el.applyBusinessAdaptation({
        idempotencyKey: 'unauth_bud', kind: 'budget_optimization', shiftRatio: 0.1, amountMinor: 5000,
      }), /denied by Stage 6.4/);

      const adOk = el.applyBusinessAdaptation({
        idempotencyKey: 'auth_bud_1', kind: 'budget_optimization', shiftRatio: 0.1, amountMinor: 5000,
      }, { grantId: grant.grantId });
      assert.strictEqual(adOk.deduplicated, false);

      // 9. No re-application of the same economic decision
      const adDup = el.applyBusinessAdaptation({
        idempotencyKey: 'auth_bud_1', kind: 'budget_optimization', shiftRatio: 0.1, amountMinor: 5000,
      }, { grantId: grant.grantId });
      assert.strictEqual(adDup.deduplicated, true);

      // Closed improvement loop executes all 7 phases
      const cycRes = el.runImprovementCycle({ idempotencyKey: 'cyc_main' });
      assert.deepStrictEqual(cycRes.cycle.phasesExecuted, [...IMPROVEMENT_PHASES]);
      assert.strictEqual(cycRes.cycle.verified, true);
    } finally { rmrf(dir); }
  }));

  results.push(await test('10-12. Determinism, Stage 6.1-6.5 integration & SimulationKernel/WorldState isolation', async () => {
    function runDeterministic(seedDir) {
      const fixedIso = '2026-12-27T00:00:00.000Z';
      const el = createEconomicLearning({ dataDir: path.join(seedDir, 'el') });
      el.recordExperience({ category: 'sales', strategyName: 'sA', decisionSummary: 'D1', expectedOutcomeMinor: 1000, actualOutcomeMinor: 2000, costMinor: 500, success: true, idempotencyKey: 'd1' }, { nowIso: fixedIso });
      el.recordExperience({ category: 'sales', strategyName: 'sA', decisionSummary: 'D2', expectedOutcomeMinor: 1000, actualOutcomeMinor: 2500, costMinor: 500, success: true, idempotencyKey: 'd2' }, { nowIso: fixedIso });
      const res = el.runImprovementCycle({ cycleId: 'cyc_det', idempotencyKey: 'cyc_det', nowIso: fixedIso });
      return JSON.stringify(res);
    }

    const d1 = mkTmp();
    const d2 = mkTmp();
    try {
      // 10. Determinism
      assert.strictEqual(runDeterministic(d1), runDeterministic(d2));

      // 11 & 12. Integration with Stage 6.1-6.5 & Kernel isolation
      const k = new SimulationKernel({ dataDir: path.join(d1, 'kernel') }).init({ seed: 'el-iso', worldId: 'w-el' });
      const hashBefore = computeDomainStateHash(k.getState());

      const eco = createRealEconomy({ dataDir: path.join(d1, 'eco') });
      const bb = createBusinessBrain({ dataDir: path.join(d1, 'bb') }, { realEconomy: eco });
      const pf = createProductFactory({ dataDir: path.join(d1, 'pf') }, { devAgentAdapter: createLocalFileBuildAdapter() });
      const sales = createAutonomousSales({ dataDir: path.join(d1, 'sales') }, { productFactory: pf, realEconomy: eco });
      const fa = createFinancialAutonomy({ dataDir: path.join(d1, 'fa') }, { realEconomy: eco });
      const ss = createSelfSustainingEconomy({ dataDir: path.join(d1, 'ss') }, { realEconomy: eco, financialAutonomy: fa, productFactory: pf, sales, businessBrain: bb });

      const dept = ss.createDepartment({ name: 'Eng', specialization: 'engineering', needReason: 'Integration' });
      const v = ss.createVenture({ name: 'VInt', businessModel: 'utility_license', departmentId: dept.departmentId });
      v.actualMetrics.confirmedOrdersCount = 1;
      v.actualMetrics.confirmedRevenueMinor = 5000;
      v.actualMetrics.confirmedExpenseMinor = 1500;
      ss.transitionVenture(v.ventureId, 'evaluation');

      const elInt = createEconomicLearning(
        { dataDir: path.join(d1, 'el_int') },
        { businessBrain: bb, productFactory: pf, sales, financialAutonomy: fa, selfSustaining: ss }
      );
      const ing = elInt.ingestFromConnectedStages();
      assert.strictEqual(ing.ingested, 1);
      assert.strictEqual(ing.connectedSources.length, 5);

      assert.strictEqual(computeDomainStateHash(k.getState()), hashBefore);
    } finally {
      rmrf(d1);
      rmrf(d2);
    }
  }));

  const passed = results.filter(r => r && r.ok).length;
  console.log(`\nPhase 6.6 Continuous Economic Learning Tests: ${passed}/${results.length} passed`);
  if (passed !== results.length) process.exit(1);
}

phase66EconomicLearningTests().catch(err => {
  console.error(err);
  process.exit(1);
});

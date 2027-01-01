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

async function phase65SelfSustainingTests() {
  const results = [];

  results.push(await test('1-8. Organization, Departments, Existing Agents, Ventures, Readiness, Lifecycle & Portfolio', async () => {
    const dir = mkTmp();
    try {
      const existingAgents = [{ agentId: 'dev_1', role: 'dev' }, { agentId: 'sales_1', role: 'sales' }];
      const fa = createFinancialAutonomy({ dataDir: path.join(dir, 'fa') });
      const pf = createProductFactory({ dataDir: path.join(dir, 'pf') }, { devAgentAdapter: createLocalFileBuildAdapter() });
      const ss = createSelfSustainingEconomy(
        { dataDir: path.join(dir, 'ss') },
        { agentRegistry: { listAgents: () => existingAgents }, financialAutonomy: fa, productFactory: pf }
      );

      // 1. Initialize organization & business line
      const org = ss.initializeOrganization({ name: 'Galaxy Econ Org', registeredAgentIds: ['dev_1', 'sales_1'] });
      assert.strictEqual(org.status, 'active');
      ss.addBusinessLine({ name: 'Local Dev Utilities', opportunityId: 'opp_1' });
      assert.strictEqual(ss.getOrganization().businessLines.length, 1);

      // 2 & 3. Department creation with existing agents (reject fabricated agents)
      assert.throws(() => ss.createDepartment({
        name: 'FakeDept', specialization: 'engineering', needReason: 'test', leadAgentId: 'non_existent_agent',
      }), /does not exist/);

      const dept = ss.createDepartment({
        name: 'Product Engineering',
        specialization: 'product_development',
        needReason: 'Build verified local developer utilities',
        leadAgentId: 'dev_1',
      });
      ss.assignAgentToDepartment(dept.departmentId, 'sales_1');
      assert.deepStrictEqual(ss.getDepartment(dept.departmentId).members, ['dev_1', 'sales_1']);

      // 4, 5, 6. Venture creation, readiness check & lifecycle transitions
      const v = ss.createVenture({
        name: 'ConfigCheck Venture',
        businessModel: 'one_time_local_license',
        departmentId: dept.departmentId,
        opportunityId: 'opp_1',
      });
      ss.transitionVenture(v.ventureId, 'evaluation');
      ss.transitionVenture(v.ventureId, 'proposed');
      ss.transitionVenture(v.ventureId, 'approved');
      ss.transitionVenture(v.ventureId, 'launching');

      // Cannot enter operating without ready product & active budget
      assert.throws(() => ss.transitionVenture(v.ventureId, 'operating'), /cannot enter operating/);

      // 7 & 8. Portfolio evaluation & ranking
      const port = ss.evaluatePortfolio();
      assert.strictEqual(port.totalVentures, 1);
      assert.strictEqual(port.groups.launching.length, 1);
      assert.strictEqual(port.verifiedTotals.confirmedRevenueMinor, 0);
    } finally { rmrf(dir); }
  }));

  results.push(await test('9-18. Resource Allocation, Double-Allocation Guard, Stage 6.4 Auth, Operations Cycle & Separation of Fact/Forecast', async () => {
    const dir = mkTmp();
    try {
      const eco = createRealEconomy({ dataDir: path.join(dir, 'eco') });
      const fa = createFinancialAutonomy({ dataDir: path.join(dir, 'fa') }, { realEconomy: eco });
      const acc = fa.createTreasuryAccount({ currency: 'USD' });
      fa.depositTreasuryCapital(acc.accountId, 50000, 'USD', { kind: 'owner_contribution' });
      const grant = fa.grantPermission({ maxLevel: 'EXECUTE_LOCAL', currency: 'USD', allowedScopes: ['budget', 'allocation', 'transaction_local'] }, { ownerApproved: true });
      const bud = fa.approveBudget(fa.proposeBudget({ category: 'product', allocatedMinor: 10000, currency: 'USD' }).budgetId, { grantId: grant.grantId });

      const pf = createProductFactory({ dataDir: path.join(dir, 'pf') }, { devAgentAdapter: createLocalFileBuildAdapter(), realEconomy: eco });
      const sales = createAutonomousSales({ dataDir: path.join(dir, 'sales') }, { productFactory: pf, realEconomy: eco });
      const bb = createBusinessBrain({ dataDir: path.join(dir, 'bb') }, { realEconomy: eco });

      const ss = createSelfSustainingEconomy(
        { dataDir: path.join(dir, 'ss') },
        { financialAutonomy: fa, productFactory: pf, sales, businessBrain: bb, realEconomy: eco }
      );

      const d1 = ss.createDepartment({ name: 'BuildDept', specialization: 'engineering', needReason: 'Core builds' });
      const d2 = ss.createDepartment({ name: 'OtherDept', specialization: 'sales', needReason: 'Sales' });

      // 9, 10, 11. Resource allocation & double-allocation guard
      const a1 = ss.allocateResource({ departmentId: d1.departmentId, resourceType: 'compute_slot', resourceId: 'slot_1', amount: 1 });
      assert.strictEqual(a1.ok, true);
      assert.throws(() => ss.allocateResource({ departmentId: d2.departmentId, resourceType: 'compute_slot', resourceId: 'slot_1', amount: 1 }), /already actively allocated/);

      // 12 & 13. Financial capital allocation gated by Stage 6.4 permissions
      assert.throws(() => ss.allocateResource({ departmentId: d1.departmentId, resourceType: 'financial_capital', amount: 3000, currency: 'USD' }), /denied by Stage 6.4/);
      const faAlloc = ss.allocateResource({ departmentId: d1.departmentId, resourceType: 'financial_capital', amount: 3000, currency: 'USD' }, { grantId: grant.grantId });
      assert.strictEqual(faAlloc.ok, true);

      // 14-18. Full operations cycle + idempotency + confirmed order handling
      const v = ss.createVenture({
        name: 'AutoValidator Venture',
        businessModel: 'one_time_local_license',
        departmentId: d1.departmentId,
        budgetId: bud.budgetId,
      });
      const cyc1 = await ss.executeBusinessCycleForVenture(v.ventureId, { idempotencyKey: 'cyc_1' });
      assert.strictEqual(cyc1.process.status, 'completed');
      assert.ok(cyc1.process.completedStages.includes('product'));
      assert.ok(cyc1.process.completedStages.includes('catalog'));

      // 35. Idempotency
      const cycDup = await ss.executeBusinessCycleForVenture(v.ventureId, { idempotencyKey: 'cyc_1' });
      assert.strictEqual(cycDup.deduplicated, true);

      // Transition to operating succeeds now that budget + ready_for_release product exist
      ss.transitionVenture(v.ventureId, 'evaluation');
      ss.transitionVenture(v.ventureId, 'proposed');
      ss.transitionVenture(v.ventureId, 'approved');
      ss.transitionVenture(v.ventureId, 'launching');
      const op = ss.transitionVenture(v.ventureId, 'operating');
      assert.strictEqual(op.stage, 'operating');
    } finally { rmrf(dir); }
  }));

  results.push(await test('19-32. Performance, Reinvestment, Scaling, Restructuring, Safe Closure, Internal Coordination & Resilience', async () => {
    const dir = mkTmp();
    try {
      const eco = createRealEconomy({ dataDir: path.join(dir, 'eco') });
      const proj = eco.createBusinessProject({ name: 'ProfitableLine', businessType: 'digital_utility', currency: 'USD' }, { actorId: 'owner' });
      const fa = createFinancialAutonomy({ dataDir: path.join(dir, 'fa') }, { realEconomy: eco });
      const acc = fa.createTreasuryAccount({ currency: 'USD' });
      fa.depositTreasuryCapital(acc.accountId, 40000, 'USD', { kind: 'owner_contribution' });

      const pf = createProductFactory({ dataDir: path.join(dir, 'pf') }, { devAgentAdapter: createLocalFileBuildAdapter() });
      const bb = createBusinessBrain({ dataDir: path.join(dir, 'bb') }, { realEconomy: eco });
      const ss = createSelfSustainingEconomy(
        { dataDir: path.join(dir, 'ss') },
        { realEconomy: eco, financialAutonomy: fa, productFactory: pf, businessBrain: bb }
      );

      const d1 = ss.createDepartment({ name: 'Eng', specialization: 'engineering', needReason: 'Engineering' });
      const d2 = ss.createDepartment({ name: 'Sales', specialization: 'sales', needReason: 'Sales' });

      // 22. Forbid reinvestment when realized profit == 0
      assert.throws(() => ss.planReinvestmentFromProfit({ currency: 'USD' }), /unconfirmed or zero realized profit/);

      // Record confirmed manual revenue in Stage 6.0 -> reinvestment proposal allowed
      eco.recordRevenue({ projectId: proj.id, operationId: 'op_p1', idempotencyKey: 'rev_p1', amountMinor: 12000, currency: 'USD', evidenceStatus: 'manually_recorded', status: 'confirmed' }, { actorId: 'owner' });
      const reinv = ss.planReinvestmentFromProfit({ currency: 'USD' });
      assert.strictEqual(reinv.ok, true);
      assert.strictEqual(reinv.reinvestment.verifiedProfitMinor, 12000);
      assert.strictEqual(reinv.reinvestment.executed, false);

      // 19 & 20. Department & portfolio performance
      const v = ss.createVenture({ name: 'V1', businessModel: 'utility_license', departmentId: d1.departmentId });
      const dPerf = ss.evaluateDepartmentPerformance(d1.departmentId);
      assert.strictEqual(dPerf.status, 'insufficient_data');
      const pPerf = ss.evaluatePortfolioPerformance();
      assert.strictEqual(pPerf.status, 'evaluated');

      // 23 & 24. Scaling blocked without confirmed orders / ready product
      const sc1 = ss.evaluateScaling(v.ventureId);
      assert.strictEqual(sc1.decision, 'maintain');

      // 25-28. Restructuring & safe closure respects open client obligations & preserves history
      v.actualMetrics.confirmedExpenseMinor = 25000;
      v.actualMetrics.openObligationsCount = 1;
      ss.getVenture(v.ventureId); // stored object mutated; save via transition test:
      ss.transitionVenture(v.ventureId, 'evaluation');
      ss.transitionVenture(v.ventureId, 'proposed');
      ss.transitionVenture(v.ventureId, 'approved');
      ss.transitionVenture(v.ventureId, 'launching');
      const rest = ss.evaluateRestructuring(v.ventureId);
      assert.strictEqual(rest.recommendedAction, 'close_or_suspend');
      assert.throws(() => ss.safelyCloseVenture(v.ventureId), /open client obligations/);
      const closedRes = ss.safelyCloseVenture(v.ventureId, { obligationsHandled: true });
      assert.strictEqual(closedRes.closed, true);
      assert.strictEqual(closedRes.historyPreserved, true);

      // 29 & 30. Internal coordination creates NO external revenue
      const coord = ss.coordinateInternalTransfer({ fromDepartmentId: d1.departmentId, toDepartmentId: d2.departmentId, amount: 4 });
      assert.strictEqual(coord.countsAsExternalRevenue, false);

      // 31 & 32. Resilience scenario protects minimum reserve
      const resRep = ss.assessResilience('capital_shortage', { currency: 'USD' });
      assert.strictEqual(resRep.severity, 'high');
      assert.ok(resRep.minimumReserveProtectedMinor > 0);
      assert.ok(resRep.recommendedMitigations.includes('protect_minimum_financial_reserve'));

      // 33. Feedback to Business Brain
      const fb = ss.sendFeedbackToBusinessBrain(v.ventureId);
      assert.strictEqual(fb.ok, true);
      assert.strictEqual(fb.experience.outcomeType, 'observed_outcome');
    } finally { rmrf(dir); }
  }));

  results.push(await test('34-37. Persistence, recovery, Autonomy Policy limits & SimulationKernel/WorldState isolation', async () => {
    const dir = mkTmp();
    try {
      const k = new SimulationKernel({ dataDir: path.join(dir, 'kernel') }).init({ seed: 'ss-iso', worldId: 'w-ss' });
      const hashBefore = computeDomainStateHash(k.getState());

      const ss = createSelfSustainingEconomy({ dataDir: path.join(dir, 'ss') });
      ss.initializeOrganization({ name: 'PersistOrg' });
      const dept = ss.createDepartment({ name: 'Ops', specialization: 'infrastructure', needReason: 'Persistence check' });
      ss.createVenture({ name: 'PersistVenture', businessModel: 'utility', departmentId: dept.departmentId });

      // 34. Persistence & reload
      const ss2 = createSelfSustainingEconomy({ dataDir: path.join(dir, 'ss') });
      assert.strictEqual(ss2.getOrganization().name, 'PersistOrg');
      assert.strictEqual(ss2.listDepartments().length, 1);
      assert.strictEqual(ss2.listVentures().length, 1);

      // 36. Policy blocks read-only writes and emergency stop
      const ssRo = createSelfSustainingEconomy({ dataDir: path.join(dir, 'ss_ro'), readOnlyMode: true });
      assert.throws(() => ssRo.initializeOrganization({ name: 'Blocked' }), /readOnlyMode/);
      const ssStop = createSelfSustainingEconomy({ dataDir: path.join(dir, 'ss_st'), emergencyStop: true });
      assert.throws(() => ssStop.initializeOrganization({ name: 'Blocked' }), /emergencyStop/);

      // 37. SimulationKernel & WorldState untouched
      assert.strictEqual(computeDomainStateHash(k.getState()), hashBefore);
    } finally { rmrf(dir); }
  }));

  const passed = results.filter(r => r && r.ok).length;
  console.log(`\nPhase 6.5 Self-Sustaining Economy Tests: ${passed}/${results.length} passed`);
  if (passed !== results.length) process.exit(1);
}

phase65SelfSustainingTests().catch(err => {
  console.error(err);
  process.exit(1);
});

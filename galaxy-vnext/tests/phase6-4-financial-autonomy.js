'use strict';

const fs = require('fs');
const path = require('path');
const { assert, mkTmp, rmrf, test } = require('./harness');
const { SimulationKernel } = require('../kernel');
const { computeDomainStateHash } = require('../domain/worldState');
const { createRealEconomy } = require('../economy/real-economy');
const { createBusinessBrain } = require('../economy/real-economy/business-brain');
const { createProductFactory, createLocalFileBuildAdapter } = require('../economy/real-economy/product-factory');
const { createAutonomousSales } = require('../economy/real-economy/sales');
const {
  createFinancialAutonomy,
  createMockSandboxProviderAdapter,
} = require('../economy/real-economy/financial-autonomy');

async function phase64FinancialAutonomyTests() {
  const results = [];

  results.push(await test('1-5. Treasury without fake initial balance, money schemas, currency isolation, buckets & capital invariants', async () => {
    const dir = mkTmp();
    try {
      const fa = createFinancialAutonomy({ dataDir: path.join(dir, 'fa') });

      // 1. Reject arbitrary initial balance
      assert.throws(() => fa.createTreasuryAccount({ currency: 'USD', initialBalanceMinor: 10000 }), /arbitrary non-zero balance/);

      const usdAcc = fa.createTreasuryAccount({ currency: 'USD' });
      const eurAcc = fa.createTreasuryAccount({ currency: 'EUR' });
      assert.strictEqual(usdAcc.buckets.available, 0);

      // 2 & 3. Money schema & currency isolation
      assert.throws(() => fa.depositTreasuryCapital(usdAcc.accountId, 10.5, 'USD', { kind: 'owner_contribution' }), /safe integer/);
      assert.throws(() => fa.depositTreasuryCapital(usdAcc.accountId, 1000, 'EUR', { kind: 'owner_contribution' }), /without explicit conversion|currency/i);

      fa.depositTreasuryCapital(usdAcc.accountId, 50000, 'USD', { kind: 'owner_contribution' });
      fa.depositTreasuryCapital(eurAcc.accountId, 20000, 'EUR', { kind: 'owner_contribution' });

      // 4 & 5. Buckets & capital invariants
      const sum = fa.getTreasurySummary();
      assert.strictEqual(sum.USD.availableMinor, 50000);
      assert.strictEqual(sum.EUR.availableMinor, 20000);

      const cap = fa.computeCapitalPosition('USD', { projectedProfitMinor: 99999 });
      assert.strictEqual(cap.actualCapital.availableWorkingCapitalMinor, 50000);
      assert.strictEqual(cap.actualCapital.financialReserveMinor, 10000); // 20%
      assert.strictEqual(cap.actualCapital.developmentCapitalMinor, 40000);
      assert.strictEqual(cap.forecastCapital.includedInActualCapital, false);
    } finally { rmrf(dir); }
  }));

  results.push(await test('6-10. Budget Autonomy, Permissions approval, overspend protection, Capital Allocation & liquidity check', async () => {
    const dir = mkTmp();
    try {
      const fa = createFinancialAutonomy({ dataDir: path.join(dir, 'fa') });
      const acc = fa.createTreasuryAccount({ currency: 'USD' });
      fa.depositTreasuryCapital(acc.accountId, 50000, 'USD', { kind: 'owner_contribution' });

      // 6 & 7. Propose & approve budget via permission manager
      const bud = fa.proposeBudget({ category: 'product', allocatedMinor: 15000, currency: 'USD' });
      assert.strictEqual(bud.status, 'proposed');
      assert.strictEqual(bud.availableMinor, 15000);

      // Cannot self-approve without grant
      assert.throws(() => fa.approveBudget(bud.budgetId, { apiToken: 'tok_fake' }), /denied|forbidden/);
      // Cannot grant permission without ownerApproved=true
      assert.throws(() => fa.grantPermission({ maxLevel: 'EXECUTE_LOCAL' }), /ownerApproved/);

      const grant = fa.grantPermission({ maxLevel: 'EXECUTE_LOCAL', currency: 'USD', singleOpLimitMinor: 20000, dailyLimitMinor: 30000 }, { ownerApproved: true });
      const activeBud = fa.approveBudget(bud.budgetId, { grantId: grant.grantId });
      assert.strictEqual(activeBud.status, 'active');

      // 9 & 10. Capital allocation respects development capital (40000) and rejects liquidity breach
      const alloc = fa.allocateCapital([
        { projectId: 'p1', name: 'Tool A', requestedMinor: 25000, expectedReturnRatio: 0.4, confidence: 0.8 },
        { projectId: 'p2', name: 'Tool B', requestedMinor: 25000, expectedReturnRatio: 0.3, confidence: 0.7 },
      ]);
      assert.strictEqual(alloc.decisions[0].status, 'proposed');
      assert.strictEqual(alloc.decisions[1].status, 'rejected_insufficient_liquidity');
    } finally { rmrf(dir); }
  }));

  results.push(await test('11-18. Permissions, limits, allowlist, external block, tx idempotency, uncertain timeout & sandbox execution', async () => {
    const dir = mkTmp();
    try {
      const mockProv = createMockSandboxProviderAdapter();
      const fa = createFinancialAutonomy(
        { dataDir: path.join(dir, 'fa'), allowedRecipients: ['allowed_vendor'] },
        { providers: { mock_sandbox_provider: mockProv } }
      );
      const acc = fa.createTreasuryAccount({ currency: 'USD' });
      fa.depositTreasuryCapital(acc.accountId, 50000, 'USD', { kind: 'owner_contribution' });

      const grant = fa.grantPermission(
        { maxLevel: 'EXECUTE_LOCAL', currency: 'USD', singleOpLimitMinor: 10000, dailyLimitMinor: 15000 },
        { ownerApproved: true }
      );
      const bud = fa.approveBudget(
        fa.proposeBudget({ category: 'production', allocatedMinor: 9000, currency: 'USD' }).budgetId,
        { grantId: grant.grantId }
      );

      // 11-14. Check limits & external execution blocked by default
      assert.strictEqual(fa.checkAuthorization({ requiredLevel: 'EXECUTE_LOCAL', amountMinor: 11000, currency: 'USD', grantId: grant.grantId }).reason, 'exceeds_single_op_limit');
      assert.strictEqual(fa.checkAuthorization({ requiredLevel: 'EXTERNAL_EXECUTION', amountMinor: 1000, currency: 'USD', grantId: grant.grantId, isExternal: true, ownerConfirmed: true }).reason, 'external_execution_disabled_by_default');
      assert.throws(() => fa.executeTransaction({ accountId: acc.accountId, amountMinor: 1000, currency: 'USD', idempotencyKey: 'ext1', isExternal: true }, { grantId: grant.grantId, ownerConfirmed: true }), /blocked/);

      // 8. Budget overspend blocked
      assert.throws(() => fa.executeTransaction({ accountId: acc.accountId, budgetId: bud.budgetId, amountMinor: 9500, currency: 'USD', idempotencyKey: 'over1' }, { grantId: grant.grantId }), /budget/);

      // 15, 16, 18. Mock sandbox execution + idempotency prevents double spend
      const tx1 = fa.executeTransaction({ accountId: acc.accountId, budgetId: bud.budgetId, amountMinor: 4000, currency: 'USD', idempotencyKey: 'tx_k1' }, { grantId: grant.grantId });
      assert.strictEqual(tx1.tx.status, 'confirmed');
      assert.strictEqual(fa.getBudget(bud.budgetId).spentMinor, 4000);
      assert.strictEqual(fa.getBudget(bud.budgetId).availableMinor, 5000);

      const txReplay = fa.executeTransaction({ accountId: acc.accountId, budgetId: bud.budgetId, amountMinor: 4000, currency: 'USD', idempotencyKey: 'tx_k1' }, { grantId: grant.grantId });
      assert.strictEqual(txReplay.deduplicated, true);
      assert.strictEqual(fa.getBudget(bud.budgetId).spentMinor, 4000);

      // 17. Uncertain timeout -> submitted + requiresReconciliation -> reconciled without double spend
      mockProv.setSimulateUncertain(true);
      const txUnc = fa.executeTransaction({ accountId: acc.accountId, budgetId: bud.budgetId, amountMinor: 2000, currency: 'USD', idempotencyKey: 'tx_unc1' }, { grantId: grant.grantId });
      assert.strictEqual(txUnc.requiresReconciliation, true);
      assert.strictEqual(txUnc.tx.status, 'submitted');
      const recRes = fa.reconcileUncertainTransaction(txUnc.tx.txId);
      assert.strictEqual(recRes.reconciled, true);
      assert.strictEqual(recRes.tx.status, 'confirmed');
      assert.strictEqual(fa.getBudget(bud.budgetId).spentMinor, 6000);
      const recReplay = fa.reconcileUncertainTransaction(txUnc.tx.txId);
      assert.strictEqual(recReplay.reconciled, false);
      const txUncReplay = fa.executeTransaction({ accountId: acc.accountId, budgetId: bud.budgetId, amountMinor: 2000, currency: 'USD', idempotencyKey: 'tx_unc1' }, { grantId: grant.grantId });
      assert.strictEqual(txUncReplay.deduplicated, true);
      assert.strictEqual(
        fa.checkAuthorization({ requiredLevel: 'EXECUTE_LOCAL', amountMinor: 10000, currency: 'USD', grantId: grant.grantId }).reason,
        'exceeds_daily_limit'
      );
    } finally { rmrf(dir); }
  }));

  results.push(await test('19-29. Evidence, forbidden self-verified, Reconciliation, Risk, Read-only, Emergency stop, Planning & Reinvestment', async () => {
    const dir = mkTmp();
    try {
      const eco = createRealEconomy({ dataDir: path.join(dir, 'eco') });
      const proj = eco.createBusinessProject({ name: 'ProfitProj', businessType: 'digital_utility', currency: 'USD' }, { actorId: 'owner' });
      eco.recordRevenue({ projectId: proj.id, operationId: 'op1', idempotencyKey: 'rev1', amountMinor: 10000, currency: 'USD', evidenceStatus: 'manually_recorded', status: 'confirmed' }, { actorId: 'owner' });

      const fa = createFinancialAutonomy({ dataDir: path.join(dir, 'fa') }, { realEconomy: eco });
      const acc = fa.createTreasuryAccount({ currency: 'USD' });
      fa.depositTreasuryCapital(acc.accountId, 50000, 'USD', { kind: 'owner_contribution' });

      // 20. Forbid self-assigning externally_verified
      assert.throws(() => fa.recordFinancialEvidence({ source: 'webhook', amountMinor: 500, currency: 'USD', classification: 'externally_verified' }), /cannot self-assign/);

      // 19, 21, 22, 23. Evidence deduplication & reconciliation discrepancy detection
      const ev1 = fa.recordFinancialEvidence({ source: 'stripe_sandbox', providerEventId: 'evt_1', operationId: 'missing_tx', amountMinor: 500, currency: 'USD', classification: 'provider_event' });
      const evDup = fa.recordFinancialEvidence({ source: 'stripe_sandbox', providerEventId: 'evt_1', operationId: 'missing_tx', amountMinor: 500, currency: 'USD', classification: 'provider_event' });
      assert.strictEqual(ev1.duplicateEvent, false);
      assert.strictEqual(evDup.duplicateEvent, true);

      const rec = fa.reconcileFinancialRecords();
      assert.strictEqual(rec.discrepancyCount, 1);
      assert.strictEqual(rec.autoFixed, false);

      // 24. Risk assessment
      const risks = fa.assessFinancialRisks({ currency: 'USD' });
      assert.ok(risks.alerts.some(a => a.kind === 'reconciliation_discrepancy'));

      // 27 & 28. Financial planning separates facts & forecasts
      const fplan = fa.createFinancialPlan({ currency: 'USD', horizonDays: 30, projectedRevenueMinor: 12000, projectedExpenseMinor: 4000 });
      assert.strictEqual(fplan.isForecastOnly, true);
      assert.strictEqual(fplan.actualBaseline.availableWorkingCapitalMinor, 50000);
      assert.ok(fplan.scenarios.conservative && fplan.scenarios.stress && fplan.scenarios.optimistic);

      // 29. Reinvestment planning based strictly on realized profit (10000)
      const rplan = fa.planReinvestment({ currency: 'USD' });
      assert.strictEqual(rplan.verifiedProfitMinor, 10000);
      assert.strictEqual(rplan.reinvestableMinor, 10000);
      assert.strictEqual(rplan.executed, false);

      // 25 & 26. Read-only mode & Emergency stop
      const faReadOnly = createFinancialAutonomy({ dataDir: path.join(dir, 'fa_ro'), readOnlyMode: true });
      assert.throws(() => faReadOnly.createTreasuryAccount({ currency: 'USD' }), /readOnlyMode/);

      const faStop = createFinancialAutonomy({ dataDir: path.join(dir, 'fa_st'), emergencyStopExternal: true, externalExecutionEnabled: true });
      assert.strictEqual(faStop.checkAuthorization({ requiredLevel: 'EXTERNAL_EXECUTION', isExternal: true, ownerConfirmed: true }).reason, 'emergency_stop_external_active');
    } finally { rmrf(dir); }
  }));

  results.push(await test('30-35. Integration with Stage 6.0-6.3, Persistence & SimulationKernel isolation', async () => {
    const dir = mkTmp();
    try {
      const k = new SimulationKernel({ dataDir: path.join(dir, 'kernel') }).init({ seed: 'fa-iso', worldId: 'w-fa' });
      const hashBefore = computeDomainStateHash(k.getState());

      const eco = createRealEconomy({ dataDir: path.join(dir, 'eco') });
      const bb = createBusinessBrain({ dataDir: path.join(dir, 'bb') }, { realEconomy: eco });
      const pf = createProductFactory({ dataDir: path.join(dir, 'pf') }, { devAgentAdapter: createLocalFileBuildAdapter(), realEconomy: eco, businessBrain: bb });
      const sales = createAutonomousSales({ dataDir: path.join(dir, 'sales') }, { productFactory: pf, realEconomy: eco, businessBrain: bb });

      const fa = createFinancialAutonomy({ dataDir: path.join(dir, 'fa') }, { realEconomy: eco, businessBrain: bb, productFactory: pf, sales });
      const acc = fa.createTreasuryAccount({ currency: 'USD' });
      fa.depositTreasuryCapital(acc.accountId, 25000, 'USD', { kind: 'owner_contribution' });

      const ctx = fa.collectStageIntegrationContext('USD');
      assert.strictEqual(ctx.stage60.connected, true);
      assert.strictEqual(ctx.stage61.connected, true);
      assert.strictEqual(ctx.stage62.connected, true);
      assert.strictEqual(ctx.stage63.connected, true);

      // Persistence & reload
      const faReload = createFinancialAutonomy({ dataDir: path.join(dir, 'fa') });
      assert.strictEqual(faReload.getTreasurySummary().USD.availableMinor, 25000);

      // SimulationKernel untouched
      assert.strictEqual(computeDomainStateHash(k.getState()), hashBefore);
    } finally { rmrf(dir); }
  }));

  const passed = results.filter(r => r && r.ok).length;
  console.log(`\nPhase 6.4 Financial Autonomy Tests: ${passed}/${results.length} passed`);
  if (passed !== results.length) process.exit(1);
}

phase64FinancialAutonomyTests().catch(err => {
  console.error(err);
  process.exit(1);
});

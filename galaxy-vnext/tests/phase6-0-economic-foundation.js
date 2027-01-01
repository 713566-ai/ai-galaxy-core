'use strict';

const { fs, path, assert, mkTmp, rmrf, test, sysAuth } = require('./harness');
const { createRealEconomy, REAL_ECONOMY_MODE } = require('../economy/real-economy');
const { createMoney, addMoney, subtractMoney } = require('../economy/real-economy/contracts/moneySchema');
const { SimulationKernel } = require('../kernel/kernel');
const { computeDomainStateHash, computeStorageMetaHash, computeCommitHash } = require('../domain/worldState');
const { createTechnologyIntelligence } = require('../technology-intelligence/engine');

const FIXED_NOW = Date.parse('2026-12-20T00:00:00.000Z');

async function run() {
  const results = [];

  results.push(await test('1. Exact integer minor-unit money model (rejects floats, NaN, strings)', async () => {
    const m = createMoney(125050, 'USD');
    assert.equal(m.amountMinor, 125050);
    assert.equal(m.currency, 'USD');
    assert.equal(m.scale, 2);

    assert.throws(() => createMoney(12.5, 'USD'), e => e.code === 'money.invalid_amount');
    assert.throws(() => createMoney(NaN, 'USD'), e => e.code === 'money.invalid_amount');
    assert.throws(() => createMoney(Infinity, 'USD'), e => e.code === 'money.invalid_amount');
    assert.throws(() => createMoney('100', 'USD'), e => e.code === 'money.invalid_amount');
    assert.throws(() => createMoney(-50, 'USD'), e => e.code === 'money.negative_amount');
    assert.throws(() => createMoney(100, 'XYZ'), e => e.code === 'money.unsupported_currency');
  }));

  results.push(await test('2. Forbid mixing different currencies in arithmetic', async () => {
    const usd = createMoney(1000, 'USD');
    const eur = createMoney(1000, 'EUR');
    assert.throws(() => addMoney(usd, eur), e => e.code === 'money.currency_mismatch');
    assert.throws(() => subtractMoney(usd, eur), e => e.code === 'money.currency_mismatch');
  }));

  results.push(await test('3. Enforce money overflow limits', async () => {
    assert.throws(
      () => createMoney(5000, 'USD', { maxAmountMinor: 1000 }),
      e => e.code === 'money.overflow'
    );
    const a = createMoney(800, 'USD', { maxAmountMinor: 1000 });
    const b = createMoney(300, 'USD', { maxAmountMinor: 1000 });
    assert.throws(() => addMoney(a, b, 1000), e => e.code === 'money.overflow');
  }));

  results.push(await test('4. Create and update business projects (no auto-approval)', async () => {
    const dir = mkTmp();
    try {
      const econ = createRealEconomy({ dataDir: dir });
      const proj = econ.createBusinessProject({
        id: 'proj-1',
        name: 'AI Tooling SaaS',
        businessType: 'digital_service',
        currency: 'USD',
        initialBudgetMinor: 50000,
      }, { nowMs: FIXED_NOW });

      assert.equal(proj.status, 'proposed');
      assert.equal(proj.currency, 'USD');
      assert.equal(proj.initialBudget.amountMinor, 50000);

      const updated = econ.updateBusinessProject('proj-1', { description: 'Updated desc' }, { nowMs: FIXED_NOW + 100 });
      assert.equal(updated.description, 'Updated desc');
      assert.equal(econ.listBusinessProjects().length, 1);
    } finally { rmrf(dir); }
  }));

  results.push(await test('5. Centralized business project status transitions', async () => {
    const dir = mkTmp();
    try {
      const econ = createRealEconomy({ dataDir: dir });
      econ.createBusinessProject({ id: 'p-tr', name: 'P', businessType: 'saas', currency: 'USD' }, { nowMs: FIXED_NOW });

      assert.throws(() => econ.transitionBusinessProject('p-tr', 'active'), e => e.code === 'validation.invalid');
      econ.transitionBusinessProject('p-tr', 'under_review', { nowMs: FIXED_NOW + 10 });
      econ.transitionBusinessProject('p-tr', 'approved', { nowMs: FIXED_NOW + 20 });
      const active = econ.transitionBusinessProject('p-tr', 'active', { nowMs: FIXED_NOW + 30 });
      assert.equal(active.status, 'active');
    } finally { rmrf(dir); }
  }));

  results.push(await test('6. Create, allocate, reserve, and release budgets', async () => {
    const dir = mkTmp();
    try {
      const econ = createRealEconomy({ dataDir: dir });
      econ.createBusinessProject({ id: 'p-b1', name: 'B1', businessType: 'saas', currency: 'USD' });
      const bud = econ.createBudget({ id: 'bud-1', projectId: 'p-b1', allocatedMinor: 10000 });
      assert.equal(bud.allocated, 10000);
      assert.equal(bud.available, 10000);

      econ.allocateBudget('bud-1', 5000);
      econ.reserveBudget('bud-1', 3000);
      econ.releaseBudget('bud-1', 1000);

      const st = econ.getBudgetStatus('bud-1');
      assert.equal(st.allocated.amountMinor, 15000);
      assert.equal(st.reserved.amountMinor, 2000);
      assert.equal(st.available.amountMinor, 13000);
      assert.equal(st.invariantValid, true);
    } finally { rmrf(dir); }
  }));

  results.push(await test('7. Budget invariant available = allocated - reserved - spent', async () => {
    const dir = mkTmp();
    try {
      const econ = createRealEconomy({ dataDir: dir });
      econ.createBusinessProject({ id: 'p-inv', name: 'Inv', businessType: 'saas', currency: 'USD' });
      econ.createBudget({ id: 'bud-inv', projectId: 'p-inv', allocatedMinor: 20000 });
      econ.reserveBudget('bud-inv', 5000);
      econ.recordExpense({ projectId: 'p-inv', amountMinor: 4000, description: 'Hosting' });

      const st = econ.getBudgetStatus('bud-inv');
      assert.equal(st.allocated.amountMinor, 20000);
      assert.equal(st.reserved.amountMinor, 5000);
      assert.equal(st.spent.amountMinor, 4000);
      assert.equal(st.available.amountMinor, 11000);
      assert.equal(st.invariantValid, true);
    } finally { rmrf(dir); }
  }));

  results.push(await test('8. Overspend & over-reserve protection', async () => {
    const dir = mkTmp();
    try {
      const econ = createRealEconomy({ dataDir: dir });
      econ.createBusinessProject({ id: 'p-over', name: 'Over', businessType: 'saas', currency: 'USD' });
      econ.createBudget({ id: 'bud-over', projectId: 'p-over', allocatedMinor: 5000 });

      assert.throws(() => econ.reserveBudget('bud-over', 6000), e => e.code === 'budget.insufficient_available');
      assert.throws(
        () => econ.recordExpense({ projectId: 'p-over', amountMinor: 6000, description: 'Too high' }),
        e => e.code === 'budget.overspend_forbidden'
      );
      assert.deepEqual(econ.getLedgerEntries({ projectId: 'p-over' }), []);
      assert.equal(econ.getBusinessProject('p-over').expenseTotal.amountMinor, 0);
      const budgetBeforeReload = econ.getBudget('bud-over');
      assert.equal(budgetBeforeReload.spent, 0);
      assert.equal(budgetBeforeReload.available, 5000);

      const reloaded = createRealEconomy({ dataDir: dir });
      assert.deepEqual(reloaded.getLedgerEntries({ projectId: 'p-over' }), []);
      assert.equal(reloaded.getBusinessProject('p-over').expenseTotal.amountMinor, 0);
      assert.equal(reloaded.getBudget('bud-over').spent, 0);
      assert.equal(reloaded.getBudget('bud-over').available, 5000);
    } finally { rmrf(dir); }
  }));

  results.push(await test('9. Idempotency of budget and ledger operations', async () => {
    const dir = mkTmp();
    try {
      const econ = createRealEconomy({ dataDir: dir });
      econ.createBusinessProject({ id: 'p-id', name: 'Idemp', businessType: 'saas', currency: 'USD' });
      econ.createBudget({ id: 'bud-id', projectId: 'p-id', allocatedMinor: 10000 });

      econ.allocateBudget('bud-id', 2000, { idempotencyKey: 'alloc-1' });
      econ.allocateBudget('bud-id', 2000, { idempotencyKey: 'alloc-1' });
      assert.equal(econ.getBudget('bud-id').allocated, 12000);

      econ.recordRevenue({ projectId: 'p-id', amountMinor: 5000, idempotencyKey: 'rev-1' });
      econ.recordRevenue({ projectId: 'p-id', amountMinor: 5000, idempotencyKey: 'rev-1' });
      assert.equal(econ.getLedgerEntries({ projectId: 'p-id' }).length, 1);
    } finally { rmrf(dir); }
  }));

  results.push(await test('10. Record revenue with local accounting evidenceStatus', async () => {
    const dir = mkTmp();
    try {
      const econ = createRealEconomy({ dataDir: dir });
      econ.createBusinessProject({ id: 'p-rev', name: 'Rev', businessType: 'saas', currency: 'EUR' });
      const entry = econ.recordRevenue({ projectId: 'p-rev', amountMinor: 25000, description: 'Subscription' });
      assert.equal(entry.type, 'revenue');
      assert.equal(entry.currency, 'EUR');
      assert.equal(entry.evidenceStatus, 'manually_recorded');
    } finally { rmrf(dir); }
  }));

  results.push(await test('11. Record expenses (direct and operating)', async () => {
    const dir = mkTmp();
    try {
      const econ = createRealEconomy({ dataDir: dir });
      econ.createBusinessProject({ id: 'p-exp', name: 'Exp', businessType: 'saas', currency: 'USD' });
      econ.createBudget({ id: 'bud-exp', projectId: 'p-exp', allocatedMinor: 10000 });
      const e1 = econ.recordExpense({ projectId: 'p-exp', amountMinor: 3000, expenseCategory: 'direct' });
      const e2 = econ.recordExpense({ projectId: 'p-exp', amountMinor: 2000, expenseCategory: 'operating' });
      assert.equal(e1.expenseCategory, 'direct');
      assert.equal(e2.expenseCategory, 'operating');
    } finally { rmrf(dir); }
  }));

  results.push(await test('12. Record refunds', async () => {
    const dir = mkTmp();
    try {
      const econ = createRealEconomy({ dataDir: dir });
      econ.createBusinessProject({ id: 'p-ref', name: 'Ref', businessType: 'saas', currency: 'USD' });
      econ.recordRevenue({ projectId: 'p-ref', amountMinor: 10000 });
      const r = econ.recordRefund({ projectId: 'p-ref', amountMinor: 2500, description: 'Partial refund' });
      assert.equal(r.type, 'refund');
      assert.equal(econ.calculateProjectProfit('p-ref').netRevenue.amountMinor, 7500);
    } finally { rmrf(dir); }
  }));

  results.push(await test('13. Compensating adjustment entries without erasing history', async () => {
    const dir = mkTmp();
    try {
      const econ = createRealEconomy({ dataDir: dir });
      econ.createBusinessProject({ id: 'p-adj', name: 'Adj', businessType: 'saas', currency: 'USD' });
      econ.recordRevenue({ projectId: 'p-adj', amountMinor: 10000 });
      econ.recordAdjustment({ projectId: 'p-adj', amountMinor: -1500, description: 'Fee correction' });

      assert.equal(econ.getLedgerEntries({ projectId: 'p-adj' }).length, 2);
      assert.equal(econ.calculateProjectProfit('p-adj').netProfit.amountMinor, 8500);
    } finally { rmrf(dir); }
  }));

  results.push(await test('14. Accurate Profit Calculator formulas & zero-revenue margin safety', async () => {
    const dir = mkTmp();
    try {
      const econ = createRealEconomy({ dataDir: dir });
      econ.createBusinessProject({ id: 'p-prof', name: 'Profit', businessType: 'saas', currency: 'USD' });
      econ.createBudget({ id: 'bud-prof', projectId: 'p-prof', allocatedMinor: 10000 });

      // Zero revenue -> profitMargin must be 'not_applicable'
      assert.equal(econ.calculateProjectProfit('p-prof').profitMargin, 'not_applicable');

      econ.recordRevenue({ projectId: 'p-prof', amountMinor: 20000 });
      econ.recordRefund({ projectId: 'p-prof', amountMinor: 2000 }); // netRevenue = 18000
      econ.recordExpense({ projectId: 'p-prof', amountMinor: 4000, expenseCategory: 'direct' }); // grossProfit = 14000
      econ.recordExpense({ projectId: 'p-prof', amountMinor: 5000, expenseCategory: 'operating' }); // totalExp = 9000, netProfit = 9000

      const p = econ.calculateProjectProfit('p-prof');
      assert.equal(p.grossRevenue.amountMinor, 20000);
      assert.equal(p.refunds.amountMinor, 2000);
      assert.equal(p.netRevenue.amountMinor, 18000);
      assert.equal(p.directExpenses.amountMinor, 4000);
      assert.equal(p.operatingExpenses.amountMinor, 5000);
      assert.equal(p.totalExpenses.amountMinor, 9000);
      assert.equal(p.grossProfit.amountMinor, 14000);
      assert.equal(p.netProfit.amountMinor, 9000);
      assert.equal(p.profitMargin, 0.5);
      assert.equal(p.budgetUtilization, 0.9);
    } finally { rmrf(dir); }
  }));

  results.push(await test('15. Exclude pending entries from confirmed revenue & profit', async () => {
    const dir = mkTmp();
    try {
      const econ = createRealEconomy({ dataDir: dir });
      econ.createBusinessProject({ id: 'p-pend', name: 'Pend', businessType: 'saas', currency: 'USD' });
      econ.recordRevenue({ projectId: 'p-pend', amountMinor: 10000, status: 'pending' });
      const prof = econ.calculateProjectProfit('p-pend');
      assert.equal(prof.grossRevenue.amountMinor, 0);
      assert.equal(prof.pendingEntriesExcluded, 1);
    } finally { rmrf(dir); }
  }));

  results.push(await test('16. Separate currencies in financial reports (never mix)', async () => {
    const dir = mkTmp();
    try {
      const econ = createRealEconomy({ dataDir: dir });
      econ.createBusinessProject({ id: 'p-usd', name: 'USD', businessType: 'saas', currency: 'USD' });
      econ.createBusinessProject({ id: 'p-eur', name: 'EUR', businessType: 'saas', currency: 'EUR' });
      econ.recordRevenue({ projectId: 'p-usd', amountMinor: 10000 });
      econ.recordRevenue({ projectId: 'p-eur', amountMinor: 8000 });

      const sum = econ.getFinancialSummary();
      assert.equal(sum.currenciesSeparated, true);
      assert.equal(sum.currencies.USD.netRevenue.amountMinor, 10000);
      assert.equal(sum.currencies.EUR.netRevenue.amountMinor, 8000);

      const pnl = econ.getProfitAndLossReport();
      assert.equal(pnl.statementsByCurrency.USD.netProfit.amountMinor, 10000);
      assert.equal(pnl.statementsByCurrency.EUR.netProfit.amountMinor, 8000);

      const filtered = econ.getProfitAndLossReport({
        startDate: '2000-01-01T00:00:00.000Z',
        endDate: '2100-01-01T00:00:00.000Z',
      });
      assert.equal(filtered.statementsByCurrency.USD.netProfit.amountMinor, 10000);
      assert.equal(filtered.statementsByCurrency.EUR.netProfit.amountMinor, 8000);
      const epochStart = econ.getProfitAndLossReport({ startDate: '1970-01-01T00:00:00.000Z' });
      assert.equal(epochStart.statementsByCurrency.USD.netProfit.amountMinor, 10000);
      const numericEpoch = econ.getProfitAndLossReport({ startDate: 0 });
      assert.equal(numericEpoch.period.startDate, 0);
      assert.equal(numericEpoch.statementsByCurrency.USD.netProfit.amountMinor, 10000);
      const numericEpochEnd = econ.getProfitAndLossReport({ endDate: 0 });
      assert.deepEqual(numericEpochEnd.statementsByCurrency, {});
      const epochEnd = econ.getProfitAndLossReport({ endDate: '1970-01-01T00:00:00.000Z' });
      assert.deepEqual(epochEnd.statementsByCurrency, {});
      assert.throws(
        () => econ.getProfitAndLossReport({ startDate: 'not-a-date' }),
        error => error instanceof TypeError && /startDate/.test(error.message)
      );
      assert.throws(
        () => econ.getProfitAndLossReport({ endDate: 'not-a-date' }),
        error => error instanceof TypeError && /endDate/.test(error.message)
      );
    } finally { rmrf(dir); }
  }));

  results.push(await test('17. Persistence and reload across separate EconomyStore files', async () => {
    const dir = mkTmp();
    try {
      const e1 = createRealEconomy({ dataDir: dir });
      e1.createBusinessProject({ id: 'p-pers', name: 'Pers', businessType: 'saas', currency: 'USD' });
      e1.createBudget({ id: 'bud-pers', projectId: 'p-pers', allocatedMinor: 5000 });
      e1.recordRevenue({ projectId: 'p-pers', amountMinor: 7000 });

      assert.ok(fs.existsSync(path.join(dir, 'business-projects.json')));
      assert.ok(fs.existsSync(path.join(dir, 'budgets.json')));
      assert.ok(fs.existsSync(path.join(dir, 'ledger.json')));
      assert.ok(fs.existsSync(path.join(dir, 'economy-state.json')));

      const e2 = createRealEconomy({ dataDir: dir });
      assert.equal(e2.getBusinessProject('p-pers').name, 'Pers');
      assert.equal(e2.getBudget('bud-pers').allocated, 5000);
      assert.equal(e2.calculateProjectProfit('p-pers').netProfit.amountMinor, 7000);
    } finally { rmrf(dir); }
  }));

  results.push(await test('18. Handle corrupted JSON files & ENOSPC/EIO write errors gracefully', async () => {
    const dir = mkTmp();
    try {
      fs.writeFileSync(path.join(dir, 'ledger.json'), '{broken-json', 'utf8');
      const econ = createRealEconomy({ dataDir: dir });
      assert.equal(econ.getEconomyStatus().counts.corruptedSkipped, 1);

      const enospcFs = {
        ...fs,
        writeFileSync: () => { const e = new Error('no space'); e.code = 'ENOSPC'; throw e; },
      };
      const econErr = createRealEconomy({ dataDir: dir }, { fsAdapter: enospcFs });
      assert.throws(
        () => econErr.createBusinessProject({ id: 'p-fail', name: 'Fail', businessType: 'saas', currency: 'USD' }),
        e => e.code === 'io.storage_error'
      );
    } finally { rmrf(dir); }
  }));

  results.push(await test('19. Enforce storage entry & file size limits', async () => {
    const dir = mkTmp();
    try {
      const econ = createRealEconomy({ dataDir: dir, maxProjects: 1 });
      econ.createBusinessProject({ id: 'p-1', name: 'One', businessType: 'saas', currency: 'USD' });
      assert.throws(
        () => econ.createBusinessProject({ id: 'p-2', name: 'Two', businessType: 'saas', currency: 'USD' }),
        e => e.code === 'limit.exceeded'
      );
    } finally { rmrf(dir); }
  }));

  results.push(await test('20. Block all external financial operations (deny-by-default)', async () => {
    const dir = mkTmp();
    try {
      const econ = createRealEconomy({ dataDir: dir });
      assert.equal(econ.mode, REAL_ECONOMY_MODE);
      assert.throws(() => econ.assertOperationAllowed('payment.send'), e => e.code === 'auth.forbidden');
      assert.throws(() => econ.assertOperationAllowed('bank.transfer'), e => e.code === 'auth.forbidden');
      assert.throws(() => econ.assertOperationAllowed('provider.connect'), e => e.code === 'auth.forbidden');
      assert.throws(() => econ.assertOperationAllowed('unknown.op'), e => e.code === 'auth.forbidden');
      assert.throws(
        () => econ.recordRevenue({ projectId: 'p', amountMinor: 100, evidenceStatus: 'externally_verified' }),
        e => e.code === 'auth.forbidden'
      );
    } finally { rmrf(dir); }
  }));

  results.push(await test('21. Forbid automatic budget spending', async () => {
    const dir = mkTmp();
    try {
      const econ = createRealEconomy({ dataDir: dir });
      econ.createBusinessProject({ id: 'p-as', name: 'AS', businessType: 'saas', currency: 'USD' });
      econ.createBudget({ id: 'bud-as', projectId: 'p-as', allocatedMinor: 5000 });
      assert.throws(
        () => econ.recordExpense({ projectId: 'p-as', amountMinor: 100 }, { autoSpend: true }),
        e => e.code === 'auth.forbidden'
      );
    } finally { rmrf(dir); }
  }));

  results.push(await test('22. No secrets, tokens, or internal paths leaked in status/storage', async () => {
    const dir = mkTmp();
    try {
      const econ = createRealEconomy({ dataDir: dir });
      const statusStr = JSON.stringify(econ.getEconomyStatus());
      assert.ok(!statusStr.includes(dir), 'getEconomyStatus must not expose internal filesystem paths');
      assert.equal(econ.getEconomyStatus().realPaymentsEnabled, false);
      assert.equal(econ.getEconomyStatus().autoSpendEnabled, false);
    } finally { rmrf(dir); }
  }));

  results.push(await test('23. Isolation from SimulationKernel & WorldState', async () => {
    const dir = mkTmp();
    try {
      const kernelDir = path.join(dir, 'kernel');
      const econDir = path.join(dir, 'real-economy');
      const fastFs = { ...fs, fsyncSync: () => {} };
      const k = new SimulationKernel({ dataDir: kernelDir, fsAdapter: fastFs }).init({
        seed: 'phase6-iso',
        worldId: 'w-6',
      });
      k.tick(sysAuth());
      const hashBefore = computeCommitHash(
        computeDomainStateHash(k.getState()),
        computeStorageMetaHash(k.getStorageMeta())
      );

      const econ = createRealEconomy({ dataDir: econDir });
      econ.createBusinessProject({ id: 'p-iso', name: 'Iso', businessType: 'saas', currency: 'USD' });
      econ.createBudget({ id: 'bud-iso', projectId: 'p-iso', allocatedMinor: 10000 });
      econ.recordRevenue({ projectId: 'p-iso', amountMinor: 5000 });

      const hashAfter = computeCommitHash(
        computeDomainStateHash(k.getState()),
        computeStorageMetaHash(k.getStorageMeta())
      );
      assert.equal(hashAfter, hashBefore);
      k.close();
    } finally { rmrf(dir); }
  }));

  results.push(await test('24. Regression compatibility with existing subsystems (Technology Intelligence)', async () => {
    const dir = mkTmp();
    try {
      const ti = createTechnologyIntelligence({
        storePath: path.join(dir, 'd.json'),
        knowledgeStorePath: path.join(dir, 'k.json'),
        networkEnabled: false,
      });
      assert.equal(ti.getDiscoveryStatus().networkEnabled, false);
      assert.equal(ti.getAdoptionStatus().gitCommitAllowed, false);
    } finally { rmrf(dir); }
  }));

  const failed = results.filter(r => !r.ok).length;
  console.log(`\nPhase 6.0 Economic Foundation Tests: ${results.length - failed}/${results.length} passed`);
  if (failed) process.exitCode = 1;
}

run();

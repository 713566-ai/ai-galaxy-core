'use strict';

const path = require('path');
const { assert, mkTmp, rmrf, test } = require('./harness');
const { createUnifiedFinancialGateway, createMockBankAdapter } = require('../economy/real-economy/financial-gateway');
const { FinancialEventNormalizer } = require('../economy/real-economy/financial-gateway/core/financialEventNormalizer');

async function run() {
  const results = [];

  results.push(await test('Financial Gateway: idempotency, normalization, reconciliation, circuit breaker & restart recovery', async () => {
    const normalizer = new FinancialEventNormalizer();
    assert.strictEqual(
      normalizer.normalize({ amountString: '-0.01' }, { providerId: 'test' }).amountMinor,
      -1,
      'negative fractional amounts must retain their sign when the whole-unit part is zero'
    );
    assert.strictEqual(
      normalizer.normalize({ amountString: '-0.99' }, { providerId: 'test' }).amountMinor,
      -99
    );
    assert.throws(
      () => normalizer.normalize({ amountString: '90071992547409.92' }, { providerId: 'test' }),
      { code: 'money.invalid_amount' }
    );

    const dir = mkTmp();
    try {
      const mockBank = createMockBankAdapter();
      const gw = createUnifiedFinancialGateway({ dataDir: path.join(dir, 'gw'), circuitBreakerMaxFailures: 2 }, { providers: [mockBank] });

      // Normalization from exact decimal string without float arithmetic
      const txRes = await gw.getTransactions('mock_bank_sandbox');
      assert.strictEqual(txRes.ok, true);
      assert.strictEqual(txRes.transactions[0].amountMinor, 15000);
      assert.strictEqual(txRes.transactions[0].assetClass, 'BANK_ACCOUNT_ASSET');

      // Operation preparation + idempotency
      const p1 = await gw.prepareOperation({ idempotencyKey: 'gw_op_1', providerId: 'mock_bank_sandbox', currency: 'USD', amountMinor: 5000 }, { callProviderPrepare: true });
      const p2 = await gw.prepareOperation({ idempotencyKey: 'gw_op_1', providerId: 'mock_bank_sandbox', currency: 'USD', amountMinor: 5000 });
      assert.strictEqual(p1.deduplicated, false);
      assert.strictEqual(p2.deduplicated, true);
      assert.strictEqual(p1.operation.status, 'prepared');

      // Reconciliation
      const rec = gw.reconcileExternalEvents([
        { eventId: 'e1', providerId: 'mock_bank_sandbox', externalTxId: p1.operation.externalTxId, amountMinor: 5000, currency: 'USD' },
      ]);
      assert.strictEqual(rec.matchedCount, 1);

      // Exchange rate with source & timestamp
      const rate = gw.recordExchangeRate('USD', 'UAH', '41.50', 'nbu_official');
      assert.strictEqual(rate.rateDecimalString, '41.50');
      assert.strictEqual(gw.getExchangeRate('USD', 'UAH').source, 'nbu_official');

      // Circuit breaker opens when provider unavailable
      mockBank.setUnavailable(true);
      await assert.rejects(() => gw.getBalances('mock_bank_sandbox'), /unavailable/);
      await assert.rejects(() => gw.getBalances('mock_bank_sandbox'), /unavailable/);
      await assert.rejects(() => gw.getBalances('mock_bank_sandbox'), /circuit breaker open/);

      // Restart recovery
      const gw2 = createUnifiedFinancialGateway({ dataDir: path.join(dir, 'gw') });
      assert.strictEqual(gw2.listOperations().length, 1);
    } finally { rmrf(dir); }
  }));

  const passed = results.filter(r => r && r.ok).length;
  console.log(`\nPhase 6.8 Financial Gateway Tests: ${passed}/${results.length} passed`);
  if (passed !== results.length) process.exit(1);
}

run().catch(e => { console.error(e); process.exit(1); });

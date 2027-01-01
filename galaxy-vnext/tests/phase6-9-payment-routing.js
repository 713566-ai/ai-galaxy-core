'use strict';

const path = require('path');
const { assert, mkTmp, rmrf, test } = require('./harness');
const { createGlobalFinancialPlatform, createMockInternationalBankAdapter } = require('../economy/real-economy/global-platform');

async function run() {
  const results = [];
  results.push(await test('Payment Routing: lowest fee/ETA route selection, fallback, jurisdiction block & idempotency', async () => {
    const dir = mkTmp();
    try {
      const slowExpensive = createMockInternationalBankAdapter({ providerId: 'bank_slow', feeBps: 150, etaHours: 48 });
      const fastCheap = createMockInternationalBankAdapter({ providerId: 'bank_fast', feeBps: 30, etaHours: 2 });
      const gp = createGlobalFinancialPlatform({ dataDir: path.join(dir, 'gp') }, { providers: [slowExpensive, fastCheap] });

      assert.throws(() => gp.selectPaymentRoute({ currency: 'USD', countryCode: 'KP', amountMinor: 10000 }), /restricted jurisdiction/);
      const route = gp.selectPaymentRoute({ currency: 'USD', countryCode: 'DE', amountMinor: 10000 });
      assert.strictEqual(route.primary.providerId, 'bank_fast');
      assert.strictEqual(route.fallback.providerId, 'bank_slow');

      const p1 = await gp.executePayment({ idempotencyKey: 'pay_1', rail: 'sepa', currency: 'EUR', countryCode: 'DE', amountMinor: 10000 });
      const p2 = await gp.executePayment({ idempotencyKey: 'pay_1', rail: 'sepa', currency: 'EUR', countryCode: 'DE', amountMinor: 10000 });
      assert.strictEqual(p1.deduplicated, false);
      assert.strictEqual(p2.deduplicated, true);
      assert.strictEqual(p1.paymentIntent.status, 'confirmed');
    } finally { rmrf(dir); }
  }));

  const passed = results.filter(r => r && r.ok).length;
  console.log(`\nPhase 6.9 Payment Routing Tests: ${passed}/${results.length} passed`);
  if (passed !== results.length) process.exit(1);
}

run().catch(e => { console.error(e); process.exit(1); });

'use strict';

const path = require('path');
const { assert, mkTmp, rmrf, test } = require('./harness');
const {
  createUnifiedFinancialGateway,
  createMockBankAdapter,
  createMonobankAdapter,
  createPrivatBankAdapter,
  createStripeSandboxAdapter,
} = require('../economy/real-economy/financial-gateway');

async function run() {
  const results = [];

  results.push(await test('Banking Adapters: MockBank, Monobank, PrivatBank, Stripe contract enforcement & webhooks', async () => {
    const dir = mkTmp();
    try {
      const mockBank = createMockBankAdapter();
      const mono = createMonobankAdapter({ hasToken: false });
      const privat = createPrivatBankAdapter({ hasMerchantCredentials: false });
      const stripe = createStripeSandboxAdapter({ hasTestKey: false });

      const gw = createUnifiedFinancialGateway({ dataDir: path.join(dir, 'gw') }, { providers: [mockBank, mono, privat, stripe] });

      const bal = await gw.getBalances('mock_bank_sandbox');
      assert.strictEqual(bal.length, 2);

      // Valid webhook signature accepted, invalid rejected, replay rejected
      const payload = { eventId: 'wh_1', currency: 'USD', amountMinor: 2500, timestampMs: Date.now() };
      const sig = mockBank.signTestWebhook(payload);
      assert.throws(() => gw.verifyAndIngestWebhook('mock_bank_sandbox', payload, 'bad_sig'), /signature verification failed/);
      const okWh = gw.verifyAndIngestWebhook('mock_bank_sandbox', payload, sig);
      assert.strictEqual(okWh.ok, true);
      assert.throws(() => gw.verifyAndIngestWebhook('mock_bank_sandbox', payload, sig), /replay detected/);

      // Unauthenticated real providers honestly require registration/token
      await assert.rejects(() => gw.getBalances('monobank_ua'), /X-Token required/);
      await assert.rejects(() => gw.getBalances('privatbank_ua'), /id\/token required/);
      await assert.rejects(() => gw.getBalances('stripe_sandbox'), /secret key required/);
    } finally { rmrf(dir); }
  }));

  const passed = results.filter(r => r && r.ok).length;
  console.log(`\nPhase 6.8 Banking Adapters Tests: ${passed}/${results.length} passed`);
  if (passed !== results.length) process.exit(1);
}

run().catch(e => { console.error(e); process.exit(1); });

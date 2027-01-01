'use strict';

const { assert, test } = require('./harness');
const {
  createWisePlatformAdapter,
  createPayoneerPlatformAdapter,
  createRevolutBusinessAdapter,
  createOpenBankingAggregatorAdapter,
  createMockInternationalBankAdapter,
} = require('../economy/real-economy/global-platform');

async function run() {
  const results = [];
  results.push(await test('International Banking: Wise, Payoneer, Revolut, OpenBanking contracts & MockIntlBank', async () => {
    const wise = createWisePlatformAdapter({ hasOAuthToken: false });
    const payoneer = createPayoneerPlatformAdapter({ hasOAuthToken: false });
    const revolut = createRevolutBusinessAdapter({ hasJwtAssertion: false });
    const ob = createOpenBankingAggregatorAdapter({ hasConsentToken: false });
    const mock = createMockInternationalBankAdapter();

    assert.strictEqual(wise.registrationRequired, true);
    assert.strictEqual(payoneer.sandboxAvailable, true);
    assert.strictEqual(revolut.authMethod.includes('JWT'), true);
    await assert.rejects(() => wise.getBalances(), /OAuth 2.0 token required/);
    await assert.rejects(() => payoneer.getBalances(), /OAuth 2.0 token required/);
    await assert.rejects(() => revolut.getAccounts(), /JWT assertion required/);
    await assert.rejects(() => ob.getBalances(), /consent token required/);

    const bals = await mock.getBalances();
    assert.strictEqual(bals.length, 2);
  }));

  const passed = results.filter(r => r && r.ok).length;
  console.log(`\nPhase 6.9 International Banking Tests: ${passed}/${results.length} passed`);
  if (passed !== results.length) process.exit(1);
}

run().catch(e => { console.error(e); process.exit(1); });

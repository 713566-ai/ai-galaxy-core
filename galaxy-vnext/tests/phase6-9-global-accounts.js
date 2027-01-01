'use strict';

const path = require('path');
const { assert, mkTmp, rmrf, test } = require('./harness');
const { createGlobalFinancialPlatform } = require('../economy/real-economy/global-platform');

async function run() {
  const results = [];
  results.push(await test('Global Accounts: personal/business/corporate, asset separation, FX & statements', async () => {
    const dir = mkTmp();
    try {
      const gp = createGlobalFinancialPlatform({ dataDir: path.join(dir, 'gp') });
      assert.throws(() => gp.createGlobalAccount({ ownerId: 'u1', ownerName: 'U', assetClass: 'SIMULATED_ASSET', isRealBankDeposit: true }), /cannot be represented/);
      assert.throws(() => gp.createGlobalAccount({ ownerId: 'u1', ownerName: 'U', initialBalanceMinor: 500 }), /arbitrary non-zero/);

      const acc = gp.createGlobalAccount({ ownerId: 'corp_1', ownerName: 'Galaxy Corp', accountType: 'corporate', assetClass: 'BANK_ACCOUNT_ASSET', countryCode: 'UA' });
      gp.creditGlobalAccount(acc.accountId, 'USD', 100000, { kind: 'verified_settlement' });
      gp.addBeneficiary(acc.accountId, { name: 'Vendor EU', currency: 'EUR', countryCode: 'DE', ibanOrRouting: 'DE89370400440532013000' });

      // Exact integer FX conversion (rate 0.9200 => 9200)
      const fx = gp.convertCurrency(acc.accountId, 'USD', 'EUR', 50000, 9200, 250);
      assert.strictEqual(fx.convertedMinor, 46000);
      assert.strictEqual(fx.account.balancesMinor.USD, 49750);
      assert.strictEqual(fx.account.balancesMinor.EUR, 46000);
      assert.strictEqual(gp.getStatements(acc.accountId).length, 1);
    } finally { rmrf(dir); }
  }));

  results.push(await test('Global Accounts: FX remains exact when intermediate product exceeds safe integer range', async () => {
    const dir = mkTmp();
    try {
      const gp = createGlobalFinancialPlatform({ dataDir: path.join(dir, 'gp') });
      const acc = gp.createGlobalAccount({
        ownerId: 'large-fx',
        ownerName: 'Large FX Test',
        accountType: 'corporate',
        assetClass: 'BANK_ACCOUNT_ASSET',
      });
      const amountMinor = Number.MAX_SAFE_INTEGER;
      const rateScaledInt = 7777;
      gp.creditGlobalAccount(acc.accountId, 'USD', amountMinor, { kind: 'verified_settlement' });

      const fx = gp.convertCurrency(acc.accountId, 'USD', 'EUR', amountMinor, rateScaledInt);
      const expected = Number((BigInt(amountMinor) * BigInt(rateScaledInt)) / 10000n);
      assert.ok(amountMinor * rateScaledInt > Number.MAX_SAFE_INTEGER);
      assert.strictEqual(fx.convertedMinor, expected);
      assert.strictEqual(fx.account.balancesMinor.USD, 0);
      assert.strictEqual(fx.account.balancesMinor.EUR, expected);

      const overflowAccount = gp.createGlobalAccount({
        ownerId: 'overflow-fx',
        ownerName: 'Overflow FX Test',
        accountType: 'corporate',
        assetClass: 'BANK_ACCOUNT_ASSET',
      });
      gp.creditGlobalAccount(overflowAccount.accountId, 'USD', amountMinor, { kind: 'verified_settlement' });
      assert.throws(
        () => gp.convertCurrency(overflowAccount.accountId, 'USD', 'EUR', amountMinor, 10001),
        error => error.code === 'money.invalid_amount'
      );
      const unchanged = gp.listGlobalAccounts().find(account => account.accountId === overflowAccount.accountId);
      assert.strictEqual(unchanged.balancesMinor.USD, amountMinor);
      assert.strictEqual(unchanged.balancesMinor.EUR, undefined);
    } finally { rmrf(dir); }
  }));

  const passed = results.filter(r => r && r.ok).length;
  console.log(`\nPhase 6.9 Global Accounts Tests: ${passed}/${results.length} passed`);
  if (passed !== results.length) process.exit(1);
}

run().catch(e => { console.error(e); process.exit(1); });

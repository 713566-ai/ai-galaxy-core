'use strict';

const path = require('path');
const { assert, mkTmp, rmrf, test } = require('./harness');
const { SimulationKernel } = require('../kernel');
const { computeDomainStateHash } = require('../domain/worldState');
const { createGlobalFinancialPlatform } = require('../economy/real-economy/global-platform');

async function run() {
  const results = [];
  results.push(await test('Stage 6.9 Integration: persistence reload & SimulationKernel/WorldState isolation', async () => {
    const dir = mkTmp();
    try {
      const k = new SimulationKernel({ dataDir: path.join(dir, 'kernel') }).init({ seed: 's69-iso', worldId: 'w-69' });
      const hashBefore = computeDomainStateHash(k.getState());

      const gp1 = createGlobalFinancialPlatform({ dataDir: path.join(dir, 'gp') });
      const acc = gp1.createGlobalAccount({ ownerId: 'org_1', ownerName: 'Org1', accountType: 'business', assetClass: 'BANK_ACCOUNT_ASSET', countryCode: 'UA' });
      gp1.screenComplianceEntity({ subjectId: 'org_1', entityKind: 'business', countryCode: 'UA', sourceOfFunds: 'revenue' });
      gp1.issueCard({ accountId: acc.accountId, cardType: 'virtual' });
      await gp1.executePayment({ idempotencyKey: 'int_pay_1', rail: 'swift', currency: 'USD', countryCode: 'UA', amountMinor: 5000 });

      const gp2 = createGlobalFinancialPlatform({ dataDir: path.join(dir, 'gp') });
      assert.strictEqual(gp2.listGlobalAccounts().length, 1);
      assert.strictEqual(gp2.listCards(acc.accountId).length, 1);
      assert.strictEqual(gp2.getPlatformStatus().counts.paymentIntentsCount, 1);

      assert.strictEqual(computeDomainStateHash(k.getState()), hashBefore);
      k.close();
    } finally { rmrf(dir); }
  }));

  const passed = results.filter(r => r && r.ok).length;
  console.log(`\nPhase 6.9 Integration Tests: ${passed}/${results.length} passed`);
  if (passed !== results.length) process.exit(1);
}

run().catch(e => { console.error(e); process.exit(1); });

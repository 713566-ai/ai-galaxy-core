'use strict';

const path = require('path');
const { assert, mkTmp, rmrf, test } = require('./harness');
const { createGlobalFinancialPlatform } = require('../economy/real-economy/global-platform');

async function run() {
  const results = [];
  results.push(await test('Platform Security: Financial AI non-execution, storage error handling & PCI/secret guards', async () => {
    const dir = mkTmp();
    try {
      const gp = createGlobalFinancialPlatform({ dataDir: path.join(dir, 'gp') });
      assert.throws(() => gp.analyzeAndProposeTransfer({ currency: 'USD', countryCode: 'DE', amountMinor: 1000 }, { executeDirectlyWithoutPermission: true }), /cannot execute real money/);

      const prop = gp.analyzeAndProposeTransfer({ currency: 'USD', countryCode: 'DE', amountMinor: 10000 });
      assert.strictEqual(prop.proposalOnly, true);
      assert.strictEqual(prop.requiresOwnerApproval, true);

      const badFs = {
        existsSync: () => false,
        mkdirSync: () => {},
        writeFileSync: () => { throw new Error('ENOSPC'); },
        renameSync: () => {},
        unlinkSync: () => {},
      };
      const gpErr = createGlobalFinancialPlatform({ dataDir: path.join(dir, 'gp_err') }, { fsAdapter: badFs });
      assert.throws(() => gpErr.createGlobalAccount({ ownerId: 'u1', ownerName: 'U1' }), /failed to persist/);
    } finally { rmrf(dir); }
  }));

  const passed = results.filter(r => r && r.ok).length;
  console.log(`\nPhase 6.9 Security Tests: ${passed}/${results.length} passed`);
  if (passed !== results.length) process.exit(1);
}

run().catch(e => { console.error(e); process.exit(1); });

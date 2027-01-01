'use strict';

const path = require('path');
const { assert, mkTmp, rmrf, test } = require('./harness');
const { createGlobalFinancialPlatform, SUPPORTED_STABLECOINS } = require('../economy/real-economy/global-platform');

async function run() {
  const results = [];
  results.push(await test('Crypto Network: stablecoins, read-only balances/confirmations, unsigned tx & on-ramp contract', async () => {
    const dir = mkTmp();
    try {
      const gp = createGlobalFinancialPlatform({ dataDir: path.join(dir, 'gp') });
      assert.ok(SUPPORTED_STABLECOINS.USDC_ETH && SUPPORTED_STABLECOINS.USDT_ETH);

      const bal = await gp.getStablecoinBalance('ethereum_sepolia', '0xMockAddress', 'USDC');
      assert.strictEqual(bal.assetClass, 'CRYPTO_ASSET');
      const conf = await gp.checkCryptoConfirmations('ethereum_sepolia', 'tx_confirmed_1');
      assert.strictEqual(conf.confirmed, true);

      const unsigned = gp.prepareUnsignedCryptoTransfer({ to: '0xRecipient', amountSmallestUnit: '1000000' });
      assert.strictEqual(unsigned.unsigned, true);
      assert.throws(() => gp.prepareUnsignedCryptoTransfer({ to: '0x1', amountSmallestUnit: '10' }, { isAutonomousAgent: true, signNow: true }), /cannot sign/);

      const ramp = gp.createOnRampOffRampPortContract('circle_ramp_contract');
      assert.throws(() => ramp.executeRamp(), /requires registered partner/);
    } finally { rmrf(dir); }
  }));

  const passed = results.filter(r => r && r.ok).length;
  console.log(`\nPhase 6.9 Crypto Network Tests: ${passed}/${results.length} passed`);
  if (passed !== results.length) process.exit(1);
}

run().catch(e => { console.error(e); process.exit(1); });

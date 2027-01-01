'use strict';

const { assert, test } = require('./harness');
const {
  createBlockchainReadOnlyAdapter,
  createExchangeMarketDataAdapter,
  createExchangeAccountContractAdapter,
  createCryptoTxPreparationAdapter,
} = require('../economy/real-economy/financial-gateway');

async function run() {
  const results = [];

  results.push(await test('Crypto Adapters: read-only chains, confirmations, CEX/wallet separation & ExternalSignerPort', async () => {
    const eth = createBlockchainReadOnlyAdapter({ network: 'ethereum_sepolia' });
    const btc = createBlockchainReadOnlyAdapter({ network: 'bitcoin_testnet' });

    const bal = await eth.getAddressBalance('0xMockAddress');
    assert.strictEqual(bal.assetClass, 'CRYPTO_ASSET');

    const conf = await eth.getTransactionConfirmations('tx_confirmed_1');
    assert.strictEqual(conf.confirmed, true);
    const pend = await eth.getTransactionConfirmations('tx_pending_1');
    assert.strictEqual(pend.confirmed, false);
    assert.strictEqual((await btc.getNetworkFeeEstimate()).feeUnit, 'sat/vB');

    const mkt = createExchangeMarketDataAdapter();
    assert.strictEqual((await mkt.getTicker('BTC/USD')).priceDecimalString, '95000.00');

    const cex = createExchangeAccountContractAdapter();
    assert.strictEqual(cex.securityModel, 'custodial_api_key_isolated');
    await assert.rejects(() => cex.getBalance(), /API credentials/);

    const prep = createCryptoTxPreparationAdapter();
    assert.throws(() => prep.prepareUnsignedTx({ to: '0x1', amountSmallestUnit: '10', privateKey: '0xsecret' }), /forbidden/);
    const unsigned = prep.prepareUnsignedTx({ to: '0x1', amountSmallestUnit: '1000' });
    assert.strictEqual(unsigned.requiresExternalSigner, true);
    await assert.rejects(() => prep.signWithExternalSigner(unsigned, { isAutonomousAgent: true, ownerConfirmed: true }), /cannot invoke external transaction signing/);
    await assert.rejects(() => prep.signWithExternalSigner(unsigned, { ownerConfirmed: false }), /ownerConfirmed=true required/);
  }));

  const passed = results.filter(r => r && r.ok).length;
  console.log(`\nPhase 6.8 Crypto Adapters Tests: ${passed}/${results.length} passed`);
  if (passed !== results.length) process.exit(1);
}

run().catch(e => { console.error(e); process.exit(1); });

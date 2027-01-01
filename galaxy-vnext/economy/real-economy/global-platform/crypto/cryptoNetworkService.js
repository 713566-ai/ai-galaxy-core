'use strict';

const { err } = require('../../../../kernel/errors');
const {
  createBlockchainReadOnlyAdapter,
  createCryptoTxPreparationAdapter,
} = require('../../financial-gateway/crypto/cryptoAdapters');

const SUPPORTED_STABLECOINS = Object.freeze({
  USDC_ETH: { symbol: 'USDC', network: 'ethereum', decimals: 6, contractStandard: 'ERC20' },
  USDT_ETH: { symbol: 'USDT', network: 'ethereum', decimals: 6, contractStandard: 'ERC20' },
  USDC_SEPOLIA: { symbol: 'USDC', network: 'ethereum_sepolia', decimals: 6, contractStandard: 'ERC20' },
});

class CryptoNetworkService {
  constructor(options = {}) {
    this.chains = new Map([
      ['ethereum_sepolia', createBlockchainReadOnlyAdapter({ network: 'ethereum_sepolia', ...(options.ethOpts || {}) })],
      ['bitcoin_testnet', createBlockchainReadOnlyAdapter({ network: 'bitcoin_testnet', ...(options.btcOpts || {}) })],
    ]);
    this.txPrep = createCryptoTxPreparationAdapter({ externalSigner: options.externalSigner || null });
  }

  async getStablecoinBalance(network, address, symbol = 'USDC') {
    const chain = this.chains.get(network);
    if (!chain) throw err('not_found', `unsupported chain network: ${network}`);
    const bal = await chain.getAddressBalance(address);
    return { ...bal, symbol, assetClass: 'CRYPTO_ASSET' };
  }

  async checkConfirmations(network, txHash) {
    const chain = this.chains.get(network);
    if (!chain) throw err('not_found', `unsupported chain network: ${network}`);
    return chain.getTransactionConfirmations(txHash);
  }

  prepareUnsignedTransfer(input, options = {}) {
    if (options.isAutonomousAgent === true && options.signNow === true) {
      throw err('auth.forbidden', 'autonomous agents cannot sign or broadcast crypto transactions');
    }
    return this.txPrep.prepareUnsignedTx(input);
  }

  createOnRampOffRampPortContract(providerId = 'regulated_ramp_partner') {
    return {
      providerId,
      mode: 'contract_only',
      kycRequired: true,
      supportedAssets: ['USDC', 'USDT', 'ETH', 'BTC'],
      executeRamp() {
        throw err('auth.partner_required', `regulated on-ramp/off-ramp via ${providerId} requires registered partner API & KYC`);
      },
    };
  }
}

module.exports = { CryptoNetworkService, SUPPORTED_STABLECOINS };

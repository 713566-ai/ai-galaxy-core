'use strict';

const { err } = require('../../../../kernel/errors');

// 1. Blockchain Read-Only Adapter (Bitcoin Esplora/RPC, Ethereum/EVM JSON-RPC)
function createBlockchainReadOnlyAdapter(options = {}) {
  const network = options.network || 'ethereum_sepolia';
  const providerId = options.providerId || `chain_ro_${network}`;
  const balances = options.balances || { '0xMockAddress': '1500000000000000000' }; // wei string
  const txs = options.txs || {
    tx_confirmed_1: { txHash: 'tx_confirmed_1', confirmations: 12, status: 'confirmed', blockNumber: 5100100 },
    tx_pending_1: { txHash: 'tx_pending_1', confirmations: 0, status: 'pending', blockNumber: null },
  };
  let unavailable = Boolean(options.unavailable);

  return {
    providerId,
    network,
    kind: 'blockchain_read_only',
    mode: 'read_only',
    assetClass: 'CRYPTO_ASSET',
    registrationRequired: false,
    docsUrl: network.startsWith('bitcoin')
      ? 'https://developer.bitcoin.org/reference/rpc/'
      : 'https://ethereum.org/en/developers/docs/apis/json-rpc/',
    setUnavailable(flag) { unavailable = Boolean(flag); },
    async getAddressBalance(address) {
      if (unavailable) throw err('network.unavailable', `${providerId} RPC unavailable`);
      return { address, network, balanceSmallestUnit: balances[address] || '0', assetClass: 'CRYPTO_ASSET' };
    },
    async getTransactionConfirmations(txHash) {
      if (unavailable) throw err('network.unavailable', `${providerId} RPC unavailable`);
      const t = txs[txHash];
      if (!t) return { txHash, found: false, confirmations: 0, confirmed: false };
      const minConf = network.startsWith('bitcoin') ? 3 : 6;
      return {
        txHash,
        found: true,
        confirmations: t.confirmations,
        confirmed: t.confirmations >= minConf && t.status === 'confirmed',
        minRequiredConfirmations: minConf,
      };
    },
    async getNetworkFeeEstimate() {
      return { network, feeUnit: network.startsWith('bitcoin') ? 'sat/vB' : 'gwei', estimatedFee: '15' };
    },
  };
}

// 2. Exchange Market Data Adapter (separate security model from self-custody wallets)
function createExchangeMarketDataAdapter(options = {}) {
  const providerId = options.providerId || 'exchange_market_data';
  const tickers = options.tickers || {
    'BTC/USD': { priceDecimalString: '95000.00', source: providerId },
    'ETH/USD': { priceDecimalString: '3400.00', source: providerId },
  };
  return {
    providerId,
    kind: 'exchange_market_data',
    mode: 'read_only',
    assetClass: 'CRYPTO_ASSET',
    registrationRequired: false,
    async getTicker(pair) {
      return tickers[pair] || null;
    },
  };
}

// 3. Exchange Account Adapter Contract (explicitly separated from wallet adapters)
function createExchangeAccountContractAdapter(options = {}) {
  return {
    providerId: options.providerId || 'cex_account_contract',
    kind: 'exchange_account',
    securityModel: 'custodial_api_key_isolated',
    mode: 'contract_only',
    assetClass: 'CRYPTO_ASSET',
    registrationRequired: true,
    async getBalance() {
      throw err('auth.api_key_required', 'exchange account requires registered API credentials via CredentialManager');
    },
  };
}

// 4. Transaction Preparation Adapter + External Signer / HSM Port (no raw keys in memory/disk)
function createCryptoTxPreparationAdapter(options = {}) {
  const externalSigner = options.externalSigner || null;
  return {
    providerId: options.providerId || 'crypto_tx_prep',
    kind: 'tx_preparation',
    securityModel: 'non_custodial_external_signer_port',
    mode: externalSigner ? 'external_signer_connected' : 'prepare_unsigned_only',
    assetClass: 'CRYPTO_ASSET',
    prepareUnsignedTx(txInput = {}) {
      if (!txInput.to || !txInput.amountSmallestUnit) {
        throw err('validation.invalid', 'to and amountSmallestUnit are required');
      }
      if (txInput.privateKey || txInput.seedPhrase) {
        throw err('security.forbidden_secret', 'passing private keys or seed phrases to tx preparation is forbidden');
      }
      return {
        unsigned: true,
        network: txInput.network || 'ethereum_sepolia',
        to: String(txInput.to),
        amountSmallestUnit: String(txInput.amountSmallestUnit),
        requiresExternalSigner: true,
        requiresOwnerConfirmation: true,
      };
    },
    async signWithExternalSigner(unsignedTx, optionsArg = {}) {
      if (optionsArg.isAutonomousAgent === true) {
        throw err('auth.forbidden', 'autonomous agents cannot invoke external transaction signing');
      }
      if (!optionsArg.ownerConfirmed) {
        throw err('auth.forbidden', 'ownerConfirmed=true required to invoke ExternalSignerPort');
      }
      if (!externalSigner || typeof externalSigner.sign !== 'function') {
        return { ok: false, reason: 'external_signer_unavailable' };
      }
      return externalSigner.sign(unsignedTx);
    },
  };
}

module.exports = {
  createBlockchainReadOnlyAdapter,
  createExchangeMarketDataAdapter,
  createExchangeAccountContractAdapter,
  createCryptoTxPreparationAdapter,
};

'use strict';

const { err } = require('../../../../kernel/errors');

// Wise Platform API (https://docs.wise.com/api-docs/)
function createWisePlatformAdapter(options = {}) {
  return {
    providerId: 'wise_platform',
    kind: 'international_banking',
    mode: options.hasOAuthToken ? 'sandbox_ready' : 'contract_only',
    docsUrl: 'https://docs.wise.com/api-docs/',
    authMethod: 'OAuth 2.0 + Client Credentials / RSA signing for SCA',
    sandboxAvailable: true,
    registrationRequired: true,
    supportedCurrencies: ['USD', 'EUR', 'GBP', 'PLN', 'UAH'],
    supportedCountries: ['US', 'GB', 'EU', 'UA', 'PL', 'CA', 'AU', 'SG'],
    supportedOperations: ['getBalances', 'getStatements', 'createQuote', 'prepareTransfer', 'verifyWebhook'],
    async getBalances() {
      if (!options.hasOAuthToken) throw err('auth.token_required', 'Wise Platform OAuth 2.0 token required');
      return [];
    },
    async prepareTransfer() {
      if (!options.hasOAuthToken) throw err('auth.token_required', 'Wise Platform OAuth 2.0 token required');
      return { ok: false, reason: 'live_execution_requires_approved_profile' };
    },
  };
}

// Payoneer Platform API (https://developer.payoneer.com/)
function createPayoneerPlatformAdapter(options = {}) {
  return {
    providerId: 'payoneer_platform',
    kind: 'international_payouts',
    mode: options.hasOAuthToken ? 'sandbox_ready' : 'contract_only',
    docsUrl: 'https://developer.payoneer.com/',
    authMethod: 'OAuth 2.0 Bearer',
    sandboxAvailable: true,
    registrationRequired: true,
    supportedCurrencies: ['USD', 'EUR', 'GBP'],
    supportedCountries: ['US', 'GB', 'EU', 'UA', 'IL', 'JP'],
    supportedOperations: ['getBalances', 'preparePayout', 'getPayeeStatus', 'verifyWebhook'],
    async getBalances() {
      if (!options.hasOAuthToken) throw err('auth.token_required', 'Payoneer OAuth 2.0 token required');
      return [];
    },
  };
}

// Revolut Business API (https://developer.revolut.com/docs/business/business-api)
function createRevolutBusinessAdapter(options = {}) {
  return {
    providerId: 'revolut_business',
    kind: 'international_banking',
    mode: options.hasJwtAssertion ? 'sandbox_ready' : 'contract_only',
    docsUrl: 'https://developer.revolut.com/docs/business/business-api',
    authMethod: 'OAuth 2.0 + RSA JWT Client Assertion',
    sandboxAvailable: true,
    registrationRequired: true,
    supportedCurrencies: ['USD', 'EUR', 'GBP', 'PLN'],
    supportedCountries: ['GB', 'EEA', 'US', 'AU', 'SG'], // EEA + UK + supported entities
    supportedOperations: ['getAccounts', 'getTransactions', 'prepareTransfer', 'verifyWebhook'],
    async getAccounts() {
      if (!options.hasJwtAssertion) throw err('auth.token_required', 'Revolut Business OAuth/JWT assertion required');
      return [];
    },
  };
}

// Open Banking Aggregator (PSD2 AIS/PIS contract)
function createOpenBankingAggregatorAdapter(options = {}) {
  return {
    providerId: options.providerId || 'open_banking_aggregator',
    kind: 'open_banking_psd2',
    mode: options.hasConsentToken ? 'read_only_ais' : 'contract_only',
    docsUrl: 'https://www.openbanking.org.uk/',
    authMethod: 'OAuth 2.0 + eIDAS QWAC/QSEAL certificates (AIS/PIS)',
    sandboxAvailable: true,
    registrationRequired: true,
    supportedCurrencies: ['EUR', 'GBP', 'PLN'],
    supportedCountries: ['EU', 'EEA', 'GB'],
    supportedOperations: ['getAccounts', 'getBalances', 'getTransactions'],
    async getBalances() {
      if (!options.hasConsentToken) throw err('auth.consent_required', 'PSU Open Banking AIS consent token required');
      return [];
    },
  };
}

// Deterministic Mock International Bank Adapter for local tests
function createMockInternationalBankAdapter(options = {}) {
  const providerId = options.providerId || 'mock_intl_bank';
  const supportedCurrencies = options.supportedCurrencies || ['USD', 'EUR', 'GBP', 'UAH'];
  const supportedCountries = options.supportedCountries || ['UA', 'US', 'GB', 'DE', 'PL'];
  const feeBps = Number.isInteger(options.feeBps) ? options.feeBps : 50; // 0.50%
  const etaHours = Number.isInteger(options.etaHours) ? options.etaHours : 4;

  return {
    providerId,
    kind: 'international_banking',
    mode: 'mock_sandbox',
    docsUrl: 'local://mock-intl-bank',
    sandboxAvailable: true,
    registrationRequired: false,
    supportedCurrencies,
    supportedCountries,
    feeBps,
    etaHours,
    supportedOperations: ['getBalances', 'prepareTransfer', 'getStatements'],
    async getBalances() {
      return [{ currency: 'USD', balanceMinor: 50000 }, { currency: 'EUR', balanceMinor: 30000 }];
    },
    async prepareTransfer(req) {
      return {
        ok: true,
        providerId,
        externalTxId: `intl_${req.intentId || Date.now()}`,
        status: 'confirmed',
        feeMinor: Math.round((req.amountMinor * feeBps) / 10000),
      };
    },
  };
}

module.exports = {
  createWisePlatformAdapter,
  createPayoneerPlatformAdapter,
  createRevolutBusinessAdapter,
  createOpenBankingAggregatorAdapter,
  createMockInternationalBankAdapter,
};

'use strict';

const crypto = require('crypto');
const { err } = require('../../../../kernel/errors');

function createMockBankAdapter(options = {}) {
  const providerId = options.providerId || 'mock_bank_sandbox';
  const webhookSecret = options.webhookSecret || 'mock_webhook_hmac_secret';
  const accounts = options.accounts || [
    { accountId: 'mb_acct_usd', currency: 'USD', balanceMinor: 100000 },
    { accountId: 'mb_acct_uah', currency: 'UAH', balanceMinor: 250000 },
  ];
  const txs = options.transactions || [
    { id: 'mb_tx_1', currency: 'USD', amountMinor: 15000, status: 'confirmed', timestamp: '2026-12-27T00:00:00.000Z' },
  ];
  let unavailable = Boolean(options.unavailable);
  let duplicateNext = false;

  return {
    providerId,
    kind: 'banking',
    mode: 'mock_sandbox',
    assetClass: 'BANK_ACCOUNT_ASSET',
    registrationRequired: false,
    docsUrl: 'local://mock-bank-sandbox',
    setUnavailable(flag) { unavailable = Boolean(flag); },
    setDuplicateNext(flag) { duplicateNext = Boolean(flag); },
    async getAccounts() {
      if (unavailable) throw err('network.unavailable', `${providerId} unavailable`);
      return accounts.map(a => ({ ...a }));
    },
    async getBalance(accountId = null) {
      if (unavailable) throw err('network.unavailable', `${providerId} unavailable`);
      return accountId ? accounts.filter(a => a.accountId === accountId) : accounts.map(a => ({ ...a }));
    },
    async getTransactions() {
      if (unavailable) throw err('network.unavailable', `${providerId} unavailable`);
      if (duplicateNext) {
        duplicateNext = false;
        return [txs[0], txs[0]];
      }
      return [...txs];
    },
    async getTransactionStatus(txId) {
      const f = txs.find(t => t.id === txId);
      return f ? { txId, status: f.status } : { txId, status: 'unknown' };
    },
    async preparePayment(op) {
      return { ok: true, status: 'prepared', externalTxId: `prep_pay_${op.operationId}`, executed: false };
    },
    async prepareTransfer(op) {
      return { ok: true, status: 'prepared', externalTxId: `prep_trf_${op.operationId}`, executed: false };
    },
    verifyWebhook(payload, signatureHex) {
      const expected = crypto.createHmac('sha256', webhookSecret).update(JSON.stringify(payload)).digest('hex');
      return { valid: signatureHex === expected };
    },
    signTestWebhook(payload) {
      return crypto.createHmac('sha256', webhookSecret).update(JSON.stringify(payload)).digest('hex');
    },
  };
}

// Monobank API (https://api.monobank.ua/docs/)
// Supports: public currency rates without token; personal statements & accounts with X-Token;
// merchant acquiring webhooks with X-Sign. No open unauthenticated sandbox for transfers.
function createMonobankAdapter(options = {}) {
  return {
    providerId: 'monobank_ua',
    kind: 'banking',
    mode: options.hasToken ? 'read_only_personal' : 'public_currency_only',
    assetClass: 'BANK_ACCOUNT_ASSET',
    registrationRequired: true,
    docsUrl: 'https://api.monobank.ua/docs/',
    supportedOperations: ['getAccounts', 'getBalance', 'getTransactions', 'verifyWebhook'],
    async getAccounts() {
      if (!options.hasToken) throw err('auth.token_required', 'Monobank X-Token required from api.monobank.ua');
      return [];
    },
    async getBalance() {
      if (!options.hasToken) throw err('auth.token_required', 'Monobank X-Token required');
      return [];
    },
    async getTransactions() {
      if (!options.hasToken) throw err('auth.token_required', 'Monobank X-Token required');
      return [];
    },
    verifyWebhook() {
      return { valid: false, reason: 'ecdsa_x_sign_public_key_verification_requires_registered_merchant' };
    },
  };
}

// PrivatBank API (https://api.privatbank.ua/)
// Supports: public exchange rates (p24api/pubinfo); merchant/Autoclient requires business registration & token.
function createPrivatBankAdapter(options = {}) {
  return {
    providerId: 'privatbank_ua',
    kind: 'banking',
    mode: options.hasMerchantCredentials ? 'read_only_autoclient' : 'public_rates_only',
    assetClass: 'BANK_ACCOUNT_ASSET',
    registrationRequired: true,
    docsUrl: 'https://api.privatbank.ua/',
    supportedOperations: ['getBalance', 'getTransactions'],
    async getBalance() {
      if (!options.hasMerchantCredentials) throw err('auth.credentials_required', 'PrivatBank Autoclient id/token required');
      return [];
    },
    async getTransactions() {
      if (!options.hasMerchantCredentials) throw err('auth.credentials_required', 'PrivatBank Autoclient id/token required');
      return [];
    },
  };
}

// Stripe International Payment API (https://stripe.com/docs/api)
function createStripeSandboxAdapter(options = {}) {
  return {
    providerId: 'stripe_sandbox',
    kind: 'banking_payment',
    mode: options.hasTestKey ? 'sandbox' : 'contract_only',
    assetClass: 'EXTERNAL_SETTLEMENT',
    registrationRequired: true,
    docsUrl: 'https://stripe.com/docs/api',
    supportedOperations: ['getBalance', 'getTransactions', 'getTransactionStatus', 'preparePayment', 'verifyWebhook'],
    async getBalance() {
      if (!options.hasTestKey) throw err('auth.token_required', 'Stripe test secret key required (never hardcoded)');
      return [];
    },
    verifyWebhook() {
      return { valid: false, reason: 'requires_stripe_webhook_signing_secret' };
    },
  };
}

module.exports = {
  createMockBankAdapter,
  createMonobankAdapter,
  createPrivatBankAdapter,
  createStripeSandboxAdapter,
};

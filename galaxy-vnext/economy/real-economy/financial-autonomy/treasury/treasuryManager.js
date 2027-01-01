'use strict';

const crypto = require('crypto');
const { err } = require('../../../../kernel/errors');
const { createMoney } = require('../../contracts/moneySchema');
const { assertAutonomySafety } = require('../safety/autonomySafetyPolicy');

class TreasuryManager {
  constructor({ config, store, exchangeRateAdapter = null }) {
    this.config = config;
    this.store = store;
    this.exchangeRateAdapter = exchangeRateAdapter;
  }

  createAccount(input = {}, options = {}) {
    assertAutonomySafety(this.config, 'treasury.create_account', options);
    const currency = input.currency || this.config.defaultCurrency;
    createMoney(0, currency, { supportedCurrencies: this.config.supportedCurrencies });

    // Strictly forbid fabricated initial balances
    if (input.initialBalanceMinor !== undefined && input.initialBalanceMinor !== 0) {
      throw err('policy.forbidden', 'cannot create treasury account with arbitrary non-zero balance; deposit via verified/owner source');
    }

    const accountId = input.accountId || `acct_${currency.toLowerCase()}_${crypto.createHash('sha256').update(`${input.name || 'main'}:${currency}:${this.store.listAccounts().length}`).digest('hex').slice(0, 8)}`;
    const existing = this.store.getAccount(accountId);
    if (existing) return existing;

    const acc = {
      accountId,
      name: String(input.name || `Treasury ${currency}`),
      currency,
      buckets: {
        available: 0,
        reserved: 0,
        committed: 0,
        pending: 0,
        settled: 0,
        disputed: 0,
      },
      reconciliationStatus: 'clean',
      createdAt: options.nowIso || new Date().toISOString(),
      updatedAt: options.nowIso || new Date().toISOString(),
    };

    this.store.upsertAccount(acc);
    this.store.appendAuditEvent({ kind: 'treasury_account_created', details: { accountId, currency } });
    return acc;
  }

  depositCapital(accountId, amountMinor, currency, source = {}, options = {}) {
    assertAutonomySafety(this.config, 'treasury.deposit', options);
    const acc = this.store.getAccount(accountId);
    if (!acc) throw err('not_found', `treasury account not found: ${accountId}`);
    if (acc.currency !== currency) {
      throw err('money.currency_mismatch', `cannot deposit ${currency} into ${acc.currency} account without explicit conversion`);
    }
    createMoney(amountMinor, currency, { allowZero: false, supportedCurrencies: this.config.supportedCurrencies, maxAmountMinor: this.config.maxAmountMinor });

    if (!source || (source.kind !== 'owner_contribution' && source.kind !== 'verified_settlement')) {
      throw err('policy.forbidden', 'treasury deposit requires explicit owner_contribution or verified_settlement source');
    }

    acc.buckets.available += amountMinor;
    acc.buckets.settled += amountMinor;
    acc.updatedAt = options.nowIso || new Date().toISOString();
    this.store.upsertAccount(acc);
    this.store.appendAuditEvent({
      kind: 'treasury_deposit',
      details: { accountId, amountMinor, currency, sourceKind: source.kind },
    });
    return acc;
  }

  reserveFunds(accountId, amountMinor, currency, options = {}) {
    assertAutonomySafety(this.config, 'treasury.reserve', options);
    const acc = this.store.getAccount(accountId);
    if (!acc) throw err('not_found', `treasury account not found: ${accountId}`);
    if (acc.currency !== currency) throw err('money.currency_mismatch', `currency mismatch: ${currency} vs ${acc.currency}`);
    createMoney(amountMinor, currency, { allowZero: false, supportedCurrencies: this.config.supportedCurrencies });
    if (acc.buckets.available < amountMinor) {
      throw err('limit.exceeded', `insufficient available treasury funds (${acc.buckets.available} < ${amountMinor})`);
    }
    acc.buckets.available -= amountMinor;
    acc.buckets.reserved += amountMinor;
    acc.updatedAt = options.nowIso || new Date().toISOString();
    this.store.upsertAccount(acc);
    return acc;
  }

  releaseReserved(accountId, amountMinor, currency, options = {}) {
    assertAutonomySafety(this.config, 'treasury.release', options);
    const acc = this.store.getAccount(accountId);
    if (!acc) throw err('not_found', `treasury account not found: ${accountId}`);
    if (acc.currency !== currency) throw err('money.currency_mismatch', `currency mismatch: ${currency} vs ${acc.currency}`);
    createMoney(amountMinor, currency, { allowZero: false, supportedCurrencies: this.config.supportedCurrencies });
    if (acc.buckets.reserved < amountMinor) {
      throw err('limit.exceeded', `insufficient reserved funds (${acc.buckets.reserved} < ${amountMinor})`);
    }
    acc.buckets.reserved -= amountMinor;
    acc.buckets.available += amountMinor;
    acc.updatedAt = options.nowIso || new Date().toISOString();
    this.store.upsertAccount(acc);
    return acc;
  }

  settleReservedSpend(accountId, amountMinor, currency, options = {}) {
    assertAutonomySafety(this.config, 'treasury.settle_spend', options);
    const acc = this.store.getAccount(accountId);
    if (!acc) throw err('not_found', `treasury account not found: ${accountId}`);
    if (acc.currency !== currency) throw err('money.currency_mismatch', `currency mismatch: ${currency} vs ${acc.currency}`);
    createMoney(amountMinor, currency, { allowZero: false, supportedCurrencies: this.config.supportedCurrencies });
    if (acc.buckets.reserved < amountMinor) {
      throw err('limit.exceeded', `insufficient reserved funds for settlement (${acc.buckets.reserved} < ${amountMinor})`);
    }
    acc.buckets.reserved -= amountMinor;
    acc.updatedAt = options.nowIso || new Date().toISOString();
    this.store.upsertAccount(acc);
    return acc;
  }

  getSummaryByCurrency() {
    const byCurrency = {};
    for (const acc of this.store.listAccounts()) {
      if (!byCurrency[acc.currency]) {
        byCurrency[acc.currency] = {
          currency: acc.currency,
          availableMinor: 0,
          reservedMinor: 0,
          committedMinor: 0,
          pendingMinor: 0,
          settledMinor: 0,
          disputedMinor: 0,
        };
      }
      const b = byCurrency[acc.currency];
      b.availableMinor += acc.buckets.available;
      b.reservedMinor += acc.buckets.reserved;
      b.committedMinor += acc.buckets.committed;
      b.pendingMinor += acc.buckets.pending;
      b.settledMinor += acc.buckets.settled;
      b.disputedMinor += acc.buckets.disputed;
    }
    return byCurrency;
  }
}

module.exports = { TreasuryManager };

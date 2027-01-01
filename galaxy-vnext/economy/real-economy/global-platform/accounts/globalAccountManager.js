'use strict';

const crypto = require('crypto');
const { err } = require('../../../../kernel/errors');
const { ACCOUNT_TYPES, validateGlobalAccount } = require('../contracts/platformSchema');

class GlobalAccountManager {
  constructor({ config, store }) {
    this.config = config;
    this.store = store;
  }

  createAccount(input = {}) {
    if (!input.ownerId || !input.ownerName) {
      throw err('validation.invalid', 'ownerId and ownerName are required');
    }
    const accountType = ACCOUNT_TYPES.includes(input.accountType) ? input.accountType : 'personal';
    const assetClass = input.assetClass || 'SIMULATED_ASSET';
    if (assetClass === 'SIMULATED_ASSET' && input.isRealBankDeposit === true) {
      throw err('policy.forbidden', 'internal Galaxy balance cannot be represented as a real bank deposit');
    }
    if (input.initialBalanceMinor !== undefined && input.initialBalanceMinor !== 0) {
      throw err('policy.forbidden', 'arbitrary non-zero initial balance forbidden; credit via verified deposit/settlement');
    }

    const accountId = input.accountId || `gacc_${crypto.createHash('sha256').update(`${input.ownerId}:${accountType}:${assetClass}:${this.store.listAccounts().length}`).digest('hex').slice(0, 10)}`;
    const acc = validateGlobalAccount({
      accountId,
      ownerId: String(input.ownerId),
      ownerName: String(input.ownerName),
      accountType,
      assetClass,
      isRealBankDeposit: Boolean(input.isRealBankDeposit && assetClass === 'BANK_ACCOUNT_ASSET'),
      countryCode: String(input.countryCode || 'UA').toUpperCase(),
      balancesMinor: {}, // { USD: 0, EUR: 0 ... }
      beneficiaries: [],
      limits: {
        singleTxLimitMinor: Number.isSafeInteger(input.singleTxLimitMinor) ? input.singleTxLimitMinor : 100000,
        dailyLimitMinor: Number.isSafeInteger(input.dailyLimitMinor) ? input.dailyLimitMinor : 250000,
      },
      feesPaidMinor: {},
      status: 'active',
      createdAt: new Date().toISOString(),
    });

    this.store.upsertAccount(acc);
    this.store.appendAudit({ kind: 'global_account_created', accountId, accountType, assetClass });
    return acc;
  }

  creditAccount(accountId, currencyRaw, amountMinor, source = {}) {
    const acc = this.store.getAccount(accountId);
    if (!acc) throw err('not_found', `account not found: ${accountId}`);
    const cur = String(currencyRaw).toUpperCase();
    if (!Number.isSafeInteger(amountMinor) || amountMinor <= 0) {
      throw err('money.invalid_amount', 'amountMinor must be a positive safe integer');
    }
    if (!source || !source.kind) throw err('validation.invalid', 'credit source.kind is required');

    acc.balancesMinor[cur] = (acc.balancesMinor[cur] || 0) + amountMinor;
    this.store.upsertAccount(acc);
    this.store.appendStatement({
      statementId: `st_${crypto.createHash('sha256').update(`${accountId}:${cur}:${amountMinor}:${Date.now()}`).digest('hex').slice(0, 10)}`,
      accountId,
      currency: cur,
      deltaMinor: amountMinor,
      balanceAfterMinor: acc.balancesMinor[cur],
      kind: 'credit',
      sourceKind: source.kind,
      timestamp: new Date().toISOString(),
    });
    return acc;
  }

  addBeneficiary(accountId, beneficiary = {}) {
    const acc = this.store.getAccount(accountId);
    if (!acc) throw err('not_found', `account not found: ${accountId}`);
    if (!beneficiary.name || !beneficiary.currency || !beneficiary.countryCode) {
      throw err('validation.invalid', 'beneficiary name, currency, and countryCode are required');
    }
    const ben = {
      beneficiaryId: beneficiary.beneficiaryId || `ben_${acc.beneficiaries.length + 1}`,
      name: String(beneficiary.name),
      currency: String(beneficiary.currency).toUpperCase(),
      countryCode: String(beneficiary.countryCode).toUpperCase(),
      ibanOrRouting: beneficiary.ibanOrRouting ? `***${String(beneficiary.ibanOrRouting).slice(-4)}` : null,
    };
    acc.beneficiaries.push(ben);
    this.store.upsertAccount(acc);
    return ben;
  }

  // Exact integer FX conversion using rateScaled (rate * 10000), zero floats
  convertCurrency(accountId, fromCurRaw, toCurRaw, amountMinor, rateScaledInt, feeMinor = 0) {
    const acc = this.store.getAccount(accountId);
    if (!acc) throw err('not_found', `account not found: ${accountId}`);
    const fromCur = String(fromCurRaw).toUpperCase();
    const toCur = String(toCurRaw).toUpperCase();
    if (!Number.isSafeInteger(amountMinor) || amountMinor <= 0) throw err('money.invalid_amount', 'amountMinor must be positive safe integer');
    if (!Number.isSafeInteger(rateScaledInt) || rateScaledInt <= 0) throw err('validation.invalid', 'rateScaledInt must be positive safe integer');
    if (!Number.isSafeInteger(feeMinor) || feeMinor < 0) throw err('money.invalid_amount', 'feeMinor must be non-negative safe integer');

    const avail = acc.balancesMinor[fromCur] || 0;
    const sourceDebitMinor = amountMinor + feeMinor;
    if (!Number.isSafeInteger(sourceDebitMinor)) {
      throw err('money.invalid_amount', 'amountMinor plus feeMinor exceeds safe integer range');
    }
    if (avail < sourceDebitMinor) {
      throw err('limit.exceeded', `insufficient ${fromCur} balance for conversion`);
    }
    const convertedMinorBigInt = (BigInt(amountMinor) * BigInt(rateScaledInt)) / 10000n;
    if (convertedMinorBigInt > BigInt(Number.MAX_SAFE_INTEGER)) {
      throw err('money.invalid_amount', 'converted amount exceeds safe integer range');
    }
    const convertedMinor = Number(convertedMinorBigInt);
    const targetBalanceMinor = acc.balancesMinor[toCur] || 0;
    const nextTargetBalanceMinor = targetBalanceMinor + convertedMinor;
    if (!Number.isSafeInteger(targetBalanceMinor) || targetBalanceMinor < 0 ||
        !Number.isSafeInteger(nextTargetBalanceMinor)) {
      throw err('money.invalid_amount', 'converted balance exceeds safe integer range');
    }

    acc.balancesMinor[fromCur] -= sourceDebitMinor;
    acc.balancesMinor[toCur] = nextTargetBalanceMinor;
    if (feeMinor > 0) acc.feesPaidMinor[fromCur] = (acc.feesPaidMinor[fromCur] || 0) + feeMinor;

    this.store.upsertAccount(acc);
    this.store.appendAudit({ kind: 'fx_conversion', accountId, fromCur, toCur, amountMinor, convertedMinor, feeMinor });
    return { account: acc, convertedMinor, feeMinor };
  }

  getStatements(accountId) {
    return this.store.listStatements(accountId);
  }
}

module.exports = { GlobalAccountManager };

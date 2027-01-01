'use strict';

const { err } = require('../../../kernel/errors');

const CURRENCY_SCALES = Object.freeze({
  USD: 2,
  EUR: 2,
  UAH: 2,
  GBP: 2,
});

function assertValidCurrency(currency, supported = Object.keys(CURRENCY_SCALES)) {
  if (typeof currency !== 'string' || !/^[A-Z]{3}$/.test(currency)) {
    throw err('money.invalid_currency', `invalid currency code: ${currency}`);
  }
  if (!supported.includes(currency)) {
    throw err('money.unsupported_currency', `unsupported currency: ${currency}`);
  }
  return currency;
}

function createMoney(amountMinor, currency, options = {}) {
  const maxAmount = Number.isSafeInteger(options.maxAmountMinor) ? options.maxAmountMinor : 1_000_000_000_00;
  const allowZero = options.allowZero !== false;
  const allowNegative = options.allowNegative === true;
  const cur = assertValidCurrency(currency, options.supportedCurrencies);
  const expectedScale = CURRENCY_SCALES[cur] ?? 2;
  const scale = options.scale !== undefined ? options.scale : expectedScale;

  if (!Number.isInteger(scale) || scale !== expectedScale) {
    throw err('money.invalid_scale', `invalid scale ${scale} for ${cur} (expected ${expectedScale})`);
  }
  if (typeof amountMinor !== 'number' || !Number.isSafeInteger(amountMinor)) {
    throw err('money.invalid_amount', 'amountMinor must be a safe integer (no floats, NaN, Infinity, or strings)');
  }
  if (!allowNegative && amountMinor < 0) {
    throw err('money.negative_amount', 'negative money amount is not allowed');
  }
  if (!allowZero && amountMinor === 0) {
    throw err('money.zero_amount', 'amountMinor must be non-zero');
  }
  if (Math.abs(amountMinor) > maxAmount) {
    throw err('money.overflow', `amountMinor ${amountMinor} exceeds configured max ${maxAmount}`);
  }

  return Object.freeze({
    amountMinor,
    currency: cur,
    scale,
  });
}

function normalizeMoneyInput(input, options = {}) {
  if (!input || typeof input !== 'object') {
    throw err('money.invalid_format', 'money value must be an object { amountMinor, currency, scale }');
  }
  return createMoney(input.amountMinor, input.currency, {
    ...options,
    scale: input.scale,
  });
}

function assertSameCurrency(a, b) {
  if (!a || !b || a.currency !== b.currency || a.scale !== b.scale) {
    throw err('money.currency_mismatch', `cannot mix currencies ${a && a.currency} and ${b && b.currency}`);
  }
}

function addMoney(a, b, maxAmountMinor = 1_000_000_000_00) {
  assertSameCurrency(a, b);
  const sum = a.amountMinor + b.amountMinor;
  if (!Number.isSafeInteger(sum) || Math.abs(sum) > maxAmountMinor) {
    throw err('money.overflow', 'money addition overflow');
  }
  return Object.freeze({ amountMinor: sum, currency: a.currency, scale: a.scale });
}

function subtractMoney(a, b, options = {}) {
  assertSameCurrency(a, b);
  const diff = a.amountMinor - b.amountMinor;
  if (!Number.isSafeInteger(diff)) {
    throw err('money.overflow', 'money subtraction overflow');
  }
  if (!options.allowNegative && diff < 0) {
    throw err('money.negative_result', 'subtraction would result in negative balance');
  }
  return Object.freeze({ amountMinor: diff, currency: a.currency, scale: a.scale });
}

module.exports = {
  CURRENCY_SCALES,
  assertValidCurrency,
  createMoney,
  normalizeMoneyInput,
  assertSameCurrency,
  addMoney,
  subtractMoney,
};

'use strict';

const { err } = require('../../../../kernel/errors');
const { ASSET_CLASSES } = require('../../financial-gateway/contracts/financialSchema');

const ACCOUNT_TYPES = Object.freeze(['personal', 'business', 'corporate']);
const CARD_TYPES = Object.freeze(['virtual', 'physical']);
const CARD_STATUSES = Object.freeze(['pending_compliance', 'active', 'frozen', 'cancelled']);
const PAYMENT_RAILS = Object.freeze([
  'card_payment',
  'bank_transfer',
  'sepa',
  'swift',
  'local_bank',
  'international_payout',
  'merchant_payment',
  'marketplace_payout',
  'recurring_payment',
  'refund',
]);
const COMPLIANCE_STATUSES = Object.freeze(['pending', 'verified', 'restricted', 'rejected']);

const FORBIDDEN_PCI_FIELDS = Object.freeze(['pan', 'cardNumber', 'fullPan', 'cvv', 'cvc', 'pin']);

function assertNoPciSensitiveData(obj) {
  if (!obj || typeof obj !== 'object') return;
  for (const [k, v] of Object.entries(obj)) {
    if (FORBIDDEN_PCI_FIELDS.includes(k) && v !== undefined && v !== null) {
      throw err('security.pci_violation', `storing raw PCI field "${k}" is strictly forbidden; use partner tokenization`);
    }
    if (v && typeof v === 'object') assertNoPciSensitiveData(v);
  }
}

function validateGlobalAccount(acc) {
  if (!acc || typeof acc !== 'object') throw err('schema.invalid', 'account must be an object');
  if (typeof acc.accountId !== 'string' || !acc.accountId.trim()) throw err('schema.invalid', 'accountId required');
  if (!ACCOUNT_TYPES.includes(acc.accountType)) throw err('schema.invalid', `invalid accountType: ${acc.accountType}`);
  if (!ASSET_CLASSES.includes(acc.assetClass)) throw err('schema.invalid', `invalid assetClass: ${acc.assetClass}`);
  if (acc.assetClass === 'SIMULATED_ASSET' && acc.isRealBankDeposit === true) {
    throw err('policy.forbidden', 'internal Galaxy balance cannot be represented as a real bank deposit');
  }
  return acc;
}

function validateTokenizedCard(card) {
  assertNoPciSensitiveData(card);
  if (!card || typeof card !== 'object') throw err('schema.invalid', 'card must be an object');
  for (const f of ['cardId', 'accountId', 'partnerId', 'cardToken', 'last4']) {
    if (typeof card[f] !== 'string' || !card[f].trim()) throw err('schema.invalid', `card.${f} is required`);
  }
  if (!CARD_TYPES.includes(card.cardType)) throw err('schema.invalid', `invalid cardType: ${card.cardType}`);
  if (!CARD_STATUSES.includes(card.status)) throw err('schema.invalid', `invalid card status: ${card.status}`);
  return card;
}

module.exports = {
  ACCOUNT_TYPES,
  CARD_TYPES,
  CARD_STATUSES,
  PAYMENT_RAILS,
  COMPLIANCE_STATUSES,
  assertNoPciSensitiveData,
  validateGlobalAccount,
  validateTokenizedCard,
};

'use strict';

const crypto = require('crypto');
const { err } = require('../../../../kernel/errors');
const { CARD_TYPES, assertNoPciSensitiveData, validateTokenizedCard } = require('../contracts/platformSchema');

const CARD_PROGRAM_PARTNERS = Object.freeze({
  stripe_issuing: { partnerId: 'stripe_issuing', networks: ['visa', 'mastercard'], docsUrl: 'https://stripe.com/docs/issuing', liveAvailable: false },
  adyen_issuing: { partnerId: 'adyen_issuing', networks: ['visa', 'mastercard'], docsUrl: 'https://docs.adyen.com/issuing', liveAvailable: false },
  wise_cards: { partnerId: 'wise_cards', networks: ['visa', 'mastercard'], docsUrl: 'https://docs.wise.com/api-docs/', liveAvailable: false },
  payoneer_cards: { partnerId: 'payoneer_cards', networks: ['mastercard'], docsUrl: 'https://developer.payoneer.com/', liveAvailable: false },
  mock_card_issuer: { partnerId: 'mock_card_issuer', networks: ['visa', 'mastercard'], docsUrl: 'local://mock-card-issuer', liveAvailable: true },
});

class CardInfrastructure {
  constructor({ config, store, complianceEngine }) {
    this.config = config;
    this.store = store;
    this.complianceEngine = complianceEngine;
  }

  issueCard(input = {}) {
    assertNoPciSensitiveData(input);
    const account = this.store.getAccount(input.accountId);
    if (!account) throw err('not_found', `account not found: ${input.accountId}`);

    // Legal & geographic compliance gate before issuing any card
    if (this.config.restrictedJurisdictions.includes(account.countryCode)) {
      throw err('compliance.jurisdiction_blocked', `card issuing prohibited in restricted jurisdiction ${account.countryCode}`);
    }
    this.complianceEngine.assertSubjectVerified(account.ownerId);

    const existing = this.store.listCards(account.accountId);
    if (existing.length >= this.config.maxCardsPerAccount) {
      throw err('limit.exceeded', 'maxCardsPerAccount limit reached');
    }

    const partnerId = input.partnerId || 'mock_card_issuer';
    const partner = CARD_PROGRAM_PARTNERS[partnerId];
    if (!partner) throw err('not_found', `unknown card issuing partner: ${partnerId}`);
    if (partnerId !== 'mock_card_issuer' && !this.config.cardIssuingLiveEnabled) {
      throw err('policy.forbidden', `live card issuing via ${partnerId} requires registered partner program & cardIssuingLiveEnabled=true`);
    }

    const cardType = CARD_TYPES.includes(input.cardType) ? input.cardType : 'virtual';
    const cardId = `card_${crypto.createHash('sha256').update(`${account.accountId}:${partnerId}:${Date.now()}:${existing.length}`).digest('hex').slice(0, 10)}`;
    const cardToken = `tok_pci_${crypto.createHash('sha256').update(cardId).digest('hex').slice(0, 16)}`;

    const card = validateTokenizedCard({
      cardId,
      accountId: account.accountId,
      partnerId,
      network: partner.networks[0],
      cardType,
      cardToken,
      last4: String(1000 + (existing.length % 8999)),
      currency: String(input.currency || this.config.defaultCurrency).toUpperCase(),
      spendLimitMinor: Number.isSafeInteger(input.spendLimitMinor) ? input.spendLimitMinor : 50000,
      spentMinor: 0,
      threeDsEnabled: true,
      walletProvisioning: {
        applePaySupported: Boolean(input.applePaySupported),
        googlePaySupported: Boolean(input.googlePaySupported),
      },
      status: 'active',
      createdAt: new Date().toISOString(),
    });

    this.store.upsertCard(card);
    this.store.appendAudit({ kind: 'card_issued', cardId, partnerId, cardType });
    return card;
  }

  setCardStatus(cardId, nextStatus) {
    const card = this.store.getCard(cardId);
    if (!card) throw err('not_found', `card not found: ${cardId}`);
    if (!['active', 'frozen', 'cancelled'].includes(nextStatus)) throw err('schema.invalid', `invalid card status: ${nextStatus}`);
    card.status = nextStatus;
    this.store.upsertCard(card);
    return card;
  }

  processCardTransaction(cardId, input = {}) {
    assertNoPciSensitiveData(input);
    const card = this.store.getCard(cardId);
    if (!card) throw err('not_found', `card not found: ${cardId}`);
    if (card.status !== 'active') throw err('conflict.invalid_state', `card ${cardId} is ${card.status}`);

    const kind = ['authorization', 'refund', 'chargeback'].includes(input.kind) ? input.kind : 'authorization';
    if (!Number.isSafeInteger(input.amountMinor) || input.amountMinor <= 0) {
      throw err('money.invalid_amount', 'amountMinor must be positive safe integer');
    }
    if (kind === 'authorization' && (card.spentMinor + input.amountMinor) > card.spendLimitMinor) {
      throw err('limit.exceeded', 'card spend limit exceeded');
    }
    if (kind === 'authorization' && input.threeDsRequired && input.threeDsPassed !== true) {
      throw err('security.3ds_failed', '3-D Secure verification failed');
    }

    if (kind === 'authorization') card.spentMinor += input.amountMinor;
    else if (kind === 'refund') card.spentMinor = Math.max(0, card.spentMinor - input.amountMinor);
    this.store.upsertCard(card);

    const tx = {
      cardTxId: `ctx_${crypto.createHash('sha256').update(`${cardId}:${kind}:${Date.now()}`).digest('hex').slice(0, 10)}`,
      cardId,
      kind,
      amountMinor: input.amountMinor,
      currency: card.currency,
      status: 'confirmed',
      timestamp: new Date().toISOString(),
    };
    this.store.appendCardTx(tx);
    return tx;
  }
}

module.exports = { CardInfrastructure, CARD_PROGRAM_PARTNERS };

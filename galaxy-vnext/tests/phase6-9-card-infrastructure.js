'use strict';

const path = require('path');
const { assert, mkTmp, rmrf, test } = require('./harness');
const { createGlobalFinancialPlatform } = require('../economy/real-economy/global-platform');

async function run() {
  const results = [];
  results.push(await test('Card Infrastructure: tokenized issuing, compliance gate, freeze, 3DS, refunds & no raw PAN/CVV', async () => {
    const dir = mkTmp();
    try {
      const gp = createGlobalFinancialPlatform({ dataDir: path.join(dir, 'gp') });
      const acc = gp.createGlobalAccount({ ownerId: 'u_card_1', ownerName: 'Card User', accountType: 'personal', countryCode: 'UA' });

      // Must pass KYC compliance before card issuing
      assert.throws(() => gp.issueCard({ accountId: acc.accountId }), /not compliance-verified/);
      gp.screenComplianceEntity({ subjectId: 'u_card_1', entityKind: 'individual', countryCode: 'UA', sourceOfFunds: 'salary' });

      // Forbid raw PAN/CVV fields
      assert.throws(() => gp.issueCard({ accountId: acc.accountId, pan: '4111111111111111', cvv: '123' }), /PCI/);
      assert.throws(() => gp.issueCard({ accountId: acc.accountId, partnerId: 'stripe_issuing' }), /cardIssuingLiveEnabled/);

      const card = gp.issueCard({ accountId: acc.accountId, cardType: 'virtual', spendLimitMinor: 20000, applePaySupported: true, googlePaySupported: true });
      assert.strictEqual(card.status, 'active');
      assert.ok(card.cardToken.startsWith('tok_pci_'));

      // 3DS & spend limit & refund & freeze
      assert.throws(() => gp.processCardTransaction(card.cardId, { kind: 'authorization', amountMinor: 5000, threeDsRequired: true, threeDsPassed: false }), /3-D Secure/);
      gp.processCardTransaction(card.cardId, { kind: 'authorization', amountMinor: 12000, threeDsRequired: true, threeDsPassed: true });
      assert.throws(() => gp.processCardTransaction(card.cardId, { kind: 'authorization', amountMinor: 10000 }), /spend limit exceeded/);
      gp.processCardTransaction(card.cardId, { kind: 'refund', amountMinor: 2000 });
      assert.strictEqual(gp.listCards(acc.accountId)[0].spentMinor, 10000);

      gp.setCardStatus(card.cardId, 'frozen');
      assert.throws(() => gp.processCardTransaction(card.cardId, { kind: 'authorization', amountMinor: 100 }), /frozen/);
    } finally { rmrf(dir); }
  }));

  const passed = results.filter(r => r && r.ok).length;
  console.log(`\nPhase 6.9 Card Infrastructure Tests: ${passed}/${results.length} passed`);
  if (passed !== results.length) process.exit(1);
}

run().catch(e => { console.error(e); process.exit(1); });

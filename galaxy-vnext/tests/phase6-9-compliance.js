'use strict';

const path = require('path');
const { assert, mkTmp, rmrf, test } = require('./harness');
const { createGlobalFinancialPlatform } = require('../economy/real-economy/global-platform');

async function run() {
  const results = [];
  results.push(await test('Compliance: KYC/KYB, sanctions/jurisdiction blocking, PII minimization & tx monitoring', async () => {
    const dir = mkTmp();
    try {
      const gp = createGlobalFinancialPlatform({ dataDir: path.join(dir, 'gp') });
      assert.throws(() => gp.screenComplianceEntity({ subjectId: 'u1', entityKind: 'individual', countryCode: 'UA', passportImage: 'base64' }), /PII|raw identity/i);

      const rej = gp.screenComplianceEntity({ subjectId: 'u_sanctioned', entityKind: 'individual', countryCode: 'KP' });
      assert.strictEqual(rej.status, 'rejected');

      const rest = gp.screenComplianceEntity({ subjectId: 'biz_1', entityKind: 'business', countryCode: 'DE', beneficialOwnersVerified: false });
      assert.strictEqual(rest.status, 'restricted');

      const ok = gp.screenComplianceEntity({ subjectId: 'u_ok', entityKind: 'individual', countryCode: 'UA', sourceOfFunds: 'business_revenue' });
      assert.strictEqual(ok.status, 'verified');
    } finally { rmrf(dir); }
  }));

  const passed = results.filter(r => r && r.ok).length;
  console.log(`\nPhase 6.9 Compliance Tests: ${passed}/${results.length} passed`);
  if (passed !== results.length) process.exit(1);
}

run().catch(e => { console.error(e); process.exit(1); });

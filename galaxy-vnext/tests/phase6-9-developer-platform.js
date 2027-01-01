'use strict';

const fs = require('fs');
const path = require('path');
const { assert, mkTmp, rmrf, test } = require('./harness');
const { createGlobalFinancialPlatform } = require('../economy/real-economy/global-platform');

async function run() {
  const results = [];
  results.push(await test('Developer Platform: API v1, scoped keys, hashed storage, usage limits & auth', async () => {
    const dir = mkTmp();
    try {
      const gp = createGlobalFinancialPlatform({ dataDir: path.join(dir, 'gp') });
      const reg = gp.registerDeveloperClient({ name: 'MerchantApp', scopes: ['payment_intents:write'], usageLimit: 2 });
      assert.ok(reg.oneTimeApiKey.startsWith('gxp_'));

      // Verify raw API key is NOT stored on disk
      const devFile = fs.readFileSync(path.join(dir, 'gp', 'developer-clients.json'), 'utf8');
      assert.strictEqual(devFile.includes(reg.oneTimeApiKey), false);

      assert.throws(() => gp.authorizeDeveloperCall(reg.client.clientId, 'wrong_key', 'payment_intents:write'), /invalid API key/);
      assert.throws(() => gp.authorizeDeveloperCall(reg.client.clientId, reg.oneTimeApiKey, 'payouts:write'), /missing required scope/);

      assert.strictEqual(gp.authorizeDeveloperCall(reg.client.clientId, reg.oneTimeApiKey, 'payment_intents:write').authorized, true);
      assert.strictEqual(gp.authorizeDeveloperCall(reg.client.clientId, reg.oneTimeApiKey, 'payment_intents:write').authorized, true);
      assert.throws(() => gp.authorizeDeveloperCall(reg.client.clientId, reg.oneTimeApiKey, 'payment_intents:write'), /usage limit/);
    } finally { rmrf(dir); }
  }));

  const passed = results.filter(r => r && r.ok).length;
  console.log(`\nPhase 6.9 Developer Platform Tests: ${passed}/${results.length} passed`);
  if (passed !== results.length) process.exit(1);
}

run().catch(e => { console.error(e); process.exit(1); });

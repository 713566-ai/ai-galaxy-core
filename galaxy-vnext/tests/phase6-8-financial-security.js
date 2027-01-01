'use strict';

const fs = require('fs');
const path = require('path');
const { assert, mkTmp, rmrf, test } = require('./harness');
const { createFinancialAutonomy } = require('../economy/real-economy/financial-autonomy');
const {
  createUnifiedFinancialGateway,
  createMockBankAdapter,
  redactSecrets,
  FINANCIAL_AGENT_ROLES,
} = require('../economy/real-economy/financial-gateway');

async function run() {
  const results = [];

  results.push(await test('Financial Security: secret redaction, permission guard, agent restrictions & storage errors', async () => {
    const dir = mkTmp();
    try {
      const fa = createFinancialAutonomy({ dataDir: path.join(dir, 'fa') });
      const mockBank = createMockBankAdapter();
      const gw = createUnifiedFinancialGateway({ dataDir: path.join(dir, 'gw') }, { financialAutonomy: fa, providers: [mockBank] });

      // CredentialManager forbids seed/private keys & blocks AI agents from reading credentials
      assert.throws(() => gw.credentials.setCredential('eth', 'seedPhrase', 'word1 word2'), /forbidden/);
      gw.credentials.setCredential('monobank', 'apiToken', 'secret_tok_123');
      assert.throws(() => gw.credentials.getCredentialForProvider('monobank', 'apiToken', 'ai_agent'), /cannot access/);

      // Redaction strips secrets from audit & objects
      const redacted = redactSecrets({ apiToken: 'abc', nested: { password: '123', safe: 'ok' } });
      assert.strictEqual(redacted.apiToken, '[REDACTED]');
      assert.strictEqual(redacted.nested.password, '[REDACTED]');
      assert.strictEqual(redacted.nested.safe, 'ok');

      // Real transfer blocked for autonomous agents & without owner confirmation
      await assert.rejects(() => gw.prepareOperation(
        { idempotencyKey: 'sec_op_1', providerId: 'mock_bank_sandbox', currency: 'USD', amountMinor: 1000 },
        { isAutonomousAgent: true, executeRealTransfer: true }
      ), /cannot sign or execute/);

      // Financial AI Agents cover all 8 roles & cannot execute real transfers
      assert.strictEqual(FINANCIAL_AGENT_ROLES.length, 8);
      for (const role of FINANCIAL_AGENT_ROLES) {
        const res = gw.runFinancialAgent(role);
        assert.strictEqual(res.ok, true);
        assert.strictEqual(res.canExecuteRealMoney, false);
        assert.throws(() => gw.runFinancialAgent(role, { attemptRealTransfer: true }), /cannot transfer real money/);
      }

      // Storage write failure handled cleanly
      const badFs = {
        existsSync: () => false,
        mkdirSync: () => {},
        writeFileSync: () => { throw new Error('ENOSPC'); },
        renameSync: () => {},
        unlinkSync: () => {},
      };
      const gwErr = createUnifiedFinancialGateway({ dataDir: path.join(dir, 'gw_err') }, { fsAdapter: badFs, providers: [mockBank] });
      await assert.rejects(() => gwErr.prepareOperation({ idempotencyKey: 'fail1', providerId: 'mock_bank_sandbox', currency: 'USD', amountMinor: 100 }), /failed to persist/);

      // Ensure audit log on disk has no raw secrets
      const auditPath = path.join(dir, 'gw', 'audit-log.json');
      if (fs.existsSync(auditPath)) {
        assert.strictEqual(fs.readFileSync(auditPath, 'utf8').includes('secret_tok_123'), false);
      }
    } finally { rmrf(dir); }
  }));

  const passed = results.filter(r => r && r.ok).length;
  console.log(`\nPhase 6.8 Financial Security Tests: ${passed}/${results.length} passed`);
  if (passed !== results.length) process.exit(1);
}

run().catch(e => { console.error(e); process.exit(1); });

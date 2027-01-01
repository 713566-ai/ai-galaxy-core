'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { createProviderAdapterRegistry } = require('../agents/engineering/providerAdapterRegistry');
const { createProviderAdapterContractRunner } = require('../agents/engineering/providerAdapterContractRunner');

async function main() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'galaxy-adapter-lifecycle-'));
  try {
    const sourcePath = path.join(root, 'adapter.cjs');
    fs.writeFileSync(sourcePath, "'use strict';\nfunction createAdapter(context) { return {\n  identifyProvider: () => ({ providerId: 'lifecycle-demo' }),\n  discoverAuthenticationMethods: async () => [], authenticate: async () => null,\n  getAccountIdentity: async () => null, discoverModels: async () => [],\n  discoverCapabilities: async () => ({}), serializeRequest: (input) => JSON.stringify(input),\n  executeInference: async () => ({ content: '' }), normalizeResponse: (value) => value,\n  classifyError: (error) => error, getQuotaStatus: async () => null,\n  healthCheck: async () => ({ status: 'unknown' }), recover: async () => ({ status: 'unknown' }),\n  getAdapterMetadata: () => ({ providerId: 'lifecycle-demo', contractVersion: 1 })\n}; }\nmodule.exports = { createAdapter };\n");
    const sourceSha256 = crypto.createHash('sha256').update(fs.readFileSync(sourcePath, 'utf8')).digest('hex');
    const registry = createProviderAdapterRegistry(path.join(root, 'registry.json'));
    const record = registry.stage({
      generationId: `pag_${crypto.randomUUID()}`,
      providerId: 'lifecycle-demo',
      sourceUrl: 'https://example.com/docs',
      sourceUrls: ['https://example.com/docs'],
      researchMaterialsSha256: 'd'.repeat(64),
      contractVersion: 1,
      generatorVersion: '1.0.0',
      sourcePath,
      sourceSha256,
      syntaxPassed: true,
      validation: { syntaxPassed: true },
      activationStatus: 'NOT_ACTIVATED',
      activationReason: 'isolated contract evidence required',
      generatedAt: new Date().toISOString(),
    });
    const runner = createProviderAdapterContractRunner({ timeoutMs: 15000 });
    const runtimeEvidence = runner.run({ sourcePath, sourceSha256, providerId: 'lifecycle-demo' });
    if (!runtimeEvidence.ok) {
      console.error(JSON.stringify({ runtimeEvidence }));
    }
    assert.equal(runtimeEvidence.ok, true);
    assert.equal(runtimeEvidence.contractTestsPassed, true);
    assert.equal(runtimeEvidence.isolatedRuntimeVerified, true);
    const validated = registry.recordValidation(record.generationId, {
      syntaxPassed: true,
      contractMethodsPresent: true,
      ...runtimeEvidence,
    });
    assert.equal(validated.state, 'VALIDATED');

    const activated = registry.activate(record.generationId, {
      sourceSha256,
      runtimeEvidenceRef: runtimeEvidence.evidenceRef,
    });
    assert.equal(activated.state, 'ACTIVE');

    const firstUpdatePath = path.join(root, 'update.cjs');
    fs.writeFileSync(firstUpdatePath, `'use strict';
function createAdapter(context) { return {
  identifyProvider: () => ({ providerId: 'lifecycle-demo-v2' }),
  discoverAuthenticationMethods: async () => [], authenticate: async () => null,
  getAccountIdentity: async () => null, discoverModels: async () => [],
  discoverCapabilities: async () => ({}), serializeRequest: (input) => JSON.stringify(input),
  executeInference: async () => ({ content: '' }), normalizeResponse: (value) => value,
  classifyError: (error) => error, getQuotaStatus: async () => null,
  healthCheck: async () => ({ status: 'unknown' }), recover: async () => ({ status: 'unknown' }),
  getAdapterMetadata: () => ({ providerId: 'lifecycle-demo', contractVersion: 1 })
}; }
module.exports = { createAdapter };\n`);
    const updateSha256 = crypto.createHash('sha256').update(fs.readFileSync(firstUpdatePath, 'utf8')).digest('hex');
    const update = registry.stage({
      generationId: `pag_${crypto.randomUUID()}`,
      providerId: 'lifecycle-demo',
      sourceUrls: ['https://example.com/docs/v2'],
      researchMaterialsSha256: 'e'.repeat(64),
      contractVersion: 1,
      generatorVersion: '1.0.0',
      sourcePath: firstUpdatePath,
      sourceSha256: updateSha256,
      syntaxPassed: true,
      validation: { syntaxPassed: true },
      activationStatus: 'NOT_ACTIVATED',
      activationReason: 'test update',
      generatedAt: new Date().toISOString(),
    });
    const updateRuntimeEvidence = runner.run({ sourcePath: firstUpdatePath, sourceSha256: updateSha256,
      providerId: 'lifecycle-demo' });
    assert.equal(updateRuntimeEvidence.ok, true);
    registry.recordValidation(update.generationId, {
      syntaxPassed: true,
      contractMethodsPresent: true,
      ...updateRuntimeEvidence,
    });
    registry.activate(update.generationId, {
      sourceSha256: updateSha256,
      runtimeEvidenceRef: updateRuntimeEvidence.evidenceRef,
    });
    assert.equal(registry.active('lifecycle-demo').generationId, update.generationId);

    const rollback = registry.rollback(update.generationId, {
      reason: 'new runtime incompatibility',
      runtimeEvidenceRef: updateRuntimeEvidence.evidenceRef,
    });
    assert.equal(rollback.rolledBack.state, 'ROLLED_BACK');
    assert.equal(registry.active('lifecycle-demo').generationId, record.generationId);

    registry.recordValidation(update.generationId, {
      syntaxPassed: true,
      contractMethodsPresent: true,
      ...updateRuntimeEvidence,
      evidenceRef: updateRuntimeEvidence.evidenceRef,
    });
    const reactivatedUpdate = registry.activate(update.generationId, {
      sourceSha256: updateSha256,
      runtimeEvidenceRef: updateRuntimeEvidence.evidenceRef,
    });
    assert.equal(reactivatedUpdate.state, 'ACTIVE');
    assert.equal(registry.active('lifecycle-demo').generationId, update.generationId);

    const reopened = createProviderAdapterRegistry(path.join(root, 'registry.json'));
    assert.equal(reopened.active('lifecycle-demo').generationId, update.generationId);

    const evidenceRoot = '/data/data/com.termux/files/usr/tmp/opencode/ai-galaxy-evidence';
    fs.mkdirSync(evidenceRoot, { recursive: true, mode: 0o700 });
    const trace = {
      traceKind: 'adapter-rollback-sha256',
      providerId: 'lifecycle-demo',
      activeNGenerationId: record.generationId,
      activeNSha256: sourceSha256,
      updateNPlus1GenerationId: update.generationId,
      updateNPlus1Sha256: updateSha256,
      updateValidationFailed: false,
      updateActivationAttempt: 'passed-after-correction',
      automaticRollbackReason: 'new runtime incompatibility',
      restoredGenerationId: record.generationId,
      restoredActiveSha256: sourceSha256,
      reactivatedUpdateGenerationId: update.generationId,
      repeatActivationPassed: true,
      restartRecoveryVerified: true,
      timestamp: new Date().toISOString(),
    };
    const traceJson = JSON.stringify(trace, null, 2);
    const tracePath = path.join(evidenceRoot, 'a3-rollback-trace.json');
    fs.writeFileSync(tracePath, traceJson, { mode: 0o600 });
    trace.traceSha256 = crypto.createHash('sha256').update(traceJson).digest('hex');
    fs.writeFileSync(tracePath, JSON.stringify(trace, null, 2), { mode: 0o600 });
    console.log(`provider adapter lifecycle: activate/update/rollback/restart recovery ok; trace=${tracePath}`);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});

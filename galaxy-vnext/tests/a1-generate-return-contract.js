'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { createProviderAdapterRegistry } = require('../agents/engineering/providerAdapterRegistry');
const { createProviderAdapterLifecycle } = require('../agents/engineering/providerAdapterLifecycle');
const { createProviderAdapterContractRunner } = require('../agents/engineering/providerAdapterContractRunner');

const validSource = `'use strict';
function createAdapter() { return {
  identifyProvider: () => ({providerId:'return-contract'}),
  discoverAuthenticationMethods: async () => [],
  authenticate: async () => ({authenticated:false}),
  getAccountIdentity: async () => null,
  discoverModels: async () => [],
  discoverCapabilities: async () => ({}),
  serializeRequest: value => JSON.stringify(value),
  executeInference: async () => ({content:''}),
  normalizeResponse: value => value,
  classifyError: error => error && error.code || 'unknown',
  getQuotaStatus: async () => ({status:'unknown'}),
  healthCheck: async () => ({status:'unknown'}),
  recover: async () => ({status:'unchanged'}),
  getAdapterMetadata: () => ({providerId:'return-contract',contractVersion:1})
}; }
module.exports={createAdapter};
`;

function record(root, providerId, sourcePath, sourceSha256) {
  return {
    generationId: `pag_${crypto.randomUUID()}`,
    providerId,
    sourceUrls: ['https://example.com/provider-docs'],
    researchMaterialsSha256: 'b'.repeat(64),
    contractVersion: 1,
    generatorVersion: '1.0.0',
    sourcePath,
    sourceSha256,
    syntaxPassed: true,
    validation: { syntaxPassed: true },
    activationStatus: 'NOT_ACTIVATED',
    generatedAt: new Date().toISOString(),
  };
}

async function main() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'galaxy-a1-return-contract-'));
  try {
    const stateRoot = path.join(root, 'state');
    const sourcePath = path.join(stateRoot, 'generated', 'return-contract.cjs');
    fs.mkdirSync(path.dirname(sourcePath), { recursive: true, mode: 0o700 });
    fs.writeFileSync(sourcePath, validSource, { mode: 0o600 });
    const sourceSha256 = crypto.createHash('sha256').update(validSource).digest('hex');
    const registry = createProviderAdapterRegistry(path.join(stateRoot, 'registry.json'));
    const lifecycle = createProviderAdapterLifecycle({
      generator: {
        async generate() {
          return record(stateRoot, 'return-contract', sourcePath, sourceSha256);
        },
      },
      registry,
      contractRunner: createProviderAdapterContractRunner({ timeoutMs: 10000 }),
    });

    const result = await lifecycle.generate({});
    assert.deepEqual(Object.keys(result), [
      'generation',
      'validation',
      'sourcePath',
      'sourceSha256',
      'registryState',
      'activationEligible',
    ]);
    assert.equal(result.sourcePath, sourcePath);
    assert.equal(result.sourceSha256, sourceSha256);
    assert.equal(result.registryState, 'VALIDATED');
    assert.equal(result.activationEligible, true);
    assert.match(result.generation.generationId, /^pag_[0-9a-f-]{36}$/);
    assert.equal(result.generation.sourceSha256, sourceSha256);
    assert.equal(result.generation.state, 'VALIDATED');
    assert.equal(result.validation.sourceSha256, sourceSha256);
    assert.equal(result.validation.contractTestsPassed, true);
    assert.equal(result.validation.isolatedRuntimeVerified, true);
    assert.match(result.validation.evidenceRef, /^node-permission-contract:[a-f0-9]{16}$/);
    assert.equal(registry.get(result.generation.generationId).state, 'VALIDATED');

    const badRegistry = createProviderAdapterRegistry(path.join(stateRoot, 'bad-registry.json'));
    const badLifecycle = createProviderAdapterLifecycle({
      generator: {
        async generate() {
          const badPath = path.join(stateRoot, 'generated', 'bad-digest.cjs');
          fs.writeFileSync(badPath, validSource, { mode: 0o600 });
          return record(stateRoot, 'return-contract', badPath, '0'.repeat(64));
        },
      },
      registry: badRegistry,
      contractRunner: createProviderAdapterContractRunner({ timeoutMs: 10000 }),
    });
    await assert.rejects(() => badLifecycle.generate({}), (error) =>
      error.code === 'provider.adapter_source_digest_mismatch');
    assert.equal(badRegistry.status().generationCount, 0,
      'digest failure must occur before registry staging');

    console.log('A1 generate() return contract: wrapper fields, validated record, and pre-stage digest failure ok');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});

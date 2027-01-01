'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { createProviderRouter } = require('../agents/engineering/providerRouter');
const { createProviderAdapterGenerator } = require('../agents/engineering/providerAdapterGenerator');
const { createProviderAdapterRegistry } = require('../agents/engineering/providerAdapterRegistry');
const { createProviderAdapterLifecycle } = require('../agents/engineering/providerAdapterLifecycle');
const { createProviderAdapterContractRunner } = require('../agents/engineering/providerAdapterContractRunner');

const generatedSource = `'use strict';
function createAdapter() { return {
  identifyProvider: () => ({providerId:'a1-test'}),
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
  getAdapterMetadata: () => ({providerId:'a1-test',contractVersion:1})
}; }
module.exports={createAdapter};
`;

async function main() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'galaxy-a1-persist-order-'));
  try {
    const events = [];
    const stateRoot = path.join(root, 'persistent-state');
    const router = createProviderRouter({ timeoutMs: 1000 });
    router.register({
      id: 'a1-fixture-model',
      async discover() { return [{ id: 'fixture', capabilities: ['completion'] }]; },
      async execute() {
        events.push('generation');
        return { content: generatedSource };
      },
    });
    await router.discover();
    const generator = createProviderAdapterGenerator({
      providerRouter: router,
      outputRoot: path.join(stateRoot, 'generated-provider-adapters'),
    });
    const durableRegistry = createProviderAdapterRegistry(
      path.join(stateRoot, 'provider-adapter-registry.json'),
    );
    const registry = Object.freeze({
      stage(record) {
        events.push('stage');
        return durableRegistry.stage(record);
      },
      recordValidation(generationId, validation) {
        events.push('recordValidation');
        return durableRegistry.recordValidation(generationId, validation);
      },
      get: (...args) => durableRegistry.get(...args),
      activate: (...args) => durableRegistry.activate(...args),
      rollback: (...args) => durableRegistry.rollback(...args),
    });
    const contractRunner = createProviderAdapterContractRunner({ timeoutMs: 10000 });
    const lifecycle = createProviderAdapterLifecycle({
      generator,
      registry,
      contractRunner: {
        run(input) {
          events.push('validation');
          assert.equal(fs.existsSync(input.sourcePath), true,
            'source must be durably present before contract validation starts');
          assert.equal(
            crypto.createHash('sha256').update(fs.readFileSync(input.sourcePath)).digest('hex'),
            input.sourceSha256,
          );
          return contractRunner.run(input);
        },
      },
    });

    const result = await lifecycle.generateAndValidate({
      providerId: 'a1-test',
      materials: [{
        url: 'https://example.com/provider-api',
        kind: 'documentation',
        content: 'Synthetic fixture contract; no live provider call or credentials.',
      }],
    });
    assert.deepEqual(events, ['generation', 'validation', 'stage', 'recordValidation']);
    assert.equal(result.registryState, 'VALIDATED');
    assert.equal(result.activationEligible, true);
    assert.equal(fs.existsSync(result.sourcePath), true);
    assert.equal(path.relative(stateRoot, result.sourcePath).startsWith('..'), false);
    assert.equal(
      crypto.createHash('sha256').update(fs.readFileSync(result.sourcePath)).digest('hex'),
      result.sourceSha256,
    );

    events.push('activation');
    const activated = lifecycle.activate(result.generation.generationId, {
      sourceSha256: result.sourceSha256,
      runtimeEvidenceRef: result.validation.evidenceRef,
    });
    assert.equal(activated.state, 'ACTIVE');
    assert.deepEqual(events, ['generation', 'validation', 'stage', 'recordValidation', 'activation']);

    const reopened = createProviderAdapterRegistry(
      path.join(stateRoot, 'provider-adapter-registry.json'),
    );
    assert.equal(reopened.get(result.generation.generationId).state, 'ACTIVE');
    assert.equal(fs.existsSync(result.sourcePath), true,
      'source must remain present through validation, staging, activation, and registry reopen');
    console.log('A1 persistence/order regression: synthetic fixture generation -> source persisted -> validation -> staging -> activation -> reopen passed');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});

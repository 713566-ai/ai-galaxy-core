'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { createProviderRouter } = require('../agents/engineering/providerRouter');
const { createProviderAdapterGenerator, sha256 } = require('../agents/engineering/providerAdapterGenerator');
const { createProviderAdapterRegistry } = require('../agents/engineering/providerAdapterRegistry');
const { createProviderAdapterLifecycle } = require('../agents/engineering/providerAdapterLifecycle');
const { validateProviderAdapterSource } = require('../agents/engineering/providerAdapterValidator');

async function main() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'galaxy-adapter-generator-'));
  try {
    const generatedSource = `'use strict';
'use strict';
const contractMethods = ['identifyProvider','discoverAuthenticationMethods','authenticate','getAccountIdentity','discoverModels','discoverCapabilities','serializeRequest','executeInference','normalizeResponse','classifyError','getQuotaStatus','healthCheck','recover','getAdapterMetadata'];
function createAdapter(context) {
  if (!context || !context.transport) throw new Error('transport required');
  return {
    identifyProvider: () => ({ providerId: 'previously-unseen-example' }),
    discoverAuthenticationMethods: async () => ['api_credential'],
    authenticate: async () => ({ authenticated: false, reason: 'credential unavailable' }),
    getAccountIdentity: async () => null,
    discoverModels: async () => [],
    discoverCapabilities: async () => ({ completion: false }),
    serializeRequest: (input) => JSON.stringify(input),
    executeInference: async () => { throw new Error('no live account binding'); },
    normalizeResponse: (response) => response,
    classifyError: (error) => {
      const status = error && (error.status || error.httpStatus);
      if (status === 401 || status === 403) return 'auth_error';
      if (status === 404) return 'endpoint_not_found';
      if (status === 429) return 'rate_limited';
      if (status >= 500) return 'server_error';
      if (error && error.code === 'TIMEOUT') return 'timeout';
      if (error && error.code === 'MALFORMED_JSON') return 'malformed_json';
      if (error && error.code === 'EMPTY_RESPONSE') return 'empty_response';
      if (error && error.code === 'MISSING_PARAMETER') return 'missing_parameter';
      return 'provider_error';
    },
    getQuotaStatus: async (context) => context && context.status === 429
      ? { status: 'rate_limited' } : { status: 'unknown' },
    healthCheck: async (context) => {
      const status = context && (context.status || context.httpStatus);
      if (status === 429) return { status: 'degraded', reason: 'rate_limited' };
      if (status >= 500) return { status: 'unhealthy', reason: 'server_error' };
      if (context && context.code === 'TIMEOUT') return { status: 'unhealthy', reason: 'timeout' };
      return { status: 'unknown' };
    },
    recover: async () => ({ status: 'unchanged' }),
    getAdapterMetadata: () => ({ providerId: 'previously-unseen-example', contractVersion: 1, generatorVersion: '1.0.0' }),
  };
}
module.exports = { createAdapter, contractMethods };
`;

    const router = createProviderRouter({ timeoutMs: 500 });
    router.register({
      id: 'generator-model',
      async discover() { return [{ id: 'source-model', capabilities: ['completion'] }]; },
      async execute() { return { content: generatedSource }; },
    });
    await router.discover();

    const generator = createProviderAdapterGenerator({
      providerRouter: router,
      outputRoot: path.join(root, 'generated'),
    });
    const generation = await generator.generate({
      providerId: 'previously-unseen-example',
      materials: [{
        url: 'https://example.com/docs/provider-api',
        kind: 'documentation',
        content: 'Official-style research fixture: REST, API credential, /v1/models and /v1/chat/completions.',
      }],
    });

    assert.match(generation.generationId, /^pag_[0-9a-f-]{36}$/);
    assert.equal(generation.providerId, 'previously-unseen-example');
    assert.equal(generation.syntaxPassed, true);
    assert.equal(fs.existsSync(generation.sourcePath), true);
    assert.equal(sha256(fs.readFileSync(generation.sourcePath, 'utf8')), generation.sourceSha256);
    assert.equal(generation.activationStatus, 'NOT_ACTIVATED');

    delete require.cache[require.resolve(generatedSource && generation.sourcePath)];
    const generatedAdapterModule = require(generation.sourcePath);
    const generatedAdapter = generatedAdapterModule.createAdapter({
      transport: { execute: async () => ({}) }, auth: {},
    });
    const scenarios = [
      ['401/403-auth', [{ status: 401 }, { status: 403 }], 'auth_error'],
      ['404', { status: 404 }, 'endpoint_not_found'],
      ['malformed-json', { code: 'MALFORMED_JSON' }, 'malformed_json'],
      ['empty-response', { code: 'EMPTY_RESPONSE' }, 'empty_response'],
      ['timeout', { code: 'TIMEOUT' }, 'timeout'],
      ['429', { status: 429 }, 'rate_limited'],
      ['5xx', { status: 503 }, 'server_error'],
      ['missing-parameter', { code: 'MISSING_PARAMETER' }, 'missing_parameter'],
    ];
    assert.equal(scenarios.length, 8,
      'contract matrix must cover exactly the eight required negative scenarios');
    for (const [name, errorOrErrors, expected] of scenarios) {
      const errors = Array.isArray(errorOrErrors) ? errorOrErrors : [errorOrErrors];
      for (const error of errors) {
        assert.equal(generatedAdapter.classifyError(error), expected, `${name} classification`);
        assert.notEqual(generatedAdapter.classifyError(error), 'succeeded', `${name} must not become success`);
      }
    }
    assert.equal((await generatedAdapter.getQuotaStatus({ status: 429 })).status, 'rate_limited');
    assert.equal((await generatedAdapter.healthCheck({ status: 503 })).status, 'unhealthy');
    assert.equal((await generatedAdapter.healthCheck({ code: 'TIMEOUT' })).status, 'unhealthy');

    const staticValidation = validateProviderAdapterSource(generatedSource, { providerId: 'previously-unseen-example' });
    assert.equal(staticValidation.syntaxPassed, true);
    assert.equal(staticValidation.activationEligible, false,
      'static syntax is not activation evidence');

    const forbiddenValidation = validateProviderAdapterSource(
      `${generatedSource}\nconst secret = process.env.API_TOKEN;`,
      { providerId: 'previously-unseen-example' },
    );
    assert.equal(forbiddenValidation.ok, false);
    assert.equal(forbiddenValidation.code, 'ambient_capability_reference');

    const registry = createProviderAdapterRegistry(path.join(root, 'registry.json'));
    const staged = registry.stage(generation);
    assert.equal(staged.state, 'GENERATED');

    const lifecycle = createProviderAdapterLifecycle({ generator, registry });
    const rejected = lifecycle.validate(generation.generationId);
    assert.equal(rejected.state, 'VALIDATED',
      'full generated source fixture must pass the real isolated contract runner');

    assert.throws(() => lifecycle.activate(generation.generationId, {
      sourceSha256: generation.sourceSha256,
      runtimeEvidenceRef: 'missing-real-isolated-runner',
    }), (error) => error.code === 'provider.adapter_activation_evidence_required');

    const reopened = createProviderAdapterRegistry(path.join(root, 'registry.json'));
    assert.equal(reopened.get(generation.generationId).generationId, generation.generationId);
    assert.equal(reopened.status().generationCount, 1);

    const trace = {
      sourceMaterials: generation.sourceUrls,
      researchMaterialsSha256: generation.researchMaterialsSha256,
      generationId: generation.generationId,
      sourcePath: generation.sourcePath,
      sourceSha256: generation.sourceSha256,
      syntaxPassed: generation.syntaxPassed,
      contractValidation: rejected.validationHistory.at(-1),
      activationStatus: reopened.get(generation.generationId).state,
    };
    const tracePath = path.join(root, 'generation-trace.json');
    fs.writeFileSync(tracePath, JSON.stringify({ ...trace, traceSha256: sha256(JSON.stringify(trace)) }, null, 2));
    assert.equal(fs.existsSync(tracePath), true);
    console.log('provider adapter generator: generated source, digest, static contract, durable lifecycle, and fail-closed activation ok');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});

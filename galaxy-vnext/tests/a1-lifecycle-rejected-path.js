'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { createProviderAdapterRegistry } = require('../agents/engineering/providerAdapterRegistry');
const { createProviderAdapterLifecycle } = require('../agents/engineering/providerAdapterLifecycle');

async function main() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'galaxy-a1-rejected-'));
  try {
    const stateRoot = path.join(root, 'state');
    const sourcePath = path.join(stateRoot, 'generated', 'invalid.cjs');
    fs.mkdirSync(path.dirname(sourcePath), { recursive: true, mode: 0o700 });
    const invalidSource = "'use strict';\nfunction broken( { return; }\n";
    fs.writeFileSync(sourcePath, invalidSource, { mode: 0o600 });
    const sourceSha256 = crypto.createHash('sha256').update(invalidSource).digest('hex');
    const generationId = `pag_${crypto.randomUUID()}`;

    const registry = createProviderAdapterRegistry(path.join(stateRoot, 'registry.json'));
    let contractRunnerCalled = false;
    const lifecycle = createProviderAdapterLifecycle({
      generator: {
        async generate() {
          return {
            generationId,
            providerId: 'rejected-test',
            sourceUrls: ['https://example.com/invalid-adapter'],
            researchMaterialsSha256: 'c'.repeat(64),
            contractVersion: 1,
            generatorVersion: '1.0.0',
            sourcePath,
            sourceSha256,
            syntaxPassed: false,
            validation: { syntaxPassed: false },
            activationStatus: 'NOT_ACTIVATED',
            generatedAt: new Date().toISOString(),
          };
        },
      },
      registry,
      contractRunner: {
        run() {
          contractRunnerCalled = true;
          throw new Error('contract runner must not run after static syntax failure');
        },
      },
    });

    const result = await lifecycle.generateAndValidate({});
    assert.equal(contractRunnerCalled, false, 'static failure must skip isolated runtime contract run');
    assert.equal(result.registryState, 'REJECTED');
    assert.equal(result.activationEligible, false);
    assert.equal(result.validation.syntaxPassed, false);
    assert.equal(result.validation.contractTestsPassed, false);
    assert.equal(registry.get(generationId).state, 'REJECTED');
    assert.throws(() => lifecycle.activate(generationId, {
      sourceSha256,
      runtimeEvidenceRef: 'node-permission-contract:0000000000000000',
    }), (error) => error.code === 'provider.adapter_activation_evidence_required');

    console.log('A1 lifecycle rejected path: invalid source -> static rejection, no runtime runner, activation blocked ok');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});

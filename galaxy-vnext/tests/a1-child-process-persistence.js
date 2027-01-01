'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { spawnSync } = require('node:child_process');
const { createProviderAdapterRegistry } = require('../agents/engineering/providerAdapterRegistry');

const childSource = `
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const repoRoot = process.argv[2];
const stateRoot = process.argv[3];
const { createProviderAdapterRegistry } = require(path.join(repoRoot, 'agents/engineering/providerAdapterRegistry'));
const { createProviderAdapterLifecycle } = require(path.join(repoRoot, 'agents/engineering/providerAdapterLifecycle'));
const source = \`'use strict';
function createAdapter() { return {
  identifyProvider: () => ({providerId:'child-persist'}),
  discoverAuthenticationMethods: async () => [], authenticate: async () => ({authenticated:false}),
  getAccountIdentity: async () => null, discoverModels: async () => [],
  discoverCapabilities: async () => ({}), serializeRequest: x => JSON.stringify(x),
  executeInference: async () => ({content:''}), normalizeResponse: x => x,
  classifyError: e => e && e.code || 'unknown', getQuotaStatus: async () => ({status:'unknown'}),
  healthCheck: async () => ({status:'unknown'}), recover: async () => ({status:'unchanged'}),
  getAdapterMetadata: () => ({providerId:'child-persist',contractVersion:1})
}; }
module.exports={createAdapter};
\`;
async function main() {
  const sourcePath = path.join(stateRoot, 'generated', 'child-persist.cjs');
  fs.mkdirSync(path.dirname(sourcePath), { recursive: true, mode: 0o700 });
  fs.writeFileSync(sourcePath, source, { mode: 0o600 });
  const sourceSha256 = crypto.createHash('sha256').update(source).digest('hex');
  const generationId = 'pag_' + crypto.randomUUID();
  const registry = createProviderAdapterRegistry(path.join(stateRoot, 'provider-adapter-registry.json'));
  const lifecycle = createProviderAdapterLifecycle({
    generator: { async generate() {
      return {
        generationId, providerId: 'child-persist',
        sourceUrls: ['https://example.com/child-persist'],
        researchMaterialsSha256: 'd'.repeat(64), contractVersion: 1, generatorVersion: '1.0.0',
        sourcePath, sourceSha256, syntaxPassed: true, validation: { syntaxPassed: true },
        activationStatus: 'NOT_ACTIVATED', generatedAt: new Date().toISOString(),
      };
    } },
    registry,
  });
  const result = await lifecycle.generateAndValidate({});
  fs.writeFileSync(path.join(stateRoot, 'child-result.json'), JSON.stringify({
    generationId, sourcePath, sourceSha256, registryState: result.registryState,
  }), { mode: 0o600 });
}
main().catch((error) => { console.error(error); process.exitCode = 1; });
`;

function main() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'galaxy-a1-child-persist-'));
  try {
    const stateRoot = path.join(root, 'state');
    fs.mkdirSync(stateRoot, { recursive: true, mode: 0o700 });
    const childScript = path.join(root, 'child-lifecycle.cjs');
    fs.writeFileSync(childScript, childSource, { mode: 0o700 });
    const repoRoot = path.resolve(__dirname, '..');

    const child = spawnSync(process.execPath, [childScript, repoRoot, stateRoot], {
      encoding: 'utf8',
      timeout: 60000,
      maxBuffer: 1024 * 1024,
    });
    assert.equal(child.status, 0, `child exited ${child.status}: ${child.stderr || child.stdout}`);
    assert.equal(child.error, undefined);

    const childResult = JSON.parse(fs.readFileSync(path.join(stateRoot, 'child-result.json'), 'utf8'));
    assert.equal(childResult.registryState, 'VALIDATED');
    assert.equal(fs.existsSync(childResult.sourcePath), true, 'source survives child process exit');
    assert.equal(
      crypto.createHash('sha256').update(fs.readFileSync(childResult.sourcePath)).digest('hex'),
      childResult.sourceSha256,
    );

    const reopened = createProviderAdapterRegistry(path.join(stateRoot, 'provider-adapter-registry.json'));
    const record = reopened.get(childResult.generationId);
    assert.equal(record.state, 'VALIDATED');
    assert.equal(record.sourceSha256, childResult.sourceSha256);
    assert.equal(reopened.status().generationCount, 1);

    console.log('A1 child-process persistence: child lifecycle exited, source and registry reopened by parent ok');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
}

main();

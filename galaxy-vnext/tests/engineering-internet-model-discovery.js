'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createInternetModelDiscovery } = require('../agents/engineering/internetModelDiscovery');

async function main() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'galaxy-internet-discovery-'));
  try {
    const seen = [];
    const discovery = createInternetModelDiscovery({
      filePath: path.join(root, 'inventory.json'),
      timeoutMs: 1000,
      fetch: async (url) => {
        seen.push(url);
        if (url.endsWith('/api/v1/providers')) {
          return { ok: true, status: 200, async json() {
            return { data: [{ slug: 'demo-provider', name: 'Demo Provider' }] };
          } };
        }
        if (url.includes('openrouter.ai')) {
          return {
            ok: true, status: 200,
            async json() {
              return { data: [{
                id: 'demo/model', name: 'Demo Model', context_length: 8192,
                pricing: { prompt: '0', completion: '0' },
                supported_parameters: ['tools'],
              }] };
            },
          };
        }
        if (url.includes('huggingface.co')) {
          if (url.endsWith('/api/inference-providers')) return { ok: false, status: 401 };
          return { ok: true, status: 200, async json() {
            return [{ id: 'org/model', tags: ['text-generation', 'endpoints_compatible'] }];
          } };
        }
        return { ok: false, status: 401 };
      },
    });
    const result = await discovery.refresh(true);
    assert.equal(result.sources.length, 9);
    assert.equal(result.sources.filter((source) => source.status === 'auth_required').length, 6);
    const routedCatalogModel = result.models.find((model) => model.id === 'demo/model');
    assert.equal(routedCatalogModel.authRequired, true);
    assert.equal(routedCatalogModel.inferenceVerified, false);
    assert.equal(routedCatalogModel.maxContextTokens, 8192);
    assert.ok(routedCatalogModel.capabilities.includes('tools'));
    assert.equal(result.models.find((model) => model.id === 'demo/model').freeStatus, 'unknown',
      'catalog pricing is not treated as verified free access');
    assert.equal(seen.length, 9);
    assert.equal(result.providers[0].id, 'demo-provider');
    const hubModel = result.models.find((model) => model.id === 'org/model');
    assert.ok(hubModel, 'Hugging Face catalog models must survive provider-specific normalization');
    assert.equal(hubModel.providerId, 'huggingface');
    assert.equal(hubModel.authRequired, true,
      'public catalog access must not be confused with anonymous inference access');
    assert.equal(hubModel.inferenceVerified, false);
    const persisted = JSON.parse(fs.readFileSync(path.join(root, 'inventory.json'), 'utf8'));
    assert.equal(persisted.models.length, result.models.length);
    const cached = await discovery.refresh(false);
    assert.equal(cached.refreshedAt, result.refreshedAt);
    console.log('internet model discovery: catalog parsing, auth status, provenance, and persistence ok');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});

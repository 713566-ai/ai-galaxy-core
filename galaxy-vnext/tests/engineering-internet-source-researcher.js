'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {
  createInternetSourceResearcher,
  parseSearchResults,
  parseResearchLinks,
  publicHttpsUrl,
} = require('../agents/engineering/internetSourceResearcher');
const { createInternetModelDiscovery } = require('../agents/engineering/internetModelDiscovery');

function response(url, content, status = 200, contentType = 'text/html') {
  return {
    ok: status >= 200 && status < 300,
    status,
    url,
    headers: { get(name) {
      if (name.toLowerCase() === 'content-type') return contentType;
      if (name.toLowerCase() === 'content-length') return String(Buffer.byteLength(content));
      return null;
    } },
    async text() { return content; },
  };
}

async function main() {
  assert.equal(publicHttpsUrl('http://example.org/docs'), null);
  assert.equal(publicHttpsUrl('https://127.0.0.1/api'), null);
  assert.equal(parseResearchLinks(
    '<a href=\"https://other.invalid/api\">API</a><a href=\"/docs/api\">API docs</a>',
    'https://new-provider.example/',
  ).length, 1);
  assert.equal(parseSearchResults(
    '<a class=\"result__a\" href=\"https://new-provider.example/\">New Inference Provider</a>',
  )[0].host, 'new-provider.example');
  const bingTarget = Buffer.from('https://bing-discovered.example/api').toString('base64url');
  assert.equal(parseSearchResults(
    `<li class=\"b_algo\"><h2><a href=\"https://www.bing.com/ck/a?u=a1${bingTarget}\">Bing Provider</a></h2></li>`,
    'bing',
  )[0].host, 'bing-discovered.example');

  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'galaxy-source-research-'));
  try {
    let searchCount = 0;
    const researcher = createInternetSourceResearcher({
      statePath: path.join(root, 'research.json'),
      intervalMs: 60_000,
      lookup: async () => [{ address: '8.8.8.8', family: 4 }],
      fetch: async (url) => {
        const parsed = new URL(url);
        if (parsed.hostname === 'html.duckduckgo.com') {
          searchCount += 1;
          return response(url,
            '<a class=\"result__a\" href=\"https://new-provider.example/\">New Inference Provider</a>');
        }
        if (parsed.pathname === '/') {
          return response(url,
            '<html>OpenAI-compatible inference API developer platform; no API key required ' +
            '<a href=\"/docs/api\">API docs</a></html>');
        }
        return response(url,
          '<html>OpenAI-compatible POST /v1/chat/completions GET /v1/models API authentication</html>');
      },
    });
    const result = await researcher.research(true);
    const discovered = result.sources.find((source) => source.host === 'new-provider.example');
    assert.ok(discovered);
    assert.equal(discovered.status, 'researched');
    assert.equal(discovered.openAICompatibleHint, true);
    assert.equal(discovered.authRequiredHint, false);
    assert.equal(discovered.docs[0].status, 'researched');
    assert.ok(discovered.docs[0].apiPathHints.includes('/v1/chat/completions'));
    assert.ok(discovered.modelApiHints.includes('https://new-provider.example/v1/models'));
    assert.equal(searchCount, 3);
    const catalog = await createInternetModelDiscovery({
      intervalMs: 60_000,
      fetch: async (url) => {
        if (url === 'https://new-provider.example/v1/models') {
          return { ok: true, status: 200, async json() {
            return { data: [{ id: 'new-model', context_window: 4096 }] };
          } };
        }
        return { ok: false, status: 503 };
      },
    }).refresh(true, result.sources);
    assert.equal(catalog.sources.find((source) => source.sourceId === 'discovered-new-provider-example').status,
      'available');
    assert.ok(catalog.models.some((model) =>
      model.providerId === 'discovered-new-provider-example' && model.modelId === 'new-model'));
    const persisted = JSON.parse(fs.readFileSync(path.join(root, 'research.json'), 'utf8'));
    assert.equal(persisted.sources.length, 1);
    console.log('internet source researcher: dynamic search, doc research, safety filters, and persistence ok');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});

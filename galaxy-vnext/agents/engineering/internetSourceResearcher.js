'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const net = require('node:net');
const dns = require('node:dns').promises;
const {
  gatewaySessionId,
  wrapGatewayError,
  assertGatewayResult,
  gatewayInferenceView,
} = require('./gatewayIntegration');

const SEARCH_URL = 'https://html.duckduckgo.com/html/?q=';
const SEARCH_PROVIDERS = Object.freeze([
  { id: 'duckduckgo', host: 'html.duckduckgo.com' },
  { id: 'bing', host: 'www.bing.com' },
]);
const QUERY_SET = Object.freeze([
  'official AI inference provider OpenAI compatible API models',
  'official hosted LLM inference API free tier model catalog',
  'new AI inference service API documentation models',
]);
const MAX_RESULTS = 12;
const MAX_PAGES = 4;
const MAX_HTML_BYTES = 512 * 1024;

function decodeEntities(value) {
  return String(value || '')
    .replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'")
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>')
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&#([0-9]+);/g, (_, digits) => String.fromCodePoint(Number(digits)));
}
function checksum(value) {
  return crypto.createHash('sha256').update(JSON.stringify(value)).digest('hex');
}

function publicHttpsUrl(value, base) {
  let url;
  try { url = new URL(value, base); } catch (_) { return null; }
  if (url.protocol !== 'https:' || url.username || url.password || url.port &&
      !['443'].includes(url.port)) return null;
  const host = url.hostname.toLowerCase().replace(/\.$/, '');
  if (!host || host === 'localhost' || host.endsWith('.localhost') ||
      host.endsWith('.local') || net.isIP(host)) return null;
  url.hash = '';
  return url;
}

function registrableDomain(hostname) {
  const labels = String(hostname).toLowerCase().split('.').filter(Boolean);
  if (labels.length < 2) return labels.join('.');
  const secondLevelSuffixes = new Set([
    'co.uk', 'org.uk', 'ac.uk', 'com.au', 'net.au', 'org.au', 'co.nz',
    'co.jp', 'ne.jp', 'com.br', 'com.cn', 'com.hk', 'co.in', 'com.sg',
  ]);
  const lastTwo = labels.slice(-2).join('.');
  return secondLevelSuffixes.has(lastTwo) && labels.length >= 3
    ? labels.slice(-3).join('.') : lastTwo;
}

function sameSite(left, right) {
  return registrableDomain(left) === registrableDomain(right);
}

function publicAddress(address) {
  const family = net.isIP(address);
  if (family === 4) {
    const parts = address.split('.').map(Number);
    return !(parts[0] === 0 || parts[0] === 10 || parts[0] === 127 ||
      (parts[0] === 169 && parts[1] === 254) ||
      (parts[0] === 172 && parts[1] >= 16 && parts[1] <= 31) ||
      (parts[0] === 192 && parts[1] === 168) ||
      (parts[0] === 192 && parts[1] === 0 && parts[2] === 0) ||
      (parts[0] === 192 && parts[1] === 0 && parts[2] === 2) ||
      (parts[0] === 192 && parts[1] === 88 && parts[2] === 99) ||
      (parts[0] === 100 && parts[1] >= 64 && parts[1] <= 127) ||
      (parts[0] === 198 && (parts[1] === 18 || parts[1] === 19 || parts[1] === 51)) ||
      (parts[0] === 203 && parts[1] === 0 && parts[2] === 113) ||
      parts[0] >= 224);
  }
  if (family === 6) {
    const normalized = address.toLowerCase();
    if (normalized.startsWith('::ffff:')) return publicAddress(normalized.slice('::ffff:'.length));
    return !(normalized === '::' || normalized === '::1' ||
      normalized.startsWith('fc') || normalized.startsWith('fd') ||
      normalized.startsWith('fe8') || normalized.startsWith('fe9') ||
      normalized.startsWith('fea') || normalized.startsWith('feb') ||
      normalized.startsWith('ff') || normalized.startsWith('::ffff:127.') ||
      normalized.startsWith('::ffff:10.') || normalized.startsWith('::ffff:192.168.'));
  }
  return false;
}

function parseSearchResults(html, providerId = 'duckduckgo') {
  const found = [];
  const markup = String(html || '');
  const containers = providerId === 'bing'
    ? markup.match(/<li\b[^>]*class=["'][^"']*\bb_algo\b[^"']*["'][^>]*>[\s\S]*?<\/li>/gi) || []
    : markup.match(/<a\b[^>]*>[\s\S]*?<\/a>/gi) || [];
  for (const container of containers) {
    if (providerId !== 'bing' && !/\bresult__a\b/.test(container)) continue;
    const anchor = providerId === 'bing'
      ? (container.match(/<h2\b[\s\S]*?<\/h2>/i) || [])[0] : container;
    if (!anchor) continue;
    const hrefMatch = anchor.match(/\bhref\s*=\s*(?:"([^"]+)"|'([^']+)'|([^\s>]+))/i);
    if (!hrefMatch) continue;
    let href = decodeEntities(hrefMatch[1] || hrefMatch[2] || hrefMatch[3]);
    try {
      const redirect = new URL(href, providerId === 'bing'
        ? 'https://www.bing.com' : 'https://html.duckduckgo.com');
      const target = redirect.searchParams.get('uddg');
      const bingTarget = redirect.searchParams.get('u');
      if (target) href = target;
      else if (providerId === 'bing' && bingTarget && bingTarget.startsWith('a1')) {
        const encoded = bingTarget.slice(2).replace(/-/g, '+').replace(/_/g, '/');
        href = Buffer.from(encoded, 'base64').toString('utf8');
      }
    } catch (_) {}
    const url = publicHttpsUrl(href);
    if (!url || SEARCH_PROVIDERS.some((provider) => url.hostname === provider.host)) continue;
    const title = decodeEntities(anchor.replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim().slice(0, 256);
    if (!title) continue;
    found.push({ url: url.toString(), host: url.hostname, title });
  }
  return found;
}

function parseResearchLinks(html, pageUrl) {
  const links = [];
  const anchors = String(html || '').match(/<a\b[^>]*>[\s\S]*?<\/a>/gi) || [];
  const base = new URL(pageUrl);
  for (const anchor of anchors) {
    const hrefMatch = anchor.match(/\bhref\s*=\s*(?:"([^"]+)"|'([^']+)'|([^\s>]+))/i);
    if (!hrefMatch) continue;
    const href = decodeEntities(hrefMatch[1] || hrefMatch[2] || hrefMatch[3]);
    const url = publicHttpsUrl(href, pageUrl);
    if (!url || !sameSite(url.hostname, base.hostname)) continue;
    const text = decodeEntities(anchor.replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim();
    const pathHint = `${url.pathname} ${text}`.toLowerCase();
    if (!/(api|docs|developer|models|inference|openai|openapi|sdk)/.test(pathHint)) continue;
    links.push({
      url: url.toString(),
      kind: /openapi|swagger/.test(pathHint) ? 'openapi_document'
        : /model/.test(pathHint) ? 'model_catalog_or_docs'
          : /sdk/.test(pathHint) ? 'sdk_docs' : 'provider_docs',
      label: text.slice(0, 256),
    });
    if (links.length >= 32) break;
  }
  return links;
}

function createInternetSourceResearcher(options = {}) {
  const fetchImpl = options.fetch || globalThis.fetch;
  if (typeof fetchImpl !== 'function') throw new TypeError('fetch is required');
  const fsApi = options.fs || fs;
  const lookup = options.lookup || dns.lookup;
  const statePath = options.statePath || null;
  const intervalMs = options.intervalMs === undefined ? 6 * 60 * 60 * 1000 : options.intervalMs;
  const timeoutMs = options.timeoutMs === undefined ? 12_000 : options.timeoutMs;
  const inferenceGateway = options.inferenceGateway || null;
  const inferenceResultStore = options.inferenceResultStore || null;
  if (inferenceGateway && typeof inferenceGateway.submitInference !== 'function') {
    throw new TypeError('inferenceGateway must expose submitInference');
  }
  if (!Number.isSafeInteger(intervalMs) || intervalMs < 0 ||
      !Number.isSafeInteger(timeoutMs) || timeoutMs < 1000 || timeoutMs > 60_000) {
    throw new TypeError('internet source research settings are invalid');
  }
  let state = { version: 1, researchedAt: null, sources: [], searchErrors: [] };
  let active = null;
  try {
    if (statePath) {
      const saved = JSON.parse(fsApi.readFileSync(statePath, 'utf8'));
      const { checksum: savedChecksum, ...body } = saved || {};
      if (!saved || saved.version !== 1 || !Array.isArray(saved.sources) ||
          saved.sources.length > 512 ||
          (savedChecksum !== undefined &&
            (!Array.isArray(saved.searchErrors) || savedChecksum !== checksum(body)))) {
        throw new Error('internet source research state is corrupt');
      }
      state = {
        version: 1,
        researchedAt: typeof saved.researchedAt === 'string' ? saved.researchedAt : null,
        sources: saved.sources.slice(0, 512),
        searchErrors: Array.isArray(saved.searchErrors) ? saved.searchErrors.slice(0, 32) : [],
      };
      if (savedChecksum === undefined) save();
    }
  } catch (error) {
    if (error && error.code !== 'ENOENT') throw error;
  }

  function save() {
    if (!statePath) return;
    fsApi.mkdirSync(path.dirname(statePath), { recursive: true, mode: 0o700 });
    const temp = `${statePath}.${process.pid}.${crypto.randomBytes(5).toString('hex')}.tmp`;
    const body = { ...state };
    const fd = fsApi.openSync(temp, 'wx', 0o600);
    try { fsApi.writeFileSync(fd, JSON.stringify({ ...body, checksum: checksum(body) })); fsApi.fsyncSync(fd); }
    finally { fsApi.closeSync(fd); }
    fsApi.renameSync(temp, statePath);
  }

  async function readText(url, maxBytes = MAX_HTML_BYTES, extraHeaders = {}) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const host = new URL(url).hostname;
      const addresses = await lookup(host, { all: true, verbatim: true });
      if (!addresses.length || addresses.some((item) => !publicAddress(item.address))) {
        return { ok: false, status: 'non_public_address' };
      }
      const response = await fetchImpl(url, {
        headers: {
          accept: 'text/html,application/json;q=0.8',
          'user-agent': 'AIGalaxyProviderResearch/1.0',
          ...extraHeaders,
        },
        redirect: 'manual',
        signal: controller.signal,
      });
      if (!response || !response.ok) return { ok: false, status: response && response.status || null };
      const finalUrl = publicHttpsUrl(response.url || url);
      if (!finalUrl || !sameSite(finalUrl.hostname, new URL(url).hostname)) {
        return { ok: false, status: 'redirect_rejected' };
      }
      const contentType = String(response.headers && response.headers.get('content-type') || '').toLowerCase();
      if (contentType && !/text\/html|application\/json|text\/plain/.test(contentType)) {
        return { ok: false, status: 'unsupported_content_type' };
      }
      const contentLength = Number(response.headers && response.headers.get('content-length'));
      if (Number.isFinite(contentLength) && contentLength > maxBytes) {
        return { ok: false, status: 'response_too_large' };
      }
      let text = '';
      if (response.body && typeof response.body.getReader === 'function') {
        const reader = response.body.getReader();
        const chunks = [];
        let total = 0;
        while (true) {
          const item = await reader.read();
          if (item.done) break;
          total += item.value.byteLength;
          if (total > maxBytes) {
            await reader.cancel();
            return { ok: false, status: 'response_too_large' };
          }
          chunks.push(Buffer.from(item.value));
        }
        text = Buffer.concat(chunks).toString('utf8');
      } else {
        text = await response.text();
        if (Buffer.byteLength(text, 'utf8') > maxBytes) return { ok: false, status: 'response_too_large' };
      }
      return { ok: true, status: response.status, text, finalUrl: finalUrl.toString() };
    } catch (error) {
      return { ok: false, status: error && error.name === 'TimeoutError' ? 'timeout' : 'network_error' };
    } finally { clearTimeout(timer); }
  }

  async function search(query) {
    const results = await Promise.all(SEARCH_PROVIDERS.map(async (provider) => {
      const base = provider.id === 'bing'
        ? `https://${provider.host}/search?q=` : SEARCH_URL;
      const result = await readText(`${base}${encodeURIComponent(query)}`, MAX_HTML_BYTES,
        provider.id === 'bing' ? { range: 'bytes=0-524287' } : {});
      const entries = result.ok ? parseSearchResults(result.text, provider.id) : [];
      return {
        entries,
        error: result.ok && result.status === 200 && entries.length
          ? null
          : result.ok ? `search_http_${result.status || 'empty'}`
            : String(result.status || 'search_unavailable'),
      };
    }));
    return {
      entries: results.flatMap((result) => result.entries),
      error: results.every((result) => result.error)
        ? results.map((result) => result.error).join(',')
        : null,
    };
  }

  async function research(force = false) {
    if (active) return active;
    if (!force && state.researchedAt && intervalMs > 0 &&
        Date.now() - Date.parse(state.researchedAt) < intervalMs) return snapshot();
    active = (async () => {
      const recursiveQueries = state.sources.slice(-3).map((source) =>
        `${source.host} official AI inference API model catalog documentation authentication`);
      const queries = [...QUERY_SET, ...recursiveQueries].slice(0, 6);
      const searchRuns = await Promise.all(queries.map(async (query) => {
        try { return await search(query); }
        catch (error) { return { entries: [], error: error && error.name || 'search_error' }; }
      }));
      const unique = new Map();
      for (const [queryIndex, searchRun] of searchRuns.entries()) {
        for (const result of searchRun.entries) {
          const key = new URL(result.url).origin;
          const existing = unique.get(key);
          if (!existing) unique.set(key, {
            origin: key,
            homepage: `${key}/`,
            host: result.host,
            title: result.title,
            discoveredBy: 'duckduckgo-html',
            discoveryQuery: queries[queryIndex],
            discoveredAt: new Date().toISOString(),
            status: 'discovered',
            docs: [],
            evidenceDigest: crypto.createHash('sha256').update(`${result.url}\n${result.title}`).digest('hex'),
          });
          if (unique.size >= MAX_RESULTS) break;
        }
        if (unique.size >= MAX_RESULTS) break;
      }
      const existingByOrigin = new Map(state.sources.map((source) => [source.origin, source]));
      const discoveredByOrigin = new Map(unique);
      for (const [origin, previous] of existingByOrigin) {
        if (!discoveredByOrigin.has(origin)) discoveredByOrigin.set(origin, previous);
      }
      const discovered = Array.from(discoveredByOrigin.values());
      const now = Date.now();
      const candidates = discovered
        .filter((source) => {
          const previous = existingByOrigin.get(source.origin);
          return !previous || !previous.lastResearchAt ||
            now - Date.parse(previous.lastResearchAt) >= Math.max(intervalMs, 6 * 60 * 60 * 1000);
        })
        .sort((a, b) => {
          const left = existingByOrigin.get(a.origin);
          const right = existingByOrigin.get(b.origin);
          return (left ? Date.parse(left.lastResearchAt || 0) : 0) -
            (right ? Date.parse(right.lastResearchAt || 0) : 0);
        })
        .slice(0, MAX_PAGES);
      const researched = await Promise.all(candidates.map(async (source) => {
        const previous = existingByOrigin.get(source.origin);
        const page = await readText(source.homepage);
        if (!page.ok) return { ...(previous || source), lastResearchAt: new Date().toISOString(),
          status: `page_${String(page.status).toLowerCase()}` };
        const docs = parseResearchLinks(page.text, page.finalUrl);
        const researchedDocs = await Promise.all(docs.slice(0, 2).map(async (doc) => {
          const docPage = await readText(doc.url, 96 * 1024, { range: 'bytes=0-98303' });
          if (!docPage.ok) return { ...doc, status: `page_${String(docPage.status).toLowerCase()}` };
          const plain = docPage.text.replace(/<script\b[\s\S]*?<\/script>/gi, ' ')
            .replace(/<style\b[\s\S]*?<\/style>/gi, ' ')
            .replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').slice(0, 12_000);
          return {
            ...doc,
            status: 'researched',
            verifiedHost: new URL(docPage.finalUrl).hostname,
            digest: crypto.createHash('sha256').update(docPage.text).digest('hex'),
            openAICompatibleHint: /openai[\s-]?compatible|\/v1\/chat\/completions/i.test(plain),
            apiPathHints: Array.from(new Set(
              [...docPage.text.matchAll(/(?:\/v1\/(?:models|chat\/completions|responses))/g)]
                .map((match) => match[0]),
            )).slice(0, 12),
            modelApiHints: Array.from(new Set(
              [...docPage.text.matchAll(/(?:https:\/\/[A-Za-z0-9.-]+(?::443)?\/[A-Za-z0-9_./-]*\/v1\/models)/g)]
                .map((match) => publicHttpsUrl(match[0], docPage.finalUrl))
                .filter((url) => url && sameSite(url.hostname, source.host))
                .map((url) => url.toString()),
            )).slice(0, 8),
            summary: plain.match(/.{0,80}(?:API|inference|model|authentication|OpenAI-compatible).{0,140}/ig)
              ?.slice(0, 6).join(' ').slice(0, 1024) || '',
          };
        }));
        const bodyText = page.text.replace(/<script\b[\s\S]*?<\/script>/gi, ' ')
          .replace(/<style\b[\s\S]*?<\/style>/gi, ' ')
          .replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').slice(0, 32_000);
        const compatible = /openai[\s-]?compatible|\/v1\/chat\/completions/i.test(bodyText);
        const pageModelApiHints = Array.from(new Set(
          [...page.text.matchAll(/(?:https:\/\/[A-Za-z0-9.-]+(?::443)?\/[A-Za-z0-9_./-]*\/v1\/models)/g)]
            .map((match) => publicHttpsUrl(match[0], page.finalUrl))
            .filter((url) => url && sameSite(url.hostname, source.host))
            .map((url) => url.toString()),
        )).slice(0, 8);
        const docModelApiHints = researchedDocs.flatMap((doc) => [
          ...(doc.modelApiHints || []),
          ...(doc.openAICompatibleHint ? (doc.apiPathHints || [])
            .filter((value) => /\/v1\/models$/.test(value))
            .map((value) => new URL(value, doc.url).toString()) : []),
        ]);
        const modelApiHints = Array.from(new Set([...pageModelApiHints, ...docModelApiHints]
          .filter((value) => {
            const url = publicHttpsUrl(value, page.finalUrl);
            return url && sameSite(url.hostname, source.host) &&
              /\/(?:v1\/)?models\/?$/.test(url.pathname);
          }))).slice(0, 8);
        const knowledgeText = `${bodyText} ${researchedDocs.map((doc) => doc.summary || '').join(' ')}`.toLowerCase();
        const authMethods = [
          ...( /\boauth\b/.test(knowledgeText) ? ['oauth'] : [] ),
          ...( /device authorization|device code|device flow/.test(knowledgeText) ? ['device_authorization'] : [] ),
          ...( /api key|api token|bearer token/.test(knowledgeText) ? ['api_credential'] : [] ),
          ...( /username|password|basic authentication/.test(knowledgeText) ? ['basic_auth'] : [] ),
        ];
        const authRequiredHint = /no (?:api )?key required|does not require authentication|authentication not required|no authentication is required|anonymous access/.test(knowledgeText)
          ? false
          : authMethods.length > 0 ||
              /requires authentication|authentication is required|api key is required|must provide (?:an? )?api key/.test(knowledgeText)
            ? true : null;
        const protocolHints = [
          ...( /openai[\s-]?compatible|\/v1\/chat\/completions/.test(knowledgeText) ? ['openai-compatible-rest'] : [] ),
          ...( /\brest api\b|\brestful\b/.test(knowledgeText) ? ['rest'] : [] ),
          ...( /\bgrpc\b/.test(knowledgeText) ? ['grpc'] : [] ),
          ...( /\bwebsocket\b/.test(knowledgeText) ? ['websocket'] : [] ),
          ...( /\bcli\b|command line/.test(knowledgeText) ? ['cli'] : [] ),
          ...( /\bsdk\b/.test(knowledgeText) ? ['sdk'] : [] ),
        ];
        return {
          ...(previous || source),
          title: source.title,
          lastResearchAt: new Date().toISOString(),
          status: 'researched',
          officialDomainVerified: new URL(page.finalUrl).hostname === source.host,
          researchedHosts: Array.from(new Set([
            source.host,
            ...researchedDocs.filter((doc) => doc.status === 'researched').map((doc) => doc.verifiedHost),
            ...modelApiHints.map((value) => new URL(value).hostname),
          ])).slice(0, 16),
          openAICompatibleHint: compatible,
          protocolHints,
          authMethods,
          authRequiredHint,
          freeOfferingHint: /\bfree tier\b|\bfree credits?\b|\btrial\b/.test(knowledgeText),
          freeOfferingVerified: false,
          modelApiHints,
          docs: researchedDocs.concat(docs.slice(2)),
          pageDigest: crypto.createHash('sha256').update(page.text).digest('hex'),
          researchSummary: bodyText.match(/.{0,100}(?:API|inference|model|developer|pricing|authentication).{0,180}/ig)
            ?.slice(0, 8).join(' ').slice(0, 2048) || '',
        };
      }));
      const merged = new Map(existingByOrigin);
      for (const source of researched) merged.set(source.origin, source);
      state = {
        version: 1,
        researchedAt: new Date().toISOString(),
        sources: Array.from(merged.values()).slice(-512),
        searchErrors: searchRuns.flatMap((result, index) => result.error
          ? [{ query: queries[index], errorClass: result.error, at: new Date().toISOString() }]
          : []).slice(0, 32),
      };
      save();
      return snapshot();
    })().finally(() => { active = null; });
    return active;
  }

  async function synthesize(input = {}) {
    if (!inferenceGateway) {
      throw Object.assign(new TypeError('inferenceGateway is required for research synthesis'), {
        code: 'research.inference_unavailable',
      });
    }
    const taskId = typeof input.taskId === 'string' && input.taskId.trim()
      ? input.taskId : 'research-synthesis';
    const attemptCount = Number.isSafeInteger(input.attemptCount) && input.attemptCount > 0
      ? input.attemptCount : 1;
    const current = snapshot();
    const sources = Array.isArray(input.sources) ? input.sources : current.sources;
    const prompt = [
      'Summarize the following research sources with uncertainty fencing.',
      `Question: ${String(input.question || input.objective || 'research source analysis').slice(0, 2048)}`,
      `Sources: ${JSON.stringify(sources.slice(0, 24).map((source) => ({
        host: source.host || null,
        title: source.title || null,
        status: source.status || null,
        researchSummary: typeof source.researchSummary === 'string'
          ? source.researchSummary.slice(0, 512) : null,
      })))}`,
      'Do not invent providers or credentials.',
    ].join('\n');
    let result;
    try {
      result = await inferenceGateway.submitInference({
        taskId,
        sessionId: gatewaySessionId(taskId, attemptCount),
        attemptCount,
        agentId: 'galaxy-research',
        title: String(input.title || 'Research synthesis').slice(0, 256),
        prompt,
        contextRef: String(input.question || input.objective || 'research source analysis').slice(0, 8192),
        allowedFileScope: [],
        acceptanceCriteria: ['Return a bounded research synthesis.'],
        requiredCapabilities: Array.isArray(input.requiredCapabilities) && input.requiredCapabilities.length
          ? input.requiredCapabilities.slice() : ['completion'],
      });
    } catch (error) {
      throw wrapGatewayError('research.inference_failed', error);
    }
    assertGatewayResult(result, 'research.inference_failed');
    return Object.freeze({
      inference: gatewayInferenceView(result, inferenceResultStore),
      sourceCount: sources.length,
    });
  }

  function snapshot() { return JSON.parse(JSON.stringify(state)); }
  return Object.freeze({ research, synthesize, snapshot, intervalMs });
}

module.exports = {
  createInternetSourceResearcher,
  publicHttpsUrl,
  parseSearchResults,
  parseResearchLinks,
  QUERY_SET,
  SEARCH_PROVIDERS,
  registrableDomain,
  sameSite,
};

'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const MAX_MODELS_PER_SOURCE = 512;
const CATALOGS = Object.freeze([
  {
    id: 'openrouter',
    url: 'https://openrouter.ai/api/v1/models',
    kind: 'openai-compatible-catalog',
  },
  {
    id: 'huggingface',
    url: 'https://huggingface.co/api/models?inference_provider=all&pipeline_tag=text-generation&limit=100',
    kind: 'hub-inference-catalog',
  },
  {
    id: 'huggingface-providers',
    url: 'https://huggingface.co/api/inference-providers',
    kind: 'inference-provider-registry',
  },
  {
    id: 'openrouter-providers',
    url: 'https://openrouter.ai/api/v1/providers',
    kind: 'inference-provider-registry',
  },
  { id: 'groq', url: 'https://api.groq.com/openai/v1/models', kind: 'openai-compatible-catalog' },
  { id: 'cerebras', url: 'https://api.cerebras.ai/v1/models', kind: 'openai-compatible-catalog' },
  { id: 'mistral', url: 'https://api.mistral.ai/v1/models', kind: 'openai-compatible-catalog' },
  { id: 'together', url: 'https://api.together.xyz/v1/models', kind: 'openai-compatible-catalog' },
  { id: 'fireworks', url: 'https://api.fireworks.ai/inference/v1/models', kind: 'openai-compatible-catalog' },
]);

function dynamicCatalogs(sources = []) {
  if (!Array.isArray(sources)) return [];
  const result = [];
  for (const source of sources.slice(0, 128)) {
    if (!source || source.status !== 'researched' || source.openAICompatibleHint !== true ||
        typeof source.host !== 'string' || !Array.isArray(source.modelApiHints)) continue;
    const id = `discovered-${source.host.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')}`
      .slice(0, 96);
    if (!/^[a-z0-9][a-z0-9._-]{0,95}$/.test(id)) continue;
    const approvedHosts = new Set([
      source.host,
      ...(Array.isArray(source.researchedHosts) ? source.researchedHosts : []),
    ]);
    const hosts = source.modelApiHints.slice(0, 8).flatMap((value) => {
      try {
        const url = new URL(value);
        if (url.protocol !== 'https:' || !approvedHosts.has(url.hostname) ||
            !/\/(?:v1\/)?models\/?$/.test(url.pathname) || url.username || url.password) return [];
        return [{ id, url: url.toString(), kind: 'discovered-openai-compatible-catalog' }];
      } catch (_) { return []; }
    });
      result.push(...hosts.map((catalog) => ({
        ...catalog,
        authRequiredHint: source.authRequiredHint,
        discoveredFrom: source.origin,
      })));
  }
  const seen = new Set();
  return result.filter((catalog) => {
    const key = `${catalog.id}\0${catalog.url}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  }).slice(0, 64);
}

function digest(value) {
  return crypto.createHash('sha256').update(value).digest('hex');
}

function safeString(value, max = 256) {
  return typeof value === 'string' && value.trim()
    ? value.trim().slice(0, max) : null;
}

function normalizeOpenRouter(payload, at) {
  const rows = payload && Array.isArray(payload.data) ? payload.data : [];
  return rows.slice(0, MAX_MODELS_PER_SOURCE).flatMap((row) => {
    const id = safeString(row && row.id);
    if (!id || !/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.:/-]+$/.test(id)) return [];
    const pricing = row.pricing && typeof row.pricing === 'object' ? row.pricing : {};
    const prompt = Number(pricing.prompt);
    const completion = Number(pricing.completion);
    const zeroPriced = Number.isFinite(prompt) && prompt === 0 &&
      Number.isFinite(completion) && completion === 0;
    const capabilities = ['completion'];
    if (Array.isArray(row.supported_parameters) &&
        row.supported_parameters.some((item) => ['tools', 'tool_choice'].includes(item))) {
      capabilities.push('tools');
    }
    const inputModalities = row.architecture && row.architecture.input_modalities;
    if (Array.isArray(inputModalities) && inputModalities.includes('image')) capabilities.push('vision');
    const context = Number(row.context_length);
    const costPerMillion = Number.isFinite(prompt) && Number.isFinite(completion)
      ? (prompt + completion) * 1_000_000 : null;
    return [{
      id,
      providerId: 'openrouter',
      modelId: id,
      displayName: safeString(row.name, 512),
      capabilities,
      maxContextTokens: Number.isSafeInteger(context) && context > 0 ? context : null,
      costPerMillionTokens: costPerMillion,
      freeStatus: 'unknown',
      catalogPricingStatus: zeroPriced ? 'zero_priced' : 'reported_price_or_unknown',
      authRequired: true,
      authStatus: 'unknown',
      inferenceVerified: false,
      sourceId: 'openrouter',
      sourceUrl: 'https://openrouter.ai/api/v1/models',
      observedAt: at,
      metadataDigest: digest(JSON.stringify({
        id, context, pricing, params: row.supported_parameters || [],
      })),
    }];
  });
}

function normalizeHuggingFace(payload, at, catalog) {
  if (!Array.isArray(payload)) return [];
  if (!catalog || typeof catalog.id !== 'string' || typeof catalog.url !== 'string') {
    throw new TypeError('Hugging Face catalog identity is required');
  }
  return payload.slice(0, MAX_MODELS_PER_SOURCE).flatMap((row) => {
    const id = safeString(row && row.id);
    if (!id || !/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(id)) return [];
    const tags = Array.isArray(row.tags) ? row.tags.filter((tag) => typeof tag === 'string') : [];
    const hasEndpointHint = tags.some((tag) =>
      /inference|endpoints_compatible|provider:/.test(tag.toLowerCase()));
    return [{
      id,
      providerId: 'huggingface',
      modelId: id,
      displayName: id,
      capabilities: ['completion'],
      maxContextTokens: null,
      costPerMillionTokens: null,
      freeStatus: 'unknown',
      // A public model-list response proves only that the catalog endpoint is
      // readable. It does not prove that model inference is anonymous.
      authRequired: true,
      authStatus: 'unknown',
      inferenceVerified: false,
      endpointHint: hasEndpointHint,
      sourceId: catalog.id,
      sourceUrl: catalog.url,
      observedAt: at,
      metadataDigest: digest(JSON.stringify({ id, tags: tags.slice(0, 64) })),
    }];
  });
}

function normalizeOpenAICompatible(catalog, payload, at) {
  const rows = Array.isArray(payload) ? payload : payload && payload.data;
  if (!Array.isArray(rows)) return [];
  return rows.slice(0, MAX_MODELS_PER_SOURCE).flatMap((row) => {
    const id = safeString(row && (row.id || row.name));
    if (!id || !/^[A-Za-z0-9_.:/-]+$/.test(id)) return [];
    const context = Number(row.context_length || row.context_window || row.max_model_len);
    return [{
      id: `${catalog.id}/${id}`,
      providerId: catalog.id,
      modelId: id,
      displayName: safeString(row.name || id, 512),
      capabilities: ['completion'],
      maxContextTokens: Number.isSafeInteger(context) && context > 0 ? context : null,
      costPerMillionTokens: null,
      freeStatus: 'unknown',
      authRequired: true,
      inferenceVerified: false,
      sourceId: catalog.id,
      sourceUrl: catalog.url,
      observedAt: at,
      metadataDigest: digest(JSON.stringify({ id, context })),
    }];
  });
}

function normalizeProviderDirectory(payload, catalog, at) {
  const rows = Array.isArray(payload) ? payload
    : payload && Array.isArray(payload.providers) ? payload.providers
      : payload && Array.isArray(payload.data) ? payload.data : [];
  return rows.slice(0, 128).flatMap((row) => {
    const id = safeString(typeof row === 'string' ? row : row && (row.id || row.slug || row.name), 128);
    if (!id || !/^[A-Za-z0-9_.-]+$/.test(id)) return [];
    return [{
      id,
      sourceId: catalog.id,
      sourceUrl: catalog.url,
      protocol: safeString(row && row.protocol, 64) ||
        (catalog.id === 'openrouter-providers' ? 'openai-compatible-via-openrouter' : null),
      accessMode: catalog.id === 'openrouter-providers' ? 'brokered' : 'catalog_declared',
      authRequired: row && typeof row.authRequired === 'boolean'
        ? row.authRequired : catalog.id === 'openrouter-providers',
      observedAt: at,
    }];
  });
}

function createInternetModelDiscovery(options = {}) {
  const fetchImpl = options.fetch || globalThis.fetch;
  if (typeof fetchImpl !== 'function') throw new TypeError('fetch is required');
  const fsApi = options.fs || fs;
  const filePath = options.filePath || null;
  const intervalMs = options.intervalMs === undefined ? 15 * 60 * 1000 : options.intervalMs;
  if (!Number.isSafeInteger(intervalMs) || intervalMs < 0 || intervalMs > 7 * 24 * 60 * 60 * 1000) {
    throw new TypeError('internet catalog interval is invalid');
  }
  let inventory = { version: 1, refreshedAt: null, sources: [], providers: [], models: [] };
  let inFlight = null;
  if (filePath) {
    try {
      const loaded = JSON.parse(fsApi.readFileSync(filePath, 'utf8'));
      const { checksum: savedChecksum, ...body } = loaded || {};
      if (loaded && loaded.version === 1 && Array.isArray(loaded.models) &&
          Array.isArray(loaded.sources) && Array.isArray(loaded.providers) &&
          savedChecksum === digest(JSON.stringify(body))) {
        inventory = body;
      } else if (loaded && loaded.version === 1 && Array.isArray(loaded.models) &&
          Array.isArray(loaded.sources) && savedChecksum === undefined &&
          loaded.models.length <= 8192 && loaded.sources.length <= 256) {
        // Upgrade the previous checksummed-less catalog format. This inventory
        // contains public catalog metadata only; it never authorizes a binding.
        inventory = {
          version: 1,
          refreshedAt: typeof loaded.refreshedAt === 'string' ? loaded.refreshedAt : null,
          sources: loaded.sources,
          providers: Array.isArray(loaded.providers) ? loaded.providers : [],
          models: loaded.models,
        };
        save();
      } else throw new Error('internet model inventory is corrupt');
    } catch (error) {
      if (error && error.code !== 'ENOENT') throw error;
    }
  }
  function save() {
    if (!filePath) return;
    const body = inventory;
    fsApi.mkdirSync(path.dirname(filePath), { recursive: true, mode: 0o700 });
    const temp = `${filePath}.${process.pid}.${crypto.randomBytes(6).toString('hex')}.tmp`;
    const fd = fsApi.openSync(temp, 'wx', 0o600);
    try {
      fsApi.writeFileSync(fd, JSON.stringify({ ...body, checksum: digest(JSON.stringify(body)) }));
      fsApi.fsyncSync(fd);
    } finally { fsApi.closeSync(fd); }
    fsApi.renameSync(temp, filePath);
  }
  async function fetchCatalog(catalog) {
    const started = Date.now();
    try {
      const response = await fetchImpl(catalog.url, {
        headers: { accept: 'application/json' },
        signal: AbortSignal.timeout(options.timeoutMs || 15_000),
      });
      if (!response || !response.ok) {
        const authRequired = response && [401, 403].includes(response.status);
        return { sourceId: catalog.id, url: catalog.url,
          status: authRequired ? 'auth_required' : 'unavailable',
          httpStatus: response && response.status || null, modelCount: 0, providerCount: 0,
          checkedAt: new Date().toISOString() };
      }
      const payload = await response.json();
      const at = new Date().toISOString();
      const providerCatalog = catalog.kind === 'inference-provider-registry';
      const models = providerCatalog ? [] : catalog.id === 'openrouter'
        ? normalizeOpenRouter(payload, at)
        : catalog.id === 'huggingface'
          ? normalizeHuggingFace(payload, at, catalog)
          : normalizeOpenAICompatible(catalog, payload, at);
      const providers = providerCatalog ? normalizeProviderDirectory(payload, catalog, at) : [];
      return {
        sourceId: catalog.id, url: catalog.url, status: 'available',
        httpStatus: response.status, modelCount: models.length,
        providerCount: providers.length,
        latencyMs: Date.now() - started, checkedAt: at, models, providers,
      };
    } catch (error) {
      return {
        sourceId: catalog.id, url: catalog.url, status: 'unavailable',
        httpStatus: null, modelCount: 0, latencyMs: Date.now() - started,
        checkedAt: new Date().toISOString(),
        errorClass: error && error.name === 'TimeoutError' ? 'timeout' : 'network_error',
      };
    }
  }
  async function refresh(force = false, discoveredSources = []) {
    if (inFlight) return inFlight;
    const discoveredCatalogs = dynamicCatalogs(discoveredSources);
    const previousSourceIds = new Set(inventory.sources.map((source) => source.sourceId));
    const hasNewSource = discoveredCatalogs.some((catalog) => !previousSourceIds.has(catalog.id));
    if (!force && inventory.refreshedAt && intervalMs > 0 &&
        Date.now() - Date.parse(inventory.refreshedAt) < intervalMs && !hasNewSource) return snapshot();
    inFlight = (async () => {
      const catalogMap = new Map();
      for (const catalog of [...CATALOGS, ...discoveredCatalogs]) {
        catalogMap.set(`${catalog.id}\0${catalog.url}`, catalog);
      }
      const results = await Promise.all(Array.from(catalogMap.values()).map(fetchCatalog));
      const models = results.flatMap((result) => (result.models || [])
        .map((model) => ({ ...model, catalogStatus: 'available' })));
      const availableKeys = new Set(models.map((model) =>
        `${model.sourceId}\0${model.modelId}`));
      for (const previous of inventory.models) {
        if (availableKeys.has(`${previous.sourceId}\0${previous.modelId}`)) continue;
        const source = results.find((item) => item.sourceId === previous.sourceId);
        if (previous.catalogStatus === 'removed' && source && source.status === 'available') {
          models.push(previous);
        } else if (!source || source.status !== 'available') {
          models.push({ ...previous, catalogStatus: 'stale' });
        } else {
          models.push({ ...previous, catalogStatus: 'removed', removedAt: new Date().toISOString() });
        }
      }
      const uniqueModels = new Map();
      for (const model of models) {
        const key = `${model.sourceId}\0${model.modelId}`;
        const previous = uniqueModels.get(key);
        if (!previous || model.catalogStatus === 'available') uniqueModels.set(key, model);
      }
      const providers = results.flatMap((result) => result.providers || []);
      inventory = {
        version: 1,
        refreshedAt: new Date().toISOString(),
        sources: results.map(({ models: _models, providers: _providers, ...source }) => source),
        providers,
        models: Array.from(uniqueModels.values()).slice(-8192),
      };
      save();
      return snapshot();
    })().finally(() => { inFlight = null; });
    return inFlight;
  }
  function snapshot() {
    return JSON.parse(JSON.stringify(inventory));
  }
  return Object.freeze({ refresh, snapshot, intervalMs });
}

module.exports = {
  createInternetModelDiscovery,
  normalizeOpenRouter,
  normalizeHuggingFace,
  normalizeOpenAICompatible,
  normalizeProviderDirectory,
  dynamicCatalogs,
  CATALOGS,
};

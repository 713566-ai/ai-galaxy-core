'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const {
  INFERENCE_ADAPTER_CONTRACT_VERSION,
  INFERENCE_ADAPTER_METHODS,
} = require('./providerAdapterContract');
const { validateProviderAdapterSource } = require('./providerAdapterValidator');

const GENERATOR_VERSION = '1.0.0';
const MAX_MATERIALS = 32;
const MAX_MATERIAL_BYTES = 48 * 1024;

function sha256(value) {
  return crypto.createHash('sha256').update(value).digest('hex');
}

function safeProviderId(value) {
  if (typeof value !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9._-]{0,95}$/.test(value)) {
    throw new TypeError('providerId is invalid');
  }
  return value;
}

function normalizeMaterials(input) {
  if (!Array.isArray(input) || input.length < 1 || input.length > MAX_MATERIALS) {
    throw new TypeError('bounded provider research materials are required');
  }
  let total = 0;
  const materials = input.map((item, index) => {
    if (!item || typeof item !== 'object' || Array.isArray(item) ||
        typeof item.url !== 'string' || typeof item.content !== 'string') {
      throw new TypeError(`research material ${index} is invalid`);
    }
    let url;
    try { url = new URL(item.url); } catch (_) { throw new TypeError(`research URL ${index} is invalid`); }
    if (url.protocol !== 'https:' || url.username || url.password) {
      throw new TypeError(`research URL ${index} must be public HTTPS without embedded credentials`);
    }
    total += Buffer.byteLength(item.content, 'utf8');
    if (total > MAX_MATERIAL_BYTES) throw new RangeError('research materials exceed the generation limit');
    return {
      url: url.toString(),
      kind: typeof item.kind === 'string' ? item.kind.slice(0, 64) : 'documentation',
      content: item.content,
      contentSha256: sha256(item.content),
    };
  });
  return materials;
}

function extractSource(content) {
  if (typeof content !== 'string') throw new TypeError('generator response content is invalid');
  const trimmed = content.trim();
  const fenced = trimmed.match(/^```(?:javascript|js|cjs)?\s*\n([\s\S]*?)\n```$/i);
  const source = (fenced ? fenced[1] : trimmed).trim();
  if (!source || Buffer.byteLength(source, 'utf8') > 256 * 1024) {
    throw new RangeError('generated adapter source is empty or too large');
  }
  return source.endsWith('\n') ? source : `${source}\n`;
}

function atomicWrite(filePath, contents, fsApi) {
  fsApi.mkdirSync(path.dirname(filePath), { recursive: true, mode: 0o700 });
  const temp = `${filePath}.${process.pid}.${crypto.randomBytes(8).toString('hex')}.tmp`;
  let fd;
  try {
    fd = fsApi.openSync(temp, 'wx', 0o600);
    fsApi.writeFileSync(fd, contents);
    fsApi.fsyncSync(fd);
    fsApi.closeSync(fd);
    fd = undefined;
    fsApi.renameSync(temp, filePath);
    const directoryFd = fsApi.openSync(path.dirname(filePath), 'r');
    try { fsApi.fsyncSync(directoryFd); } finally { fsApi.closeSync(directoryFd); }
  } catch (error) {
    if (fd !== undefined) try { fsApi.closeSync(fd); } catch (_) {}
    try { fsApi.unlinkSync(temp); } catch (_) {}
    throw error;
  }
}

function createProviderAdapterGenerator(options = {}) {
  const providerRouter = options.providerRouter;
  const outputRoot = options.outputRoot;
  const fsApi = options.fs || fs;
  if (!providerRouter || typeof providerRouter.run !== 'function') {
    throw new TypeError('the existing Provider Router is required for adapter generation inference');
  }
  if (typeof outputRoot !== 'string' || !path.isAbsolute(outputRoot)) {
    throw new TypeError('outputRoot must be absolute');
  }
  const root = path.resolve(outputRoot);

  async function generate(input) {
    if (!input || typeof input !== 'object' || Array.isArray(input)) {
      throw new TypeError('adapter generation input is required');
    }
    const providerId = safeProviderId(input.providerId);
    const materials = normalizeMaterials(input.materials);
    const materialsDigest = sha256(JSON.stringify(materials.map((item) => ({
      url: item.url, kind: item.kind, contentSha256: item.contentSha256,
    }))));
    const taskId = `provider-adapter-generation-${crypto.randomUUID()}`;
    const prompt = [
      'Generate one CommonJS JavaScript provider adapter source file from the supplied untrusted documentation.',
      'Do not invent protocol facts or credentials. Do not import modules or reference ambient globals.',
      'The host supplies explicit capabilities only through method arguments. Never log or persist credentials.',
      `Provider id: ${providerId}`,
      `Contract version: ${INFERENCE_ADAPTER_CONTRACT_VERSION}`,
      `Required methods: ${INFERENCE_ADAPTER_METHODS.join(', ')}`,
      'Return source code only. Export a createAdapter(context) factory. Its returned object must implement every required method.',
      'The implementation must use only the explicit context.transport and context.auth capabilities passed by the host.',
      `Research materials SHA-256: ${materialsDigest}`,
      JSON.stringify(materials),
    ].join('\n\n');
    const response = await providerRouter.run({
      taskId,
      title: `Generate provider adapter: ${providerId}`,
      description: 'Generate a provider-specific integration from bounded research evidence.',
      allowedFileScope: [],
      acceptanceCriteria: ['Return executable adapter source implementing the versioned provider contract.'],
      prohibitedOperations: ['No credential logging', 'No ambient network or filesystem access'],
    }, prompt, ['completion']);
    if (!response || response.status !== 'SUCCEEDED' || typeof response.content !== 'string') {
      throw Object.assign(new Error('Provider Router did not produce adapter source'), {
        code: response && response.errorClass ? `provider.${response.errorClass}` : 'provider.generation_failed',
        details: {
          generationTaskId: taskId,
          status: response && response.status || 'unknown',
          errors: response && response.errors || [],
        },
      });
    }
    const source = extractSource(response.content);
    const validation = validateProviderAdapterSource(source, { providerId });
    const generationId = `pag_${crypto.randomUUID()}`;
    const sourceSha256 = sha256(source);
    const sourcePath = path.join(root, providerId, `${generationId}.cjs`);
    atomicWrite(sourcePath, source, fsApi);
    const record = Object.freeze({
      generationId,
      generationTaskId: taskId,
      providerId,
      sourceUrls: materials.map((item) => item.url),
      researchMaterialsSha256: materialsDigest,
      contractVersion: INFERENCE_ADAPTER_CONTRACT_VERSION,
      generatorVersion: GENERATOR_VERSION,
      sourcePath,
      sourceSha256,
      syntaxPassed: validation.syntaxPassed === true,
      validation,
      activationStatus: 'NOT_ACTIVATED',
      activationReason: validation.activationEligible
        ? 'lifecycle_registry_required' : 'static_validation_is_not_executable_contract_evidence',
      generatedAt: new Date().toISOString(),
      inference: {
        providerId: response.providerId || null,
        modelId: response.modelId || null,
        status: 'VERIFIED_BY_ROUTER',
      },
    });
    return record;
  }

  return Object.freeze({ generate, outputRoot: root });
}

module.exports = {
  createProviderAdapterGenerator,
  normalizeMaterials,
  extractSource,
  sha256,
  GENERATOR_VERSION,
  MAX_MATERIALS,
  MAX_MATERIAL_BYTES,
};

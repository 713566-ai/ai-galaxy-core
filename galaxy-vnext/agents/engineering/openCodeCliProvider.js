'use strict';

const { spawn, spawnSync } = require('node:child_process');
const { createProviderAdapterSurface } = require('./providerAdapterContract');

const MAX_MODELS = 256;
const MODEL_ID = /^[A-Za-z0-9_-]{1,64}\/[A-Za-z0-9._:-]+(?:\/[A-Za-z0-9._:-]+)*(?:#[A-Za-z0-9._-]+)?$/;

function createOpenCodeCliProviders(options = {}) {
  const executable = options.executable || 'opencode';
  const spawnImpl = options.spawnSync || spawnSync;
  const configured = options.capabilitiesByModel || {};
  const modelPriorities = options.modelPriorities || {};
  if (typeof executable !== 'string' || !executable.trim() ||
      !configured || typeof configured !== 'object' || Array.isArray(configured) ||
      !modelPriorities || typeof modelPriorities !== 'object' || Array.isArray(modelPriorities)) {
    throw new TypeError('OpenCode provider configuration is invalid');
  }
  for (const [model, capabilities] of Object.entries(configured)) {
    if (!MODEL_ID.test(model) || !Array.isArray(capabilities) ||
        capabilities.length > 32 || capabilities.some((item) =>
          typeof item !== 'string' || !/^[a-z][a-z0-9-]{0,31}$/.test(item))) {
      throw new TypeError('OpenCode model capability map is invalid');
    }
  }
  for (const [model, priority] of Object.entries(modelPriorities)) {
    if (!MODEL_ID.test(model) || !Number.isFinite(priority) || priority < 0 || priority > 10000) {
      throw new TypeError('OpenCode model priority map is invalid');
    }
  }
  const knownProviderIds = Array.isArray(options.knownProviderIds)
    ? options.knownProviderIds : [];
  if (knownProviderIds.length > 64 || knownProviderIds.some((id) =>
    typeof id !== 'string' || !/^[A-Za-z0-9_-]{1,64}$/.test(id))) {
    throw new TypeError('known OpenCode provider IDs are invalid');
  }
  function discoverModels() {
    const result = spawnImpl(executable, ['models'], {
      shell: false,
      encoding: 'utf8',
      timeout: options.timeoutMs || 10000,
      maxBuffer: 128 * 1024,
      windowsHide: true,
    });
    if (result.error) throw Object.assign(new Error('OpenCode model discovery failed'), {
      code: result.error.code === 'ETIMEDOUT' ? 'provider.timeout' : 'provider.unavailable',
    });
    if (result.status !== 0 || typeof result.stdout !== 'string') {
      throw Object.assign(new Error('OpenCode model discovery returned an error'), {
        code: 'provider.unavailable',
      });
    }
    const lines = result.stdout.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
    if (lines.length > MAX_MODELS || lines.some((line) => !MODEL_ID.test(line))) {
      throw Object.assign(new Error('OpenCode model inventory is invalid'), {
        code: 'provider.invalid_response',
      });
    }
    return Array.from(new Set(lines));
  }
  function discoverAuth(providerId) {
    const result = spawnImpl(executable, ['auth', 'list'], {
      shell: false,
      encoding: 'utf8',
      timeout: options.timeoutMs || 10000,
      maxBuffer: 128 * 1024,
      windowsHide: true,
    });
    if (result.error || result.status !== 0 ||
        (typeof result.stdout !== 'string' && typeof result.stderr !== 'string')) {
      return { authenticated: null, metadataAvailable: false };
    }
    // Inspect only provider-name metadata; never expose or retain command output.
    const output = `${result.stdout || ''}\n${result.stderr || ''}`;
    const authenticated = output.split(/\r?\n/).some((line) =>
      new RegExp(`(^|[^A-Za-z0-9_-])${providerId}([^A-Za-z0-9_-]|$)`, 'i').test(line));
    return { authenticated, metadataAvailable: true };
  }
  const byProvider = new Map();
  for (const providerId of knownProviderIds) {
    if (providerId !== 'ollama') byProvider.set(providerId, []);
  }
  try {
    for (const model of discoverModels()) {
      const slash = model.indexOf('/');
      const providerId = model.slice(0, slash);
      if (providerId === 'ollama') continue;
      if (!byProvider.has(providerId)) byProvider.set(providerId, []);
    }
  } catch (error) {
    if (!error || !['provider.unavailable', 'provider.timeout'].includes(error.code)) throw error;
  }
  return Array.from(byProvider, ([providerId]) => {
    let authStatus = { authenticated: null, metadataAvailable: false };
    let discoveredModelCount = 0;
    const adapterSurface = createProviderAdapterSurface({
      providerId,
      features: {
        modelDiscovery: true,
        providerExecution: false,
        backendOperationIdentity: false,
        exactOperationLookup: false,
        exactOperationCancellation: false,
        authoritativeTerminalEvidence: false,
      },
    });
    return Object.freeze({
      id: providerId,
      async discover() {
        authStatus = discoverAuth(providerId);
        let currentlyAvailable;
        try { currentlyAvailable = discoverModels(); }
        catch (error) {
          if (error && ['provider.unavailable', 'provider.timeout'].includes(error.code)) {
            discoveredModelCount = 0;
            return [];
          }
          throw error;
        }
        const models = currentlyAvailable
          .filter((model) => model.startsWith(`${providerId}/`))
          .map((model) => {
            const modelId = model.slice(providerId.length + 1);
            const capabilities = Object.prototype.hasOwnProperty.call(configured, model)
              ? configured[model] : ['completion'];
            return {
              id: modelId,
              capabilities: Array.from(new Set(capabilities)),
              authRequired: true,
              authStatus: authStatus.authenticated === true ? 'connected' :
                authStatus.authenticated === false ? 'disconnected' : 'unknown',
              ...(Object.prototype.hasOwnProperty.call(modelPriorities, model)
                ? { priority: modelPriorities[model] } : {}),
            };
          });
        discoveredModelCount = models.length;
        if (authStatus.authenticated !== true) return [];
        return models;
      },
      routingStatus() {
        return {
          configured: true,
          discoveredModelCount,
          authenticated: authStatus.authenticated,
          authMetadataAvailable: authStatus.metadataAvailable,
        };
      },
      async execute(model, prompt, context = {}) {
        if (!model || typeof model.id !== 'string' || typeof prompt !== 'string' || !prompt.trim()) {
          throw Object.assign(new Error('OpenCode CLI inference input is invalid'), {
            code: 'provider.invalid_request',
          });
        }
        const requestedModel = `${providerId}/${model.id}`;
        const spawnImpl = options.spawn || spawn;
        const boundedPrompt = `${prompt}\n\nDo not read files, inspect directories, use tools, or run shell commands. Return only the requested source text.`;
        const argv = ['run', '--format', 'json', '--model', requestedModel];
        if (typeof context.sessionId === 'string' && /^ses_[A-Za-z0-9_-]{1,128}$/.test(context.sessionId)) {
          argv.push('--session', context.sessionId);
        }
        argv.push(boundedPrompt);
        return await new Promise((resolve, reject) => {
          let child;
          try {
            child = spawnImpl(executable, argv, {
              shell: false,
              cwd: options.cwd,
              env: { ...(options.processEnv || process.env), ...(context.env || {}) },
              stdio: ['ignore', 'pipe', 'pipe'],
              windowsHide: true,
            });
          } catch (_) {
            reject(Object.assign(new Error('OpenCode CLI inference failed to spawn'), {
              code: 'provider.unavailable', status: null,
            }));
            return;
          }
          let stdout = '';
          let stderr = '';
          let outputBytes = 0;
          let settled = false;
          const timeoutMs = options.executeTimeoutMs || 120000;
          const maxBytes = options.executeMaxBufferBytes || 1024 * 1024;
          const timer = setTimeout(() => {
            if (settled) return;
            settled = true;
            try { child.kill('SIGTERM'); } catch (_) {}
            reject(Object.assign(new Error('OpenCode CLI inference timed out'), {
              code: 'provider.timeout', status: null,
              details: { stdoutBytes: Buffer.byteLength(stdout), stderrBytes: Buffer.byteLength(stderr), timeoutMs },
            }));
          }, timeoutMs);
          child.stdout.on('data', (chunk) => {
            const text = Buffer.isBuffer(chunk) ? chunk.toString('utf8') : String(chunk);
            outputBytes += Buffer.byteLength(text, 'utf8');
            if (outputBytes <= maxBytes) stdout += text;
          });
          child.stderr.on('data', (chunk) => {
            const text = Buffer.isBuffer(chunk) ? chunk.toString('utf8') : String(chunk);
            if (Buffer.byteLength(stderr, 'utf8') + Buffer.byteLength(text, 'utf8') <= maxBytes) stderr += text;
          });
          child.on('error', (error) => {
            if (settled) return;
            settled = true;
            clearTimeout(timer);
            reject(Object.assign(new Error('OpenCode CLI inference process failed'), {
              code: 'provider.unavailable', status: null,
              details: { stdoutBytes: Buffer.byteLength(stdout), stderrBytes: Buffer.byteLength(stderr), errorCode: error && error.code || null },
            }));
          });
          child.on('close', (exitCode) => {
            if (settled) return;
            settled = true;
            clearTimeout(timer);
            let cliStatus = null;
            let cliMessage = null;
            let content = '';
            let sessionId = null;
            let finishReason = null;
            let inputTokenUsage = null;
            let outputTokenUsage = null;
            for (const line of stdout.split(/\r?\n/).filter(Boolean)) {
              let row;
              try { row = JSON.parse(line); } catch (_) { continue; }
              if (typeof row.sessionID === 'string') sessionId = row.sessionID;
              if (row && row.error) {
                cliStatus = Number.isInteger(row.error.status) ? row.error.status : cliStatus;
                cliMessage = typeof row.error.message === 'string' ? row.error.message : cliMessage;
              }
              if (row.part && row.part.type === 'text' && typeof row.part.text === 'string') content += row.part.text;
              if (row.part && row.part.type === 'step-finish') {
                finishReason = row.part.reason || finishReason;
                if (row.part.tokens) {
                  inputTokenUsage = Number.isFinite(row.part.tokens.input) ? row.part.tokens.input : inputTokenUsage;
                  outputTokenUsage = Number.isFinite(row.part.tokens.output) ? row.part.tokens.output : outputTokenUsage;
                }
              }
            }
            if (exitCode !== 0) {
              const authFailure = cliStatus === 401 || /missing or invalid api key|invalid_api_key|unauthorized/i.test(cliMessage || '') || /provider\.auth/i.test(stdout);
              reject(Object.assign(new Error(authFailure ? 'OpenCode provider authentication is invalid' : 'OpenCode CLI inference returned a failure'), {
                code: authFailure ? 'provider.auth_expired' : 'provider.provider_error',
                status: cliStatus || exitCode,
                details: {
                  cliExitStatus: exitCode,
                  httpStatus: cliStatus,
                  stdoutBytes: Buffer.byteLength(stdout),
                  stderrBytes: Buffer.byteLength(stderr),
                  stdoutPrefix: stdout.slice(0, 2048),
                  stderrPrefix: stderr.slice(0, 2048),
                },
              }));
              return;
            }
            if (!content.trim()) {
              reject(Object.assign(new Error('OpenCode CLI inference returned no text'), {
                code: 'provider.invalid_response', status: null,
                details: { stdoutBytes: Buffer.byteLength(stdout), sessionId, finishReason },
              }));
              return;
            }
            resolve({
              content: content.trim(), sessionId, finishReason,
              inputTokenUsage, outputTokenUsage,
              endpointUrl: 'opencode-cli://local-authenticated-profile', httpStatus: null,
            });
          });
        });
      },
      ...adapterSurface,
    });
  });
}

module.exports = { createOpenCodeCliProviders, MAX_MODELS, MODEL_ID };

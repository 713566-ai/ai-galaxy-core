'use strict';

// Owns per-account OpenCode data directories and service processes. Credentials
// are created only by OpenCode's own auth CLI and never enter this registry.
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn, spawnSync } = require('node:child_process');
const { createManagedLocalService } = require('./managedLocalService');

const PROVIDER_ID = /^[A-Za-z0-9_-]{1,64}$/;
const SERVICE_PROFILE_ID = /^ocp_[a-f0-9]{24}$/;
const ACCOUNT_REF = /^acctref_[a-f0-9]{32}$/;
const MODEL_REF = /^[A-Za-z0-9_-]{1,64}\/[A-Za-z0-9._:-]+(?:\/[A-Za-z0-9._:-]+)*(?:#[A-Za-z0-9._-]+)?$/;
const MAX_ACCOUNTS = 128;

function safeError(error) {
  const code = error && typeof error.code === 'string' ? error.code : 'account_operation_failed';
  return /^[A-Za-z0-9_.:-]{1,96}$/.test(code) ? code : 'account_operation_failed';
}

function atomicWrite(filePath, value, fsApi) {
  const dir = path.dirname(filePath);
  fsApi.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const temp = `${filePath}.${process.pid}.${crypto.randomBytes(8).toString('hex')}.tmp`;
  let fd;
  try {
    fd = fsApi.openSync(temp, 'wx', 0o600);
    fsApi.writeFileSync(fd, JSON.stringify(value));
    fsApi.fsyncSync(fd);
    fsApi.closeSync(fd);
    fd = undefined;
    fsApi.renameSync(temp, filePath);
  } catch (error) {
    if (fd !== undefined) try { fsApi.closeSync(fd); } catch (_) {}
    try { fsApi.unlinkSync(temp); } catch (_) {}
    throw error;
  }
}
function checksum(value) {
  return crypto.createHash('sha256').update(JSON.stringify(value)).digest('hex');
}

function createOpenCodeAccountManager(options = {}) {
  const fsApi = options.fs || fs;
  const spawnSyncImpl = options.spawnSync || spawnSync;
  const spawnImpl = options.spawn || spawn;
  const executable = options.executable || 'opencode';
  const root = path.resolve(options.root || path.join(os.homedir(), '.local', 'share', 'galaxy', 'opencode-accounts'));
  const registryPath = path.join(root, 'accounts.json');
  const apiHost = '127.0.0.1';
  const portBase = options.portBase === undefined ? 42000 : options.portBase;
  if (typeof executable !== 'string' || !executable.trim() ||
      !Number.isInteger(portBase) || portBase < 1024 || portBase > 64000) {
    throw new TypeError('OpenCode account manager configuration is invalid');
  }
  fsApi.mkdirSync(root, { recursive: true, mode: 0o700 });
  try { fsApi.chmodSync(root, 0o700); } catch (_) {}
  const services = new Map();
  const servicePasswords = new Map();
  const authChildren = new Map();
  let closed = false;
  let state = { version: 1, accounts: [] };

  function validateAccount(account) {
    if (!account || typeof account !== 'object' || Array.isArray(account) ||
        !ACCOUNT_REF.test(account.accountRef || '') ||
        (account.providerId !== null && !PROVIDER_ID.test(account.providerId || '')) ||
        (account.providerId === null && account.authStatus !== 'pending' && account.authStatus !== 'unknown') ||
        !SERVICE_PROFILE_ID.test(account.serviceProfileId || '') ||
        !['pending', 'connected', 'disconnected', 'error', 'unknown'].includes(account.authStatus) ||
        !['available', 'unavailable', 'starting', 'unknown'].includes(account.serviceStatus) ||
        !Array.isArray(account.availableModels) || account.availableModels.length > 256 ||
        account.availableModels.some((model) => typeof model !== 'string' || !MODEL_REF.test(model)) ||
        (account.quotaStatus !== null && !['available', 'exhausted', 'unknown'].includes(account.quotaStatus)) ||
        (account.lastVerifiedAt !== null && (typeof account.lastVerifiedAt !== 'string' ||
          !Number.isFinite(Date.parse(account.lastVerifiedAt)))) ||
        (account.lastError !== null && (typeof account.lastError !== 'string' ||
          !/^[A-Za-z0-9_.:-]{1,96}$/.test(account.lastError))) ||
        !Number.isFinite(Date.parse(account.createdAt)) || !Number.isFinite(Date.parse(account.updatedAt))) {
      throw new Error('account registry record is invalid');
    }
  }

  function save() {
    if (state.accounts.length > MAX_ACCOUNTS) throw new RangeError('account registry is full');
    const refs = new Set();
    const profiles = new Set();
    for (const account of state.accounts) {
      validateAccount(account);
      if (refs.has(account.accountRef) || profiles.has(account.serviceProfileId)) {
        throw new Error('account registry identity collision');
      }
      refs.add(account.accountRef);
      profiles.add(account.serviceProfileId);
    }
    atomicWrite(registryPath, { ...state, checksum: checksum(state) }, fsApi);
  }

  try {
    const saved = JSON.parse(fsApi.readFileSync(registryPath, 'utf8'));
    if (!saved || saved.version !== 1 || !Array.isArray(saved.accounts) ||
        saved.accounts.length > MAX_ACCOUNTS) {
      throw new Error('account registry schema is invalid');
    }
    // The original empty registry was a two-field bootstrap document. It
    // contains no account or credential references to authenticate, so it can
    // be upgraded once to the checksummed durable format. Never bless an
    // unchecked non-empty registry.
    if (typeof saved.checksum !== 'string') {
      if (saved.accounts.length !== 0 || Object.keys(saved).some((key) =>
        !['version', 'accounts'].includes(key))) {
        throw new Error('account registry checksum is missing');
      }
      state = { version: 1, accounts: [] };
      save();
    } else {
    const { checksum: savedChecksum, ...body } = saved;
    if (savedChecksum !== checksum(body)) throw new Error('account registry checksum is invalid');
    state = body;
    save();
    }
  } catch (error) {
    if (!error || error.code !== 'ENOENT') throw error;
    save();
  }

  function account(accountRef) {
    return state.accounts.find((item) => item.accountRef === accountRef) || null;
  }

  function profilePaths(item) {
    const profileRoot = path.join(root, item.serviceProfileId);
    return {
      profileRoot,
      dbPath: path.join(profileRoot, 'opencode.db'),
      home: path.join(profileRoot, 'home'),
      config: path.join(profileRoot, 'config'),
      data: path.join(profileRoot, 'data'),
      state: path.join(profileRoot, 'state'),
      cache: path.join(profileRoot, 'cache'),
      temp: path.join(profileRoot, 'tmp'),
      servicePasswordPath: path.join(profileRoot, 'service-password'),
    };
  }

  function servicePassword(item) {
    let value = servicePasswords.get(item.serviceProfileId);
    if (value) return value;
    const filePath = profilePaths(item).servicePasswordPath;
    try { value = fsApi.readFileSync(filePath, 'utf8').trim(); }
    catch (error) {
      if (error.code !== 'ENOENT') throw error;
      value = crypto.randomBytes(32).toString('base64url');
      fsApi.writeFileSync(filePath, value, { flag: 'wx', mode: 0o600 });
    }
    if (!/^[A-Za-z0-9_-]{32,128}$/.test(value)) {
      throw new Error('profile service credential is malformed');
    }
    servicePasswords.set(item.serviceProfileId, value);
    return value;
  }

  function profileEnv(item) {
    const paths = profilePaths(item);
    return {
      PATH: process.env.PATH || '',
      HOME: paths.home,
      XDG_CONFIG_HOME: paths.config,
      XDG_DATA_HOME: paths.data,
      XDG_STATE_HOME: paths.state,
      XDG_CACHE_HOME: paths.cache,
      OPENCODE_DB: paths.dbPath,
      OPENCODE_SERVER_PASSWORD: servicePassword(item),
      ...(process.env.LANG ? { LANG: process.env.LANG } : {}),
      ...(process.env.TERM ? { TERM: process.env.TERM } : {}),
      TMPDIR: paths.temp,
    };
  }

  function serviceFor(item) {
    let service = services.get(item.accountRef);
    if (service) return service;
    const paths = profilePaths(item);
    for (const dir of [paths.profileRoot, paths.home, paths.config, paths.data, paths.state, paths.cache, paths.temp]) {
      fsApi.mkdirSync(dir, { recursive: true, mode: 0o700 });
      try { fsApi.chmodSync(dir, 0o700); } catch (_) {}
    }
    service = createManagedLocalService({
      id: `opencode-profile-${item.serviceProfileId.slice(-12)}`,
      executable,
      args: ['serve', '--hostname', apiHost, '--port', String(item.port)],
      env: profileEnv(item),
      healthUrl: `http://${apiHost}:${item.port}/openapi.json`,
      healthHeaders: {
        authorization: `Basic ${Buffer.from(`opencode:${servicePassword(item)}`, 'utf8').toString('base64')}`,
      },
      statePath: path.join(paths.profileRoot, 'service.json'),
      ...(options.lifecycleOptions || {}),
    });
    services.set(item.accountRef, service);
    return service;
  }

  function runCli(args, env, timeout = 15000) {
    const result = spawnSyncImpl(executable, args, {
      shell: false, encoding: 'utf8', timeout, maxBuffer: 256 * 1024,
      windowsHide: true, env,
    });
    if (result.error || result.status !== 0) {
      const error = new Error('OpenCode account command failed');
      error.code = result.error && result.error.code === 'ETIMEDOUT'
        ? 'account.command_timeout' : 'account.command_unavailable';
      throw error;
    }
    return typeof result.stdout === 'string' ? result.stdout : '';
  }

  function authenticatedProviders(env) {
    // auth list is OpenCode's documented read-only account interface. Its raw
    // output is inspected in memory only and is never returned or persisted.
    let output;
    try { output = runCli(['auth', 'list', '--format', 'json', '--standalone'], env); }
    catch (_) { return null; }
    let entries;
    try { entries = JSON.parse(output); } catch (_) { return null; }
    if (!Array.isArray(entries)) return null;
    return Array.from(new Set(entries.flatMap((entry) => {
      if (!entry || typeof entry !== 'object') return [];
      return [entry.provider, entry.providerId, entry.providerID, entry.integrationId, entry.id]
        .filter((value) => typeof value === 'string' && PROVIDER_ID.test(value));
    })));
  }

  function discoverModels(providerId, env) {
    let output;
    try { output = runCli(['models', '--standalone'], env); }
    catch (_) { return []; }
    return Array.from(new Set(output.split(/\r?\n/).map((line) => line.trim())
      .filter((line) => MODEL_REF.test(line) && line.startsWith(`${providerId}/`)))).slice(0, 256);
  }

  function discoverProviders() {
    const catalogRoot = path.join(root, 'provider-catalog');
    const env = {
      PATH: process.env.PATH || '',
      HOME: path.join(catalogRoot, 'home'),
      XDG_CONFIG_HOME: path.join(catalogRoot, 'config'),
      XDG_DATA_HOME: path.join(catalogRoot, 'data'),
      XDG_STATE_HOME: path.join(catalogRoot, 'state'),
      XDG_CACHE_HOME: path.join(catalogRoot, 'cache'),
      TMPDIR: path.join(catalogRoot, 'tmp'),
      OPENCODE_DB: path.join(catalogRoot, 'opencode.db'),
      ...(process.env.LANG ? { LANG: process.env.LANG } : {}),
      ...(process.env.TERM ? { TERM: process.env.TERM } : {}),
    };
    for (const dir of [env.HOME, env.XDG_CONFIG_HOME, env.XDG_DATA_HOME, env.XDG_STATE_HOME, env.XDG_CACHE_HOME, env.TMPDIR]) {
      fsApi.mkdirSync(dir, { recursive: true, mode: 0o700 });
    }
    const output = runCli(['models', '--standalone'], env, 30000);
    const models = Array.from(new Set(output.split(/\r?\n/).map((line) => line.trim())
      .filter((line) => MODEL_REF.test(line)))).slice(0, 2048);
    const catalog = new Map();
    for (const model of models) {
      const providerId = model.slice(0, model.indexOf('/'));
      let entry = catalog.get(providerId);
      if (!entry) {
        entry = {
          providerId,
          modelCount: 0,
          models: [],
          source: 'opencode-model-catalog',
          endpointAvailable: null,
          authRequired: null,
          freeStatus: 'unknown',
          quotaStatus: 'unknown',
          inferenceVerified: null,
        };
        catalog.set(providerId, entry);
      }
      entry.modelCount += 1;
      entry.models.push(model);
    }
    return Array.from(catalog.values()).sort((a, b) =>
      a.providerId.localeCompare(b.providerId));
  }

  async function createProfile(input = {}) {
    if (closed) throw new Error('account manager is closed');
    if (!input || (input.providerId !== undefined && !PROVIDER_ID.test(input.providerId || ''))) {
      throw new TypeError('providerId is invalid');
    }
    if (state.accounts.length >= MAX_ACCOUNTS) throw new RangeError('account registry is full');
    const accountRef = `acctref_${crypto.randomBytes(16).toString('hex')}`;
    const serviceProfileId = `ocp_${crypto.randomBytes(12).toString('hex')}`;
    const usedPorts = new Set(state.accounts.map((item) => item.port));
    let port = portBase + (state.accounts.length % 1000);
    while (usedPorts.has(port)) port += 1;
    const at = new Date().toISOString();
    const item = {
      accountRef, providerId: input.providerId || null, serviceProfileId, port,
      authStatus: 'pending', serviceStatus: 'unknown', availableModels: [],
      quotaStatus: null, inferenceStatus: 'unverified',
      quotaRetryAfter: null, inferenceVerifiedAt: null, lastVerifiedAt: null, lastError: null,
      createdAt: at, updatedAt: at,
    };
    state.accounts.push(item);
    save();
    try {
      await serviceFor(item).ensureAvailable();
      await refreshOne(item);
    } catch (error) {
      item.serviceStatus = 'unavailable';
      item.lastError = safeError(error);
      item.updatedAt = new Date().toISOString();
      save();
    }
    return publicAccount(item);
  }

  function publicAccount(item) {
    return {
      accountRef: item.accountRef,
      providerId: item.providerId,
      serviceProfileId: item.serviceProfileId,
      authStatus: item.authStatus,
      serviceStatus: item.serviceStatus,
      availableModels: item.availableModels.slice(),
      quotaStatus: item.quotaStatus,
      quotaRetryAfter: item.quotaRetryAfter || null,
      inferenceStatus: item.inferenceStatus || 'unverified',
      inferenceVerifiedAt: item.inferenceVerifiedAt || null,
      lastVerifiedAt: item.lastVerifiedAt,
      lastError: item.lastError,
      createdAt: item.createdAt,
      updatedAt: item.updatedAt,
    };
  }

  async function refreshOne(item) {
    const service = serviceFor(item);
    const status = await service.ensureAvailable();
    item.serviceStatus = status.health === 'available' && status.owned === true
      ? 'available' : 'unavailable';
    if (item.serviceStatus !== 'available') {
      item.authStatus = item.authStatus === 'pending' ? 'pending' : 'unknown';
      item.availableModels = [];
      item.lastError = 'service.unavailable';
    } else {
      const env = profileEnv(item);
      const providers = authenticatedProviders(env);
      if (providers === null) {
        item.authStatus = 'unknown';
        item.availableModels = [];
        item.lastError = 'auth.status_unknown';
      } else {
        if (item.quotaStatus === 'exhausted' && item.quotaRetryAfter &&
            Date.parse(item.quotaRetryAfter) <= Date.now()) {
          item.quotaStatus = null;
          item.quotaRetryAfter = null;
          item.inferenceStatus = 'unverified';
        }
        if (!item.providerId && providers.length === 1) item.providerId = providers[0];
        if (!item.providerId && providers.length > 1) {
          item.authStatus = 'unknown';
          item.availableModels = [];
          item.lastError = 'auth.multiple_providers_in_profile';
        } else {
          const authenticated = item.providerId ? providers.includes(item.providerId) : false;
          item.authStatus = authenticated ? 'connected'
            : item.authStatus === 'pending' ? 'pending' : 'disconnected';
          item.availableModels = authenticated ? discoverModels(item.providerId, env) : [];
          item.lastError = null;
        }
      }
    }
    item.lastVerifiedAt = new Date().toISOString();
    item.updatedAt = item.lastVerifiedAt;
    save();
    return publicAccount(item);
  }

  async function refresh() {
    const results = [];
    for (const item of state.accounts) {
      try { results.push(await refreshOne(item)); }
      catch (error) {
        item.serviceStatus = 'unavailable';
        item.lastError = safeError(error);
        item.availableModels = [];
        item.lastVerifiedAt = new Date().toISOString();
        item.updatedAt = item.lastVerifiedAt;
        save();
        results.push(publicAccount(item));
      }
    }
    return results;
  }

  function startAuthentication(accountRef, method) {
    if (closed) throw new Error('account manager is closed');
    const item = account(accountRef);
    if (!item) throw new Error('account not found');
    if (method !== undefined && (typeof method !== 'string' || !/^[A-Za-z0-9_-]{1,64}$/.test(method))) {
      throw new TypeError('authentication method is invalid');
    }
    const key = item.accountRef;
    if (authChildren.has(key)) throw new Error('authentication is already running for this account');
    if (!process.stdin.isTTY || !process.stdout.isTTY) {
      return { started: false, reason: 'interactive_terminal_required', accountRef };
    }
    const args = item.providerId
      ? ['auth', 'login', item.providerId, '--standalone'] : ['auth', 'login', '--standalone'];
    if (method && item.providerId) args.push('--method', method);
    const child = spawnImpl(executable, args, {
      shell: false, env: profileEnv(item), stdio: 'inherit', windowsHide: true,
    });
    authChildren.set(key, child);
    child.once('exit', () => {
      authChildren.delete(key);
      refreshOne(item).catch(() => {});
    });
    child.once('error', () => authChildren.delete(key));
    return { started: true, accountRef, serviceProfileId: item.serviceProfileId };
  }

  async function startAll() {
    const out = [];
    for (const item of state.accounts) {
      try {
        const status = await serviceFor(item).ensureAvailable();
        out.push({ accountRef: item.accountRef, serviceStatus: status.health });
      } catch (error) {
        item.serviceStatus = 'unavailable';
        item.lastError = safeError(error);
        item.updatedAt = new Date().toISOString();
        save();
        out.push({ accountRef: item.accountRef, serviceStatus: 'unavailable' });
      }
    }
    return out;
  }

  function binding(accountRef, modelId) {
    const item = account(accountRef);
    if (!item || item.authStatus !== 'connected' || item.serviceStatus !== 'available' ||
        item.quotaStatus === 'exhausted' ||
        !item.availableModels.includes(`${item.providerId}/${modelId}`)) return null;
    return Object.freeze({
      providerId: item.providerId,
      modelId,
      accountRef: item.accountRef,
      serviceProfileId: item.serviceProfileId,
    });
  }

  function serviceForBinding(executionBinding) {
    if (!executionBinding || !ACCOUNT_REF.test(executionBinding.accountRef || '') ||
        !SERVICE_PROFILE_ID.test(executionBinding.serviceProfileId || '')) return null;
    const item = account(executionBinding.accountRef);
    if (!item || item.providerId !== executionBinding.providerId ||
        item.serviceProfileId !== executionBinding.serviceProfileId ||
        item.authStatus !== 'connected' || item.serviceStatus !== 'available' ||
        item.quotaStatus === 'exhausted' ||
        serviceFor(item).status().owned !== true) return null;
    return {
      accountRef: item.accountRef,
      serviceProfileId: item.serviceProfileId,
      apiBaseUrl: `http://${apiHost}:${item.port}`,
      env: profileEnv(item),
      service: serviceFor(item),
    };
  }

  function recordExecution(executionBinding, outcome) {
    if (!executionBinding || typeof outcome !== 'string') return false;
    const item = account(executionBinding.accountRef);
    if (!item || item.providerId !== executionBinding.providerId ||
        item.serviceProfileId !== executionBinding.serviceProfileId ||
        !binding(item.accountRef, executionBinding.modelId)) return false;
    if (outcome === 'quota_exhausted') {
      item.quotaStatus = 'exhausted';
      item.quotaRetryAfter = new Date(Date.now() + 15 * 60 * 1000).toISOString();
      item.inferenceStatus = 'quota_exhausted';
      item.lastError = 'provider.quota_exhausted';
      item.updatedAt = new Date().toISOString();
      save();
    } else if (outcome === 'succeeded') {
      item.inferenceStatus = 'verified_available';
      item.inferenceVerifiedAt = new Date().toISOString();
      item.quotaStatus = null;
      item.quotaRetryAfter = null;
      item.lastError = null;
      item.updatedAt = item.inferenceVerifiedAt;
      save();
    } else if (outcome === 'auth_expired') {
      item.authStatus = 'unknown';
      item.availableModels = [];
      item.inferenceStatus = 'unverified';
      item.lastError = 'auth.status_unknown';
      item.updatedAt = new Date().toISOString();
      save();
    } else if (outcome === 'rate_limited' || outcome === 'timeout' ||
        outcome === 'unavailable' || outcome === 'invalid_request' ||
        outcome === 'response_too_large' || outcome === 'provider_error') {
      item.inferenceStatus = outcome === 'rate_limited' ? 'rate_limited' : 'unverified';
      item.updatedAt = new Date().toISOString();
      save();
    } else {
      return false;
    }
    return true;
  }

  async function close() {
    closed = true;
    for (const child of authChildren.values()) {
      try { child.kill('SIGTERM'); } catch (_) {}
    }
    authChildren.clear();
    for (const service of services.values()) {
      try { await service.close(); } catch (_) {}
    }
    services.clear();
    servicePasswords.clear();
  }

  return Object.freeze({
    createProfile,
    startAuthentication,
    discoverProviders,
    refresh,
    startAll,
    list: () => state.accounts.map(publicAccount),
    get: (accountRef) => {
      const item = account(accountRef);
      return item ? publicAccount(item) : null;
    },
    binding,
    serviceForBinding,
    recordExecution,
    close,
    registryPath,
  });
}

module.exports = {
  createOpenCodeAccountManager,
  ACCOUNT_REF,
  SERVICE_PROFILE_ID,
  PROVIDER_ID,
};

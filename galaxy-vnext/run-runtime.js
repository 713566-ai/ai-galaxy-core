'use strict';

const fs = require('fs');
const path = require('path');
const { Supervisor } = require('./runtime');

function writeJsonAtomic(filePath, obj) {
  const tmp = filePath + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(obj));
  fs.renameSync(tmp, filePath);
}

function readBoundedRegularFile(filePath, maxBytes, label) {
  if (typeof filePath !== 'string' || !path.isAbsolute(filePath)) {
    throw new Error(label + ' must be an absolute file path');
  }
  const resolved = path.resolve(filePath);
  const stat = fs.lstatSync(resolved);
  if (!stat.isFile() || stat.isSymbolicLink() || stat.size < 1 || stat.size > maxBytes) {
    throw new Error(label + ' must be a bounded regular file');
  }
  return fs.readFileSync(resolved, 'utf8');
}

function readSwarmBridgeConfig() {
  const enabled = process.env.GALAXY_SWARM_BRIDGE_ENABLED || '0';
  if (!['0', '1'].includes(enabled)) {
    throw new Error('GALAXY_SWARM_BRIDGE_ENABLED must be 0 or 1');
  }
  if (enabled !== '1') return null;
  const ownerPublicKeyFile = process.env.GALAXY_SWARM_OWNER_PUBLIC_KEY_FILE;
  if (!ownerPublicKeyFile) {
    throw new Error('GALAXY_SWARM_BRIDGE_ENABLED=1 requires GALAXY_SWARM_OWNER_PUBLIC_KEY_FILE');
  }
  const ownerPublicKeyPem = readBoundedRegularFile(
    ownerPublicKeyFile, 16 * 1024, 'GALAXY_SWARM_OWNER_PUBLIC_KEY_FILE'
  );
  let ownerKeys = {};
  if (process.env.GALAXY_SWARM_OWNER_KEYS_FILE) {
    const raw = readBoundedRegularFile(
      process.env.GALAXY_SWARM_OWNER_KEYS_FILE, 1024 * 1024, 'GALAXY_SWARM_OWNER_KEYS_FILE'
    );
    try { ownerKeys = JSON.parse(raw); }
    catch (_) { throw new Error('GALAXY_SWARM_OWNER_KEYS_FILE must contain valid JSON'); }
    if (!ownerKeys || typeof ownerKeys !== 'object' || Array.isArray(ownerKeys)) {
      throw new Error('GALAXY_SWARM_OWNER_KEYS_FILE must contain a nodeId-to-PEM JSON object');
    }
  }
  return {
    enabled: true,
    ownerPublicKeyPem,
    ownerKeys,
    ...(process.env.GALAXY_SWARM_CONSENT_FILE
      ? { consentFilePath: path.resolve(process.env.GALAXY_SWARM_CONSENT_FILE) } : {}),
    ...(process.env.GALAXY_SWARM_REVOCATION_LEDGER_FILE
      ? { revocationLedgerPath: path.resolve(process.env.GALAXY_SWARM_REVOCATION_LEDGER_FILE) } : {}),
    ...(process.env.GALAXY_SWARM_TASK_RECEIPT_FILE
      ? { taskReceiptFilePath: path.resolve(process.env.GALAXY_SWARM_TASK_RECEIPT_FILE) } : {}),
    ...(process.env.GALAXY_SWARM_DEFAULT_AGENT_ID
      ? { defaultAgentId: process.env.GALAXY_SWARM_DEFAULT_AGENT_ID } : {}),
    ...(process.env.GALAXY_SWARM_TASK_TIMEOUT_MS
      ? { taskTimeoutMs: Number(process.env.GALAXY_SWARM_TASK_TIMEOUT_MS) } : {}),
    ...(process.env.GALAXY_SWARM_TASK_RETRY_MS
      ? { taskRetryIntervalMs: Number(process.env.GALAXY_SWARM_TASK_RETRY_MS) } : {}),
    ...(process.env.GALAXY_SWARM_TASK_MAX_ATTEMPTS
      ? { taskMaxAttempts: Number(process.env.GALAXY_SWARM_TASK_MAX_ATTEMPTS) } : {}),
  };
}

async function main() {
  const dataDir = process.env.GALAXY_DATA_DIR || undefined;
  const runtimeSignalPath = process.env.GALAXY_RUNTIME_SIGNAL_PATH || (dataDir ? path.join(dataDir, 'runtime.signals.jsonl') : undefined);
  const runtimeStatusPath = process.env.GALAXY_RUNTIME_STATUS_PATH || (dataDir ? path.join(dataDir, 'runtime.status.json') : undefined);

  const engineeringEnabled = process.env.GALAXY_ENGINEERING_ENABLED === '1';
  if (process.env.GALAXY_ENGINEERING_ENABLED &&
      !['0', '1'].includes(process.env.GALAXY_ENGINEERING_ENABLED)) {
    throw new Error('GALAXY_ENGINEERING_ENABLED must be 0 or 1');
  }
  let engineeringControllerFactory = null;
  let engineeringApiToken = '';
  if (engineeringEnabled) {
    engineeringApiToken = process.env.GALAXY_ENGINEERING_API_TOKEN || '';
    const stateRoot = process.env.GALAXY_ENGINEERING_STATE_DIR;
    const workspaceRoot = process.env.GALAXY_ENGINEERING_WORKSPACE_DIR;
    if (engineeringApiToken.length < 32) {
      throw new Error('GALAXY_ENGINEERING_API_TOKEN must contain at least 32 characters');
    }
    if (!stateRoot || !path.isAbsolute(stateRoot) ||
        !workspaceRoot || !path.isAbsolute(workspaceRoot)) {
      throw new Error('engineering state/workspace directories must be explicitly configured as absolute paths outside galaxy-vnext');
    }
    let openCodeModelCapabilities = {};
    if (process.env.GALAXY_ENGINEERING_MODEL_CAPABILITIES) {
      try { openCodeModelCapabilities = JSON.parse(process.env.GALAXY_ENGINEERING_MODEL_CAPABILITIES); }
      catch (_) { throw new Error('GALAXY_ENGINEERING_MODEL_CAPABILITIES must be valid JSON'); }
      if (!openCodeModelCapabilities || typeof openCodeModelCapabilities !== 'object' ||
          Array.isArray(openCodeModelCapabilities)) {
        throw new Error('GALAXY_ENGINEERING_MODEL_CAPABILITIES must be a JSON object');
      }
    }
    const {
      createEngineeringRuntime,
      DEFAULT_PRIMARY_MODEL,
      DEFAULT_GPT_FALLBACK_MODELS,
    } = require('./agents/engineering/engineeringRuntimeFactory');
    const primaryModel = process.env.GALAXY_ENGINEERING_PRIMARY_MODEL || DEFAULT_PRIMARY_MODEL;
    const gptFallbackModels = process.env.GALAXY_ENGINEERING_GPT_FALLBACK_MODELS
      ? process.env.GALAXY_ENGINEERING_GPT_FALLBACK_MODELS.split(',').map((value) => value.trim()).filter(Boolean)
      : DEFAULT_GPT_FALLBACK_MODELS;
    const allowSecondaryProviders = process.env.GALAXY_ENGINEERING_ALLOW_SECONDARY_PROVIDERS || '0';
    if (!['0', '1'].includes(allowSecondaryProviders)) {
      throw new Error('GALAXY_ENGINEERING_ALLOW_SECONDARY_PROVIDERS must be 0 or 1');
    }
    engineeringControllerFactory = async () => createEngineeringRuntime({
      sourceRoot: __dirname,
      stateRoot: path.resolve(stateRoot),
      workspaceRoot: path.resolve(workspaceRoot),
      openCodeModelCapabilities,
      primaryModel,
      gptFallbackModels,
      allowSecondaryProviders: allowSecondaryProviders === '1',
      openCodeExecutable: process.env.GALAXY_OPENCODE_EXECUTABLE || 'opencode',
      openCodeApiUrl: process.env.GALAXY_OPENCODE_API_URL || undefined,
      ollamaBaseUrl: process.env.GALAXY_OLLAMA_URL || 'http://127.0.0.1:11434',
      maxStepsPerBatch: Number(process.env.GALAXY_ENGINEERING_MAX_STEPS || 8),
    });
  }
  const civilizationFlag = process.env.GALAXY_CIVILIZATION_ENABLED || '0';
  const compositionFlag = process.env.GALAXY_COMPOSITION_ROOT_ENABLED || '0';
  const networkFlag = process.env.GALAXY_NETWORK_ENABLED || '0';
  const swarmBridge = readSwarmBridgeConfig();
  if (![civilizationFlag, compositionFlag, networkFlag].every((value) => ['0', '1'].includes(value))) {
    throw new Error('GALAXY_CIVILIZATION_ENABLED, GALAXY_COMPOSITION_ROOT_ENABLED and GALAXY_NETWORK_ENABLED must be 0 or 1');
  }
  const compositionRootEnabled = civilizationFlag === '1' ||
    compositionFlag === '1' || networkFlag === '1' || Boolean(swarmBridge);
  let compositionRootFactory = null;
  if (compositionRootEnabled) {
    const { createCivilizationCompositionRoot } = require('./civilization/compositionRoot');
    const parseArray = (primaryName, legacyName) => {
      const raw = process.env[primaryName] || (legacyName ? process.env[legacyName] : '');
      if (!raw) return [];
      let value;
      try { value = JSON.parse(raw); }
      catch (_) { throw new Error(primaryName + ' must be valid JSON'); }
      if (!Array.isArray(value)) throw new Error(primaryName + ' must be a JSON array');
      return value;
    };
    const seedNodes = parseArray('GALAXY_NETWORK_SEEDS', 'GALAXY_NET_SEEDS');
    const legacyPeers = parseArray('GALAXY_NET_LEGACY_PEERS');
    const networkPortRaw = process.env.GALAXY_NETWORK_PORT !== undefined
      ? process.env.GALAXY_NETWORK_PORT
      : (process.env.GALAXY_NET_PORT !== undefined ? process.env.GALAXY_NET_PORT : '0');
    const networkPort = Number(networkPortRaw);
    if (!Number.isInteger(networkPort) || networkPort < 0 || networkPort > 65535) {
      throw new Error('GALAXY_NETWORK_PORT/GALAXY_NET_PORT must be an integer from 0 to 65535');
    }
    let legacyAgents = [];
    if (process.env.GALAXY_LEGACY_AGENTS_FILE) {
      const suppliedPath = process.env.GALAXY_LEGACY_AGENTS_FILE;
      if (!path.isAbsolute(suppliedPath)) {
        throw new Error('GALAXY_LEGACY_AGENTS_FILE must be an absolute path');
      }
      const legacyPath = path.resolve(suppliedPath);
      const stat = fs.statSync(legacyPath);
      if (!stat.isFile() || stat.size > 8 * 1024 * 1024) {
        throw new Error('GALAXY_LEGACY_AGENTS_FILE must be a file no larger than 8 MiB');
      }
      let legacyDocument;
      try { legacyDocument = JSON.parse(fs.readFileSync(legacyPath, 'utf8')); }
      catch (_) { throw new Error('GALAXY_LEGACY_AGENTS_FILE must contain valid JSON'); }
      legacyAgents = Array.isArray(legacyDocument) ? legacyDocument : legacyDocument.agents;
      if (!Array.isArray(legacyAgents)) {
        throw new Error('legacy agent JSON must be an array or an object with an agents array');
      }
    }
    compositionRootFactory = (rootOptions) => createCivilizationCompositionRoot({
      ...rootOptions,
      legacyAgents,
      enableDownstreamEventRoutes: true,
      startServices: ['galaxyNetwork', 'swarmNodeBridge'],
      ...(swarmBridge ? { swarmBridge } : {}),
      network: {
        host: process.env.GALAXY_NETWORK_HOST || process.env.GALAXY_NET_HOST || '127.0.0.1',
        port: networkPort,
        seedNodes,
        legacyPeers,
        refreshIntervalMs: Number(
          process.env.GALAXY_NETWORK_REFRESH_MS || process.env.GALAXY_NET_REFRESH_MS || 30000
        ),
      },
    });
  }

  const sup = new Supervisor({
    handleSignals: true,
    ...(compositionRootFactory ? { compositionRootFactory } : {}),
    serveHttp: process.env.GALAXY_SERVE_HTTP !== '0',
    backupOnStart: process.env.GALAXY_BACKUP_ON_START !== '0',
    backupOnStop: process.env.GALAXY_BACKUP_ON_STOP !== '0',
    autoTick: process.env.GALAXY_AUTO_TICK === '1',
    autoTickMs: Number(process.env.GALAXY_AUTO_TICK_MS || 1000),
    agentAutoRun: process.env.GALAXY_AGENTS_AUTO_RUN === '1',
    watchdogIntervalMs: Number(process.env.GALAXY_WATCHDOG_INTERVAL_MS || 2000),
    watchdogStallMs: Number(process.env.GALAXY_WATCHDOG_STALL_MS || 10000),
    runtimeSignalPath,
    ...(engineeringEnabled ? { engineeringControllerFactory, engineeringApiToken } : {}),
  });

  let healthTimer = null;
  const originalStop = sup.stop.bind(sup);
  sup.stop = async (...args) => {
    const result = await originalStop(...args);
    if (healthTimer) { clearInterval(healthTimer); healthTimer = null; }
    return result;
  };

  const status = await sup.start();
  const runtimeStatus = sup.status();
  if (runtimeStatusPath) writeJsonAtomic(runtimeStatusPath, runtimeStatus);
  console.log(JSON.stringify({
    ok: true, event: 'runtime.started', url: status.url, pid: status.pid,
    dataDir: status.dataDir, runtimeSignalPath, runtimeStatusPath,
    rootHealth: runtimeStatus.rootHealth || null,
  }));

  // Android/Termux friendly: keep process alive; graceful stop on SIGINT/SIGTERM handled by Supervisor.
  // In headless mode (serveHttp=0) all supervisor/watchdog timers are unref'd, so the
  // health timer must stay ref'd to keep the autonomous runtime alive.
  healthTimer = setInterval(() => {
    if (!sup.running) return;
    sup.checkHealth();
    if (runtimeStatusPath) {
      try { writeJsonAtomic(runtimeStatusPath, sup.status()); } catch (_) {}
    }
  }, Math.max(5000, Number(process.env.GALAXY_HEALTH_INTERVAL_MS || 10000)));
  if (sup.server) healthTimer.unref();
}

main().catch((e) => {
  console.error(JSON.stringify({ ok: false, error: { code: e.code || 'runtime.start_failed', message: e.message } }));
  process.exit(1);
});

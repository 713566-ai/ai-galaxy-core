'use strict';

const fs = require('fs');
const path = require('path');
const { Supervisor } = require('./runtime');

function writeJsonAtomic(filePath, obj) {
  const tmp = filePath + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(obj));
  fs.renameSync(tmp, filePath);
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
  const compositionFlag = process.env.GALAXY_COMPOSITION_ROOT_ENABLED || '0';
  const networkFlag = process.env.GALAXY_NETWORK_ENABLED || '0';
  if (!['0', '1'].includes(compositionFlag) || !['0', '1'].includes(networkFlag)) {
    throw new Error('GALAXY_COMPOSITION_ROOT_ENABLED and GALAXY_NETWORK_ENABLED must be 0 or 1');
  }
  const compositionRootEnabled = compositionFlag === '1' || networkFlag === '1';
  let compositionRootFactory = null;
  if (compositionRootEnabled) {
    const { createCivilizationCompositionRoot } = require('./civilization/compositionRoot');
    let seedNodes = [];
    let legacyPeers = [];
    if (process.env.GALAXY_NET_SEEDS) {
      try { seedNodes = JSON.parse(process.env.GALAXY_NET_SEEDS); }
      catch (_) { throw new Error('GALAXY_NET_SEEDS must be valid JSON'); }
      if (!Array.isArray(seedNodes)) throw new Error('GALAXY_NET_SEEDS must be a JSON array');
    }
    if (process.env.GALAXY_NET_LEGACY_PEERS) {
      try { legacyPeers = JSON.parse(process.env.GALAXY_NET_LEGACY_PEERS); }
      catch (_) { throw new Error('GALAXY_NET_LEGACY_PEERS must be valid JSON'); }
      if (!Array.isArray(legacyPeers)) throw new Error('GALAXY_NET_LEGACY_PEERS must be a JSON array');
    }
    const networkPort = process.env.GALAXY_NET_PORT === undefined ? 0 : Number(process.env.GALAXY_NET_PORT);
    if (!Number.isInteger(networkPort) || networkPort < 0 || networkPort > 65535) {
      throw new Error('GALAXY_NET_PORT must be an integer from 0 to 65535');
    }
    compositionRootFactory = (options) => createCivilizationCompositionRoot({
      ...options,
      startServices: networkFlag === '1' ? ['galaxyNetwork'] : [],
      network: {
        host: process.env.GALAXY_NET_HOST || '127.0.0.1',
        port: networkPort,
        seedNodes,
        legacyPeers,
        refreshIntervalMs: process.env.GALAXY_NET_REFRESH_MS === undefined
          ? 30_000
          : Number(process.env.GALAXY_NET_REFRESH_MS),
      },
    });
  }

  const civilizationEnabled = process.env.GALAXY_CIVILIZATION_ENABLED !== '0';
  if (process.env.GALAXY_CIVILIZATION_ENABLED &&
      !['0', '1'].includes(process.env.GALAXY_CIVILIZATION_ENABLED)) {
    throw new Error('GALAXY_CIVILIZATION_ENABLED must be 0 or 1');
  }
  let compositionRootFactory;
  if (civilizationEnabled) {
    const { createCivilizationCompositionRoot } = require('./civilization/compositionRoot');
    let seedNodes = [];
    if (process.env.GALAXY_NETWORK_SEEDS) {
      try { seedNodes = JSON.parse(process.env.GALAXY_NETWORK_SEEDS); }
      catch (_) { throw new Error('GALAXY_NETWORK_SEEDS must be a JSON array'); }
      if (!Array.isArray(seedNodes)) throw new Error('GALAXY_NETWORK_SEEDS must be a JSON array');
    }
    let legacyAgents = [];
    if (process.env.GALAXY_LEGACY_AGENTS_FILE) {
      const legacyPath = path.resolve(process.env.GALAXY_LEGACY_AGENTS_FILE);
      if (!path.isAbsolute(process.env.GALAXY_LEGACY_AGENTS_FILE)) {
        throw new Error('GALAXY_LEGACY_AGENTS_FILE must be an absolute path');
      }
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
      startServices: ['galaxyNetwork'],
      network: {
        host: process.env.GALAXY_NETWORK_HOST || '127.0.0.1',
        port: Number(process.env.GALAXY_NETWORK_PORT || 0),
        seedNodes,
        refreshIntervalMs: Number(process.env.GALAXY_NETWORK_REFRESH_MS || 30000),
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
    ...(compositionRootFactory ? { compositionRootFactory } : {}),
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
  if (runtimeStatusPath) writeJsonAtomic(runtimeStatusPath, sup.status());
  console.log(JSON.stringify({ ok: true, event: 'runtime.started', url: status.url, pid: status.pid, dataDir: status.dataDir, runtimeSignalPath, runtimeStatusPath }));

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

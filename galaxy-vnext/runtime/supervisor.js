'use strict';

const { SimulationKernel } = require('../kernel');
const { createServer } = require('../api/server');
const { createEngineeringServer } = require('../api/engineeringServer');
const config = require('../config/config');
const { computeDomainStateHash } = require('../domain/worldState');
const { BackupManager } = require('./backupManager');
const { HealthMonitor } = require('./healthMonitor');
const { Watchdog } = require('./watchdog');
const { RecoveryManager } = require('./recoveryManager');
const { RuntimeLog } = require('./runtimeLog');
const { AgentScheduler } = require('../agents/scheduler');

class Supervisor {
  constructor(options = {}) {
    this.cfg = { ...config, ...options };
    this.logger = options.logger || new RuntimeLog(options.logEntries || 200);
    this.kernel = null;
    this.compositionRoot = options.compositionRoot || null;
    this.compositionRootEnabled = !!(options.compositionRootFactory || options.compositionRoot);
    this.server = null;
    this.engineeringServer = null;
    this.engineeringController = null;
    this.engineeringExecutionService = null;
    this.engineeringAccountManager = null;
    this.internetModelDiscovery = null;
    this.internetSourceResearcher = null;
    this.engineeringProviderServices = [];
    this.engineeringRuntimeClose = null;
    this.engineeringControllerFactory = options.engineeringControllerFactory || null;
    this.engineeringApiToken = options.engineeringApiToken || '';
    this.url = null;
    this.running = false;
    this.starting = false;
    this.stopping = false;
    this.startedAt = null;
    this.stoppedAt = null;
    this.lastError = null;
    this.ticksExecuted = 0;
    this.autoTickTimer = null;
    this.shutdownRequested = false;
    this.lastRecoveryReport = null;
    this.lastBackup = null;
    this.lastSignal = null;
    this.agentScheduler = null;
    this.agentTickInFlight = false;
    this.agentCyclePromise = null;
    this.lastAgentReport = null;

    this.backup = new BackupManager(this.cfg.dataDir, {
      backupDir: this.cfg.backupDir,
      keep: this.cfg.backupKeep || 5,
      logger: this.logger,
    });
    this.recovery = new RecoveryManager(this.cfg.dataDir, { logger: this.logger });
    this.health = new HealthMonitor({
      logger: this.logger,
      dataDir: this.cfg.dataDir,
      getKernel: () => this.kernel,
    });
    this.watchdog = new Watchdog({
      logger: this.logger,
      intervalMs: this.cfg.watchdogIntervalMs || 2000,
      stallMs: this.cfg.watchdogStallMs || 10000,
      getKernel: () => this.kernel,
      onStall: async (info) => {
        // Detection only: mark unhealthy and emit external signal. NO second writer/restart here.
        this.lastError = { code: 'watchdog.stall', message: 'kernel progress stalled', details: info };
        this.health.status.ok = false;
        this.health.status.lastError = this.lastError;
        this._emitRuntimeSignal('stall_detected', info);
      },
    });

    this._signalHandlers = null;
  }

  async start() {
    if (this.running || this.starting) throw new Error('supervisor already running');
    this.starting = true;
    this.shutdownRequested = false;
    this.lastError = null;
    try {
      this.logger.info('supervisor', 'start requested', { dataDir: this.cfg.dataDir, port: this.cfg.port });
      // Recovery/diagnosis before opening kernel.
      if (this.compositionRootEnabled) {
        // Composition Root persists its kernel under <dataDir>/kernel.
        this.recovery = new RecoveryManager(require('path').join(this.cfg.dataDir, 'kernel'), { logger: this.logger });
      }
      this.lastRecoveryReport = this.recovery.recoverAndVerify();
      // Startup backup (consistent: no kernel writer yet).
      if (this.cfg.backupOnStart !== false) {
        try { this.lastBackup = this.backup.create('startup'); } catch (e) { this.logger.warn('supervisor', 'startup backup failed', { message: e.message }); }
      }

      if (this.compositionRootEnabled) {
        if (!this.compositionRoot) {
          this.compositionRoot = this.cfg.compositionRootFactory({
            dataDir: this.cfg.dataDir, seed: this.cfg.seed, worldId: this.cfg.worldId,
            tickStepMs: this.cfg.tickStepMs,
          });
        }
        if (!this.compositionRoot || typeof this.compositionRoot.initialize !== 'function' ||
            typeof this.compositionRoot.start !== 'function' || typeof this.compositionRoot.stop !== 'function') {
          throw new TypeError('compositionRoot must expose initialize(), start(), and stop()');
        }
        this.compositionRoot.initialize();
        await this.compositionRoot.start();
        this.kernel = this.compositionRoot.kernel ||
          (this.compositionRoot.services && this.compositionRoot.services.kernel) || null;
        if (!this.kernel) throw new Error('compositionRoot did not expose its kernel');
      } else {
        this.kernel = new SimulationKernel({ dataDir: this.cfg.dataDir }).init({
          seed: this.cfg.seed,
          worldId: this.cfg.worldId,
          tickStepMs: this.cfg.tickStepMs,
        });
      }
      if (this.cfg.agentAutoRun) {
        this.agentScheduler = new AgentScheduler(this.kernel, {
          maxAgents: this.cfg.agentAutoRunMaxAgents || undefined,
        });
      }

      if (this.cfg.serveHttp !== false) {
        if (!this.cfg.apiToken && !this.cfg.readOnly) {
          throw new Error('GALAXY_API_TOKEN is required for write mode; set GALAXY_READ_ONLY=1 for read-only mode');
        }
        this.server = createServer(this.kernel, { ...this.cfg, maxBodyBytes: 8192,
          ...(this.compositionRootEnabled ? { compositionRoot: this.compositionRoot } : {}) });
        await new Promise((resolve, reject) => {
          this.server.on('error', reject);
          this.server.listen(this.cfg.port, this.cfg.host, resolve);
        });
        const addr = this.server.address();
        this.url = `http://${addr.address}:${addr.port}`;
      }

      if (this.engineeringControllerFactory || this.engineeringApiToken) {
        if (typeof this.engineeringControllerFactory !== 'function' ||
            typeof this.engineeringApiToken !== 'string' || this.engineeringApiToken.length < 32) {
          throw new Error('engineering API requires an injected controller factory and a token of at least 32 characters');
        }
        const engineeringRuntime = await this.engineeringControllerFactory({
          dataDir: this.cfg.dataDir, kernel: this.kernel,
          compositionRoot: this.compositionRootEnabled ? this.compositionRoot : null,
        });
        // Share the same authorized provider/model gateway with Technology
        // Intelligence; never create a second provider router or credential path.
        const technologyIntelligence = this.compositionRootEnabled &&
          this.compositionRoot && this.compositionRoot.services
          ? this.compositionRoot.services.technologyIntelligence : null;
        if (technologyIntelligence &&
            typeof technologyIntelligence.setInferenceGateway === 'function' &&
            engineeringRuntime && engineeringRuntime.galaxyInferenceGateway) {
          technologyIntelligence.setInferenceGateway(
            engineeringRuntime.galaxyInferenceGateway,
            engineeringRuntime.inferenceResultStore || null
          );
        }
        if (engineeringRuntime && engineeringRuntime.controller) {
          this.engineeringController = engineeringRuntime.controller;
          this.engineeringExecutionService = engineeringRuntime.executionService || null;
          this.engineeringAccountManager = engineeringRuntime.accountManager || null;
          this.internetModelDiscovery = engineeringRuntime.internetModelDiscovery || null;
          this.internetSourceResearcher = engineeringRuntime.internetSourceResearcher || null;
          this.engineeringProviderServices = Array.isArray(engineeringRuntime.localServices)
            ? engineeringRuntime.localServices : [];
          this.engineeringRuntimeClose = typeof engineeringRuntime.close === 'function'
            ? engineeringRuntime.close.bind(engineeringRuntime) : null;
        } else {
          this.engineeringController = engineeringRuntime;
        }
        this.engineeringServer = createEngineeringServer(this.engineeringController, {
          token: this.engineeringApiToken,
          port: this.cfg.engineeringApiPort === undefined ? 0 : this.cfg.engineeringApiPort,
          executionService: this.engineeringExecutionService,
          accountManager: this.engineeringAccountManager,
          internetModelDiscovery: this.internetModelDiscovery,
          internetSourceResearcher: this.internetSourceResearcher,
        });
        await this.engineeringServer.listen();
        if (this.engineeringExecutionService &&
            typeof this.engineeringExecutionService.resumeRecovered === 'function') {
          const resumed = this.engineeringExecutionService.resumeRecovered();
          if (engineeringRuntime && engineeringRuntime.autoStart === true &&
              resumed && resumed.resumed !== true &&
              typeof this.engineeringExecutionService.start === 'function') {
            this.engineeringExecutionService.start();
          }
        }
      }

      this.running = true;
      this.startedAt = new Date().toISOString();
      this.stoppedAt = null;
      this.health.markStarted();
      this.health.check();
      this.watchdog.noteProgress(this.kernel.state.meta.tick, this.kernel.storageMeta.lastCommittedEventSeq);
      this.watchdog.start();
      this._installSignalHandlers();

      if ((this.cfg.autoTick && this.cfg.autoTickMs > 0 && this.cfg.systemToken) || this.agentScheduler) {
        this._startAutoTick();
      }

      this.logger.info('supervisor', 'started', { url: this.url, tick: this.kernel.state.meta.tick });
      return this.status();
    } catch (e) {
      this.lastError = { code: e.code || 'supervisor.start_failed', message: e.message };
      this.logger.error('supervisor', 'start failed', { message: e.message, code: e.code || null });
      await this._safeCleanupAfterFailedStart();
      throw e;
    } finally {
      this.starting = false;
    }
  }

  async _safeCleanupAfterFailedStart() {
    try { this.watchdog.stop(); } catch (_) {}
    try { await this._closeServer(); } catch (_) {}
    try { await this._closeEngineeringServer(); } catch (_) {}
    try {
      if (this.engineeringExecutionService) {
        await this.engineeringExecutionService.stop();
        this.engineeringExecutionService.close();
      } else if (this.engineeringController) this.engineeringController.stop();
    } catch (_) {}
    try { if (this.engineeringRuntimeClose) await this.engineeringRuntimeClose(); } catch (_) {}
    this.engineeringRuntimeClose = null;
    this.engineeringExecutionService = null;
    this.engineeringAccountManager = null;
    this.internetModelDiscovery = null;
    this.internetSourceResearcher = null;
    this.engineeringProviderServices = [];
    this.engineeringController = null;
    if (this.compositionRootEnabled && this.compositionRoot) {
      try { await this.compositionRoot.stop(); } catch (_) {}
    } else {
      try { if (this.kernel) this.kernel.close(); } catch (_) {}
    }
    this.kernel = null;
    this.running = false;
  }

  _installSignalHandlers() {
    if (this._signalHandlers || this.cfg.handleSignals === false) return;
    const handler = (signal) => {
      this.logger.warn('supervisor', `signal ${signal} received`);
      this.stop({ reason: `signal:${signal}` }).catch((e) => {
        this.logger.error('supervisor', 'shutdown after signal failed', { message: e.message });
      });
    };
    this._signalHandlers = { sigint: handler.bind(null, 'SIGINT'), sigterm: handler.bind(null, 'SIGTERM') };
    process.once('SIGINT', this._signalHandlers.sigint);
    process.once('SIGTERM', this._signalHandlers.sigterm);
  }

  _uninstallSignalHandlers() {
    if (!this._signalHandlers) return;
    process.removeListener('SIGINT', this._signalHandlers.sigint);
    process.removeListener('SIGTERM', this._signalHandlers.sigterm);
    this._signalHandlers = null;
  }

  _emitRuntimeSignal(kind, details = {}) {
    const signal = { kind, at: new Date().toISOString(), pid: process.pid, dataDir: this.cfg.dataDir, details };
    try {
      if (this.cfg.runtimeSignalPath) {
        require('fs').appendFileSync(this.cfg.runtimeSignalPath, JSON.stringify(signal) + '\n');
      }
    } catch (_) {}
    if (typeof this.cfg.onRuntimeSignal === 'function') {
      try { this.cfg.onRuntimeSignal(signal); } catch (_) {}
    }
    this.lastSignal = signal;
    return signal;
  }

  _startAutoTick() {
    if (this.autoTickTimer) return;
    this.autoTickTimer = setInterval(() => {
      if (!this.running || this.stopping) return;
      try {
        // Autonomous agent mode needs the world tick to advance so bounded per-tick
        // decision/action counters reset; supervisor advances it via kernel.submitCommand
        // with its own system auth (no agent privilege escalation).
        if (this.agentScheduler || (this.cfg.autoTick && this.cfg.autoTickMs > 0 && this.cfg.systemToken)) this.tick();
      } catch (e) {
        this.lastError = { code: e.code || 'runtime.tick_failed', message: e.message };
        this.logger.error('supervisor', 'auto-tick failed', { message: e.message, code: e.code || null });
      }
      if (this.agentScheduler) {
        this.runAgentCycle().catch((e) => {
          this.lastError = { code: e.code || 'runtime.agent_cycle_failed', message: e.message };
          this.logger.error('supervisor', 'agent cycle failed', { message: e.message, code: e.code || null });
        });
      }
    }, Math.max(100, Number(this.cfg.autoTickMs || 1000)));
    if (this.autoTickTimer.unref) this.autoTickTimer.unref();
  }

  _stopAutoTick() {
    if (this.autoTickTimer) clearInterval(this.autoTickTimer);
    this.autoTickTimer = null;
  }

  tick(authContext = null) {
    if (!this.running || !this.kernel) throw new Error('supervisor not running');
    const auth = authContext || {
      role: 'system', sourceKind: 'system', sourceId: 'supervisor', tokenId: 'system-token', scopes: ['system:tick'],
    };
    this.watchdog.beginTick({ type: 'system.advance_tick', tick: this.kernel.state.meta.tick });
    try {
      const r = this.kernel.tick(auth);
      this.ticksExecuted += 1;
      this.watchdog.endTick({ tick: this.kernel.state.meta.tick, seq: this.kernel.storageMeta.lastCommittedEventSeq });
      this.health.check();
      return r;
    } catch (e) {
      this.watchdog.endTick({ tick: this.kernel.state ? this.kernel.state.meta.tick : null, seq: this.kernel.storageMeta ? this.kernel.storageMeta.lastCommittedEventSeq : null });
      this.lastError = { code: e.code || 'runtime.tick_failed', message: e.message };
      throw e;
    }
  }

  runCommand(envelope, authContext) {
    if (!this.running || !this.kernel) throw new Error('supervisor not running');
    const r = this.kernel.submitCommand(envelope, authContext);
    this.watchdog.noteProgress(this.kernel.state.meta.tick, this.kernel.storageMeta.lastCommittedEventSeq);
    return r;
  }

  /** Runs one autonomous Phase 4 agent scheduling round through the kernel. */
  async runAgentCycle(options = {}) {
    if (!this.running || this.stopping || !this.kernel || !this.agentScheduler) return null;
    if (this.agentTickInFlight) return this.agentCyclePromise;
    this.agentTickInFlight = true;
    let cycle;
    cycle = (async () => {
      try {
        const report = await this.agentScheduler.runTick(options);
        this.lastAgentReport = report;
        if (this.kernel) {
          this.watchdog.noteProgress(this.kernel.state.meta.tick, this.kernel.storageMeta.lastCommittedEventSeq);
        }
        return report;
      } finally {
        this.agentTickInFlight = false;
        if (this.agentCyclePromise === cycle) this.agentCyclePromise = null;
      }
    })();
    this.agentCyclePromise = cycle;
    return cycle;
  }

  async _closeServer() {
    if (!this.server) return;
    const server = this.server;
    this.server = null;
    await new Promise((resolve) => server.close(() => resolve()));
  }

  async _closeEngineeringServer() {
    if (!this.engineeringServer) return;
    const server = this.engineeringServer;
    this.engineeringServer = null;
    await server.close();
  }

  async stop(options = {}) {
    if (this.stopping) return this.status();
    if (!this.running && !this.kernel && !this.server) return this.status();
    this.stopping = true;
    this.shutdownRequested = true;
    const reason = options.reason || 'manual';
    this.logger.info('supervisor', 'stop requested', { reason });
    try {
      this._stopAutoTick();
      if (this.agentCyclePromise) {
        try {
          await this.agentCyclePromise;
        } catch (error) {
          this.lastError = { code: error.code || 'runtime.agent_cycle_failed', message: error.message };
        }
      }
      this.watchdog.stop();
      this._uninstallSignalHandlers();
      await this._closeEngineeringServer();
      if (this.engineeringController) {
        try {
          if (this.engineeringExecutionService) {
            await this.engineeringExecutionService.stop();
            this.engineeringExecutionService.close();
          } else this.engineeringController.stop();
        } catch (error) {
          this.lastError = { code: error.code || 'engineering.stop_failed', message: error.message };
        }
        this.engineeringExecutionService = null;
        this.engineeringProviderServices = [];
        this.engineeringController = null;
      }
      if (this.engineeringRuntimeClose) {
        try { await this.engineeringRuntimeClose(); } catch (error) {
          this.lastError = { code: error.code || 'engineering.close_failed', message: error.message };
        }
        this.engineeringRuntimeClose = null;
      }
      this.engineeringAccountManager = null;
      this.internetModelDiscovery = null;
      this.internetSourceResearcher = null;
      await this._closeServer();
      // Final consistent backup before closing kernel/writer lock.
      if (this.kernel && this.cfg.backupOnStop !== false) {
        try { this.lastBackup = this.backup.create('shutdown'); } catch (e) { this.logger.warn('supervisor', 'shutdown backup failed', { message: e.message }); }
      }
      if (this.compositionRootEnabled && this.compositionRoot) {
        await this.compositionRoot.stop({ reason });
        this.kernel = null;
      } else if (this.kernel) {
        this.kernel.close();
        this.kernel = null;
      }
      this.agentScheduler = null;
      this.running = false;
      this.stoppedAt = new Date().toISOString();
      this.logger.info('supervisor', 'stopped', { reason });
      return this.status();
    } finally {
      this.stopping = false;
    }
  }

  async restart(options = {}) {
    await this.stop({ reason: options.reason || 'restart' });
    return this.start();
  }

  checkHealth() {
    const res = this.health.check();
    return res.status;
  }

  createBackup(label = 'manual') {
    if (this.running && this.kernel) {
      // Quiescent point: kernel calls are synchronous; no in-flight tx here.
      this.watchdog.noteProgress(this.kernel.state.meta.tick, this.kernel.storageMeta.lastCommittedEventSeq);
    }
    this.lastBackup = this.backup.create(label);
    return this.lastBackup;
  }

  status() {
    const kernelState = this.kernel && this.kernel.state ? {
      tick: this.kernel.state.meta.tick,
      simTimeMs: this.kernel.state.meta.simTimeMs,
      worldId: this.kernel.state.meta.worldId,
      domainStateHash: computeDomainStateHash(this.kernel.state),
      queueLength: this.kernel.storageMeta.commandQueue.length,
      lastCommittedEventSeq: this.kernel.storageMeta.lastCommittedEventSeq,
      baseSeq: this.kernel.storageMeta.baseSeq,
      scheduler: this.kernel.storageMeta.scheduler,
    } : null;
    const mem = process.memoryUsage();
    return {
      ok: this.running && !!this.kernel,
      running: this.running,
      starting: this.starting,
      stopping: this.stopping,
      pid: process.pid,
      startedAt: this.startedAt,
      stoppedAt: this.stoppedAt,
      uptimeMs: this.startedAt ? (Date.now() - Date.parse(this.startedAt)) : 0,
      url: this.url,
      dataDir: this.cfg.dataDir,
      ticksExecuted: this.ticksExecuted,
      lastError: this.lastError,
      lastSignal: this.lastSignal,
      lastBackup: this.lastBackup,
      lastRecovery: this.lastRecoveryReport ? { action: this.lastRecoveryReport.recovery.action, ok: this.lastRecoveryReport.ok, uncleanShutdownLikely: this.lastRecoveryReport.before.uncleanShutdownLikely } : null,
      health: this.health.snapshot(),
      ...(this.compositionRootEnabled && this.compositionRoot
        ? { rootHealth: this.compositionRoot.health() } : {}),
      watchdog: this.watchdog.snapshot(),
      memory: { rss: mem.rss, heapUsed: mem.heapUsed, heapTotal: mem.heapTotal, external: mem.external },
      agentAutonomy: {
        enabled: !!this.agentScheduler,
        lastReport: this.lastAgentReport,
      },
      engineeringControl: {
        enabled: !!this.engineeringServer,
        host: this.engineeringServer ? '127.0.0.1' : null,
        port: this.engineeringServer && this.engineeringServer.server.address()
          ? this.engineeringServer.server.address().port : null,
        executionService: this.engineeringExecutionService
          ? this.engineeringExecutionService.status() : null,
        providerServices: this.engineeringProviderServices.map((service) =>
          typeof service.status === 'function' ? service.status() : { health: 'unknown' }),
      },
      kernel: kernelState,
    };
  }
}

module.exports = { Supervisor };

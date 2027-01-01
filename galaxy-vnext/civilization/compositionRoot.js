'use strict';

const path = require('path');
const { SimulationKernel } = require('../kernel');
const { AgentScheduler } = require('../agents/scheduler');
const { createRealEconomy } = require('../economy/real-economy');
const { createBusinessBrain } = require('../economy/real-economy/business-brain');
const { createEconomicExpansion } = require('../economy/real-economy/economic-expansion');
const { createEconomicLearning } = require('../economy/real-economy/economic-learning');
const { createFinancialAutonomy } = require('../economy/real-economy/financial-autonomy');
const { createTechnologyIntelligence } = require('../technology-intelligence/engine');
const { CivilizationEventBus } = require('../events/civilizationEventBus');
const { KernelEventAdapter } = require('./kernelEventAdapter');
const { EconomicSubsystemIngress } = require('./ingress/economicSubsystemIngress');
const { TechnologySubsystemIngress } = require('./ingress/technologySubsystemIngress');
const { createPersistentCivilizationMemory } = require('./persistentMemory');
const { createCollectiveDecisionEngine } = require('./collectiveDecision');
const { createCollectiveKnowledge } = require('./collectiveKnowledge');
const { createCollectiveActionExecutor } = require('./collectiveActionExecutor');
const { createCollectiveGovernance } = require('./collectiveGovernance');
const { createCivilizationLearningCycle } = require('./learningCycle');
const { createCivilizationAgentDeployment } = require('./agentDeployment');
const { createCivilizationNetworkBridge } = require('./networkBridge');

const START_ORDER = Object.freeze([
  'kernel',
  'technologyIntelligence',
  'realEconomy',
  'financialAutonomy',
  'businessBrain',
  'economicLearning',
  'economicExpansion',
  'civilizationMemory',
  'agentScheduler',
  'collectiveDecisions',
  'collectiveKnowledge',
  'learningCycle',
  'collectiveActionExecutor',
  'collectiveGovernance',
]);

const DEFAULT_FACTORIES = Object.freeze({
  kernel: (options) => new SimulationKernel(options),
  agentScheduler: (kernel, options) => new AgentScheduler(kernel, options),
  realEconomy: (config) => createRealEconomy(config),
  financialAutonomy: (config, deps) => createFinancialAutonomy(config, deps),
  businessBrain: (config, deps) => createBusinessBrain(config, deps),
  economicLearning: (config, deps) => createEconomicLearning(config, deps),
  economicExpansion: (config, deps) => createEconomicExpansion(config, deps),
  technologyIntelligence: (config) => createTechnologyIntelligence(config),
  civilizationMemory: (config) => createPersistentCivilizationMemory(config),
  collectiveDecisions: (config) => createCollectiveDecisionEngine(config),
  collectiveKnowledge: (kernel, memory) => createCollectiveKnowledge({ kernel, memory }),
  collectiveActionExecutor: (scheduler, decisions) => createCollectiveActionExecutor({ scheduler, decisions }),
  collectiveGovernance: (decisions, executor) => createCollectiveGovernance({ decisions, executor }),
  learningCycle: (scheduler, memory, collectiveKnowledge) => createCivilizationLearningCycle({ scheduler, memory, collectiveKnowledge }),
  agentDeployment: (config, deps) => createCivilizationAgentDeployment({ ...config, scheduler: deps.scheduler }),
  networkBridge: (config) => createCivilizationNetworkBridge(config),
});

function statusMethod(service, names) {
  for (const name of names) {
    if (service && typeof service[name] === 'function') return service[name]();
  }
  return null;
}

class CivilizationCompositionRoot {
  #kernelTrustToken;

  constructor(options = {}) {
    this.options = { ...options };
    this.dataDir = path.resolve(options.dataDir || path.join(__dirname, '..', 'data', 'civilization'));
    this.factories = { ...DEFAULT_FACTORIES, ...(options.factories || {}) };
    this.services = { ...(options.services || {}) };
    for (const name of START_ORDER) {
      if (this.services[name] && typeof this.services[name] !== 'object') {
        throw new TypeError(`services.${name} must be an object`);
      }
      if (this.services[name] && typeof this.services[name].start === 'function' &&
          typeof this.services[name].stop !== 'function') {
        throw new TypeError(`services.${name} exposes start() but no stop()`);
      }
    }
    this.#kernelTrustToken = Object.freeze({});
    this.eventBus = options.eventBus || new CivilizationEventBus({
      ...(options.eventBusOptions || {}),
      kernelPublisherToken: this.#kernelTrustToken,
    });
    if (options.eventBus) this.eventBus.bindKernelPublisher(this.#kernelTrustToken);
    const ingressOptions = options.ingress || {};
    const constructedIngresses = [];
    try {
      const economic = new EconomicSubsystemIngress({
        ...(ingressOptions.economic || {}),
        dataDir: ingressOptions.economic && ingressOptions.economic.dataDir
          ? ingressOptions.economic.dataDir
          : path.join(this.dataDir, 'ingress'),
        kernelTrustToken: this.#kernelTrustToken,
      });
      constructedIngresses.push(economic);
      const technology = new TechnologySubsystemIngress({
        ...(ingressOptions.technology || {}),
        dataDir: ingressOptions.technology && ingressOptions.technology.dataDir
          ? ingressOptions.technology.dataDir
          : path.join(this.dataDir, 'ingress'),
        kernelTrustToken: this.#kernelTrustToken,
      });
      constructedIngresses.push(technology);
      this.ingresses = Object.freeze({ economic, technology });
    } catch (error) {
      for (const ingress of constructedIngresses) ingress._releaseStoreLock();
      throw error;
    }
    this.ingressUnsubscribers = new Map();
    this.kernelEventAdapter = null;
    this.eventIntegrationUnavailable = false;
    this.owned = new Set();
    this.startedServices = new Set();
    this.stoppedServices = new Set();
    this.state = 'created';
    this.lastError = null;
    this.lifecycle = [];
    this._stopPromise = null;
    this.lastIngressReplay = null;
    this.recoveryBlockedIngresses = new Map();
  }

  _record(action, service) {
    this.lifecycle.push({ action, service });
  }

  _make(name, ...args) {
    if (this.services[name]) return this.services[name];
    const factory = this.factories[name];
    if (typeof factory !== 'function') throw new TypeError(`factory ${name} is required`);
    const service = factory(...args);
    if (!service || typeof service !== 'object') throw new TypeError(`factory ${name} did not return a service object`);
    this.services[name] = service;
    this.owned.add(name);
    this._record('initialize', name);
    return service;
  }

  initialize() {
    if (this.state === 'initialized' || this.state === 'started' || this.state === 'degraded') {
      return this.getServices();
    }
    if (this.state === 'stopped') throw new Error('civilization root is stopped and cannot be reinitialized');
    if (this.state === 'initializing') throw new Error('civilization root initialization is already in progress');
    this.state = 'initializing';
    try {
      const kernel = this._make('kernel', { dataDir: path.join(this.dataDir, 'kernel') });
      if (!kernel.state && typeof kernel.init === 'function') {
        kernel.init({
          seed: this.options.seed,
          worldId: this.options.worldId,
          tickStepMs: this.options.tickStepMs,
        });
      }
      if (!kernel.state) throw new TypeError('kernel must expose initialized state');

      const technologyIntelligence = this._make('technologyIntelligence', {
        ...(this.options.configs && this.options.configs.technologyIntelligence),
        networkEnabled: false,
      });
      const realEconomy = this._make('realEconomy', {
        ...(this.options.configs && this.options.configs.realEconomy),
        dataDir: path.join(this.dataDir, 'real-economy'),
      });
      const financialAutonomy = this._make('financialAutonomy', {
        ...(this.options.configs && this.options.configs.financialAutonomy),
        dataDir: path.join(this.dataDir, 'financial-autonomy'),
        externalExecutionEnabled: false,
        emergencyStopExternal: true,
        allowedProviders: ['mock_sandbox_provider'],
      }, { realEconomy });
      const businessBrain = this._make('businessBrain', {
        ...(this.options.configs && this.options.configs.businessBrain),
        dataDir: path.join(this.dataDir, 'business-brain'),
      }, { realEconomy, techIntelligence: technologyIntelligence });
      const economicLearning = this._make('economicLearning', {
        ...(this.options.configs && this.options.configs.economicLearning),
        dataDir: path.join(this.dataDir, 'economic-learning'),
      }, { businessBrain, financialAutonomy });
      const economicExpansion = this._make('economicExpansion', {
        ...(this.options.configs && this.options.configs.economicExpansion),
        dataDir: path.join(this.dataDir, 'economic-expansion'),
        expansionPaused: this.options.configs &&
          this.options.configs.economicExpansion &&
          this.options.configs.economicExpansion.expansionPaused === true,
      }, { businessBrain, financialAutonomy, economicLearning });
      const civilizationMemory = this._make('civilizationMemory', {
        ...(this.options.civilizationMemory || {}),
        statePath: (this.options.civilizationMemory && this.options.civilizationMemory.statePath) ||
          path.join(this.dataDir, 'memory', 'civilization-memory.json'),
      });
      const agentScheduler = this._make('agentScheduler', kernel, {
        ...(this.options.agentScheduler || {}),
        civilizationMemory,
      });
      const collectiveDecisions = this._make('collectiveDecisions', {
        ...(this.options.collectiveDecisions || {}),
        statePath: (this.options.collectiveDecisions && this.options.collectiveDecisions.statePath) ||
          path.join(this.dataDir, 'decisions', 'collective-decisions.json'),
      });
      const collectiveKnowledge = this._make('collectiveKnowledge', kernel, civilizationMemory);
      const learningCycle = this._make('learningCycle', agentScheduler, civilizationMemory, collectiveKnowledge);
      const collectiveActionExecutor = this._make('collectiveActionExecutor', agentScheduler, collectiveDecisions);
      const collectiveGovernance = this._make('collectiveGovernance', collectiveDecisions, collectiveActionExecutor);
      const networkBridge = this.options.galaxyNetwork
        ? this._make('networkBridge', {
          network: this.options.galaxyNetwork,
          eventBus: kernel.eventBus,
          civilizationProvider: this.options.civilizationProvider || (() => {
            const state = kernel.getState();
            const counts = new Map();
            for (const agent of Object.values(
              state.agentCivilization && state.agentCivilization.agents || {}
            )) {
              if (!agent || !agent.identity || !agent.identity.empireId ||
                  !agent.lifecycle || agent.lifecycle.state !== 'active') continue;
              const empire = state.empires[agent.identity.empireId];
              if (!empire || !empire.civilizationId) continue;
              counts.set(empire.civilizationId, (counts.get(empire.civilizationId) || 0) + 1);
            }
            return Object.keys(state.civilizations || {}).sort().map(civilizationId => ({
              civilizationId,
              name: state.civilizations[civilizationId].name || civilizationId,
              agentCount: counts.get(civilizationId) || 0,
            }));
          }),
          agentProvider: this.options.agentProvider || (() => {
            const state = kernel.getState();
            const agents = state.agentCivilization && state.agentCivilization.agents || {};
            const factoryEntries = this.options.agentFactory &&
              this.options.agentFactory.registry &&
              typeof this.options.agentFactory.registry.list === 'function'
              ? this.options.agentFactory.registry.list() : [];
            const factoryById = new Map(factoryEntries.map(entry => [entry.id, entry]));
            const result = [];
            for (const worldAgent of Object.values(agents)) {
              if (!worldAgent || !worldAgent.id || !worldAgent.identity ||
                  !worldAgent.identity.empireId || !worldAgent.lifecycle ||
                  worldAgent.lifecycle.state !== 'active') continue;
              const empire = state.empires[worldAgent.identity.empireId];
              if (!empire || !empire.civilizationId) continue;
              const factoryEntry = factoryById.get(worldAgent.id);
              const skills = worldAgent.skills && typeof worldAgent.skills === 'object'
                ? Object.keys(worldAgent.skills).sort() : [];
              result.push({
                agentId: worldAgent.id,
                civilizationId: empire.civilizationId,
                role: factoryEntry && factoryEntry.role || worldAgent.identity.kind || 'agent',
                capabilities: factoryEntry && Array.isArray(factoryEntry.capabilities)
                  ? factoryEntry.capabilities : skills,
              });
            }
            return result.sort((a, b) => a.agentId.localeCompare(b.agentId));
          }),
        })
        : null;
      const agentDeployment = this.options.agentFactory
        ? this._make('agentDeployment', {
          agentFactory: this.options.agentFactory,
          networkBridge,
        }, { scheduler: agentScheduler })
        : null;

      // Bindings are exposed explicitly for inspection; no subsystem is cloned.
      this.dependencies = {
        financialAutonomy: { realEconomy },
        businessBrain: { realEconomy, technologyIntelligence },
        economicLearning: { businessBrain, financialAutonomy },
        economicExpansion: { businessBrain, financialAutonomy, economicLearning },
        agentScheduler: { kernel, civilizationMemory },
        civilizationMemory: { kernel, agentScheduler },
        collectiveDecisions: { kernel, eventBus: this.eventBus },
        learningCycle: { agentScheduler, kernel, civilizationMemory, collectiveKnowledge, collectiveActionExecutor },
        collectiveKnowledge: { kernel, civilizationMemory },
        collectiveActionExecutor: { agentScheduler, collectiveDecisions, civilizationMemory },
        collectiveGovernance: { collectiveDecisions, collectiveActionExecutor },
        ...(networkBridge ? { networkBridge: { galaxyNetwork: this.options.galaxyNetwork } } : {}),
        ...(agentDeployment ? { agentDeployment: { agentFactory: this.options.agentFactory, agentScheduler, kernel, networkBridge } } : {}),
      };
      this.state = 'initialized';
      return this.getServices();
    } catch (error) {
      this.lastError = { code: error.code || 'civilization.initialize_failed', message: error.message };
      this.state = 'failed';
      this._cleanupOwned();
      throw error;
    }
  }

  start() {
    if (this.state === 'started') return this.health();
    if (this.state !== 'initialized' && this.state !== 'degraded') {
      throw new Error(`cannot start civilization root from state ${this.state}`);
    }
    const started = [];
    try {
      if (this.services.networkBridge && typeof this.services.networkBridge.start === 'function') {
        this.services.networkBridge.start();
        this.startedServices.add('networkBridge');
        started.push('networkBridge');
        this._record('start', 'networkBridge');
      }
      if (typeof this.eventBus.start === 'function') this.eventBus.start();
      this._startEventIntegration();
      // Existing subsystem factories expose no start lifecycle, and autonomous
      // work remains opt-in even for an injected service that does expose one.
      if (this.options.startLifecycleServices === true) {
        for (const name of START_ORDER) {
          const service = this.services[name];
          if (service && typeof service.start === 'function') {
            service.start();
            started.push(name);
            this.startedServices.add(name);
            this._record('start', name);
          }
        }
      }
      this.state = 'started';
      this.lastError = null;
      return this.health();
    } catch (error) {
      this.lastError = { code: error.code || 'civilization.start_failed', message: error.message };
      for (const name of started.reverse()) {
        try {
          this.services[name].stop();
          this.startedServices.delete(name);
          this.stoppedServices.add(name);
          this._record('stop', name);
        } catch (_) {}
      }
      this.state = 'degraded';
      throw error;
    }
  }

  health() {
    const checks = {};
    const statusMethods = {
      realEconomy: ['getEconomyStatus'],
      businessBrain: ['getBusinessBrainStatus'],
      economicExpansion: ['getExpansionStatus'],
      economicLearning: ['getLearningStatus'],
      financialAutonomy: ['getFinancialAutonomyStatus'],
      technologyIntelligence: ['getDiscoveryStatus'],
      civilizationMemory: ['status'],
      collectiveDecisions: ['status'],
    };
    for (const name of START_ORDER) {
      const service = this.services[name];
      if (!service) {
        checks[name] = { ok: false, status: 'not_initialized' };
        continue;
      }
      try {
        const detail = statusMethods[name] ? statusMethod(service, statusMethods[name]) : null;
        checks[name] = { ok: true, status: 'available', detail };
      } catch (error) {
        checks[name] = { ok: false, status: 'unhealthy', error: error.message };
      }
    }
    const networkBridgeHealth = this.services.networkBridge
      ? statusMethod(this.services.networkBridge, ['health'])
      : null;
    const failed = Object.values(checks).some((check) => !check.ok) ||
      Boolean(networkBridgeHealth && networkBridgeHealth.ok !== true);
    const replayRecoveryRequired = this.recoveryBlockedIngresses.size > 0 ||
      Boolean(this.lastIngressReplay &&
        (this.lastIngressReplay.gapBeforeRetainedWindow || this.lastIngressReplay.status === 'incomplete'));
    return {
      ok: !failed && !replayRecoveryRequired &&
        (this.state === 'started' || this.state === 'initialized'),
      state: this.state,
      checks,
      lastError: this.lastError,
      replayRecoveryRequired,
      eventBus: this.eventBus.stats(),
      ingresses: {
        economic: this.ingresses.economic.stats(),
        technology: this.ingresses.technology.stats(),
      },
      kernelEventAdapter: this.kernelEventAdapter
        ? this.kernelEventAdapter.health()
        : { active: false, unavailable: this.eventIntegrationUnavailable },
      lastIngressReplay: this.lastIngressReplay,
      recoveryBlockedIngresses: [...this.recoveryBlockedIngresses.entries()].map(
        ([domain, details]) => ({ domain, ...details })
      ),
      downstreamEventRoutes: {
        businessBrain: false,
        economicLearning: false,
        economicExpansion: false,
        technologyIntelligence: false,
      },
      galaxyNetworkIntegration: networkBridgeHealth || { ok: false, status: 'not_configured' },
      agentFactoryIntegration: this.services.agentDeployment
        ? { enabled: true, status: 'available', detail: statusMethod(this.services.agentDeployment, ['status']) }
        : { enabled: false, status: 'not_configured' },
      autonomousCyclesEnabled: false,
      civilizationLearningEnabled: Boolean(this.services.learningCycle),
      civilizationMemoryEnabled: Boolean(this.services.civilizationMemory),
      collectiveDecisionsEnabled: Boolean(this.services.collectiveDecisions),
      externalNetworkEnabled: false,
      realPaymentsEnabled: false,
      externalExecutionEnabled: false,
    };
  }

  stop(options = {}) {
    if (this.state === 'stopped') return Promise.resolve(this.health());
    if (this._stopPromise) return this._stopPromise;
    this._stopPromise = this._stop(options).finally(() => {
      this._stopPromise = null;
    });
    return this._stopPromise;
  }

  async _stop(options) {
    this.state = 'stopping';
    if (this.services.networkBridge && typeof this.services.networkBridge.stop === 'function') {
      try {
        this.services.networkBridge.stop();
        this.startedServices.delete('networkBridge');
        this.stoppedServices.add('networkBridge');
        this._record('stop', 'networkBridge');
      } catch (error) {
        this.lastError = { code: error.code || 'civilization.network_bridge_stop_failed', message: error.message };
        return this.health();
      }
    }
    if (this.kernelEventAdapter) this.kernelEventAdapter.stop();
    for (const connection of this.ingressUnsubscribers.values()) connection.dispose();
    this.ingressUnsubscribers.clear();

    let busStatus;
    try {
      busStatus = await this.eventBus.stop(options.eventBus || options);
    } catch (error) {
      this.lastError = { code: error.code || 'civilization.event_bus_stop_failed', message: error.message };
      return this.health();
    }
    if (busStatus.state !== 'closed') {
      this.lastError = {
        code: busStatus.timedOut ? 'civilization.stop_timeout' : 'civilization.event_bus_pending',
        pendingEvents: busStatus.pendingEvents,
        pendingEventIds: busStatus.pendingEventIds,
        activeHandlers: busStatus.activeHandlers,
      };
      return this.health();
    }

    const ingressStatuses = await Promise.all([
      this.ingresses.economic.stop(options.ingress || options),
      this.ingresses.technology.stop(options.ingress || options),
    ]);
    if (ingressStatuses.some((status) => status.state !== 'closed')) {
      this.lastError = {
        code: ingressStatuses.some((status) => status.timedOut)
          ? 'civilization.ingress_stop_timeout'
          : 'civilization.ingress_pending',
        ingresses: ingressStatuses.filter((status) => status.state !== 'closed').map((status) => ({
          domain: status.domain,
          state: status.state,
          pendingEvents: status.pendingEvents,
          pendingEventIds: status.pendingEventIds,
          failedPending: status.failedPending,
          timedOut: status.timedOut,
        })),
      };
      return this.health();
    }

    const failures = [];
    for (const name of [...START_ORDER].reverse()) {
      const service = this.services[name];
      if (this.stoppedServices.has(name) ||
          (!this.owned.has(name) && !this.startedServices.has(name)) || !service) continue;
      const cleanup = typeof service.stop === 'function'
        ? service.stop.bind(service)
        : (typeof service.close === 'function' ? service.close.bind(service) : null);
      if (!cleanup) {
        this.stoppedServices.add(name);
        continue;
      }
      try {
        await cleanup();
        this.startedServices.delete(name);
        this.stoppedServices.add(name);
        this._record('stop', name);
      } catch (error) {
        failures.push({ service: name, message: error.message });
      }
    }
    if (failures.length) {
      this.state = 'degraded';
      this.lastError = { code: 'civilization.stop_failed', failures };
    } else {
      this.state = 'stopped';
      this.lastError = null;
    }
    return this.health();
  }

  async connectIngress(domain) {
    if (this.state !== 'started') throw new Error('Composition Root must be started before connecting an ingress');
    const ingress = this.ingresses[domain];
    if (!ingress) throw new TypeError(`unknown subsystem ingress: ${domain}`);
    if (ingress.handlers.size === 0) throw new Error(`${domain} ingress requires at least one explicit downstream handler`);
    if (this.ingressUnsubscribers.has(domain)) {
      return this.ingressUnsubscribers.get(domain).dispose;
    }
    const unsubscribe = this.eventBus.subscribe(
      [...ingress.allowedEventTypes],
      (event, delivery) => {
        if (delivery?.origin !== 'kernel') {
          return ingress.accept({ contractVersion: 1, event }, delivery);
        }
        return ingress.acceptFromKernel(
          { contractVersion: 1, event },
          this.#kernelTrustToken
        );
      },
      { id: `composition-root:${domain}-ingress` }
    );
    let active = true;
    const dispose = () => {
      if (!active) return false;
      active = false;
      const removed = unsubscribe();
      this.ingressUnsubscribers.delete(domain);
      return removed;
    };
    this.ingressUnsubscribers.set(domain, { dispose, unsubscribe });
    const replay = this.kernelEventAdapter
      ? await this.kernelEventAdapter.replayRetained({ afterSeq: ingress.getCheckpoint() })
      : { status: 'unavailable', forwarded: 0, rejected: 0, gapBeforeRetainedWindow: false };
    const replayFailed = replay.gapBeforeRetainedWindow || replay.status === 'incomplete';
    if (replayFailed) {
      // Remove the live handoff immediately: draining the bus first could let a
      // newer event advance the durable cursor past the unresolved gap.
      dispose();
    }
    await this.eventBus.drain();
    await ingress.dispatchPending();
    this.lastIngressReplay = { domain, ...replay };
    if (replayFailed) {
      this.recoveryBlockedIngresses.set(domain, {
        reason: replay.gapBeforeRetainedWindow
          ? 'retained_kernel_history_gap'
          : 'replay_handoff_uncertain',
        requestedAfterSeq: replay.requestedAfterSeq,
        firstRetainedSeq: replay.firstRetainedSeq,
        gapAfterSeq: replay.gapAfterSeq,
        recovery: 'fail_closed_no_historical_state_fabrication',
      });
      this.lastError = {
        code: 'civilization.replay_gap',
        domain,
        requestedAfterSeq: replay.requestedAfterSeq,
        firstRetainedSeq: replay.firstRetainedSeq,
        lastCommittedSeq: replay.lastCommittedSeq,
        gapAfterSeq: replay.gapAfterSeq,
      };
    } else {
      this.recoveryBlockedIngresses.delete(domain);
    }
    if (!this.recoveryBlockedIngresses.size &&
        this.lastError?.code === 'civilization.replay_gap') {
      this.lastError = null;
    }
    dispose.replayResult = this.lastIngressReplay;
    return dispose;
  }

  _startEventIntegration() {
    if (this.kernelEventAdapter && this.kernelEventAdapter.health().active) return;
    if (!this.services.kernel || !this.services.kernel.eventBus ||
        typeof this.services.kernel.eventBus.subscribe !== 'function') {
      this.eventIntegrationUnavailable = true;
      return;
    }
    this.eventIntegrationUnavailable = false;
    this.kernelEventAdapter = new KernelEventAdapter(this.services.kernel, this.eventBus, this.#kernelTrustToken);
    this.kernelEventAdapter.start();
  }

  _cleanupOwned() {
    for (const name of [...START_ORDER].reverse()) {
      const service = this.services[name];
      if (!this.owned.has(name) || !service) continue;
      const cleanup = typeof service.stop === 'function'
        ? service.stop.bind(service)
        : (typeof service.close === 'function' ? service.close.bind(service) : null);
      if (!cleanup) continue;
      try {
        cleanup();
        this._record('cleanup', name);
      } catch (_) {}
    }
  }

  getServices() {
    return { ...this.services };
  }
}

function createCivilizationCompositionRoot(options) {
  return new CivilizationCompositionRoot(options);
}

module.exports = {
  CivilizationCompositionRoot,
  createCivilizationCompositionRoot,
  START_ORDER,
};

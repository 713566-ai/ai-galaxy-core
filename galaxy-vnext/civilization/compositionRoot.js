'use strict';

const path = require('path');
const { SimulationKernel } = require('../kernel');
const { AgentScheduler } = require('../agents/scheduler');
const { createAgentFactory } = require('../agents/factory/agentFactory');
const { GalaxyNetwork } = require('../network');
const { createSwarmIntelligence } = require('../agents/engineering/swarmIntelligence');
const { NodeConsentStore } = require('../agents/network/nodeConsentStore');
const { ConsentRevocationLedger } = require('../agents/network/consentRevocationLedger');
const { SwarmNodeBridge, createAgentFactoryTaskExecutor } = require('../agents/network/swarmNodeBridge');
const { SwarmTaskReceiptStore } = require('../agents/network/swarmTaskReceiptStore');
const { TransportManager } = require('../agents/network/transportManager');
const { UdpTransportAdapter } = require('../agents/network/udpTransportAdapter');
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
const { createDownstreamEventRoutes } = require('./downstreamEventRoutes');

const OPTIONAL_SERVICES = new Set(['swarmNodeBridge']);

const START_ORDER = Object.freeze([
  'kernel',
  'technologyIntelligence',
  'realEconomy',
  'financialAutonomy',
  'businessBrain',
  'economicLearning',
  'economicExpansion',
  'agentScheduler',
  'agentFactory',
  'galaxyNetwork',
]);
const SERVICE_ORDER = Object.freeze([...START_ORDER, 'swarmNodeBridge']);

const DEFAULT_FACTORIES = Object.freeze({
  kernel: (options) => new SimulationKernel(options),
  agentScheduler: (kernel, options) => new AgentScheduler(kernel, options),
  agentFactory: (options) => createAgentFactory(options),
  galaxyNetwork: (options) => new GalaxyNetwork(options),
  swarmNodeBridge: (options) => new SwarmNodeBridge(options),
  realEconomy: (config) => createRealEconomy(config),
  financialAutonomy: (config, deps) => createFinancialAutonomy(config, deps),
  businessBrain: (config, deps) => createBusinessBrain(config, deps),
  economicLearning: (config, deps) => createEconomicLearning(config, deps),
  economicExpansion: (config, deps) => createEconomicExpansion(config, deps),
  technologyIntelligence: (config) => createTechnologyIntelligence(config),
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
    if (options.startServices !== undefined && (!Array.isArray(options.startServices) ||
        options.startServices.some((name) => !SERVICE_ORDER.includes(name)))) {
      throw new TypeError('startServices must be an array of known composition-root service names');
    }
    this.dataDir = path.resolve(options.dataDir || path.join(__dirname, '..', 'data', 'civilization'));
    this.factories = { ...DEFAULT_FACTORIES, ...(options.factories || {}) };
    this.services = { ...(options.services || {}) };
    for (const name of SERVICE_ORDER) {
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
    this.downstreamRoutes = null;
    this.transportManager = null;
    this.udpTransportAdapter = null;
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
      const swarmOptions = this.options.swarmIntelligence || {};
      const agentFactoryOptions = this.options.agentFactory || {};
      const swarmIntelligence = swarmOptions.instance || createSwarmIntelligence({
        ...swarmOptions,
        inferenceGateway: swarmOptions.inferenceGateway || agentFactoryOptions.inferenceGateway || null,
        inferenceResultStore: swarmOptions.inferenceResultStore || agentFactoryOptions.inferenceResultStore || null,
      });
      const agentScheduler = this._make('agentScheduler', kernel, {
        ...(this.options.agentScheduler || {}),
      });
      const agentFactory = this._make('agentFactory', {
        ...(this.options.agentFactory || {}),
        kernel,
        agentScheduler,
        registryPath: (this.options.agentFactory && this.options.agentFactory.registryPath) ||
          path.join(this.dataDir, 'agent-factory', 'registry.json'),
        swarmIntelligence,
      });
      this.legacyAgentImportReport = Array.isArray(this.options.legacyAgents)
        ? agentFactory.importLegacyAgents(this.options.legacyAgents)
        : null;
      const galaxyNetwork = this._make('galaxyNetwork', {
        ...(this.options.network || {}),
        identityPath: (this.options.network && this.options.network.identityPath) ||
          path.join(this.dataDir, 'galaxy-network', 'node-identity.json'),
        registryPath: (this.options.network && this.options.network.registryPath) ||
          path.join(this.dataDir, 'galaxy-network', 'node-registry.json'),
        identityProfile: (this.options.network && this.options.network.identityProfile) || {
          capabilities: ['galaxy-node', 'peer-discovery', 'agent-factory'],
          roles: ['galaxy-node', 'agent-host'],
          services: ['peer-discovery', 'agent-factory'],
        },
        capabilityProvider: () => [
          'galaxy-node', 'peer-discovery', 'agent-factory',
          'agent-count:' + agentFactory.registry.list().length,
        ],
      });

      this.transportManager = new TransportManager(this.options.transportManagerOptions || {});
      if (galaxyNetwork && typeof galaxyNetwork.sendSecure === 'function' &&
          typeof galaxyNetwork.discoverPeers === 'function' &&
          typeof galaxyNetwork.on === 'function' && typeof galaxyNetwork.off === 'function') {
        const udpTransportOptions = { ...(this.options.udpTransportOptions || {}) };
        if (udpTransportOptions.bufferIncoming === undefined) udpTransportOptions.bufferIncoming = false;
        this.udpTransportAdapter = new UdpTransportAdapter(galaxyNetwork, udpTransportOptions);
        this.transportManager.register(this.udpTransportAdapter);
      }

      const bridgeOptions = this.options.swarmBridge || {};
      if (bridgeOptions.enabled === true && !this.services.swarmNodeBridge) {
        const localNodeId = galaxyNetwork.identity.nodeId;
        const ownerPublicKeyPem = typeof bridgeOptions.ownerPublicKeyPem === 'string'
          ? bridgeOptions.ownerPublicKeyPem : null;
        const ownerKeys = bridgeOptions.ownerKeys || {};
        if (!ownerKeys || typeof ownerKeys !== 'object' || Array.isArray(ownerKeys)) {
          throw new TypeError('swarmBridge.ownerKeys must be a nodeId-to-PEM object');
        }
        for (const [nodeId, pem] of Object.entries(ownerKeys)) {
          if (!/^[a-f0-9]{64}$/.test(nodeId) || typeof pem !== 'string' || !pem.trim()) {
            throw new TypeError('swarmBridge.ownerKeys contains an invalid nodeId/public-key entry');
          }
        }
        const localOwnerKey = ownerPublicKeyPem || ownerKeys[localNodeId] || null;
        const consentStore = bridgeOptions.consentStore || (localOwnerKey
          ? new NodeConsentStore({
            filePath: bridgeOptions.consentFilePath ||
              path.join(this.dataDir, 'galaxy-network', 'node-consent.json'),
            nodeId: localNodeId,
            ownerPublicKeyPem: localOwnerKey,
          })
          : null);
        if (!consentStore) {
          throw new TypeError('swarmBridge.enabled requires consentStore or ownerPublicKeyPem');
        }
        const ownerKeyResolver = typeof bridgeOptions.ownerKeyResolver === 'function'
          ? bridgeOptions.ownerKeyResolver
          : (nodeId) => nodeId === localNodeId ? localOwnerKey : (ownerKeys[nodeId] || null);
        const revocationLedger = bridgeOptions.revocationLedger || new ConsentRevocationLedger({
          filePath: bridgeOptions.revocationLedgerPath ||
            path.join(this.dataDir, 'galaxy-network', 'peer-revocations.json'),
          ownerKeyResolver,
        });
        const taskReceiptStore = bridgeOptions.taskReceiptStore || new SwarmTaskReceiptStore({
          filePath: bridgeOptions.taskReceiptFilePath ||
            path.join(this.dataDir, 'galaxy-network', 'task-receipts.json'),
        });
        const executeTask = bridgeOptions.executeTask || createAgentFactoryTaskExecutor(agentFactory, {
          defaultAgentId: bridgeOptions.defaultAgentId,
        });
        this._make('swarmNodeBridge', {
          network: galaxyNetwork,
          transportManager: this.transportManager,
          swarmIntelligence,
          consentStore,
          revocationLedger,
          taskReceiptStore,
          executeTask,
          taskTimeoutMs: bridgeOptions.taskTimeoutMs,
          taskRetryIntervalMs: bridgeOptions.taskRetryIntervalMs,
          taskMaxAttempts: bridgeOptions.taskMaxAttempts,
          revocationSyncTimeoutMs: bridgeOptions.revocationSyncTimeoutMs,
        });
      }

      // Bindings are exposed explicitly for inspection; no subsystem is cloned.
      if (this.options.enableDownstreamEventRoutes === true) {
        this.downstreamRoutes = createDownstreamEventRoutes({ businessBrain, economicLearning });
        this.ingresses.economic.subscribe(
          (event) => this.downstreamRoutes.handleEconomicEvent(event),
          { id: 'civilization:business-and-economic-learning' }
        );
        this.ingresses.technology.subscribe(
          (event) => this.downstreamRoutes.handleTechnologyEvent(event),
          { id: 'civilization:technology-event-classifier' }
        );
      }

      this.dependencies = {
        financialAutonomy: { realEconomy },
        businessBrain: { realEconomy, technologyIntelligence },
        economicLearning: { businessBrain, financialAutonomy },
        economicExpansion: { businessBrain, financialAutonomy, economicLearning },
        agentScheduler: { kernel },
        agentFactory: { agentScheduler, kernel, swarmIntelligence },
        galaxyNetwork: { agentFactory, agentScheduler, transportManager: this.transportManager },
        ...(this.services.swarmNodeBridge
          ? { swarmNodeBridge: { galaxyNetwork, agentFactory, swarmIntelligence,
            transportManager: this.transportManager } } : {}),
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

  async start() {
    if (this.state === 'started') return this.health();
    if (this.state !== 'initialized' && this.state !== 'degraded') {
      throw new Error(`cannot start civilization root from state ${this.state}`);
    }
    const started = [];
    try {
      if (typeof this.eventBus.start === 'function') this.eventBus.start();
      this._startEventIntegration();
      // Existing subsystem factories expose no start lifecycle, and autonomous
      // work remains opt-in even for an injected service that does expose one.
      const selectedServices = Array.isArray(this.options.startServices)
        ? new Set(this.options.startServices)
        : null;
      if (this.options.startLifecycleServices === true || selectedServices) {
        for (const name of SERVICE_ORDER) {
          if (selectedServices && !selectedServices.has(name)) continue;
          const service = this.services[name];
          if (service && typeof service.start === 'function') {
            const startResult = service.start();
            if (startResult && typeof startResult.then === 'function') await startResult;
            started.push(name);
            this.startedServices.add(name);
            this._record('start', name);
          }
        }
      }
      this.state = 'started';
      this.lastError = null;
      // Integrated downstream routes are opt-in until their containing runtime
      // explicitly activates the civilization composition contour.
      if (this.downstreamRoutes) {
        await this.connectIngress('economic');
        await this.connectIngress('technology');
      }
      return this.health();
    } catch (error) {
      this.lastError = { code: error.code || 'civilization.start_failed', message: error.message };
      for (const name of started.reverse()) {
        try {
          await this.services[name].stop();
          this.startedServices.delete(name);
          this.stoppedServices.add(name);
          this._record('stop', name);
        } catch (_) {}
      }
      this.state = 'degraded';
      throw error;
    }
  }

  async drainEvents() {
    if (this.kernelEventAdapter) return this.kernelEventAdapter.drain();
    return this.eventBus.drain();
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
      agentFactory: ['restore'],
      galaxyNetwork: ['health'],
      swarmNodeBridge: ['health'],
    };
    for (const name of SERVICE_ORDER) {
      const service = this.services[name];
      if (!service) {
        checks[name] = OPTIONAL_SERVICES.has(name)
          ? { ok: true, status: 'disabled' }
          : { ok: false, status: 'not_initialized' };
        continue;
      }
      try {
        const detail = statusMethods[name] ? statusMethod(service, statusMethods[name]) : null;
        checks[name] = { ok: true, status: 'available', detail };
      } catch (error) {
        checks[name] = { ok: false, status: 'unhealthy', error: error.message };
      }
    }
    const failed = Object.values(checks).some((check) => !check.ok);
    const replayRecoveryRequired = this.recoveryBlockedIngresses.size > 0 ||
      Boolean(this.lastIngressReplay &&
        (this.lastIngressReplay.gapBeforeRetainedWindow || this.lastIngressReplay.status === 'incomplete'));
    return {
      ok: !failed && !replayRecoveryRequired &&
        (this.state === 'started' || this.state === 'initialized'),
      state: this.state,
      checks,
      legacyAgentImport: this.legacyAgentImportReport,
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
      networkTransportManager: this.transportManager
        ? this.transportManager.health()
        : { registered: 0, available: 0, transports: [] },
      modelInference: {
        technologyIntelligence: statusMethod(this.services.technologyIntelligence, ['getInferenceIntegrationStatus']),
      },
      downstreamEventRoutes: {
        businessBrain: Boolean(this.downstreamRoutes),
        economicLearning: Boolean(this.downstreamRoutes),
        economicExpansion: false,
        technologyIntelligence: false,
        technologyEventClassification: Boolean(this.downstreamRoutes),
        metrics: this.downstreamRoutes ? this.downstreamRoutes.stats() : null,
      },
      autonomousCyclesEnabled: false,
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
    for (const name of [...SERVICE_ORDER].reverse()) {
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
    if (this.udpTransportAdapter) {
      this.udpTransportAdapter.close();
      this.udpTransportAdapter = null;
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
    if (this.udpTransportAdapter) {
      this.udpTransportAdapter.close();
      this.udpTransportAdapter = null;
    }
    for (const name of [...SERVICE_ORDER].reverse()) {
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

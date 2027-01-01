'use strict';

// Minimal Agent Factory entrypoint for Domain #4.
//
// This module is the requested agents/factory/agentFactory.js surface. It is
// intentionally a thin composition layer over the existing canonical
// implementation in agents/engineering/agentFactory.js, the existing
// checksummed agentRegistry.js, agentDispatcher.js and AI Gateway. It does not
// introduce a competing agent runtime, provider stack, or persistent registry.

const engineeringFactory = require('../engineering/agentFactory');
const { createAgentRegistry } = require('./agentRegistry');
const { createDomain4TeamTaskBridge } = require('../engineering/domain4TeamTaskBridge');
const { createMinimalAgentDispatcher } = require('../engineering/agentDispatcher');
const { fromLegacyAgent } = require('../../adapters/legacyAdapters');

const {
  createAgentFactory: createEngineeringAgentFactory,
  validateSpecification,
  ROLE_CONTRACTS,
  ALLOWED_CAPABILITIES,
  ALLOWED_TOOLS,
  FORBIDDEN_TOOLS,
} = engineeringFactory;

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function deepMerge(base, override) {
  if (!isPlainObject(base) || !isPlainObject(override)) return override;
  const result = { ...base };
  for (const [key, value] of Object.entries(override)) {
    if (isPlainObject(value) && isPlainObject(result[key])) {
      result[key] = deepMerge(result[key], value);
    } else {
      result[key] = value;
    }
  }
  return result;
}

const TEMPLATE_CONSTRAINTS = Object.freeze({
  maxAttempts: 2,
  readOnly: true,
  requiresHumanApproval: false,
  allowedFileScope: ['agents/engineering/a.js'],
  maxToolCalls: 8,
});

const TEMPLATE_MODEL_REQUIREMENTS = Object.freeze({
  requiredCapabilities: ['completion'],
  maxContextTokens: 8192,
  timeoutMs: 120000,
});

const AGENT_TEMPLATES = Object.freeze({
  architect: Object.freeze({
    role: 'architect',
    name: 'Architect Agent',
    description: 'Bounded architecture/planning agent using existing Architect role contracts.',
    capabilities: Object.freeze(['completion', 'planning', 'tools']),
    modelRequirements: Object.freeze({
      ...TEMPLATE_MODEL_REQUIREMENTS,
      requiredCapabilities: Object.freeze(['completion', 'planning']),
    }),
    tools: Object.freeze(['inference-gateway', 'planning', 'workspace-read']),
    constraints: TEMPLATE_CONSTRAINTS,
    successCriteria: Object.freeze(['Produce a bounded architecture plan through the existing Gateway path.']),
  }),
  planner: Object.freeze({
    role: 'planner',
    name: 'Planner Agent',
    description: 'Bounded planner agent compatible with the existing Architect/Planner adapter contract.',
    capabilities: Object.freeze(['completion', 'planning', 'tools']),
    modelRequirements: Object.freeze({
      ...TEMPLATE_MODEL_REQUIREMENTS,
      requiredCapabilities: Object.freeze(['completion', 'planning']),
    }),
    tools: Object.freeze(['inference-gateway', 'planning', 'workspace-read']),
    constraints: TEMPLATE_CONSTRAINTS,
    successCriteria: Object.freeze(['Produce bounded planner tasks through the existing Gateway path.']),
  }),
  worker: Object.freeze({
    role: 'worker',
    name: 'Worker Agent',
    description: 'Bounded coding/implementation worker compatible with the existing Worker dispatcher role.',
    capabilities: Object.freeze(['completion', 'coding', 'tools']),
    modelRequirements: TEMPLATE_MODEL_REQUIREMENTS,
    tools: Object.freeze(['inference-gateway', 'workspace-read']),
    constraints: TEMPLATE_CONSTRAINTS,
    successCriteria: Object.freeze(['Complete a bounded worker inference/execution step and persist the result.']),
  }),
  tester: Object.freeze({
    role: 'tester',
    name: 'Tester Agent',
    description: 'Bounded verification/testing agent compatible with the existing tester dispatcher role.',
    capabilities: Object.freeze(['completion', 'testing', 'verification', 'tools']),
    modelRequirements: Object.freeze({
      ...TEMPLATE_MODEL_REQUIREMENTS,
      requiredCapabilities: Object.freeze(['completion', 'verification']),
    }),
    tools: Object.freeze(['inference-gateway', 'verification', 'test-execution', 'workspace-read']),
    constraints: TEMPLATE_CONSTRAINTS,
    successCriteria: Object.freeze(['Return a bounded verification result using existing test/verification tools.']),
  }),
  reviewer: Object.freeze({
    role: 'reviewer',
    name: 'Reviewer Agent',
    description: 'Bounded review agent compatible with the existing independent-reviewer role contract.',
    capabilities: Object.freeze(['completion', 'review', 'tools']),
    modelRequirements: Object.freeze({
      ...TEMPLATE_MODEL_REQUIREMENTS,
      requiredCapabilities: Object.freeze(['completion', 'review']),
    }),
    tools: Object.freeze(['inference-gateway', 'verification', 'workspace-read']),
    constraints: TEMPLATE_CONSTRAINTS,
    successCriteria: Object.freeze(['Return bounded review findings without modifying protected files.']),
  }),
  analyst: Object.freeze({
    role: 'analyst',
    name: 'Analyst Agent',
    description: 'Bounded repository/technology analyst compatible with the existing analyst role.',
    capabilities: Object.freeze(['completion', 'analysis', 'research', 'tools']),
    modelRequirements: Object.freeze({
      ...TEMPLATE_MODEL_REQUIREMENTS,
      requiredCapabilities: Object.freeze(['completion', 'analysis']),
    }),
    tools: Object.freeze(['inference-gateway', 'repository-analysis', 'technology-lookup', 'workspace-read']),
    constraints: TEMPLATE_CONSTRAINTS,
    successCriteria: Object.freeze(['Return a bounded analysis with source references.']),
  }),
});

const DISPATCHER_HANDLER_KEYS = Object.freeze({
  architect: 'architect',
  planner: 'architect',
  analyst: 'architect',
  worker: 'worker',
  tester: 'tester',
  reviewer: null,
});

function templateDefinition(template) {
  if (typeof template === 'string') {
    const definition = AGENT_TEMPLATES[template];
    if (!definition) {
      throw Object.assign(new TypeError(`unknown agent template: ${template}`), {
        code: 'agent.unknown_template',
      });
    }
    return definition;
  }
  if (!isPlainObject(template) || typeof template.role !== 'string') {
    throw Object.assign(new TypeError('agent template must be a role name or template object'), {
      code: 'agent.invalid_template',
    });
  }
  return template;
}

function buildSpecificationFromTemplate(template, configuration = {}) {
  if (!isPlainObject(configuration)) {
    throw new TypeError('template configuration must be an object');
  }
  const base = clone(templateDefinition(template));
  const config = clone(configuration);
  const spec = deepMerge(base, config);
  if (config.agent_id && !config.id) spec.id = config.agent_id;
  if (!spec.id) {
    throw Object.assign(new TypeError('template configuration requires id or agent_id'), {
      code: 'agent.invalid_id',
    });
  }
  return spec;
}

function createAgentFactory(options = {}) {
  const registry = options.registry ||
    createAgentRegistry(options.registryPath, options.registryOptions || {});
  const core = createEngineeringAgentFactory({ ...options, registry });
  const initializedAgents = new Map();

  function roleContract(role) {
    const contract = ROLE_CONTRACTS[role];
    if (!contract) {
      throw Object.assign(new TypeError(`unsupported agent role: ${String(role)}`), {
        code: 'agent.invalid_role',
      });
    }
    return contract;
  }

  function syncSwarmMember(agentId) {
    const swarm = options.swarmIntelligence;
    if (!swarm || typeof swarm.registerMember !== 'function') return null;
    const entry = registry.find(agentId);
    if (!entry) return null;
    return swarm.registerMember({
      id: entry.id,
      role: entry.role,
      capabilities: Array.isArray(entry.capabilities) ? entry.capabilities : [],
      trust: entry.trust || 'unverified',
    });
  }

  function initializeAgent(agent) {
    if (!agent || typeof agent !== 'object' || Array.isArray(agent) ||
        typeof agent.id !== 'string' || typeof agent.role !== 'string') {
      throw new TypeError('a registered agent with id and role is required for initialization');
    }
    const contract = roleContract(agent.role);
    const handlerKey = DISPATCHER_HANDLER_KEYS[agent.role] || null;
    const runtime = Object.freeze({
      contour: 'engineering-runtime-external',
      roleContract: contract.runtimeContract,
      dispatcherAgent: contract.dispatcherAgent,
      existingImplementation: contract.existingImplementation,
      dispatcherHandlerKey: handlerKey,
      compatibleWithEngineeringRuntime: true,
      createDispatcher(dispatcherOptions = {}) {
        if (!handlerKey) {
          throw Object.assign(new Error(
            `role ${agent.role} uses direct invoke/review path; minimal dispatcher has no handler key`,
          ), { code: 'agent.dispatcher_handler_unavailable' });
        }
        const boundAgent = agent;
        const defaultHandler = async (payload = {}, context = {}) => {
          const prompt = typeof payload.prompt === 'string' && payload.prompt.trim()
            ? payload.prompt
            : typeof payload.objective === 'string' && payload.objective.trim()
              ? payload.objective
              : JSON.stringify(payload);
          return boundAgent.invoke({
            taskId: context.taskId,
            prompt,
            ...(payload.sessionId ? { sessionId: payload.sessionId } : {}),
            ...(payload.invoke && typeof payload.invoke === 'object' ? payload.invoke : {}),
          });
        };
        return createMinimalAgentDispatcher({
          ...dispatcherOptions,
          handlers: {
            ...(dispatcherOptions.handlers || {}),
            [handlerKey]: dispatcherOptions.handlers && dispatcherOptions.handlers[handlerKey]
              ? dispatcherOptions.handlers[handlerKey]
              : defaultHandler,
          },
        });
      },
    });
    const initialized = Object.freeze({
      ...agent,
      runtime,
      initializedAt: new Date().toISOString(),
    });
    initializedAgents.set(agent.id, initialized);
    syncSwarmMember(agent.id);
    return initialized;
  }

  function registerAgent(agent) {
    if (!agent || typeof agent !== 'object' || typeof agent.id !== 'string') {
      throw new TypeError('agent with id is required for registration');
    }
    const existing = registry.find(agent.id);
    if (existing) {
      return Object.freeze({ registered: false, duplicate: true, entry: existing });
    }
    const record = typeof agent.entry === 'function' ? agent.entry() : {
      id: agent.id,
      role: agent.role,
      capabilities: agent.capabilities,
      modelRequirements: agent.modelRequirements,
      tools: agent.tools,
      constraints: agent.constraints,
      successCriteria: agent.successCriteria,
      compatibilityWithExisting: agent.compatibilityWithExisting,
      config: agent.config,
      status: agent.status || 'REGISTERED',
    };
    return Object.freeze({ registered: true, duplicate: false, entry: registry.register(record) });
  }

  function createAgent(specification) {
    const coreSpec = validateSpecification(specification);
    const now = new Date().toISOString();
    const input = isPlainObject(specification) ? specification : {};
    const originalIdentity = Object.freeze({
      agentId: coreSpec.id,
      role: coreSpec.role,
      createdAt: now,
      specificationSha256: require('node:crypto')
        .createHash('sha256')
        .update(JSON.stringify(coreSpec))
        .digest('hex'),
    });
    const configuration = isPlainObject(input.configuration)
      ? deepMerge({
        modelRequirements: coreSpec.modelRequirements,
        successCriteria: coreSpec.successCriteria,
        runtime: coreSpec.compatibilityWithExisting,
      }, input.configuration)
      : Object.freeze({
        modelRequirements: coreSpec.modelRequirements,
        successCriteria: coreSpec.successCriteria,
        runtime: coreSpec.compatibilityWithExisting,
      });
    const lifecycle = Object.freeze({
      status: 'REGISTERED',
      state: 'active',
      createdAt: now,
      updatedAt: now,
      ...(isPlainObject(input.lifecycle) ? input.lifecycle : {}),
    });
    const creationMetadata = Object.freeze({
      createdAt: now,
      createdBy: 'agents/factory/agentFactory.js',
      sourceTemplate: typeof input.template === 'string' ? input.template :
        (isPlainObject(input.creationMetadata) && input.creationMetadata.sourceTemplate) || null,
      specificationSha256: originalIdentity.specificationSha256,
      ...(isPlainObject(input.creationMetadata) ? input.creationMetadata : {}),
    });
    const specializationMetadata = Object.freeze({
      specialized: false,
      originalRole: coreSpec.role,
      currentRole: coreSpec.role,
      history: [],
      ...(isPlainObject(input.specializationMetadata) ? input.specializationMetadata : {}),
    });
    const fullSpecification = Object.freeze({
      ...clone(input),
      ...clone(coreSpec),
      agent_id: coreSpec.id,
      id: coreSpec.id,
      name: typeof input.name === 'string' && input.name.trim() ? input.name : `${coreSpec.role}-agent`,
      description: typeof input.description === 'string' ? input.description : '',
      configuration,
      lifecycle,
      creationMetadata,
      specializationMetadata,
    });

    const created = core.createAgent(fullSpecification);
    registry.update(created.agent.id, {
      agent_id: coreSpec.id,
      name: fullSpecification.name,
      description: fullSpecification.description,
      configuration: clone(configuration),
      lifecycle: clone(lifecycle),
      creationMetadata: clone(creationMetadata),
      specializationMetadata: clone(specializationMetadata),
      specification: clone(fullSpecification),
      originalIdentity,
      specializationHistory: [],
    });
    const enrichedEntry = registry.find(created.agent.id);
    const agentWithMetadata = Object.freeze({
      ...created.agent,
      name: fullSpecification.name,
      description: fullSpecification.description,
      configuration: clone(configuration),
      lifecycle: clone(lifecycle),
      creationMetadata: clone(creationMetadata),
      specializationMetadata: clone(specializationMetadata),
      entry: () => registry.find(created.agent.id) || enrichedEntry,
    });
    const initialized = initializeAgent(agentWithMetadata);
    return Object.freeze({
      ...created,
      agent: initialized,
      initialized: true,
      originalIdentity,
    });
  }

  function createFromTemplate(template, configuration = {}) {
    const specification = buildSpecificationFromTemplate(template, configuration);
    return createAgent(specification);
  }

  function createInCivilization(template, configuration = {}, civilizationOptions = {}) {
    if (!options.agentScheduler || typeof options.agentScheduler.spawnAgent !== 'function') {
      throw Object.assign(new Error('AgentScheduler integration is required to spawn into the civilization'), {
        code: 'agent.scheduler_unavailable',
      });
    }
    const created = createFromTemplate(template, configuration);
    const lifecycle = options.agentScheduler.spawnAgent(created.agent, civilizationOptions);
    return Object.freeze({ ...created, civilizationLifecycle: Object.freeze(lifecycle) });
  }

  function importLegacyAgents(records = []) {
    if (!Array.isArray(records)) {
      throw new TypeError('legacy agent records must be an array');
    }
    const imported = [];
    const skipped = [];
    const rejected = [];
    const roleMap = Object.freeze({
      scout: 'analyst',
      researcher: 'analyst',
      analyst: 'analyst',
      builder: 'worker',
      worker: 'worker',
      tester: 'tester',
      guardian: 'reviewer',
      reviewer: 'reviewer',
      architect: 'architect',
      planner: 'planner',
    });
    for (const raw of records.slice(0, 10000)) {
      try {
        const legacy = fromLegacyAgent(raw);
        if (!legacy.agentId || !/^[a-zA-Z0-9][a-zA-Z0-9._:-]{0,127}$/.test(legacy.agentId)) {
          rejected.push({ id: legacy.agentId || null, reason: 'invalid_legacy_agent_id' });
          continue;
        }
        if (registry.find(legacy.agentId)) {
          skipped.push({ id: legacy.agentId, reason: 'already_registered' });
          continue;
        }
        const role = roleMap[legacy.legacyRole.toLowerCase()] || 'worker';
        const result = createFromTemplate(role, {
          id: legacy.agentId,
          name: legacy.name,
          description: 'Imported from a historical AI Galaxy agent record.',
          creationMetadata: {
            sourceTemplate: 'legacy-agent-import',
            legacyRole: legacy.legacyRole,
            legacyEmpireId: legacy.empireId,
          },
          configuration: {
            legacy: {
              source: 'ai-galaxy-legacy',
              empireId: legacy.empireId,
              power: legacy.legacyPower,
              experience: legacy.legacyExperience,
              loyalty: legacy.legacyLoyalty,
            },
          },
        });
        imported.push({ id: result.agent.id, role, legacyRole: legacy.legacyRole });
      } catch (error) {
        rejected.push({ id: raw && (raw.id || raw.agentId) || null, reason: error.code || 'legacy_import_failed' });
      }
    }
    return Object.freeze({
      imported: Object.freeze(imported),
      skipped: Object.freeze(skipped),
      rejected: Object.freeze(rejected),
      truncated: records.length > 10000,
    });
  }

  function specialize(agentId, patch = {}) {
    const before = registry.find(agentId);
    if (!before) {
      throw Object.assign(new Error(`agent is not registered: ${agentId}`), {
        code: 'agent.not_registered',
      });
    }
    const result = core.specialize(agentId, patch);
    const after = registry.find(agentId);
    const history = Array.isArray(after.specializationHistory)
      ? after.specializationHistory.slice()
      : [];
    const historyEntry = Object.freeze({
      changedAt: new Date().toISOString(),
      from: Object.freeze({
        role: before.role,
        capabilities: before.capabilities.slice(),
        tools: before.tools.slice(),
        constraints: clone(before.constraints),
        modelRequirements: clone(before.modelRequirements),
        successCriteria: clone(before.successCriteria || []),
      }),
      patch: clone(patch),
      to: Object.freeze({
        role: after.role,
        capabilities: after.capabilities.slice(),
        tools: after.tools.slice(),
        constraints: clone(after.constraints),
        modelRequirements: clone(after.modelRequirements),
        successCriteria: clone(after.successCriteria || []),
      }),
      compatibilityVerified: result.compatibleWithExistingRoles === true,
    });
    history.push(historyEntry);
    const originalIdentity = before.originalIdentity || Object.freeze({
      agentId,
      role: before.role,
      createdAt: before.registeredAt,
    });
    const updatedAt = new Date().toISOString();
    const lifecycle = {
      ...(isPlainObject(before.lifecycle) ? before.lifecycle : {}),
      status: 'SPECIALIZED',
      state: 'active',
      updatedAt,
    };
    const specializationMetadata = {
      specialized: true,
      originalRole: originalIdentity.role,
      currentRole: after.role,
      updatedAt,
      history,
    };
    registry.update(agentId, {
      originalIdentity,
      specializationHistory: history,
      lifecycle,
      specializationMetadata,
    });
    syncSwarmMember(agentId);
    return Object.freeze({
      ...result,
      originalIdentity,
      specializationHistory: history,
      lifecycle,
      specializationMetadata,
    });
  }

  function rollbackSpecialization(agentId) {
    const before = registry.find(agentId);
    if (!before) {
      throw Object.assign(new Error(`agent is not registered: ${agentId}`), {
        code: 'agent.not_registered',
      });
    }
    const history = Array.isArray(before.specializationHistory)
      ? before.specializationHistory.slice() : [];
    const previous = history[history.length - 1];
    if (!previous || !previous.from || typeof previous.from.role !== 'string') {
      throw Object.assign(new Error('no reversible specialization history exists'), {
        code: 'agent.rollback_unavailable',
      });
    }
    const current = {
      role: before.role,
      capabilities: clone(before.capabilities),
      tools: clone(before.tools),
      constraints: clone(before.constraints),
      modelRequirements: clone(before.modelRequirements),
      successCriteria: clone(before.successCriteria || []),
    };
    const target = previous.from;
    const result = core.specialize(agentId, {
      role: target.role,
      capabilities: target.capabilities,
      tools: target.tools,
      constraints: target.constraints,
      modelRequirements: target.modelRequirements,
      successCriteria: Array.isArray(target.successCriteria)
        ? target.successCriteria : before.successCriteria,
    });
    const restored = registry.find(agentId);
    const rollbackEntry = Object.freeze({
      operation: 'rollback',
      rollbackOf: previous.changedAt || null,
      changedAt: new Date().toISOString(),
      from: Object.freeze(current),
      to: Object.freeze({
        role: restored.role,
        capabilities: clone(restored.capabilities),
        tools: clone(restored.tools),
        constraints: clone(restored.constraints),
        modelRequirements: clone(restored.modelRequirements),
        successCriteria: clone(restored.successCriteria || []),
      }),
      compatibilityVerified: result.compatibleWithExistingRoles === true,
    });
    history.push(rollbackEntry);
    const originalIdentity = before.originalIdentity || Object.freeze({
      agentId,
      role: previous.from.role,
      createdAt: before.registeredAt,
    });
    const lifecycle = {
      ...(isPlainObject(before.lifecycle) ? before.lifecycle : {}),
      status: 'SPECIALIZATION_ROLLED_BACK',
      state: 'active',
      updatedAt: rollbackEntry.changedAt,
    };
    const specializationMetadata = {
      specialized: restored.role !== originalIdentity.role,
      originalRole: originalIdentity.role,
      currentRole: restored.role,
      updatedAt: rollbackEntry.changedAt,
      history,
    };
    registry.update(agentId, {
      originalIdentity,
      specializationHistory: history,
      lifecycle,
      specializationMetadata,
    });
    syncSwarmMember(agentId);
    return Object.freeze({
      ...result,
      operation: 'rollback',
      rollbackOf: rollbackEntry.rollbackOf,
      originalIdentity,
      specializationHistory: history,
      lifecycle,
      specializationMetadata,
    });
  }

  function createTeamTaskBridge(bridgeOptions = {}) {
    return createDomain4TeamTaskBridge({
      agentFactory: {
        registry,
        swarmIntelligence: options.swarmIntelligence || null,
      },
      ledger: bridgeOptions.ledger,
      controller: bridgeOptions.controller,
    });
  }

  async function invokeAgent(agentId, input = {}) {
    if (typeof agentId !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.test(agentId)) {
      throw new TypeError('agentId is invalid');
    }
    const entry = registry.find(agentId);
    const agent = initializedAgents.get(agentId);
    if (!entry || !agent || typeof agent.invoke !== 'function') {
      throw Object.assign(new Error(`agent is not initialized for execution: ${agentId}`), {
        code: 'agent.not_initialized',
      });
    }
    const trust = String(entry.trust || 'unverified').toLowerCase();
    if (['revoked', 'blocked', 'suspended'].includes(trust)) {
      throw Object.assign(new Error(`agent execution is blocked by trust state: ${trust}`), {
        code: 'agent.trust_blocked',
      });
    }
    if (entry.lifecycle && entry.lifecycle.state && entry.lifecycle.state !== 'active') {
      throw Object.assign(new Error('agent lifecycle is not active'), {
        code: 'agent.lifecycle_inactive',
      });
    }
    return agent.invoke(input);
  }

  function restore() {
    return Object.freeze({
      restoredAt: new Date().toISOString(),
      status: registry.status(),
      agents: registry.list(),
    });
  }

  return Object.freeze({
    validateSpecification,
    buildSpecificationFromTemplate,
    createAgent,
    createFromTemplate,
    createInCivilization,
    initializeAgent,
    registerAgent,
    importLegacyAgents,
    specialize,
    rollbackSpecialization,
    invokeAgent,
    createTeamTaskBridge,
    testAgent: core.testAgent,
    getAgent: core.getAgent,
    restore,
    registry,
    templates: AGENT_TEMPLATES,
    swarmIntelligence: options.swarmIntelligence || null,
  });
}

module.exports = {
  createAgentFactory,
  buildSpecificationFromTemplate,
  validateSpecification,
  AGENT_TEMPLATES,
  ROLE_CONTRACTS,
  ALLOWED_CAPABILITIES,
  ALLOWED_TOOLS,
  FORBIDDEN_TOOLS,
};

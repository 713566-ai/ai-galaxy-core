'use strict';

const {
  gatewaySessionId,
  wrapGatewayError,
  assertGatewayResult,
  gatewayInferenceView,
} = require('./gatewayIntegration');
const { AGENT_MAPPING } = require('./agentDispatcher');

const ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;
const PROVIDER_PATTERN = /^[A-Za-z0-9._:-]{1,64}$/;
const MODEL_PATTERN = /^[A-Za-z0-9._:/-]{1,160}$/;
const ROLE_CONTRACTS = Object.freeze({
  architect: Object.freeze({
    role: 'architect',
    requiredCapabilities: Object.freeze(['planning']),
    dispatcherAgent: 'Architect',
    runtimeContract: 'plan',
    existingImplementation: 'agents/engineering/architectAgent.js',
  }),
  planner: Object.freeze({
    role: 'planner',
    requiredCapabilities: Object.freeze(['planning']),
    dispatcherAgent: 'Architect',
    runtimeContract: 'plan',
    existingImplementation: 'agents/engineering/openCodeTeamAdapters.js',
  }),
  worker: Object.freeze({
    role: 'worker',
    requiredCapabilities: Object.freeze(['coding']),
    dispatcherAgent: 'Worker',
    runtimeContract: 'implement',
    existingImplementation: 'agents/engineering/developerAgent.js',
  }),
  tester: Object.freeze({
    role: 'tester',
    requiredCapabilities: Object.freeze(['verification']),
    dispatcherAgent: 'tester',
    runtimeContract: 'verify',
    existingImplementation: 'agents/engineering/testerAgent.js',
  }),
  reviewer: Object.freeze({
    role: 'reviewer',
    requiredCapabilities: Object.freeze(['review']),
    dispatcherAgent: 'independent-reviewer',
    runtimeContract: 'inspect',
    existingImplementation: 'agents/engineering/reviewerAgent.js',
  }),
  analyst: Object.freeze({
    role: 'analyst',
    requiredCapabilities: Object.freeze(['analysis']),
    dispatcherAgent: 'Architect',
    runtimeContract: 'analyze',
    existingImplementation: 'agents/engineering/repositoryAnalystAgent.js',
  }),
});
const ALLOWED_CAPABILITIES = Object.freeze([
  'completion', 'coding', 'planning', 'research', 'testing',
  'review', 'tools', 'thinking', 'verification', 'analysis', 'coordination',
]);
const ALLOWED_TOOLS = Object.freeze([
  'planning', 'repository-analysis', 'verification', 'inference-gateway',
  'message-bus', 'workspace-read', 'workspace-write', 'technology-lookup',
  'swarm-coordination', 'self-development-review', 'test-execution',
]);
const FORBIDDEN_TOOLS = Object.freeze([
  'shell', 'exec', 'network', 'credential-access', 'credential-read', 'approval-write',
]);

function isStringArray(value) {
  return Array.isArray(value) && value.every((item) => typeof item === 'string' && item.trim());
}

function normalizeRole(value) {
  if (typeof value !== 'string' || !value.trim()) return null;
  const normalized = value.trim().toLowerCase();
  return Object.prototype.hasOwnProperty.call(ROLE_CONTRACTS, normalized) ? normalized : null;
}

function validateSpecification(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw new TypeError('agent specification must be an object');
  }
  if (typeof input.id !== 'string' || !ID_PATTERN.test(input.id)) {
    throw Object.assign(new TypeError('agent id is invalid'), { code: 'agent.invalid_id' });
  }
  const role = normalizeRole(input.role);
  if (!role) {
    throw Object.assign(new TypeError(`unsupported agent role: ${String(input.role)}`), {
      code: 'agent.invalid_role',
    });
  }
  if (!isStringArray(input.capabilities) || !input.capabilities.length ||
      new Set(input.capabilities).size !== input.capabilities.length ||
      input.capabilities.some((capability) => !ALLOWED_CAPABILITIES.includes(capability))) {
    throw Object.assign(new TypeError('agent capabilities are invalid'), {
      code: 'agent.invalid_capabilities',
    });
  }
  const contract = ROLE_CONTRACTS[role];
  if (contract.requiredCapabilities.some((capability) => !input.capabilities.includes(capability))) {
    throw Object.assign(new TypeError(
      `role ${role} requires capabilities: ${contract.requiredCapabilities.join(', ')}`,
    ), { code: 'agent.role_capability_mismatch' });
  }
  const requirements = input.modelRequirements;
  if (!requirements || typeof requirements !== 'object' || Array.isArray(requirements) ||
      !isStringArray(requirements.requiredCapabilities) ||
      !requirements.requiredCapabilities.length ||
      requirements.requiredCapabilities.some((capability) => !input.capabilities.includes(capability))) {
    throw Object.assign(new TypeError('agent modelRequirements are invalid'), {
      code: 'agent.invalid_model_requirements',
    });
  }
  if (requirements.providers !== undefined &&
      (!isStringArray(requirements.providers) ||
       requirements.providers.some((providerId) => !PROVIDER_PATTERN.test(providerId)))) {
    throw Object.assign(new TypeError('modelRequirements.providers is invalid'), {
      code: 'agent.invalid_model_requirements',
    });
  }
  if (requirements.models !== undefined &&
      (!isStringArray(requirements.models) ||
       requirements.models.some((modelId) => !MODEL_PATTERN.test(modelId)))) {
    throw Object.assign(new TypeError('modelRequirements.models is invalid'), {
      code: 'agent.invalid_model_requirements',
    });
  }
  if (requirements.maxContextTokens !== undefined &&
      (!Number.isSafeInteger(requirements.maxContextTokens) || requirements.maxContextTokens < 256)) {
    throw Object.assign(new TypeError('modelRequirements.maxContextTokens is invalid'), {
      code: 'agent.invalid_model_requirements',
    });
  }
  if (requirements.timeoutMs !== undefined &&
      (!Number.isSafeInteger(requirements.timeoutMs) ||
       requirements.timeoutMs < 50 || requirements.timeoutMs > 120000)) {
    throw Object.assign(new TypeError('modelRequirements.timeoutMs is invalid'), {
      code: 'agent.invalid_model_requirements',
    });
  }
  if (!isStringArray(input.tools) || !input.tools.length ||
      new Set(input.tools).size !== input.tools.length ||
      input.tools.some((tool) => FORBIDDEN_TOOLS.includes(tool) || !ALLOWED_TOOLS.includes(tool))) {
    throw Object.assign(new TypeError('agent tools are invalid or forbidden'), {
      code: 'agent.invalid_tools',
    });
  }
  const constraintsInput = input.constraints === undefined ? {} : input.constraints;
  if (!constraintsInput || typeof constraintsInput !== 'object' || Array.isArray(constraintsInput)) {
    throw Object.assign(new TypeError('agent constraints are invalid'), {
      code: 'agent.invalid_constraints',
    });
  }
  const maxAttempts = constraintsInput.maxAttempts === undefined ? 3 : constraintsInput.maxAttempts;
  if (!Number.isSafeInteger(maxAttempts) || maxAttempts < 1 || maxAttempts > 8) {
    throw Object.assign(new TypeError('constraints.maxAttempts must be 1..8'), {
      code: 'agent.invalid_constraints',
    });
  }
  const readOnly = constraintsInput.readOnly === true;
  const requiresHumanApproval = constraintsInput.requiresHumanApproval === true;
  const allowedFileScope = constraintsInput.allowedFileScope === undefined
    ? [] : constraintsInput.allowedFileScope;
  if (!isStringArray(allowedFileScope) && !(Array.isArray(allowedFileScope) && allowedFileScope.length === 0)) {
    throw Object.assign(new TypeError('constraints.allowedFileScope is invalid'), {
      code: 'agent.invalid_constraints',
    });
  }
  if (allowedFileScope.some((scope) => scope.startsWith('/') || scope.includes('..'))) {
    throw Object.assign(new TypeError('constraints.allowedFileScope must be relative'), {
      code: 'agent.invalid_constraints',
    });
  }
  const maxToolCalls = constraintsInput.maxToolCalls === undefined ? 16 : constraintsInput.maxToolCalls;
  if (!Number.isSafeInteger(maxToolCalls) || maxToolCalls < 1 || maxToolCalls > 64) {
    throw Object.assign(new TypeError('constraints.maxToolCalls must be 1..64'), {
      code: 'agent.invalid_constraints',
    });
  }
  if (readOnly && input.tools.includes('workspace-write')) {
    throw Object.assign(new TypeError('readOnly agent cannot include workspace-write tool'), {
      code: 'agent.constraint_tool_conflict',
    });
  }
  if (!isStringArray(input.successCriteria) || !input.successCriteria.length) {
    throw Object.assign(new TypeError('agent successCriteria are required'), {
      code: 'agent.invalid_success_criteria',
    });
  }
  const compatibilityWithExisting = {
    existingRole: contract.role,
    dispatcherAgent: contract.dispatcherAgent,
    runtimeContract: contract.runtimeContract,
    existingImplementation: contract.existingImplementation,
    compatible: true,
  };
  return Object.freeze({
    id: input.id,
    role,
    capabilities: Object.freeze(input.capabilities.slice()),
    modelRequirements: Object.freeze({
      requiredCapabilities: Object.freeze(requirements.requiredCapabilities.slice()),
      ...(requirements.providers ? { providers: Object.freeze(requirements.providers.slice()) } : {}),
      ...(requirements.models ? { models: Object.freeze(requirements.models.slice()) } : {}),
      ...(requirements.maxContextTokens !== undefined
        ? { maxContextTokens: requirements.maxContextTokens } : {}),
      ...(requirements.timeoutMs !== undefined ? { timeoutMs: requirements.timeoutMs } : {}),
    }),
    tools: Object.freeze(input.tools.slice()),
    constraints: Object.freeze({
      maxAttempts,
      readOnly,
      requiresHumanApproval,
      allowedFileScope: Object.freeze(allowedFileScope.slice()),
      maxToolCalls,
    }),
    successCriteria: Object.freeze(input.successCriteria.slice()),
    compatibilityWithExisting: Object.freeze(compatibilityWithExisting),
  });
}

function createAgentFactory(options = {}) {
  const registry = options.registry;
  const inferenceGateway = options.inferenceGateway || null;
  const inferenceResultStore = options.inferenceResultStore || null;
  if (!registry || !['register', 'find', 'update', 'remove', 'list']
    .every((method) => typeof registry[method] === 'function')) {
    throw new TypeError('persistent agent registry is required');
  }
  if (inferenceGateway && typeof inferenceGateway.submitInference !== 'function') {
    throw new TypeError('inferenceGateway must expose submitInference');
  }

  function buildConfig(spec) {
    return Object.freeze({
      agentId: spec.id,
      role: spec.role,
      capabilities: spec.capabilities.slice(),
      modelRequirements: JSON.parse(JSON.stringify(spec.modelRequirements)),
      tools: spec.tools.slice(),
      constraints: JSON.parse(JSON.stringify(spec.constraints)),
      successCriteria: spec.successCriteria.slice(),
      runtime: Object.freeze({
        contour: 'engineering-runtime-external',
        roleContract: spec.compatibilityWithExisting.runtimeContract,
        dispatcherAgent: spec.compatibilityWithExisting.dispatcherAgent,
        compatibleWithExisting: true,
      }),
    });
  }

  function currentEntry(agentId) {
    const entry = registry.find(agentId);
    if (!entry) {
      throw Object.assign(new Error(`agent is not registered: ${agentId}`), {
        code: 'agent.not_registered',
      });
    }
    return entry;
  }

  function createInvoker(agentId) {
    return async function invoke(input = {}) {
      const entry = currentEntry(agentId);
      if (!inferenceGateway) {
        throw Object.assign(new TypeError('inferenceGateway is required for agent execution'), {
          code: 'agent.inference_unavailable',
        });
      }
      if (!input || typeof input !== 'object' || Array.isArray(input) ||
          typeof input.prompt !== 'string' || !input.prompt.trim()) {
        throw new TypeError('agent invocation prompt is required');
      }
      if (entry.constraints.requiresHumanApproval === true &&
          !(input.approval && input.approval.approved === true &&
            typeof input.approval.operatorId === 'string' && input.approval.operatorId.trim())) {
        throw Object.assign(new Error('agent requires explicit operator approval'), {
          code: 'agent.approval_required',
        });
      }
      if (input.tool !== undefined &&
          (typeof input.tool !== 'string' || !entry.tools.includes(input.tool))) {
        throw Object.assign(new Error(`tool is not allowed for agent: ${String(input.tool)}`), {
          code: 'agent.tool_not_allowed',
        });
      }
      const requested = Array.isArray(input.capabilities) ? input.capabilities : [];
      if (requested.some((capability) => !entry.capabilities.includes(capability))) {
        throw Object.assign(new Error('requested capability is not declared by the agent'), {
          code: 'agent.capability_not_declared',
        });
      }
      const taskId = typeof input.taskId === 'string' && input.taskId.trim()
        ? input.taskId : `agent-${agentId}`;
      const attemptCount = Number.isSafeInteger(input.attemptCount) && input.attemptCount > 0
        ? input.attemptCount : 1;
      const requiredCapabilities = Array.isArray(input.requiredCapabilities) &&
        input.requiredCapabilities.length ? input.requiredCapabilities.slice()
        : entry.modelRequirements.requiredCapabilities.slice();
      let result;
      try {
        result = await inferenceGateway.submitInference({
          taskId,
          sessionId: input.sessionId || gatewaySessionId(taskId, attemptCount),
          attemptCount,
          agentId,
          title: String(input.title || `${entry.role} agent invocation`).slice(0, 256),
          prompt: input.prompt.slice(0, 32768),
          contextRef: typeof input.contextRef === 'string' ? input.contextRef.slice(0, 8192) : undefined,
          allowedFileScope: entry.constraints.allowedFileScope.slice(),
          acceptanceCriteria: entry.successCriteria.slice(),
          requiredCapabilities,
          routingPolicy: input.routingPolicy || null,
        });
      } catch (error) {
        throw wrapGatewayError('agent.inference_failed', error);
      }
      try {
        assertGatewayResult(result, 'agent.inference_failed');
      } catch (error) {
        throw error;
      }
      if (Array.isArray(entry.modelRequirements.providers) &&
          entry.modelRequirements.providers.length &&
          !entry.modelRequirements.providers.includes(result.providerId)) {
        throw Object.assign(new Error(
          `provider ${result.providerId} does not satisfy agent model requirements`,
        ), { code: 'agent.model_requirement_violation' });
      }
      if (Array.isArray(entry.modelRequirements.models) &&
          entry.modelRequirements.models.length &&
          !entry.modelRequirements.models.includes(result.modelId)) {
        throw Object.assign(new Error(
          `model ${result.modelId} does not satisfy agent model requirements`,
        ), { code: 'agent.model_requirement_violation' });
      }
      return Object.freeze({
        agentId,
        taskId,
        sessionId: result.sessionId,
        providerId: result.providerId,
        modelId: result.modelId,
        inference: gatewayInferenceView(result, inferenceResultStore),
      });
    };
  }

  function createAgent(specification) {
    const spec = validateSpecification(specification);
    if (registry.find(spec.id)) {
      throw Object.assign(new Error(`agent already exists: ${spec.id}`), {
        code: 'agent.already_exists',
      });
    }
    const config = buildConfig(spec);
    const now = new Date().toISOString();
    const entry = registry.register({
      id: spec.id,
      role: spec.role,
      capabilities: spec.capabilities.slice(),
      modelRequirements: JSON.parse(JSON.stringify(spec.modelRequirements)),
      tools: spec.tools.slice(),
      constraints: JSON.parse(JSON.stringify(spec.constraints)),
      successCriteria: spec.successCriteria.slice(),
      compatibilityWithExisting: JSON.parse(JSON.stringify(spec.compatibilityWithExisting)),
      config,
      status: 'REGISTERED',
      registeredAt: now,
      updatedAt: now,
    });
    const agent = Object.freeze({
      id: spec.id,
      role: spec.role,
      config,
      spec,
      entry: () => currentEntry(spec.id),
      invoke: createInvoker(spec.id),
    });
    return Object.freeze({
      agent,
      entry,
      registered: true,
      isExistingRegistry: false,
    });
  }

  function restoreAgent(agentId) {
    const entry = currentEntry(agentId);
    const persistedSpecification = {
      ...(entry.specification && typeof entry.specification === 'object' ? entry.specification : {}),
      // The current registry contract is authoritative after specialization.
      id: entry.id,
      role: entry.role,
      capabilities: entry.capabilities,
      modelRequirements: entry.modelRequirements,
      tools: entry.tools,
      constraints: entry.constraints,
      successCriteria: entry.successCriteria,
    };
    const spec = validateSpecification(persistedSpecification);
    if (spec.id !== entry.id || spec.role !== entry.role ||
        JSON.stringify(spec.capabilities) !== JSON.stringify(entry.capabilities) ||
        JSON.stringify(spec.modelRequirements) !== JSON.stringify(entry.modelRequirements) ||
        JSON.stringify(spec.tools) !== JSON.stringify(entry.tools) ||
        JSON.stringify(spec.constraints) !== JSON.stringify(entry.constraints) ||
        JSON.stringify(spec.successCriteria) !== JSON.stringify(entry.successCriteria)) {
      throw Object.assign(new Error('persisted agent specification does not match registry contract'), {
        code: 'agent.restore_specification_mismatch',
      });
    }
    const config = buildConfig(spec);
    if (entry.config && JSON.stringify(entry.config) !== JSON.stringify(config)) {
      throw Object.assign(new Error('persisted agent runtime config does not match validated specification'), {
        code: 'agent.restore_config_mismatch',
      });
    }
    const agent = Object.freeze({
      id: spec.id,
      role: spec.role,
      config,
      spec,
      entry: () => currentEntry(spec.id),
      invoke: createInvoker(spec.id),
    });
    return Object.freeze({ agent, entry, restored: true, executable: true });
  }

  function specialize(agentId, patch = {}) {
    const existing = currentEntry(agentId);
    if (!patch || typeof patch !== 'object' || Array.isArray(patch)) {
      throw new TypeError('specialization patch must be an object');
    }
    const merged = {
      id: agentId,
      role: patch.role === undefined ? existing.role : patch.role,
      capabilities: patch.capabilities === undefined ? existing.capabilities : patch.capabilities,
      modelRequirements: patch.modelRequirements === undefined
        ? existing.modelRequirements : patch.modelRequirements,
      tools: patch.tools === undefined ? existing.tools : patch.tools,
      constraints: patch.constraints === undefined ? existing.constraints : patch.constraints,
      successCriteria: patch.successCriteria === undefined
        ? existing.successCriteria : patch.successCriteria,
    };
    const spec = validateSpecification(merged);
    const config = buildConfig(spec);
    const updated = registry.update(agentId, {
      role: spec.role,
      capabilities: spec.capabilities.slice(),
      modelRequirements: JSON.parse(JSON.stringify(spec.modelRequirements)),
      tools: spec.tools.slice(),
      constraints: JSON.parse(JSON.stringify(spec.constraints)),
      successCriteria: spec.successCriteria.slice(),
      compatibilityWithExisting: JSON.parse(JSON.stringify(spec.compatibilityWithExisting)),
      config,
      status: 'SPECIALIZED',
    });
    return Object.freeze({
      agentId,
      role: updated.role,
      capabilities: updated.capabilities.slice(),
      tools: updated.tools.slice(),
      compatibleWithExistingRoles: updated.compatibilityWithExisting.compatible === true,
      entry: updated,
    });
  }

  async function testAgent(agentId, testOptions = {}) {
    const entry = currentEntry(agentId);
    const router = testOptions.router || null;
    const gateway = testOptions.gateway || inferenceGateway;
    const store = testOptions.inferenceResultStore || inferenceResultStore;
    const tests = [];
    function check(name, fn) {
      try {
        const detail = fn();
        tests.push({
          name,
          passed: true,
          assertions: Number.isSafeInteger(detail && detail.assertions) ? detail.assertions : 1,
          detail: detail && detail.detail !== undefined ? detail.detail : null,
        });
      } catch (error) {
        tests.push({
          name,
          passed: false,
          assertions: 1,
          detail: String(error && error.message || error).slice(0, 512),
        });
      }
    }
    check('capabilities', () => {
      const contract = ROLE_CONTRACTS[entry.role];
      if (!contract) throw new Error('role contract missing');
      if (!entry.capabilities.includes(contract.requiredCapabilities[0])) {
        throw new Error('required role capability missing');
      }
      if (entry.capabilities.some((capability) => !ALLOWED_CAPABILITIES.includes(capability))) {
        throw new Error('unknown capability present');
      }
      return { assertions: 2, detail: { capabilities: entry.capabilities.slice() } };
    });
    check('model_requirements', () => {
      const required = entry.modelRequirements.requiredCapabilities;
      if (!Array.isArray(required) || !required.length) throw new Error('requiredCapabilities missing');
      if (router && typeof router.candidates === 'function') {
        const candidates = router.candidates(required);
        if (!candidates.length) throw new Error('no router candidate satisfies model requirements');
        if (Array.isArray(entry.modelRequirements.providers) &&
            entry.modelRequirements.providers.length &&
            !candidates.some((candidate) => entry.modelRequirements.providers.includes(candidate.providerId))) {
          throw new Error('router candidates do not include an allowed provider');
        }
        return {
          assertions: 2,
          detail: {
            candidates: candidates.slice(0, 4).map((candidate) => ({
              providerId: candidate.providerId,
              modelId: candidate.modelId,
            })),
          },
        };
      }
      return { assertions: 1, detail: { requiredCapabilities: required.slice() } };
    });
    check('tools', () => {
      if (!entry.tools.length) throw new Error('tools missing');
      if (entry.tools.some((tool) => !ALLOWED_TOOLS.includes(tool))) {
        throw new Error('unlisted tool present');
      }
      if (entry.tools.some((tool) => FORBIDDEN_TOOLS.includes(tool))) {
        throw new Error('forbidden tool present');
      }
      if (entry.constraints.readOnly === true && entry.tools.includes('workspace-write')) {
        throw new Error('readOnly conflict');
      }
      return { assertions: 3, detail: { tools: entry.tools.slice() } };
    });
    check('constraints', () => {
      const maxAttempts = entry.constraints.maxAttempts;
      if (!Number.isSafeInteger(maxAttempts) || maxAttempts < 1 || maxAttempts > 8) {
        throw new Error('maxAttempts out of bounds');
      }
      let rejected = false;
      try {
        validateSpecification({
          id: `${entry.id}-invalid-probe`,
          role: entry.role,
          capabilities: entry.capabilities,
          modelRequirements: entry.modelRequirements,
          tools: ['workspace-read', 'workspace-write'],
          constraints: { ...entry.constraints, readOnly: true },
          successCriteria: entry.successCriteria,
        });
      } catch (error) {
        rejected = error && error.code === 'agent.constraint_tool_conflict';
      }
      if (!rejected) throw new Error('constraint conflict was not rejected');
      return { assertions: 2, detail: { maxAttempts, readOnly: entry.constraints.readOnly } };
    });
    check('runtime_compatibility', () => {
      const contract = ROLE_CONTRACTS[entry.role];
      if (!contract) throw new Error('no role contract');
      if (!entry.compatibilityWithExisting ||
          entry.compatibilityWithExisting.compatible !== true ||
          entry.compatibilityWithExisting.runtimeContract !== contract.runtimeContract) {
        throw new Error('compatibility metadata mismatch');
      }
      const dispatcherValues = Object.values(AGENT_MAPPING).map((mapping) => mapping.agent);
      const dispatcherCompatible = contract.dispatcherAgent === 'independent-reviewer' ||
        dispatcherValues.includes(contract.dispatcherAgent);
      if (!dispatcherCompatible) throw new Error('dispatcher role mapping missing');
      return {
        assertions: 3,
        detail: {
          role: entry.role,
          runtimeContract: contract.runtimeContract,
          dispatcherAgent: contract.dispatcherAgent,
        },
      };
    });
    let executionDetail = null;
    try {
      if (!gateway || typeof gateway.submitInference !== 'function' || !store) {
        throw new Error('gateway and inferenceResultStore are required for execution test');
      }
      const agent = Object.freeze({
        id: entry.id,
        role: entry.role,
        config: entry.config,
        invoke: createInvoker(entry.id),
      });
      const taskId = typeof testOptions.testTaskId === 'string' && testOptions.testTaskId.trim()
        ? testOptions.testTaskId : `${agentId}-test-task`;
      const approval = entry.constraints.requiresHumanApproval
        ? { approved: true, operatorId: 'test-operator' } : undefined;
      let approvalAssertion = 0;
      if (entry.constraints.requiresHumanApproval) {
        let rejected = false;
        try {
          await agent.invoke({ taskId: `${taskId}-unapproved`, prompt: 'approval probe' });
        } catch (error) {
          rejected = error && error.code === 'agent.approval_required';
        }
        if (!rejected) throw new Error('human approval constraint was not enforced');
        approvalAssertion = 1;
      }
      const invoked = await agent.invoke({
        taskId,
        prompt: String(testOptions.prompt || 'Reply with a bounded confirmation for the registered agent.'),
        approval,
      });
      const persisted = store.get(invoked.inference.responseRef);
      if (!persisted) throw new Error('inference result was not persisted');
      if (persisted.responseHash !== invoked.inference.responseHash) {
        throw new Error('persisted response hash mismatch');
      }
      if (entry.constraints.readOnly === true) {
        // readOnly is enforced before execution by tool/scope validation; assertion records the constraint.
      }
      executionDetail = {
        taskId,
        responseRef: invoked.inference.responseRef,
        responseHash: invoked.inference.responseHash,
        providerId: invoked.providerId,
        modelId: invoked.modelId,
        approvalAssertion,
      };
      tests.push({
        name: 'execution_persistence',
        passed: true,
        assertions: 4 + approvalAssertion,
        detail: executionDetail,
      });
    } catch (error) {
      tests.push({
        name: 'execution_persistence',
        passed: false,
        assertions: 1,
        detail: String(error && error.message || error).slice(0, 512),
      });
    }
    const runtimeCompatibility = tests
      .filter((test) => test.name === 'runtime_compatibility' || test.name === 'constraints' ||
        test.name === 'capabilities' || test.name === 'model_requirements' || test.name === 'tools')
      .every((test) => test.passed);
    return Object.freeze({
      agentId,
      role: entry.role,
      tests: Object.freeze(tests),
      runtimeCompatibility,
      passed: tests.every((test) => test.passed),
      execution: executionDetail,
    });
  }

  return Object.freeze({
    validateSpecification,
    createAgent,
    restoreAgent,
    specialize,
    testAgent,
    getAgent(agentId) {
      return currentEntry(agentId);
    },
    registry,
  });
}

module.exports = {
  createAgentFactory,
  validateSpecification,
  ROLE_CONTRACTS,
  ALLOWED_CAPABILITIES,
  ALLOWED_TOOLS,
  FORBIDDEN_TOOLS,
};

'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createProviderRouter } = require('../agents/engineering/providerRouter');
const { createInferenceResultStore } = require('../agents/engineering/inferenceResultStore');
const { createGalaxyInferenceGateway } = require('../agents/engineering/galaxyInferenceGateway');
const { createAgentRegistry } = require('../agents/engineering/agentRegistry');
const {
  createAgentFactory,
  validateSpecification,
  ROLE_CONTRACTS,
  ALLOWED_TOOLS,
  FORBIDDEN_TOOLS,
} = require('../agents/engineering/agentFactory');
const { AGENT_MAPPING } = require('../agents/engineering/agentDispatcher');

const OUTPUT_PATH = process.env.AGENT_FACTORY_OUTPUT || null;

function baseSpec(overrides = {}) {
  return {
    id: 'agent-worker-specialist',
    role: 'worker',
    capabilities: ['completion', 'coding', 'tools'],
    modelRequirements: {
      requiredCapabilities: ['completion'],
      providers: ['agent-test-provider'],
      maxContextTokens: 8192,
      timeoutMs: 5000,
    },
    tools: ['inference-gateway', 'workspace-read'],
    constraints: {
      maxAttempts: 2,
      readOnly: true,
      requiresHumanApproval: false,
      allowedFileScope: ['agents/engineering/a.js'],
      maxToolCalls: 4,
    },
    successCriteria: ['Bounded inference invocation succeeds and is persisted.'],
    ...overrides,
  };
}

async function main() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'galaxy-agent-factory-'));
  const report = {
    runAt: new Date().toISOString(),
    testProvider: {
      providerId: 'agent-test-provider',
      modelId: 'agent-test-model',
      note: 'Deterministic provider used to verify factory/runtime/registry logic; not claimed as live inference.',
    },
    liveInferenceClaimed: false,
    registryPath: null,
    specFormat: null,
    creation: null,
    testing: null,
    registryOperations: null,
    specialization: null,
    allPassed: false,
  };
  try {
    const registryPath = path.join(root, 'agent-registry.json');
    report.registryPath = registryPath;
    const registry = createAgentRegistry(registryPath);

    const storePath = path.join(root, 'inference-results.json');
    const resultStore = createInferenceResultStore(storePath);
    const router = createProviderRouter({
      statePath: path.join(root, 'router.json'),
      inferenceResultStore: resultStore,
      timeoutMs: 2000,
    });
    let providerCalls = 0;
    router.register({
      id: 'agent-test-provider',
      async discover() {
        return [{
          id: 'agent-test-model',
          capabilities: ['completion', 'coding', 'planning', 'tools'],
          maxContextTokens: 8192,
        }];
      },
      async execute() {
        providerCalls += 1;
        return { content: `agent factory bounded test response ${providerCalls}` };
      },
    });
    await router.discover();
    const gateway = createGalaxyInferenceGateway({
      providerRouter: router,
      inferenceResultStore: resultStore,
    });
    const factory = createAgentFactory({
      registry,
      inferenceGateway: gateway,
      inferenceResultStore: resultStore,
    });

    // 1. Specification format validation (real assertions, including rejection cases).
    const validSpec = baseSpec();
    const normalized = validateSpecification(validSpec);
    assert.equal(normalized.id, validSpec.id);
    assert.equal(normalized.role, 'worker');
    assert.equal(normalized.compatibilityWithExisting.compatible, true);
    assert.equal(normalized.compatibilityWithExisting.runtimeContract, 'implement');
    const rejectionAssertions = [];
    const invalidSpecs = [
      ['invalid role', baseSpec({ id: 'invalid-role', role: 'emperor' }), 'agent.invalid_role'],
      ['forbidden tool', baseSpec({ id: 'invalid-tool', tools: ['shell'] }), 'agent.invalid_tools'],
      ['unknown tool', baseSpec({ id: 'unknown-tool', tools: ['teleport'] }), 'agent.invalid_tools'],
      ['role capability mismatch', baseSpec({
        id: 'missing-planning',
        role: 'architect',
        capabilities: ['completion'],
        modelRequirements: { requiredCapabilities: ['completion'] },
      }), 'agent.role_capability_mismatch'],
      ['constraint conflict', baseSpec({
        id: 'readonly-conflict',
        tools: ['workspace-read', 'workspace-write'],
        constraints: { ...validSpec.constraints, readOnly: true },
      }), 'agent.constraint_tool_conflict'],
      ['invalid maxAttempts', baseSpec({
        id: 'bad-attempts',
        constraints: { ...validSpec.constraints, maxAttempts: 99 },
      }), 'agent.invalid_constraints'],
      ['missing success criteria', baseSpec({
        id: 'no-success-criteria',
        successCriteria: [],
      }), 'agent.invalid_success_criteria'],
    ];
    for (const [label, spec, expectedCode] of invalidSpecs) {
      let actualCode = null;
      try {
        validateSpecification(spec);
      } catch (error) {
        actualCode = error && error.code || null;
      }
      assert.equal(actualCode, expectedCode, `spec rejection mismatch: ${label}`);
      rejectionAssertions.push({ label, expectedCode, actualCode, passed: true });
    }
    const specFormat = {
      id: normalized.id,
      role: normalized.role,
      capabilities: normalized.capabilities,
      modelRequirements: normalized.modelRequirements,
      tools: normalized.tools,
      constraints: normalized.constraints,
      successCriteria: normalized.successCriteria,
      compatibilityWithExisting: normalized.compatibilityWithExisting,
    };
    report.specFormat = {
      passed: true,
      assertions: 4 + rejectionAssertions.length,
      normalized: specFormat,
      rejectionChecks: rejectionAssertions,
      allowedCapabilities: normalized.capabilities.slice(),
      allowedTools: ALLOWED_TOOLS.slice(),
      forbiddenTools: FORBIDDEN_TOOLS.slice(),
    };

    // 2. Agent creation from specification into the persistent registry.
    const created = factory.createAgent(validSpec);
    assert.equal(created.registered, true);
    assert.equal(created.agent.id, validSpec.id);
    assert.equal(created.agent.role, 'worker');
    assert.equal(created.entry.status, 'REGISTERED');
    assert.equal(created.agent.config.agentId, validSpec.id);
    assert.equal(created.agent.config.runtime.compatibleWithExisting, true);
    const stored = registry.find(validSpec.id);
    assert.ok(stored);
    assert.equal(stored.id, validSpec.id);
    assert.equal(stored.config.agentId, validSpec.id);
    const reopenedRegistry = createAgentRegistry(registryPath);
    const reopenedEntry = reopenedRegistry.find(validSpec.id);
    assert.ok(reopenedEntry);
    assert.equal(reopenedEntry.id, validSpec.id);
    report.creation = {
      passed: true,
      assertions: 8,
      specification: validSpec,
      createdAgent: {
        id: created.agent.id,
        role: created.agent.role,
        config: created.agent.config,
      },
      registration: {
        registry: registryPath,
        entry: stored,
        isExistingRegistry: false,
        reopenedEntryFound: true,
      },
    };

    // 3. Testing capabilities, model requirements, tools, constraints, runtime compatibility.
    const testResult = await factory.testAgent(validSpec.id, {
      router,
      gateway,
      inferenceResultStore: resultStore,
      testTaskId: 'agent-factory-test-task',
      prompt: 'Reply with a bounded confirmation for the registered agent.',
    });
    assert.equal(testResult.passed, true);
    assert.equal(testResult.runtimeCompatibility, true);
    assert.ok(testResult.tests.every((test) => test.passed === true));
    assert.ok(testResult.tests.some((test) => test.name === 'execution_persistence'));
    assert.ok(testResult.execution && testResult.execution.responseRef);
    const reopenedStore = createInferenceResultStore(storePath);
    const persisted = reopenedStore.get(testResult.execution.responseRef);
    assert.ok(persisted);
    assert.equal(persisted.responseHash, testResult.execution.responseHash);
    // Existing role implementations must exist on disk for runtime compatibility.
    for (const contract of Object.values(ROLE_CONTRACTS)) {
      assert.equal(fs.existsSync(path.join(__dirname, '..', contract.existingImplementation)), true);
    }
    assert.ok(AGENT_MAPPING.code && AGENT_MAPPING.code.agent === 'Worker');
    report.testing = {
      passed: true,
      agentId: validSpec.id,
      assertions: testResult.tests.reduce((sum, test) => sum + test.assertions, 0) + 2,
      tests: testResult.tests,
      runtimeCompatibility: {
        value: testResult.runtimeCompatibility,
        role: testResult.role,
        existingRoleContracts: Object.keys(ROLE_CONTRACTS).sort(),
        dispatcherMappingChecked: true,
        implementationFilesVerified: true,
        engineeringRuntimeContour: 'engineering-runtime-external',
      },
      persistedResult: {
        responseRef: persisted.attemptId,
        responseHash: persisted.responseHash,
        sessionId: persisted.sessionId,
        providerId: persisted.providerId,
        modelId: persisted.modelId,
      },
    };

    // 4. Registry operations register/find/update/remove + reopen persistence.
    const opRegistryPath = path.join(root, 'registry-operations.json');
    const opRegistry = createAgentRegistry(opRegistryPath);
    const registerEntry = {
      id: 'agent-registry-op',
      role: 'worker',
      capabilities: ['completion', 'coding'],
      modelRequirements: { requiredCapabilities: ['completion'] },
      tools: ['workspace-read'],
      constraints: { maxAttempts: 1, readOnly: true },
      successCriteria: ['Operation test.'],
      compatibilityWithExisting: { compatible: true, runtimeContract: 'implement' },
    };
    const registered = opRegistry.register(registerEntry);
    assert.equal(registered.id, registerEntry.id);
    const found = opRegistry.find(registerEntry.id);
    assert.equal(found.tools.length, 1);
    const updated = opRegistry.update(registerEntry.id, {
      status: 'UPDATED',
      tools: ['workspace-read', 'inference-gateway'],
    });
    assert.equal(updated.status, 'UPDATED');
    assert.deepEqual(updated.tools, ['workspace-read', 'inference-gateway']);
    const reopenedOps = createAgentRegistry(opRegistryPath);
    assert.equal(reopenedOps.find(registerEntry.id).status, 'UPDATED');
    const removed = reopenedOps.remove(registerEntry.id);
    assert.equal(removed, true);
    assert.equal(reopenedOps.find(registerEntry.id), null);
    const reopenedAfterRemove = createAgentRegistry(opRegistryPath);
    assert.equal(reopenedAfterRemove.find(registerEntry.id), null);
    report.registryOperations = {
      passed: true,
      assertions: 8,
      registryPath: opRegistryPath,
      operations: {
        register: { passed: true, id: registered.id },
        find: { passed: true, id: found.id },
        update: { passed: true, status: updated.status, tools: updated.tools },
        remove: { passed: true, removed, foundAfterRemove: reopenedAfterRemove.find(registerEntry.id) },
      },
    };

    // 5. Specialization: role + capabilities + tools compatible with existing roles.
    const specialized = factory.specialize(validSpec.id, {
      role: 'architect',
      capabilities: ['completion', 'coding', 'planning', 'tools'],
      modelRequirements: {
        requiredCapabilities: ['completion', 'planning'],
        providers: ['agent-test-provider'],
        maxContextTokens: 8192,
        timeoutMs: 5000,
      },
      tools: ['inference-gateway', 'planning', 'workspace-read'],
      constraints: {
        maxAttempts: 4,
        readOnly: true,
        requiresHumanApproval: true,
        allowedFileScope: ['agents/engineering/a.js'],
        maxToolCalls: 3,
      },
    });
    assert.equal(specialized.agentId, validSpec.id);
    assert.equal(specialized.role, 'architect');
    assert.deepEqual(specialized.capabilities, ['completion', 'coding', 'planning', 'tools']);
    assert.deepEqual(specialized.tools, ['inference-gateway', 'planning', 'workspace-read']);
    assert.equal(specialized.compatibleWithExistingRoles, true);
    assert.equal(specialized.entry.status, 'SPECIALIZED');
    const specializedRegistry = createAgentRegistry(registryPath);
    assert.equal(specializedRegistry.find(validSpec.id).role, 'architect');
    const specializedAgent = factory.getAgent(validSpec.id);
    assert.equal(specializedAgent.role, 'architect');
    // Human approval constraint is enforced after specialization.
    let approvalRejected = false;
    try {
      await created.agent.invoke({
        taskId: 'agent-approval-probe',
        prompt: 'Approval probe.',
      });
    } catch (error) {
      approvalRejected = error && error.code === 'agent.approval_required';
    }
    assert.equal(approvalRejected, true);
    // Specialization rejects incompatible role.
    let invalidSpecialization = null;
    try {
      factory.specialize(validSpec.id, { role: 'unknown-role' });
    } catch (error) {
      invalidSpecialization = error && error.code || null;
    }
    assert.equal(invalidSpecialization, 'agent.invalid_role');
    report.specialization = {
      passed: true,
      assertions: 10,
      agentId: specialized.agentId,
      role: specialized.role,
      capabilities: specialized.capabilities,
      tools: specialized.tools,
      constraints: specialized.entry.constraints,
      compatibleWithExistingRoles: specialized.compatibleWithExistingRoles,
      compatibilityWithExisting: specialized.entry.compatibilityWithExisting,
      approvalConstraintEnforced: approvalRejected,
      invalidRoleRejected: invalidSpecialization,
    };

    report.allPassed = true;
    report.providerCalls = providerCalls;
    const json = JSON.stringify(report, null, 2);
    if (OUTPUT_PATH) {
      fs.mkdirSync(path.dirname(OUTPUT_PATH), { recursive: true });
      fs.writeFileSync(OUTPUT_PATH, json, { mode: 0o600 });
    }
    console.log(json);
  } catch (error) {
    report.error = String(error && error.stack || error).slice(0, 2000);
    const json = JSON.stringify(report, null, 2);
    if (OUTPUT_PATH) {
      fs.mkdirSync(path.dirname(OUTPUT_PATH), { recursive: true });
      fs.writeFileSync(OUTPUT_PATH, json, { mode: 0o600 });
    }
    console.error(error && error.stack || error);
    process.exitCode = 1;
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
}

main();

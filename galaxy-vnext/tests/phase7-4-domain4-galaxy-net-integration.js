'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createCivilizationCompositionRoot } = require('../civilization/compositionRoot');
const { NodeIdentity } = require('../network');
const { createPersistentTaskLedger } = require('../agents/engineering/persistentTaskLedger');

async function main() {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'galaxy-domain4-net-'));
  const root = createCivilizationCompositionRoot({
    dataDir,
    legacyAgents: [
      { id: 'historical-scout-001', name: 'Historical Scout', power: 0.66, experience: 12 },
    ],
    network: { host: '127.0.0.1', port: 0 },
    agentFactory: {
      inferenceGateway: {
        async submitInference(request) {
          return {
            status: 'SUCCEEDED',
            taskId: request.taskId,
            sessionId: request.sessionId,
            providerId: 'domain4-swarm-test-provider',
            modelId: 'domain4-swarm-test-model',
            responseRef: null,
            responseHash: null,
          };
        },
      },
    },
    startServices: ['galaxyNetwork'],
  });
  try {
    const services = root.initialize();
    assert.ok(services.agentFactory, 'Domain 4 factory is part of the composition root');
    assert.ok(services.galaxyNetwork, 'Domain 11 network is part of the composition root');
    assert.equal(root.legacyAgentImportReport.imported.length, 1);
    assert.equal(services.agentFactory.registry.find('historical-scout-001').role, 'analyst');
    assert.strictEqual(root.dependencies.agentFactory.agentScheduler, services.agentScheduler);
    assert.strictEqual(root.dependencies.galaxyNetwork.agentFactory, services.agentFactory);
    assert.strictEqual(root.dependencies.galaxyNetwork.agentScheduler, services.agentScheduler);

    const created = services.agentFactory.createInCivilization('worker', {
      id: 'integration-worker-001',
      name: 'Integration Worker',
    }, { empireId: 'aurora', specialization: 'engineering' });
    assert.strictEqual(created.registered, true);
    assert.strictEqual(created.civilizationLifecycle.spawned, true);
    assert.strictEqual(services.agentFactory.registry.find('integration-worker-001').id, 'integration-worker-001');
    const factoryInvocation = await services.agentFactory.invokeAgent('integration-worker-001', {
      taskId: 'domain4-factory-invocation',
      title: 'Bounded Factory invocation integration test',
      prompt: 'Return a short confirmation that the bounded agent invocation reached the configured inference gateway.',
    });
    assert.equal(factoryInvocation.agentId, 'integration-worker-001');
    assert.equal(factoryInvocation.taskId, 'domain4-factory-invocation');
    assert.equal(factoryInvocation.inference.status, 'SUCCEEDED',
      'Factory invocation must use the configured shared Inference Gateway');
    await assert.rejects(
      services.agentFactory.invokeAgent('missing-agent-001', {
        taskId: 'domain4-missing-agent',
        prompt: 'This invocation must not be routed.',
      }),
      (error) => error.code === 'agent.not_initialized',
    );
    services.agentFactory.registry.update('integration-worker-001', { trust: 'revoked' });
    await assert.rejects(
      services.agentFactory.invokeAgent('integration-worker-001', {
        taskId: 'domain4-revoked-agent',
        prompt: 'A revoked agent must not reach inference.',
      }),
      (error) => error.code === 'agent.trust_blocked',
    );
    services.agentFactory.registry.update('integration-worker-001', { trust: 'unverified' });
    const worldAfterSpawn = services.kernel.getState();
    assert.strictEqual(worldAfterSpawn.agents['integration-worker-001'].role, 'worker');
    assert.strictEqual(worldAfterSpawn.agentCivilization.agents['integration-worker-001'].lifecycle.state, 'active');
    assert.strictEqual(worldAfterSpawn.agentCivilization.agents['integration-worker-001'].identity.empireId, 'aurora');
    assert.strictEqual(services.agentFactory.swarmIntelligence, root.dependencies.agentFactory.swarmIntelligence);
    assert.deepEqual(
      services.agentFactory.swarmIntelligence.listMembers().map((member) => member.id),
      ['historical-scout-001', 'integration-worker-001'],
      'factory-created and imported agents are registered in the shared Swarm roster',
    );
    const swarmPlan = await services.agentFactory.swarmIntelligence.coordinate({
      taskId: 'domain4-swarm-integration',
      objective: 'Assign a bounded review of the agent roster.',
      requiredCapabilities: ['completion'],
    });
    assert.equal(swarmPlan.distributedConsensus, false);
    assert.deepEqual(swarmPlan.memberIds, ['historical-scout-001', 'integration-worker-001']);
    assert.equal(swarmPlan.inference.status, 'SUCCEEDED');

    // Team formation is deterministic and uses the same Factory/Swarm roster.
    const teamInput = {
      taskId: 'domain4-team-composition',
      objective: 'Build a bounded implementation and verification team.',
      requiredRoles: ['analyst', 'worker'],
      requiredCapabilities: ['analysis', 'coding', 'verification'],
      maxMembers: 4,
    };
    const teamA = services.agentFactory.swarmIntelligence.composeTeam(teamInput);
    const teamB = services.agentFactory.swarmIntelligence.composeTeam(teamInput);
    assert.deepEqual(teamA, teamB, 'same roster and requirements produce the same team');
    assert.equal(teamA.complete, false,
      'unavailable capabilities are reported, never silently fabricated');
    assert.deepEqual(teamA.memberIds, ['historical-scout-001', 'integration-worker-001']);
    assert.deepEqual(teamA.unmet.capabilities, ['verification']);
    assert.deepEqual(teamA.unmet.roles, []);
    assert.equal(teamA.dispatched, false, 'composition does not imply task execution');
    assert.equal(teamA.distributedConsensus, false);
    const teamValidation = services.agentFactory.swarmIntelligence.validateTeamPlan(teamA);
    assert.equal(teamValidation.valid, false,
      'an incomplete team plan cannot be promoted to executable work');
    assert.ok(teamValidation.reasons.includes('team_requirements_unmet'));
    assert.ok(Object.isFrozen(teamA.assignments));
    assert.ok(Object.isFrozen(teamA.assignments[0]));
    assert.ok(Object.isFrozen(teamA.assignments[0].capabilities));
    assert.ok(Object.isFrozen(teamA.unmet.capabilities));
    assert.throws(() => services.agentFactory.swarmIntelligence.composeTeam({
      objective: 'Invalid team request',
      maxMembers: 33,
    }), RangeError);
    assert.throws(() => services.agentFactory.swarmIntelligence.composeTeam({
      objective: 'Invalid team request',
      requiredRoles: 'worker',
    }), TypeError);

    const specialized = services.agentFactory.specialize('integration-worker-001', {
      role: 'tester',
      capabilities: ['completion', 'testing', 'verification', 'tools'],
      modelRequirements: { requiredCapabilities: ['completion', 'verification'] },
      tools: ['inference-gateway', 'verification', 'test-execution', 'workspace-read'],
    });
    assert.equal(specialized.role, 'tester');
    const staleTeamValidation = services.agentFactory.swarmIntelligence.validateTeamPlan(teamA);
    assert.equal(staleTeamValidation.valid, false);
    assert.ok(staleTeamValidation.reasons.includes('team_plan_stale'),
      'specialization invalidates team proposals made against the previous roster revision');
    assert.equal(
      services.agentFactory.swarmIntelligence.listMembers()
        .find((member) => member.id === 'integration-worker-001').role,
      'tester',
      'specialization updates the shared Swarm roster from the canonical factory registry',
    );
    const rolledBack = services.agentFactory.rollbackSpecialization('integration-worker-001');
    assert.equal(rolledBack.operation, 'rollback');
    assert.equal(services.agentFactory.registry.find('integration-worker-001').role, 'worker');
    assert.equal(
      services.agentFactory.swarmIntelligence.listMembers()
        .find((member) => member.id === 'integration-worker-001').role,
      'worker',
      'rollback restores the previous Factory contract and shared Swarm membership',
    );
    const completeTeam = services.agentFactory.swarmIntelligence.composeTeam({
      taskId: 'domain4-durable-team-task',
      objective: 'Assign the available worker to a bounded coding task.',
      requiredRoles: ['worker'],
      requiredCapabilities: ['coding', 'completion'],
      maxMembers: 2,
    });
    assert.equal(completeTeam.complete, true);
    const completeTeamValidation = services.agentFactory.swarmIntelligence.validateTeamPlan(completeTeam);
    assert.equal(completeTeamValidation.valid, true,
      'a complete team proposal is valid only against its current canonical roster revision');
    assert.deepEqual(completeTeam.memberIds, ['integration-worker-001']);

    // A complete, current team proposal becomes a durable ledger assignment.
    // This records the worker lead and the complete roster, but does not launch
    // execution: the canonical Engineering Controller retains that authority.
    const ledgerPath = path.join(dataDir, 'engineering-tasks.json');
    const taskLedger = createPersistentTaskLedger(ledgerPath);
    try {
      const teamTaskBridge = services.agentFactory.createTeamTaskBridge({ ledger: taskLedger });
      const taskContract = {
        taskId: 'domain4-durable-team-task',
        title: 'Persist Domain 4 team assignment',
        description: 'Create an auditable, bounded team task from the current Swarm proposal.',
        priority: 20,
        allowedFileScope: ['galaxy-vnext/agents/engineering/'],
        prohibitedOperations: ['commit', 'push', 'public-deploy'],
        acceptanceCriteria: ['Task and complete team assignment survive ledger reopen.'],
        requiredTests: ['node tests/phase7-4-domain4-galaxy-net-integration.js'],
      };
      assert.throws(() => teamTaskBridge.persistTeamTask({
        plan: completeTeam,
        task: { ...taskContract, taskId: 'different-ledger-task-id' },
      }), (error) => error.code === 'domain4.task_identity_mismatch');
      const persistedTeamTask = teamTaskBridge.persistTeamTask({
        plan: completeTeam,
        task: taskContract,
      });
      assert.equal(persistedTeamTask.created, true);
      assert.equal(persistedTeamTask.dispatched, false);
      assert.equal(persistedTeamTask.task.status, 'READY');
      assert.equal(persistedTeamTask.task.assignedAgent, null);
      assert.equal(persistedTeamTask.recommendedLeadAgentId, 'integration-worker-001');
      const teamEvidence = persistedTeamTask.task.featureEvidence.find((item) =>
        item.type === 'domain4.team-assignment');
      assert.ok(teamEvidence);
      assert.equal(teamEvidence.teamPlan.planDigest, persistedTeamTask.planDigest);
      assert.deepEqual(teamEvidence.teamPlan.memberIds, ['integration-worker-001']);
      const idempotentTeamTask = teamTaskBridge.persistTeamTask({
        plan: completeTeam,
        task: taskContract,
      });
      assert.equal(idempotentTeamTask.created, false);
      assert.equal(idempotentTeamTask.planDigest, persistedTeamTask.planDigest);
      assert.equal(taskLedger.get(taskContract.taskId).status, 'READY',
        'team persistence must not bypass Controller-authorized assignment');
      assert.throws(() => teamTaskBridge.assignTeamTask({
        taskId: taskContract.taskId,
        providerId: 'domain4-test-provider',
      }), (error) => error.code === 'domain4.controller_unavailable');
      let controllerAssignmentCalls = 0;
      services.agentFactory.registry.update('integration-worker-001', { trust: 'revoked' });
      const trustGuardBridge = services.agentFactory.createTeamTaskBridge({
        ledger: taskLedger,
        controller: {
          assignTask() {
            throw new Error('revoked team member must never reach Controller assignment');
          },
        },
      });
      assert.throws(() => trustGuardBridge.assignTeamTask({
        taskId: taskContract.taskId,
        providerId: 'domain4-test-provider',
      }), (error) => error.code === 'domain4.team_member_ineligible');
      services.agentFactory.registry.update('integration-worker-001', { trust: 'unverified' });
      const controllerBridge = services.agentFactory.createTeamTaskBridge({
        ledger: taskLedger,
        controller: {
          assignTask(taskId, assignment) {
            controllerAssignmentCalls += 1;
            return taskLedger.transition(taskId, 'ASSIGNED', {
              assignedAgent: assignment.agentId,
              executionProvider: assignment.providerId,
            });
          },
        },
      });
      const authorizedAssignment = controllerBridge.assignTeamTask({
        taskId: taskContract.taskId,
        providerId: 'domain4-test-provider',
      });
      assert.equal(authorizedAssignment.task.status, 'ASSIGNED');
      assert.equal(authorizedAssignment.assignedAgentId, 'integration-worker-001');
      assert.equal(authorizedAssignment.providerId, 'domain4-test-provider');
      assert.equal(controllerAssignmentCalls, 1);
      const idempotentAssignment = controllerBridge.assignTeamTask({
        taskId: taskContract.taskId,
        providerId: 'domain4-test-provider',
      });
      assert.equal(idempotentAssignment.created, false);
      assert.equal(controllerAssignmentCalls, 1,
        'idempotent controller assignment must not issue a second transition');
      const tamperBridge = services.agentFactory.createTeamTaskBridge({
        ledger: {
          add: (...args) => taskLedger.add(...args),
          transition: (...args) => taskLedger.transition(...args),
          get(taskId) {
            const record = taskLedger.get(taskId);
            record.featureEvidence[0].teamPlan.objective += ' tampered';
            return record;
          },
        },
        controller: {
          assignTask() {
            throw new Error('tampered team evidence must never reach Controller assignment');
          },
        },
      });
      assert.throws(() => tamperBridge.assignTeamTask({
        taskId: taskContract.taskId,
        providerId: 'domain4-test-provider',
      }), (error) => error.code === 'domain4.team_evidence_integrity');
      assert.throws(() => teamTaskBridge.persistTeamTask({
        plan: teamA,
        task: { ...taskContract, taskId: 'domain4-stale-team-task' },
      }), (error) => error.code === 'domain4.team_plan_rejected');
      assert.throws(() => teamTaskBridge.persistTeamTask({
        plan: completeTeam,
        task: { ...taskContract, title: 'Conflicting task identity' },
      }), (error) => error.code === 'domain4.task_id_conflict');
      taskLedger.close();
      const reopenedTaskLedger = createPersistentTaskLedger(ledgerPath);
      try {
        const reopenedTeamTask = reopenedTaskLedger.get(taskContract.taskId);
        assert.equal(reopenedTeamTask.status, 'ASSIGNED');
        assert.equal(reopenedTeamTask.assignedAgent, 'integration-worker-001');
        assert.equal(reopenedTeamTask.featureEvidence[0].teamPlan.planDigest, persistedTeamTask.planDigest);
      } finally {
        reopenedTaskLedger.close();
      }
    } finally {
      try { taskLedger.close(); } catch (_) {}
    }

    const schedulerRound = await services.agentScheduler.runTick({ maxAgents: 1 });
    assert.strictEqual(schedulerRound.scheduled, 1);
    assert.strictEqual(schedulerRound.cycles, 1, 'factory-created agent participates in canonical scheduler rounds');

    // Start only GAL-NET through the root; Kernel and other services remain independent.
    await root.start();

    // Exercise actual UDP seed discovery on loopback; no public interface is opened.
    const seed = services.galaxyNetwork;
    const advertisement = seed.advertisement();
    assert.ok(advertisement.capabilities.includes('agent-factory'));
    assert.ok(advertisement.capabilities.includes('agent-count:2'));
    assert.strictEqual(NodeIdentity.verifyAdvertisement(advertisement), true);
    const joiningNode = new (require('../network').GalaxyNetwork)({
      host: '127.0.0.1',
      port: 0,
      seedNodes: [{ host: '127.0.0.1', port: seed.port }],
    });
    try {
      await joiningNode.start();
      const deadline = Date.now() + 1500;
      while (Date.now() < deadline &&
          (!seed.directory.get(joiningNode.identity.nodeId) ||
           !joiningNode.directory.get(seed.identity.nodeId))) {
        await new Promise((resolve) => setTimeout(resolve, 20));
      }
      assert.ok(seed.directory.get(joiningNode.identity.nodeId), 'seed accepts signed joining node');
      assert.ok(joiningNode.directory.get(seed.identity.nodeId), 'joining node receives signed seed identity');
    } finally {
      await joiningNode.stop();
    }

    // GAL-NET is a sibling service, not a SimulationKernel dependency.
    assert.strictEqual(Object.prototype.hasOwnProperty.call(root.dependencies.galaxyNetwork, 'kernel'), false);
    await root.stop();
    assert.strictEqual(services.galaxyNetwork.state, 'stopped');
    process.stdout.write('PASS Domain 4 factory is composed and advertised by independent GAL-NET\n');
  } finally {
    await root.stop().catch(() => {});
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
}

main().catch((error) => {
  process.stderr.write((error.stack || String(error)) + '\n');
  process.exitCode = 1;
});

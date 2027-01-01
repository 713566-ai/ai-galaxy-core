'use strict';

function createCivilizationAgentDeployment(options = {}) {
  const factory = options.agentFactory;
  const scheduler = options.scheduler;
  if (!factory || typeof factory.createAgent !== 'function' ||
      typeof factory.getAgent !== 'function' || !factory.registry ||
      typeof factory.registry.remove !== 'function') {
    throw new TypeError('the real Agent Factory with persistent registry is required');
  }
  if (!scheduler || !scheduler.kernel ||
      typeof scheduler.kernel.submitCommand !== 'function' ||
      typeof scheduler.command !== 'function' || !scheduler.auth) {
    throw new TypeError('AgentScheduler with Kernel command access is required');
  }

  const liveRuntimeAgents = new Map();
  const deploymentLocks = new Map();

  function discardNewFactoryAgent(agentId, factoryCreated) {
    if (!factoryCreated) return;
    factory.registry.remove(agentId);
    liveRuntimeAgents.delete(agentId);
  }

  async function restoreRuntimeAgent(agentId) {
    if (liveRuntimeAgents.has(agentId)) return liveRuntimeAgents.get(agentId);
    if (typeof factory.restoreAgent !== 'function') {
      throw Object.assign(new Error(
        'Agent Factory does not expose restoreAgent(agentId); executable recovery requires the protected Factory API to rebuild its invoker from the validated persistent specification and rebind the configured inference gateway',
      ), {
        code: 'civ_deployment.factory_restore_api_missing',
        requiredApi: 'restoreAgent(agentId)',
        requiredDependencies: ['persistent registry entry', 'validated specification/config', 'configured inferenceGateway', 'inferenceResultStore'],
      });
    }
    const restored = await factory.restoreAgent(agentId);
    const runtimeAgent = restored && restored.agent ? restored.agent : restored;
    if (!runtimeAgent || runtimeAgent.id !== agentId || typeof runtimeAgent.invoke !== 'function') {
      throw Object.assign(new Error('Agent Factory restoreAgent returned no executable agent invoker'), {
        code: 'civ_deployment.factory_restore_invalid_result',
      });
    }
    liveRuntimeAgents.set(agentId, runtimeAgent);
    return runtimeAgent;
  }

  async function deployOnce(input = {}) {
    if (!input || typeof input !== 'object' || Array.isArray(input) ||
        typeof input.civilizationId !== 'string' || !input.civilizationId.trim() ||
        typeof input.empireId !== 'string' || !input.empireId.trim() ||
        !input.specification || typeof input.specification !== 'object') {
      throw new TypeError('civilizationId, empireId and a valid Agent Factory specification are required');
    }
    const specification = input.specification;
    const agentId = specification.id;
    const state = scheduler.kernel.getState();
    const empire = state.empires && state.empires[input.empireId];
    if (!empire || empire.civilizationId !== input.civilizationId) {
      throw Object.assign(new Error('target empire does not belong to the requested civilization'), {
        code: 'civ_deployment.empire_mismatch',
      });
    }

    let factoryEntry = null;
    try { factoryEntry = factory.getAgent(agentId); }
    catch (error) {
      if (!error || error.code !== 'agent.not_registered') throw error;
    }
    let factoryCreated = false;
    if (!factoryEntry) {
      const created = factory.createAgent(specification);
      factoryEntry = created.entry;
      liveRuntimeAgents.set(agentId, created.agent);
      factoryCreated = true;
    } else if (!liveRuntimeAgents.has(agentId)) {
      await restoreRuntimeAgent(agentId);
    }
    const currentState = scheduler.kernel.getState();
    const existingWorldAgent = currentState.agentCivilization &&
      currentState.agentCivilization.agents && currentState.agentCivilization.agents[agentId];
    let worldCreated = false;
    if (!existingWorldAgent) {
      const createResult = scheduler.kernel.submitCommand({
        commandId: input.createCommandId || `civ_deploy_create_${agentId}`,
        type: 'agent.create',
        payload: {
          agentId,
          name: input.name || agentId,
          empireId: input.empireId,
          role: input.worldRole || 'scout',
        },
      }, scheduler.auth);
      if (!createResult.applied || createResult.applied.status !== 'applied') {
        discardNewFactoryAgent(agentId, factoryCreated);
        throw Object.assign(new Error(`Kernel rejected civilization agent creation: ${createResult.applied && createResult.applied.code}`), {
          code: createResult.applied && createResult.applied.code || 'civ_deployment.kernel_create_failed',
        });
      }
      worldCreated = true;
    } else if (existingWorldAgent.identity.empireId !== input.empireId) {
      discardNewFactoryAgent(agentId, factoryCreated);
      throw Object.assign(new Error('existing Kernel agent belongs to a different empire'), {
        code: 'civ_deployment.identity_conflict',
      });
    }

    // The legacy agent.create command creates the base Kernel entity only.
    // Agent Civilization state is initialized by the first scheduler spawn command.
    const afterCreateState = scheduler.kernel.getState();
    const afterCreate = afterCreateState.agentCivilization &&
      afterCreateState.agentCivilization.agents &&
      afterCreateState.agentCivilization.agents[agentId];
    if (!afterCreate || afterCreate.lifecycle.state !== 'active') {
      const agentKind = afterCreate && afterCreate.identity
        ? afterCreate.identity.kind
        : (input.kind || 'world');
      const spawned = scheduler.command(agentId,
        agentKind === 'dev' ? 'dev.command' : 'agent.command',
        { op: 'spawn', kind: input.kind || 'world', specialization: input.specialization });
      if (!spawned.applied || spawned.applied.status !== 'applied') {
        throw Object.assign(new Error(`Kernel rejected civilization agent spawn: ${spawned.applied && spawned.applied.code}`), {
          code: spawned.applied && spawned.applied.code || 'civ_deployment.kernel_spawn_failed',
        });
      }
    }
    const deployedWorldAgent = scheduler.kernel.getState().agentCivilization &&
      scheduler.kernel.getState().agentCivilization.agents &&
      scheduler.kernel.getState().agentCivilization.agents[agentId];
    if (!deployedWorldAgent || deployedWorldAgent.lifecycle.state !== 'active') {
      throw Object.assign(new Error('Kernel did not materialize an active Agent Civilization runtime record'), {
        code: 'civ_deployment.world_agent_not_active',
      });
    }
    const networkPublication = options.networkBridge
      ? await options.networkBridge.publishAgent({
        agentId,
        civilizationId: input.civilizationId,
        role: factoryEntry.role,
        capabilities: factoryEntry.capabilities,
      })
      : null;
    return Object.freeze({
      agentId,
      civilizationId: input.civilizationId,
      empireId: input.empireId,
      factoryRegistered: true,
      factoryRuntimeReady: liveRuntimeAgents.has(agentId),
      factoryCreated,
      worldCreated,
      networkPublished: Boolean(networkPublication && networkPublication.sent > 0),
      networkPublication,
      lifecycle: scheduler.kernel.getState().agentCivilization.agents[agentId].lifecycle.state,
      factoryEntry: factory.getAgent(agentId),
    });
  }

  async function deploy(input = {}) {
    const agentId = input && input.specification && input.specification.id;
    if (typeof agentId !== 'string' || !agentId) return deployOnce(input);
    const previous = deploymentLocks.get(agentId) || Promise.resolve();
    let release;
    const current = new Promise(resolve => { release = resolve; });
    deploymentLocks.set(agentId, current);
    await previous.catch(() => {});
    try {
      return await deployOnce(input);
    } finally {
      release();
      if (deploymentLocks.get(agentId) === current) deploymentLocks.delete(agentId);
    }
  }

  return Object.freeze({
    deploy,
    get(agentId) {
      const state = scheduler.kernel.getState();
      const worldAgent = state.agentCivilization && state.agentCivilization.agents &&
        state.agentCivilization.agents[agentId];
      let factoryAgent = null;
      try { factoryAgent = factory.getAgent(agentId); }
      catch (error) { if (!error || error.code !== 'agent.not_registered') throw error; }
      return worldAgent && factoryAgent ? {
        worldAgent, factoryAgent,
        runtimeAgent: liveRuntimeAgents.get(agentId) || null,
        runtimeReady: liveRuntimeAgents.has(agentId),
      } : null;
    },
    restore: restoreRuntimeAgent,
    async invoke(agentId, input) {
      const runtimeAgent = await restoreRuntimeAgent(agentId);
      return runtimeAgent.invoke(input);
    },
    status() {
      const registry = factory.registry.status ? factory.registry.status() : null;
      const state = scheduler.kernel.getState();
      return {
        factoryRegistry: registry,
        executableFactoryAgents: liveRuntimeAgents.size,
        civilizationAgents: state.agentCivilization
          ? Object.keys(state.agentCivilization.agents || {}).length : 0,
      };
    },
  });
}

module.exports = { createCivilizationAgentDeployment };

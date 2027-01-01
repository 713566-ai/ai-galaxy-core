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

  async function deploy(input = {}) {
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
      throw Object.assign(new Error(
        'Agent Factory registry entry exists but its executable runtime instance is not hydrated in this process',
      ), { code: 'civ_deployment.factory_runtime_not_hydrated' });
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
        if (factoryCreated) factory.registry.remove(agentId);
        throw Object.assign(new Error(`Kernel rejected civilization agent creation: ${createResult.applied && createResult.applied.code}`), {
          code: createResult.applied && createResult.applied.code || 'civ_deployment.kernel_create_failed',
        });
      }
      worldCreated = true;
    } else if (existingWorldAgent.identity.empireId !== input.empireId) {
      throw Object.assign(new Error('existing Kernel agent belongs to a different empire'), {
        code: 'civ_deployment.identity_conflict',
      });
    }

    const afterCreate = scheduler.kernel.getState().agentCivilization.agents[agentId];
    if (afterCreate.lifecycle.state !== 'active') {
      const spawned = scheduler.command(agentId,
        afterCreate.identity.kind === 'dev' ? 'dev.command' : 'agent.command',
        { op: 'spawn', kind: input.kind || 'world', specialization: input.specialization });
      if (!spawned.applied || spawned.applied.status !== 'applied') {
        throw Object.assign(new Error(`Kernel rejected civilization agent spawn: ${spawned.applied && spawned.applied.code}`), {
          code: spawned.applied && spawned.applied.code || 'civ_deployment.kernel_spawn_failed',
        });
      }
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
    invoke(agentId, input) {
      const runtimeAgent = liveRuntimeAgents.get(agentId);
      if (!runtimeAgent || typeof runtimeAgent.invoke !== 'function') {
        throw Object.assign(new Error('Agent Factory executable instance is not available in this runtime'), {
          code: 'civ_deployment.factory_runtime_unavailable',
        });
      }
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

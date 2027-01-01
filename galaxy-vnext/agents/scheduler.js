'use strict';

const { CAPS, LIFECYCLE_STATE } = require('./constants');
const { createNoopLlmProvider } = require('./llmProvider');
const { ensureAgentCivilizationState } = require('./state');
const { restoreRngFromState } = require('../domain/worldState');
const { observe, understand, candidateCatalog } = require('./decisionEngine');

const DEFAULT_SYSTEM_AUTH = {
  role: 'system', sourceKind: 'system', sourceId: 'agent-scheduler',
  tokenId: 'agent-scheduler', scopes: [],
};

class AgentScheduler {
  constructor(kernel, options = {}) {
    if (!kernel || typeof kernel.submitCommand !== 'function') throw new Error('SimulationKernel required');
    this.kernel = kernel;
    this.auth = options.auth || DEFAULT_SYSTEM_AUTH;
    this.llmProvider = options.llmProvider || createNoopLlmProvider();
    this.maxAgents = options.maxAgents || CAPS.AGENT_COUNT;
  }

  /**
   * Registers a factory-produced agent in the kernel-owned base registry and
   * creates its canonical civilization lifecycle record through kernel commands.
   * The factory never mutates WorldState directly.
   */
  spawnAgent(agent, options = {}) {
    if (!agent || typeof agent.id !== 'string' || typeof agent.role !== 'string') {
      throw new TypeError('registered factory agent with id and role is required');
    }
    const state = this.kernel.getState();
    const existingBase = state.agents[agent.id];
    if (!existingBase) {
      const registration = this._submit({
        commandId: 'cmd_agent_register_' + agent.id,
        type: 'agent.command',
        payload: {
          op: 'register',
          agentId: agent.id,
          role: agent.role,
          name: options.name || agent.name || agent.id,
          empireId: options.empireId || null,
          civilizationId: options.civilizationId || null,
        },
      }, this.auth);
      if (!registration.applied || registration.applied.status !== 'applied') {
        throw Object.assign(new Error('kernel rejected agent registration'), {
          code: registration.applied && registration.applied.code || 'agent.registration_failed',
        });
      }
    }
    const current = this.kernel.getState();
    const currentRecord = current.agentCivilization &&
      current.agentCivilization.agents && current.agentCivilization.agents[agent.id];
    if (currentRecord) {
      return { registered: true, spawned: false, alreadySpawned: true, agentId: agent.id };
    }
    const spawn = this._submit({
      commandId: 'cmd_agent_spawn_' + agent.id,
      type: 'agent.command',
      payload: {
        op: 'spawn',
        agentId: agent.id,
        kind: options.kind || (agent.role === 'developer' ? 'dev' : 'world'),
        name: options.name || agent.name || agent.id,
        specialization: options.specialization || agent.role,
        personality: options.personality || {},
      },
    }, this.auth);
    if (!spawn.applied || spawn.applied.status !== 'applied') {
      throw Object.assign(new Error('kernel rejected agent spawn'), {
        code: spawn.applied && spawn.applied.code || 'agent.spawn_failed',
      });
    }
    return { registered: true, spawned: true, alreadySpawned: false, agentId: agent.id };
  }

  agentAuth(agentId) {
    return {
      role: 'agent', sourceKind: 'agent', sourceId: agentId,
      tokenId: `agent:${agentId}`, scopes: [],
    };
  }

  _submit(envelope, auth) {
    return this.kernel.submitCommand(envelope, auth);
  }

  activeAgentIds(state) {
    const ac = ensureAgentCivilizationState(state);
    return Object.values(ac.agents)
      .filter(r => r.lifecycle.state === LIFECYCLE_STATE.ACTIVE)
      .map(r => r.id)
      .sort((a, b) => a.localeCompare(b));
  }

  selectAgents(state, limit = this.maxAgents, cursorOverride = null) {
    const ids = this.activeAgentIds(state);
    if (!ids.length) return [];
    const cursor = cursorOverride !== null ? cursorOverride : (state.agentCivilization.scheduler.cursor || 0);
    const start = ((cursor % ids.length) + ids.length) % ids.length;
    return ids.slice(start).concat(ids.slice(0, start)).slice(0, Math.max(0, Math.min(limit, CAPS.AGENT_COUNT)));
  }

  _readAgentStatus(agentId) {
    if (typeof this.kernel.getAgentStatus === 'function') {
      return this.kernel.getAgentStatus(agentId);
    }
    const state = this.kernel.getState();
    const rec = ensureAgentCivilizationState(state).agents[agentId];
    return rec ? rec.status : null;
  }

  schedulerTick(stateSnapshot = null, nextCursorOverride = null) {
    const state = stateSnapshot || this.kernel.getState();
    const ac = ensureAgentCivilizationState(state);
    const cursor = nextCursorOverride !== null
      ? nextCursorOverride
      : (ac.scheduler.cursor + 1) % Math.max(1, this.activeAgentIds(state).length);
    const commandId = `cmd_sched_${state.meta.tick}_${ac.scheduler.tickCounter + 1}`;
    return this._submit({
      commandId,
      type: 'agent.command',
      payload: { op: 'scheduler_tick', cursor },
    }, this.auth);
  }

  /**
   * Runs one scheduling round: each selected agent performs
   * Observe→Understand→Plan→Decide→Propose (kernel command),
   * executes the produced proposal (kernel command), then learns
   * from its measured outcome (kernel command).
   */
  async runTick(options = {}) {
    const maxAgents = Math.max(0, Math.min(CAPS.AGENT_COUNT, options.maxAgents || this.maxAgents));
    const useLlm = !!options.useLlm;
    // Single consistent read-only WorldState snapshot per scheduler tick.
    const state = this.kernel.getState();
    const tick = state.meta.tick;
    const ac = ensureAgentCivilizationState(state);
    const activeIds = this.activeAgentIds(state);
    const nextCursor = (ac.scheduler.cursor + 1) % Math.max(1, activeIds.length);
    const sched = this.schedulerTick(state, nextCursor);
    const report = {
      tick, scheduled: 0, cycles: 0, proposals: 0, actions: 0,
      learned: 0, rejected: 0, errors: [],
    };
    const ids = this.selectAgents(state, maxAgents, nextCursor);
    report.scheduled = ids.length;
    const decisionsSoFar = ac.metrics.cycles || 0;

    for (let i = 0; i < ids.length; i++) {
      const agentId = ids[i];
      try {
        const record = ac.agents[agentId];
        if (!record || record.lifecycle.state !== LIFECYCLE_STATE.ACTIVE) continue;

        let llmHint = null;
        if (useLlm && this.llmProvider.enabled) {
          const current = this.kernel.getState();
          const currentAc = ensureAgentCivilizationState(current);
          const currentRecord = currentAc.agents[agentId];
          if (!currentRecord || currentRecord.lifecycle.state !== LIFECYCLE_STATE.ACTIVE) continue;
          const readOnlyRng = restoreRngFromState(current);
          const obs = observe(current, currentAc, currentRecord);
          llmHint = await this.llmProvider.suggest({
            agentId,
            tick,
            observation: obs,
            understanding: understand(current, currentAc, currentRecord, obs),
            candidates: candidateCatalog(current, currentAc, currentRecord, readOnlyRng)
              .map(c => ({ type: c.type, score: c.score, reason: c.reason, admissible: c.admissible })),
          });
        }
        const cycleCmd = {
          commandId: `cmd_cycle_${agentId}_${tick}_${decisionsSoFar + i + 1}`,
          type: record.identity.kind === 'dev' ? 'dev.command' : 'agent.command',
          payload: { agentId, op: 'cycle', llmHint },
        };
        const cycle = this._submit(cycleCmd, this.agentAuth(agentId));
        if (!cycle.applied || cycle.applied.status !== 'applied') {
          report.rejected += 1;
          continue;
        }
        report.cycles += 1;
        const afterCycleStatus = this._readAgentStatus(agentId);
        const proposal = afterCycleStatus ? afterCycleStatus.pendingProposal : null;
        if (!proposal) continue;
        report.proposals += 1;

        const act = this._submit(proposal, this.agentAuth(agentId));
        const afterActStatus = this._readAgentStatus(agentId);
        const afterAct = afterActStatus ? afterActStatus.lastActionResult : null;
        if (act.applied && act.applied.status === 'applied' && afterAct) {
          report.actions += 1;
          const learnCmd = {
            commandId: `cmd_learn_${afterAct.decisionId}`,
            type: record.identity.kind === 'dev' ? 'dev.command' : 'agent.command',
            payload: {
              agentId, op: 'learn', decisionId: afterAct.decisionId,
              success: afterAct.success, measuredDelta: afterAct.measuredDelta,
            },
          };
          const learn = this._submit(learnCmd, this.agentAuth(agentId));
          if (learn.applied && learn.applied.status === 'applied') report.learned += 1;
        } else {
          report.rejected += 1;
        }
      } catch (e) {
        report.rejected += 1;
        report.errors.push({ agentId, code: e.code || 'internal.error', message: e.message });
      }
    }
    report.schedulerStatus = sched.applied ? sched.applied.status : 'failed';
    return report;
  }

  /** Executes one explicit kernel command on behalf of an agent (ownership enforced by kernel). */
  command(agentId, type, payload) {
    let commandId = payload.commandId;
    if (!commandId) {
      const state = this.kernel.getState();
      commandId = `cmd_${type.replace(/\./g, '_')}_${agentId}_${state.meta.tick}_${ensureAgentCivilizationState(state).metrics.cycles + 1}`;
    }
    return this._submit({
      commandId,
      type,
      payload: { ...payload, agentId },
    }, this.agentAuth(agentId));
  }
}

module.exports = { AgentScheduler, DEFAULT_SYSTEM_AUTH };

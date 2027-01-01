'use strict';

const { CAPS, LIFECYCLE_STATE } = require('./constants');
const { createNoopLlmProvider } = require('./llmProvider');
const { ensureAgentCivilizationState } = require('./state');
const { restoreRngFromState } = require('../domain/worldState');
const { observe, understand, candidateCatalog } = require('./decisionEngine');
const { hashObject } = require('../kernel/canonical');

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
    this.civilizationMemory = options.civilizationMemory || null;
    this.maxAgents = options.maxAgents || CAPS.AGENT_COUNT;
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

  _syncCollectiveKnowledge(agentId) {
    if (!this.civilizationMemory || typeof this.civilizationMemory.query !== 'function') return 0;
    const state = this.kernel.getState();
    const ac = ensureAgentCivilizationState(state);
    const record = ac.agents[agentId];
    if (!record || record.lifecycle.state !== LIFECYCLE_STATE.ACTIVE) return 0;
    const empire = record.identity.empireId ? state.empires[record.identity.empireId] : null;
    const civilizationId = empire && empire.civilizationId;
    if (!civilizationId) return 0;
    const entries = this.civilizationMemory.query(
      { civilizationId, kind: 'collective_knowledge', limit: 32 },
      { agentId, civilizationId },
    );
    const latestByAction = new Map();
    for (const entry of entries) {
      const actionMatch = /action=([a-z0-9_]+)/.exec(entry.content);
      if (!actionMatch) continue;
      const topic = actionMatch[1];
      if (!latestByAction.has(topic)) latestByAction.set(topic, entry);
    }
    let imported = 0;
    for (const [topic, entry] of [...latestByAction.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
      const content = `Collective evidence from ${entry.content}`;
      const current = record.memory.knowledge.find(item =>
        item.topic === topic && item.content.startsWith('Collective evidence from '));
      if (current && current.content === content) continue;
      const result = this.command(agentId, record.identity.kind === 'dev' ? 'dev.command' : 'agent.command', {
        op: 'memory', action: 'add_knowledge', topic, content,
        confidence: entry.confidence,
      });
      if (result.applied && result.applied.status === 'applied') imported += 1;
      else throw Object.assign(new Error('Kernel rejected collective knowledge import'), {
        code: result.applied && result.applied.code || 'agent.collective_knowledge_import_failed',
      });
    }
    return imported;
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
    const requestedMaxAgents = options.maxAgents === undefined ? this.maxAgents : options.maxAgents;
    const maxAgents = Math.max(0, Math.min(CAPS.AGENT_COUNT, requestedMaxAgents));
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
        let record = ac.agents[agentId];
        if (!record || record.lifecycle.state !== LIFECYCLE_STATE.ACTIVE) continue;
        const collectiveKnowledgeImported = this._syncCollectiveKnowledge(agentId);
        if (collectiveKnowledgeImported > 0) report.collectiveKnowledgeImported = (report.collectiveKnowledgeImported || 0) + collectiveKnowledgeImported;
        const planningState = this.kernel.getState();
        const planningAc = ensureAgentCivilizationState(planningState);
        record = planningAc.agents[agentId];
        if (!record || record.lifecycle.state !== LIFECYCLE_STATE.ACTIVE) continue;

        let llmHint = null;
        if (useLlm && this.llmProvider.enabled) {
          const current = this.kernel.getState();
          const currentAc = ensureAgentCivilizationState(current);
          const currentRecord = currentAc.agents[agentId];
          if (!currentRecord || currentRecord.lifecycle.state !== LIFECYCLE_STATE.ACTIVE) continue;
          const readOnlyRng = restoreRngFromState(current);
          const obs = observe(current, currentAc, currentRecord);
          const empire = currentRecord.identity.empireId
            ? current.empires[currentRecord.identity.empireId] : null;
          const civilizationId = empire && empire.civilizationId;
          let memoryContext = [];
          if (this.civilizationMemory && civilizationId &&
              typeof this.civilizationMemory.query === 'function') {
            memoryContext = this.civilizationMemory.query(
              { civilizationId, limit: 8 },
              { agentId, civilizationId },
            ).map(entry => ({
              id: entry.id,
              kind: entry.kind,
              content: String(entry.content).slice(0, 2000),
              tags: Array.isArray(entry.tags) ? entry.tags.slice(0, 8) : [],
              confidence: entry.confidence,
              tick: entry.tick,
            }));
          }
          llmHint = await this.llmProvider.suggest({
            agentId,
            tick,
            observation: obs,
            understanding: understand(current, currentAc, currentRecord, obs),
            candidates: candidateCatalog(current, currentAc, currentRecord, readOnlyRng)
              .map(c => ({ type: c.type, score: c.score, reason: c.reason, admissible: c.admissible })),
            memoryContext,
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
      const operationHash = hashObject({ type, payload }).slice(0, 16);
      commandId = `cmd_${type.replace(/\./g, '_')}_${agentId}_${state.meta.tick}_${ensureAgentCivilizationState(state).metrics.cycles + 1}_${operationHash}`;
    }
    return this._submit({
      commandId,
      type,
      payload: { ...payload, agentId },
    }, this.agentAuth(agentId));
  }
}

module.exports = { AgentScheduler, DEFAULT_SYSTEM_AUTH };

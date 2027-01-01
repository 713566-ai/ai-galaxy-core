'use strict';

function createCivilizationLearningCycle(options = {}) {
  const scheduler = options.scheduler;
  const memory = options.memory;
  const collectiveKnowledge = options.collectiveKnowledge || null;
  const collectiveActionExecutor = options.collectiveActionExecutor || null;
  if (!scheduler || typeof scheduler.command !== 'function' || !scheduler.kernel ||
      typeof scheduler.kernel.getState !== 'function') {
    throw new TypeError('AgentScheduler with a readable kernel is required');
  }
  if (!memory || typeof memory.append !== 'function') {
    throw new TypeError('persistent civilization memory is required');
  }

  function recordOutcome(input) {
    if (!input || typeof input.agentId !== 'string' || !input.agentId ||
        typeof input.decisionId !== 'string' || !input.decisionId) {
      throw new TypeError('agentId and decisionId are required');
    }
    const before = scheduler.kernel.getState();
    const beforeRecord = before.agentCivilization && before.agentCivilization.agents[input.agentId];
    if (!beforeRecord || beforeRecord.lifecycle.state !== 'active') {
      throw Object.assign(new Error('active agent not found'), { code: 'civ_learning.agent_unavailable' });
    }
    const alreadyLearned = beforeRecord.status.lastLearnedDecisionId === input.decisionId;
    let command = null;
    if (!alreadyLearned) {
      const commandType = beforeRecord.identity.kind === 'dev' ? 'dev.command' : 'agent.command';
      command = scheduler.command(input.agentId, commandType, {
        op: 'learn',
        decisionId: input.decisionId,
        success: input.success === true,
        measuredDelta: Number.isFinite(input.measuredDelta) ? input.measuredDelta : 0,
      });
      if (!command.applied || command.applied.status !== 'applied') {
        throw Object.assign(new Error('Kernel rejected measured learning outcome'), {
          code: command.applied && command.applied.code ? command.applied.code : 'civ_learning.kernel_rejected',
        });
      }
    }

    // Kernel is the source of truth. If the process stopped after the Kernel
    // commit but before publishing the civilization lesson, retry repairs it.
    const after = scheduler.kernel.getState();
    const record = after.agentCivilization.agents[input.agentId];
    const learning = (record.actionHistory || []).find(x => x.decisionId === input.decisionId);
    if (!learning) {
      throw Object.assign(new Error('Kernel has no committed learning history for this decision'), {
        code: 'civ_learning.history_missing',
      });
    }
    const empire = after.empires[record.identity.empireId];
    if (!empire || typeof empire.civilizationId !== 'string') {
      throw Object.assign(new Error('agent civilization ownership cannot be resolved'), {
        code: 'civ_learning.civilization_missing',
      });
    }
    const skill = learning.skillId ? record.skills[learning.skillId] : null;
    const entry = memory.append({
      id: `learning_${input.decisionId}`,
      civilizationId: empire.civilizationId,
      kind: 'measured_learning',
      visibility: 'civilization',
      content: [
        `agent=${input.agentId}`, `decision=${input.decisionId}`,
        `action=${learning.actionType}`, `success=${learning.success}`,
        `measuredDelta=${learning.measuredDelta}`, `skill=${learning.skillId || 'none'}`,
      ].join(' '),
      source: 'kernel_committed_learning',
      confidence: learning.success ? 0.9 : 0.7,
      tick: Number.isSafeInteger(learning.tick) ? learning.tick : after.meta.tick,
      tags: ['agent-learning', learning.actionType, learning.skillId || 'general'],
    }, { agentId: input.agentId, civilizationId: empire.civilizationId });
    return Object.freeze({
      applied: !alreadyLearned,
      duplicate: alreadyLearned,
      commandId: command && command.applied.commandId,
      agentId: input.agentId,
      decisionId: input.decisionId,
      learning: { ...learning },
      skill: skill ? { ...skill } : null,
      sharedMemoryId: entry.id,
      kernelTick: after.meta.tick,
    });
  }

  async function runTick(tickOptions = {}) {
    const report = await scheduler.runTick(tickOptions);
    report.learningPublished = 0;
    report.learningPublicationSkipped = 0;
    report.learningPublicationErrors = [];
    const state = scheduler.kernel.getState();
    const agents = state.agentCivilization ? state.agentCivilization.agents : {};
    for (const agentId of Object.keys(agents).sort()) {
      const record = agents[agentId];
      const decisionId = record.status && record.status.lastLearnedDecisionId;
      if (!decisionId || record.lifecycle.state !== 'active') continue;
      const empire = record.identity.empireId ? state.empires[record.identity.empireId] : null;
      if (!empire || !empire.civilizationId) continue;
      const memoryId = `learning_${decisionId}`;
      try {
        if (memory.get(memoryId, {
          agentId, civilizationId: empire.civilizationId,
        })) {
          report.learningPublicationSkipped += 1;
          continue;
        }
        const published = recordOutcome({ agentId, decisionId });
        if (published.sharedMemoryId) report.learningPublished += 1;
      } catch (error) {
        report.learningPublicationErrors.push({
          agentId,
          decisionId,
          code: error.code || 'civ_learning.publish_failed',
          message: error.message,
        });
      }
    }
    if (collectiveActionExecutor && typeof collectiveActionExecutor.reconcile === 'function') {
      try { report.collectiveActionOutcomes = collectiveActionExecutor.reconcile(); }
      catch (error) {
        report.collectiveActionOutcomeError = { code: error.code || 'civ_learning.collective_action_reconcile_failed', message: error.message };
      }
    }
    if (collectiveKnowledge && typeof collectiveKnowledge.consolidate === 'function') {
      try { report.collectiveKnowledge = collectiveKnowledge.consolidate(); }
      catch (error) {
        report.collectiveKnowledgeError = { code: error.code || 'civ_learning.collective_consolidation_failed', message: error.message };
      }
    }
    return report;
  }

  return Object.freeze({ recordOutcome, runTick });
}

module.exports = { createCivilizationLearningCycle };

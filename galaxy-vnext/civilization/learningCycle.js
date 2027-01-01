'use strict';

const { createPersistentCivilizationMemory } = require('./persistentMemory');

function createCivilizationLearningCycle(options = {}) {
  const scheduler = options.scheduler;
  const memory = options.memory;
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
    const commandType = beforeRecord.identity.kind === 'dev' ? 'dev.command' : 'agent.command';
    const command = scheduler.command(input.agentId, commandType, {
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

    const after = scheduler.kernel.getState();
    const record = after.agentCivilization.agents[input.agentId];
    const learning = (record.actionHistory || []).find(x => x.decisionId === input.decisionId);
    if (!learning) {
      throw Object.assign(new Error('Kernel committed learning command without a matching action-history record'), {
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
        `agent=${input.agentId}`,
        `decision=${input.decisionId}`,
        `action=${learning.actionType}`,
        `success=${learning.success}`,
        `measuredDelta=${learning.measuredDelta}`,
        `skill=${learning.skillId || 'none'}`,
        `level=${skill ? skill.level : 0}`,
        `xp=${skill ? skill.xp : 0}`,
      ].join(' '),
      source: 'kernel_committed_learning',
      confidence: learning.success ? 0.9 : 0.7,
      tick: after.meta.tick,
      tags: ['agent-learning', learning.actionType, learning.skillId || 'general'],
    }, { agentId: input.agentId, civilizationId: empire.civilizationId });
    return Object.freeze({
      applied: true,
      commandId: command.applied.commandId,
      agentId: input.agentId,
      decisionId: input.decisionId,
      learning: { ...learning },
      skill: skill ? { ...skill } : null,
      sharedMemoryId: entry.id,
      kernelTick: after.meta.tick,
    });
  }

  return Object.freeze({ recordOutcome });
}

module.exports = { createCivilizationLearningCycle };

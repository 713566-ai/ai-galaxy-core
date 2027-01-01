'use strict';

const { err } = require('../kernel/errors');
const { TASK_STATUS, CAPS } = require('./constants');
const { deterministicId, shortId, shortText } = require('./state');

const TASK_KINDS = Object.freeze([
  'gather_resources', 'research_module', 'share_knowledge', 'group_coordination',
  'trade_execution', 'dev_analysis', 'dev_spec', 'dev_test', 'dev_review',
]);

function isTerminalTask(task) {
  return !!task && (task.status === TASK_STATUS.DONE || task.status === TASK_STATUS.FAILED);
}

function _removeTaskIdFromAgents(ac, taskId) {
  for (const rec of Object.values(ac.agents || {})) {
    if (Array.isArray(rec.tasks) && rec.tasks.includes(taskId)) {
      rec.tasks = rec.tasks.filter(id => id !== taskId);
    }
  }
}

/**
 * Deterministically prunes oldest terminal tasks (done/failed) while keeping
 * up to `keepTerminal` recent terminal tasks and never deleting active tasks.
 */
function pruneTerminalTasks(ac, keepTerminal = CAPS.TASKS) {
  if (!ac || !ac.tasks) return 0;
  const terminal = Object.values(ac.tasks)
    .filter(isTerminalTask)
    .sort((a, b) =>
      ((a.completedTick ?? a.updatedTick ?? 0) - (b.completedTick ?? b.updatedTick ?? 0))
      || (a.createdTick - b.createdTick)
      || a.id.localeCompare(b.id)
    );
  const toRemove = terminal.length - Math.max(0, keepTerminal);
  if (toRemove <= 0) return 0;
  for (let i = 0; i < toRemove; i++) {
    const t = terminal[i];
    delete ac.tasks[t.id];
    _removeTaskIdFromAgents(ac, t.id);
  }
  return toRemove;
}

function _pushAgentTask(ac, agentRecord, taskId) {
  if (!agentRecord || !Array.isArray(agentRecord.tasks)) return;
  if (agentRecord.tasks.includes(taskId)) return;
  while (agentRecord.tasks.length >= CAPS.TASKS) {
    const idx = agentRecord.tasks.findIndex(id => {
      const t = ac.tasks && ac.tasks[id];
      return !t || isTerminalTask(t);
    });
    if (idx >= 0) {
      agentRecord.tasks.splice(idx, 1);
    } else {
      throw err('limit.exceeded', 'agent task queue full');
    }
  }
  agentRecord.tasks.push(taskId);
}

function createTask(ac, input, tick) {
  const kind = shortText(String(input.kind || 'share_knowledge'), 'task.kind', 48);
  if (!TASK_KINDS.includes(kind)) throw err('schema.invalid', `unknown task kind: ${kind}`);
  const numericPriority = input.priority === undefined ? 0.5 : Number(input.priority);
  // Keep the existing numeric-string and clamping behavior, while replacing
  // NaN from malformed values with the same default used for omitted priority.
  const priority = Number.isNaN(numericPriority)
    ? 0.5 : Math.max(0, Math.min(1, numericPriority));
  const assigneeId = input.assigneeId ? shortId(input.assigneeId, 'assigneeId') : null;
  const creatorId = shortId(input.creatorId, 'creatorId');
  if (!ac.agents[creatorId]) throw err('schema.invalid', 'task creator not spawned');
  if (assigneeId && !ac.agents[assigneeId]) throw err('schema.invalid', 'task assignee not spawned');
  const assignee = assigneeId && ac.agents[assigneeId];
  if (assignee && Array.isArray(assignee.tasks) && assignee.tasks.length >= CAPS.TASKS) {
    const retainedCount = assignee.tasks.filter(id => {
      const queuedTask = ac.tasks && ac.tasks[id];
      return queuedTask && !isTerminalTask(queuedTask);
    }).length;
    if (retainedCount >= CAPS.TASKS) throw err('limit.exceeded', 'agent task queue full');
  }
  if (!ac.tasks) ac.tasks = {};
  const maxTasks = CAPS.TASKS * 2;
  if (Object.keys(ac.tasks).length >= maxTasks) {
    const activeCount = Object.values(ac.tasks).filter(t => !isTerminalTask(t)).length;
    const targetKeep = Math.min(CAPS.TASKS, Math.max(0, maxTasks - 1 - activeCount));
    pruneTerminalTasks(ac, targetKeep);
    if (Object.keys(ac.tasks).length >= maxTasks) throw err('limit.exceeded', 'task store full');
  }
  let id = input.id || deterministicId('task', creatorId, kind, tick, assigneeId || 'open');
  if (!input.id) {
    let seq = 1;
    while (ac.tasks[id]) {
      id = deterministicId('task', creatorId, kind, tick, assigneeId || 'open', seq++);
    }
  }
  const task = {
    id,
    kind,
    title: shortText(input.title || kind.replace(/_/g, ' '), 'task.title', 120),
    status: assigneeId ? TASK_STATUS.ASSIGNED : TASK_STATUS.OPEN,
    priority,
    creatorId,
    assigneeId,
    delegatedFrom: input.delegatedFrom || null,
    goalId: input.goalId || null,
    payload: input.payload && typeof input.payload === 'object' ? JSON.parse(JSON.stringify(input.payload)) : {},
    attempts: 0,
    createdTick: tick,
    updatedTick: tick,
    completedTick: null,
    result: null,
  };
  ac.tasks[id] = task;
  if (assigneeId) {
    _pushAgentTask(ac, assignee, task.id);
  }
  return task;
}

function getTask(ac, taskId) {
  const id = shortId(taskId, 'taskId');
  const task = ac.tasks && ac.tasks[id];
  if (!task) throw err('schema.invalid', 'task not found');
  return task;
}

function assignTask(ac, taskId, assigneeId, tick) {
  const task = getTask(ac, taskId);
  const assignee = shortId(assigneeId, 'assigneeId');
  if (!ac.agents[assignee]) throw err('schema.invalid', 'assignee not spawned');
  if (task.status !== TASK_STATUS.OPEN && task.status !== TASK_STATUS.ASSIGNED) {
    throw err('conflict.invalid_transition', `cannot assign task in ${task.status}`);
  }
  if (task.assigneeId) {
    const prev = ac.agents[task.assigneeId];
    if (prev) prev.tasks = prev.tasks.filter(id => id !== task.id);
  }
  task.assigneeId = assignee;
  task.status = TASK_STATUS.ASSIGNED;
  task.updatedTick = tick;
  _pushAgentTask(ac, ac.agents[assignee], task.id);
  return task;
}

function startTask(ac, taskId, tick) {
  const task = getTask(ac, taskId);
  if (task.status !== TASK_STATUS.ASSIGNED && task.status !== TASK_STATUS.OPEN) {
    throw err('conflict.invalid_transition', `cannot start task in ${task.status}`);
  }
  task.status = TASK_STATUS.IN_PROGRESS;
  task.attempts += 1;
  task.updatedTick = tick;
  return task;
}

function finishTask(ac, taskId, tick, result = {}) {
  const task = getTask(ac, taskId);
  if (task.status === TASK_STATUS.DONE || task.status === TASK_STATUS.FAILED) {
    throw err('conflict.invalid_transition', 'task already terminal');
  }
  const success = result.success !== false;
  task.status = success ? TASK_STATUS.DONE : TASK_STATUS.FAILED;
  task.completedTick = tick;
  task.updatedTick = tick;
  task.result = {
    success,
    summary: shortText(String(result.summary || (success ? 'completed' : 'failed')), 'task.result', CAPS.MAX_TEXT_LEN),
    measuredDelta: Number.isFinite(result.measuredDelta) ? result.measuredDelta : 0,
  };
  return task;
}

function openTasksFor(ac, agentId) {
  const rec = ac.agents[agentId];
  if (!rec) return [];
  return rec.tasks
    .map(id => ac.tasks && ac.tasks[id])
    .filter(t => t && (t.status === TASK_STATUS.ASSIGNED || t.status === TASK_STATUS.IN_PROGRESS))
    .sort((a, b) => (b.priority - a.priority) || a.createdTick - b.createdTick || a.id.localeCompare(b.id));
}

module.exports = {
  TASK_KINDS, isTerminalTask, pruneTerminalTasks,
  createTask, getTask, assignTask, startTask, finishTask, openTasksFor,
};

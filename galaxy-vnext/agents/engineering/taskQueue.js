'use strict';

/**
 * Deterministic, in-memory task queue. No task is ever executed by this module.
 *
 * Finite bounds: 256 tasks, 64 dependencies per task, 128-character IDs and
 * worker IDs, and 4096-character task text. IDs and worker IDs must be
 * non-empty trimmed strings; task text may be empty. Dependencies may name
 * tasks that have not been added yet. Such tasks are not ready until every
 * dependency exists and is completed. Adding a later task is checked against
 * the full known dependency graph and rejected if it closes a cycle.
 *
 * Statuses: queued -> claimed -> completed; claimed -> blocked; claimed or
 * blocked -> queued (requeue). Claim requires ready status/dependencies;
 * complete and block require claimed status. Completed tasks are terminal.
 * Public results are detached snapshots.
 */

const MAX_TASKS = 256;
const MAX_DEPENDENCIES = 64;
const MAX_ID_LENGTH = 128;
const MAX_TEXT_LENGTH = 4096;
const MAX_CHECKPOINT_BYTES = 256 * 1024;
const STATUSES = new Set(['queued', 'claimed', 'completed', 'blocked']);

function fail(message) {
  throw new TypeError(message);
}

function validateId(value, label) {
  if (typeof value !== 'string' || value.length === 0 ||
      value.length > MAX_ID_LENGTH || value.trim() !== value) {
    fail(`${label} must be a non-empty trimmed string of at most ${MAX_ID_LENGTH} characters`);
  }
}

function snapshot(task) {
  return {
    taskId: task.taskId,
    dependencies: task.dependencies.slice(),
    text: task.text,
    status: task.status,
    workerId: task.workerId,
  };
}

function createsCycle(tasks) {
  const visiting = new Set();
  const visited = new Set();
  function visit(id) {
    if (visiting.has(id)) return true;
    if (visited.has(id) || !tasks.has(id)) return false;
    visiting.add(id);
    const task = tasks.get(id);
    for (const dependency of task.dependencies) {
      if (visit(dependency)) return true;
    }
    visiting.delete(id);
    visited.add(id);
    return false;
  }
  for (const id of tasks.keys()) if (visit(id)) return true;
  return false;
}

function createTaskQueue() {
  const tasks = new Map();

  function exportCheckpoint() {
    const checkpoint = {
      version: 1,
      tasks: Array.from(tasks.values())
        .sort((a, b) => a.taskId < b.taskId ? -1 : a.taskId > b.taskId ? 1 : 0)
        .map(snapshot),
    };
    const json = JSON.stringify(checkpoint);
    if (Buffer.byteLength(json, 'utf8') > MAX_CHECKPOINT_BYTES) {
      throw new RangeError('Checkpoint exceeds maximum size');
    }
    return json;
  }

  function restoreCheckpoint(json) {
    if (typeof json !== 'string') fail('checkpoint must be a JSON string');
    if (Buffer.byteLength(json, 'utf8') > MAX_CHECKPOINT_BYTES) {
      throw new RangeError('Checkpoint exceeds maximum size');
    }
    let parsed;
    try {
      parsed = JSON.parse(json);
    } catch (_) {
      fail('checkpoint must contain valid JSON');
    }
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed) ||
        Object.keys(parsed).sort().join(',') !== 'tasks,version' || parsed.version !== 1 ||
        !Array.isArray(parsed.tasks) || parsed.tasks.length > MAX_TASKS) {
      fail('unsupported or invalid checkpoint');
    }
    const restored = new Map();
    for (const record of parsed.tasks) {
      if (!record || typeof record !== 'object' || Array.isArray(record) ||
          Object.keys(record).sort().join(',') !== 'dependencies,status,taskId,text,workerId') {
        fail('invalid checkpoint task fields');
      }
      validateId(record.taskId, 'taskId');
      if (restored.has(record.taskId)) fail(`Duplicate taskId: ${record.taskId}`);
      if (!Array.isArray(record.dependencies) || record.dependencies.length > MAX_DEPENDENCIES) {
        fail('invalid checkpoint dependencies');
      }
      const deps = record.dependencies.slice();
      for (const id of deps) validateId(id, 'dependency ID');
      if (new Set(deps).size !== deps.length) fail('duplicate dependency ID');
      if (typeof record.text !== 'string' || record.text.length > MAX_TEXT_LENGTH ||
          !STATUSES.has(record.status)) fail('invalid checkpoint task state');
      const active = record.status !== 'queued';
      if (active ? (typeof record.workerId !== 'string') : record.workerId !== null) {
        fail('invalid checkpoint workerId');
      }
      if (active) validateId(record.workerId, 'workerId');
      restored.set(record.taskId, {
        taskId: record.taskId, dependencies: deps, text: record.text,
        status: record.status, workerId: record.workerId,
      });
    }
    if (createsCycle(restored)) fail('checkpoint contains dependency cycle');
    for (const task of restored.values()) {
      if (task.status !== 'queued' && !task.dependencies.every((id) => {
        const dep = restored.get(id);
        return dep && dep.status === 'completed';
      })) fail('checkpoint contains invalid dependency state');
    }
    tasks.clear();
    for (const [id, task] of restored) tasks.set(id, task);
    return exportCheckpoint();
  }

  function get(taskId) {
    validateId(taskId, 'taskId');
    const task = tasks.get(taskId);
    if (!task) throw new Error(`Unknown task: ${taskId}`);
    return task;
  }

  function dependenciesCompleted(task) {
    return task.dependencies.every((id) => {
      const dependency = tasks.get(id);
      return dependency && dependency.status === 'completed';
    });
  }

  return {
    exportCheckpoint,
    restoreCheckpoint,
    addTask(input) {
      if (!input || typeof input !== 'object' || Array.isArray(input)) {
        fail('task must be an object');
      }
      const keys = Object.keys(input).sort();
      if (keys.some((key) => !['taskId', 'dependencies', 'text'].includes(key))) {
        fail('task contains unsupported fields');
      }
      validateId(input.taskId, 'taskId');
      if (tasks.has(input.taskId)) throw new Error(`Duplicate taskId: ${input.taskId}`);
      if (tasks.size >= MAX_TASKS) throw new RangeError(`Queue limit is ${MAX_TASKS} tasks`);

      const dependencies = input.dependencies === undefined ? [] : input.dependencies;
      if (!Array.isArray(dependencies) || dependencies.length > MAX_DEPENDENCIES) {
        fail(`dependencies must be an array of at most ${MAX_DEPENDENCIES} task IDs`);
      }
      const dependencyCopy = dependencies.slice();
      for (const id of dependencyCopy) validateId(id, 'dependency ID');
      if (new Set(dependencyCopy).size !== dependencyCopy.length) {
        fail('dependencies must not contain duplicates');
      }
      const text = input.text === undefined ? '' : input.text;
      if (typeof text !== 'string' || text.length > MAX_TEXT_LENGTH) {
        fail(`text must be a string of at most ${MAX_TEXT_LENGTH} characters`);
      }

      const task = {
        taskId: input.taskId,
        dependencies: dependencyCopy,
        text,
        status: 'queued',
        workerId: null,
      };
      tasks.set(task.taskId, task);
      if (createsCycle(tasks)) {
        tasks.delete(task.taskId);
        throw new Error(`Dependency cycle involving task: ${task.taskId}`);
      }
      return snapshot(task);
    },

    listReady() {
      return Array.from(tasks.values())
        .filter((task) => task.status === 'queued' && dependenciesCompleted(task))
        .sort((a, b) => a.taskId < b.taskId ? -1 : a.taskId > b.taskId ? 1 : 0)
        .map(snapshot);
    },

    claim(taskId, workerId) {
      validateId(workerId, 'workerId');
      const task = get(taskId);
      if (task.status !== 'queued' || !dependenciesCompleted(task)) {
        throw new Error(`Task is not ready to claim: ${taskId}`);
      }
      task.status = 'claimed';
      task.workerId = workerId;
      return snapshot(task);
    },

    complete(taskId) {
      const task = get(taskId);
      if (task.status !== 'claimed') throw new Error(`Task is not claimed: ${taskId}`);
      task.status = 'completed';
      return snapshot(task);
    },

    block(taskId) {
      const task = get(taskId);
      if (task.status !== 'claimed') throw new Error(`Task is not claimed: ${taskId}`);
      task.status = 'blocked';
      return snapshot(task);
    },

    requeue(taskId) {
      const task = get(taskId);
      if (task.status !== 'claimed' && task.status !== 'blocked') {
        throw new Error(`Task cannot be requeued from status ${task.status}: ${taskId}`);
      }
      task.status = 'queued';
      task.workerId = null;
      return snapshot(task);
    },

    getTask(taskId) {
      return snapshot(get(taskId));
    },

    get size() {
      return tasks.size;
    },
  };
}

module.exports = {
  createTaskQueue,
  MAX_TASKS,
  MAX_DEPENDENCIES,
  MAX_ID_LENGTH,
  MAX_TEXT_LENGTH,
  MAX_CHECKPOINT_BYTES,
  STATUSES: Object.freeze(Array.from(STATUSES)),
};

'use strict';

const { createTaskQueue } = require('./taskQueue');
const { TaskBudgetLedger, RESOURCE_KEYS } = require('./taskBudgetLedger');

/**
 * In-memory admission only: this composes task readiness and local budget
 * accounting, but never executes tasks or acts as a full orchestrator.
 */
function createTaskAdmission(limits) {
  let queue = createTaskQueue();
  let ledger = new TaskBudgetLedger(limits);
  let budgetRequests = new Map();

  function snapshotTask(taskId) {
    return {
      ...queue.getTask(taskId),
      budgetRequest: { ...budgetRequests.get(taskId) },
    };
  }

  function copyReservation(value) {
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
      throw new TypeError('reservation must be an object');
    }
    const keys = Reflect.ownKeys(value);
    if (keys.length !== RESOURCE_KEYS.length ||
        keys.some((key) => typeof key !== 'string' || !RESOURCE_KEYS.includes(key))) {
      throw new TypeError('reservation must contain exactly the known resource keys');
    }
    const result = {};
    for (const key of RESOURCE_KEYS) {
      const descriptor = Object.getOwnPropertyDescriptor(value, key);
      if (!descriptor || !Object.prototype.hasOwnProperty.call(descriptor, 'value') ||
          !Number.isSafeInteger(descriptor.value) || descriptor.value < 0) {
        throw new TypeError(`reservation.${key} must be a non-negative safe integer`);
      }
      result[key] = descriptor.value;
    }
    return result;
  }

  return {
    submit(input) {
      if (!input || typeof input !== 'object' || Array.isArray(input)) {
        throw new TypeError('submission must be an object');
      }
      const keys = Object.keys(input).sort();
      if (keys.some((key) => !['taskId', 'dependencies', 'text', 'reservation'].includes(key)) ||
          !Object.prototype.hasOwnProperty.call(input, 'reservation')) {
        throw new TypeError('submission must include taskId, dependencies, text, and reservation only');
      }
      const vector = copyReservation(input.reservation);
      // Validate and retain the exact reservation even when its amount is over
      // available budget; admission denial occurs at claim time.
      const task = queue.addTask({
        taskId: input.taskId,
        ...(input.dependencies === undefined ? {} : { dependencies: input.dependencies }),
        ...(input.text === undefined ? {} : { text: input.text }),
      });
      budgetRequests.set(input.taskId, vector);
      return { ...task, budgetRequest: { ...budgetRequests.get(input.taskId) } };
    },

    listReady() {
      return queue.listReady().map((task) => ({
        ...task,
        budgetRequest: { ...budgetRequests.get(task.taskId) },
      }));
    },

    claim(taskId, workerId) {
      if (budgetRequests.get(taskId) === undefined) throw new Error(`Unknown admission task: ${taskId}`);
      ledger.reserve(taskId, budgetRequests.get(taskId));
      try {
        queue.claim(taskId, workerId);
      } catch (error) {
        ledger.release(taskId);
        throw error;
      }
      return snapshotTask(taskId);
    },

    complete(taskId, actual) {
      const task = queue.getTask(taskId);
      if (task.status !== 'claimed') throw new Error(`Task is not claimed: ${taskId}`);
      ledger.settle(taskId, actual);
      queue.complete(taskId);
      return snapshotTask(taskId);
    },

    block(taskId) {
      const task = queue.getTask(taskId);
      if (task.status !== 'claimed') throw new Error(`Task is not claimed: ${taskId}`);
      ledger.release(taskId);
      queue.block(taskId);
      return snapshotTask(taskId);
    },

    requeue(taskId) {
      const task = queue.getTask(taskId);
      if (task.status === 'claimed') ledger.release(taskId);
      if (task.status !== 'blocked' && task.status !== 'claimed') {
        throw new Error(`Task cannot be requeued from status ${task.status}: ${taskId}`);
      }
      queue.requeue(taskId);
      return snapshotTask(taskId);
    },

    getTask: snapshotTask,
    snapshot() {
      return {
        tasks: Array.from(budgetRequests.keys())
          .sort((left, right) => left < right ? -1 : left > right ? 1 : 0)
          .map(snapshotTask),
        ledger: ledger.snapshot(),
      };
    },
    exportCheckpoint() {
      const value = {
        version: 1,
        queue: JSON.parse(queue.exportCheckpoint()),
        ledger: JSON.parse(ledger.exportCheckpoint()),
        budgetRequests: Array.from(budgetRequests.entries())
          .sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0)
          .map(([taskId, amounts]) => ({ taskId, amounts: { ...amounts } })),
      };
      const json = JSON.stringify(value);
      if (Buffer.byteLength(json, 'utf8') > 256 * 1024) throw new RangeError('Checkpoint exceeds maximum size');
      return json;
    },
    restoreCheckpoint(json) {
      if (typeof json !== 'string') throw new TypeError('checkpoint must be a JSON string');
      if (Buffer.byteLength(json, 'utf8') > 256 * 1024) throw new RangeError('Checkpoint exceeds maximum size');
      let value;
      try { value = JSON.parse(json); } catch (_) { throw new TypeError('checkpoint must contain valid JSON'); }
      if (!value || typeof value !== 'object' || Array.isArray(value) ||
          Object.keys(value).sort().join(',') !== 'budgetRequests,ledger,queue,version' || value.version !== 1 ||
          !Array.isArray(value.budgetRequests)) throw new TypeError('unsupported or invalid checkpoint');
      const nextQueue = createTaskQueue();
      nextQueue.restoreCheckpoint(JSON.stringify(value.queue));
      const nextLedger = new TaskBudgetLedger(ledger.snapshot().limits);
      nextLedger.restoreCheckpoint(JSON.stringify(value.ledger));
      const requests = new Map();
      for (const entry of value.budgetRequests) {
        if (!entry || typeof entry !== 'object' || Array.isArray(entry) ||
            Object.keys(entry).sort().join(',') !== 'amounts,taskId' || requests.has(entry.taskId)) {
          throw new TypeError('invalid or duplicate budget request');
        }
        requests.set(entry.taskId, copyReservation(entry.amounts));
      }
      const tasks = nextQueue.exportCheckpoint();
      const restoredTasks = JSON.parse(tasks).tasks;
      const taskIds = new Set(restoredTasks.map((task) => task.taskId));
      if (taskIds.size !== requests.size || Array.from(requests.keys()).some((id) => !taskIds.has(id))) {
        throw new TypeError('checkpoint task and budget request entries do not match');
      }
      const reservations = new Map(nextLedger.snapshot().reservations.map((item) => [item.taskId, item.amounts]));
      for (const task of restoredTasks) {
        const request = requests.get(task.taskId);
        const reservation = reservations.get(task.taskId);
        if (task.status === 'claimed') {
          if (!reservation || RESOURCE_KEYS.some((key) => reservation[key] !== request[key])) {
            throw new TypeError('claimed task reservation does not match its budget request');
          }
        } else if (reservation) throw new TypeError('non-claimed task has an active reservation');
      }
      if (reservations.size !== restoredTasks.filter((task) => task.status === 'claimed').length) {
        throw new TypeError('checkpoint contains unmatched active reservations');
      }
      queue = nextQueue; ledger = nextLedger; budgetRequests = requests;
      return this.exportCheckpoint();
    },
  };
}

module.exports = { createTaskAdmission };

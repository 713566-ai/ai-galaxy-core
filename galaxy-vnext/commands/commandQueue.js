'use strict';

const { canonicalJSON } = require('../kernel/canonical');

// Queue helpers + deterministic Weighted Deficit Round Robin (WDRR).
// SimulationKernel remains the single writer/owner of storageMeta.commandQueue
// and storageMeta.scheduler. No wall-clock is used in scheduling decisions.

const WDRR_VERSION = 1;
const WDRR_QUANTUM = 1024; // bytes per weight unit per round
const WDRR_WEIGHTS = Object.freeze({ system: 4, admin: 2, operator: 2, agent: 1, user: 1 });
const WDRR_ORDER = Object.freeze(['system', 'admin', 'operator', 'agent', 'user']);

function queueBytes(queue) {
  return Buffer.byteLength(canonicalJSON(queue), 'utf8');
}

function sortQueue(queue) {
  return [...queue].sort((a, b) => a.receivedSeq - b.receivedSeq || a.commandId.localeCompare(b.commandId));
}

function findByCommandId(queue, commandId) {
  return queue.find((c) => c.commandId === commandId) || null;
}

function createSchedulerState() {
  const deficit = {};
  for (const cls of WDRR_ORDER) deficit[cls] = 0;
  return {
    version: WDRR_VERSION,
    quantum: WDRR_QUANTUM,
    weights: { ...WDRR_WEIGHTS },
    order: [...WDRR_ORDER],
    cursor: 0,
    deficit,
    rounds: 0,
    served: 0,
  };
}

function ensureSchedulerState(storageMeta) {
  if (!storageMeta.scheduler || storageMeta.scheduler.version !== WDRR_VERSION) {
    storageMeta.scheduler = createSchedulerState();
  }
  return storageMeta.scheduler;
}

// Cost in deficit units. Bounded by MAX_QUEUE_ITEM_BYTES (4096) / quantum (1024) = 1..4.
function commandCost(queueItem, quantum = WDRR_QUANTUM) {
  const bytes = Buffer.byteLength(canonicalJSON(queueItem), 'utf8');
  return Math.max(1, Math.ceil(bytes / quantum));
}

function classHeads(queue) {
  const heads = {};
  for (const cls of WDRR_ORDER) heads[cls] = [];
  for (const item of queue) {
    if (heads[item.priorityClass]) heads[item.priorityClass].push(item);
  }
  for (const cls of WDRR_ORDER) {
    heads[cls].sort((a, b) => a.receivedSeq - b.receivedSeq || a.commandId.localeCompare(b.commandId));
  }
  return heads;
}

/**
 * Deterministic WDRR single selection.
 *
 * Rules:
 * - order: system(4) -> admin(2) -> operator(2) -> agent(1) -> user(1), starting at scheduler.cursor;
 * - each non-empty class receives weight * quantum deficit at the start of its visit;
 * - empty classes keep 0 deficit (reset) so idle classes cannot accumulate bursts;
 * - head-of-class cost = ceil(itemBytes / quantum), min 1;
 * - if deficit >= cost: select head, deficit -= cost, cursor = (index + 1) % order.length;
 * - otherwise deficit is kept for next visit and traversal continues;
 * - if a full traversal selected nothing (deficits too small for all heads), a starvation guard
 *   picks the globally oldest queued command (receivedSeq, commandId) and zeroes that class deficit;
 * - scheduler state is persisted in storageMeta.scheduler and restored on restart.
 */
function selectNextWDRR(storageMeta, queue = storageMeta.commandQueue) {
  if (!queue || !queue.length) return null;
  const sched = ensureSchedulerState(storageMeta);
  const heads = classHeads(queue);
  const order = sched.order;
  const start = ((sched.cursor % order.length) + order.length) % order.length;

  for (let step = 0; step < order.length; step++) {
    const idx = (start + step) % order.length;
    const cls = order[idx];
    const head = heads[cls][0];
    if (!head) {
      sched.deficit[cls] = 0; // empty queue: reset deficit, no burst accumulation
      continue;
    }
    const weight = sched.weights[cls];
    sched.deficit[cls] += weight * sched.quantum;
    const cost = commandCost(head, sched.quantum);
    if (sched.deficit[cls] >= cost) {
      sched.deficit[cls] -= cost;
      sched.cursor = (idx + 1) % order.length;
      sched.rounds += 1;
      sched.served += 1;
      return head;
    }
  }

  // No starvation: force oldest command in the entire queue.
  const oldest = [...queue].sort((a, b) => a.receivedSeq - b.receivedSeq || a.commandId.localeCompare(b.commandId))[0];
  const cls = oldest.priorityClass;
  sched.deficit[cls] = 0;
  const idx = order.indexOf(cls);
  sched.cursor = ((idx + 1) % order.length + order.length) % order.length;
  sched.rounds += 1;
  sched.served += 1;
  return oldest;
}

module.exports = {
  WDRR_VERSION, WDRR_QUANTUM, WDRR_WEIGHTS, WDRR_ORDER,
  queueBytes, sortQueue, findByCommandId,
  createSchedulerState, ensureSchedulerState, commandCost, classHeads, selectNextWDRR,
};

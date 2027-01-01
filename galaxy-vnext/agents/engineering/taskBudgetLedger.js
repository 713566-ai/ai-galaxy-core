'use strict';

const RESOURCE_KEYS = Object.freeze([
  'modelCalls',
  'inputTokens',
  'outputTokens',
  'testRuns',
  'workspaceBytes',
]);
const MAX_ACTIVE_RESERVATIONS = 10000;
const MAX_TASK_ID_LENGTH = 256;

function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function copyResourceVector(value, label) {
  if (!isRecord(value)) throw new TypeError(`${label} must be an object`);
  const keys = Reflect.ownKeys(value);
  if (keys.length !== RESOURCE_KEYS.length
    || keys.some((key) => typeof key !== 'string' || !RESOURCE_KEYS.includes(key))) {
    throw new TypeError(`${label} must contain exactly the known resource keys`);
  }

  const result = {};
  for (const resource of RESOURCE_KEYS) {
    const descriptor = Object.getOwnPropertyDescriptor(value, resource);
    if (!descriptor || !Object.prototype.hasOwnProperty.call(descriptor, 'value')) {
      throw new TypeError(`${label}.${resource} must be a data property`);
    }
    const amount = descriptor.value;
    if (!Number.isSafeInteger(amount) || amount < 0) {
      throw new TypeError(`${label}.${resource} must be a non-negative safe integer`);
    }
    result[resource] = amount;
  }
  return result;
}

function validTaskId(taskId) {
  return typeof taskId === 'string'
    && taskId.length > 0
    && taskId.length <= MAX_TASK_ID_LENGTH
    && taskId.trim() === taskId;
}

/**
 * In-memory accounting against caller-supplied local engineering-task budgets.
 * These limits do not represent live provider quotas or create capacity; the
 * caller must supply limits that are meaningful for its own local policy.
 */
class TaskBudgetLedger {
  constructor(limits) {
    this._limits = copyResourceVector(limits, 'limits');
    this._usage = Object.fromEntries(RESOURCE_KEYS.map((key) => [key, 0]));
    this._reservations = new Map();
  }

  reserve(taskId, amounts) {
    this._validateTaskId(taskId);
    const reservation = copyResourceVector(amounts, 'amounts');
    if (this._reservations.has(taskId)) throw new Error('duplicate active reservation');
    if (this._reservations.size >= MAX_ACTIVE_RESERVATIONS) {
      throw new Error('active reservation limit exceeded');
    }

    const outstanding = this._reservedTotals();
    for (const resource of RESOURCE_KEYS) {
      if (reservation[resource] > this._limits[resource] - this._usage[resource] - outstanding[resource]) {
        throw new Error(`budget exhausted for ${resource}`);
      }
    }
    this._reservations.set(taskId, reservation);
    return this.snapshot();
  }

  settle(taskId, actual) {
    this._validateTaskId(taskId);
    const settled = copyResourceVector(actual, 'actual');
    const reservation = this._reservations.get(taskId);
    if (!reservation) throw new Error('unknown active reservation');
    for (const resource of RESOURCE_KEYS) {
      if (settled[resource] > reservation[resource]) {
        throw new Error(`actual ${resource} exceeds reservation`);
      }
    }
    for (const resource of RESOURCE_KEYS) this._usage[resource] += settled[resource];
    this._reservations.delete(taskId);
    return this.snapshot();
  }

  release(taskId) {
    this._validateTaskId(taskId);
    if (!this._reservations.has(taskId)) throw new Error('unknown active reservation');
    this._reservations.delete(taskId);
    return this.snapshot();
  }

  snapshot() {
    return {
      limits: { ...this._limits },
      usage: { ...this._usage },
      reserved: this._reservedTotals(),
      reservations: Array.from(this._reservations.entries())
        .sort(([left], [right]) => left < right ? -1 : left > right ? 1 : 0)
        .map(([taskId, amounts]) => ({ taskId, amounts: { ...amounts } })),
    };
  }

  exportCheckpoint() {
    const json = JSON.stringify({ version: 1, limits: this._limits, usage: this._usage,
      reservations: this.snapshot().reservations });
    if (Buffer.byteLength(json, 'utf8') > 256 * 1024) throw new RangeError('Checkpoint exceeds maximum size');
    return json;
  }

  restoreCheckpoint(json) {
    if (typeof json !== 'string') throw new TypeError('checkpoint must be a JSON string');
    if (Buffer.byteLength(json, 'utf8') > 256 * 1024) throw new RangeError('Checkpoint exceeds maximum size');
    let value;
    try { value = JSON.parse(json); } catch (_) { throw new TypeError('checkpoint must contain valid JSON'); }
    if (!isRecord(value) || Object.keys(value).sort().join(',') !== 'limits,reservations,usage,version' || value.version !== 1 ||
        !Array.isArray(value.reservations) || value.reservations.length > MAX_ACTIVE_RESERVATIONS) {
      throw new TypeError('unsupported or invalid checkpoint');
    }
    const limits = copyResourceVector(value.limits, 'limits');
    for (const key of RESOURCE_KEYS) {
      if (limits[key] !== this._limits[key]) throw new TypeError('checkpoint limits do not match configured limits');
    }
    const usage = copyResourceVector(value.usage, 'usage');
    const reservations = new Map();
    for (const entry of value.reservations) {
      if (!isRecord(entry) || Object.keys(entry).sort().join(',') !== 'amounts,taskId' ||
          !validTaskId(entry.taskId) || reservations.has(entry.taskId)) throw new TypeError('invalid checkpoint reservation');
      reservations.set(entry.taskId, copyResourceVector(entry.amounts, 'amounts'));
    }
    const totals = Object.fromEntries(RESOURCE_KEYS.map((key) => [key, 0]));
    for (const amounts of reservations.values()) for (const key of RESOURCE_KEYS) totals[key] += amounts[key];
    for (const key of RESOURCE_KEYS) {
      if (!Number.isSafeInteger(totals[key]) || usage[key] > limits[key] || totals[key] > limits[key] - usage[key]) {
        throw new TypeError('checkpoint exceeds budget limits');
      }
    }
    this._usage = usage; this._reservations = reservations;
    return this.exportCheckpoint();
  }

  _reservedTotals() {
    const totals = Object.fromEntries(RESOURCE_KEYS.map((key) => [key, 0]));
    for (const amounts of this._reservations.values()) {
      for (const resource of RESOURCE_KEYS) totals[resource] += amounts[resource];
    }
    return totals;
  }

  _validateTaskId(taskId) {
    if (!validTaskId(taskId)) {
      throw new TypeError(`taskId must be a non-empty trimmed string of at most ${MAX_TASK_ID_LENGTH} characters`);
    }
  }
}

module.exports = { TaskBudgetLedger, RESOURCE_KEYS, MAX_ACTIVE_RESERVATIONS };

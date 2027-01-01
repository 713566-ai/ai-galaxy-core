'use strict';

// Phase 4 Agent Civilization constants. All persisted values are JSON-safe and deterministic.

const AGENT_CIVILIZATION_VERSION = 1;

const AGENT_KIND = Object.freeze({
  WORLD: 'world',
  DEV: 'dev',
});

const LIFECYCLE_STATE = Object.freeze({
  ACTIVE: 'active',
  SUSPENDED: 'suspended',
  RETIRED: 'retired',
  ARCHIVED: 'archived',
});

const ALLOWED_TRANSITIONS = Object.freeze({
  active: ['suspended', 'retired', 'archived'],
  suspended: ['active', 'retired', 'archived'],
  retired: ['active', 'archived'],
  archived: [],
});

const GOAL_STATUS = Object.freeze({
  ACTIVE: 'active',
  COMPLETED: 'completed',
  FAILED: 'failed',
  ABANDONED: 'abandoned',
});

const TASK_STATUS = Object.freeze({
  OPEN: 'open',
  ASSIGNED: 'assigned',
  IN_PROGRESS: 'in_progress',
  DONE: 'done',
  FAILED: 'failed',
});

const MESSAGE_STATUS = Object.freeze({
  PENDING: 'pending',
  DELIVERED: 'delivered',
  READ: 'read',
  EXPIRED: 'expired',
  DROPPED: 'dropped',
});

const MESSAGE_PRIORITY = Object.freeze({ low: 1, normal: 2, high: 3, urgent: 4 });

const DECISION_PHASES = Object.freeze(['observe', 'understand', 'plan', 'decide', 'propose', 'execute', 'learn']);

// Android-safe per-collection caps (bounded state growth across long runs).
const CAPS = Object.freeze({
  WORKING_ITEMS: 12,
  EPISODIC_EVENTS: 32,
  SEMANTIC_FACTS: 24,
  PROCEDURAL_PATTERNS: 12,
  KNOWLEDGE_ITEMS: 16,
  ACTION_HISTORY: 36,
  GOALS: 10,
  TASKS: 20,
  LIFECYCLE_TRANSITIONS: 24,
  MESSAGES: 256,
  SHARED_KNOWLEDGE: 96,
  GROUPS: 16,
  DEV_SPECS: 48,
  DEV_PROPOSALS: 48,
  DEV_TEST_REPORTS: 96,
  DEV_TOOLS: 24,
  STRATEGIES: 24,
  STRATEGY_HISTORY: 12,
  AGENT_COUNT: 64,
  MAX_ACTIONS_PER_TICK: 2,
  MAX_DECISIONS_PER_TICK: 64,
  MAX_MESSAGES_PER_AGENT_TICK: 4,
  MAX_MESSAGE_HOPS: 4,
  MAX_TEXT_LEN: 240,
  MAX_ID_LEN: 64,
});

const RNG_STREAM = 'agents';

module.exports = {
  AGENT_CIVILIZATION_VERSION,
  AGENT_KIND,
  LIFECYCLE_STATE,
  ALLOWED_TRANSITIONS,
  GOAL_STATUS,
  TASK_STATUS,
  MESSAGE_STATUS,
  MESSAGE_PRIORITY,
  DECISION_PHASES,
  CAPS,
  RNG_STREAM,
};

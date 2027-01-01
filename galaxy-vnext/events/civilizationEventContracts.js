'use strict';

const KERNEL_EVENT_TYPES = Object.freeze([
  'agent.action',
  'agent.created',
  'agent.deleted',
  'agent.decision',
  'agent.goal_completed',
  'agent.goal_created',
  'agent.goal_set',
  'agent.group_created',
  'agent.group_joined',
  'agent.group_left',
  'agent.knowledge_added',
  'agent.learn',
  'agent.lifecycle_transition',
  'agent.memory_consolidated',
  'agent.message_sent',
  'agent.messages_delivered',
  'agent.scheduler_tick',
  'agent.shared_knowledge',
  'agent.spawned',
  'agent.state_sync',
  'agent.task_assigned',
  'agent.task_created',
  'agent.task_delegated',
  'agent.task_finished',
  'agent.task_started',
  'civilization.created',
  'dev.proposal_confirmed',
  'economy.trade',
  'empire.created',
  'empire.policy_set',
  'relation.rapport',
  'relation.tension',
  'relation.updated',
  'sim.noop',
  'tech.researched',
  'tick.completed',
  'tick.started',
]);

const EVENT_SOURCES = Object.freeze(['kernel', 'civilization']);
const KERNEL_EVENT_TYPE_SET = new Set(KERNEL_EVENT_TYPES);

function validateCivilizationEvent(event) {
  if (!event || typeof event !== 'object' || Array.isArray(event)) {
    throw new TypeError('event must be an object');
  }
  if (!EVENT_SOURCES.includes(event.source?.kind)) {
    throw new TypeError('event source.kind is not allowed');
  }
  if (typeof event.type !== 'string' || !/^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)+$/.test(event.type)) {
    throw new TypeError('event type is invalid');
  }
  if (event.source.kind === 'kernel' && !KERNEL_EVENT_TYPE_SET.has(event.type)) {
    throw new TypeError(`unsupported kernel event type: ${event.type}`);
  }
  if (event.source.kind === 'civilization' && !event.type.startsWith('civilization.')) {
    throw new TypeError('civilization event type must use civilization.* namespace');
  }
  if (typeof event.eventId !== 'string' || event.eventId.length < 1 || event.eventId.length > 160) {
    throw new TypeError('eventId is required');
  }
  if (!Number.isSafeInteger(event.seq) || event.seq < 0) throw new TypeError('event seq is invalid');
  if (!event.payload || typeof event.payload !== 'object' || Array.isArray(event.payload)) {
    throw new TypeError('event payload must be an object');
  }
  return event;
}

module.exports = { KERNEL_EVENT_TYPES, validateCivilizationEvent };

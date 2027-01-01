'use strict';

const crypto = require('crypto');

const ECONOMIC_CATEGORIES = Object.freeze({
  'economy.trade': 'sales',
  'agent.action': 'production',
  'agent.learn': 'department_performance',
  'agent.task_finished': 'project_lifecycle',
});

function stableId(prefix, eventId) {
  return `${prefix}_${crypto.createHash('sha256').update(String(eventId)).digest('hex').slice(0, 24)}`;
}

function boundedSummary(event) {
  const payload = event.payload && typeof event.payload === 'object' ? event.payload : {};
  const safePayload = {};
  for (const key of Object.keys(payload).sort().slice(0, 16)) {
    const value = payload[key];
    if (value === null || ['string', 'number', 'boolean'].includes(typeof value)) {
      safePayload[key] = typeof value === 'string' ? value.slice(0, 160) : value;
    }
  }
  return `Kernel event ${event.type}: ${JSON.stringify(safePayload)}`.slice(0, 300);
}

function createDownstreamEventRoutes(services) {
  if (!services || !services.businessBrain || !services.economicLearning) {
    throw new TypeError('businessBrain and economicLearning services are required');
  }
  const stats = { economic: { received: 0, businessRecorded: 0, learningRecorded: 0 }, technology: { received: 0, classified: 0 } };

  async function handleEconomicEvent(event) {
    const category = ECONOMIC_CATEGORIES[event.type];
    if (!category) return { status: 'ignored', reason: 'event_type_not_mapped' };
    const summary = boundedSummary(event);
    const id = stableId('galaxy_event', event.eventId);
    stats.economic.received += 1;

    services.businessBrain.recordBusinessExperience({
      id,
      hypothesis: `Observe outcome of ${event.type}`,
      strategy: `kernel_event:${event.type}`,
      dataUsed: [event.eventId],
      expectedOutcome: { eventObserved: true },
      actualOutcome: { eventObserved: true, seq: event.seq, tick: event.tick },
      outcomeType: 'simulated_outcome',
    });
    stats.economic.businessRecorded += 1;

    services.economicLearning.recordExperience({
      experienceId: id,
      category,
      strategyName: `kernel_event:${event.type}`,
      decisionSummary: summary,
      idempotencyKey: event.eventId,
      success: true,
      rootCause: 'kernel_committed_event',
      expectedOutcomeMinor: 0,
      actualOutcomeMinor: 0,
      costMinor: 0,
    });
    stats.economic.learningRecorded += 1;
    return { status: 'processed', eventId: event.eventId, experienceId: id };
  }

  async function handleTechnologyEvent(event) {
    // In-world research events are not external technology evidence. Preserve
    // their provenance in the ingress receipt and expose only classification;
    // external knowledge adoption remains owned by Technology Intelligence.
    stats.technology.received += 1;
    stats.technology.classified += 1;
    return {
      status: 'classified',
      eventId: event.eventId,
      eventType: event.type,
      provenance: 'kernel_simulation',
      externalEvidenceCreated: false,
    };
  }

  return {
    handleEconomicEvent,
    handleTechnologyEvent,
    stats: () => JSON.parse(JSON.stringify(stats)),
  };
}

module.exports = { createDownstreamEventRoutes, ECONOMIC_CATEGORIES };

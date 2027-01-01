'use strict';

const PROCESS_STATUSES = Object.freeze([
  'pending',
  'in_progress',
  'completed',
  'blocked',
  'waiting_for_approval',
  'insufficient_resources',
  'adapter_unavailable',
  'needs_validation',
]);

const SCALING_DECISIONS = Object.freeze([
  'maintain',
  'scale',
  'optimize',
  'diversify',
  'pause',
  'restructure',
  'close',
]);

const RESILIENCE_SCENARIOS = Object.freeze([
  'normal',
  'reduced_demand',
  'delayed_payments',
  'provider_failure',
  'capital_shortage',
  'operational_disruption',
]);

module.exports = {
  PROCESS_STATUSES,
  SCALING_DECISIONS,
  RESILIENCE_SCENARIOS,
};

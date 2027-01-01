'use strict';

const { SubsystemIngress } = require('./subsystemIngress');

const ECONOMIC_INGRESS_EVENT_TYPES = Object.freeze([
  'agent.action',
  'agent.learn',
  'agent.task_finished',
  'economy.trade',
]);

class EconomicSubsystemIngress extends SubsystemIngress {
  constructor(options = {}) {
    super({
      ...options,
      domain: 'economic',
      allowedEventTypes: ECONOMIC_INGRESS_EVENT_TYPES,
      allowedSources: ['kernel'],
    });
  }
}

module.exports = { EconomicSubsystemIngress, ECONOMIC_INGRESS_EVENT_TYPES };

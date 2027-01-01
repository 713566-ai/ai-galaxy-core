'use strict';

const { SubsystemIngress } = require('./subsystemIngress');

const TECHNOLOGY_INGRESS_EVENT_TYPES = Object.freeze([
  'agent.knowledge_added',
  'dev.proposal_confirmed',
  'tech.researched',
]);

class TechnologySubsystemIngress extends SubsystemIngress {
  constructor(options = {}) {
    super({
      ...options,
      domain: 'technology',
      allowedEventTypes: TECHNOLOGY_INGRESS_EVENT_TYPES,
      allowedSources: ['kernel'],
    });
  }
}

module.exports = { TechnologySubsystemIngress, TECHNOLOGY_INGRESS_EVENT_TYPES };

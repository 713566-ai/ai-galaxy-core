'use strict';

const { hashObject, canonicalJSON } = require('../kernel/canonical');

class EventBus {
  constructor() {
    this._listeners = new Set();
  }
  subscribe(fn) { this._listeners.add(fn); return () => this._listeners.delete(fn); }
  publish(event) { for (const fn of this._listeners) fn(event); }
}

function buildEvent({ seq, txId, type, tick, simTimeMs, source, causationId = null, correlationId = null, payload = {}, prevDomainStateHash, nextDomainStateHash }) {
  const event = {
    txId,
    seq,
    type,
    tick,
    simTimeMs,
    source,
    causationId,
    correlationId,
    payload,
    prevDomainStateHash,
    nextDomainStateHash,
  };
  event.eventId = 'evt_' + hashObject(event).slice(0, 32);
  event.eventCanonicalHash = hashObject(event);
  // ensure serializable/canonical-safe
  JSON.parse(canonicalJSON(event));
  return event;
}

module.exports = { EventBus, buildEvent };

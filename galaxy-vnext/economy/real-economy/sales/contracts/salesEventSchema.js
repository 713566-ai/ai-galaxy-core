'use strict';

const { err } = require('../../../../kernel/errors');

function validateSalesEvent(evt) {
  if (!evt || typeof evt !== 'object') throw err('schema.invalid', 'sales event must be an object');
  if (typeof evt.eventId !== 'string' || !evt.eventId.trim()) {
    throw err('schema.invalid', 'salesEvent.eventId is required');
  }
  if (typeof evt.kind !== 'string' || !evt.kind.trim()) {
    throw err('schema.invalid', 'salesEvent.kind is required');
  }
  return evt;
}

module.exports = { validateSalesEvent };

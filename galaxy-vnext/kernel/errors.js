'use strict';

class CoreError extends Error {
  constructor(code, message, details = undefined) {
    super(message);
    this.name = 'CoreError';
    this.code = code;
    if (details !== undefined) this.details = details;
  }
}

function err(code, message, details) {
  return new CoreError(code, message, details);
}

module.exports = { CoreError, err };

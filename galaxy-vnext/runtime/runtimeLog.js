'use strict';

const MAX_ENTRIES = 200;

class RuntimeLog {
  constructor(maxEntries = MAX_ENTRIES) {
    this.maxEntries = maxEntries;
    this.entries = [];
  }

  log(level, component, message, details = null) {
    const entry = {
      ts: new Date().toISOString(),
      level,
      component,
      message,
      details,
    };
    this.entries.push(entry);
    if (this.entries.length > this.maxEntries) this.entries.shift();
    const line = `[${entry.ts}] [${level}] [${component}] ${message}`;
    if (level === 'error') console.error(line);
    else console.log(line);
    return entry;
  }

  info(component, message, details) { return this.log('info', component, message, details); }
  warn(component, message, details) { return this.log('warn', component, message, details); }
  error(component, message, details) { return this.log('error', component, message, details); }
  recent(limit = 50) { return this.entries.slice(-Math.max(0, limit)); }
}

module.exports = { RuntimeLog };

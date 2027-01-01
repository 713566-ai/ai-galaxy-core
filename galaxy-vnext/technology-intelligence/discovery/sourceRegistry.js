'use strict';

const { err } = require('../../kernel/errors');

class SourceRegistry {
  constructor(allowedHosts = ['api.github.com']) {
    this._sources = new Map();
    this._allowedHosts = new Set((allowedHosts || []).map(h => String(h).toLowerCase()));
  }

  isUrlAllowed(urlStr) {
    let parsed;
    try {
      parsed = new URL(String(urlStr));
    } catch (_) {
      return false;
    }
    if (parsed.protocol !== 'https:') return false;
    return this._allowedHosts.has(parsed.hostname.toLowerCase());
  }

  registerSource(source) {
    if (!source || typeof source.id !== 'string' || !source.id.trim()) {
      throw err('validation.invalid', 'source.id is required');
    }
    if (typeof source.search !== 'function') {
      throw err('validation.invalid', `source ${source.id} must implement search()`);
    }
    if (source.baseUrl && !this.isUrlAllowed(source.baseUrl)) {
      throw err('auth.forbidden', `source baseUrl not in allowedHosts: ${source.baseUrl}`);
    }
    const id = source.id.trim().toLowerCase();
    this._sources.set(id, source);
    return source;
  }

  getSource(id) {
    return this._sources.get(String(id || '').toLowerCase()) || null;
  }

  listSources() {
    return Array.from(this._sources.keys()).sort();
  }
}

module.exports = { SourceRegistry };

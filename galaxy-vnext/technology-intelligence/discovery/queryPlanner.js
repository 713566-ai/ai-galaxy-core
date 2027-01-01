'use strict';

const { err } = require('../../kernel/errors');

const DEFAULT_CATEGORIES = Object.freeze({
  artificial_intelligence: {
    queries: ['artificial intelligence framework', 'machine learning runtime'],
    keywords: ['ai', 'machine learning', 'neural', 'inference', 'model'],
  },
  llm_and_inference: {
    queries: ['llm inference engine', 'local language model runtime'],
    keywords: ['llm', 'inference', 'gguf', 'quantization', 'transformer', 'token'],
  },
  autonomous_agents: {
    queries: ['autonomous agent framework', 'ai agent runtime'],
    keywords: ['agent', 'autonomous', 'planning', 'tool use', 'memory'],
  },
  multi_agent_systems: {
    queries: ['multi agent system framework', 'multi-agent coordination'],
    keywords: ['multi-agent', 'swarm', 'coordination', 'negotiation', 'organization'],
  },
  distributed_systems: {
    queries: ['distributed consensus engine', 'deterministic distributed runtime'],
    keywords: ['distributed', 'consensus', 'raft', 'replication', 'fault-tolerant'],
  },
  peer_to_peer_networking: {
    queries: ['p2p mesh network protocol', 'libp2p decentralized'],
    keywords: ['p2p', 'peer-to-peer', 'dht', 'gossip', 'mesh'],
  },
  cryptography_and_privacy: {
    queries: ['zero knowledge cryptography', 'end to end encryption library'],
    keywords: ['cryptography', 'ed25519', 'zk', 'privacy', 'signature'],
  },
  databases_and_storage: {
    queries: ['embedded key value database wal', 'append only event store'],
    keywords: ['database', 'wal', 'storage', 'snapshot', 'sqlite', 'kv'],
  },
  simulation_and_world_engines: {
    queries: ['deterministic world simulation', 'agent based simulation engine'],
    keywords: ['simulation', 'deterministic', 'world', 'ecs', 'abm'],
  },
  robotics_and_automation: {
    queries: ['autonomous robotics control', 'ros2 navigation planning'],
    keywords: ['robotics', 'control', 'navigation', 'sensor', 'automation'],
  },
  developer_tooling: {
    queries: ['code ast analysis static verification', 'automated refactoring tool'],
    keywords: ['ast', 'linter', 'static analysis', 'compiler', 'sandbox'],
  },
  mobile_and_edge_computing: {
    queries: ['edge ai mobile inference', 'arm64 lightweight runtime'],
    keywords: ['mobile', 'edge', 'android', 'arm64', 'lightweight'],
  },
  networking_and_protocols: {
    queries: ['quic rpc protocol library', 'lightweight messaging protocol'],
    keywords: ['quic', 'rpc', 'protocol', 'websocket', 'framing'],
  },
  knowledge_graphs_and_memory: {
    queries: ['knowledge graph agent memory', 'episodic semantic memory retrieval'],
    keywords: ['knowledge graph', 'memory', 'semantic', 'episodic', 'retrieval'],
  },
});

function sanitizeQueryString(raw) {
  if (typeof raw !== 'string') return '';
  return raw
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 160);
}

class QueryPlanner {
  constructor(initialCategories = DEFAULT_CATEGORIES) {
    this._categories = new Map();
    for (const [name, def] of Object.entries(initialCategories)) {
      this.registerCategory(name, def.queries, def.keywords);
    }
  }

  registerCategory(nameRaw, queries = [], keywords = []) {
    const name = sanitizeQueryString(nameRaw).toLowerCase().replace(/[^a-z0-9_]/g, '_');
    if (!name) throw err('validation.invalid', 'invalid category name');
    const cleanQueries = (Array.isArray(queries) ? queries : [queries])
      .map(sanitizeQueryString)
      .filter(Boolean)
      .slice(0, 6);
    if (cleanQueries.length === 0) throw err('validation.invalid', `category ${name} requires at least one query`);
    const cleanKeywords = (Array.isArray(keywords) ? keywords : [])
      .map(k => sanitizeQueryString(k).toLowerCase())
      .filter(Boolean)
      .slice(0, 16);
    this._categories.set(name, Object.freeze({
      name,
      queries: Object.freeze(cleanQueries),
      keywords: Object.freeze(cleanKeywords),
    }));
    return this._categories.get(name);
  }

  getCategory(name) {
    return this._categories.get(String(name || '').toLowerCase()) || null;
  }

  listCategories() {
    return Array.from(this._categories.keys()).sort();
  }

  planSearch(queryRaw, options = {}, maxRequests = 3) {
    const clean = sanitizeQueryString(queryRaw);
    if (!clean) throw err('validation.invalid', 'search query must be a non-empty string');
    const category = options.category ? this.getCategory(options.category) : null;
    const queries = [clean];
    if (category) {
      for (const q of category.queries) {
        if (queries.length >= maxRequests) break;
        if (!queries.includes(q)) queries.push(q);
      }
    }
    return {
      mode: 'search',
      category: category ? category.name : null,
      keywords: category ? [...category.keywords] : clean.toLowerCase().split(/\s+/).filter(Boolean).slice(0, 8),
      queries: queries.slice(0, maxRequests),
    };
  }

  planCategory(categoryName, maxRequests = 3) {
    const cat = this.getCategory(categoryName);
    if (!cat) throw err('not_found', `unknown technology category: ${categoryName}`);
    return {
      mode: 'category',
      category: cat.name,
      keywords: [...cat.keywords],
      queries: cat.queries.slice(0, maxRequests),
    };
  }
}

module.exports = {
  DEFAULT_CATEGORIES,
  QueryPlanner,
  sanitizeQueryString,
};

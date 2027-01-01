'use strict';

const fs = require('fs');
const path = require('path');
const { err } = require('../../kernel/errors');

const DEPENDENCY_EDGE_TYPES = Object.freeze([
  'depends_on',
  'compatible_with',
  'conflicts_with',
  'extends',
  'replaces',
  'alternative_to',
  'integrates_with',
  'derived_from',
]);

class DependencyRegistry {
  constructor(storePath, maxDependenciesPerTech = 64, maxGraphNodes = 5000) {
    this.storePath = storePath;
    this.maxDependenciesPerTech = Math.max(5, Number(maxDependenciesPerTech) || 64);
    this.maxGraphNodes = Math.max(100, Number(maxGraphNodes) || 5000);
    this._adj = new Map(); // fromId -> Map<edgeKey, edge>
    this._loaded = false;
    this._corruptedCount = 0;
  }

  _ensureLoaded() {
    if (!this._loaded) this.load();
  }

  load() {
    this._adj.clear();
    this._corruptedCount = 0;
    if (!fs.existsSync(this.storePath)) {
      this._loaded = true;
      return { loaded: 0, corrupted: 0 };
    }
    let loadedEdges = 0;
    try {
      const parsed = JSON.parse(fs.readFileSync(this.storePath, 'utf8'));
      const edges = parsed && Array.isArray(parsed.edges) ? parsed.edges : [];
      if (!parsed || !Array.isArray(parsed.edges)) this._corruptedCount += 1;
      for (const e of edges) {
        if (!e || typeof e.fromId !== 'string' || typeof e.toId !== 'string' || !DEPENDENCY_EDGE_TYPES.includes(e.type)) {
          this._corruptedCount += 1;
          continue;
        }
        this._putEdge(e);
        loadedEdges += 1;
      }
    } catch (_) {
      this._corruptedCount += 1;
    }
    this._loaded = true;
    return { loaded: loadedEdges, corrupted: this._corruptedCount };
  }

  _putEdge(edge) {
    if (!this._adj.has(edge.fromId)) this._adj.set(edge.fromId, new Map());
    const key = `${edge.type}::${edge.toId}`;
    this._adj.get(edge.fromId).set(key, edge);
  }

  save() {
    this._ensureLoaded();
    fs.mkdirSync(path.dirname(this.storePath), { recursive: true });
    const allEdges = [];
    for (const edgeMap of this._adj.values()) {
      for (const e of edgeMap.values()) allEdges.push(e);
    }
    allEdges.sort((a, b) => `${a.fromId}:${a.type}:${a.toId}`.localeCompare(`${b.fromId}:${b.type}:${b.toId}`));
    const payload = JSON.stringify({
      version: 1,
      updatedAt: new Date().toISOString(),
      edges: allEdges,
    }, null, 2);
    const tmp = `${this.storePath}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, payload, 'utf8');
    fs.renameSync(tmp, this.storePath);
  }

  addRelation(fromId, toId, type, metadata = {}, options = {}) {
    this._ensureLoaded();
    if (!fromId || !toId || typeof fromId !== 'string' || typeof toId !== 'string') {
      throw err('validation.invalid', 'fromId and toId must be non-empty strings');
    }
    if (!DEPENDENCY_EDGE_TYPES.includes(type)) {
      throw err('validation.invalid', `invalid dependency edge type: ${type}`);
    }
    if (!this._adj.has(fromId) && this._adj.size >= this.maxGraphNodes) {
      throw err('limit.exceeded', 'maxGraphNodes limit reached');
    }
    const bucket = this._adj.get(fromId);
    const key = `${type}::${toId}`;
    if (bucket && !bucket.has(key) && bucket.size >= this.maxDependenciesPerTech) {
      throw err('limit.exceeded', `maxDependenciesPerTech (${this.maxDependenciesPerTech}) reached for ${fromId}`);
    }
    const edge = {
      fromId,
      toId,
      type,
      reason: typeof metadata.reason === 'string' ? metadata.reason.slice(0, 240) : '',
      source: typeof metadata.source === 'string' ? metadata.source.slice(0, 64) : 'knowledge_base',
      recordedAt: options.nowIso || new Date().toISOString(),
    };
    this._putEdge(edge);
    if (options.autoSave !== false) this.save();
    return edge;
  }

  getDirectDependencies(techId, edgeTypes = ['depends_on']) {
    this._ensureLoaded();
    const bucket = this._adj.get(String(techId || ''));
    if (!bucket) return [];
    const allowed = new Set(edgeTypes);
    const out = [];
    for (const e of bucket.values()) {
      if (allowed.has(e.type)) out.push(e);
    }
    return out;
  }

  getTransitiveDependencies(techId, options = {}) {
    this._ensureLoaded();
    const maxDepth = Math.max(1, Math.min(20, Number(options.maxDepth) || 10));
    const edgeTypes = Array.isArray(options.edgeTypes) ? options.edgeTypes : ['depends_on'];
    const visited = new Set([techId]);
    const result = [];
    const queue = [{ id: techId, depth: 0 }];

    while (queue.length > 0) {
      const { id, depth } = queue.shift();
      if (depth >= maxDepth) continue;
      for (const edge of this.getDirectDependencies(id, edgeTypes)) {
        if (!visited.has(edge.toId)) {
          visited.add(edge.toId);
          result.push({ id: edge.toId, depth: depth + 1, via: id, type: edge.type });
          queue.push({ id: edge.toId, depth: depth + 1 });
        }
      }
    }
    return result;
  }

  detectCycles(startId = null) {
    this._ensureLoaded();
    const state = new Map(); // 0=unvisited, 1=visiting, 2=visited
    const cycles = [];
    const stack = [];

    const dfs = (nodeId) => {
      state.set(nodeId, 1);
      stack.push(nodeId);
      for (const edge of this.getDirectDependencies(nodeId, ['depends_on', 'extends'])) {
        const nextState = state.get(edge.toId) || 0;
        if (nextState === 1) {
          const idx = stack.indexOf(edge.toId);
          cycles.push([...stack.slice(idx), edge.toId]);
        } else if (nextState === 0) {
          dfs(edge.toId);
        }
      }
      stack.pop();
      state.set(nodeId, 2);
    };

    if (startId) {
      dfs(startId);
    } else {
      for (const nodeId of this._adj.keys()) {
        if ((state.get(nodeId) || 0) === 0) dfs(nodeId);
      }
    }
    return cycles;
  }

  detectConflicts(techIds) {
    this._ensureLoaded();
    const list = Array.isArray(techIds) ? techIds : [techIds];
    const targetSet = new Set(list);
    // Include transitive dependencies for conflict checking
    for (const id of list) {
      for (const dep of this.getTransitiveDependencies(id)) {
        targetSet.add(dep.id);
      }
    }

    const conflicts = [];
    for (const id of targetSet) {
      for (const edge of this.getDirectDependencies(id, ['conflicts_with'])) {
        if (targetSet.has(edge.toId)) {
          conflicts.push({ fromId: id, toId: edge.toId, reason: edge.reason || 'conflicts_with' });
        }
      }
    }
    return conflicts;
  }

  buildDependencyChain(fromId, toId) {
    this._ensureLoaded();
    const queue = [[fromId]];
    const visited = new Set([fromId]);
    while (queue.length > 0) {
      const chain = queue.shift();
      const tail = chain[chain.length - 1];
      if (tail === toId && chain.length > 1) return chain;
      for (const edge of this.getDirectDependencies(tail, ['depends_on', 'extends', 'integrates_with'])) {
        if (edge.toId === toId) return [...chain, toId];
        if (!visited.has(edge.toId)) {
          visited.add(edge.toId);
          queue.push([...chain, edge.toId]);
        }
      }
    }
    return null;
  }

  detectDeprecatedDependencies(techId, versionManager) {
    this._ensureLoaded();
    if (!versionManager) return [];
    const deps = this.getTransitiveDependencies(techId);
    const deprecated = [];
    for (const dep of deps) {
      if (versionManager.isDeprecated(dep.id)) {
        deprecated.push({ id: dep.id, depth: dep.depth, via: dep.via });
      }
    }
    return deprecated;
  }

  stats() {
    this._ensureLoaded();
    let totalEdges = 0;
    for (const m of this._adj.values()) totalEdges += m.size;
    return {
      nodes: this._adj.size,
      totalEdges,
      corruptedSkipped: this._corruptedCount,
    };
  }
}

module.exports = {
  DEPENDENCY_EDGE_TYPES,
  DependencyRegistry,
};

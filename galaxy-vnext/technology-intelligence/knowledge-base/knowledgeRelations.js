'use strict';

const fs = require('fs');
const path = require('path');
const { err } = require('../../kernel/errors');

const KNOWLEDGE_RELATION_TYPES = Object.freeze([
  'technology_project',
  'project_organization',
  'technology_version',
  'technology_dependency',
  'technology_category',
  'technology_issue',
  'technology_alternative',
]);

class KnowledgeRelations {
  constructor(storePath, maxRelationsPerTech = 64) {
    this.storePath = storePath;
    this.maxRelationsPerTech = Math.max(5, Number(maxRelationsPerTech) || 64);
    this._bySource = new Map(); // sourceId -> Map<key, relation>
    this._loaded = false;
    this._corruptedCount = 0;
  }

  _ensureLoaded() {
    if (!this._loaded) this.load();
  }

  load() {
    this._bySource.clear();
    this._corruptedCount = 0;
    if (!fs.existsSync(this.storePath)) {
      this._loaded = true;
      return { loaded: 0, corrupted: 0 };
    }
    let loaded = 0;
    try {
      const parsed = JSON.parse(fs.readFileSync(this.storePath, 'utf8'));
      const list = parsed && Array.isArray(parsed.relations) ? parsed.relations : [];
      if (!parsed || !Array.isArray(parsed.relations)) this._corruptedCount += 1;
      for (const rel of list) {
        if (!rel || typeof rel.sourceId !== 'string' || typeof rel.targetId !== 'string' || !KNOWLEDGE_RELATION_TYPES.includes(rel.relationType)) {
          this._corruptedCount += 1;
          continue;
        }
        this._put(rel);
        loaded += 1;
      }
    } catch (_) {
      this._corruptedCount += 1;
    }
    this._loaded = true;
    return { loaded, corrupted: this._corruptedCount };
  }

  _put(rel) {
    if (!this._bySource.has(rel.sourceId)) this._bySource.set(rel.sourceId, new Map());
    const key = `${rel.relationType}::${rel.targetId}`;
    this._bySource.get(rel.sourceId).set(key, rel);
  }

  save() {
    this._ensureLoaded();
    fs.mkdirSync(path.dirname(this.storePath), { recursive: true });
    const all = [];
    for (const m of this._bySource.values()) {
      for (const rel of m.values()) all.push(rel);
    }
    all.sort((a, b) => `${a.sourceId}:${a.relationType}:${a.targetId}`.localeCompare(`${b.sourceId}:${b.relationType}:${b.targetId}`));
    const payload = JSON.stringify({
      version: 1,
      updatedAt: new Date().toISOString(),
      relations: all,
    }, null, 2);
    const tmp = `${this.storePath}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, payload, 'utf8');
    fs.renameSync(tmp, this.storePath);
  }

  linkEntities(sourceId, targetId, relationType, reason = '', metadata = {}, options = {}) {
    this._ensureLoaded();
    if (!sourceId || !targetId || typeof sourceId !== 'string' || typeof targetId !== 'string') {
      throw err('validation.invalid', 'sourceId and targetId are required');
    }
    if (!KNOWLEDGE_RELATION_TYPES.includes(relationType)) {
      throw err('validation.invalid', `invalid knowledge relationType: ${relationType}`);
    }
    const bucket = this._bySource.get(sourceId);
    const key = `${relationType}::${targetId}`;
    if (bucket && !bucket.has(key) && bucket.size >= this.maxRelationsPerTech) {
      throw err('limit.exceeded', `maxRelationsPerTech reached for ${sourceId}`);
    }
    const rel = {
      sourceId,
      targetId,
      relationType,
      reason: String(reason || `linked via ${relationType}`).slice(0, 240),
      metadata: metadata && typeof metadata === 'object' ? { ...metadata } : {},
      recordedAt: options.nowIso || new Date().toISOString(),
    };
    this._put(rel);
    if (options.autoSave !== false) this.save();
    return rel;
  }

  getRelated(sourceId, relationType = null) {
    this._ensureLoaded();
    const bucket = this._bySource.get(String(sourceId || ''));
    if (!bucket) return [];
    const out = [];
    for (const rel of bucket.values()) {
      if (relationType && rel.relationType !== relationType) continue;
      out.push(rel);
    }
    return out;
  }

  stats() {
    this._ensureLoaded();
    let total = 0;
    for (const m of this._bySource.values()) total += m.size;
    return { sources: this._bySource.size, totalRelations: total, corruptedSkipped: this._corruptedCount };
  }
}

module.exports = {
  KNOWLEDGE_RELATION_TYPES,
  KnowledgeRelations,
};

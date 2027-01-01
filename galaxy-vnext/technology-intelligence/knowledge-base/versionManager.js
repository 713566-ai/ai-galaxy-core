'use strict';

const fs = require('fs');
const path = require('path');
const { err } = require('../../kernel/errors');

function parseSemver(ver) {
  const clean = String(ver || '').trim().replace(/^v/i, '');
  const m = clean.match(/^(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?/);
  if (!m) return null;
  return {
    major: Number(m[1]),
    minor: Number(m[2]),
    patch: Number(m[3]),
    prerelease: m[4] || '',
  };
}

function compareVersionStrings(a, b) {
  const sa = parseSemver(a);
  const sb = parseSemver(b);
  if (sa && sb) {
    if (sa.major !== sb.major) return sa.major > sb.major ? 1 : -1;
    if (sa.minor !== sb.minor) return sa.minor > sb.minor ? 1 : -1;
    if (sa.patch !== sb.patch) return sa.patch > sb.patch ? 1 : -1;
    if (sa.prerelease === sb.prerelease) return 0;
    if (!sa.prerelease) return 1;
    if (!sb.prerelease) return -1;
    return sa.prerelease.localeCompare(sb.prerelease);
  }
  return String(a || '').localeCompare(String(b || ''));
}

class VersionManager {
  constructor(storePath, maxVersionsPerTech = 50) {
    this.storePath = storePath;
    this.maxVersionsPerTech = Math.max(5, Number(maxVersionsPerTech) || 50);
    this._byTech = new Map(); // techId -> { techId, versions: [...], deprecated, discontinued, ownerHistory: [...] }
    this._loaded = false;
    this._corruptedCount = 0;
  }

  _ensureLoaded() {
    if (!this._loaded) this.load();
  }

  load() {
    this._byTech.clear();
    this._corruptedCount = 0;
    if (!fs.existsSync(this.storePath)) {
      this._loaded = true;
      return { loaded: 0, corrupted: 0 };
    }
    try {
      const parsed = JSON.parse(fs.readFileSync(this.storePath, 'utf8'));
      const list = parsed && Array.isArray(parsed.entries) ? parsed.entries : [];
      if (!parsed || !Array.isArray(parsed.entries)) this._corruptedCount += 1;
      for (const entry of list) {
        if (!entry || typeof entry.techId !== 'string' || !Array.isArray(entry.versions)) {
          this._corruptedCount += 1;
          continue;
        }
        this._byTech.set(entry.techId, entry);
      }
    } catch (_) {
      this._corruptedCount += 1;
    }
    this._loaded = true;
    return { loaded: this._byTech.size, corrupted: this._corruptedCount };
  }

  save() {
    this._ensureLoaded();
    fs.mkdirSync(path.dirname(this.storePath), { recursive: true });
    const payload = JSON.stringify({
      version: 1,
      updatedAt: new Date().toISOString(),
      entries: Array.from(this._byTech.values()).sort((a, b) => a.techId.localeCompare(b.techId)),
    }, null, 2);
    const tmp = `${this.storePath}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, payload, 'utf8');
    fs.renameSync(tmp, this.storePath);
  }

  recordVersion(techId, info = {}, options = {}) {
    this._ensureLoaded();
    if (!techId || typeof techId !== 'string') throw err('validation.invalid', 'techId is required');
    const nowIso = options.nowIso || new Date(options.nowMs || Date.now()).toISOString();
    const versionTag = String(info.version || 'unknown').trim() || 'unknown';
    const owner = String(info.owner || 'unknown').trim() || 'unknown';
    const source = String(info.source || 'unknown').trim() || 'unknown';

    let bucket = this._byTech.get(techId);
    if (!bucket) {
      bucket = {
        techId,
        versions: [],
        deprecated: Boolean(info.deprecated),
        discontinued: Boolean(info.discontinued),
        currentOwner: owner,
        ownerHistory: owner !== 'unknown' ? [{ owner, at: nowIso, source }] : [],
      };
      this._byTech.set(techId, bucket);
    }

    let ownerChanged = false;
    if (owner !== 'unknown' && bucket.currentOwner !== 'unknown' && bucket.currentOwner !== owner) {
      ownerChanged = true;
      bucket.ownerHistory.push({ from: bucket.currentOwner, owner, at: nowIso, source });
      bucket.currentOwner = owner;
    } else if (bucket.currentOwner === 'unknown' && owner !== 'unknown') {
      bucket.currentOwner = owner;
      bucket.ownerHistory.push({ owner, at: nowIso, source });
    }

    if (info.deprecated !== undefined) bucket.deprecated = Boolean(info.deprecated);
    if (info.discontinued !== undefined) bucket.discontinued = Boolean(info.discontinued);

    const prev = bucket.versions.length > 0 ? bucket.versions[bucket.versions.length - 1] : null;
    const metadata = info.metadata && typeof info.metadata === 'object' ? { ...info.metadata } : {};
    const metadataChanges = [];
    if (prev) {
      const keys = new Set([...Object.keys(prev.metadata || {}), ...Object.keys(metadata)]);
      for (const k of keys) {
        if (JSON.stringify((prev.metadata || {})[k]) !== JSON.stringify(metadata[k])) {
          metadataChanges.push(k);
        }
      }
    }

    // Never overwrite previous versions; append new version or metadata observation
    const alreadyRecorded = bucket.versions.some(v => v.version === versionTag);
    const isNewVersion = !alreadyRecorded && versionTag !== 'unknown';
    if (!alreadyRecorded || metadataChanges.length > 0 || ownerChanged) {
      bucket.versions.push({
        version: versionTag,
        recordedAt: nowIso,
        source,
        owner,
        deprecated: Boolean(info.deprecated),
        discontinued: Boolean(info.discontinued),
        metadata,
        metadataChanges,
      });
      if (bucket.versions.length > this.maxVersionsPerTech) {
        bucket.versions = bucket.versions.slice(-this.maxVersionsPerTech);
      }
    }

    if (options.autoSave !== false) this.save();

    return {
      techId,
      version: versionTag,
      isNewVersion,
      ownerChanged,
      deprecated: bucket.deprecated,
      discontinued: bucket.discontinued,
      totalVersions: bucket.versions.length,
    };
  }

  getVersionHistory(techId) {
    this._ensureLoaded();
    const bucket = this._byTech.get(String(techId || ''));
    if (!bucket) return { techId, versions: [], deprecated: false, discontinued: false, ownerHistory: [] };
    return {
      techId: bucket.techId,
      versions: [...bucket.versions],
      deprecated: bucket.deprecated,
      discontinued: bucket.discontinued,
      currentOwner: bucket.currentOwner,
      ownerHistory: [...bucket.ownerHistory],
    };
  }

  getLatestVersion(techId) {
    this._ensureLoaded();
    const bucket = this._byTech.get(String(techId || ''));
    if (!bucket || bucket.versions.length === 0) return null;
    return bucket.versions[bucket.versions.length - 1];
  }

  compareVersions(techId, versionA, versionB) {
    this._ensureLoaded();
    const cmp = compareVersionStrings(versionA, versionB);
    const bucket = this._byTech.get(String(techId || ''));
    const recA = bucket ? bucket.versions.find(v => v.version === versionA) : null;
    const recB = bucket ? bucket.versions.find(v => v.version === versionB) : null;
    const changedMetadataKeys = [];
    if (recA && recB) {
      const keys = new Set([...Object.keys(recA.metadata || {}), ...Object.keys(recB.metadata || {})]);
      for (const k of keys) {
        if (JSON.stringify((recA.metadata || {})[k]) !== JSON.stringify((recB.metadata || {})[k])) {
          changedMetadataKeys.push(k);
        }
      }
    }
    return {
      techId,
      versionA,
      versionB,
      comparison: cmp,
      relation: cmp > 0 ? 'newer' : (cmp < 0 ? 'older' : 'equal'),
      changedMetadataKeys,
    };
  }

  isDeprecated(techId) {
    this._ensureLoaded();
    const bucket = this._byTech.get(String(techId || ''));
    return Boolean(bucket && (bucket.deprecated || bucket.discontinued));
  }

  listDeprecated() {
    this._ensureLoaded();
    const out = [];
    for (const bucket of this._byTech.values()) {
      if (bucket.deprecated || bucket.discontinued) {
        out.push({
          techId: bucket.techId,
          deprecated: bucket.deprecated,
          discontinued: bucket.discontinued,
          latestVersion: bucket.versions.length ? bucket.versions[bucket.versions.length - 1].version : 'unknown',
        });
      }
    }
    return out;
  }

  stats() {
    this._ensureLoaded();
    return {
      trackedTechnologies: this._byTech.size,
      corruptedSkipped: this._corruptedCount,
    };
  }
}

module.exports = {
  VersionManager,
  compareVersionStrings,
};

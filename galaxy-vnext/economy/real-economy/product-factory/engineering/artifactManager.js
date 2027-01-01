'use strict';

const crypto = require('crypto');
const { err } = require('../../../../kernel/errors');
const { ARTIFACT_TYPES } = require('../contracts/artifactSchema');

function sha256(buf) {
  return crypto.createHash('sha256').update(buf).digest('hex');
}

class ArtifactManager {
  constructor({ config, store, workspaceGuard }) {
    this.config = config;
    this.store = store;
    this.workspaceGuard = workspaceGuard;
  }

  writeArtifact(productId, relPath, type, content, options = {}) {
    if (!ARTIFACT_TYPES.includes(type)) {
      throw err('validation.invalid', `invalid artifact type: ${type}`);
    }
    const existingForProduct = this.store.listArtifacts(productId);
    const alreadyExists = existingForProduct.some(a => a.path === relPath);
    if (!alreadyExists && existingForProduct.length >= this.config.maxArtifactsPerProduct) {
      throw err('limit.exceeded', `maxArtifactsPerProduct (${this.config.maxArtifactsPerProduct}) exceeded`);
    }

    const written = this.workspaceGuard.writeSafeFile(productId, relPath, content);
    const buf = Buffer.isBuffer(content) ? content : Buffer.from(String(content), 'utf8');
    const hash = sha256(buf);
    const version = options.version || '0.1.0';
    const artifactId = `art_${productId}_${sha256(`${productId}:${written.relPath}`).slice(0, 10)}`;

    const artifact = {
      artifactId,
      productId,
      path: written.relPath,
      type,
      version,
      hash,
      size: written.size,
      createdAt: options.nowIso || new Date().toISOString(),
      verificationStatus: options.verificationStatus || 'verified',
    };

    this.store.upsertArtifact(artifact);
    return artifact;
  }

  getProductArtifacts(productId) {
    return this.store.listArtifacts(productId);
  }

  verifyProductArtifacts(productId) {
    const artifacts = this.store.listArtifacts(productId);
    if (artifacts.length === 0) {
      return { ok: false, checked: 0, failures: ['no_artifacts_registered'] };
    }
    const failures = [];
    for (const art of artifacts) {
      let file;
      try {
        file = this.workspaceGuard.readSafeFile(productId, art.path);
      } catch (e) {
        failures.push(`read_error:${art.path}:${e.message}`);
        continue;
      }
      if (!file) {
        failures.push(`missing_file:${art.path}`);
        continue;
      }
      const actualHash = sha256(Buffer.from(file.content, 'utf8'));
      if (actualHash !== art.hash) {
        failures.push(`hash_mismatch:${art.path}`);
      }
    }
    return {
      ok: failures.length === 0,
      checked: artifacts.length,
      failures,
    };
  }
}

module.exports = { ArtifactManager };

'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const MAX_GENERATIONS = 2048;

function canonical(value) { return JSON.stringify(value); }
function digest(value) { return crypto.createHash('sha256').update(value).digest('hex'); }
function clone(value) { return JSON.parse(JSON.stringify(value)); }

function createProviderAdapterRegistry(filePath, options = {}) {
  if (typeof filePath !== 'string' || !path.isAbsolute(filePath)) {
    throw new TypeError('provider adapter registry path must be absolute');
  }
  const fsApi = options.fs || fs;
  const target = path.resolve(filePath);
  let revision = 0;
  let generations = [];
  try {
    const saved = JSON.parse(fsApi.readFileSync(target, 'utf8'));
    const { checksum, ...body } = saved || {};
    if (!saved || saved.version !== 1 || !Number.isSafeInteger(saved.revision) ||
        !Array.isArray(saved.generations) || saved.generations.length > MAX_GENERATIONS ||
        checksum !== digest(canonical(body))) {
      throw new Error('provider adapter registry is corrupt');
    }
    revision = saved.revision;
    generations = saved.generations;
  } catch (error) {
    if (!error || error.code !== 'ENOENT') throw error;
  }

  function persist(next, nextRevision) {
    const body = { version: 1, revision: nextRevision, generations: next };
    const record = { ...body, checksum: digest(canonical(body)) };
    const directory = path.dirname(target);
    fsApi.mkdirSync(directory, { recursive: true, mode: 0o700 });
    const temporary = `${target}.${process.pid}.${crypto.randomBytes(8).toString('hex')}.tmp`;
    let fd;
    try {
      fd = fsApi.openSync(temporary, 'wx', 0o600);
      fsApi.writeFileSync(fd, canonical(record));
      fsApi.fsyncSync(fd);
      fsApi.closeSync(fd);
      fd = undefined;
      fsApi.renameSync(temporary, target);
      const dirFd = fsApi.openSync(directory, 'r');
      try { fsApi.fsyncSync(dirFd); } finally { fsApi.closeSync(dirFd); }
    } catch (error) {
      if (fd !== undefined) try { fsApi.closeSync(fd); } catch (_) {}
      try { fsApi.unlinkSync(temporary); } catch (_) {}
      throw error;
    }
  }
  function update(mutator) {
    const next = clone(generations);
    const value = mutator(next);
    persist(next, revision + 1);
    generations = next;
    revision += 1;
    return clone(value);
  }
  function find(generationId, items = generations) {
    const item = items.find((entry) => entry.generationId === generationId);
    if (!item) throw Object.assign(new Error('provider adapter generation not found'), {
      code: 'provider.adapter_generation_not_found',
    });
    return item;
  }

  return Object.freeze({
    stage(record) {
      if (!record || typeof record !== 'object' || Array.isArray(record) ||
          typeof record.generationId !== 'string' || !/^pag_[0-9a-f-]{36}$/.test(record.generationId) ||
          typeof record.providerId !== 'string' || typeof record.sourcePath !== 'string' ||
          !path.isAbsolute(record.sourcePath) || typeof record.sourceSha256 !== 'string' ||
          !/^[a-f0-9]{64}$/.test(record.sourceSha256)) {
        throw new TypeError('provider adapter generation record is invalid');
      }
      const source = fsApi.readFileSync(record.sourcePath);
      if (digest(source) !== record.sourceSha256) {
        throw Object.assign(new Error('generated adapter source digest mismatch'), {
          code: 'provider.adapter_source_digest_mismatch',
        });
      }
      return update((items) => {
        if (items.some((item) => item.generationId === record.generationId)) {
          throw Object.assign(new Error('provider adapter generation already exists'), {
            code: 'provider.adapter_generation_duplicate',
          });
        }
        if (items.length >= MAX_GENERATIONS) throw new RangeError('provider adapter registry is full');
        const entry = {
          ...record,
          state: 'GENERATED',
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
          validationHistory: [],
          activationHistory: [],
        };
        items.push(entry);
        return entry;
      });
    },
    recordValidation(generationId, validation) {
      if (!validation || typeof validation !== 'object' || Array.isArray(validation)) {
        throw new TypeError('adapter validation evidence is invalid');
      }
      return update((items) => {
        const entry = find(generationId, items);
        if (entry.state === 'ACTIVE') {
          throw new Error('active adapter generation is immutable; create an update generation');
        }
        const evidence = {
          at: new Date().toISOString(),
          sourceSha256: entry.sourceSha256,
          syntaxPassed: validation.syntaxPassed === true,
          contractMethodsPresent: validation.contractMethodsPresent === true,
          contractTestsPassed: validation.contractTestsPassed === true,
          isolatedRuntimeVerified: validation.isolatedRuntimeVerified === true,
          compatibilityVerified: validation.compatibilityVerified === true,
          code: typeof validation.code === 'string' ? validation.code.slice(0, 128) : 'unknown',
          evidenceRef: typeof validation.evidenceRef === 'string' ? validation.evidenceRef.slice(0, 256) : null,
        };
        entry.validationHistory.push(evidence);
        entry.state = evidence.syntaxPassed && evidence.contractMethodsPresent &&
          evidence.contractTestsPassed && evidence.isolatedRuntimeVerified &&
          evidence.compatibilityVerified ? 'VALIDATED' : 'REJECTED';
        entry.updatedAt = evidence.at;
        return entry;
      });
    },
    activate(generationId, evidence = {}) {
      return update((items) => {
        const entry = find(generationId, items);
        const latest = entry.validationHistory.at(-1);
        if (entry.state !== 'VALIDATED' || !latest ||
            latest.sourceSha256 !== entry.sourceSha256 ||
            latest.contractTestsPassed !== true ||
            latest.isolatedRuntimeVerified !== true ||
            latest.compatibilityVerified !== true ||
            evidence.sourceSha256 !== entry.sourceSha256 ||
            typeof evidence.runtimeEvidenceRef !== 'string' ||
            !/^node-permission-contract:[a-f0-9]{16}$/.test(evidence.runtimeEvidenceRef) ||
            evidence.runtimeEvidenceRef !== latest.evidenceRef) {
          throw Object.assign(new Error('activation requires digest-bound isolated contract and compatibility evidence'), {
            code: 'provider.adapter_activation_evidence_required',
          });
        }
        for (const prior of items) {
          if (prior.providerId === entry.providerId && prior.state === 'ACTIVE') {
            prior.state = 'SUPERSEDED';
            prior.updatedAt = new Date().toISOString();
          }
        }
        entry.state = 'ACTIVE';
        entry.updatedAt = new Date().toISOString();
        entry.activationHistory.push({
          at: entry.updatedAt,
          sourceSha256: entry.sourceSha256,
          runtimeEvidenceRef: evidence.runtimeEvidenceRef,
        });
        return entry;
      });
    },
    rollback(generationId, evidence = {}) {
      return update((items) => {
        const current = find(generationId, items);
        if (current.state !== 'ACTIVE' || typeof evidence.reason !== 'string' ||
            !evidence.reason.trim() || typeof evidence.runtimeEvidenceRef !== 'string' ||
            !evidence.runtimeEvidenceRef.trim()) {
          throw Object.assign(new Error('rollback requires an active generation and runtime evidence'), {
            code: 'provider.adapter_rollback_evidence_required',
          });
        }
        current.state = 'ROLLED_BACK';
        current.updatedAt = new Date().toISOString();
        current.activationHistory.push({
          at: current.updatedAt,
          action: 'rollback',
          reason: evidence.reason.slice(0, 512),
          runtimeEvidenceRef: evidence.runtimeEvidenceRef,
        });
        const previous = items.filter((item) => item.providerId === current.providerId &&
          item.state === 'SUPERSEDED').sort((a, b) =>
          Date.parse(b.updatedAt) - Date.parse(a.updatedAt))[0];
        if (previous) {
          previous.state = 'ACTIVE';
          previous.updatedAt = current.updatedAt;
        }
        return { rolledBack: current, restored: previous || null };
      });
    },
    get(generationId) { return clone(find(generationId)); },
    active(providerId) {
      const item = generations.find((entry) => entry.providerId === providerId && entry.state === 'ACTIVE');
      return item ? clone(item) : null;
    },
    list(options = {}) {
      const selected = options.providerId
        ? generations.filter((entry) => entry.providerId === options.providerId) : generations;
      return clone(selected);
    },
    status() { return Object.freeze({ revision, generationCount: generations.length }); },
  });
}

module.exports = { createProviderAdapterRegistry, MAX_GENERATIONS };

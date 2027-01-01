'use strict';

const { hashObject, deepClone } = require('./canonical');
const { computeDomainStateHash, computeStorageMetaHash, computeCommitHash } = require('../domain/worldState');
const { err } = require('./errors');

function validateJournal(journal) {
  if (!journal || journal.schemaVersion !== 1) throw err('recovery.journal_corrupt', 'invalid journal schema');
  const copy = { ...journal, checksumSha256: null };
  const expected = hashObject(copy);
  if (journal.checksumSha256 !== expected) throw err('recovery.journal_corrupt', 'checksum mismatch');
  if (!journal.txId || !journal.kind) throw err('recovery.journal_corrupt', 'missing fields');
  if (!Array.isArray(journal.events)) throw err('recovery.journal_corrupt', 'events missing');
  if (!journal.nextState || !journal.nextStorageMeta) throw err('recovery.journal_corrupt', 'next state missing');
  for (const e of journal.events) validateEventShape(e);
  return true;
}

function eventIdentityHash(event) {
  const basis = { ...event };
  const claimed = basis.eventCanonicalHash;
  delete basis.eventCanonicalHash;
  return { claimed, actual: hashObject(basis) };
}

function validateEventShape(event) {
  const required = ['eventId', 'txId', 'seq', 'type', 'tick', 'simTimeMs', 'source', 'prevDomainStateHash', 'nextDomainStateHash'];
  for (const k of required) if (!(k in event)) throw err('recovery.eventlog_corrupt', `missing ${k}`);
  if (!Number.isInteger(event.seq) || event.seq <= 0) throw err('recovery.eventlog_corrupt', 'bad seq');
  const { claimed, actual } = eventIdentityHash(event);
  if (!claimed || claimed !== actual) throw err('recovery.eventlog_corrupt', 'event hash mismatch');
}

function validateEventWindow(events, baseSeq, lastCommittedEventSeq, expectedFinalHash) {
  if (lastCommittedEventSeq === 0) {
    if (events.length) throw err('recovery.eventlog_corrupt', 'unexpected events with zero seq');
    return;
  }
  const expectedCount = lastCommittedEventSeq - baseSeq + 1;
  if (events.length !== expectedCount) throw err('recovery.eventlog_corrupt', 'missing/gap in retained window');
  for (let i = 0; i < events.length; i++) {
    validateEventShape(events[i]);
    if (events[i].seq !== baseSeq + i) throw err('recovery.eventlog_corrupt', 'seq discontinuity');
    if (i > 0 && events[i].prevDomainStateHash !== events[i - 1].nextDomainStateHash) {
      throw err('recovery.eventlog_corrupt', 'domain hash chain broken');
    }
  }
  if (expectedFinalHash && events[events.length - 1].nextDomainStateHash !== expectedFinalHash) {
    throw err('recovery.eventlog_corrupt', 'final event hash does not match snapshot');
  }
}

function recover(persistence) {
  persistence.cleanupStaleTmpFiles();
  const snapshot = persistence.loadSnapshot();
  if (!snapshot) return { recovered: false, snapshot: null, journal: null, action: 'none' };

  const journal = persistence.loadJournal();
  const storageMeta = deepClone(snapshot.storageMeta);
  const domainState = deepClone(snapshot.domainState);
  const { events, truncatedTail } = persistence.loadEvents();

  // Validate snapshot hashes
  const domainStateHash = computeDomainStateHash(domainState);
  const storageMetaHash = computeStorageMetaHash(storageMeta);
  const commitHash = computeCommitHash(domainStateHash, storageMetaHash);
  if (snapshot.domainStateHash !== domainStateHash ||
      snapshot.storageMetaHash !== storageMetaHash ||
      snapshot.commitHash !== commitHash) {
    throw err('recovery.hash_mismatch', 'snapshot hash invalid');
  }

  if (journal) {
    validateJournal(journal);
    const matchesPrev = snapshot.domainStateHash === journal.prevDomainStateHash &&
      snapshot.storageMetaHash === journal.prevStorageMetaHash &&
      storageMeta.lastCommittedEventSeq === journal.prevLastCommittedEventSeq &&
      storageMeta.baseSeq === journal.prevBaseSeq;
    const matchesNext = snapshot.domainStateHash === journal.nextDomainStateHash &&
      snapshot.storageMetaHash === journal.nextStorageMetaHash &&
      storageMeta.lastCommittedEventSeq === journal.nextLastCommittedEventSeq &&
      storageMeta.baseSeq === journal.nextBaseSeq;

    if (matchesNext && matchesPrev && journal.kind === 'TX-ENQUEUE') {
      // Domain + storageMeta identical before/after enqueue; no event artifacts.
      const kept = events.filter(e => e.seq >= storageMeta.baseSeq && e.seq <= storageMeta.lastCommittedEventSeq);
      validateEventWindow(kept, storageMeta.baseSeq, storageMeta.lastCommittedEventSeq, domainStateHash);
      persistence.rewriteEvents(kept);
      persistence.clearJournal();
      return { recovered: true, action: 'journal-clear', snapshot: persistence.loadSnapshot() };
    }

    if (matchesNext) {
      // Roll-forward: merge event log with journal events (journal is the WAL source of truth),
      // and materialize the retained window declared by the committed snapshot.
      const bySeq = new Map();
      for (const e of events) {
        validateEventShape(e);
        bySeq.set(e.seq, e);
      }
      for (const e of journal.events) {
        validateEventShape(e);
        if (e.txId !== journal.txId) throw err('recovery.journal_corrupt', 'txId mismatch');
        const existing = bySeq.get(e.seq);
        if (existing) {
          if (existing.eventCanonicalHash !== e.eventCanonicalHash ||
              hashObject({ ...existing, eventCanonicalHash: null }) !== hashObject({ ...e, eventCanonicalHash: null })) {
            throw err('recovery.eventlog_corrupt', 'conflicting duplicate seq');
          }
        } else {
          bySeq.set(e.seq, e);
        }
      }
      let merged = Array.from(bySeq.values()).sort((a, b) => a.seq - b.seq);
      if (storageMeta.lastCommittedEventSeq === 0) merged = [];
      else merged = merged.filter(e => e.seq >= storageMeta.baseSeq && e.seq <= storageMeta.lastCommittedEventSeq);
      validateEventWindow(merged, storageMeta.baseSeq, storageMeta.lastCommittedEventSeq, domainStateHash);
      persistence.rewriteEvents(merged);
      persistence.clearJournal();
      return { recovered: true, action: 'roll-forward', snapshot: persistence.loadSnapshot() };
    }

    if (matchesPrev) {
      // Rollback: discard any event-log tail written by the uncommitted tx.
      let kept = events.filter(e => e.seq >= journal.prevBaseSeq && e.seq <= journal.prevLastCommittedEventSeq);
      validateEventWindow(kept, journal.prevBaseSeq, journal.prevLastCommittedEventSeq, domainStateHash);
      persistence.rewriteEvents(kept);
      persistence.clearJournal();
      return { recovered: true, action: 'rollback', snapshot: persistence.loadSnapshot() };
    }

    throw err('recovery.journal_snapshot_mismatch', 'journal hashes do not match snapshot');
  }

  // No journal: normalize log to retained window declared by snapshot.
  let kept = events.filter(e => e.seq >= storageMeta.baseSeq && e.seq <= storageMeta.lastCommittedEventSeq);
  validateEventWindow(kept, storageMeta.baseSeq, storageMeta.lastCommittedEventSeq, domainStateHash);
  const needsRewrite = truncatedTail || kept.length !== events.length;
  if (needsRewrite) persistence.rewriteEvents(kept);
  return { recovered: true, action: needsRewrite ? 'normalized' : 'clean', snapshot };
}

module.exports = { recover, validateJournal, eventIdentityHash, validateEventShape, validateEventWindow };

# Storage and Recovery

## Kernel

The kernel uses `Persistence` for atomic snapshots, transaction journal, JSONL
event log, recovery, integrity hashes, and bounded compaction. The kernel lock
is the single-writer fence for canonical WorldState.

## Civilization ingress

Each ingress stores a bounded JSON ledger with schema version and SHA-256
canonical checksum. Writes use the repository's `syncWriteAtomic` path:
write temporary file, `fsync`, rename, and best-effort directory `fsync`.
Invalid JSON, schema, or checksum fails closed. The data file is scoped below
the composition root's configured data directory.

An exclusive per-domain `*-ingress.lock` is created with `open(..., 'wx')` and
contains the owning PID, token, and resolved ledger path. A second live writer
is rejected. A lock owned by a dead PID can be reclaimed; malformed or
unverifiable lock metadata fails closed. The lock is released only after clean
ingress shutdown. A shutdown that reports pending work retains the fence.
Each writer also holds a unique persistent claim file in `ingress/` for its
entire lifetime. Recovery and writer admission coordinate through the
per-domain `*-ingress.recovery.gate`: writers check it before and after creating
their claim and before retaining the existing writer lock; recovery exclusively
creates the gate and refuses if any matching claim exists. A stale claim or gate
is deliberately fail-closed and is never cleared based on PID or confirmation.
If the process dies while initially writing lock metadata, its claim and partial
lock remain fail-closed; operator recovery must first establish full quiescence
and explicitly clear abandoned coordination files before removing that exact
ingress lock file.
The guarded recovery utility is
`node scripts/recover-ingress-lock.js --data-dir PATH --domain economic|technology --confirm-no-writer`.
The confirmation is an additional operator precondition, not the concurrency
fence. Recovery acquires the shared gate, refuses any matching writer claim,
then inspects and removes only the selected stale/malformed regular-file lock.
It refuses an existing gate, any claim, and valid lock metadata; a parseable
live PID is also refused. Do not use it while any Galaxy process may own the
store. Migration from an older/non-cooperating process requires explicit full
quiescence: the fence cannot automatically prove that an old writer is absent.
Abandoned gates/claims require explicit operator cleanup after quiescence; do
not use `--confirm-no-writer` alone as proof or as permission to clear them.

The ledger stores receipts, fingerprints, envelope, recipient IDs,
acknowledged recipient IDs, failures, source sequence checkpoints, and counters.
At restart, nonterminal states are recovered as pending delivery; processed and
rejected receipts remain terminal. The kernel's retained event log is used to
replay events after the ingress processed cursor.

`BackupManager` includes supported `ingress/*-ingress.json` ledgers in backup
manifests, records SHA-256 file hashes, verifies them, and restores ledgers by
atomic temporary copy/rename. Lock files are not backed up. Restore refuses a
target with an active or unverifiable kernel or ingress writer lock and removes
stale locks before restoring.

The backup manifest records the included Kernel snapshot's commit sequence and
each ledger's observed/processed cursor. Backup creation fails if an observed
ingress sequence is ahead of that snapshot. Ordinary `create()` copies files
sequentially, sets `pointInTimeCoordinated: false`, and requires replay
reconciliation even when a Kernel snapshot is present. It rereads the Kernel
commit sequence after copying and aborts if it changed; this detects some
Kernel-write races but does not coordinate ingress receipt transitions.

Before committing either ordinary or quiescent backups, `verifyBackup()` checks
manifest file sizes and SHA-256 digests, Kernel snapshot hashes, retained event
window continuity and final-state hash, unresolved journal state, and agreement
between the manifest sequence and snapshot/cursors. A malformed or mixed
Kernel set is rejected. This validates internal consistency of the copied set;
it does not prove the files came from one instant or make sequential copying
atomic.

An explicit offline/quiescent option is available as
`BackupManager.createQuiescent(label, { confirmAllWritersStopped: true })`.
It acquires the root-level `galaxy.backup.capture.lock` exclusively, checks for
both supported Kernel lock layouts and all ingress locks/claims, then uses the
same copy and validation path. Any extant lock or claim—including stale
coordination files—fails closed and is never cleared. The confirmation is an
operator assertion, not evidence that every writer has stopped. Cooperative
admission checks fence updated Kernel and ingress writers, but cannot prove
absence of legacy or non-cooperating processes. The quiescent manifest's
  `operator-attested-quiescent` mode and attestation record what was asserted,
  not a portable filesystem proof. Both ordinary and quiescent manifests keep
  `pointInTimeCoordinated: false` and require replay reconciliation. Capture
  and restore fences refuse overlap; restore also refuses any ingress writer
  claim without clearing it.

Restore of either uncoordinated mode refuses by default with
`backup.replay_reconciliation_required`. `allowReplayReconciliation: true` is an
explicit caller acknowledgement to restore into an offline target and then
perform Kernel recovery plus ingress replay/reconciliation. The option is not
evidence that reconciliation occurred, and successful file copying is not a
healthy-recovery result. Keep the target out of service until the full replay
has completed without a gap and the resulting cursors/state have been checked.

## Failure behavior

- Failure writing acceptance rolls the in-memory receipt and observed cursor
  back; acceptance is not reported.
- Failure writing a processing transition occurs before invoking the handler.
- Failure after a handler effect but before its durable acknowledgement is an
  ambiguous outcome; consumer idempotency is required.
- Invalid persisted ingress state does not get silently replaced with empty
  state.
- Kernel journal retention gaps are surfaced in the adapter replay result.
- Detected replay gaps or incomplete replay set Composition Root health to
  `replayRecoveryRequired` and record `civilization.replay_gap`; startup is not
  reported as healthy. The live ingress handoff is removed immediately and the
  retained suffix is not delivered after a known pre-window gap.
- A live or unverifiable ingress writer lock blocks restore.
- A live or unverifiable kernel writer lock blocks restore.

## Remaining recovery work

Full cross-domain point-in-time snapshots are not coordinated: separate ingress
ledgers can be captured at different event-loop instants. Gap recovery has a
fail-closed operator policy in `PHASE_7_3_R_ACCEPTANCE.md`, but no supported
automated reconstruction tool or independent validation exists. Legacy and
non-cooperating writer absence still requires actual offline quiescence. These
limits leave Phase 7.3-R NO-GO.

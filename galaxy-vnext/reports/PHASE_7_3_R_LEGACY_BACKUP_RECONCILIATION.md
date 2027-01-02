# Phase 7.3-R — Legacy backup consistency fail-closed correction

Backups whose manifests predate the ingress consistency decision contain no
proof that Kernel snapshots and subsystem ingress ledgers represent one
point-in-time set. Restore now treats a missing decision exactly like an
uncoordinated backup and requires the explicit
`allowReplayReconciliation: true` option. The regression verifies refusal
does not mutate the target and that an explicitly authorized restore reports
reconciliation as required. This does not claim that replay reconciliation has
been performed; it only makes the restore precondition explicit.

# DEV-008 R2.5-D — Preserve all feature contract reference classifications

**Status:** IMPLEMENTED_AND_CI_VERIFIED.

**Evidence:** GitHub Actions run `53291541522`, conclusion `success`, tested commit `59c1b4c1105dee8d6024dd4ca40af7ed22b5181c`.

The first regression run exposed a duplicate-line classification defect: grouped exact contract rows were compared only against each reference's first line, causing later rows in the same contract group to be falsely marked wrong-subsystem. The ingestor now compares against every `contractLines` entry.

ControlPlaneReconciler now preserves the four source-derived feature reference
classes from MasterSpec ingestion: exact feature-contract rows, grouped
references, contextual mentions and exact rows located under the wrong
subsystem. It retains the canonical Subsystem Specifications document digest
as the provenance root and normalizes line arrays to unique, sorted,
positive-safe-integer values.

The real-source regression verifies that classification line sets are
disjoint; every line contains the exact feature ID; mapped contract rows plus
wrong-subsystem rows account for all exact rows; each feature's mapping status
matches its retained evidence class; and source document digests match the
canonical import.

This remains discovery/reconciliation metadata. Grouped or contextual mentions
are not promoted to contracts, and no missing contract is invented. No
canonical document, lifecycle state or task admission/execution is modified.
CI verification is pending.

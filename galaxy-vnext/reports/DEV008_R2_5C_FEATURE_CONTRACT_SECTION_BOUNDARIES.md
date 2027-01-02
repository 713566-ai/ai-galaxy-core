# DEV-008 R2.5-C — Exact feature contract section boundaries

**Status:** implementation hardening in progress; CI previously exposed lost contract metadata.

The MasterSpec ingestor now identifies the exact DNC-01 level-three subsection
and its next level-two/three heading boundary. Cross-subsystem mapping applies
only to rows inside DNC-01. Feature contract references retain the exact
subsection heading and line, contract row lines, subsystem IDs and contract
kind.

The first CI attempt exposed an additional integration defect: the
ControlPlaneReconciler normalized specification references to document/line/
digest only, discarding the ingestor's contract heading, subsection boundary,
subsystem IDs and contract-line metadata. The reconciler now preserves these
typed fields through an allowlisted projection while validating line numbers
and cloning arrays.

The real-source regression checks source digests, section/subsection lines,
exact feature table rows, and correct DNC-01 versus NET-specific classification.
Synthetic fixture coverage inserts a NET-01 feature row into a temporary copy
of the canonical documents to prove it does not inherit DNC-01 mapping.

No canonical specification or registry is modified; no lifecycle state is
promoted, and no task is admitted or executed. CI verification remains pending.

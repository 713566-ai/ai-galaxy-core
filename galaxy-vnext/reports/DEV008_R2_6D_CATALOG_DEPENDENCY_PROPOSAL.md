# DEV-008 R2.6-D — Proposal-only normalized catalog dependency graph

**Status:** implementation and regression added; CI verification pending.

ControlPlaneReconciler now emits a deterministic, digest-bound
`catalogDependencyProposal` derived only from the canonical subsystem catalog's
Dependencies column. If subsystem A declares that it depends on B, the proposal
normalizes the relationship to prerequisite B → dependent A and retains the
catalog source document, line, column, digest and original declaration.

Negative constraints and unresolved catalog declarations are retained as
separate records. Every proposed edge is explicitly marked
`PROPOSAL_ONLY_NOT_PRESENT_IN_CANONICAL_GRAPH`; the object states that it does
not modify the canonical graph, promote lifecycle state, admit tasks or execute
work. It does not infer edges from the visual dependency diagram.

Regression verifies complete one-to-one coverage of all catalog dependency
IDs, normalized direction, source provenance, negative constraints, unresolved
declarations, deterministic digest and proposal-only authority boundaries.
The canonical DEPENDENCY_GRAPH.md remains unchanged and its visual topology
remains unresolved until an authoritative direction contract is approved.

# DEV-008 R2.6-B — Catalog-to-typed-graph dependency provenance

**Status:** IMPLEMENTED_AND_CI_VERIFIED.

**Evidence:** GitHub Actions [run 53293481694](https://github.com/713566-ai/ai-galaxy-core/actions/runs/53293481694), conclusion `success`, tested commit `2dfd9496539d04201c1647481ea546aad3badd05`.

ControlPlaneReconciler now retains both sides of each subsystem dependency
comparison at declaration level: positive catalog declarations, negative
catalog declarations, unresolved catalog text, the exact catalog Dependencies
column source line/digest, and the exact typed graph edge source references.
The reconciled graph/catalog ID sets remain separately visible as graph-only
and catalog-only differences.

Regression coverage checks every canonical subsystem's declaration arrays,
catalog column provenance, positive declaration membership, negative
declaration shape, unresolved-term visibility and typed graph source lines/
digests. GAL-NET's explicit no-Kernel declaration remains independently
asserted against the graph.

No canonical catalog or dependency graph is rewritten. Mismatches and
unresolved terms remain proposal-only reconciliation gaps; no lifecycle
promotion, task admission or execution occurs.

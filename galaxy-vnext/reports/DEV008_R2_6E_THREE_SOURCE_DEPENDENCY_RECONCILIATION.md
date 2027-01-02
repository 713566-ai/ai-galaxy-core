# DEV-008 R2.6-E — Three-source dependency reconciliation provenance

**Status:** IMPLEMENTED_AND_CI_VERIFIED.

**Evidence:** GitHub Actions [run 53294441134](https://github.com/713566-ai/ai-galaxy-core/actions/runs/53294441134), conclusion `success`, tested commit `c85856ae8515a55378f44dfaeaf6af87cef3c89a`.

The three-way reconciliation row now retains not only the normalized dependency
sets from the typed graph, subsystem catalog and roadmap workstream, but also
the raw roadmap dependency anchor, unknown identifier tokens, unresolved text,
catalog positive/negative/unresolved declarations, catalog Dependencies
column provenance, and typed graph edge source references.

This allows a mismatch to be traced to the exact source statement that caused
it. A missing workstream remains explicitly missing; an unresolved anchor is
not converted into an empty dependency list or a successful match.

Regression coverage checks all three source sets, source digests and lines,
roadmap raw-anchor preservation, unknown-token preservation, unresolved text,
and status consistency. Canonical documents remain read-only; no inferred
dependency is accepted or lifecycle state advanced.

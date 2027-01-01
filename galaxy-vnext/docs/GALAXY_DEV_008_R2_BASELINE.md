# GALAXY-DEV-008 R2 Baseline

## Capture

- Captured: 2026-12-30.
- Repository branch: `audit/android-safe`.
- Git working tree: `galaxy-vnext/` is reported as one untracked directory (`?? galaxy-vnext/`); no tracked-file baseline exists for comparing its contents to an R1 commit.
- Scope observation: the current directory contains the Phase 4/4.1 runtime and a broad engineering Control Plane including `masterSpecIngestor`, `roadmapEngine`, `persistentTaskLedger`, repository analysis, orchestration, APIs, and R1 tests. The current tree therefore cannot be assumed to match the earlier 107-test audit snapshot.
- No files outside `galaxy-vnext/` were changed during baseline capture.

## Canonical document versions and SHA-256

The ingestor reported version `1.2.0` for the master plan, directive, subsystem specification, subsystem catalog, feature registry, roadmap, milestone matrix, dependency graph, and interaction map.

| Document | SHA-256 |
| --- | --- |
| `docs/FEATURE_REGISTRY.md` | `b74aee0d3d76257b631b8cbff5b6c06cade0384a39c59c92a7bf23be3ff6c65d` |
| `docs/SUBSYSTEM_CATALOG.md` | `d1dcb6ae4852214b0517d1a4f4a05046ea384e4faf6331ad7ea549a4728cb7f3` |
| `docs/SUBSYSTEM_SPECIFICATIONS.md` | `bc31d741cdf1c1af71e028d5f5bad43086ebe846c90d1e7beed2ca7b70962ab5` |
| `docs/DEPENDENCY_GRAPH.md` | `b52b3cbd82c703cacdfa566c5719a1ff89edc34475cb9c2a968eb9b344c171fe` |
| `docs/DEVELOPMENT_ROADMAP.md` | `0484bd602ff7435a5eaddd050706a38c67bfde6f91896a971c11b7b9368f917e` |
| `docs/MILESTONE_AND_ACCEPTANCE_MATRIX.md` | `46dbdbba820a0b88b876dc926e66f229e04b9cd176d3f61b950e388d0f829be2` |
| `docs/GLOBAL_MASTER_PLAN.md` | `cabd4bbbbd97591501143e0ff8adb01f9d1ae17285503e4c231195ae451cdd63` |
| `docs/MASTER_DEVELOPMENT_DIRECTIVE.md` | `b638ed99c5a396ea2ff317c3352feaa653aca34134100d32233c1d8de8449075` |
| `docs/MASTER_PLAN_GLOSSARY.md` | `59a8013d2e27cfe59f9f6dbac154eeaf25f69462a9d0218648fde50ce2b2d18b` |
| `docs/MASTER_PLAN_CHANGE_POLICY.md` | `ff04c3c466a4a727826d0e6efcd46165c055b31a460dc281521ff1af20476b37` |
| `docs/PROJECT_TIMELINE.md` | `02b47516beb54e058ec37cacec7e7c0adf6c0fd72dab103032bc6e3e634992ae` |
| `docs/EVIDENCE_INVENTORY.md` | `2e04bcfbfefe85894f32ccfcfb4f9fb0a89715776c893fd110e226a7481cbe7d` |

## Current R1 implementation observations

- The dependency graph parser still infers edges from tree indentation and treats arrow lines as dependency edges (`agents/engineering/masterSpecIngestor.js`, `parseDependencyGraph`).
- Catalog dependencies are resolved using name aliases and normalized substring containment; negation is not evaluated.
- Feature traceability treats any exact ID occurrence (including range expansion) as a reference; resulting subsystem section references are attached from registry subsystem labels rather than feature-specific contracts.
- Acceptance records require a syntactically valid SHA-256 for `evidenceDigest`, but do not resolve or hash an evidence artifact, do not authenticate provenance/reviewer independence, and permit future timestamps. The existing R1 test supplies `'e'.repeat(64)` and a text provenance label.
- `refresh()` obtains previous project state before entering `writeProjectState`'s transaction; the commit guard checks canonical source snapshots but not the ledger revision/project-state digest captured during the build.
- `featureEvidence` bounds use `.length` on serialized strings in admission and record validation; project-state limits do use UTF-8 byte length.
- `milestoneAcceptanceEvidence.rawRecords` retains valid records only; rejected raw contents are reduced to `rejectedCount`.
- Canonical declarations currently show 63 import findings; 56 feature IDs lack an exact specification reference. `F-EXT-METRIC-001` is mentioned normatively but absent as a registry row. `NODE-CIV-01` lacks a required-evidence cell; matrix entries are missing for `GAL-CORE-02`, `AI-01`, and `PRODUCT-01`.
- `DEPENDENCY_GRAPH.md` has mixed semantic content: the main indented graph, an AGENT-FACTORY creation arrow, coordination/proposal statements, plus a separately directed external-economy chain. The catalog and graph currently mismatch and the current parser emits 32 edges; this count is not treated as semantically validated.
- Roadmap and subsystem specification text state DEV-008 is not integrated, while the ingestor and R1 integration tests exist. Implementation/test presence does not establish independent audit or acceptance.

## Baseline tests

Exact commands:

```sh
node tests/engineering-develop-008-r1.js
node tests/engineering-master-plan-integration.js
node tests/engineering-persistent-task-ledger.js
node tests/run-tests.js
```

Results:

- R1-focused test: PASS (the test currently includes the placeholder acceptance-evidence case described above).
- Master-plan integration test: PASS.
- Persistent task ledger test: PASS.
- Full suite: **118/121 passed, 3 failed**. All three baseline failures are backup restore tests rejecting a backup as not a proven point-in-time set:
  - `Backup/restore: consistent backup, verify, restore and restart` (`tests/phase3-runtime.js:253`)
  - `Backup atomicity: failed backup does not expose partial backup and keeps previous valid backup` (`tests/phase3-hardening.js:141`)
  - `Recovery hardening: corrupt/obsolete backup is rejected; valid backup restores after data corruption` (`tests/phase3-hardening.js:300`)
- These Phase 3 backup failures predate R2 changes and are outside the requested R2 implementation targets; they remain visible and must not be counted as passing.

## Baseline canonical blockers

At baseline import, the ingestor emitted 63 findings: one catalog/graph mismatch, a feature registry set mismatch, 56 missing exact feature specification references, missing `F-EXT-METRIC-001`, the incomplete `NODE-CIV-01` row, and missing matrix entries for `GAL-CORE-02`, `AI-01`, and `PRODUCT-01`. No findings are suppressed by this report.

## R1-to-current difference statement

The repository has no tracked R1 snapshot in the current Git metadata: `galaxy-vnext/` is untracked. The current tree includes more engineering modules/tests and canonical text than the historical 107-test report. The actual current full-suite count is 121, and the actual baseline is 118/121. Exact content-level changes since the R1 audit cannot be reconstructed from Git history in this checkout.


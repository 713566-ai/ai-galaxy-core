# GALAXY-DEV-008 R2.1 Baseline Supplement

**Capture:** 2026-12-30, current checkout, branch `audit/android-safe`.
**Scope:** continuation of R2; this supplement does not replace
`GALAXY_DEV_008_R2_BASELINE.md`.

## A. Actual repository state

- `git status --short --branch` reports:

  ```text
  ## audit/android-safe
  ?? galaxy-vnext/
  ```

- The complete `galaxy-vnext/` tree is untracked. Git cannot establish file-level
  R1/R2 provenance or provide a clean before/after diff. Previous R2 code hashes
  were recorded in its report; they do not prove authorship of all current files.
- The inspected tree had 479 files at inventory capture, including 28 Markdown
  documents under `docs/`, 39 engineering modules, and the Phase 4/4.1 runtime
  and test families. The R2.1 artifacts and test add files after that inventory.
- Preserved existing files, including Phase 4/4.1 and later work. No operation
  reset, cleaned, recreated, or replaced the project.
- Test transcripts were written to the environment-approved
  `/data/data/com.termux/files/usr/tmp/opencode/` directory outside the
  project. This is a literal scope deviation for generated session evidence;
  repository source/configuration edits remain within `galaxy-vnext/`.
- Changed paths during this R2.1 session are confined to `galaxy-vnext/`.
  `runtime/backupManager.js` was inspected and not changed. Its Phase 3 callers'
  tests were corrected to explicitly request the documented replay-reconciliation
  restore path.

## B. Canonical file hashes at R2.1 inspection

These six canonical inputs were unchanged at baseline inspection:

| File | SHA-256 at R2.1 inspection |
| --- | --- |
| `docs/DEPENDENCY_GRAPH.md` | `b52b3cbd82c703cacdfa566c5719a1ff89edc34475cb9c2a968eb9b344c171fe` |
| `docs/SUBSYSTEM_CATALOG.md` | `d1dcb6ae4852214b0517d1a4f4a05046ea384e4faf6331ad7ea549a4728cb7f3` |
| `docs/FEATURE_REGISTRY.md` | `b74aee0d3d76257b631b8cbff5b6c06cade0384a39c59c92a7bf23be3ff6c65d` |
| `docs/SUBSYSTEM_SPECIFICATIONS.md` | `bc31d741cdf1c1af71e028d5f5bad43086ebe846c90d1e7beed2ca7b70962ab5` |
| `docs/DEVELOPMENT_ROADMAP.md` | `0484bd602ff7435a5eaddd050706a38c67bfde6f91896a971c11b7b9368f917e` |
| `docs/MILESTONE_AND_ACCEPTANCE_MATRIX.md` | `46dbdbba820a0b88b876dc926e66f229e04b9cd176d3f61b950e388d0f829be2` |

Other canonical-source hashes remain in the original R2 baseline report. Three
canonical status statements were subsequently repaired during R2.1; their
original/result hashes and rationale are in the remediation supplement.

## C. Actual implementation state observed before R2.1 edits

- `masterSpecIngestor.js` still used indentation-derived tree edges, arrow
  extraction, alias matching and unrestricted normalized substring matching.
- `exactReferences()` treated mentions/ranges as feature traceability and
  attached subsystem-level sections irrespective of the exact contract location.
- `roadmapEngine.js` had the R2 artifact path/digest check and configurable
  authority callback. It did not reject future timestamps or duplicate record
  IDs, and retained unbounded raw rejected acceptance records in project state.
- `roadmapEngine.refresh()` captured revision separately from the previous
  project state (`snapshot()` followed by `getProjectState()`), leaving a
  read-pair consistency window. R2.1 changes `snapshot()` to return revision and
  project state from the same durable read.
- `persistentTaskLedger.js` used UTF-8 byte measurement for individual
  feature-evidence entries but still used `.length` for aggregate serialized
  evidence.
- Backup creation explicitly sets `pointInTimeCoordinated: false` and
  `replayReconciliationRequired: true`; restore rejects it unless the caller
  explicitly opts into the replay-reconciliation path. The three failing tests
  omitted that documented option.

## D. Baseline verification and provenance

The preserved session logs were inspected:

- `/data/data/com.termux/files/usr/tmp/opencode/r2-baseline-tests.log` reports
  **118/121**, with the three named Phase 3 failures below.
- `/data/data/com.termux/files/usr/tmp/opencode/r2-final-tests.log` from R2
  reports the same three names and error before R2.1 corrected test calls.

The R2 baseline provenance is therefore independently reproducible from the
available session log contents, but not from Git history: the repository tree
is untracked. The logs are external to the project and are not committed
evidence.

## E. Current canonical counts recalculated from source

- Registry feature rows: **73**.
- Exact feature contract mappings: **5** (the five individual DNC-01 `F-NODE`
  normative rows in `SUBSYSTEM_SPECIFICATIONS.md`).
- Grouped references: **2**.
- Contextual mentions: **7**.
- Missing exact specification: **59**.
- Total without an exact individual contract: **68**.
- Expected feature ID missing from registry: **`F-EXT-METRIC-001`**. No row was
  created.
- `F-CORE-001` remains `VERIFIED_BOUNDED`, but has neither an exact contract
  mapping nor feature-scoped verification evidence bound in the registry;
  import reports this as a blocker without changing lifecycle.
- Graph parser before R2.1 emitted 32 edges. The current typed-only parser emits
  **0** from the current untyped source; visual/prose declarations remain
  ambiguous instead of being promoted into edges.
- Catalog parser yields **16** explicit/exact-phrase declarations, **24**
  unresolved fragments, and **1** negative Kernel declaration for `GAL-NET`.
  Graph/catalog mismatches are not counted as contradictions where the graph
  declaration itself is ambiguous.
- Acceptance matrix remains incomplete for `NODE-CIV-01`, `GAL-CORE-02`,
  `AI-01`, and `PRODUCT-01`.

Full deterministic feature/dependency reconciliation output is in
`GALAXY_DEV_008_R2_1_CANONICAL_RECONCILIATION.md`.

## F. R2-to-R2.1 differences verified

1. The dependency parser now recognizes only typed `DEPENDS_ON` /
   `DEPENDENT_OF` declarations, normalizes to prerequisite → dependent, keeps
   source provenance and reports malformed/ambiguous lines. It detects
   self/two-node/multi-node directed cycles. Current canonical graph text has
   no typed edges, so this is fail-closed parsing, not completion of the
   architecture graph.
2. Catalog dependency parsing is kept separate from graph declarations. It
   matches explicit IDs/exact documented phrases, records negative declarations
   separately, and retains unresolved text. It no longer uses substring
   containment. Catalog-only declarations are visible but not asserted as
   graph contradictions when the graph source is ambiguous.
3. Exact feature traceability now requires an individual normative Markdown
   table row in the specification document and a section/owner match; grouped
   references and prose mentions are classified separately. The real source
   still lacks 59 exact contracts.
4. R2 acceptance artifact digest and configurable authority checks remain. R2.1
   adds future timestamp rejection, duplicate-ID conflict rejection and bounded
   rejected-record retention metadata. There is still no configured,
   independent trust authority in this repository.
5. Project-state and revision are now captured through a single ledger
   snapshot; stale commits remain rejected by revision CAS.
6. Individual and aggregate `featureEvidence` limits both use UTF-8 byte
   lengths, with ASCII/Cyrillic/emoji/mixed and exact/over-bound regression
   cases.
7. The three Phase 3 test failures were confirmed as explicit-option omissions,
   not a backup implementation regression. Test calls now opt into the
   documented recovery path; integrity checks remain unchanged.

## G. Known blockers

- Typed dependency declarations must be supplied or approved by canonical
  document authority. The existing graph cannot be translated without deciding
  which visual relationships are prerequisites versus ownership/creation/
  association.
- Catalog prose still has 24 unresolved fragments, including generic mentions
  that are not safe dependency evidence.
- 59 feature contracts are absent from the canonical specification source.
  The Control Plane cannot manufacture them. `F-EXT-METRIC-001` must remain
  missing until canonical registry authority supplies its row.
- `F-CORE-001` has a lifecycle/evidence inconsistency requiring feature-scoped
  authoritative verification evidence or an operator-approved canonical
  correction. No automatic downgrade occurred.
- Acceptance verifier callback has no configured trust registry, identity
  verification or auditable reviewer-independence mechanism. R2 acceptance
  records remain fail-closed.
- `NODE-CIV-01`, `GAL-CORE-02`, `AI-01`, and `PRODUCT-01` matrix omissions
  cannot be repaired without authoritative acceptance criteria.
- One standalone engineering suite (`engineering-runtime-checkpoint-recovery`)
  failed in the aggregate engineering script run with the worker uncertainty
  fence at `tests/engineering-runtime-checkpoint-recovery.js:76`. It is outside
  the R2.1 changed logic and was not modified. Historical baseline for that
  standalone script is not available.


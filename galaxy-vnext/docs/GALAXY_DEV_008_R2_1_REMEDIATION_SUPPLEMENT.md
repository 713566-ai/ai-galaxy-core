# GALAXY-DEV-008 R2.1 Remediation Supplement

**Disposition: PARTIALLY COMPLETE / BLOCKED.** This is corrective engineering
and audit evidence only, not an acceptance record. See the
`GALAXY_DEV_008_R2_1_BASELINE_SUPPLEMENT.md` for reconstructed starting state.

## A. Repository state and scope

- Branch: `audit/android-safe`.
- Git status: `?? galaxy-vnext/`; the complete directory is untracked. Git
  cannot reliably attribute existing files or separate inherited work from
  R1/R2/R2.1.
- The inspected project contained 479 files at baseline capture; R2.1 added
  reconciliation reports/test coverage and preserved the existing runtime and
  Phase 4/4.1 files.
- All repository source, test, package and documentation edits are inside
  `galaxy-vnext/`. Test transcripts were written to the environment-approved
  session directory `/data/data/com.termux/files/usr/tmp/opencode/`, outside
  the project; this is a literal scope deviation for generated session evidence
  and is disclosed rather than hidden. `runtime/backupManager.js` was inspected
  but not changed. No reset/clean/recreate or broad replacement was performed.
- The exact R2.1 edited-file inventory can be reproduced with `git status
  --short --untracked-files=all`; because the whole tree is untracked this is a
  directory inventory, not a reliable per-file change list.

## B. ID-P1…ID-P7 matrix

| ID | Original issue | R2.1 implementation / affected paths | Tests and result | Status |
| --- | --- | --- | --- | --- |
| ID-P1 | Indentation and arrows were inferred as dependencies; edge direction and ownership/creation semantics were conflated. | `agents/engineering/masterSpecIngestor.js`: only typed `DEPENDS_ON: dependent -> prerequisite` and `DEPENDENT_OF: prerequisite -> dependent` create normalized prerequisite → dependent edges. `OWNS`, `CREATES`, and `ASSOCIATED_WITH` are parsed but do not create edges. Untyped tree/arrows become explicit blocking ambiguity findings with original declaration and source line. Deterministic DFS cycle findings carry cycle paths and edge provenance. | `tests/engineering-dependency-traceability-r2-1.js`: direction, reverse declaration, non-dependency relationships, indentation, malformed/ambiguous lines, self/two/multi-node cycles, provenance and repeated deterministic parse all pass. | **PARTIALLY_FIXED** — parser semantics are fail-closed, but the canonical graph has no typed dependency declarations. Its intended edge set requires canonical authority/operator resolution. |
| ID-P2 | Catalog alias/substrings ignored negation and created/missed relationships; graph and catalog were conflated. | `masterSpecIngestor.js`: catalog parsed declarations, negative declarations and unresolved fragments are separate from graph declarations. Only explicit IDs/exact documented aliases are mapped; no substring inference. Comparisons expose graph-only/catalog-only per subsystem. A catalog-only result is not called a contradiction when the graph source is ambiguous. | Same R2.1 suite tests `GAL-NET` Kernel negation, providers vs AI-PROVIDER, product ambiguity, TI, shared identity/security, external economy vs ECON, FIN-PLATFORM vs PLATFORM, repeated and ambiguous fragments. | **PARTIALLY_FIXED** — current graph has no typed edges; 24 catalog fragments remain unresolved, and 16 catalog-only parsed declarations cannot be promoted to graph edges. |
| ID-P3 | Acceptance used digest-shaped strings and textual provenance; no real evidence artifact or verifier. | `agents/engineering/roadmapEngine.js`: bounded analyzer hashes bytes at `evidenceArtifactPath`; mismatches/missing files fail. An explicit authority callback is required but no trust authority is configured. Future timestamps, duplicate record IDs and conflicts fail closed. Sensitive-key records are rejected and only digest/size/field-path metadata is retained; oversized records are similarly bounded. | R1 regression verifies missing artifact, actual artifact digest mismatch, absent authority, future timestamp, duplicate conflict, oversized and sensitive record rejection. Targeted R1 suite passes. | **PARTIALLY_FIXED** — artifact integrity is checked, but reviewer identity/independence and a production trust authority are unavailable. |
| ID-P4 | Refresh built from ledger reads outside the write transaction; stale refresh could overwrite state. | `persistentTaskLedger.js` snapshots revision and project state together; `roadmapEngine.js` builds from that detached snapshot and commits with expected revision plus source snapshot guard. Stale revision conflict occurs inside transaction. | `tests/engineering-persistent-task-ledger.js` covers stale CAS, one-read snapshot state, idempotent state refresh and reopen/checksum behavior; R1 and integration suites pass. | **PARTIALLY_FIXED** — ledger revision CAS and atomic snapshot are covered. Broader interleaving of task transitions/refresh and concurrent process recovery is not fully proven by dedicated stress coverage. |
| ID-P5 | Any feature mention/range could satisfy traceability; wrong subsystem sections were accepted. | `masterSpecIngestor.js`: only individual normative Markdown contract rows count as exact; grouped references, context mentions, wrong section, ambiguous mapping and missing contract are distinct statuses. `roadmapEngine.js` refuses lifecycle evidence without exact feature-scoped traceability. Complete table is `GALAXY_DEV_008_R2_1_CANONICAL_RECONCILIATION.md`. | Unit cases cover contract row, prose, grouped range, absent row, exact DNC contracts, deterministic import, absent metric ID and F-CORE-001 evidence inconsistency. | **PARTIALLY_FIXED** — classifier is strict; 59 of 73 registry rows lack exact contract rows. No requirements were fabricated. |
| ID-P6 | Feature-evidence aggregate serialized bounds used JavaScript string character count. | `persistentTaskLedger.js`: individual and aggregate feature-evidence serialized bounds both use UTF-8 byte length. Project-state serialized bound already used bytes. | Ledger regression covers ASCII, Cyrillic, emoji, mixed text, exact 64 KiB entry, one byte over, exact 256 KiB aggregate and one byte over. | **FIXED** for declared feature-evidence/project-state bounds. |
| ID-P7 | Rejected acceptance records were dropped or only counted. | `roadmapEngine.js`: rejected records and issue codes remain in durable project state. Individual raw-record retention is capped at 64 KiB. Oversized/sensitive records retain original SHA-256, byte size, record ID, redacted field names and rejection reason, not their payload. Duplicate retention is not upgraded to valid. | R1 suite covers rejected record + reasons, oversized digest/size metadata, sensitive payload non-retention, duplicate conflict and subsequent refresh state. | **PARTIALLY_FIXED** — bounded retention is auditable; a separately configured count/age retention policy and broad restart matrix for all rejected-record classes remain unestablished. |

## C. Canonical reconciliation

Complete current dependency/catalog comparison and feature-by-feature table:
`GALAXY_DEV_008_R2_1_CANONICAL_RECONCILIATION.md`.

### Dependency and catalog results

- Normalized dependency direction: prerequisite → dependent.
- Current graph: 0 typed edges, 0 typed graph entries, 33 blocking graph
  findings (untyped visual/prose ambiguity and missing graph subsystem entries).
  Zero parsed edges is not an architectural assertion that no dependencies
  exist.
- Catalog: 16 exact/explicit declarations; one explicit negative Kernel
  declaration in the `GAL-NET` row; 24 unresolved fragments across catalog
  cells.
- Reconciliation: 19 subsystem comparison records; 16 have catalog-only
  declarations; 0 confirmed graph/catalog contradictions because no graph
  dependency declaration is explicit enough to compare. Mismatch findings are
  not used to mislabel parser uncertainty.
- The FIN-PLATFORM ↔ GALAXY-ECON-EXT visual cycle is not emitted. There are no
  typed canonical edges establishing that cycle. This does not establish that
  the relationship is absent.

### Feature results

- 73 feature rows read from the actual current registry.
- 5 `EXACT_FEATURE_CONTRACT` (the individual F-NODE-001…005 DNC-01 normative
  rows).
- 2 `GROUPED_REFERENCE`; 7 `CONTEXTUAL_MENTION`; 59
  `MISSING_SPECIFICATION`; total with no exact individual contract: 68.
- `F-EXT-METRIC-001`: still absent as a feature-registry row. No row or mapping
  was added.
- `F-CORE-001`: still `VERIFIED_BOUNDED`; exact feature contract and bound
  feature-scoped verification evidence remain absent. The importer emits
  `feature.lifecycle_evidence_unbound.f-core-001`; lifecycle was not changed.
- All existing `CANONICAL_FILES` documents were searched for individual
  normative feature table rows. Only the five DNC feature-contract rows in
  `SUBSYSTEM_SPECIFICATIONS.md` qualify; registry rows are not counted as their
  own specification evidence.

### Acceptance matrix and status

- `NODE-CIV-01` still lacks required-evidence content.
- `GAL-CORE-02`, `AI-01`, and `PRODUCT-01` remain absent from the acceptance
  matrix. Their criteria cannot be safely inferred from roadmap text.
- Roadmap, matrix and subsystem specification stale statements were corrected
  to say Control Plane implementation exists but DEV-008 is not accepted and
  traceability/dependency blockers remain. This distinguishes implementation
  from review/acceptance; it does not accept a milestone.

### Canonical document hashes and changes

| File | Original SHA-256 | Result SHA-256 | Change / authority |
| --- | --- | --- | --- |
| `docs/DEVELOPMENT_ROADMAP.md` | `0484bd602ff7435a5eaddd050706a38c67bfde6f91896a971c11b7b9368f917e` | `3e5dcd95f5e8f251095e637c37d187bb5665ae0159d62bee1325ee39f4285f5d` | DEV-008 row corrected: source/tests exist; independently accepted status remains open. This is confirmed by ingestor and regression files. |
| `docs/MILESTONE_AND_ACCEPTANCE_MATRIX.md` | `46dbdbba820a0b88b876dc926e66f229e04b9cd176d3f61b950e388d0f829be2` | `d7ff629506431a3bbeec6ae7015d3485e9e552bc8670f9a5c566bf471026095a` | DEV-008 row corrected to implementation-present/not-accepted and calls out canonical blockers. No acceptance criteria/status promotion added. |
| `docs/SUBSYSTEM_SPECIFICATIONS.md` | `bc31d741cdf1c1af71e028d5f5bad43086ebe846c90d1e7beed2ca7b70962ab5` | `1fb56e5539b646d7993f36e17c6edcdf73e5d8f60c1da3ebc806e3824404ae91` | SELF-DEV gaps paragraph now accurately says the document set is ingested, while dependency/feature traceability and DEV-008 acceptance remain open. |
| `docs/DEPENDENCY_GRAPH.md` | `b52b3cbd82c703cacdfa566c5719a1ff89edc34475cb9c2a968eb9b344c171fe` | unchanged | No architecture decisions were made. Existing graph declarations remain explicitly unresolved. |
| `docs/SUBSYSTEM_CATALOG.md` | `d1dcb6ae4852214b0517d1a4f4a05046ea384e4faf6331ad7ea549a4728cb7f3` | unchanged | No dependency was invented or deleted. |
| `docs/FEATURE_REGISTRY.md` | `b74aee0d3d76257b631b8cbff5b6c06cade0384a39c59c92a7bf23be3ff6c65d` | unchanged | No registry row or lifecycle state fabricated/changed. |

## D. Phase 3 backup/restore failure investigation

| Test | Recorded failure | Root cause and evidence | Baseline / R2 relation | Disposition |
| --- | --- | --- | --- | --- |
| `Backup/restore: consistent backup, verify, restore and restart` (`tests/phase3-runtime.js:233`, old restore call at line 253) | `backup.replay_reconciliation_required`: “backup is not a proven point-in-time set; explicit replay reconciliation is required before restore”. | `runtime/backupManager.js` backup manifest explicitly sets `pointInTimeCoordinated: false` and `replayReconciliationRequired: true` (around lines 501–510); restore rejects unless `allowReplayReconciliation === true` (around 690–699). Test validated integrity and restart but called restore without opting into the documented recovery path. | Exact name/error appears in preserved R2 baseline log and R2 run log. No R2/R2.1 implementation change touched `backupManager.js`. Deterministic in current rerun. | Test call now explicitly passes `{ allowReplayReconciliation: true }`; full recovery/restart assertions still run. |
| `Backup atomicity: failed backup does not expose partial backup and keeps previous valid backup` (`tests/phase3-hardening.js:111`, old restore at line 141) | Same replay-reconciliation error. | Atomicity assertions already passed; restore of retained known-good backup omitted the explicit option required for a non-point-in-time-coordinated set. | Present in both R2 baseline and R2 logs; no backup implementation edit. | Test call explicitly opts in; data hash after restart remains asserted. |
| `Recovery hardening: corrupt/obsolete backup is rejected; valid backup restores after data corruption` (`tests/phase3-hardening.js:271`, old valid restore at line 300) | Same replay-reconciliation error after invalid backup rejection passed. | Obsolete/corrupt rejection is separate and remains tested. The valid uncoordinated backup restore path omitted `allowReplayReconciliation`. | Present in both R2 baseline and R2 logs; no backup implementation edit. | Valid restore call explicitly opts in; startup recovery report and world-state hash remain asserted. |

The baseline log and R2 final log both show **118/121** with the same three test
names, so baseline provenance is supported by the available session logs, but
not by Git history. The revised tests do not bypass integrity validation or
remove tests. They explicitly choose the existing replay-reconciliation restore
path; the broad current suite then reports **121/121**.

## E. Verification and reproducibility

From `galaxy-vnext/`:

```sh
node tests/engineering-dependency-traceability-r2-1.js
node tests/engineering-develop-008-r1.js
node tests/engineering-master-plan-integration.js
node tests/engineering-persistent-task-ledger.js
node tests/phase3-runtime.js
node tests/phase3-hardening.js
npm run test:engineering-r2-1
node tests/run-tests.js
```

Current observed results:

- R2.1 dependency/catalog/traceability focused test: PASS.
- R1 acceptance/lifecycle/evidence suite: PASS.
- Master-plan integration suite: PASS.
- Persistent task ledger suite: PASS.
- Phase 3 suites are registered through the broad runner; all three prior
  failure names pass in the current broad run.
- Broad `node tests/run-tests.js`: **121/121 passed**.
- Separate `node -c` checks passed for all modified JavaScript files, including
  ingestor, roadmap engine, persistent ledger, new R2.1 test, R1/integration/
  ledger tests and Phase 3 tests.
- A separate loop ran 31 `tests/engineering-*.js` scripts: **30 passed, 1
  failed**. `engineering-runtime-checkpoint-recovery.js` failed at line 76 with
  `worker uncertainty fence blocks execution; manual recovery required`.
  This suite is not part of `tests/run-tests.js`; its baseline was not captured.
  No test was skipped or weakened.
- Repeated canonical ingestion returned identical `specVersion`; graph unit
  parsing deep-equals across repeated calls. Existing roadmap regression checks
  repeated refresh/history determinism; exact R2.1 feature output is generated
  deterministically in the reconciliation file.

## F. Remaining blockers

| Blocker | Location | Required resolution | Prevents DEV-008 acceptance? |
| --- | --- | --- | --- |
| `R2.1-DEP-GRAMMAR-001` | `docs/DEPENDENCY_GRAPH.md`, whole-ecosystem graph and external-economy edge section | Canonical authority/operator must classify each visual/prose relation as dependency, ownership, creation or association and supply typed direction; no inferred edges are safe. | Yes. |
| `R2.1-CATALOG-001` | `docs/SUBSYSTEM_CATALOG.md`, Dependencies column | Resolve 24 fragments and approve exact dependency declarations; generic mentions cannot be promoted. | Yes. |
| `R2.1-FEATURE-001` | `docs/SUBSYSTEM_SPECIFICATIONS.md` vs registry | Canonical feature-specific contracts/mappings for 59 rows are missing; operator/spec authority must provide or explicitly defer them. | Yes. |
| `R2.1-FEATURE-EXT-METRIC` | `docs/FEATURE_REGISTRY.md` prose vs table | Canonical owner decides whether/how to add the missing stable registry row; R2.1 must not create it. | Yes. |
| `R2.1-FEATURE-CORE-001` | `FEATURE_REGISTRY.md` F-CORE-001 row and implementation evidence | Provide exact feature contract and bound, authoritative feature-scoped verification evidence, or operator-approved lifecycle correction. No automatic status change. | Yes. |
| `R2.1-ACCEPTANCE-AUTHORITY` | `roadmapEngine.js` verifier option and absent trust configuration | Establish a governed reviewer identity/authority registry and independence evidence mechanism. Callback presence alone is not production trust. | Yes. |
| `R2.1-MATRIX-001` | `MILESTONE_AND_ACCEPTANCE_MATRIX.md` NODE-CIV-01, GAL-CORE-02, AI-01, PRODUCT-01 | Canonical authority supplies required evidence/acceptance rows; no guessed criteria. | Yes. |
| `R2.1-ENGINEERING-RECOVERY-001` | `tests/engineering-runtime-checkpoint-recovery.js:76` | Investigate worker uncertainty fence/test setup separately; R2.1 did not alter it. Baseline provenance is unavailable. | It blocks claiming all engineering suites green; DEV-008 acceptance remains blocked independently. |
| `R2.1-P7-RETENTION-POLICY` | `roadmapEngine.js` rejected acceptance evidence | Establish explicit retention count/age policy and a full restart/recovery matrix. Current individual record bound and secret redaction are implemented. | Audit completeness remains open. |

## G. Safety confirmation

- No repository source/configuration files outside `galaxy-vnext/` were
  modified. Session test logs were written outside the project under the
  approved temporary directory, so claiming that no filesystem files outside
  the project were written would be inaccurate.
- Legacy components were not edited or executed.
- Phase 7.3-R source/status was not modified; its status remains NO-GO.
- DEV-009 and DEV-010 were not started.
- Autonomous development/deployment was not enabled.
- No DEV-007/DEV-008 acceptance records were created. The pre-existing test
  fixtures only exercise rejection/fail-closed behavior; no accepted record is
  generated or persisted.
- No milestone was changed to ACCEPTED.
- No commit or push was made.


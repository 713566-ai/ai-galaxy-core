# GALAXY-DEV-008 R2/R2.1 Audit Evidence Index

**Disposition:** PARTIALLY COMPLETE / BLOCKED. This index is not a milestone
acceptance record.

## Reports and canonical reconciliation

1. `GALAXY_DEV_008_R2_BASELINE.md` — original R2 baseline; preserved.
2. `GALAXY_DEV_008_R2_REMEDIATION_REPORT.md` — R2 changes and R2.1 summary.
3. `GALAXY_DEV_008_R2_1_BASELINE_SUPPLEMENT.md` — actual R2.1 state, hashes,
   prior logs, counts and baseline limitations.
4. `GALAXY_DEV_008_R2_1_REMEDIATION_SUPPLEMENT.md` — ID-P1…ID-P7 matrix,
   canonical changes, Phase 3 investigation, commands, blockers and safety.
5. `GALAXY_DEV_008_R2_1_CANONICAL_RECONCILIATION.md` — complete 19-subsystem
   dependency/catalog comparison and all 73 feature rows with mapping status,
   lifecycle, source provenance and unresolved reason.

## Relevant implementation and tests

| Area | Source | Regression |
| --- | --- | --- |
| Typed dependency grammar, cycles, catalog parsing, exact feature traceability | `agents/engineering/masterSpecIngestor.js` | `tests/engineering-dependency-traceability-r2-1.js`, `tests/engineering-master-plan-integration.js` |
| Acceptance artifact digest, authority callback, duplicate/future/sensitive/oversized evidence and retention | `agents/engineering/roadmapEngine.js` | `tests/engineering-develop-008-r1.js` |
| Revision-CAS, atomic snapshot, UTF-8 entry/aggregate size bounds | `agents/engineering/persistentTaskLedger.js` | `tests/engineering-persistent-task-ledger.js` |
| Backup manifest and restore reconciliation gate (inspected, unchanged) | `runtime/backupManager.js` | `tests/phase3-runtime.js`, `tests/phase3-hardening.js`; both are registered by `tests/run-tests.js` |
| DEV-008 status wording | `docs/DEVELOPMENT_ROADMAP.md`, `docs/MILESTONE_AND_ACCEPTANCE_MATRIX.md`, `docs/SUBSYSTEM_SPECIFICATIONS.md` | canonical import/integration and feature traceability suite |

## Reproducible commands

From `galaxy-vnext/`:

```sh
node tests/engineering-dependency-traceability-r2-1.js
node tests/engineering-develop-008-r1.js
node tests/engineering-master-plan-integration.js
node tests/engineering-persistent-task-ledger.js
npm run test:engineering-r2-1
node -e "Promise.all([require('./tests/phase3-runtime').phase3RuntimeTests(), require('./tests/phase3-hardening').phase3HardeningTests()]).then((sets) => { const results = sets.flat(); const failed = results.filter((item) => !item.ok); console.log(JSON.stringify({total: results.length, passed: results.length - failed.length, failed: failed.map((item) => item.name)})); if (failed.length) process.exitCode = 1; })"
node tests/run-tests.js
node -c agents/engineering/masterSpecIngestor.js
node -c agents/engineering/roadmapEngine.js
node -c agents/engineering/persistentTaskLedger.js
```

The broad runner contains 121 tests, including Phase 3 and Phase 4/4.1. The
standalone engineering scripts are separate from it; the broad suite passing
does not erase the separately observed engineering checkpoint recovery failure.

## Baseline and final evidence

- Preserved R2 baseline session log:
  `/data/data/com.termux/files/usr/tmp/opencode/r2-baseline-tests.log`
  — **118/121**, with exactly the three Phase 3 backup restore failures listed
  in the supplement.
- R2 final session log:
  `/data/data/com.termux/files/usr/tmp/opencode/r2-final-tests.log`
  — **118/121**, same three failures before R2.1 test-call correction.
- R2.1 final broad log:
  `/data/data/com.termux/files/usr/tmp/opencode/r2-1-final-tests.log`
  — **121/121**.
- R2.1 direct Phase 3 suites:
  `/data/data/com.termux/files/usr/tmp/opencode/r2-1-phase3.log`
  — **19/19**.
- R2.1 engineering-script aggregate:
  `/data/data/com.termux/files/usr/tmp/opencode/r2-1-engineering.log`
  — **30/31**; the checkpoint recovery failure is documented, not suppressed.
- Those logs are session evidence outside the project tree. Git cannot provide
  content provenance because `galaxy-vnext/` remains untracked.

## Current hashes for audit material and implementation

Recompute at handoff with:

```sh
sha256sum docs/GALAXY_DEV_008_R2_BASELINE.md \
  docs/GALAXY_DEV_008_R2_REMEDIATION_REPORT.md \
  docs/GALAXY_DEV_008_R2_1_BASELINE_SUPPLEMENT.md \
  docs/GALAXY_DEV_008_R2_1_REMEDIATION_SUPPLEMENT.md \
  docs/GALAXY_DEV_008_R2_1_CANONICAL_RECONCILIATION.md \
  agents/engineering/masterSpecIngestor.js \
  agents/engineering/roadmapEngine.js \
  agents/engineering/persistentTaskLedger.js \
  tests/engineering-dependency-traceability-r2-1.js
```

Canonical originals/results and exact section descriptions are in
`GALAXY_DEV_008_R2_1_REMEDIATION_SUPPLEMENT.md`.

## Safety and blockers

No DEV-007/008 acceptance record was generated; no milestone is accepted.
Phase 7.3-R remains NO-GO. DEV-009/010 and autonomous development/deployment
were not started or enabled. No legacy component was run. No commit/push was
made. Required operator/canonical-authority decisions are listed in the R2.1
supplement; they prevent DEV-008 acceptance.


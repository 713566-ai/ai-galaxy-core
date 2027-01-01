# GALAXY-DEV-008 R2 Remediation Report

**Disposition: PARTIALLY COMPLETE / BLOCKED — not an acceptance record.**

R2 was treated as corrective engineering only. It does not authorize autonomous
development, deployment, downstream DEV-009/010 work, Phase 7.3-R, or milestone
acceptance. No commit or push was made.

## Changes made

| Area | Change | Regression evidence |
| --- | --- | --- |
| Acceptance evidence | A 64-hex digest alone no longer constitutes evidence: an `evidenceArtifactPath` must resolve through the bounded repository analyzer and its actual SHA-256 must match. Acceptance also requires an explicitly configured `verifyAcceptanceAuthority(record) === true`; absent/unavailable authority fails closed. | Updated R1 regression asserts that its former placeholder digest and prose provenance are rejected, the prerequisite remains unmet, and the rejected record retains issue codes. |
| Rejected acceptance retention | Project state now retains the raw records, with validation issue codes, for rejected records as well as valid ones. | R1 acceptance regression exercises a rejected forged record and preserved reason. |
| Refresh transaction | Project-state refresh captures the ledger revision and passes it as the expected revision to the durable write. A stale revision raises `ledger.revision_conflict` inside the transaction instead of committing a state built from stale ledger data. | Persistent-ledger regression forces a revision race and confirms conflict. |
| UTF-8 limits | `featureEvidence` entry and aggregate bounds use `Buffer.byteLength(..., 'utf8')`, not JavaScript UTF-16 string length. | Persistent-ledger regression uses a multibyte string that is below the old character-count bound but above the byte bound. |

The prior R1 test’s synthetic acceptance was intentionally changed to fail
closed. No DEV-007 or DEV-008 acceptance record was created.

## Unresolved blockers

1. **Dependency grammar and canonical declarations:** the graph parser still
   accepts indentation-derived edges, while graph text mixes ownership,
   coordination, and proposal statements with actual prerequisites. Catalog
   dependency cells contain prose aliases and broad wording. There is no
   source-backed, unambiguous edge set from which to safely replace those
   declarations. Graph/catalog mismatch remains a blocker; no feature or
   dependency mappings were invented.
2. **Feature traceability:** feature-reference extraction still treats exact
   mentions/ranges as traceability evidence and feature-level specification
   anchors remain absent for many registry rows. A correct semantic source
   mapping cannot be derived by converting mentions into normative mappings.
   `F-EXT-METRIC-001` remains expected by code and mentioned in prose but absent
   from the registry. No registry row was fabricated.
3. **Canonical matrix/catalog omissions:** the baseline import reported the
   missing feature specification references, `NODE-CIV-01` evidence-cell
   issue, and missing `GAL-CORE-02`, `AI-01`, and `PRODUCT-01` matrix entries.
   Their intended acceptance criteria are not established by the available
   authoritative text, so they remain blockers rather than guessed repairs.
4. **Acceptance trust configuration:** code now requires a verifier callback,
   but the repository has no configured trust authority/identity registry for
   milestone acceptance. Thus existing records without that independently
   governed verifier remain rejected. This change is a fail-closed control,
   not proof of reviewer identity or independence.
5. **Scope of regression runner:** the broad `tests/run-tests.js` runner does
   not include the standalone engineering suites. Those were run explicitly;
   a unified test-runner change was not made.

These open items mean the identified ID-P1…ID-P7 and canonical-document work is
not fully resolved. In particular, do not interpret these code changes or
passing targeted tests as audit approval.

## Verification

Commands run from `galaxy-vnext/`:

```sh
node tests/engineering-develop-008-r1.js
node tests/engineering-master-plan-integration.js
node tests/engineering-persistent-task-ledger.js
node -c agents/engineering/roadmapEngine.js
node -c agents/engineering/persistentTaskLedger.js
node tests/run-tests.js
```

- The three targeted suites passed after the changes.
- Both changed implementation files passed Node syntax checks.
- Full suite: **118/121 passed, 3 failed**. The failures reproduce the baseline
  backup/restore failures in Phase 3:
  - consistent backup/restore/restart;
  - failed-backup atomicity;
  - corrupt/obsolete backup rejection and valid restore.
- Each fails with `backup is not a proven point-in-time set; explicit replay
  reconciliation is required before restore`. The failures remain visible and
  are not represented as R2 regressions or passes.

See `GALAXY_DEV_008_R2_BASELINE.md` for the baseline evidence, existing
canonical findings, test snapshot, and the limitation that `galaxy-vnext/` is
untracked in this checkout. Current change hashes are available from:

```sh
sha256sum agents/engineering/roadmapEngine.js \
  agents/engineering/persistentTaskLedger.js \
  tests/engineering-develop-008-r1.js \
  tests/engineering-persistent-task-ledger.js
```

## Audit handoff

Independent audit should review the four changed files and both R2 reports,
inspect the exact failed Phase 3 backup tests, and decide the unresolved
canonical mappings and trust authority without treating this report as
acceptance. Current Git metadata still reports only `?? galaxy-vnext/`; it
cannot distinguish inherited local work from R2 changes.

## R2.1 continuation

R2.1 continued rather than replacing R2. It replaced heuristic tree/substring
interpretation with explicit dependency declarations and exact-contract
traceability classification, added bounded acceptance-record retention and
further verification. The current result is documented in
`GALAXY_DEV_008_R2_1_REMEDIATION_SUPPLEMENT.md` and
`GALAXY_DEV_008_R2_AUDIT_EVIDENCE_INDEX.md`.

The final R2.1 suite run reports **121/121**. This is the current broad
`tests/run-tests.js` suite, not the separately executed engineering scripts.
Those engineering scripts reported **30/31** passing; the sole failure is
`engineering-runtime-checkpoint-recovery.js` at line 76 with the existing
worker-uncertainty fence. It is not represented as a broad-suite pass.

R2.1 canonical status corrections are limited to the DEV-008 row in
`DEVELOPMENT_ROADMAP.md`, the DEV-008 row in
`MILESTONE_AND_ACCEPTANCE_MATRIX.md`, and the SELF-DEV gaps paragraph in
`SUBSYSTEM_SPECIFICATIONS.md`. They distinguish source/test presence from
independent review and acceptance. No dependency or feature contract was added
to canonical documents; those items remain blocked.

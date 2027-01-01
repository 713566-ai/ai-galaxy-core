# Global Master Plan Change Policy

**Policy ID:** `GALAXY-GMP-CHANGE` **1.0.0**  
**Applies to:** Global Master Plan, Master Development Directive, subsystem
specifications, feature/dependency/roadmap registries and acceptance criteria.

## Authority

`GLOBAL_MASTER_PLAN.md` states immutable mission objective and architecture
invariants. A generated roadmap, Control Plane record, agent proposal, model
output, historical source, local test or subsystem cannot silently supersede it.
Canonical version changes require an authorized governance decision recorded in
the change history. This policy does not identify or fabricate legal owners or
approvers; those identities must be established in the relevant governance
process.

## Change classes

- **Editorial:** spelling, formatting, link repairs with no normative meaning
  change. Preserve semantic diff review and update version patch.
- **Clarification:** resolves ambiguity without changing intent; requires
  affected-owner review and explicit traceability note.
- **Additive:** new requirement/domain/interface; assign stable ID, dependencies,
  owner, acceptance evidence, security/privacy/legal impacts and migration.
- **Behavioral/architectural:** changes interfaces, state ownership, autonomy,
  policy or sequencing; requires full impact analysis, security and subsystem
  owner review, compatibility plan and independent acceptance.
- **Protected:** immutable objective, Kernel sole WorldState ownership, Galaxy
  Network independence, legal/financial authority boundary, separate DEV-008/
  009/010 milestones, privacy/security invariant, or evidence definitions.
  Cannot be changed through routine self-development. Requires explicit
  authorized governance amendment, rationale and new major version; legal/
  safety safeguards cannot be removed merely to enable autonomy.

## Required change lifecycle

1. Create proposal ID, author, rationale and exact affected requirement IDs.
2. Attach current source/evidence digests and distinguish facts, inference,
   historical claims and proposal.
3. Analyze dependencies, interfaces, data owners, threat/privacy/license,
   jurisdiction, financial exposure, resource cost and failure modes.
4. Define compatibility/migration, testing, rollout, recovery and rollback.
5. Obtain subsystem-owner and independent reviews appropriate to risk; obtain
   required human/legal/financial/security authorization.
6. Update documents and registries atomically as a coherent version set; validate
   links, IDs, dependency cycles and evidence states.
7. Publish version, effective date, change record, superseded text and digest.
8. Monitor adoption; preserve previous version and rollback path.

## Versioning

- MAJOR: immutable objective, domain boundary, ownership or normative contract
  change.
- MINOR: compatible requirement/capability/milestone addition.
- PATCH: editorial/clarifying correction with no contract change.
- Requirement IDs are permanent and never reused. Removed items become
  `DEPRECATED` with successor/migration reference.
- Historical facts are never overwritten; corrections append evidence and
  rationale.
- Version numbers identify specifications, not implementation state or
  authorization.

## Prohibited shortcuts

No self-approved or model-only change; no deriving approval from a passing test;
no status promotion based on filenames; no hidden change to task scope/permissions;
no deleting unresolved findings; no replacing source evidence with generated
summary; no silent acceptance-criteria weakening; no treating a financial/model
quota or provider account as an authorization grant.

## Audit record

Every accepted change stores proposal/review/approval identities, exact prior and
new document digests, requirement mapping, decision and timestamp, migration,
verification results, residual risks, effective scope and rollback status.
Until a trusted persistent audit integration exists, a Markdown entry is a
recorded statement—not cryptographic proof of identity or signature.

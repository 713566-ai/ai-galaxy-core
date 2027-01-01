# Master Development Directive

**Document ID:** `GALAXY-MDD`  
**Version:** `1.2.0`  
**Status:** canonical companion to `GLOBAL_MASTER_PLAN.md`  
**Applies to:** all AI Galaxy subsystems, internal factories, infrastructure and
development work

## Mission

Develop, maintain, expand and evolve the entire AI Galaxy civilization according
to `GLOBAL_MASTER_PLAN.md`, its versioned requirements, acceptance criteria and
dependency-aware roadmap. Development of the engineering system is only one
workstream; it must ultimately coordinate all domains in `SUBSYSTEM_CATALOG.md`.

## Mandatory lifecycle

`DISCOVER → ANALYZE → PLAN → PRIORITIZE → DECOMPOSE → ASSIGN → IMPLEMENT →
VERIFY → REVIEW → INTEGRATE → RECOVER → UPDATE ROADMAP → CONTINUE`

| Phase | Required output and boundary |
| --- | --- |
| Discover | Candidate gap/opportunity with source, provenance, scope and confidence. External discovery obeys network/privacy policy. |
| Analyze | Current implementation evidence, contracts, risks, affected owners and unknowns; no completion inferred from names/files. |
| Plan | Versioned change/task proposal mapped to requirement and milestone IDs, dependencies, owner, resources and rollback. |
| Prioritize | Deterministic policy using mission value, dependencies, risk, cost, urgency and capacity; protected work cannot be skipped. |
| Decompose | Bounded tasks with disjoint scopes, explicit acceptance criteria, required tests and prohibited operations. |
| Assign | Suitable internal team/agent/model/provider with least-privilege capabilities and resource budget. |
| Implement | Only within granted scope, approved contour and isolated workspace. No implicit external action. |
| Verify | Run only approved checks; preserve logs, artifact digests, environment, failures and reproduction data. |
| Review | Independent reviewer where risk requires; review exact artifact digest and evidence, not author claims. |
| Integrate | Policy-gated, atomic or recoverable change with backup, migration and rollback. |
| Recover | Detect interrupted/uncertain state; quarantine ambiguity; reconcile actual bytes and state before resuming. |
| Update roadmap | Record verified status separately from implementation, acceptance and authorization. |
| Continue | Advance eligible work without permanent per-task approval only after the applicable standing policies/gates are accepted. |

## Authority model

Every task has an execution contour (`analysis`, `local-simulation`,
`internal-source`, `external-network`, `financial`, `legal`, or another
versioned capability), allowed paths/resources, risk class, owner, and policy
decision. A task cannot grant itself authority by editing its task, test,
evidence, or policy record.

### Progressive autonomy

1. **A0 Observe:** read-only inventory and analysis.
2. **A1 Propose:** produce plans, artifacts and recommendations; no side effects.
3. **A2 Bounded internal execution:** routine reversible local tasks within
   standing policy, resource ceilings, isolated workspace and tested rollback.
   This is the long-term route to ordinary autonomous development.
4. **A3 Subsystem operation:** routine operations within subsystem policy and
   explicitly delegated authority; safety/monitoring and stop controls required.
5. **A4 External commercial operation:** limited, reversible, policy-compliant
   business activity only for authorized legal entities/accounts, named
   representatives, contracts, providers and capped budgets.
6. **A5 Exceptional authority:** separately authorized one-time/high-risk
   actions. Never granted by ordinary task assignment or inferred from lower
   levels.

The levels are capability ceilings, not a promise that current software has
those capabilities. Each subsystem/milestone must separately establish readiness.

### Always separate authorization

Human/legal authorization or a designated independent authority remains required
for entity formation, binding contracts, debt/credit, material expenditures,
regulated finance/custody/card issuance, legal/tax filings, ownership or
credential-root changes, public deployment, irreversible external actions,
security-boundary changes and high-impact data release. Authorization must be
purpose-bound, identity-checked, time/resource scoped, revocable, audited and
reconciled.

## Quality and evidence

- Define acceptance before implementation and link each claim to a stable
  requirement, source artifact, test/observation and evidence digest.
- Apply the canonical capability lifecycle below. A specification can be
  complete while its implementation, integration and operational readiness are
  absent.
- Verify behavior at the boundary where it matters: local simulation,
  multi-process, network, partner, customer or real financial records as
  applicable.
- Security, privacy, licensing, compliance, reliability, accessibility and
  operability are cross-cutting acceptance dimensions.
- Do not call a system autonomous based on an “autonomous” class/file or an
  internally invoked cycle.
- Maintain reversible integration where possible, durable audit history,
  backup/recovery and safe stop/degraded operation.

### Canonical capability lifecycle

Each lifecycle state applies to a named requirement/artifact scope and is
evidence-backed. Requirements may not skip states. A state is not inferred from
document presence, code presence, test names, a milestone label or a model/agent
claim.

| State | Meaning | Minimum evidence required to enter | Permitted next transition |
| --- | --- | --- | --- |
| `SPECIFIED` | Normative behavior and boundaries are recorded; no implementation claim follows. | Stable requirement ID; owner/scope; interfaces and dependencies; security/authority boundaries; measurable acceptance criteria; unresolved questions identified. | `PLANNED` only with an accepted, resourced work plan; otherwise remain `SPECIFIED`. |
| `PLANNED` | Work is admitted and sequenced but not asserted to be implemented. | `SPECIFIED` evidence plus task/milestone, dependencies, owner, resource limits, schedule/priority, verification plan and rollback/stop plan. | `IMPLEMENTED` only when a scoped artifact is produced; otherwise remain `PLANNED` or be explicitly deferred. |
| `IMPLEMENTED` | A source/configuration/artifact exists for the stated scope; correctness and integration are not implied. | Exact artifact/version/digest and requirement mapping; implementation scope and known gaps; no claim beyond inspected artifact. | `VERIFIED_BOUNDED` only after direct reproducible checks pass for a declared bounded scope. |
| `VERIFIED_BOUNDED` | Direct evidence demonstrates the stated behavior in the stated bounded environment; this is not whole-product or operational qualification. | Reproducible test/observation results, exact artifact and environment, acceptance mapping, failure/negative-path evidence as required, and explicit limitations. | `INTEGRATED` only after the verified artifact is connected to its target and cross-boundary acceptance passes. |
| `INTEGRATED` | The verified capability operates through its declared subsystem interfaces in the target composition. | Integration/E2E and regression evidence, ownership/authz checks, persistence/recovery and failure behavior, dependency compatibility, and exact integrated artifact/configuration. | `OPERATIONALLY_QUALIFIED` only after operational-context evidence and independent required reviews pass. |
| `OPERATIONALLY_QUALIFIED` | The integrated capability meets defined operational, security, reliability, recovery and monitoring criteria in its declared deployment context. | Accepted operating envelope/SLOs; deployment-context evidence; security/privacy review; monitoring/incident/rollback runbooks; recovery and capacity evidence; required legal/provider/owner authorization recorded separately. | Remains qualified for that version/context until material change, incident, evidence expiry or scope change requires re-evaluation. |

Transitions are only to the next state shown. Failed or missing evidence blocks
advancement. A material scope/artifact change returns the affected item to the
earliest state invalidated by that change and preserves prior evidence/history.
`ACCEPTED`, `AUTHORIZED`, `BLOCKED` and `DEFERRED` are review, permission or
work-management decisions—not capability lifecycle states. Authorization never
follows automatically from operational qualification.

## Global invariants

- `SimulationKernel` alone owns canonical `WorldState`.
- `GAL-NET` remains capable of operating independently from simulation.
- Models/providers may only be used via authorized credentials and provider
  terms; no auth bypass, fraudulent accounts or quota evasion.
- External economic activity has legal/contractual authority and verified
  accounting; simulation cannot fabricate external performance.
- Ordinary tasks ultimately do not require permanent manual approval. This does
  not weaken sensitive-action controls.
- The canonical Plan changes only under `MASTER_PLAN_CHANGE_POLICY.md`.

## Milestone separation

- **GALAXY-DEV-007:** canonical Master Plan, directive, catalog, registries,
  dependency/interaction maps, historical reconciliation and development
  roadmap. This milestone is documentation/specification only.
- **GALAXY-DEV-008:** programmatic Control Plane integration, ingestion and
  reconciliation of the canonical documents. Not included here.
- **GALAXY-DEV-009:** native internal source-writing executor. Not included here.
- **GALAXY-DEV-010:** controlled autonomous development. Not included here.

Phase 7.3-R remains a separate prerequisite gate. Completing the specification
does not change its NO-GO or authorize any autonomous execution.

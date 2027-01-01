# AI Galaxy Global Dependency Graph

**Graph version:** 1.2.0  
**Authority:** `GLOBAL_MASTER_PLAN.md`; detailed contracts:
`SUBSYSTEM_SPECIFICATIONS.md`  
**Status note:** dependency is not implementation evidence. The historical
task/assignment ledger below the prior graph has been retired as a live source;
task status remains in `IMPLEMENTATION_STATUS.md` and the durable task ledger.

## Ownership and event foundation

```text
SHARED-INFRA policy / schema / key-management service / resource infrastructure
  └─ GAL-NET is authoritative owner of Galaxy Network node identity records
     and identity lifecycle; key service stores/manages material by authorization
                   │
SimulationKernel ──┴── sole owner of canonical WorldState
  ├── authorized commands → commit/WAL/snapshot/event log
  ├── deterministic time + RNG + replay + recovery
  └── verified committed events → adapter → event bus → subsystem ingress
                                                ├─ Agent Civilization
                                                ├─ Economic Civilization
                                                ├─ Technology Intelligence
                                                └─ other explicitly contracted consumers
```

Consumers own their domain state, deduplicate by stable event identity and use
authorized Kernel commands for canonical-world mutation. Root composes services;
it does not own WorldState. Delivery is at-least-once unless a specific
transaction contract proves otherwise.

## Whole-ecosystem dependency graph

```text
SHARED-INFRA (identity, policy, security, data/event, resources, ops)
  ├── GAL-CORE (SimulationKernel, deterministic world/time/commands/recovery)
  │    ├── UNIVERSE (worlds, physical/ecological/civilization simulation)
  │    ├── AGENT-CIV (agents, orgs, governance/social/economic interactions)
  │    └── ECON (internal/simulated stages 6.0–6.9)
  ├── GAL-NET (independent P2P/mesh + VPN + onion; no GAL-CORE dependency)
  │    ├── SWARM (distributed membership/task/knowledge coordination)
  │    ├── PLATFORM (network-enabled clients/APIs only after policy)
  │    └── HUMAN-AI (optional secure collaboration and communities)
  ├── AI-PROVIDER (authorized models, credentials, routing and quotas)
  │    ├── AI-INTEL (reasoning, memory, learning)
  │    ├── AGENT-FACTORY (generate/train/evaluate/evolve agents)
  │    ├── PRODUCT-FACTORY (design/build/test/release products)
  │    └── SELF-DEV (internal development; DEV-009 executor later)
  ├── TECH-INTEL (discovery/provenance/evaluation/sandbox/integration)
  │    ├── SELF-DEV
  │    ├── PRODUCT-FACTORY
  │    └── platform/infrastructure proposals (reviewed, not automatic)
  ├── GAME-FACTORY (game design/build/evolution/lifecycle)
  │    ├── UNIVERSE / AGENT-FACTORY / PRODUCT-FACTORY
  │    └── PLATFORM (distribution only after release acceptance)
  ├── FIN-PLATFORM (licensed/authorized financial partners)
  │    └── GALAXY-ECON-EXT (commercial receipts, expenses, reconciliation)
  └── GALAXY-ECON-EXT (external market-to-self-financing business lifecycle)
       ├── ECON (internal planning and risk models; no external-fact substitution)
       ├── PRODUCT-FACTORY (marketable product artifacts)
       ├── FIN-PLATFORM (authorized payment/financial rail)
       ├── TECH-INTEL (market/technology signals)
       ├── HUMAN-AI (human customers/owners/partners, with consent)
       └── SELF-DEV (approved sustainable reinvestment into development)

AGENT-FACTORY → AGENT-CIV and SWARM (created/versioned populations/teams)
META-EVOL → proposals for any subsystem (never direct authority)
SELF-DEV → coordinates tasks for every domain (not a runtime domain owner)
```

## Distributed node civilization (`DNC-01`)

The graph above describes a logical ecosystem, not a client/server deployment
topology. `GAL-NET` is the authoritative source of truth for Galaxy Network node identity
records and identity lifecycle, and supplies independent authenticated peer/DHT discovery,
capability/service advertisements, mesh/VPN/onion transport and dynamic
topology. Owner-controlled node profiles/grants and resource accounting are
shared contracts; `SWARM` places and delegates bounded tasks; `AI-PROVIDER`
governs model use; `SELF-DEV` owns development task specifications and only
uses distributed source-writing after DEV-009. Node owners retain local
authority. Bootstrap, rendezvous and coordinator nodes are optional/replacement
roles, never a sole service or data path.

For identity and key ownership, GAL-NET alone owns the authoritative node
identity records, public-key bindings, status and lifecycle decisions. Node
private key material remains in node-local secure storage where feasible, or is
stored/operated by the SHARED-INFRA credential/key vault or hardware-backed
service; this custody service is not an identity authority and does not create,
enroll, rotate, revoke or recover identities on its own. The node owner
authorizes enrollment/key creation, routine rotation and recovery with
identity-checked, purpose-bound, time-limited approval. The owner may revoke;
GAL-NET's explicitly delegated incident/security authority may also revoke
under its documented emergency policy. SHARED-INFRA executes only a
cryptographically authenticated, scoped GAL-NET/owner authorization. Every
request, decision, actor, key version, reason, outcome and recovery action is
tamper-evidently audited. Access is least-privilege and denies private-key
export; compromise triggers immediate quarantine/revocation, replacement-key
enrollment after owner verification, peer-status propagation, session/token
invalidation, affected-data/workload review and auditable restoration. Other
subsystems consume expiring GAL-NET assertions and scoped key operations; they
must not maintain competing authoritative identity records or duplicate
private-key material.

```text
Owner-controlled node profiles + revocable resource grants (F-NODE-001)
    → signed capability/role ads and dynamic leases (F-NODE-002)
    ↔ DHT / peer / service / resource discovery + alternatives (F-NODE-003)
    → owner-authorized workload placement and task delegation (F-NODE-004)
    → compute | inference | agent execution | storage | development
    → provenance-bearing result / knowledge exchange
    → fault-aware retry, reassignment, fencing and recovery (F-NODE-005)
```

Services are not considered distributed from a localhost or central-server
mock. Development workload execution is blocked until DEV-009 acceptance.

## Interface constraints

- Core/domain: command schema + authorization + committed event contract.
- Provider/model: capability declaration, credentials, quota/cost context,
  timeout/cancellation, result provenance and data handling.
- Network: authenticated protocol, GAL-NET authoritative stable identity,
  SHARED-INFRA key custody/operations under owner and GAL-NET authorization,
  route mode, threat model,
  policy decision, explicit boundary between transport and application facts.
- Distributed node: unique cryptographic identity, signed/expiring capability
  profile, owner-scoped share grant, discovery policy, role lease, workload
  manifest, resource reservation, provenance-bearing result and revocation/
  recovery contract.
- Factory: versioned input spec → isolated artifact → validation/evaluation →
  human/policy approval where required → release manifest → lifecycle/rollback.
- External economy: legal entity/account and representative authorization,
  external evidence reference, double-entry/reconciliation rules, customer
  protection, bounded budget and stop policy.
- Self-development: requirement/milestone/task IDs, scope, acceptance,
  dependency, evidence digest, review and recoverable integration.

## Current gate and capability boundaries

| Area | State |
| --- | --- |
| Phase 7.3-R | **NO-GO** per `PHASE_7_3_R_ACCEPTANCE.md`; no autonomy authorized. |
| Kernel/Root/ingress | Bounded implementation and test evidence; full integration/recovery qualification remains open. |
| Stage 6 economy | Local/simulated components in part; no external business or payments evidenced. |
| Financial platform | Local/sandbox abstractions; no licensed live route evidenced. |
| `GAL-NET` VPN/onion | Proposed independent architecture; not a verified network. |
| `AGENT-FACTORY` | Proposed major subsystem; no complete accepted factory. |
| Control Plane | Components exist; DEV-008 integration separate. |
| Native source-writing executor | DEV-009, not supplied by this plan. |
| Controlled autonomous development | DEV-010 and separate acceptance/authorization. |
| `GALAXY-ECON-EXT` | Mandatory proposed subsystem; no real revenue/customer operation demonstrated. |

## Milestone dependency order

1. Establish canonical specification authority (DEV-007).
2. Integrate schemas/IDs/evidence in Control Plane (DEV-008) after reconciliation.
3. Close Phase 7.3-R and core/runtime contracts before enabling risky cycles.
4. Build shared infrastructure, stable domain contracts and gated local
   subsystem implementations; design independent network in parallel.
5. Establish provider/agent/product/game factories, universe and internal
   economy with evidence-backed ownership/recovery.
6. Qualify P2P, mesh, VPN and onion modes independently; only then enable
   network-dependent swarm/platform features.
7. Add native executor (DEV-009), then controlled ecosystem development
   (DEV-010), with independent review and rollback.
8. Establish legal/partner-authorized `GALAXY-ECON-EXT` stages; real-world
   financial claims require external reconciliation evidence.
9. Whole-system security, recovery, capacity, usability, compliance and release
   qualification.

## `GALAXY-ECON-EXT` dependency edges

`SHARED-INFRA legal-identity/policy + HUMAN-AI consent/identity + TECH-INTEL
market evidence + PRODUCT-FACTORY tested deliverables + FIN-PLATFORM authorized
partner rails + ECON planning/risk → GALAXY-ECON-EXT business plans and
operations → independently reconciled results → authorized reserve/reinvestment
→ SELF-DEV development allocations`.

The edge is blocked unless the legal entity/account, representatives,
jurisdictions, contract permissions, provider integration, product readiness,
customer protection, accounting/tax workflow, risk budget and authorization are
established. `FIN-PLATFORM` alone does not satisfy the subsystem.

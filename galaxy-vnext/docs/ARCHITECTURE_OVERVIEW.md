# AI Galaxy Architecture Overview

**Architecture version:** 1.2.0  
**Normative system plan:** `GLOBAL_MASTER_PLAN.md`  
**Subsystem contracts:** `SUBSYSTEM_SPECIFICATIONS.md`

## 1. Logical planes

1. **Simulation plane:** `GAL-CORE` and `UNIVERSE` maintain deterministic
   simulation state. The SimulationKernel is the only canonical WorldState
   owner. Domain projections, memories and organizations have separate owners.
2. **Intelligence plane:** `AI-INTEL`, `AI-PROVIDER`, `AGENT-CIV`,
   `AGENT-FACTORY` and `SWARM` reason, learn, generate and coordinate within
   capability policy. A model output is a proposal, not a trusted command.
3. **Factory plane:** `PRODUCT-FACTORY`, `GAME-FACTORY` and `TECH-INTEL`
   discover/build/evaluate artifacts. Outputs are versioned, isolated and
   reviewed before integration or publication.
4. **Economic plane:** `ECON` simulates internal civilization economy.
   `FIN-PLATFORM` describes authorized financial partner interfaces.
   `GALAXY-ECON-EXT` conducts lawful external commercial activity only through
   authorized entities/representatives and separately evidenced partner flows.
5. **Network plane:** `GAL-NET` operates as an independent P2P/mesh network with
   distinct VPN-like tunnel and Tor-like onion-routing modes. It is not a
   Kernel adapter and can run without simulation.
6. **Human/product plane:** `HUMAN-AI` and `PLATFORM` provide identities,
   clients, collaboration, interfaces and extensions.
7. **Governance/development plane:** `SELF-DEV` maintains specifications,
   roadmap, evidence and task lifecycle. `META-EVOL` proposes system changes.
   Neither can grant legal, financial, security or external authority.
8. **Shared substrate:** `SHARED-INFRA` supplies common identity-support,
   authorization, credential/key custody and operations, policy, schemas,
   event/data interfaces, resources, monitoring and operational recovery. It is
   not a competing identity authority: `GAL-NET` alone owns Galaxy Network node
   identity records and lifecycle decisions; key material is held locally or by
   the shared key service only under owner/GAL-NET authorization.

## 1A. Distributed Galaxy Node Civilization

Galaxy is one logically unified, expandable ecosystem of authenticated nodes,
not an ordinary client/server deployment. Nodes can both consume and
owner-authorize provision of compute, inference, agent execution, storage,
development and network services. Unique node identities, capability/resource
profiles, complementary dynamic roles, DHT/service discovery, owner-controlled
sharing, workload placement/delegation, result/knowledge exchange, dynamic
topology and fault recovery are specified under `DNC-01` and
`F-NODE-001`–`F-NODE-005` in `SUBSYSTEM_SPECIFICATIONS.md` and
`FEATURE_REGISTRY.md`. Bootstrap/rendezvous/coordinator roles may assist
discovery or coordination but are replaceable and not a sole global authority.
`GAL-NET` is authoritative for node identity records and lifecycle decisions;
`SHARED-INFRA` stores/manages key material only as an authorized key-management
service.
Distributed development remains gated on DEV-009; architecture specification
does not enable source execution.

## 2. Core state and event boundary

```text
caller / agent / subsystem proposal
   → authenticated + authorized command
   → SimulationKernel validates deterministic command
   → WAL transaction commits canonical WorldState and events
   → event envelope / causal references / durable journal
   → committed-event adapter verifies journal membership
   → bus + domain ingress (durable receipt, order, idempotency)
   → owning subsystem updates its own state
```

An ingress is not command authorization. Consumers cannot write Kernel state.
Errors, retries, sequence, identity, schema version, provenance, retention,
acknowledgement and replay behavior are part of each interface contract.
At-least-once delivery and consumer idempotency are the baseline. Event logs
provide committed facts; a causal graph links parent/trigger event IDs and
does not permit rewriting history.

## 3. Runtime and persistence

The Kernel persists snapshots, transaction journal/WAL and retained events.
Root composes services; Supervisor owns process lifecycle and API integration.
Each subsystem owns its stores and schemas. Backups enumerate owners and
integrity metadata; restore is offline, fenced and followed by a per-owner
recovery/reconciliation report. Unknown or missing event history is not
fabricated. Observability covers component health, queue depth, lag, resource
budget, errors, backup age, recovery state and policy denials without leaking
credentials or private payloads.

Distributed execution is a future layer with idempotent commands, authenticated
membership, explicit consistency/ownership and partition/fencing behavior.
Local single-process interfaces are not distributed semantics.

## 4. Network independence and modes

`GAL-NET` has network-owned node identities/keys, discovery/DHT/peer registry,
routes, relay state, circuits, access policy and health. Its own lifecycle,
storage, recovery, config and status are sufficient without `GAL-CORE`.
Application services may use it via versioned transport contracts.

- **P2P/mesh (`NET-01`):** authenticated direct/relayed peer paths, capability
  discovery, NAT traversal and topology recovery. The peer/relay metadata
  exposure and Sybil, route-manipulation, replay and denial-of-service threat
  model are distinct; P2P is not an anonymity claim.
- **Galaxy VPN (`NET-02`):** protects traffic between enrolled devices/gateways
  and private network segments. Its separate policy specifies encrypted
  tunnels, virtual interfaces, private routes, authorized gateways, reconnect
  and leak controls. Gateway operators and routing metadata remain trust
  considerations; it is not anonymity.
- **Galaxy Tor-like onion routing (`NET-03`):** builds and rotates multi-hop
  circuits across entry/middle/exit relays using layered encryption. Its
  separate threat model includes collusion, traffic correlation/timing, endpoint
  compromise, malicious exits and application leaks. It reduces some linkage
  and does not promise anonymity or defeat a global observer.

Keys, trust, relay roles, route selection, rotation, abuse control and failure
recovery are separately versioned. No old `swarm-real-tor*` source is treated as
this architecture.

## 5. Fact/evidence types

Every important record separates:

- simulation value;
- model-generated forecast or recommendation;
- local source/test evidence;
- caller-attested statement;
- external system observation;
- partner/customer/financial confirmation;
- independent verification and reconciliation.

Records preserve source, identity, time, scope, currency/units, digest,
confidence, policy basis and reviewer where appropriate. In the external
economy, a payment-provider settlement and ledger reconciliation—not a model
output or simulated transaction—are needed to report realized cash/revenue.

## 6. Factory and evolution pipeline

`DISCOVER → SPECIFY → DESIGN → GENERATE → BUILD → TEST → EVALUATE → REVIEW →
AUTHORIZE → RELEASE → MONITOR → LEARN → VERSION/ROLLBACK`

Factories consume approved specifications and bounded resources. Generated
agents, teams, games, services or technology adapters are artifacts, not live
capabilities. Meta-evolution proposes changes to policies/architectures but
cannot skip reproducibility, threat/impact analysis, sandbox, independent
review, tests, authorization and rollback.

## 7. External business separation

Internal Stage 6 economic facts may inform a proposal but do not prove external
market demand. Product delivery and customer operation require `HUMAN-AI`,
`PLATFORM`, product ownership and consent contracts. Financial services are
integrated through authorized providers/licensed partners. A legal entity and
human authority own contracts and filings. `GALAXY-ECON-EXT` reconciles market,
order, delivery, invoice, payment/refund, expense, reserve and P&L facts, then
proposes reinvestment. The self-development system can consume authorized
budgets but cannot grant itself funds.

## 8. Cross-cutting security and scaling

Least privilege, explicit data classification, credential vaulting, key
rotation, signed/audited changes, policy evaluation, resource ceilings,
network isolation, secure defaults, safe upgrade/rollback and privacy reviews
apply to each plane. Scale from one process to multiple processes/nodes only
through explicit contracts for authority, consistency, leader/fencing,
partition behavior, backpressure and degraded service.

## 9. Status and current evidence

This overview is normative architecture, not implementation evidence. Current
vNext status is in `IMPLEMENTATION_STATUS.md`; history is in
`HISTORICAL_SPECIFICATION_RECONCILIATION.md`. Phase 7.3-R remains NO-GO.
External economy, independent network, factories and product/client lifecycle
remain proposed or partial according to their direct evidence.

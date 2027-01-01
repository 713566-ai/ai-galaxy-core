# AI Galaxy Subsystem Specifications

**Specification set:** `GALAXY-SUBSYS` **1.2.0**  
**Authority:** `GLOBAL_MASTER_PLAN.md`  
**Registry:** `SUBSYSTEM_CATALOG.md`  
**Requirement IDs:** `FEATURE_REGISTRY.md`

Each section is a normative architecture contract. “Current evidence” is
evidence inventory, not an upgrade of implementation status. Interfaces named
here are target contracts until source and tests establish them.

## `GAL-CORE` — Galaxy Core & Simulation

- **Purpose / long-term objective:** deterministic substrate for the entire
  digital civilization, from one world to a recoverable multi-world,
  multi-node system.
- **Scope / functional requirements:** Galaxy Core; SimulationKernel as sole
  canonical WorldState owner; deterministic simulation and RNG; discrete
  simulation time/tick engine; command processing and authorization; bounded
  event queue; immutable event envelope/log and causal graph; entity/world
  registries; multi-world isolation; snapshots, WAL, persistence, replay,
  backup/restore; Root/Supervisor/service lifecycle; API gateway and WebSocket
  infrastructure; monitoring, observability, resource control; later
  distributed execution, horizontal scaling, fault isolation/recovery.
- **Internal components / architecture:** clock and RNG; command registry/queue;
  Kernel state transition/validation; event journal and adapter; persistence,
  snapshot and recovery manager; composition root; supervisor, health and
  transport adapters; independent world namespaces with explicit owners.
- **Interfaces, I/O, ownership:** accepts authenticated versioned commands;
  emits committed events with stable IDs, sequence, schema and causal
  references; returns state snapshots/status. SimulationKernel alone owns
  WorldState. Domain services own their records. Network and financial facts
  are inputs only via authenticated contracts.
- **Interactions / dependencies:** foundation for Universe, agents, internal
  economy and consumers. `GAL-NET` is not a dependency and must run without it.
- **Implementation stages:** preserve/harden single-node Kernel → formalize
  multi-world/event schemas → runtime lifecycle/API/WebSocket → coordinated
  recovery and fault containment → distributed execution protocol.
- **Acceptance / verification:** deterministic replay under fixed inputs;
  command authorization and mutation ownership; WAL crash matrix; event
  ordering/idempotency; snapshot/journal integrity; backup/restore and
  retention-gap recovery; lifecycle shutdown/restart; load/resource bounds;
  multi-process/node partition and recovery tests before distributed claims.
- **Security / operations:** strict command authority, bounded queues/time,
  no secret payloads, migration safety, observability, backup integrity, safe
  stop, capacity and degraded-mode procedures.
- **Current evidence:** vNext Kernel, RNG, command/WAL/snapshot/recovery and
  bounded suites exist. Phase 7.3-R is NO-GO; backups are not proven
  point-in-time coordinated.
- **Known gaps / unresolved history:** complete multi-world and distributed
  execution acceptance absent; original V-Core spec absent; historical
  generations do not override Kernel ownership.

## `AI-INTEL` — AI Intelligence & Memory

- **Purpose / objective:** provide grounded reasoning and learning while
  maintaining auditable, purpose-limited knowledge and memory.
- **Scope / requirements:** reasoning, planning, decision making, goals,
  learning, reflection, computational self-model and meta-cognition; collective
  intelligence; working, short-term, episodic, semantic, procedural, long-term
  and collective memory; knowledge graph; consolidation, retrieval/index
  optimization; experience-based learning, strategy adaptation and governed
  knowledge transfer.
- **Components / architecture:** task reasoner; planner; goal/utility manager;
  reflection/evaluation; self-model; memory adapters by type; provenance-aware
  knowledge graph; retrieval/ranking; learning/strategy store; policy filter.
- **Interfaces, I/O, ownership:** consumes scoped context, user consent,
  versioned tasks and verified observations; outputs plans, confidence,
  citations/provenance and proposals. Memory subsystem owns memory records;
  Kernel owns canonical world facts; providers own model execution records.
- **Interactions / dependencies:** AI Provider, Agent Civilization, Agent
  Factory, TI and Self-Development; no direct side effect without policy.
- **Stages:** audit existing bounded modules → define memory schemas/privacy →
  versioned retrieval and provenance → evaluated learning loops → collective
  memory with access controls.
- **Acceptance / verification:** benchmark reasoning/recall, source attribution,
  deletion/retention, memory corruption recovery, non-leakage, bias/error
  analysis, deterministic replay where applicable and explicit refusal when
  evidence is unavailable.
- **Security / ops:** data minimization, purpose limitation, consent, encrypted
  stores, access and retention, model prompt isolation, resource/cost bounds.
- **Current evidence:** local agent reasoning, goals, personality and memory
  modules exist; historical self-model code uses heuristic metrics.
- **Gaps / history:** no complete memory architecture or collective learning
  qualification; V55 “consciousness” labels are not evidence of sentience.

## `AI-PROVIDER` — AI Provider & Model Management

- **Purpose / objective:** route tasks to suitable authorized models/providers
  without violating credentials, terms, privacy or quotas.
- **Scope / requirements:** provider/model and free-tier discovery; open-source,
  local and cloud options; registries/adapters/unified interface; account
  metadata and authorized authentication; credential vault; provider lifecycle;
  capability/benchmark registry; task-based assignment/routing; automatic
  switching/failover/fallback; rates, quotas, cost/free-tier controls, health
  and compatibility.
- **Components / architecture:** provider registry; model registry; capability
  declarations; adapters; encrypted credential reference service; router;
  quota/cost ledger; health/benchmark evaluator; fallback policy; audit.
- **Interfaces, I/O, ownership:** task declares data class, capability,
  deadline/cost ceiling; provider adapter returns output, usage, model/version,
  latency and error provenance. Provider registry owns configuration;
  credential vault owns secrets; providers own accounts.
- **Interactions / dependencies:** Shared Infra, Self-Dev, Intelligence,
  factories and optional network routes.
- **Stages:** inventory adapters → authorization/vault and terms metadata →
  capability/benchmark evidence → policy router → safe failover and quota
  reconciliation.
- **Acceptance / verification:** fake-provider contract suite, credential
  non-leakage, terms/authorization checks, quota/cost accounting, timeout and
  cancellation, fallback correctness, data routing controls and live
  qualification only when separately authorized.
- **Security / ops:** no authentication bypass, fraudulent accounts or quota
  evasion; least-privilege credentials; secret rotation/revocation, rate
  backoff, data-region/privacy policy and budget stop.
- **Current evidence:** local Ollama and OpenCode discovery/router components
  exist; no successful live inference is established by this baseline.
- **Gaps / history:** provider contract, authorized account management,
  independent benchmark and production failover evidence remain open.

## `AGENT-CIV` — Agent Civilization

- **Purpose / objective:** persistent population of bounded agents and social
  institutions participating in the simulated civilization.
- **Scope / requirements:** identity, lifecycle, personality and DNA; needs,
  goals/motivation, skills, knowledge, memory/history; relationships/reputation;
  bounded autonomy, learning/adaptation; organizations/companies/factions/
  communities; governments/councils; collective decisions; social and economic
  interactions.
- **Components / architecture:** identity registry; lifecycle/state machine;
  profile/personality; needs/goals; skill/knowledge references; memory;
  relationships/reputation; organization and governance services; policy
  mediator.
- **Interfaces, I/O, ownership:** consumes committed world facts and scoped
  knowledge; emits proposals/commands and domain events. Agent/org stores own
  profiles and social records; Kernel owns canonical WorldState and accepts
  only authorized mutations.
- **Interactions / dependencies:** Kernel, Intelligence, Agent Factory,
  Universe, Economy, Human-AI and Swarm.
- **Stages:** map C1–C20 → freeze schemas/ownership → durable lifecycle and
  command contracts → organizations/governance integration → bounded social
  scenarios.
- **Acceptance / verification:** contract-to-code-to-test matrix; deterministic
  social/economic tests; persistence/replay; consent and access; no unapproved
  financial/legal actions; population/resource bounds.
- **Security / ops:** identity protection, prompt/tool scoping, abuse and
  impersonation controls, audit and safe suspension/retirement.
- **Current evidence:** agent modules plus bounded C18–C20 organization tests.
- **Gaps / history:** complete C1–C20 contract mapping and integrated durable
  lifecycle missing; C18–C20 original specifications absent.

## `AGENT-FACTORY` — Agent Development & Evolution Factory

- **Purpose / objective:** create new agents/specializations and continuously
  improve generation/training processes without weakening policy.
- **Scope / requirements:** agent factory; architecture/DNA/template/role/
  personality/skill generation and configuration; training and learning
  environments; skill/behavior training and feedback; competency evaluation/
  benchmarks; mutation/evolution of architecture, skills and strategies;
  versioning/rollback; team generation/architecture/role distribution/
  optimization/evolution; population management, replacement, retirement and
  knowledge transfer.
- **Components / architecture:** template/architecture registry; generator;
  sandboxed training environments; curriculum/feedback; evaluation harness;
  mutation/evolution proposal service; agent/team version registry; population
  scheduler; rollback/retirement and transfer manager.
- **Interfaces, I/O, ownership:** takes approved role/specification, dataset/
  environment, resource budget; emits signed/versioned agent/team artifact,
  training lineage, benchmark and risk report. Factory owns artifacts and
  evaluations; Agent Civilization owns deployed identities/lifecycle.
- **Interactions / dependencies:** Intelligence, Providers, Agent Civilization,
  Swarm, Shared Infra, Self-Dev and Meta-Evolution.
- **Stages:** define agent/DNA schemas → deterministic template generation →
  isolated training/evaluation → versioned mutation/rollback → team evolution
  and population operations.
- **Acceptance / verification:** reproducible generation; capability and
  regression benchmarks; training-data provenance; held-out safety tests;
  rollback and knowledge migration; no capability escalation by mutation;
  independent deployment approval.
- **Security / ops:** training isolation, dataset/license/privacy control,
  resource limits, anti-reward-hacking, least privilege and emergency disable.
- **Current evidence:** no accepted complete standalone factory identified.
- **Gaps / history:** training, team evolution and population acceptance
  unspecified historically; no source-name inference.

## `UNIVERSE` — Universe & World Simulation

- **Purpose / objective:** support persistent, deterministic, multi-scale
  universe and civilization simulation.
- **Scope / requirements:** universe/galaxy generation; star systems, stars,
  planets, moons, asteroids/cosmic events; terrain, oceans, atmosphere,
  climate/weather/geology/resources; biospheres/ecosystems/species/organisms;
  genetic evolution/selection/food chains/biodiversity/extinction; civilization
  formation, exploration/colonization/settlements/cities; ships/stations/jump
  gates/navigation/logistics/interplanetary/interstellar infrastructure and
  history.
- **Components / architecture:** procedural generator; spatial/time model;
  planetary/environment simulator; resource/ecology systems; species/evolution;
  settlement/civilization; navigation/logistics; history/archive.
- **Interfaces, I/O, ownership:** accepts seeds/configuration and authorized
  simulation commands; returns versioned world facts/events. Kernel owns
  canonical simulation state; generator templates and derived indexes are
  separate.
- **Interactions / dependencies:** Core, Agent Civilization, Economy, Game
  Factory, Technology Intelligence and optional Galaxy Network.
- **Stages:** versioned world schema → deterministic generator → physical/
  ecological subsystems → civilization/navigation/logistics → multi-world
  scale/recovery.
- **Acceptance / verification:** seed reproducibility, conservation/invariant
  tests, causal event history, persistence/replay, spatial/resource bounds,
  migration and multi-world isolation.
- **Security / ops:** generation limits, CPU/storage budgets, abuse-resistant
  input validation and recoverable long simulations.
- **Current evidence:** vNext WorldState includes world metadata/collections;
  legacy generated-world code exists.
- **Gaps / history:** full persistent galaxy/system/planet/navigation/gate
  simulation is not verified; original historical world specs absent.

## `GAME-FACTORY` — Game Factory & Game Civilization

- **Purpose / objective:** create, verify, evolve, release and maintain games
  and game ecosystems from explicit concepts and specifications.
- **Scope / requirements:** Game Brain, Game DNA, templates and factory; genre/
  concept/mechanics/world/narrative generation; procedural content and game
  architecture; gameplay, NPC/quest/economy/multiplayer systems; creative loop;
  mutation engine; game species/civilization/ecosystem/evolution; test,
  balance, optimize, publish, analytics and lifecycle management.
- **Components / architecture:** concept/genre/template registry; DNA/schema;
  design compiler; world/narrative/content generators; build pipeline; isolated
  runtime; NPC/quest/economy adapters; test/balance harness; version/release/
  analytics/rollback.
- **Interfaces, I/O, ownership:** consumes product brief, licenses, budget and
  optional world seed; emits source/assets/build manifest/test report. Factory
  owns artifacts; platform owns distribution and runtime admission.
- **Interactions / dependencies:** Product Factory, Universe, Agent Factory,
  Provider, Platform and external economy.
- **Stages:** historical concept reconciliation → safe schema/templates →
  deterministic generation → isolated build/playtest → versioned release/
  maintenance.
- **Acceptance / verification:** reproducible builds; deterministic or
  explicitly seeded content; quality, security, license, accessibility,
  balance and performance tests; runtime isolation and rollback; publishing
  approval.
- **Security / ops:** generated code sandbox, no automatic dependency install/
  public deployment, resource isolation, moderation, privacy and supply-chain
  controls.
- **Current evidence:** root V141–V148 source exists, including V142 design/
  compose/build/run and V148 genre/biosphere concepts; not vNext acceptance.
- **Gaps / history:** original V141–V148 specs absent; do not invent version-
  specific feature lineage; generation paths were not run/qualified here.

## `PRODUCT-FACTORY` — Product & Service Factory

- **Purpose / objective:** discover and deliver maintainable products/services
  that satisfy validated needs.
- **Scope / requirements:** opportunities, market research/demand, idea and
  product architecture; software/app/website/API factories; digital products/
  services, automation, AI services and lawful content; product tests/QA,
  release, maintenance, analytics/evolution and portfolio management.
- **Components / architecture:** opportunity evidence; product requirements/
  architecture; implementation/build adapters; artifact store; QA/release;
  support/analytics; lifecycle and portfolio manager.
- **Interfaces, I/O, ownership:** accepts validated product spec, users,
  providers, license constraints and resource budget; emits versioned artifact,
  test report, release/support plan and metrics. Product Factory owns artifacts
  and portfolio; customer and financial records belong to their owners.
- **Interactions / dependencies:** TI, Provider, Game Factory, Platform,
  Human-AI, Shared Infra and External Economy.
- **Stages:** demand/specification → architecture/build → QA/security/license →
  delivery/support → analytics and versioned improvement.
- **Acceptance / verification:** requirements traceability, reproducible build,
  security/license/quality/accessibility checks, recoverable release, support
  and service-level evidence.
- **Security / ops:** dependency provenance, secret isolation, cost caps,
  customer privacy, incident response and rollback.
- **Current evidence:** local product factory and build policies/tests.
- **Gaps / history:** external publication, real customer delivery and complete
  lifecycle are not established.

## `ECON` — Business & Economic Civilization (Stages 6.0–6.9)

- **Purpose / objective:** simulate a sustainable internal civilization
  economy and preserve historical stage progression without conflating it with
  external real-world activity.
- **Scope / requirements:** 6.0 Economic Foundation; 6.1 Autonomous Business
  Brain; 6.2 Product & Service Factory; 6.3 Autonomous Sales; 6.4 Financial
  Autonomy; 6.5 Self-Sustaining Economy; 6.6 Economic Learning & Intelligence;
  6.7 Autonomous Economic Expansion; 6.8 Interstellar Economic Civilization;
  6.9 Global Economic Platform. Include resources, production/manufacturing,
  supply chains/logistics/warehouses, markets/supply-demand/pricing/trade,
  contracts/transactions/businesses, enterprise/products, sales/marketing/
  customer relationships, financial planning/capital/risk, forecasts, learning,
  expansion and simulated interstellar trade.
- **Components / architecture:** accounting/ledger; Business Brain; product and
  sales; financial autonomy; self-sustaining/venture manager; learning/memory;
  expansion and market/network managers; simulated interstellar economy; API
  adapters. Each store remains owned by its subsystem; integration is via
  versioned contracts.
- **Interfaces, I/O, ownership:** authorized simulation command/event and
  local subsystem APIs; outputs internal ledger, proposals, forecasts, venture
  and market events. Kernel owns canonical WorldState, economic stores own
  their ledgers. No local store implies external finance.
- **Interactions / dependencies:** Core, Agent Civilization, Universe, Product
  Factory, Financial Platform and Intelligence.
- **Stages:** freeze contracts/ownership → complete Stage 6 local boundaries →
  integrate simulated flows/replay → conservation and cross-stage acceptance →
  separately authorize any external edge.
- **Acceptance / verification:** exact-money arithmetic, conservation,
  idempotency, budget/resource invariants, supply/production/trade replay,
  persistence/recovery and explicit simulated labeling.
- **Security / ops:** caps, reserves and risk controls; external spending/
  payments disabled unless `GALAXY-ECON-EXT` and authorized partner gates pass.
- **Current evidence:** Stage 6 local modules and direct tests; Root composes
  only a subset; `economy.trade` is a concrete Kernel path.
- **Gaps / history:** original specifications absent; integrated end-to-end
  economic civilization and all-stage operational evidence incomplete.

### Stage 6.7 cycle (preserve exact historical order)

`OBSERVE → DISCOVER → EVALUATE → PRIORITIZE → APPROVE → ALLOCATE → ESTABLISH →
MONITOR → LEARN → OPTIMIZE`

The cycle consumes internal metrics, produces venture and network proposals,
and must enforce liquidity reserves, per-venture/aggregate exposure limits,
risk boundaries, capital deployment rules, staged new-business formation and
production-network capacity. Approval is a policy stage, not an inferred
authorization. Historical exact thresholds are unresolved; v1.0 does not invent
them.

## `FIN-PLATFORM` — International Financial Platform

- **Purpose / objective:** provide auditable integration boundaries for
  authorized international financial services.
- **Scope / requirements:** multi-currency accounts/financial identity/
  management/balances; domestic/international transfers/payouts/payment
  processing/merchant acquiring/recurring payments/banking APIs; partner
  registry and licensed card issuance partners/virtual/physical cards/lifecycle;
  transaction monitoring; crypto-wallet integration and BTC/ETH monitoring;
  accounting automation, financial agents/planning/cash flow/risk/fraud/
  compliance/analytics/business finance APIs.
- **Components / architecture:** provider registry/adapters; identity/account
  references; tokenized payment routes; settlement/webhook normalizer;
  reconciliation; cards via licensed issuer; crypto observation/wallet
  adapters; accounting/compliance/audit and risk.
- **Interfaces, I/O, ownership:** accepts authorized instructions and signed/
  authenticated provider events; emits normalized transaction/settlement/
  reconciliation records. Legal entity/provider owns actual accounts and
  custody; Platform stores minimum references and audit. No AI legal personhood.
- **Interactions / dependencies:** External Economy, Shared Infra, authorized
  representatives and licensed partners.
- **Stages:** partner/legal inventory → sandbox contracts → test-mode security
  and reconciliation → narrowly authorized live integration per jurisdiction →
  monitoring/audit/exit.
- **Acceptance / verification:** provider contract and webhook signature/
  replay tests, exact amount/currency handling, reconciliation, idempotency,
  refunds/chargebacks, permission and audit tests; live evidence separately
  authorized and partner-confirmed.
- **Security / ops:** custody/banking/card issuance through appropriately
  licensed partners; vault/tokenization; sanctions/fraud/compliance routing;
  incident/dispute, reconciliation and account-freeze controls.
- **Current evidence:** local/sandbox gateway/global-platform components and
  tests; no verified live financial rail.
- **Gaps / history:** jurisdiction/provider contracts and production legal,
  compliance and operational qualification remain unresolved.

## `GAL-NET` — Galaxy Network: independent P2P, VPN and onion infrastructure

- **Purpose / objective:** secure, resilient network services that operate
  independently from the simulation runtime.
- **Scope / requirements:** node identity, peer discovery/DHT/registry, P2P
  mesh/direct connections/NAT traversal/relays/distributed routing/route
  discovery/topology/recovery; VPN client/gateway, encrypted tunnels, virtual
  interfaces, routing/private segments, multi-node/relay/device/site
  connectivity, reconnection, access and health; Tor-like multi-hop/onion
  routing, layered encryption, entry/middle/exit relay roles, circuit build/
  rotation/discovery, privacy-aware routing and correlation-risk mitigation;
  shared end-to-end encryption, key management, node auth, trust, secure
  messaging, isolation, auditing, threat detection, relay reputation/governance;
  and a capability-aware alternative transport layer for IP/UDP, Bluetooth
  BLE/Classic, Wi-Fi LAN/Wi-Fi Direct/ad-hoc, SDR/LoRa/other lawful radio,
  NFC/infrared and future adapters where hardware and platform APIs support
  them.
- **Components / architecture:** independent control plane; node/key identity;
  DHT/peer directory; topology/route planner; transports and NAT/relay service;
  VPN interface/gateway manager; onion circuit builder/relay; key/trust
  service; policy/isolation; telemetry/abuse/recovery.
- **Interfaces, I/O, ownership:** node enrollment and authenticated peer
  protocols; callers choose `mesh`, `vpn`, or `onion` mode with destination,
  policy and data class. GAL-NET is the sole authoritative owner of Galaxy
  Network node identity records, public-key bindings, identity status and
  network identity lifecycle decisions. Private key material is kept in
  node-local secure storage where feasible, or stored/operated by the
  SHARED-INFRA credential/key vault or hardware-backed key-management service;
  SHARED-INFRA provides custody and cryptographic operations, not a competing
  identity authority. Node owners authorize enrollment/key creation, routine
  rotation and recovery. Owners may revoke; a specifically delegated GAL-NET
  incident/security authority may revoke under documented emergency policy.
  SHARED-INFRA performs lifecycle operations only on identity-checked,
  authenticated, purpose-bound and time-limited authorization from the owner
  and/or GAL-NET authority as applicable; it cannot independently create,
  enroll, rotate, revoke or recover node identities. Access is least-privilege,
  private-key export is denied, and each request, decision, actor, key version,
  reason and outcome is tamper-evidently audited. On suspected compromise,
  quarantine and revoke the identity/key, invalidate sessions and tokens,
  propagate status to peers, verify the owner before replacement-key recovery,
  and review affected data/workloads before audited restoration. Other
  subsystems consume expiring GAL-NET identity assertions and scoped
  SHARED-INFRA key operations; they may cache references/status only and must
  not create duplicate authoritative identity records or private-key stores.
  GAL-NET also owns peer/relay/circuit/routes. No SimulationKernel import or
  lifecycle prerequisite.
- **Interactions / dependencies:** Shared Infra, Platform, Swarm, Agent
  Civilization, Distributed Galaxy Node Civilization, Autonomous Self-Development
  and Human-AI; may transport simulation but must not be coupled to it. The
  Transport Layer is internal to GAL-NET and exposes one normalized adapter
  contract: `send(nodeId, data)`, `receive()`, `discover()`, and
  `capabilities()`. Transport Manager ranks eligible links by availability,
  policy, estimated cost, throughput, latency, reliability, energy and security;
  it performs bounded failover and supports simultaneous transports when
  ordering, deduplication, resource budgets and policy permit.
- **Stages:** threat models/crypto review → independent node identity/P2P
  protocol → transport abstraction and adapter contract → IP/UDP/LAN adapter
  qualification → platform-specific Bluetooth/Wi-Fi Direct adapters → Linux/
  bridge-based SDR/LoRa/radio and other local adapters → capability-aware
  Transport Manager (selection, concurrent paths, failover and health) → mesh/
  NAT/relay → VPN tunnel mode → onion mode → multi-node adversarial/privacy
  qualification.
- **Acceptance / verification:** protocol conformance, authentication/key
  rotation, peer/route recovery, NAT/relay and partition tests, traffic leak/
  correlation studies, relay abuse, independent security review and multi-node
  deployment. Transport acceptance additionally requires adapter contract
  conformance, authenticated peer binding, fragmentation/reassembly,
  backpressure, failover, multi-link ordering/deduplication, capability and
  cost reporting, permission-denial/unavailable-hardware behavior, and
  real-device qualification for each platform adapter. Claims are mode- and
  adapter-specific.
- **Security / ops:** no absolute anonymity claim; separate VPN gateway and
  onion threat models; metadata minimization, key compromise/rotation,
  malicious relay and exit policy, isolation, abuse response, resource/egress
  controls and safe shutdown. Transport discovery is untrusted until bound to
  a verified GAL-NET identity; adapters never own identity or encryption
  policy. Enforce framing/MTU, fragmentation, backpressure, replay protection,
  timeouts, power/resource budgets and regulatory restrictions. Missing
  permissions, hardware or drivers mean an adapter is unavailable, never
  silently emulated. Android/Termux without root is not assumed to provide full
  Bluetooth, Wi-Fi Direct/ad-hoc, SDR or radio capabilities; these require an
  Android API bridge/service or a suitably equipped Linux node, plus
  per-device qualification.
- **Current evidence:** no verified independent vNext network. Historical
  network-named files are experimental/unsafe and not adopted.
- **Gaps / history:** original network spec absent; protocol, jurisdiction,
  relay governance and privacy acceptance remain design work.

### DNC-01 — Distributed Galaxy Node Civilization

This is a cross-subsystem architecture slice, not an additional canonical
subsystem. It specifies Galaxy as one logically unified, expandable distributed
ecosystem of owner-controlled nodes—not an ordinary client/server product with
fixed clients and one required central server. Peers can both consume and
contribute authorized capabilities. Coordinators, bootstrap/rendezvous services
and relays are replaceable roles; none is the sole global authority or required
data path. A temporary coordinator may be elected/delegated under a bounded
lease, with recovery and fencing against split-brain operation.

| Requirement ID | Normative contract |
| --- | --- |
| `F-NODE-001` | Every enrolled node has a unique cryptographic identity independent of IP address, process or current role. The owner-controlled profile declares software/protocol compatibility, CPU/GPU/accelerator, memory, storage, network/bandwidth/latency, region/data-handling constraints, availability window, health and offered capability/service set. Sensitive fields are minimized; exact capacity and location are private by default. |
| `F-NODE-001` | Resource and service sharing is opt-in per owner and resource. A grant declares purpose, data class, allowed workload, quota/rate/concurrency, time-to-live, persistence/egress constraints, compensation if any, and revocation/stop behavior. The node enforces its local grant; the Galaxy scheduler cannot enlarge it. Revocation fences new work and defines safe handling of in-flight work and stored data. |
| `F-NODE-002` | Nodes may take multiple complementary, capability-matched roles, including coordinator/scheduler, bootstrap/rendezvous, relay, compute worker, AI-inference/model host, agent-execution host, storage replica, development worker, and client/consumer. Role assignment is dynamic, owner-approved, health/load/trust aware, signed and lease-based; assignment is not an elevation of local authority. Role capability and availability advertisements are authenticated, expiring, scoped, and withdrawable. |
| `F-NODE-003` | Peer discovery uses authenticated peer records and a distributed hash table for node, capability and service records. Mutual discovery means a node can find offered services/resources and can publish or selectively reveal its own eligible offers; it does not mean unrestricted visibility or automatic acceptance. Discovery supports alternative bootstrap/rendezvous, invitation or out-of-band signed peer exchange, and cached known-peer paths so loss of one discovery service does not make the ecosystem undiscoverable. |
| `F-NODE-003` | Topology changes dynamically as nodes join, leave, move, change role/capability, become unhealthy, lose links or are revoked. The network updates routes and discovery records with expiry, health and provenance, and supports partition, rejoin, duplicate identity, stale-record and malicious-advertisement handling. |
| `F-NODE-004` | Authorized capabilities may execute distributed compute, distributed AI inference, distributed agent execution, distributed storage/replication and distributed development workloads. Placement considers declared capability, owner grant, trust, locality/data classification, capacity, cost, deadline, reliability and policy. Providers/models used for inference remain subject to `AI-PROVIDER` authorization and terms. |
| `F-NODE-004` | Workload distribution and task delegation use signed, versioned task manifests with task/parent IDs, requester and delegated authority, input/output digests, capability requirements, data policy, resource/time/cost ceilings, deadline, idempotency key, cancellation, result schema and evidence requirements. A worker receives only the least data and permissions required. Delegation cannot authorize external, financial, legal, destructive or security-sensitive actions unless the original authority explicitly covers that exact scope. |
| `F-NODE-004` | Knowledge and results are exchanged as provenance-bearing, integrity-checked artifacts with source node, task lineage, version, evidence, trust class and access/retention policy. Result submission is distinct from acceptance; the requester verifies output and conflicting/duplicate results are handled explicitly. Private memory, credentials and unrelated owner data are never implicitly shared. |
| `F-NODE-005` | Fault tolerance covers health loss, node/relay failure, partition, coordinator loss, storage corruption and interrupted work. Tasks have durable lifecycle states and bounded retry/reassignment; side effects use idempotency or explicit compensation. Replication/erasure and recovery policies are workload-specific; consensus or quorum is not presumed for every service. Stale leaders are fenced and conflicting results quarantined. |
| `F-NODE-005` | Resource scheduling enforces owner grants and aggregate limits, avoids over-allocation, and reports usage to the owner. Local owner controls can pause, deny, inspect, limit, revoke or erase eligible shared resources/data according to a documented in-flight and retention policy. Galaxy may not commandeer idle capacity or persistent storage. |

#### DNC ownership and dependency boundaries

- `GAL-NET` is the authoritative owner of Galaxy Network node identity records,
  public-key bindings, status, peer/DHT records, routes, advertisements,
  topology and transport health, and decides enrollment and identity lifecycle.
  It operates without `SimulationKernel`.
- Node owners authorize identity/key creation, routine rotation and recovery;
  owners or specifically delegated GAL-NET incident/security authority may
  revoke. SHARED-INFRA's credential/key vault or hardware-backed service stores
  or manages private key material and performs scoped cryptographic operations
  only on authenticated, auditable authorization. It is a shared security
  service, not an identity authority and cannot independently alter GAL-NET's
  source-of-truth records.
- Identity operations are purpose-bound, least-privilege, time-limited and
  auditable. Suspected compromise requires quarantine/revocation, peer-status
  propagation, session/token invalidation, owner-verified replacement-key
  recovery and an audited review of affected workloads/data. Other subsystems
  consume GAL-NET assertions and scoped SHARED-INFRA key operations; they may
  cache expiring references but cannot own duplicate authoritative identity
  records or private-key material.
- `SHARED-INFRA` owns reusable policy, credential/key-management, resource-
  accounting, audit and observability services; domain and node-local data
  ownership remains with its respective owner.
- `SWARM` owns distributed task coordination, role/lease orchestration and
  collective knowledge exchange. `AI-PROVIDER` owns model/provider authorization;
  `SELF-DEV` owns development task specifications; target domains own accepted
  artifacts and state.
- Node owners retain authority over their hardware, identity, network egress,
  files, storage and offered services. Participation is revocable and does not
  transfer ownership or grant unrestricted remote shell access.
- Distributed development is an eventual capability only. Source-writing work
  depends on the separately accepted `GALAXY-DEV-009` Native Internal
  Source-Writing Executor and its isolation/verification gates; this section
  does not implement or enable that executor.

#### DNC acceptance boundary

Before any distributed capability claim, require independent multi-node tests
for identity/authentication, signed profile/role ads, opt-in/revocation,
discovery alternatives, topology churn, partition/rejoin, scheduler capacity
and owner limits, delegated-task scope, inference data controls, storage
integrity, development artifact isolation, provenance/result verification,
fault/reassignment/idempotency and coordinator loss. Simulated nodes,
localhost processes or a central server-backed demo do not by themselves prove
the distributed ecosystem. The DNC implementation-evidence posture remains
proposed/unverified (distinct from its `SPECIFIED` feature lifecycle in
`FEATURE_REGISTRY.md`); no such node civilization is verified.

### NET-01 — P2P / Mesh mode contract

P2P/mesh discovers authenticated peers and services, forms direct or relayed
paths, supports NAT traversal and dynamic topology, and recovers after churn.
Peer identity, capability advertisements and routing metadata are authenticated
and scoped. Mesh transport is not an anonymity layer: peers and relays can
observe metadata allowed by the protocol. Its threat model covers malicious or
compromised peers, Sybil identities, route manipulation, replay, denial of
service, metadata exposure and partition/rejoin.

### NET-02 — Galaxy VPN mode and security policy

VPN is a separate mode with enrolled VPN clients and authorized VPN gateways,
encrypted device-to-device/site-to-site tunnels, virtual network interfaces,
private segments, route/access policy, multi-node and relay links, reconnect,
health and leak controls. The threat model covers compromised endpoints,
gateway/operator visibility, route/DNS leaks, key theft, unauthorized peers,
traffic metadata and tunnel failure. VPN provides protected transport to
authorized endpoints; it is not an anonymity promise. Gateway enrollment,
egress, routes and local interface changes require explicit owner policy.

### NET-03 — Galaxy Tor-like Onion Routing mode and security policy

Onion mode constructs multi-hop circuits across separately identified entry,
middle and exit relays. Each hop applies/removes a cryptographic layer so a
relay receives only the routing information required for its adjacent hop.
Circuit construction validates eligible relays and policy; rotation, expiry,
failure replacement and discovery are explicit. The threat model covers
entry/exit observation, colluding or Sybil relays, traffic correlation,
timing/volume analysis, endpoint compromise, malicious exits, DNS/application
leaks and route fingerprinting. Onion routing reduces some linkage; it does not
guarantee anonymity or defeat a global observer. Exit policy and abuse handling
are explicit and separate from VPN policy.

## `HUMAN-AI` — Human–AI Ecosystem

- **Purpose / objective:** safe, accessible and consent-based human participation
  and collaboration with Galaxy.
- **Scope / requirements:** identity/profile/authentication/user spaces/history/
  preferences/subscriptions; human-agent communication; shared projects/
  collaboration workspaces/assistants; social graph/communities/reputation/
  relationships; creator economy, user economic participation, marketplace and
  community governance.
- **Components / architecture:** identity/profile; consent/preferences; secure
  messaging; workspace/project; assistant/session; social/community graph;
  reputation/marketplace; governance moderation and data export/deletion.
- **Interfaces, I/O, ownership:** users provide consented input/preferences;
  receive accessible assistant, collaboration, product and governance
  interfaces. Human accounts own user data; community spaces own scoped
  content; no inferred consent.
- **Interactions / dependencies:** Platform, Agent Civilization, Product
  Factory, External Economy, Shared Infra and optional GAL-NET.
- **Stages:** identity/consent contract → accessible client/workspaces →
  community/assistant experience → marketplace/creator economy under policy.
- **Acceptance / verification:** auth/session/privacy, access-control,
  consent/revocation, export/deletion, accessibility, moderation, abuse and
  user-flow tests.
- **Security / ops:** data protection, age/jurisdiction requirements, secure
  recovery, abuse escalation, content safety and no sale/use beyond consent.
- **Current evidence:** local APIs and agent communication pieces; full human
  client ecosystem not established.
- **Gaps / history:** product requirements, human identity provider, moderation
  and marketplace rules unresolved.

## `TECH-INTEL` — Technology Intelligence & Integration Factory

- **Purpose / objective:** discover and assess technologies, then propose safe,
  reversible integration and infrastructure evolution.
- **Scope / requirements:** technology/GitHub/repository/open-source/framework/
  library discovery; registries; repository/static/architecture/dependency/
  version/license/security/compatibility/performance analysis; research;
  integration proposals, dependency management, adapter generation, safe
  integration, version/rollback; forecasting, technical debt and infrastructure
  evolution.
- **Components / architecture:** source registry; bounded collectors;
  provenance envelope; knowledge/dependency/license registry; static analyzers;
  evaluation/security/compatibility report; sandbox; proposal/adapter factory;
  adoption approval/verification/rollback.
- **Interfaces, I/O, ownership:** receives source/query and allowed network
  policy; outputs untrusted discovery records then evaluated reports/proposals.
  TI owns catalog/proposal stores; source license remains external; actual
  integration belongs to target owner.
- **Interactions / dependencies:** Provider, Shared Infra, Self-Dev, Product
  Factory and Platform.
- **Stages:** offline schemas/provenance → authorized source adapters →
  evaluation/security coverage → reproducible sandbox → owner review and
  reversible adoption.
- **Acceptance / verification:** source provenance and freshness, license/
  security/version analysis, no implicit network, no untrusted-code execution,
  bounded repository/resource access, corrupt-state and rollback tests.
- **Security / ops:** network allowlists, token protection, license compliance,
  sandbox isolation, dependency pinning, audit and no automatic adoption.
- **Current evidence:** vNext discovery, knowledge, evaluation, sandbox,
  DevAgent/adoption modules; Root forces network off; stores are not
  coordinated with Kernel.
- **Gaps / history:** provenance verification, all-store recovery, connected
  adoption and independent integration evidence incomplete.

## `SWARM` — Swarm Intelligence

- **Purpose / objective:** coordinate multiple agents or nodes where collective
  behavior is measurably useful and safe.
- **Scope / requirements:** swarm core/coordinator/roles; decomposition and
  task allocation; collective planning; World/Gameplay/Government Agents;
  collective memory/shared knowledge; consensus and collective decisions;
  swarm learning/performance analysis/evolution.
- **Components / architecture:** membership and trust; role registry; planner/
  scheduler; task protocol; scoped knowledge exchange; consensus policy;
  coordinator failover; outcome/health and evolution proposal.
- **Interfaces, I/O, ownership:** accepts versioned bounded tasks and agent
  capability attestations; emits proposals/results with member provenance.
  Domain owners retain their state; Swarm owns coordination state only.
- **Interactions / dependencies:** Agent Factory/Civilization, GAL-NET,
  Intelligence, Core contracts and Shared Infra.
- **Stages:** local deterministic simulation → authenticated membership →
  durable task coordination → partition/rejoin and conflict handling → bounded
  multi-node collective learning.
- **Acceptance / verification:** membership auth, task idempotency, fairness/
  bounds, consensus safety/liveness where applicable, Byzantine/malicious-node
  tests, partition/rejoin, durable recovery, performance and privacy.
- **Security / ops:** least privilege, no majority authority over financial/
  legal actions, rate/resource limits, member revocation and safe degraded mode.
- **Current evidence:** historical local process/polling files and bounded agent
  code; no verified distributed swarm.
- **Gaps / history:** original V125–V140 full spec and prior detailed audit are
  unresolved; local HTTP and fixed ports do not prove distributed behavior.

## `META-EVOL` — Meta-Evolution

- **Purpose / objective:** safely improve Galaxy architectures, agents and
  evolution procedures under canonical governance.
- **Scope / preserved concepts:** Collective Consensus; Swarm Genetic Evolution;
  Self-Model; Will; Meta-Will; Meta-Evolution Loop; JS Mutation; Proposal
  Engine; Auditor; Patcher. Also impact analysis, risk evaluation, controlled
  modification, verification, rollback and evolution history.
- **Components / architecture:** evidence/telemetry inputs; proposal engine;
  affected-system/dependency analysis; threat/legal/resource risk assessor;
  immutable candidate artifact; sandbox; independent auditor/reviewer;
  verification runner; authorization gate; integration manager; rollback and
  history registry.
- **Interfaces, I/O, ownership:** accepts a scoped change and source evidence;
  outputs proposal, diff, impact/risk, test and review records. Target subsystem
  owns integrated source/state; Meta-Evolution owns proposal history.
- **Interactions / dependencies:** Self-Dev, TI, Provider, Shared Infra,
  subsystem owners and AGENT-FACTORY.
- **Stages:** historical concept inventory → proposal-only → isolated
  reproducible experiment → independent verification/review → authorized
  rollback-capable integration.
- **Acceptance / verification:** exact artifact digest; reproducible build/test;
  adversarial/sandbox escape tests; policy invariants; measured benefit and
  regression; valid restore and complete history.
- **Security / ops:** never mutate canonical source/state directly; no
  self-approval, authority expansion or hidden credentials; disallow unbounded
  loops and unsafe generated execution.
- **Current evidence:** historical V52–V62 pieces and gated TI adoption
  components; no complete safe chain.
- **Gaps / history:** absent original spec; historical V62 patch rollback does
  not demonstrate restoration of the mutated target value.

## `SELF-DEV` — Autonomous Self-Development System

- **Purpose / objective:** coordinate development of every subsystem using
  canonical scope and evidence, not optimize solely for the Control Plane.
- **Scope / requirements:** Master Plan/directive/subsystem specs/roadmap;
  feature/dependency/milestone/acceptance registry; versioning; complete
  whole-ecosystem feature discovery from specifications, repository source,
  tests, runtime evidence and authorized external evidence; traceability from
  every feature to source/evidence and back; dependency mapping; implementation
  status and missing-capability detection; roadmap/backlog/task discovery,
  prioritization/decomposition/assignment; internal analyst/architect/developer/
  tester/reviewer teams, message bus and orchestrator; later Native Internal
  Source-Writing Executor; verification, independent review, integration/
  rollback; durable task ledger/checkpoints/recovery/continuous controller;
  continuous roadmap updates and ecosystem evolution.
- **Feature traceability:** `F-SELF-001`–`F-SELF-005`; `F-SELF-005` is the
  separate later DEV-009 executor, not part of current DEV-007 capability.
- **Components / architecture:** spec ingestor and schema validator; evidence
  registry; analyzer/index; deterministic roadmap/dependency engine; task
  ledger/scheduler; role agents and bus; capability router; isolated executor;
  test/review pipeline; integration/rollback; checkpoint/recovery and telemetry.
- **Interfaces, I/O, ownership:** consumes canonical docs and repo facts;
  produces versioned tasks, scoped patches, evidence/review/integration records
  and updated roadmap. Canonical specification authority remains in versioned
  docs; Control Plane state references, not silently overrides, them.
- **Interactions / dependencies:** all domains, Provider, Shared Infra and
  platform lifecycle.
- **Stages:** DEV-007 specifications → DEV-008 ingestion/reconciliation →
  safe internal tools → DEV-009 executor → DEV-010 controlled autonomous
  ecosystem development.
- **Acceptance / verification:** traceable source lines/digests, stable IDs,
  dependency-cycle checks, scope isolation, crash recovery, independent review,
  rollback and proof that ordinary tasks can continue under standing policy
  while sensitive operations remain gated.
- **Security / ops:** no task self-authorization, isolated workspaces, exact
  scope, resource budgets, secret protection, uncertainty fencing and human
  stop/incident response.
- **Current evidence:** engineering team, roadmap engine, ledger, checkpoint,
  adapter/controller/runtime components exist; capability and acceptance are
  partial.
- **Gaps / history:** the Control Plane ingests this canonical document set,
  but complete dependency declarations and feature-level contract traceability
  remain unresolved and DEV-008 has not been independently accepted. No native
  internal source-writing executor is supplied; DEV-009 and DEV-010 remain
  later, separately gated milestones.

## `PLATFORM` — Platform & Developer Ecosystem

- **Purpose / objective:** provide secure interfaces and delivery infrastructure
  for humans, developers, agents and products.
- **Scope / requirements:** web/Android/mobile clients; dashboard/admin/
  developer/agent interfaces; API gateway/public and private APIs/WebSocket;
  user management/subscriptions; plugin/extensions/external integrations;
  developer SDK/docs; build/deployment/version/update distribution and
  distributed infrastructure.
- **Components / architecture:** client apps; API/auth gateway; realtime
  gateway; admin/developer console; extension registry/sandbox; SDK/docs;
  artifact/build/release/update services.
- **Interfaces, I/O, ownership:** versioned authenticated APIs and client
  protocol; Platform owns client/session/release metadata while domain services
  own domain data.
- **Interactions / dependencies:** Human-AI, Core, Shared Infra, Galaxy Network,
  Product/Game Factories.
- **Stages:** API contracts → authenticated web/API → Android/mobile → SDK/
  plugins → staged deploy/update/rollback.
- **Acceptance / verification:** auth, compatibility, accessibility, security,
  offline/error behavior, WebSocket reconnect, upgrade/rollback, client E2E and
  supply-chain checks.
- **Security / ops:** public/private separation, rate limits, session/CSRF/
  CORS policy, extension sandbox, signed releases and incident response.
- **Current evidence:** local HTTP and loopback engineering API exist; full
  client ecosystem not established.
- **Gaps / history:** no verified complete web/Android/realtime product.

## `SHARED-INFRA` — Shared Infrastructure, Security & Scaling

- **Purpose / objective:** provide reusable security and operational primitives
  without erasing domain ownership.
- **Scope / requirements:** identity/authentication/authorization/roles/
  permissions; credential vault/encryption/audit/trust; data/schema registries;
  storage/event/synchronization/backup/recovery/integrity/retention; resource
  scheduling and compute/storage/network/AI usage management; capacity planning,
  monitoring/observability, governance/policy, operations, horizontal/distributed
  scale.
- **Components / architecture:** identity and policy service; key/secret
  management; schema/catalog; durable event/data adapters; resource scheduler;
  audit/telemetry; backup/restore orchestration; incident/capacity manager.
- **Interfaces, I/O, ownership:** versioned SDK/service contracts, access
  decisions and telemetry. SHARED-INFRA owns and operates shared credential/key
  custody and cryptographic-operation services, not domain identity authority.
  GAL-NET alone owns Galaxy Network node identity records and identity lifecycle
  decisions; the key service stores/manages node private material only under
  owner/GAL-NET authorization. Domain stores and identity source-of-truth
  records remain domain-owned; shared registries hold references/metadata only.
- **Interactions / dependencies:** every subsystem; foundational dependency,
  but services should fail independently when safe.
- **Stages:** threat model and identity → secret/audit/schema → durable
  service/recovery → capacity/observability → multi-node consistency and scale.
- **Acceptance / verification:** authz negative tests, key rotation/revocation,
  audit completeness, schema migration, backup restore, chaos/failure,
  resource exhaustion, data deletion, least privilege and multi-node tests.
- **Security / ops:** defense in depth, encrypted at rest/in transit, key
  separation, immutable audit, SLO/alerts, incident/runbooks and safe degraded
  operation.
- **Current evidence:** local auth, policy, persistence, backup and monitoring
  components exist.
- **Gaps / history:** no system-wide consistent backup, distributed identity,
  capacity or security qualification.

## `GALAXY-ECON-EXT` — External Economic Activity & Autonomous Business Operations

- **Purpose / objective:** ultimately support sustainable real external
  economic activity, lawful product/service commercialization and contribution
  to Galaxy’s own authorized development funding.
- **Feature traceability:** `F-EXT-001` external market intelligence;
  `F-EXT-002` commercialization; `F-EXT-003` business/customer/sales operations;
  `F-EXT-004` authorized channels and payment integrations; `F-EXT-005`
  accounting/compliance/reserves/reinvestment; `F-EXT-006` enterprise and
  market expansion; `F-EXT-007` Galaxy cost coverage and sustainable funding;
  `F-EXT-METRIC-001` independently evidenced external performance metrics.
- **Scope / requirements:** external market discovery, demand/competitor/
  opportunity/customer/pricing research and market entry; marketable software/
  apps, games, digital entertainment, AI services/subscriptions, SaaS/APIs,
  automation, digital content and other lawful products; product delivery,
  maintenance/support; opportunity evaluation/business plans/strategy/customer
  acquisition/sales/marketing/CRM/orders/contracts/delivery/support/refunds/
  disputes/analytics; authorized marketplaces/e-commerce/payment/B2B/partner/
  supplier/invoicing/accounting/business APIs; revenue/expense/cash flow/P&L/
  reserves/tax/compliance/payout/reconciliation/reporting/reinvestment;
  enterprise/portfolio/market/partnership/production-network expansion;
  sustainable funding for inference, compute, storage, network and product
  development.
- **Components / architecture:** market intelligence and provenance ledger;
  opportunity/business planner; legal identity/authority registry references;
  product portfolio/release and channel adapters; CRM/order/contract/
  fulfillment/support/refund; partner/provider gateway; accounting/reconciliation
  and tax workflow; reserve/risk manager; self-financing allocator; independent
  audit/evidence store.
- **Interfaces, I/O, ownership:** each transaction names legal entity, authorized
  representative, jurisdiction, account/provider, permission, limit, purpose
  and external evidence reference. It ingests sourced market/customer/partner
  facts and emits proposals/authorized orders and reconciled results. The legal
  entity/owner and licensed partners own contractual/account authority; external
  ledger and evidence owners are explicit. AI has no assumed legal-person
  status.
- **Interactions / dependencies:** `ECON`, `PRODUCT-FACTORY`, `FIN-PLATFORM`,
  `TECH-INTEL`, `HUMAN-AI`, `SELF-DEV`, `PLATFORM`, `SHARED-INFRA` and human
  owners/authorized representatives.
- **Stages:** `EXT-01` External Market Intelligence; `EXT-02` Product
  Commercialization; `EXT-03` Customer Acquisition and Sales; `EXT-04` Payment
  and Revenue Infrastructure; `EXT-05` Autonomous Business Operations;
  `EXT-06` Financial Management and Compliance; `EXT-07` Sustainable Revenue
  Generation; `EXT-08` Galaxy Self-Financing; `EXT-09` Autonomous Business
  Expansion; `EXT-10` Diversified External Economic Civilization. Detailed gates
  are in `MILESTONE_AND_ACCEPTANCE_MATRIX.md`.
- **Acceptance / verification:** independently verify real external revenue,
  recurring revenue, operating expenses, gross/net profit, cash reserves, CAC,
  LTV, product profitability, business survival, revenue diversification,
  reinvestment rate and share of operational costs covered by external revenue.
  Require currency/period/entity/account provenance, settlement and ledger
  reconciliation, customer evidence, refunds/chargebacks and independent audit.
  Simulation/test-mode/caller claims never satisfy this.
- **Legal / security / operations:** operate through authorized human owners,
  legal entities, contractual arrangements, payment providers and licensed
  financial partners. Determine jurisdiction-specific compliance, accounting/
  tax, consumer protection, privacy, IP/license and commercial-risk ownership.
  A0–A2 local autonomy cannot bind an entity. Routine reversible operations can
  eventually be autonomous only within explicit permission/resource caps.
  Separate authorization remains for entity creation, binding contracts, debt,
  significant expenditures, regulated activity, legal/tax filings, ownership/
  financial authority changes and irreversible external actions. Ensure
  purpose-bound delegated authority, audit, dispute/refund handling, reserve
  floors, liquidity and exposure limits, stop controls and incident response.
- **Current evidence:** Stage 6 and finance APIs provide local/simulated/
  sandbox components; product and sales policies expressly disallow external
  publication/payments in current modes. No external revenue, live customer
  operations or autonomous business capability demonstrated.
- **Gaps / history:** this is a proposed explicit subsystem; original Stage 6
  specs do not establish it. Legal entity/owner/jurisdiction, partner contracts,
  product/channel, evidence standards, budgets, tax and compliance owners are
  unresolved. Never treat `FIN-PLATFORM` or `ECON` alone as implementation.

### External-economy autonomy and metric boundaries

Routine tasks may progress without permanent per-task approval only after a
legal owner has granted a standing, revocable capability contract that defines
entity/account, permitted actions, markets, counterparties, data scope, unit/
transaction/daily/aggregate limits, reserves, review triggers and emergency
stop. Binding terms and exceptional actions are routed to separate authorization.

Report at least: `external_revenue`, `recurring_revenue`, `operating_expenses`,
`gross_profit`, `net_profit`, `cash_reserves`, `customer_acquisition_cost`,
`customer_lifetime_value`, `product_profitability`, `business_survival_rate`,
`revenue_diversification`, `reinvestment_rate`, and
`operating_cost_coverage_by_external_revenue`. Each metric distinguishes
actual/settled, accrued, pending, disputed, refunded, forecast and simulated
values. Definitions and accounting periods are versioned; no single favorable
metric overrides liquidity, loss or compliance gates.

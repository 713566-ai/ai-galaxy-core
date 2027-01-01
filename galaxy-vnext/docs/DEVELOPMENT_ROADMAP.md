# AI Galaxy Development Roadmap

**Roadmap ID:** `GALAXY-ROADMAP` **1.3.0**  
**Canonical objective:** `GLOBAL_MASTER_PLAN.md`  
**Directive:** `MASTER_DEVELOPMENT_DIRECTIVE.md`  
**Registry:** `FEATURE_REGISTRY.md`  
**Status:** dependency-aware target sequence, not an implementation claim or
authorization. The Master Plan is whole-ecosystem scope.

## Roadmap rules

- Every work item maps to stable requirement, subsystem and milestone IDs.
- Capability lifecycle states are defined only by
  `MASTER_DEVELOPMENT_DIRECTIVE.md` § “Canonical capability lifecycle”:
  `SPECIFIED` → `PLANNED` → `IMPLEMENTED` → `VERIFIED_BOUNDED` → `INTEGRATED`
  → `OPERATIONALLY_QUALIFIED`. Roadmap row labels such as `IN_PROGRESS`,
  `BLOCKED`, `PARTIAL`, `ACCEPTED`, `AUTHORIZED`, and `DEFERRED` are work/gate
  decisions, not capability states and do not imply lifecycle transitions.
- Historical generations, source existence, local tests, integration,
  independent review and production evidence remain distinct.
- A blocked gate blocks its dependents, not independent safe research/spec work.
- Phase 7.3-R is **NO-GO**. Autonomous civilization cycles remain disabled.
- Stage 6, financial abstractions and generated products are not real external
  economic activity.
- `GALAXY-DEV-007` is specification only; `DEV-008` Control Plane integration,
  `DEV-009` native source-writing executor and `DEV-010` controlled autonomous
  development are separate milestones.
- No schedule date is a promise. Reforecast from accepted evidence and actuals.

## Historical generations (not current capability status)

| Generation | Reconciled evidence | Mapping |
| --- | --- | --- |
| Early/V-Core and Core V1–V148 | Versioned source and generated artifacts exist; original complete specifications absent; names span different prototypes. | Concepts only, per historical reconciliation. |
| V52–V62 | Separate consensus, swarm-evolution, self-model/will, rule adaptation and mutation/audit/patch source. Full safe loop not established. | `META-EVOL`, `AI-INTEL`, `SWARM`. |
| V125–V140 | Local polling/process coordination and goal/planner/world/game/government/memory modules. No distributed acceptance. | `SWARM`, `UNIVERSE`, `AGENT-CIV`, `AI-INTEL`. |
| V141–V148 | Game Factory and game/genre/species source; no verified vNext product pipeline. | `GAME-FACTORY`. |
| Economic Stages 6.0–6.9 | vNext local/simulated components and bounded tests; original complete stage specs absent. | `ECON`, `FIN-PLATFORM`, proposed `GALAXY-ECON-EXT`. |
| C18–C20 | Bounded deterministic organization/social/economic simulation tests. | `AGENT-CIV`; not the full C1–C20 contract set. |

## Whole-ecosystem workstream registry

The “Current status” column below is an evidence/workstream summary, not the
feature lifecycle. Canonical specification of a workstream does not establish
implementation or operational readiness. Feature lifecycle states are recorded
in `FEATURE_REGISTRY.md`; component-level evidence and gaps remain in
`IMPLEMENTATION_STATUS.md`.

| Subsystem ID | Workstream / next acceptance | Dependency anchor | Current status |
| --- | --- | --- | --- |
| `GAL-CORE` | Core command/event/world/runtime and recovery (`GAL-CORE-01`, `GAL-CORE-02`). | `SHARED-INFRA` | PARTIAL; Phase 7.3-R NO-GO. |
| `AI-INTEL` | Intelligence, reasoning, goals and memory (`AI-01`). | `GAL-CORE`, `AI-PROVIDER` | PARTIAL. |
| `AI-PROVIDER` | Authorized provider/model registry, routing and quotas (`AI-01`). | `SHARED-INFRA` | PARTIAL; no live inference qualification. |
| `AGENT-CIV` | Agent identity, organizations, social/economic contracts (`CIV-01`). | `GAL-CORE`, `AI-INTEL` | PARTIAL; C1–C20 mapping incomplete. |
| `AGENT-FACTORY` | Agent/team create-train-evaluate-evolve factory (`AGENT-FACTORY-01`). | `AI-INTEL`, `AGENT-CIV` | PROPOSED. |
| `UNIVERSE` | Persistent deterministic universe/world (`UNIVERSE-01`). | `GAL-CORE` | PARTIAL state only. |
| `GAME-FACTORY` | vNext game/civilization lifecycle (`GAME-01`). | `PRODUCT-FACTORY`, `UNIVERSE` | PARTIAL historical evidence only. |
| `PRODUCT-FACTORY` | Product/service lifecycle (`PRODUCT-01`). | `TECH-INTEL`, `AI-PROVIDER`, `PLATFORM` | PARTIAL local modules. |
| `ECON` | Stages 6.0–6.9 internal economy (`ECON-01`). | `GAL-CORE`, `AGENT-CIV` | PARTIAL local/simulated components. |
| `FIN-PLATFORM` | Authorized licensed-partner financial interfaces (`EXT-04` prerequisite). | `SHARED-INFRA`, `GALAXY-ECON-EXT` | PARTIAL local/sandbox abstractions. |
| `GAL-NET` | Independent P2P/mesh, VPN, onion and multi-transport routing (`NET-01`–`NET-04`). | `SHARED-INFRA`; no Kernel dependency | PARTIAL: existing authenticated IP/UDP network plus NET-04 abstraction/manager integrated in runtime; VPN/onion and alternative physical adapters remain unimplemented/unqualified. |
| `HUMAN-AI` | Identity, collaboration, communities and participation (`PLATFORM-01`, `EXT-03`). | `PLATFORM`, `SHARED-INFRA` | PARTIAL foundation only. |
| `TECH-INTEL` | Evidence-backed technology integration (`TECH-01`). | `SHARED-INFRA`, `SELF-DEV` | PARTIAL; Root network disabled. |
| `SWARM` | Authenticated distributed collective system (`SWARM-01`). | `AGENT-FACTORY`, `GAL-NET` | Historical prototypes; distributed capability unverified. |
| `META-EVOL` | Audited sandboxed system evolution (`META-01`). | `SELF-DEV`, security, rollback | GATED. |
| `SELF-DEV` | Whole-ecosystem feature discovery/traceability, capability-gap detection, task lifecycle, internal teams and continuous roadmap (`F-SELF-001`–`F-SELF-005`; `GALAXY-DEV-007` through `-010`). | All subsystem contracts | PARTIAL components; DEV-009 executor and DEV-010 autonomy are later gated milestones. |
| `PLATFORM` | Client/developer ecosystem (`PLATFORM-01`). | `HUMAN-AI`, `SHARED-INFRA` | PARTIAL local API. |
| `SHARED-INFRA` | Security/data/resource/observability/recovery (`FOUNDATION-01`). | `GAL-CORE` and subsystem owners | PARTIAL components; no whole-system qualification. |
| `GALAXY-ECON-EXT` | External economic activity/self-financing (`EXT-01`–`EXT-10`). | `ECON`, `PRODUCT-FACTORY`, `FIN-PLATFORM`, `HUMAN-AI` | PROPOSED; no external revenue or autonomous operations. |

## Program milestones

| ID | Objective and scope | Prerequisites / dependencies | Deliverables | Acceptance and evidence | Blockers / status | Next |
| --- | --- | --- | --- | --- | --- | --- |
| `GALAXY-DEV-007` | Reconcile canonical Global Master Plan v1.2.0, directive, 18 domains plus `GALAXY-ECON-EXT`, distributed node civilization, registries, dependency/interaction/acceptance maps and history. | User-approved scope; repository and historical evidence inventory. No code/control-plane dependency. | This canonical doc set; explicit unresolved facts; stable IDs and v1.2 change policy. | All domains/capabilities trace to exact spec sections/feature IDs; original-history claims evidence-backed; internal consistency and doc validation. | **IN PROGRESS — specification only** until independent review/acceptance. Does not enable autonomy. | `GALAXY-DEV-008` |
| `GALAXY-DEV-008` | Programmatically ingest/validate/reconcile canonical Plan and roadmap in Control Plane. | DEV-007 reviewed/accepted; stable schemas/IDs. | Versioned parser/schema, source digests, traceable findings, dependency graph, status/evidence import and migration. | Malformed/stale/ambiguous docs fail closed; stable references; generated tasks preserve source trace; tests and independent review. | **IMPLEMENTATION PRESENT; NOT ACCEPTED.** Ingestor and regression suites exist; dependency grammar, catalog reconciliation and feature-contract traceability remain blocked; independent review and milestone acceptance are open. | DEV-009; subsystem implementation gates |
| `GALAXY-DEV-009` | Build native internal source-writing executor. | DEV-008; Phase 7.3-R/core gates; approved task capability model, workspaces, verifier/reviewer/recovery. | Isolated executor, scoped tools, checkpoints, verification, review, integration/rollback and audit. | Scope escape, crash recovery, exact digest approval, deterministic tests and security review; no secret/public/external authority. | **PLANNED, NOT IMPLEMENTED.** | DEV-010 |
| `GALAXY-DEV-010` | Controlled autonomous development of the entire ecosystem. | DEV-009 accepted; per-domain prerequisites and legal/security/financial policies. | Standing task policies, safe continuous controller, all-domain task dispatch and roadmap update loop. | Routine tasks proceed under policy; sensitive operations remain separately authorized; fault, abuse, recovery, review and system-level acceptance. | **PLANNED, NOT AUTHORIZED.** | Domain-specific continuous evolution |
| `GAL-CORE-01` | Close core command, persistence, lifecycle and Phase 7.3-R recovery. | Current Kernel/ingress contracts; independent reviewers. | Coordinated backup or evidence-backed alternative, retention gap recovery, writer-safe rollout, Root/Supervisor/API lifecycle. | Unified Phase 7.3-R PASS with direct evidence; recovery and crash matrix. | Phase 7.3-R **NO-GO**; DEV-006 bounded improvements do not close gate. | `GAL-CORE-02`, domain contracts |
| `GAL-CORE-02` | Version core/world/event schemas; multi-world and runtime contract. | `GAL-CORE-01`; owner/version/migration rules. | World/entity registries, discrete time, causal event graph, API/WebSocket and recovery contracts. | Deterministic replay, migration/rollback, resource limits, lifecycle integration. | PLANNED; full multi-world not verified. | Universe, Agent Civ, Economy |
| `FOUNDATION-01` | Shared identity, policy, data/schema, keys, resource limits, observability and recovery. | Core contracts and threat models. | Versioned reusable services and owner-specific adapters. | Authz negative tests, recovery, key lifecycle, least privilege and safe degradation. | PARTIAL components; no system-wide qualification. | All subsystem integrations |
| `CIV-01` | Agent Civilization and governance integration. | Core gates, data/event contracts, shared identity and Agent Factory specs. | C1–C20 map; durable identity/memory/social/governance path. | Contract-level test coverage, deterministic/replay/recovery and authority boundaries. | PARTIAL; C1–C20 evidence matrix incomplete. | Agent Factory, Swarm |
| `UNIVERSE-01` | Persistent deterministic universe and world simulation. | Core multi-world schema, RNG, persistence and resource planning. | Cosmos/planet/ecology/species/civilization/navigation/logistics subsystems. | Seed reproducibility, conservation, causal history, multi-world recovery and scale. | PARTIAL state only. | Economy, Game Factory |
| `AI-01` | Intelligence, memory and provider/model management. | Shared identity/secrets, data policy, core task contracts. | Memory layers, model capability registry/router, learning/retrieval. | Provenance, privacy, benchmarks, cost/quota, failover and recovery evidence. | PARTIAL modules; no live inference qualification claimed. | Agent Factory, Self-Dev |
| `AGENT-FACTORY-01` | Independent factory for agents, specialization, training and teams. | AI-01, CIV-01, sandbox/security and task/benchmark definitions. | Generator/templates, training/evaluation, evolution/version/rollback, team/population manager. | Reproducibility, held-out benchmarks, safety, rollback and no capability escalation. | PROPOSED; no accepted complete factory. | Swarm and ecosystem agents |
| `ECON-01` | Integrate internal Economic Stages 6.0–6.9. | Core command/event, CIV-01, persistence/financial permissions. | Simulated production/markets/ledger/trade/venture and exact 6.7 cycle. | Conservation, replay, reserves/risk/authorization, correct local/simulated labels. | PARTIAL local modules; no real external payments. | Product, Fin Platform, Ext Economy |
| `PRODUCT-01` | Product/Service Factory lifecycle. | TI, provider, sandbox, platform and product criteria. | Research/spec/build/test/release/support/analytics/portfolio. | License/security/quality/accessibility/reproducibility/rollback. | Local factory exists; complete lifecycle not verified. | External product commercialization |
| `GAME-01` | vNext Game Factory/Game Civilization. | Product-01, Universe-01, Agent Factory, platform sandbox. | Game Brain/DNA/templates/generation/game systems/evolution/testing/publishing lifecycle. | Isolated deterministic generation, quality/balance, security/license, release and rollback. | Historical V141–V148 only; vNext acceptance missing. | Platform and external commercialization |
| `TECH-01` | Technology Intelligence and Integration Factory. | Shared provenance/security, repository sandbox, Self-Dev contracts. | Source registry, repository analysis, license/security/dependency, proposals and rollback. | Provenance/reproducibility, no implicit execution/network, safe adoption and store recovery. | PARTIAL local; root network disabled. | Infrastructure/engineering |
| `NET-01` | Independent P2P/mesh and connectivity architecture. | Shared identity/keys, threat model, platform constraints. | Node identity/discovery/DHT/mesh/NAT/relay/routing/recovery. | Authenticated multi-node, partition/rejoin/abuse and independent runtime tests. | PROPOSED; not verified. Must not depend on Kernel. | NET-02/03; Swarm |
| `NET-02` | Galaxy VPN mode. | NET-01; separate VPN threat model and gateway authority. | Client/gateway/tunnels/interfaces/segments/routing/reconnect/health. | Encryption, isolation, routing and leak tests; operator/gateway exposure documented. | PROPOSED. VPN is not anonymity. | Platform/Swarm usage |
| `NET-03` | Galaxy Tor/onion mode. | NET-01; privacy threat model and independent crypto/security review. | Multi-hop circuits, relay roles/discovery/rotation, metadata minimization. | Adversarial relay and traffic-correlation/leakage study; no absolute anonymity claim. | PROPOSED. | Privacy-qualified services |
| `NET-04` | Alternative physical transports and transport management. Define adapter contract `send(nodeId, data)`, `receive()`, `discover()`, `capabilities()`; implement Transport Manager for capability-aware selection, concurrent paths, failover, health and cost/reliability/latency/energy trade-offs. Initial adapter qualification covers IP/UDP and LAN, then Android BLE/Classic and Wi-Fi Direct, then Linux/bridge-based SDR/LoRa/radio and other supported local channels (NFC/infrared). | `NET-01`; GAL-NET identity/security and platform adapter contracts; hardware, permissions, OS APIs and regional radio compliance where applicable. | Versioned transport SPI, adapter lifecycle/health, manager policy, capability inventory, fallback/multipath scheduler, platform bridge contracts and test adapters. | Contract conformance; authenticated peer binding; fragmentation/backpressure; failover/recovery; simultaneous-path ordering/deduplication; resource/power budgets; permission denial and unavailable-hardware tests; real-device qualification per adapter. | PARTIAL IMPLEMENTATION VERIFIED: transport SPI, capability-aware manager and live IP/UDP adapter integrated into Composition Root, standalone runtime and outbound Agent Factory/Swarm bridge; manager receive/failover and bounded UDP buffering tested. CI: 137/137 canonical tests, Phase 7.1 10/10 and Domain 4 + Network workflow passed. Android BLE service discovery plugin is source-level only and not Gradle/device-qualified; it does not carry GAL-NET frames or register as an adapter. Capacitor generated Gradle files/dependencies must be restored before build qualification. BLE data transport, Bluetooth Classic, Wi-Fi Direct, SDR/LoRa/radio, NFC/infrared adapters and physical-device qualification remain pending. | Implement platform bridge contracts and qualify first physical non-IP adapter when Android component/Linux hardware node is available. |
| `NET-05` | Swarm Device Control: future owner-authorized device registration/identity/capabilities, scoped commands, telemetry, device coordination and swarm operations for drones, robots and other API-controllable platforms; local device networks, authorized relaying and explicitly granted resources. | `NET-01`, GAL-NET identity/security, owner-consent and capability grants, `SWARM-01`, Agent Civilization contracts, and actual device APIs/hardware/platform adapters. | Swarm Device Layer and Swarm Coordination contracts; device identity/profile/capability model; command/telemetry and failure/reconfiguration interfaces; platform/API integration boundaries. | Owner consent and revocation; authenticated device identity; least-privilege command authorization; telemetry provenance; safe failure/degraded behavior; multi-device coordination evidence; real-hardware qualification per platform. | **DEFERRED — non-priority; specification only. Not in the current implementation queue. No code or device-control implementation is authorized by this roadmap entry.** | Revisit only when separately prioritized and required hardware/API access is available. |

| `NODE-CIV-01` | Distributed Galaxy Node Civilization: authenticated owner-controlled nodes, capability/resource profiles, complementary dynamic roles, DHT and mutual resource/service discovery, distributed compute/inference/agent/storage/development, delegated workloads, knowledge/results, dynamic topology and fault tolerance. | `GAL-NET`, `SHARED-INFRA`, `SWARM`, `AI-PROVIDER`; development execution additionally depends on DEV-009. | DNC-01 contracts and owner-grant/resource/task schemas; replaceable coordinator/bootstrap roles. | Multi-node identity, owner grant/revoke, discovery alternatives, role leases, partition/rejoin, data locality, workload integrity and fault reassignment evidence. | PROPOSED; no verified distributed node civilization. | Enable only per accepted capability and owner grant. |
| `SWARM-01` | Distributed swarm intelligence. | Agent Factory/CIV, NET-01, task and trust contracts. | Coordinator/roles/allocation/planning/collective memory/consensus/evolution. | Multi-node partition/adversarial/durable task/recovery tests. | Historical prototypes only; no distributed guarantee. | Controlled networked civilization |
| `META-01` | Governed Meta-Evolution. | Self-Dev, sandbox, reproducible build/test, reviewer and rollback. | Proposal → impact/risk → audit → controlled patch → verify → authorize → integrate/rollback. | Exact artifact evidence, independent review, escape/failure tests and history. | GATED; historical chain incomplete. | Future controlled evolution |
| `PLATFORM-01` | Human/Developer/Client ecosystem. | Human-AI and API contracts; shared auth and platform runtime. | Web/Android/mobile/dashboard/admin/developer/agent APIs/SDK/plugins/update. | Accessible end-to-end flows, auth, realtime/offline, upgrade/rollback. | PARTIAL local HTTP; product clients not accepted. | Marketplace and civilization access |
| `EXT-01` | External Market Intelligence. | `GALAXY-ECON-EXT`, lawful data-access, provenance and jurisdiction mapping. | Market/customer/competitor/demand/pricing evidence and entry proposals. | Freshness/source/license/confidence tests; no unsupported market fact. | PROPOSED; no external operation demonstrated. | EXT-02 |
| `EXT-02` | Product Commercialization. | EXT-01; PRODUCT-01/GAME-01 accepted; IP/license/security and owner. | Marketable product catalog, price, channel, delivery/maintenance/support plan. | Artifact/release and customer-protection readiness evidence. | PROPOSED. | EXT-03 |
| `EXT-03` | Customer Acquisition and Sales. | EXT-02; consent/CRM/channel policy and legal authority. | Sales pipeline, CRM, marketing, order/contract/fulfillment/support/refunds/disputes. | Authorized channel, customer evidence, consent, SLA, refund/dispute handling. | PROPOSED; Stage 6.3 is local only. | EXT-04 |
| `EXT-04` | Payment and Revenue Infrastructure. | EXT-03; FIN-PLATFORM partner contract, legal entity/account and security. | Payment/e-commerce/B2B/marketplace integrations and settlement evidence. | Partner-confirmed signed transactions, replay protection, reconciliation/refund tests. | PROPOSED; no live route. | EXT-05/06 |
| `EXT-05` | Autonomous Business Operations. | EXT-02/03, delegated authority and budget/policy engine. | Routine reversible sales/order/delivery/support operations within caps. | Standing authority scoped; stop, exception, audit and recovery tests. | PROPOSED; autonomy not granted. | EXT-06 |
| `EXT-06` | Financial Management and Compliance. | EXT-04/05; qualified owner/accounting/tax/compliance partners per jurisdiction. | Revenue/expense/cashflow/P&L/reserves/payout/reconciliation/reporting workflows. | External records reconcile; compliance responsibilities and liabilities accepted. | PROPOSED; no compliance authority assumed. | EXT-07 |
| `EXT-07` | Sustainable Revenue Generation. | EXT-06; product/customer operation and risk gates. | Repeated verified sales, recurring revenue, margin/survival metrics. | Independent real-world accounting evidence; no simulation/test-mode counts. | PROPOSED. | EXT-08 |
| `EXT-08` | Galaxy Self-Financing. | EXT-07; reserve, risk, legal owner and resource-cost ledger. | Compute, model licensing/training/inference, storage, network and development cost forecast plus reinvestment proposal. | Coverage and liquidity thresholds met for stated periods; controlled allocations. | PROPOSED; Galaxy cannot self-authorize funds. | EXT-09 |
| `EXT-09` | Autonomous Business Expansion. | EXT-08; EXT-01/02/04/06, separate approvals for entity/contracts/material spend. | New ventures/markets/partners/product portfolios/production networks. | Per-market legal, demand, risk and capital evidence; stage-gated approval. | PROPOSED. | EXT-10 |
| `EXT-10` | Diversified External Economic Civilization. | Accepted EXT-01..09 plus long-term security/governance/recovery. | Diverse resilient external businesses and ongoing financing for Galaxy development. | Audited multi-period sustainability, diversification, resilience, policy compliance. | PROPOSED. | Continuous controlled evolution |
| `RELEASE-01` | Whole-system qualification. | All required subsystem gates, platform and legal/security policy. | Product DoD, platform matrix, runbooks, support, release evidence. | Independent system-level acceptance and explicitly authorized release decision. | NOT RELEASE READY. | Versioned operations |

## External-economic measurement and authorization

Preserved Stage 6.7 cycle: `OBSERVE → DISCOVER → EVALUATE → PRIORITIZE → APPROVE → ALLOCATE → ESTABLISH → MONITOR → LEARN → OPTIMIZE`.

For every EXT stage, metrics distinguish simulated, forecast, pending, settled,
disputed and refunded. At minimum report external and recurring revenue,
operating expenses, gross/net profit, cash reserves, CAC, LTV, product
profitability, business survival, diversification, reinvestment rate and
operational-cost coverage. Each requires period/currency/entity/account/source
and reconciliation.

No stage authorizes legal-entity formation, binding contracts, borrowing,
significant expenditure, regulated activity, tax/legal declarations, ownership
or authority changes, or irreversible external action. Those require separate
human/legal/partner authorization.

## Verification and update cadence

Every change records implementation and test evidence, risk, actual effort,
dependency changes and residual blockers. Rerun affected tests only unless the
milestone explicitly requires broader verification. Milestone date is not a
completion trigger. Control Plane ingestion is deferred to DEV-008.

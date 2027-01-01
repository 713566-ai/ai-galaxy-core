# AI Galaxy Feature Registry

**Registry version:** 1.3.0  
**ID policy:** IDs are permanent; retired items remain in history and are never
reused. Requirement status is not subsystem runtime status.

The **Lifecycle state** column uses only the canonical capability lifecycle in
`MASTER_DEVELOPMENT_DIRECTIVE.md` § “Canonical capability lifecycle”:
`SPECIFIED`, `PLANNED`, `IMPLEMENTED`, `VERIFIED_BOUNDED`, `INTEGRATED`, and
`OPERATIONALLY_QUALIFIED`. `SPECIFIED` means the canonical requirement exists;
it does not mean implementation is absent from every component, nor that any
implementation evidence has been accepted for this feature. `PLANNED` requires
an admitted work plan. Existing partial/component evidence remains documented
in `IMPLEMENTATION_STATUS.md`; it does not advance a feature without
feature-scoped evidence. Review, authorization and gating are separate
decisions, not lifecycle states.

| Feature ID | Subsystem | Feature / normative requirement | Lifecycle state |
| --- | --- | --- | --- |
| `F-CORE-001` | `GAL-CORE` | Kernel is sole owner/writer of canonical WorldState; all mutations pass authorized deterministic commands. | `VERIFIED_BOUNDED` |
| `F-CORE-002` | `GAL-CORE` | Deterministic RNG, discrete time/ticks, command queue and causal event envelope/log. | `SPECIFIED` |
| `F-CORE-003` | `GAL-CORE` | Entity/world registries, multi-world simulation and snapshot/WAL/replay lifecycle. | `SPECIFIED` |
| `F-CORE-004` | `GAL-CORE` | Root/Supervisor/API/WebSocket, lifecycle, monitoring, resource budgets and fault recovery. | `SPECIFIED` |
| `F-CORE-005` | `GAL-CORE` | Distributed execution and multi-node scale with partition/failure recovery. | `SPECIFIED` |
| `F-AI-001` | `AI-INTEL` | Reason, plan, choose, manage goals, learn, reflect and maintain a bounded self-model. | `SPECIFIED` |
| `F-AI-002` | `AI-INTEL` | Working/short-term/episodic/semantic/procedural/long-term/collective memory, graph, consolidation and retrieval. | `SPECIFIED` |
| `F-AI-003` | `AI-INTEL` | Experience learning, strategy adaptation and governed knowledge transfer. | `SPECIFIED` |
| `F-PROV-001` | `AI-PROVIDER` | Discover authorized providers/models, open/free/local/cloud options and capabilities. | `SPECIFIED` |
| `F-PROV-002` | `AI-PROVIDER` | Registry, adapters, unified interface, authorized account/auth/credential vault and lifecycle. | `SPECIFIED` |
| `F-PROV-003` | `AI-PROVIDER` | Benchmarks, task selection, routing, provider/model failover/fallback, rate/quota/cost/free-tier controls and health. | `SPECIFIED` |
| `F-AGENT-001` | `AGENT-CIV` | Identity, lifecycle, personality/DNA, needs, goals, motivation, skills, knowledge, memory/history and reputation. | `SPECIFIED` |
| `F-AGENT-002` | `AGENT-CIV` | Organizations, companies, factions, communities, government/councils and collective decisions. | `SPECIFIED` |
| `F-AGENT-003` | `AGENT-CIV` | Relationships, social/economic interactions, autonomy, learning and adaptation under policy. | `SPECIFIED` |
| `F-AFACT-001` | `AGENT-FACTORY` | Agent factory, architecture/DNA/template/role/personality/skill generation and configuration. | `SPECIFIED` |
| `F-AFACT-002` | `AGENT-FACTORY` | Training environments, skill/behavior training, feedback, competency evaluation and benchmarks. | `SPECIFIED` |
| `F-AFACT-003` | `AGENT-FACTORY` | Mutation/evolution, architecture/skill/strategy improvement, versioning and rollback. | `SPECIFIED` |
| `F-AFACT-004` | `AGENT-FACTORY` | Team generation/architecture/role distribution/optimization/evolution and population replacement, retirement and knowledge transfer. | `SPECIFIED` |
| `F-UNIV-001` | `UNIVERSE` | Universe/galaxy/star-system/star/planet/moon/asteroid generation and cosmic events. | `SPECIFIED` |
| `F-UNIV-002` | `UNIVERSE` | Terrain, ocean, atmosphere, climate/weather/geology, resources and biosphere/ecosystems. | `SPECIFIED` |
| `F-UNIV-003` | `UNIVERSE` | Species/organisms/genetics/selection/food chains/biodiversity/extinction and civilization formation. | `SPECIFIED` |
| `F-UNIV-004` | `UNIVERSE` | Exploration, colonization, settlements/cities, ships/stations/jump gates/navigation/logistics/interstellar infrastructure/history. | `SPECIFIED` |
| `F-GAME-001` | `GAME-FACTORY` | Game Brain/DNA/factory/templates, genre/concept/mechanics/world/narrative and procedural generation. | `SPECIFIED` |
| `F-GAME-002` | `GAME-FACTORY` | Game architecture, gameplay, NPC/quest/economy/multiplayer and creative loop. | `SPECIFIED` |
| `F-GAME-003` | `GAME-FACTORY` | Mutation, game species/civilization/ecosystem/evolution, tests, balancing and optimization. | `SPECIFIED` |
| `F-GAME-004` | `GAME-FACTORY` | Safe publishing, analytics, lifecycle, versioning and rollback. | `SPECIFIED` |
| `F-PROD-001` | `PRODUCT-FACTORY` | Opportunity/demand research, idea and product architecture; software/app/web/API factories. | `SPECIFIED` |
| `F-PROD-002` | `PRODUCT-FACTORY` | Digital products/services, automation, AI services and lawful content creation. | `SPECIFIED` |
| `F-PROD-003` | `PRODUCT-FACTORY` | Delivery, tests/QA, release/maintenance, analytics, evolution and portfolio management. | `SPECIFIED` |
| `F-ECON-001` | `ECON` | Preserve Stage 6.0–6.9 architecture: foundation, Business Brain, product factory, sales, finance, self-sustaining, learning, expansion, interstellar economy and global platform. | `SPECIFIED` |
| `F-ECON-002` | `ECON` | Simulated production/manufacturing/supply/logistics/warehouses/markets/demand/pricing/trade/contracts/transactions. | `SPECIFIED` |
| `F-ECON-003` | `ECON` | Business/enterprise, product, sales/marketing/customer relationship and internal financial planning/capital/risk. | `SPECIFIED` |
| `F-ECON-004` | `ECON` | Exact Stage 6.7 cycle, reserves/risk boundaries, capital deployment, venture formation and production-network expansion. | `SPECIFIED` |
| `F-FIN-001` | `FIN-PLATFORM` | Multi-currency accounts, identity, balances, transfers/payouts, payments/acquiring/recurring and banking APIs. | `SPECIFIED` |
| `F-FIN-002` | `FIN-PLATFORM` | Partner registry, licensed card issuers, virtual/physical card lifecycle, BTC/ETH monitoring and custody boundary. | `SPECIFIED` |
| `F-FIN-003` | `FIN-PLATFORM` | Accounting, financial agents/planning/cash-flow/risk/fraud/compliance/analytics/business finance APIs. | `SPECIFIED` |
| `F-NET-001` | `GAL-NET` | Independent node identity, P2P peer discovery/DHT/registry, mesh, direct/NAT/relay routing, topology and recovery. | `SPECIFIED` |
| `F-NET-002` | `GAL-NET` | VPN clients/gateways, encrypted tunnels/interfaces, routing/private segments, multi-node/relay/device/site links, reconnect, access and health. | `SPECIFIED` |
| `F-NET-003` | `GAL-NET` | Tor-like multi-hop onion circuits, layered encryption, entry/middle/exit roles, rotation/discovery, metadata and correlation risk mitigation. | `SPECIFIED` |
| `F-NET-004` | `GAL-NET` | E2E encryption, key/node authentication, trust, secure messaging, isolation, audit, threat detection, relay reputation/governance. | `SPECIFIED` |
| `F-NET-005` | `GAL-NET` | Capability-aware transport abstraction and Transport Manager: normalized send/receive/discover/capabilities contract; IP/UDP, Bluetooth BLE/Classic, Wi-Fi LAN/Direct/ad-hoc, supported SDR/LoRa/radio, NFC/infrared adapters; selection, multipath, failover, health, cost/latency/reliability/energy policy and platform capability reporting. | `PARTIAL`: IP/UDP abstraction, manager and runtime integration implemented/CI-verified; non-IP physical adapters and device qualification pending. |
| `F-NODE-001` | `GAL-NET` / `SHARED-INFRA` | GAL-NET authoritative node identity record and lifecycle; owner-controlled capability/resource profile and revocable resource/service-sharing grants; SHARED-INFRA key custody/operations only under owner/GAL-NET authorization. | `SPECIFIED` |
| `F-NODE-002` | `GAL-NET` / `SWARM` | Complementary node roles, signed capability advertisement, role suitability and dynamic lease-based role assignment/revocation. | `SPECIFIED` |
| `F-NODE-003` | `GAL-NET` / `SHARED-INFRA` | Peer/DHT and mutual capability, resource and service discovery, alternate discovery paths, dynamic topology and partition/rejoin. | `SPECIFIED` |
| `F-NODE-004` | `SWARM` / `SHARED-INFRA` | Owner-authorized distributed compute, AI inference, agent execution, storage and development; workload placement, bounded delegation, result and knowledge exchange. | `SPECIFIED` |
| `F-NODE-005` | `GAL-NET` / `SWARM` / `SHARED-INFRA` | Fault-tolerant distributed workload lifecycle with health-aware reassignment, retry/deduplication, data locality, integrity and recovery. | `SPECIFIED` |
| `F-HUMAN-001` | `HUMAN-AI` | Human identity/profile/authentication/spaces/history/preferences/subscriptions and agent communication. | `SPECIFIED` |
| `F-HUMAN-002` | `HUMAN-AI` | Shared projects/workspaces, assistants, social graph, communities, reputation and relationships. | `SPECIFIED` |
| `F-HUMAN-003` | `HUMAN-AI` | Creator economy, user economic participation, marketplace and community governance. | `SPECIFIED` |
| `F-TI-001` | `TECH-INTEL` | Technology/GitHub/repository/open-source/framework/library discovery and registries. | `SPECIFIED` |
| `F-TI-002` | `TECH-INTEL` | Repository/static/architecture/dependency/version/license/security/compatibility/performance analysis and research. | `SPECIFIED` |
| `F-TI-003` | `TECH-INTEL` | Integration proposals, dependencies, adapters, safe integration, version/rollback, forecasting/debt/infrastructure evolution. | `SPECIFIED` |
| `F-SWARM-001` | `SWARM` | Swarm coordinator, roles, decomposition/allocation/planning; World, Gameplay and Government Agents. | `SPECIFIED` |
| `F-SWARM-002` | `SWARM` | Shared memory/knowledge, scoped consensus/collective decisions, learning, performance analysis and evolution. | `SPECIFIED` |
| `F-META-001` | `META-EVOL` | Preserve concepts Collective Consensus, Swarm Genetic Evolution, Self-Model, Will, Meta-Will and Meta-Evolution Loop. | `SPECIFIED` |
| `F-META-002` | `META-EVOL` | Proposal, impact/risk analysis, audit, sandboxed mutation/patch, verification, authorization, rollback and evolution history. | `SPECIFIED` |
| `F-SELF-001` | `SELF-DEV` | Canonical plan/directive/specs/roadmap/feature/dependency/milestone/acceptance versioning. | `SPECIFIED` |
| `F-SELF-002` | `SELF-DEV` | Complete whole-ecosystem feature discovery and source/spec/test/evidence traceability; dependency mapping, implementation status, missing-capability detection, roadmap/backlog, prioritization, decomposition and assignment. | `SPECIFIED` |
| `F-SELF-003` | `SELF-DEV` | Internal analyst/architect/developer/tester/reviewer teams, message bus, orchestrator and task coordination across all subsystems. | `SPECIFIED` |
| `F-SELF-004` | `SELF-DEV` | Verification, independent review, integration/rollback, ledger/checkpoints/recovery, continuous controller and continuous roadmap updates/evolution. | `SPECIFIED` |
| `F-SELF-005` | `SELF-DEV` | Native Internal Source-Writing Executor as a later, isolated, capability-scoped milestone with verification, review, integration and rollback. | `SPECIFIED` |
| `F-PLAT-001` | `PLATFORM` | Web/Android/mobile clients, Galaxy dashboard, admin/developer/agent interfaces. | `SPECIFIED` |
| `F-PLAT-002` | `PLATFORM` | API gateway, public/private APIs, WebSocket, user/subscription, plugins/extensions and external integrations. | `SPECIFIED` |
| `F-PLAT-003` | `PLATFORM` | SDK/docs/build/deployment/version/update distribution and distributed infrastructure. | `SPECIFIED` |
| `F-INFRA-001` | `SHARED-INFRA` | Shared identity-support/authn/authz/roles/permissions, credential and key custody/operations, encryption, audit, trust, governance and policy; domain identity authorities retain their own source-of-truth records and lifecycle decisions. | `SPECIFIED` |
| `F-INFRA-002` | `SHARED-INFRA` | Data/schema/event/sync/storage/backup/recovery/integrity/retention services. | `SPECIFIED` |
| `F-INFRA-003` | `SHARED-INFRA` | Compute/storage/network/AI usage scheduling, capacity, monitoring/observability and horizontal/distributed scale. | `SPECIFIED` |
| `F-EXT-001` | `GALAXY-ECON-EXT` | External market/customer/competitor/demand/pricing intelligence and entry strategy. | `SPECIFIED` |
| `F-EXT-002` | `GALAXY-ECON-EXT` | Commercialize and deliver lawful software, games, AI/SaaS/API, automation, content and other products/services. | `SPECIFIED` |
| `F-EXT-003` | `GALAXY-ECON-EXT` | Business planning, authorized acquisition/sales/marketing/CRM, order/contracts/delivery/support/refunds/disputes/analytics. | `SPECIFIED` |
| `F-EXT-004` | `GALAXY-ECON-EXT` | Authorized marketplaces, e-commerce, payment gateways, B2B, partner/supplier, invoicing/accounting and APIs. | `SPECIFIED` |
| `F-EXT-005` | `GALAXY-ECON-EXT` | Reconciled revenue/expenses/cashflow/P&L/reserves/tax-compliance workflows/payouts/reporting/reinvestment. | `SPECIFIED` |
| `F-EXT-006` | `GALAXY-ECON-EXT` | Opportunity/enterprise/portfolio/market/partnership/production-network expansion under separate authorization. | `SPECIFIED` |
| `F-EXT-007` | `GALAXY-ECON-EXT` | Cost/reserve/compute/model inference, licensing and training/storage/network/product-development budgets and sustainable profit reinvestment into Galaxy. | `SPECIFIED` |

## External-economy metric contract

`F-EXT-METRIC-001` requires independently evidenced real-world measures:
external and recurring revenue; operating expenses; gross/net profit; cash
reserves; customer acquisition cost; customer lifetime value; product
profitability; business survival rate; revenue concentration/diversification;
reinvestment rate; and the proportion of eligible operating costs covered by
external revenue. Every record must identify currency, reporting period,
account/entity, source system, reconciliation state and evidence provenance.
Forecasts and simulated figures use different fields and cannot satisfy this
feature.

## Change rule

New features require a stable ID, owner, subsystem, normative requirement,
dependency, status, acceptance evidence and migration/deprecation record. The
Control Plane may ingest this registry only in GALAXY-DEV-008.

# Economy Stage 6 Implementation Map

Last updated: 2026-12-28

## Scope and status language

This map inventories the existing `economy/real-economy` implementation and its
current integration boundary. “Supported locally” means a module has a factory,
domain API, and implementation/tests for the listed local behavior. It does not
mean that the module is wired into the runtime, authorized for autonomous use,
connected to a real provider, or production-ready.

**Economy Stage 6 is implemented in parts but is not fully integrated or release
ready.** The current Composition Root instantiates only the accounting
foundation, financial autonomy, business brain, economic learning, and economic
expansion. Most are local service APIs; their persistent state remains owned by
their own stores. Root’s event ingress is not a substitute for Kernel command
integration.

## Supported-status and module matrix

| Area | Local implementation status | Runtime / Root status | Persistence owner and default path | Direct test evidence |
| --- | --- | --- | --- | --- |
| Stage 6.0 accounting foundation: projects, budgets, ledger, transactions, reports | **Supported locally; accounting-only.** Integer minor-unit money and local accounting operations; no real payments. | Root constructs `realEconomy`; not exposed as Kernel commands or API routes. | `EconomyStore`; `<dataDir>/business-projects.json`, `budgets.json`, `ledger.json`, `economy-state.json`. Root passes `<root dataDir>/real-economy`. | `tests/phase6-0-economic-foundation.js` |
| Business brain | **Supported locally.** Goals, opportunity analysis/ranking, planning, decisions, and manually invoked business cycles. | Root constructs it with accounting and technology dependencies. Autonomous cycles remain disabled by default at Root. | `BusinessBrainStore`; under configured business-brain data directory (Root: `<root dataDir>/business-brain`). | `tests/phase6-1-business-brain.js` |
| Product factory | **Existing local module; integration-dependent.** Product/project workflows and build adapter are local. | Not constructed by Root; no general runtime/API integration. | `ProductFactoryStore`; module-specific data directory, normally under `<dataDir>/product-factory`. | Covered by Stage 6 test harnesses, including `phase6-4-financial-autonomy.js`, `phase6-6-economic-learning.js`, and `phase6-7-economic-expansion.js`. |
| Sales | **Existing local module; integration-dependent.** Order, fulfillment, communication, and analytics APIs exist. | Not constructed by Root; real commercial execution is not enabled by this map. | `SalesStore`; module-specific data directory, normally under `<dataDir>/sales`. | Covered by Stage 6 harnesses, including `phase6-4`, `phase6-6`, and `phase6-7`. |
| Financial autonomy | **Supported locally in sandbox mode.** Budgeting, treasury/capital, permissions, risk, planning, reconciliation, and evidence components exist. | Root constructs it with external execution disabled and `mock_sandbox_provider` as the allowed provider. | `FinancialAutonomyStore`; JSON collections under `<dataDir>/financial-autonomy` (Root: `<root dataDir>/financial-autonomy`). | `tests/phase6-4-financial-autonomy.js` |
| Self-sustaining economy | **Existing local module; integration-dependent.** Local organization, venture, performance, reinvestment, and resilience components exist. | Not constructed by Root; no autonomous runtime enablement implied. | `SelfSustainingStore`; module-specific data directory, normally under `<dataDir>/self-sustaining`. | Covered by Stage 6.6/6.7 tests. |
| Economic learning | **Supported locally.** Experience memory, outcome analysis, strategy learning, predictions, adaptations, and explicitly invoked improvement cycles. | Root constructs it; no downstream event route is enabled by default. | `EconomicLearningStore`; `experiences.json`, `learned-strategies.json`, `predictions.json`, `adaptations.json`, `improvement-cycles.json`, `audit-events.json` under `<dataDir>/economic-learning`. | `tests/phase6-6-economic-learning.js` |
| Economic expansion | **Supported locally with bounded policy/configuration.** Discovery, venture stages, market/network analysis, capital allocation, and explicitly invoked cycles. | Root constructs it. Its default config has `expansionPaused: false`, so keep invocation/lifecycle gated; Root reports autonomous cycles disabled. | `ExpansionStore`; `opportunities.json`, `ventures.json`, `network-links.json`, `markets.json`, `capital-allocations.json`, `cycles.json`, `audit-events.json` under `<dataDir>/economic-expansion`. | `tests/phase6-7-economic-expansion.js` |
| Interstellar economy | **Supported locally for simulation behavior.** Includes regions/routes/trade and uses Kernel for the tested `economy.trade` flow. | Not constructed by Root. Kernel is the state authority for the integrated trade command; local module state/integration still needs a lifecycle contract. | `InterstellarStore`; module-specific data directory, normally under `<dataDir>/interstellar`. | `tests/phase6-8-interstellar-economy.js` |
| Financial gateway | **Sandbox/read-only gateway components exist.** Provider registry/adapters, normalization, reconciliation, permissions, risk, and audit code do not establish a real provider connection. | Not constructed by Root. Real transfers are not enabled by Root’s financial-autonomy config; no external network/payment path is approved. | `GatewayStore`; `operations.json`, `normalized-events.json`, `reconciliations.json`, `audit-log.json` under `<dataDir>/financial-gateway`. | `tests/phase6-8-financial-gateway.js`, `tests/phase6-8-financial-security.js` |
| Global financial platform | **Existing local component inventory.** Banking, cards, accounts, routing, compliance, crypto, and global-agent abstractions are not proof of external capability. | Not constructed by Root; do not treat as connected banking/payment infrastructure. | `GlobalPlatformStore`; module-specific data directory, normally under `<dataDir>/global-platform`. | `tests/phase6-8-banking-adapters.js`, `phase6-8-crypto-adapters.js`, and the Phase 6.9 integration, security, developer-platform, compliance, crypto-network, payment-routing, card-infrastructure, international-banking, and global-accounts suites. |

The module-local default paths above are configurable. Root overrides paths for
the modules it constructs as stated in the table. Store naming is an ownership
boundary, not a coordinated multi-store transaction or backup guarantee.

## Dependency graph and current composition

```text
SimulationKernel (sole WorldState owner)
  ├── authorized command pipeline
  │    └── economy.trade (implemented Kernel command path)
  └── committed journal
       └── KernelEventAdapter → CivilizationEventBus
            └── EconomicSubsystemIngress (durable receipt/cursor)
                 └── explicit downstream handler required

CivilizationCompositionRoot (current service graph)
  ├── SimulationKernel
  ├── Technology Intelligence
  ├── realEconomy (local accounting foundation)
  ├── financialAutonomy ──> realEconomy
  ├── businessBrain ──────> realEconomy + technology intelligence
  ├── economicLearning ───> businessBrain + financialAutonomy
  ├── economicExpansion ──> businessBrain + financialAutonomy + economicLearning
  └── AgentScheduler ─────> Kernel

Existing but not Root-composed Stage 6 modules:
  productFactory → sales → (optional integrations with) businessBrain,
  financialAutonomy, selfSustaining, economicLearning, and expansion
  interstellar → Kernel command/auth dependency for tested economy.trade
  financialGateway / globalPlatform → local sandbox/read-only abstractions
```

The arrow groups above describe code dependencies and available composition
points, not guaranteed live data flow. Root currently reports the business brain,
economic learning, expansion, and technology downstream event routes as false.
An ingress only accepts committed events when an explicit downstream handler is
registered; no such handler is implied by constructing an economic service.

## Kernel command gap

The Kernel remains the only permitted writer of canonical `WorldState`. The
economy modules also own separate domain records in local JSON stores, but those
records do not become Kernel state merely because the modules are composed next
to a Kernel.

In the inspected Kernel command implementation, `economy.trade` is the concrete
economic command path. There is no corresponding authorized Kernel command
contract in the current map for accounting operations such as creating/updating
business projects, allocating/reserving budgets, or recording ledger
transactions. The local `realEconomy` methods write their own store directly.
This can be valid for subsystem-owned accounting data, but the boundary needs a
versioned command/event contract before those operations are presented as
civilization-wide economic actions or driven by agents/API callers.

Required boundary: an external or autonomous proposal must enter through an
authorized Kernel command; committed Kernel events may then be consumed by
idempotent subsystem handlers. Do not grant economic services direct mutation
access to Kernel state, and do not reinterpret event ingress as command
authorization.

## Mocks versus real external effects

- `realEconomy` is explicitly `accounting_only`; its status says real payments
  and automatic spending are disabled.
- Root forces technology network access off and financial external execution
  off, and allows only `mock_sandbox_provider` in its financial-autonomy config.
- A mock sandbox provider is a test/local adapter, not a bank, payment processor,
  crypto network, or evidence of a completed transfer.
- Gateway, global-platform, sales, and communication abstractions in the tree
  must be described as local/sandbox/planning functionality unless a separately
  reviewed and authorized integration is provided. This map claims no external
  calls, executed payments, production provider credentials, or live customer
  operations.
- Root’s default keeps autonomous cycles disabled. A method named “autonomous”
  or a module config with `expansionPaused: false` does not itself authorize
  scheduled or production execution.

## Test inventory

The economy-focused direct suites present in the repository include:

| Suite | Coverage area |
| --- | --- |
| `tests/phase6-0-economic-foundation.js` | Accounting foundation, money/ledger and related core boundaries |
| `tests/phase6-1-business-brain.js` | Business goals, analysis/planning/decision APIs |
| `tests/phase6-2-product-factory.js` | Product factory and local build flow |
| `tests/phase6-3-autonomous-sales.js` | Sales workflows |
| `tests/phase6-4-financial-autonomy.js` | Sandbox financial autonomy and safeguards |
| `tests/phase6-5-self-sustaining-economy.js` | Self-sustaining local economy |
| `tests/phase6-6-economic-learning.js` | Learning memory, analysis, strategy, adaptation |
| `tests/phase6-7-economic-expansion.js` | Expansion discovery, gating, venture and cycle behavior |
| `tests/phase6-8-interstellar-economy.js` | Interstellar simulation and Kernel `economy.trade` |
| `tests/phase6-8-financial-gateway.js` | Gateway local/sandbox contracts |
| `tests/phase6-8-financial-security.js` | Gateway security boundaries |
| `tests/phase6-8-banking-adapters.js`, `tests/phase6-8-crypto-adapters.js` | Banking/crypto adapter contracts |
| `tests/phase6-8-integration.js` | Financial/interstellar integration coverage |
| `tests/phase6-9-*.js` | Global platform integration, security, developer, compliance, crypto, routing, card, banking, and account suites |

These tests are evidence for their tested local behavior only. They do not
qualify the complete Root→API/runtime economy lifecycle, a multi-store backup,
production operations, or external payments. Root/ingress recovery evidence is
tracked separately in `docs/IMPLEMENTATION_STATUS.md`.

## First contract-gated code package

**First package: Stage 6.0 accounting command/event boundary, with no provider
integration.** Before coding, freeze a versioned contract for one bounded
accounting operation (recommended first slice: record a simulated revenue or
expense against a known project/budget). Specify:

1. Kernel command name/version, schema, command authorization, idempotency key,
   and deterministic validation/result semantics.
2. Which facts are canonical Kernel state versus subsystem-owned accounting
   records; the Kernel must not silently absorb mutable ledger state.
3. A committed event payload and stable event identity for the economic
   subsystem to consume after journal verification.
4. The economic handler’s eventId deduplication, at-least-once retry behavior,
   durable acknowledgement, and failure/replay semantics.
5. Store schema/version and migration behavior, plus backup/restore ownership
   and restart/reconciliation expectations.
6. Proof that this slice cannot call an external provider, execute a real
   payment, or start an autonomous cycle.

Implement only after the contract is approved. First tests should cover
authorized/unauthorized submission, replay/idempotency, Kernel state hash
invariance where the operation is subsystem-owned, store restart, handler
failure/retry, and the no-network/no-payment guarantee. Broader Stage 6 wiring
should follow only after this boundary and Root/runtime lifecycle gates are
reviewed; no payments or production readiness are claimed here.

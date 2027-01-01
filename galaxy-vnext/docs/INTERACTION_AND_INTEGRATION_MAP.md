# Interaction and Integration Map

**Version:** 1.2.0  
**Rule:** arrows describe permitted future contracts, not proof that a runtime
route is enabled.

## Canonical interaction paths

| Producer | Contract / data | Consumer | Authority and evidence rule |
| --- | --- | --- | --- |
| Agent, factory, API, external integration | Versioned command proposal with actor, policy context, idempotency key and schema | SimulationKernel | Kernel authenticates/authorizes and alone mutates canonical WorldState. |
| SimulationKernel | Committed event envelope with sequence, event ID, causal references and journal provenance | Adapter → event bus → domain ingress | Adapter verifies committed event; ingress validates, persists receipt, preserves order and retries at-least-once. |
| Domain ingress | Receipt plus committed event ID | Agent/economy/TI/other domain handler | Handler owns its domain state and deduplicates. No direct Kernel mutation. |
| AI Provider registry | Capability, limits, data policy and authorized endpoint/model | AI Intelligence / Agent Factory / Self-Dev / factories | Provider terms and credentials are respected; discovery is not inference or authorization. |
| Intelligence / agent | Decision, plan or learning proposal | Agent/domain owner or Kernel command boundary | Policy validates scope, confidence, evidence and allowed side effects. |
| Agent Factory | Versioned agent/team artifact and evaluation report | Agent Civilization / Swarm | No deployment until compatibility, safety, benchmark and authorization gates pass. |
| Universe / Kernel | World facts and authorized simulation events | Agent Civilization / Economy / Game Factory | Domain consumers own projections; no second WorldState owner. |
| Economic Civilization | Simulated ledger/market/venture records | Agent, product and learning systems | Keep simulated state and metrics labeled; never represent as real customer/payment facts. |
| Technology Intelligence | Provenance-bearing technology evaluation/integration proposal | Product Factory / Self-Dev / platform owner | License, source, security and compatibility review; no adoption from untrusted metadata alone. |
| Product / Game Factory | Isolated built artifact, test/quality report, version and rollback manifest | Platform / External Economy | Publishing and dependency installation require explicit policy; artifacts do not self-publish. |
| Human–AI ecosystem | Consent, identity, preference, customer or collaboration record | Agent, platform, product and external economy | Purpose limitation, access control, retention and data protection. |
| Galaxy Network | Authenticated transport with selected P2P/VPN/onion mode and network evidence | Platform / Swarm / authorized clients | Network independent of Kernel; mode-specific privacy claims only. |
| Galaxy node owner / node agent | Unique node identity, capability/resource profile and explicit revocable share grant | GAL-NET node directory / SHARED-INFRA policy | Owner controls local resource, data, egress and sharing; advertised fields are scoped and expiring. |
| Node owner / GAL-NET identity authority | Enrollment, identity-record changes, key create/rotate/revoke/recover request with proof of control and scope | GAL-NET identity lifecycle; SHARED-INFRA key-management service | GAL-NET is authoritative for node identity records and lifecycle decisions. Owner approval is required for creation, routine rotation and recovery; owner or authorized GAL-NET incident authority may revoke. SHARED-INFRA validates the signed authorization, operates node-local secure storage/vault/HSM, and records immutable audit evidence; it cannot create identity or authorize lifecycle changes. |
| GAL-NET identity/key service | Scoped identity assertions, public-key/certificate status and verification operation (never private key export) | SWARM / PLATFORM / AI-PROVIDER / other authorized consumers | Consumers verify via GAL-NET and invoke SHARED-INFRA key operations only through least-privilege, purpose-bound access; they keep references/cache entries with expiry, not duplicate authoritative records or private key material. |
| GAL-NET peer/DHT discovery | Signed peer, capability and service advertisements plus topology/health records | Node scheduler / SWARM / service requester | Mutual discovery is selective; alternative bootstrap and out-of-band signed peer paths avoid one required discovery server. |
| SWARM scheduler | Signed workload manifest and bounded delegation | Eligible compute / inference / agent / storage / development nodes | Match capability, owner grant, trust, locality, budget and health; no unscoped remote shell or authority escalation. |
| Distributed worker node | Provenance-bearing result, knowledge or storage receipt | Requester / owning domain / verification pipeline | Verify integrity, lineage, access and result schema; acceptance is distinct from submission; deduplicate or quarantine conflicts. |
| Swarm | Scoped task/collective proposal and provenance | Domain owner / Self-Dev | Membership, authority, consensus and durable recovery contract; no majority vote grants sensitive authority. |
| Meta-Evolution | Versioned change proposal, impact/risk report, patch/experiment | Self-Dev / owning subsystem | Sandbox, independent audit, reproducible verification and policy approval precede integration. |
| Self-Development | Task, dependency, scope, criteria, evidence/review and integration record | Any subsystem workstream | DEV-008 ingestion separate; DEV-009 executor and DEV-010 autonomy separate. |
| External Market Intelligence | Sourced demand/competitor/pricing evidence with freshness and terms | `GALAXY-ECON-EXT` | External data is untrusted until provenance, lawful access and confidence are reviewed. |
| Product Factory | Release artifact, support policy, price/version and delivery capability | `GALAXY-ECON-EXT` / customers | Product acceptance, license/security, accessibility and delivery readiness required. |
| External Business Ops | Customer/order/contract/invoice/delivery/refund records | Finance/CRM/product/support | Binding agreements and exceptional actions require authorized representatives. |
| Payment / financial partner | Authenticated transaction/settlement/webhook evidence | `FIN-PLATFORM` → `GALAXY-ECON-EXT` | Licensed/authorized partner; signature/replay protection, reconciliation and audit. |
| `GALAXY-ECON-EXT` | Reconciled external performance and bounded reinvestment proposal | `ECON` analytics / authorized owner / Self-Dev budget | Evidence remains external, not copied into simulation as real proof; no self-grant. |
| Shared Infrastructure | Identity, policy, schema, key, resource, monitoring and recovery services | All subsystems | Service contract, least privilege and owner-specific data retention. |

## Required external-economic event chain

```text
market sources → evidence ledger → opportunity evaluation
  → business plan + legal/owner authorization
  → product readiness → approved market entry/channel
  → customer/order/contract → delivery/support/refund lifecycle
  → invoice → authorized payment partner → settlement evidence
  → external ledger reconciliation → P&L/cash/reserve metrics
  → constrained reinvestment proposal → authorized Galaxy budget
```

At every edge, record stable identifiers, source identity, timestamp and
freshness, schema version, policy decision, idempotency key, owner, retry and
compensation behavior. Customer data is minimized. Payment credentials are
tokenized/vaulted and never placed in model prompts, logs or source workspaces.
Refunds/chargebacks/disputes are first-class liabilities; pending or disputed
funds are not spendable revenue.

## Integration contracts required before implementation

1. Schema/version and compatibility owner.
2. Authentication, authorization, purpose and data classification.
3. Source-of-truth owner and read/write contract.
4. Ordering, idempotency, replay, cancellation, timeout and compensation.
5. Evidence provenance/trust type and independent verification requirement.
6. Resource/financial caps and delegated authority.
7. Health, metrics, audit and incident response.
8. Backup, migration, recovery and safe-disable behavior.
9. Test level required (local, integration, adversarial, partner-confirmed,
   customer or real financial evidence).

## Network mode separation

| Mode | Protects / enables | Trust and privacy limit |
| --- | --- | --- |
| P2P/mesh | Peer discovery, direct paths, NAT traversal, relay fallback, route recovery. | Peers and relays see metadata according to protocol; authentication does not imply benign behavior. |
| VPN-like tunnel | Encrypted device/site-to-site private routing and access control. | Gateway can observe destination/traffic metadata; tunnel endpoint trust is required; not anonymous. |
| Onion/multi-hop | Layered forwarding and route separation via entry/middle/exit roles. | Correlation, malicious relays, endpoint and traffic-analysis risks remain; no absolute anonymity claim. |

## Operational integration order

First define schemas, ownership and local contracts; then test isolated
components, persistence/replay and lifecycle; next test multi-process and
network/partner boundaries; finally enable only policy-approved runtime routes.
No current doc arrow should be interpreted as a registered handler, live
provider, financial integration, customer operation or production route.

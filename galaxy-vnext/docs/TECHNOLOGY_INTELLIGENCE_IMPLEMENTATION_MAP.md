# Technology Intelligence Implementation Map

## Scope and current boundary

Technology Intelligence (TI) is an existing local subsystem, not a gate-enabled
autonomous service. It exposes discovery, knowledge, evaluation, sandbox,
DevAgent, and adoption APIs. The Composition Root constructs it with
`networkEnabled: false` and currently reports
`downstreamEventRoutes.technologyIntelligence: false`. No Kernel event ingress
handler is connected to TI, and no autonomous cycles are enabled. Do not infer
that the presence of an adapter or a source implementation authorizes network
access, event-driven mutation, or autonomous adoption.

The Kernel remains the sole owner of canonical `WorldState`. TI stores its own
derived/catalog data and proposals; integrating it must not make TI a second
WorldState owner or bypass Kernel command authorization. Any future
Kernel-to-TI delivery must preserve at-least-once semantics and downstream
idempotency by `eventId`.

## Data flow

```text
Explicit caller
  ├─ searchTechnologies / discoverByCategory
  │    └─ QueryPlanner
  │         └─ DiscoveryEngine
  │              ├─ SourceRegistry ──> GitHubSource (only built-in source)
  │              ├─ normalize / deduplicate / rank
  │              └─ DiscoveryStore (discovery.json)
  ├─ ingestDiscoveryResults / addKnowledge / knowledge-base ingestion
  │    └─ KnowledgeEngine / KnowledgeBase
  │         └─ KnowledgeStore + KnowledgeIndex (knowledge.json)
  ├─ evaluate* ──> EvaluationEngine (evaluation records/reports)
  ├─ create/plan/validate/simulate integration
  │    └─ SandboxEngine + SandboxStore
  ├─ engineering tasks / change proposals
  │    └─ DevAgentBridge + DevAgentStore
  └─ adoption plan / approval / dry-run / apply / verify / rollback
       └─ AdoptionEngine + AdoptionStore (and adoption backups)

Kernel committed events ──> KernelEventAdapter ──> Civilization bus
    ──X──> TechnologySubsystemIngress ──X──> Technology Intelligence
           (the ingress exists; this downstream route is disabled)
```

Discovery is explicitly invoked; no polling loop is implied. Discovery results
can be ingested into knowledge, then evaluated and used to prepare sandbox,
engineering, or adoption records. Those stages are separate API calls and
stores, not an automatic pipeline. Cross-component consumers such as business
brain may receive the TI service reference for read-oriented analysis, but that
does not activate an ingress route.

## Sources and network behavior

- **Built in:** `github`, implemented by `GitHubSource`, using the GitHub
  repository search API. The registry supports explicitly registered source
  objects, but the built-in factory only registers GitHub. There is no built-in
  general web, package registry, vendor, vulnerability, or documentation
  crawler. A custom source needs an explicit implementation and registration.
- **Standalone configuration:** `createConfig()` defaults `networkEnabled` to
  `true` unless overridden or disabled by `GALAXY_TI_NETWORK=0|false`. A
  standalone caller can therefore request network discovery. The GitHub client
  restricts requests to HTTPS and configured allowed hosts, does not follow
  redirects, and applies bounded result/response/time/retry limits.
- **Composition Root:** forces TI's `networkEnabled` to `false`, regardless of
  the supplied TI config override. Offline discovery returns cached records
  with an explicit warning and makes zero source requests. This is the current
  vNext integration posture; do not change it as part of a documentation or
  first safe-package task.
- Tokens are resolved at request time and are not intended to be persisted in
  records, status, or logs. External metadata is marked untrusted; normalization
  is not permission to execute, adopt, or copy external code.

## Provenance and confidence limits

Normalized discovery records retain source ID, fetched time, query, and category,
alongside a stable source/external ID and the source URL. They mark metadata as
untrusted and set `permissionGranted: false`; missing license data does not imply
permission. Knowledge records have a provenance object and separate
license-verification statuses; evaluation and knowledge APIs expose confidence
and provenance-oriented reports.

This is useful attribution metadata, **not independently verifiable evidence**.
The current discovery provenance does not establish a signed source identity,
immutable/raw response, response digest, exact request parameters, fetch
transport evidence, or a trusted timestamp. A URL and reported license are
claims from external metadata, not proof of authorship, license applicability,
security, or fitness. Manual ingestion can also provide data through APIs, so
the caller and origin need to be treated as part of any future provenance
contract. Do not promote a discovery score, confidence value, or provenance
field to a verified fact without a separate evidence policy.

## Persistence and recovery gap

Discovery, knowledge, sandbox, and DevAgent stores use bounded JSON records and
write a temporary file followed by rename. These stores are not integrated into
the Kernel's transactional persistence, event journal, or checkpoint/replay
protocol. In particular, the discovery and knowledge stores do not use the
Kernel's checksum/recovery contract or a coordinated backup snapshot; their
load paths can skip malformed/corrupt records and continue with a partial or
empty view. A rename-based local save is not a cross-store transaction, and
concurrent writers are not fenced by the ingress/kernel single-writer locks.
Adoption has its own backup support, but that does not make the full TI set
point-in-time consistent.

Consequently, a process restart may recover each local store independently, but
there is no demonstrated atomic recovery of discovery → knowledge → evaluation
→ sandbox/DevAgent → adoption state, nor a guaranteed relationship between
those records and Kernel commits. Do not claim end-to-end durable provenance or
replayable adoption from the current persistence design. A later integration
must define store ownership, schema versions/migrations, corrupt-state policy,
backup/restore coordination, and idempotent event-to-record transitions before
connecting the ingress.

## Ingress and Kernel boundary

`TechnologySubsystemIngress` currently allows the Kernel-origin event types
`agent.knowledge_added`, `dev.proposal_confirmed`, and `tech.researched`. The
shared ingress implementation enforces a trusted Kernel capability and persists
receipts, but the Composition Root intentionally reports the TI downstream
route as false. Phase 7.3 tests assert that route remains disabled and that
ingress processing does not mutate Kernel `WorldState`.

This means the current event allowlist is a contract surface, not evidence of
working TI consumers. No handler mapping, payload-to-knowledge schema contract,
event-to-TI idempotency rule, or lifecycle/rollback agreement is established
here. Do not connect handlers or enable the route until those contracts and
recovery evidence exist. If delivery is later enabled, assume at-least-once and
deduplicate each durable side effect using `eventId`.

## Dependency graph and sequencing

```text
config + query planner + source registry
  └─ discovery engine ──> discovery store
       └─ normalization / deduplication / relevance ranking
            └─ knowledge engine + knowledge base
                 ├─ knowledge store + index
                 └─ evaluation engine

knowledge store ──> sandbox engine/store
knowledge + sandbox + DevAgent store ──> DevAgent bridge
knowledge + sandbox + DevAgent ──> adoption engine/store

Kernel ──> KernelEventAdapter ──> bus ──> technology ingress
                                                   └─ downstream TI route DISABLED
```

The first layer can be exercised without Kernel integration. Knowledge and
evaluation depend on explicit ingestion and local stores; sandbox, DevAgent,
and adoption add proposal, approval, and execution-risk surfaces. Kernel event
integration is a separate, later edge and must not be used to shortcut these
contracts. Full subsystem dependency ordering and current gate status are in
`DEPENDENCY_GRAPH.md`.

## Existing evidence

- `tests/phase5-0a-discovery.js`: planner/source/normalization/ranking/store
  behavior, bounded/error paths, offline cache behavior, token non-leakage,
  no external code execution, and isolation from Kernel/WorldState imports.
- `tests/phase5-0b-knowledge.js` and `tests/phase5-0c-evaluation.js` (plus their
  hyphenated legacy counterparts): knowledge schemas/stores/ingestion and
  evaluation behavior. Existing tests do not establish coordinated recovery of
  all TI stores.
- `tests/phase5-0d-sandbox.js`, `phase5-0e-devagent.js`, and `phase5-0f-adoption.js`:
  proposal, engineering/change, approval, dry-run, and adoption boundaries;
  Phase 5.0-F also checks that custom-allowlisted verification tests remain
  inside the configured workspace and that outside scripts are not executed.
- `tests/phase6-0-economic-foundation.js`, `phase6-1-business-brain.js`, and
  `phase6-2-product-factory.js`: selected local consumers and dependency
  injection.
- `tests/phase7-1-composition-root.js`: Composition Root forces network off and
  reports TI health.
- `tests/phase7-3-subsystem-ingress.js`: verifies ingress isolation and that
  `downstreamEventRoutes.technologyIntelligence` remains false; it does not
  establish an active TI event consumer.

These are component-level evidence, not proof of network-safe operation in the
Composition Root, cross-store atomic recovery, verified provenance, or
gate-approved autonomous behavior.

## First gate-safe code package

**Recommended first package: define and test a local, versioned provenance
envelope for discovery-to-knowledge ingestion, without changing runtime wiring.**
Keep it strictly offline: no network enablement, no new source adapters, no
handler registration, no autonomous loops, and no Kernel/WorldState writes.

Bounded deliverables:

1. Specify which provenance fields are caller-asserted, source-reported, or
   locally observed; preserve untrusted status and avoid claiming verification.
2. Validate and normalize the envelope at explicit ingestion boundaries, with
   deterministic handling of missing/invalid evidence and stable record
   identity. Keep license permission separate from license metadata.
3. Add focused offline tests for accepted/rejected envelope shapes,
   round-trip serialization, duplicate/idempotent ingestion, and untrusted
   metadata presentation. Tests should use supplied fixtures and a network stub
   that fails if called.
4. State the persistence limitation in the contract/test expectation: this
   package does not solve multi-store backup/recovery or provide a transaction
   with Kernel commits.

This is gate-safe because it improves the local data contract without crossing
the disabled event route or changing the current network/autonomy posture. The
next package should address versioned store recovery and coordinated backup
semantics before any TI ingress handler is considered.

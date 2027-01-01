# Agent Civilization — Local Gaps Progress

Status date: 2027-01-01
Working branch: `feature/agent-civilization-local-gaps`

This document records evidence-backed implementation status. A source file or
test file alone does not establish operational completion.

## Scope protection

- All changes in this workstream are under `galaxy-vnext/`.
- Domain #4 is extended only with executable `restoreAgent(agentId)`;
  its existing create/registry/specialize/test behavior is preserved.
- Provider / Domain #5 and Galaxy Network / Domain #11 source files are not
  modified.
- Step 1, Remaining Eight, v7, v8-A, v8-B and historical status records are not
  modified.
- Galaxy Network remains independent of SimulationKernel.
- Kernel remains the sole source of truth for committed agent outcomes and
  canonical WorldState. Civilization memory and decision ledgers are separate
  subsystem stores.

## C1–C20 contract-to-code-to-test traceability

The canonical domain-level source is
`docs/SUBSYSTEM_SPECIFICATIONS.md` under `AGENT-CIV`: it defines identity,
lifecycle, personality/DNA, needs/goals, skills/knowledge, memory/history,
relationships/reputation, bounded autonomy/learning, organizations,
governance, collective decisions and social/economic interactions. It also
requires the C1–C20 map, deterministic social/economic tests, persistence/
replay, consent/access and population/resource bounds. It does not define
individual C1–C20 identifiers or acceptance criteria.

`docs/DEVELOPMENT_ROADMAP.md` independently records the C1–C20 map as
incomplete. The original C18–C20 specifications are explicitly recorded as
absent. Therefore the matrix below records only what can be tied to named
implementation/test evidence and explicitly leaves unsupported mappings
unresolved. No requirement text has been reconstructed from test names.

| Contract | Contract source / title | Implementation evidence | Verification evidence | Status |
|---|---|---|---|---|
| C1 | Exact original title/acceptance criteria unavailable; historical status explicitly recorded as IMPLEMENTED, MECHANICS VERIFIED, NOT LIVE VERIFIED | Current functional evidence spans `agents/` and Kernel; no exact C1-only code mapping recovered | `tests/phase4-agents.js` aggregate suite; no proven C1-only assertion | HISTORICAL: IMPLEMENTED / MECHANICS VERIFIED / NOT LIVE VERIFIED; CURRENT: trace unresolved. Preserve, do not downgrade or claim live verification. |
| C2 | C1–C8 group: lifecycle/reliability/limits/memory/scheduler/storage; exact C2 title unavailable | Exact C2 mapping unavailable | `tests/phase4-agents.js` aggregate suite; no proven C2-only mapping | UNRESOLVED — historical group known, individual contract trace missing |
| C3 | C1–C8 group; exact C3 title unavailable | Exact C3 mapping unavailable | `tests/phase4-agents.js` aggregate suite; no proven C3-only mapping | UNRESOLVED — historical group known, individual contract trace missing |
| C4 | C1–C8 group; exact C4 title unavailable | Exact C4 mapping unavailable | `tests/phase4-agents.js` aggregate suite; no proven C4-only mapping | UNRESOLVED — historical group known, individual contract trace missing |
| C5 | C1–C8 group; exact C5 title unavailable | Exact C5 mapping unavailable | `tests/phase4-agents.js` aggregate suite; no proven C5-only mapping | UNRESOLVED — historical group known, individual contract trace missing |
| C6 | C1–C8 group; exact C6 title unavailable | Exact C6 mapping unavailable | `tests/phase4-agents.js` aggregate suite; no proven C6-only mapping | UNRESOLVED — historical group known, individual contract trace missing |
| C7 | C1–C8 group; exact C7 title unavailable | Exact C7 mapping unavailable | `tests/phase4-agents.js` aggregate suite; no proven C7-only mapping | UNRESOLVED — historical group known, individual contract trace missing |
| C8 | C1–C8 group; exact C8 title unavailable | Exact C8 mapping unavailable | `tests/phase4-agents.js` aggregate suite; no proven C8-only mapping | UNRESOLVED — historical group known, individual contract trace missing |
| C9 | Performance | Performance-sensitive scheduling, bounded queues, state and storage paths; exact dedicated C9 module mapping not proven | `tests/phase4-agents.js` includes 64-agent load, queue/population caps, snapshot budget and determinism checks; no isolated C9 suite | PARTIAL — historical title recovered, dedicated trace and rerun absent |
| C10 | Autonomous intelligence | Goals/tasks, agent scheduler, learning/evolution and DevAgent modules | `tests/phase4-agents.js` includes autonomous goals/tasks, measured learning, DevAgent lifecycle; no isolated C10 suite | PARTIAL — historical title recovered, exact acceptance criteria and dedicated trace absent |
| C11 | Teams and cooperation | `agents/communication.js`, `agents/world.js` (`joinGroup` and group actions), `agents/tasks.js`, and `agents/scheduler.js` | `tests/phase4-agents.js` includes group membership, messaging, delegation and collaboration assertions | PARTIAL — historical title recovered, C11-only trace absent |
| C12 | Organizations and governance | `agents/organizations.js` and civilization collective decision service | C17–C20 suites and new collective-decision tests provide overlapping evidence, not a dedicated C12 acceptance suite | PARTIAL — historical title recovered, C12 acceptance/test mapping absent |
| C13 | Autonomous organizations | `agents/organizations.js` strategy/evolution and organization cycle APIs | `tests/phase4-c17-strategy.js` plus aggregate `phase4-agents.js`; C13-specific assertions not established | PARTIAL — historical title recovered, exact C13 trace absent |
| C14 | Inter-organizational trade | `agents/organizations.js` trade agreements, installments, reserves, reputation, breach/termination and fair rotation | Historical C14 targeted suite reported passed; current `phase4-c19-infrastructure.js` has trade/installment coverage but is not proven to be the original C14 suite | HISTORICAL: targeted tests passed; CURRENT: PARTIAL pending exact test identity and rerun |
| C15 | Production and resources | `agents/organizations.js` resource reserves, production projects/templates, staged issuance and economic-needs evaluation | Historical C15 targeted suite reported complete; current C19 infrastructure tests overlap with production/resources | HISTORICAL: reported complete; CURRENT: PARTIAL pending exact C15 trace and rerun |
| C16 | Technology and industrial evolution | Organization technologies, research projects, prerequisites, modifiers, production unlocks and controlled diffusion via direct sharing/`knowledge_service` | Historical targeted checks: 5 PASS; full suite not run at that time. Current C17–C20 tests do not establish the original C16 acceptance set | HISTORICAL: 5 targeted checks passed; CURRENT: PARTIAL pending full trace and rerun |
| C17 | Strategy sub-contract identifiers C17-1..C17-9 appear in tests; canonical source title/details unavailable | `agents/organizations.js`: `STRATEGIC_GOALS`, `assessOrgSituation`, `planOrgStrategy`, `stepOrgStrategy`, `coordinateOrgStrategies`, `setOrgRelation`, `runOrganizationCycle` | `tests/phase4-c17-strategy.js` (5 groups covering C17-1..9); current branch rerun not performed | PARTIAL — test-to-code trace mapped; canonical source and rerun missing |
| C18 | Civilization Dynamics & Geopolitical Relations; test sub-contracts C18-1..C18-9 | `agents/organizations.js`: dynamic relations, mutual aid, trade, alliances, diplomatic stance, competition and influence | `tests/phase4-c18-dynamics.js` (5 groups covering C18-1..9); current branch rerun not performed | PARTIAL — test-to-code trace mapped; original spec and rerun missing |
| C19 | Civilization Infrastructure & Economic Interdependence; test sub-contracts C19-1..C19-12 | `agents/organizations.js`: infrastructure assets/investment, production, logistics capacity, suppliers, trade installments, maintenance/repair and economic interdependence | `tests/phase4-c19-infrastructure.js` (6 groups covering C19-1..12); current branch rerun not performed | PARTIAL — test-to-code trace mapped; original spec and rerun missing |
| C20 | Emergent Civilization & Autonomous World Evolution; test sub-contracts C20-1..C20-10 | `agents/organizations.js`: `computeCivilizationMetrics`, `runCivilizationEmergence`, `getCivilizationEvolutionSummary`, strategy adaptation, emergent clusters and shock handling | `tests/phase4-c20-emergence.js` (6 groups covering C20-1..10); current branch rerun not performed | PARTIAL — test-to-code trace mapped; original spec and rerun missing |

The C17–C20 labels in the current tests are not proof of the original
canonical domain titles. A prior historical discussion proposed C17
Industrial Ecosystems, C18 Advanced Governance & Institutions, C19
Civilization Dynamics, and C20 Self-Evolution & DevAgent Evolution, but
explicitly treated that sequence as proposed rather than approved. No
authoritative C20 acceptance specification was recovered. The current C20
emergence tests cover C20-1..C20-10; equivalence to the proposed self-evolution
scope is not established. C20 remains PARTIAL.

Historical C1–C15 completion reports are preserved separately from current
verification. C1's explicit accepted status remains IMPLEMENTED, MECHANICS
VERIFIED, NOT LIVE VERIFIED and is not downgraded. C2–C8 retain only their
historical group scope, not invented individual names. C9–C16 have recovered
historical titles and some implementation/test evidence, but remain PARTIAL
until their original acceptance criteria and exact test mapping are restored.
C17–C20 remain PARTIAL until their canonical requirement text and current
branch tests are verified.

### C1–C16 aggregate functional evidence (not numbered contract mapping)

`tests/phase4-agents.js` contains named assertions for:

- group membership idempotency and population/task queue caps;
- Kernel-command agent creation/deletion and lifecycle transitions;
- explicit/autonomous goals, tasks, delegation and measured completion;
- working/episodic/semantic/procedural memory, retrieval, consolidation and
  restart persistence;
- message delivery, priority, guarantees and loop protection;
- deterministic state and scheduler cycles;
- measured skill evolution, strategy changes and specialization;
- WorldAgent economy/research/group/adaptation actions;
- DevAgent research/spec/proposal/verification/review/controlled confirmation
  and collaboration;
- ownership/role security, Kernel bypass prevention and hash integrity;
- optional LLM hints constrained to candidate selection;
- 64-agent load, caps, snapshot budget, restart and determinism;
- optional supervisor autonomy through Kernel commands.

These groups map to modules directly imported by `tests/phase4-agents.js`:
`agents/scheduler.js`, `agents/communication.js`, `agents/goals.js`,
`agents/tasks.js`, `agents/world.js`, `agents/evolution.js`,
`agents/memory.js`, `agents/identity.js`, `agents/lifecycle.js`, plus Kernel
command ownership and `runtime/supervisor.js`. They are not assigned to C1,
C2, … C16 because no authoritative source ties those numbers to these groups.

## Implemented in this workstream

### Persistent civilization memory

- `civilization/persistentMemory.js`: private, explicit-reader and
  civilization-wide visibility; authenticated agent writer; bounded records;
  checksummed atomic persistence; exclusive writer lock; stale-writer rejection;
  restart recovery; fail-closed corruption.
- Wired as `civilizationMemory` in `civilization/compositionRoot.js`.
- Default durable path: `data/civilization/memory/civilization-memory.json`.

### Collective decisions

- `civilization/collectiveDecision.js`: electorate validation, immutable votes,
  quorum, supermajority, explicit tie/no-supermajority conflict, bounded
  re-deliberation and durable recovery.
- Wired as `collectiveDecisions` in the Composition Root.
- Default durable path: `data/civilization/decisions/collective-decisions.json`.

### Measured learning and restart recovery

- `civilization/learningCycle.js` uses AgentScheduler and Kernel commands;
  it does not write WorldState directly.
- Composition Root exposes `learningCycle` and dependencies to the Kernel,
  scheduler and shared memory.
- `tests/agent-civilization-learning-recovery.js` models the crash boundary
  after Kernel learning commit and before memory publication, closes and
  reopens the Kernel, then retries publication from committed history.
- This recovery test has been added but has not yet been executed in a full
  repository checkout.

### Agent Factory deployment

- `civilization/agentDeployment.js` consumes the existing
  `agents/engineering/agentFactory.js` and its persistent registry.
- Composition Root exposes `agentDeployment` only when a real Agent Factory
  instance is injected; it does not create a substitute factory.
- Deployment registers the factory specification, creates the corresponding
  Kernel agent under the configured empire, spawns it through AgentScheduler,
  retains the executable `agent.invoke` object in-process and exposes
  `agentDeployment.invoke()`.
- Domain #4 now exposes `restoreAgent(agentId)` in both the canonical
  engineering Factory and the `agents/factory/agentFactory.js` facade.
  Restoration reads the checksummed persistent registry, reconstructs the
  specification using the current registry contract (including specialization),
  re-runs `validateSpecification`, verifies the persisted fields and generated
  runtime config, rebuilds the executable invoker against the configured
  inference gateway/result store, and initializes the role runtime/dispatcher.
  It does not register a duplicate agent or trust serialized executable code.
- `civilization/agentDeployment.js` calls this API after restart and validates
  the returned `agent.invoke` runtime before caching it.
- Actual inference execution requires a configured Domain #5 inference gateway.
  The Factory restoration test uses the real gateway/router/result-store path
  with a deterministic test provider; it does not claim live external OAuth
  provider access.
- `tests/agent-factory-minimal-scope.js` now exercises process reconstruction,
  executable restoration, a real Gateway invocation with persisted result,
  and restoration/invocation after specialization. The complete Agent
  Civilization script now includes this Domain #4 restore test.
- `tests/agent-civilization-agent-factory.js` separately exercises Factory
  deployment, Kernel creation/spawn, executable binding and idempotent
  deployment, then closes the first Composition Root, reconstructs the
  persistent registry and Composition Root, and asserts that redeployment
  restores an executable Factory agent without duplicating the Kernel agent.
  Full test execution remains pending.

## Galaxy Network integration — selectively imported; runtime test pending

The following Domain #11 runtime modules were selectively copied
unchanged from `work/domain4-domain11-runtime-integration` into this branch:

- `network/index.js` (source blob
  `609f18d1f9b5128c7d03f7be169129071e26d99d`): actual `GalaxyNetwork`,
  signed advertisements, peer directory, UDP transport, authenticated secure
  channels, `secure-peer-established`, `secure-message`, `sendSecure()`.
- `network/secureChannel.js`, `network/relayForwarder.js`,
  `network/stun.js`: direct runtime dependencies of the network module.
- `agents/network/nodeIdentity.js` (source blob
  `78b3bde25d3bce3daba04ed6ad0c1048543a1a25`): persistent Ed25519 identity.
- `agents/network/nodeRegistry.js` (source blob
  `5e0c9a6dba798270ae8e8ffb4910895b42d48024`): authenticated persistent peer registry.
- `agents/network/nodeIdentityLifecycle.js` (source blob
  `dac074cff4359df8c981816e94ae998a4fe7f2f3`): owner-signature-bound enrollment,
  active/revoked identity state, rotation/recovery and append-only lifecycle proof.
- `agents/network/loopbackDiscovery.js` (source blob
  `bffe2f6f8526b914f343f58ad0bbb00cb676b885`): actual loopback discovery.
- Only the `fromLegacyPeerCandidate` compatibility helper was added to
  `adapters/legacyAdapters.js`; existing adapters were retained.

No Domain #4 source was copied or changed. No source file in Domain #11 was
edited; its existing runtime modules were brought over verbatim with their
required transport dependencies.

`civilization/networkBridge.js` now resolves the actual local
`../network` module, requires a real `GalaxyNetwork` instance, uses
`sendSecure()`, and exchanges bounded presence after authenticated peer
establishment. It requires a real owner-authorized `NodeIdentityLifecycle`
with active status before starting or sending. Composition Root and Factory
deployment use this bridge.
`tests/agent-civilization-galaxy-network.js` creates two actual local
GalaxyNetwork instances in one process over real loopback UDP, enrolls each
identity with owner and node signatures, starts the real LoopbackDiscovery
runtime, establishes secure peer channels, sends presence both ways and
asserts the received civilization/agent identities. This is not a separate-
process or physical-node qualification.
`tests/agent-civilization-composition-runtime.js` also injects an owner-enrolled
real GalaxyNetwork into Composition Root and verifies bridge lifecycle health.

The test is added but has not yet been executed in a full checkout. Therefore
the source integration is now present, but runtime integration is not marked
verified until this real two-node test exits 0.

## Tests added / execution status

- `tests/agent-civilization-local-gaps.js`: 11/11 assertion groups passed in
  the earlier isolated implementation workspace; not a full checkout run.
- `tests/agent-civilization-learning-cycle.js`: added; full-checkout execution
  not yet evidenced.
- `tests/agent-civilization-learning-recovery.js`: added; not yet executed.
- `tests/agent-civilization-composition-runtime.js`: added; not yet executed.
- `tests/agent-civilization-agent-factory.js`: added; full-checkout execution
  not yet evidenced.
- `tests/agent-factory-minimal-scope.js`: extended with executable restore
  after restart and after specialization, including real Gateway invocation
  and persisted inference result; execution not yet evidenced.
- `tests/agent-civilization-galaxy-network.js`: added; exercises real
  two-node GalaxyNetwork + LoopbackDiscovery + secure bridge; execution not
  yet evidenced.
- Package scripts registered for the new focused suites. The
  `npm run test:agent-civilization-complete` script includes the C1–C16
  aggregate suite, C17–C20, memory/decision, learning, restart recovery,
  Composition Runtime, Factory deployment, Domain #4 executable restore
  (including specialization), and the real two-node owner-authorized Galaxy
  Network test.
- The branch currently has no GitHub Actions workflow run associated with the
  latest commit. No claim is made that the complete suite or two-node test has
  passed.

## Remaining work

1. Execute the Composition Runtime, learning-recovery and Agent Factory
   integration tests on a full checkout; fix failures and run the existing
   C1–C20 test files.
2. Recover the original individual C1–C8 contract names/acceptance criteria,
   exact C9–C16 acceptance documents and the approved C17–C20 canonical
   specifications. The historical C1–C16 grouping/titles are now restored;
   missing per-contract acceptance text remains explicitly unresolved.
3. Run `npm run test:agent-civilization-network` on a full checkout, fix any
   runtime/transport failures, then record the two-node secure-channel evidence.
4. Run the complete suite on a Node.js checkout and fix any actual failures.
   The current GitHub integration can write branch files but no executable
   runner or Actions workflow is available in this session; latest commit has
   no associated workflow run.
5. Run the real two-node Galaxy Network test and record its exit code and
   authenticated secure-presence evidence.
6. Recover missing canonical C1–C8 individual contracts, C9–C16 acceptance
   criteria and approved C17–C20 specifications. Until source contracts are
   recovered, the unresolved matrix statuses above remain open.


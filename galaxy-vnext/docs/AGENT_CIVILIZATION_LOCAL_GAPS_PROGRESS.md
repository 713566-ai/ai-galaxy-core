# Agent Civilization — Local Gaps Progress

Status date: 2027-01-01
Working branch: `feature/agent-civilization-local-gaps`

This document records evidence-backed implementation status. A source file or
test file alone does not establish operational completion.

## Scope protection

- All changes in this workstream are under `galaxy-vnext/`.
- Existing Agent Factory at `agents/engineering/agentFactory.js` is consumed,
  not rewritten.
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
| C1 | Original contract unavailable | Agent Civilization implementation is distributed across `agents/` and `kernel/`; exact C1 mapping unavailable | `tests/phase4-agents.js` aggregate suite; no proven C1-only mapping | UNRESOLVED — source trace missing |
| C2 | Original contract unavailable | Exact C2 mapping unavailable | `tests/phase4-agents.js` aggregate suite; no proven C2-only mapping | UNRESOLVED — source trace missing |
| C3 | Original contract unavailable | Exact C3 mapping unavailable | `tests/phase4-agents.js` aggregate suite; no proven C3-only mapping | UNRESOLVED — source trace missing |
| C4 | Original contract unavailable | Exact C4 mapping unavailable | `tests/phase4-agents.js` aggregate suite; no proven C4-only mapping | UNRESOLVED — source trace missing |
| C5 | Original contract unavailable | Exact C5 mapping unavailable | `tests/phase4-agents.js` aggregate suite; no proven C5-only mapping | UNRESOLVED — source trace missing |
| C6 | Original contract unavailable | Exact C6 mapping unavailable | `tests/phase4-agents.js` aggregate suite; no proven C6-only mapping | UNRESOLVED — source trace missing |
| C7 | Original contract unavailable | Exact C7 mapping unavailable | `tests/phase4-agents.js` aggregate suite; no proven C7-only mapping | UNRESOLVED — source trace missing |
| C8 | Original contract unavailable | Exact C8 mapping unavailable | `tests/phase4-agents.js` aggregate suite; no proven C8-only mapping | UNRESOLVED — source trace missing |
| C9 | Original contract unavailable | Exact C9 mapping unavailable | `tests/phase4-agents.js` aggregate suite; no proven C9-only mapping | UNRESOLVED — source trace missing |
| C10 | Original contract unavailable | Exact C10 mapping unavailable | `tests/phase4-agents.js` aggregate suite; no proven C10-only mapping | UNRESOLVED — source trace missing |
| C11 | Original contract unavailable | Exact C11 mapping unavailable | `tests/phase4-agents.js` aggregate suite; no proven C11-only mapping | UNRESOLVED — source trace missing |
| C12 | Original contract unavailable | Exact C12 mapping unavailable | `tests/phase4-agents.js` aggregate suite; no proven C12-only mapping | UNRESOLVED — source trace missing |
| C13 | Original contract unavailable | Exact C13 mapping unavailable | `tests/phase4-agents.js` aggregate suite; no proven C13-only mapping | UNRESOLVED — source trace missing |
| C14 | Original contract unavailable | Exact C14 mapping unavailable | `tests/phase4-agents.js` aggregate suite; no proven C14-only mapping | UNRESOLVED — source trace missing |
| C15 | Original contract unavailable | Exact C15 mapping unavailable | `tests/phase4-agents.js` aggregate suite; no proven C15-only mapping | UNRESOLVED — source trace missing |
| C16 | Original contract unavailable | Exact C16 mapping unavailable | `tests/phase4-agents.js` aggregate suite; no proven C16-only mapping | UNRESOLVED — source trace missing |
| C17 | Strategy sub-contract identifiers C17-1..C17-9 appear in tests; canonical source title/details unavailable | `agents/organizations.js`: `STRATEGIC_GOALS`, `assessOrgSituation`, `planOrgStrategy`, `stepOrgStrategy`, `coordinateOrgStrategies`, `setOrgRelation`, `runOrganizationCycle` | `tests/phase4-c17-strategy.js` (5 groups covering C17-1..9); current branch rerun not performed | PARTIAL — test-to-code trace mapped; canonical source and rerun missing |
| C18 | Civilization Dynamics & Geopolitical Relations; test sub-contracts C18-1..C18-9 | `agents/organizations.js`: dynamic relations, mutual aid, trade, alliances, diplomatic stance, competition and influence | `tests/phase4-c18-dynamics.js` (5 groups covering C18-1..9); current branch rerun not performed | PARTIAL — test-to-code trace mapped; original spec and rerun missing |
| C19 | Civilization Infrastructure & Economic Interdependence; test sub-contracts C19-1..C19-12 | `agents/organizations.js`: infrastructure assets/investment, production, logistics capacity, suppliers, trade installments, maintenance/repair and economic interdependence | `tests/phase4-c19-infrastructure.js` (6 groups covering C19-1..12); current branch rerun not performed | PARTIAL — test-to-code trace mapped; original spec and rerun missing |
| C20 | Emergent Civilization & Autonomous World Evolution; test sub-contracts C20-1..C20-10 | `agents/organizations.js`: `computeCivilizationMetrics`, `runCivilizationEmergence`, `getCivilizationEvolutionSummary`, strategy adaptation, emergent clusters and shock handling | `tests/phase4-c20-emergence.js` (6 groups covering C20-1..10); current branch rerun not performed | PARTIAL — test-to-code trace mapped; original spec and rerun missing |

C1–C16 are not marked closed. Their aggregate test suite is evidence of
functional coverage, not a per-contract trace. C17–C20 are not marked closed
until canonical requirement text is recovered and current-branch tests pass.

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

These groups map to modules under `agents/` (notably `world.js`, `goals.js`,
`tasks.js`, `memory.js`, `communication.js`, `evolution.js`,
`scheduler.js`) and Kernel command ownership. They are not assigned to C1,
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
- If a registry entry exists after process restart but its executable object
  has not been rehydrated, deployment fails closed with
  `civ_deployment.factory_runtime_not_hydrated`. The protected Factory API
  currently exposes persisted entries but no runtime hydration operation.
- Actual inference execution additionally requires the injected Agent Factory
  to be configured with the real Domain #5 inference gateway; no live model
  execution is claimed by the registration-only test.
- `tests/agent-civilization-agent-factory.js` exercises the real factory and
  registry APIs, Kernel creation/spawn, executable object binding and
  idempotent repeated deployment. It has not yet been executed in a full
  repository checkout. Factory deployment is PARTIAL, not closed.

## Galaxy Network integration — blocked by branch composition

The actual Galaxy Network runtime was found on
`work/domain4-domain11-runtime-integration`, including:

- `network/index.js`: `GalaxyNetwork`, signed advertisements, peer directory,
  secure UDP transport, `secure-peer-established`, `secure-message`,
  `sendSecure()`, `directory`, and `health()`.
- `agents/network/nodeIdentity.js`: persistent Ed25519 identity and signed
  capability/role advertisements.
- `agents/network/nodeRegistry.js`: persistent authenticated node registry.
- `agents/network/loopbackDiscovery.js`: actual loopback discovery runtime.

These files are absent from `feature/agent-civilization-local-gaps`. The
Galaxy Network branch also contains Domain #4 integration work. Copying,
merging or editing those protected source files into this branch would cross
the user's explicit protection boundary.

A concrete adapter now exists at `civilization/networkBridge.js`. It lazily
requires `../network`, rejects anything that is not an actual
`GalaxyNetwork` instance, uses the real `sendSecure()` transport, and
exchanges bounded civilization/agent presence only after authenticated secure
peer establishment. The Composition Root accepts an injected real
`galaxyNetwork` instance, starts/stops only the bridge (not the Network
runtime), and the Agent Factory deployment publishes newly deployed agent
presence through it.

However, because `../network` and the identity/registry/discovery modules are
not present on this branch, this adapter cannot be instantiated or verified
here. It is not counted as completed runtime integration. The missing branch
composition is a hard dependency: supply the existing GAL-NET runtime while
leaving its protected source unchanged.

## Tests added / execution status

- `tests/agent-civilization-local-gaps.js`: 11/11 assertion groups passed in
  the earlier isolated implementation workspace; not a full checkout run.
- `tests/agent-civilization-learning-cycle.js`: added; full-checkout execution
  not yet evidenced.
- `tests/agent-civilization-learning-recovery.js`: added; not yet executed.
- `tests/agent-civilization-composition-runtime.js`: added; not yet executed.
- `tests/agent-civilization-agent-factory.js`: added; not yet executed.
- No Galaxy Network integration test is claimed: the actual runtime dependency
  is absent from this branch.
- Package scripts registered for the new focused suites, including
  `npm run test:agent-civilization-complete` (C1–C16 aggregate suite, C17–C20,
  memory/decision, learning, restart recovery, Composition Runtime and Factory
  deployment).
- No claim is made that the full C1–C20 suite or full repository suite passes.

## Remaining work

1. Execute the Composition Runtime, learning-recovery and Agent Factory
   integration tests on a full checkout; fix failures and run the existing
   C1–C20 test files.
2. Recover the authoritative C1–C20 contract source, then replace unresolved
   rows with exact requirement-to-code-to-test mappings. Until then the
   unresolved statuses are intentional.
3. Obtain an authorized branch composition supplying the actual GAL-NET
   runtime while preserving Domain #11 source unchanged; then connect the
   civilization presence/agent-discovery flow to the real secure channel.
4. Supply the protected Galaxy Network runtime through an authorized branch
   composition; then run a real two-node secure-channel integration test.
5. Run the complete local test suite and record exact exit codes and evidence.


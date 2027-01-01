# Agent Civilization — Local Gaps Progress

Status date: 2027-01-01
Working branch: `feature/agent-civilization-local-gaps`

This document records evidence-backed implementation status. A source file or
test file alone does not establish operational completion.

## Scope protection

- All changes in this workstream are under `galaxy-vnext/`.
- Domain #4 is extended only with executable `restoreAgent(agentId)`;
  its existing create/registry/specialize/test behavior is preserved.
- Provider / Domain #5 and the Galaxy Network transport core remain unchanged.
  Domain #11's civilization adapter (`civilization/networkBridge.js`) is extended
  only at the secure-presence integration boundary; it does not mutate the
  transport's peer identity, channel, or routing state.
- Step 1, Remaining Eight, v7, v8-A, v8-B and historical status records are not
  modified.
- Galaxy Network remains independent of SimulationKernel.
- Kernel remains the sole source of truth for committed agent outcomes and
  canonical WorldState. Civilization memory and decision ledgers are separate
  subsystem stores.

## C1–C20 contract-to-code-to-test traceability

The detailed evidence-backed matrix is maintained in
`docs/AGENT_CIVILIZATION_C1_C20_TRACEABILITY.md`, with the machine-readable
registry at `civilization/contracts/c1-c20-traceability.json` and executable
structural/evidence-path checks at `tests/agent-civilization-traceability.js`.

Recovery result:
- Canonical `SUBSYSTEM_SPECIFICATIONS.md` defines AGENT-CIV scope and requires
  a C1–C20 map, but does not define individual numbered contracts.
- `DEVELOPMENT_ROADMAP.md` records C1–C20 mapping as incomplete.
- `HISTORICAL_SPECIFICATION_RECONCILIATION.md` confirms original C18–C20
  specifications were not found.
- C1's historical status remains exactly
  `IMPLEMENTED, MECHANICS VERIFIED, NOT LIVE VERIFIED`.
- C2–C8 individual numbering is unresolved; the known C1–C8 group scope is
  retained without assigning guessed titles.
- Recovered discussion labels: C9 Performance optimization; C10 Autonomous agent intelligence; C11 Cooperation and teams; C12 Organizations and governance; C13 Autonomous organization activity; C14 Inter-organization trade; C15 Production and resources; C16 Technology and industrial evolution. These are historical labels, not recovered acceptance criteria.
- C9–C16 original acceptance documents
  and exact historical test identities remain incomplete.
- C17–C20 current test labels are not treated as canonical historical
  specifications.

Latest CI evidence: [run #31 / 53196697385](https://github.com/713566-ai/ai-galaxy-core/actions/runs/53196697385), commit
`a3c6ca17bad968278d194c039a524b2f83efc86f`, completed successfully.
The complete suite reports 121/121 core tests; C17 5/5, C18 5/5, C19 6/6,
C20 6/6; memory/decisions 11/11; learning recovery 2/2; Composition 2/2;
Factory deployment 3/3; Galaxy Network two-node loopback 20 assertions;
traceability 6/6; and the new memory recall/publication integration 3/3.
This does not close C1–C20. The traceability validator and memory integration
test are part of `test:agent-civilization-complete`.

## Collective learning, deterministic planning and organizational execution

- `civilization/collectiveKnowledge.js` consolidates the latest measured outcome
  for each action type from distinct active agents in one civilization. It
  accepts the explicit Kernel-backed provenance contracts for individual
  learning, terminal collective goals/tasks, and terminal organization projects;
  each source has a strict content schema. A collective fact requires at least
  two contributors; deterministic IDs make repeated consolidation idempotent.
- `learningCycle.runTick()` now publishes Kernel-committed individual learning
  and then invokes collective consolidation when the Composition Root injects
  the service. This connects measured outcomes to durable shared knowledge.
- Before each agent's deterministic cycle, `AgentScheduler` imports visible
  collective facts into that agent's Kernel-owned knowledge memory through the
  normal `agent.command` pipeline. The deterministic planner therefore scores
  candidates using collective knowledge; the LLM is not the authority and
  cannot write WorldState.
- `collectiveGovernance` validates executable organizational proposals and
  automatically invokes `collectiveActionExecutor` when a vote reaches its
  accepted quorum/supermajority. The initial action adapter creates the
  corresponding measurable shared goal for every active electorate member in
  the same civilization. Stable Kernel command IDs make retries idempotent.
- The collective execution integration test verifies knowledge import,
  deterministic planner score adjustment, accepted-vote dispatch, shared goal
  creation, repeat-safe execution, and feedback of terminal Kernel-owned goal
  outcomes into per-agent measured-learning records followed by a new
  multi-agent collective consolidation. The current executable action
  contract remains the bounded `goal:<goal_type>` set; goal completion is
  recorded only from the persisted goal status/progress, never inferred from
  the vote or command acceptance.

Latest complete Agent Civilization CI evidence for this layer:
[run #92 / 53201276570](https://github.com/713566-ai/ai-galaxy-core/actions/runs/53201276570)
completed successfully. The run verifies the complete suite, including
collective memory import into Kernel-owned agent memory, deterministic
planner-scoring evidence, accepted governance vote dispatch, shared goal
creation, repeat-safe execution, and the 6/6 collective execution integration
assertions. Real Kernel research actions advance the collective goal metric to
its target; the learning cycle publishes per-agent measured outcomes,
reconsolidates them, and confirms the refreshed collective result influences
the next deterministic planning pass. A follow-up assertion additionally
checks that a manually closed goal without measured target attainment is not
published as a successful outcome; its CI run is in progress.


## Galaxy Network civilization presence hardening

- The Composition Root's default provider enumerates every active Kernel-owned
  civilization agent, not only agents registered in the optional Agent Factory.
  Factory metadata enriches role/capabilities when available; non-Factory
  agents remain discoverable from their Kernel identity and skills.
- The bridge exposes a read-only local presence snapshot so composition tests
  can verify the exact data that is advertised.
- The Composition Root connects the bridge to the Kernel event stream. Committed
  agent spawn/lifecycle/delete and civilization/empire creation events trigger
  a fresh presence publication; peers do not depend on deployment-only manual
  refresh calls.


- The civilization bridge accepts presence only from authenticated Galaxy
  Network peers and an owner-authorized active local node identity.
- Presence envelopes carry a monotonically increasing sequence and send time.
  The receiver requires a currently established secure channel, rejects stale
  timestamps and non-increasing per-peer sequences, and discards cached presence
  on peer block/path suspicion. Suspect/blocked peers are quarantined: delayed
  messages remain rejected until a new authenticated secure session is
  established. Replay state is also discarded when a peer expires or a new
  authenticated session is established, allowing a restarted peer to begin a
  fresh sequence. Bridge health exposes the quarantined-peer count, and
  quarantine state is pruned when peers leave the discovery directory.
- The two-node loopback integration verifies real secure presence exchange,
  stale/replayed-envelope rejection, reconnect replay-window reset, and peer
  expiry cleanup. The test now contains 44 explicit assertions, including immediate cache invalidation on peer block/path suspicion.
- Cached remote presence records and nested agent/civilization arrays are
  deeply immutable, preventing one subscriber from altering data observed by
  other consumers. Stopping the bridge detaches its Kernel event subscription;
  a stopped bridge does not publish later lifecycle changes.
- Remote presence remains descriptive network metadata; it is not imported
  into Kernel WorldState or treated as trusted collective-learning evidence.
- Latest complete Agent Civilization workflow: [run 53218582181](https://github.com/713566-ai/ai-galaxy-core/actions/runs/53218582181),
  completed successfully. It includes the 44-assertion two-node presence test,
  event-driven refresh, quarantine/session validation, and shutdown cleanup.

## Collective task delegation

- Collective governance now accepts a bounded `task:<kind>` action contract in
  addition to `goal:<type>`.
- An accepted task decision selects the active electorate member with the
  lowest current non-terminal task load as coordinator, using agent ID as a
  deterministic tie-break. Through Kernel commands it creates one assigned
  task for the coordinator and delegates one task to each peer.
- Delegated tasks retain creator, assignee, delegation provenance, decision
  correlation, stable task IDs, and a delegation message in Kernel-owned
  civilization state. Repeated execution reuses the same Kernel command IDs,
  preventing duplicate tasks or messages.
- Supported task kinds are the existing dispatcher task kinds:
  `gather_resources`, `research_module`, `share_knowledge`,
  `group_coordination`, `trade_execution`, `dev_analysis`, `dev_spec`,
  `dev_test`, and `dev_review`.
- The integration test exercises the governance quorum, coordinator task,
  peer delegation, persisted assignment/provenance/message, and idempotent
  re-execution. This delegation path passed [CI run #99](https://github.com/713566-ai/ai-galaxy-core/actions/runs/53202453672).
- The automatic Learning Cycle reconciliation now observes terminal
  delegated tasks, publishes only Kernel-persisted task results, and
  consolidates outcomes from distinct participants. The first full feedback
  run exposed a test assertion that expected a second consolidation after the
  Learning Cycle had already consolidated; the assertion is corrected to
  verify the automatic report and shared memory evidence. Workload-based
  coordinator selection is also covered by the updated integration test; its
  The complete end-to-end suite passed in [CI run #111](https://github.com/713566-ai/ai-galaxy-core/actions/runs/53203036058), including the workload-aware coordinator and automatic measured-task feedback assertions.

## Collective team formation

- Governance additionally accepts the bounded `group:form_team` action.
  Once the proposal reaches quorum and threshold, the executor creates a
  persistent Kernel-owned team and enrolls the accepted electorate.
- The least-loaded active member becomes the team leader; task load is
  measured from non-terminal Kernel-owned tasks, with a stable agent-ID
  tie-break. Team creation and each membership change use stable command IDs.
- Re-executing an accepted decision is idempotent: it cannot create a second
  team or duplicate membership.
- The integration test verifies the accepted vote, workload-aware leadership,
  team membership, and repeat-safe execution. CI confirmation is pending.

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
- Verified in GitHub Actions run #8: Kernel commit survives the simulated
  interruption, a fresh Kernel/memory instance recovers, and retry publishes
  the durable lesson exactly once.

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
  Verified by GitHub Actions run #8 (3/3 integration groups passed).

## Civilization memory in the autonomous decision loop

- `AgentScheduler` accepts the Composition Root's durable
  `civilizationMemory` service. The Composition Root initializes memory
  before the scheduler and exposes the exact dependency binding.
- When an explicitly enabled LLM provider is used, the scheduler retrieves
  at most eight memory entries for the active agent's civilization and passes
  a bounded projection (maximum 2,000 content characters per entry) as
  `memoryContext`. Access is evaluated by the memory service using the
  calling agent identity and civilization: own private entries and authorized
  shared entries can be read; peer-private and other-civilization entries are
  excluded. The LLM still only selects among deterministic admissible
  candidates; memory cannot submit commands or mutate Kernel state.
- The HTTP LLM adapter forwards the bounded memory context to the configured
  provider. Without `useLlm` or an enabled provider, the deterministic path
  remains unchanged and no memory is sent externally.
- `learningCycle.runTick()` now publishes committed Kernel learning to
  persistent civilization memory only when the deterministic lesson ID is
  absent. Repeated sweeps are reported as skipped, not as fresh publications.
  An explicit `maxAgents: 0` is now respected by AgentScheduler, allowing a
  publication/recovery sweep without scheduling another agent action.
- New integration test:
  `tests/agent-civilization-memory-recall.js` checks same-civilization
  visibility, owner-private visibility, peer-private exclusion, cross-
  civilization isolation, bounded context, automatic publication and
  duplicate suppression. It is included in
  `test:agent-civilization-complete`.

## Galaxy Network integration — selectively imported and runtime verified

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

GitHub Actions run #8 executed this test successfully: two actual local
GalaxyNetwork instances exchanged authenticated secure presence over real
loopback UDP; all 20 assertions passed. This verifies the two-node local
runtime path, not separate-process or physical-node qualification.

## Tests added / execution status

- `tests/agent-civilization-local-gaps.js`: 11/11 assertion groups passed in
  the earlier isolated implementation workspace; not a full checkout run.
- `tests/agent-civilization-learning-cycle.js`: PASS in run #8.
- `tests/agent-civilization-learning-recovery.js`: PASS in run #8 (2/2 groups).
- `tests/agent-civilization-composition-runtime.js`: PASS in run #8 (2/2
  groups), including a real GalaxyNetwork instance injected into Composition
  Root and restart recovery of civilization memory/decisions/learning.
- `tests/agent-civilization-agent-factory.js`: PASS in run #8 (3/3 groups),
  including a reconstructed Composition Root restoring the executable agent.
- `tests/agent-factory-minimal-scope.js`: PASS in run #8; restore after process
  reconstruction and after specialization, real Gateway invocation and
  persisted inference result are asserted. The test provider is deterministic;
  this does not claim live external OAuth access.
- `tests/agent-civilization-galaxy-network.js`: PASS in run #8; real two-node
  GalaxyNetwork + LoopbackDiscovery + secure bridge, 20 assertions.
- Package scripts registered for the new focused suites. The
  `npm run test:agent-civilization-complete` script includes the C1–C16
  aggregate suite, C17–C20, memory/decision, learning, restart recovery,
  Composition Runtime, Factory deployment, Domain #4 executable restore
  (including specialization), and the real two-node owner-authorized Galaxy
  Network test.
- Workflow: `.github/workflows/agent-civilization-tests.yml`.
- GitHub Actions run #8: `53194109356`, commit
  `cba1d74b7a3e31e3a460b14032925585e9ae4e98`, conclusion `success`.
- `npm run test:agent-civilization-complete`: process exited 0. The aggregate
  `tests/run-tests.js` reports 121/121; C17 5/5; C18 5/5; C19 6/6; C20 6/6;
  Memory/Collective Decisions 11/11; learning, learning recovery, composition,
  Factory deployment, Factory restore and the real two-node network test all
  passed. The workflow job completed successfully.

## Remaining work

1. Recover the original individual C1–C8 contract names/acceptance criteria,
   exact C9–C16 acceptance documents and the approved C17–C20 canonical
   specifications. Historical C1–C16 statuses are preserved; missing
   per-contract acceptance text remains explicitly unresolved.
2. Continue only after obtaining the authoritative source contracts. Do not
   infer or mark the unresolved matrix rows closed without them.



## Autonomous organization economy and joint production

The collective action executor now supports the following Kernel-backed organization
decisions:

- `organization:form`: creates a persistent team from the accepted electorate and
  upgrades it to an organization through the organization's existing domain function.
  Organization specialization is inferred deterministically from the active members'
  skill profiles, with engineering as the stable fallback when no domain skill exists.
- `organization:pool_resources`: each participating member contributes at most 10%
  of the member empire's currently available resources, capped at 10 units. A zero
  surplus is skipped. Contributions debit the source empire and credit the organization.
- `organization:pool_treasury`: applies the same bounded contribution policy to
  empire treasury and records the contribution in the organization ledger.
- `organization:allocate_project`: the organization leader reserves a bounded share
  of unreserved treasury for a shared project and assigns the linked task to an active
  electorate member selected by current task load.
- `organization:launch_production`: the active organization leader starts a
  production project using the existing specialization template, with the existing
  production limits, treasury/resource reservations and project state.

All mutations are dispatched as `agent.command` / `dev.command` Kernel commands.
The dispatcher does not mutate WorldState outside the Kernel command path. Stable
command IDs make retries idempotent. The integration suite now exercises organization
formation, resource pooling, treasury pooling, project budget allocation, production
launch, reservation state, ledger entries, retry behavior, and actual Kernel tick
progression through the existing autonomous organization cycle until production
completes and issues its output.

These tests verify the local deterministic execution path; they do not claim a
multi-device or live production economy qualification.

Organizational consent and retry safety:

- Team/organization execution enrolls only active electorate members who voted for the
  accepted option. Dissenting and abstaining members are not enrolled or charged.
- Resource and treasury contributions are recomputed from current Kernel balances,
  correlated to the collective decision in the organization ledger, and skipped on
  retry once the matching contribution exists.
- Project-budget allocation checks for the decision's existing project before
  calculating a new budget, preventing a retry from changing the command payload
  after the first reservation.

The existing organization treasury contribution path now enforces the declared
`MAX_ORG_TREASURY` cap before debiting an empire. This closes a gap where repeated
member contributions could exceed the organization treasury capacity.

Inter-organization cooperation now has a consent-gated collective action:
`organization:form_alliance` requires affirmative votes from the leaders of two
active organizations in the same civilization. The executor creates the alliance
through the founder leader's Kernel command, then enrolls the partner through its
own leader's Kernel command. Stable command IDs and persisted alliance membership
make partial retries safe; a dissenting organization is not enrolled.

Allied trade is now exposed as a collective action as well. It requires affirmative
votes from both organization leaders, an active alliance, and sufficient unreserved
balances on both sides. The proposer creates a Kernel-backed trade agreement with
bounded treasury-for-resource installments; the receiving organization's existing
autonomous cycle evaluates the offer, reserves both obligations, and both organization
cycles settle installments through their Kernel-owned ledgers. The integration test
drives real simulation ticks and verifies completed agreement state and directional
resource ledger entries.

The alliance execution path now also supports synchronized joint production. Both
organization leaders must affirm the decision; each organization starts its own
specialization-driven production project through its Kernel command, and both
projects carry the same joint decision identifier. Retries discover the already
persisted project in each organization instead of creating duplicates. This is a
coordinated pair of independently budgeted production projects, not a shared
cross-organization inventory or a single atomic multi-org transaction.

Completed organization projects now feed measured learning back into civilization
memory. The reconciler accepts only terminal Kernel-owned project state, records
the responsible organization leader, specialization, output, budget and success,
and uses deterministic outcome IDs for idempotency. The two leaders of a completed
joint production pair therefore provide two independently attributable observations;
the collective knowledge consolidator can aggregate them into a reusable
`joint_organization_production` fact. Votes and command acceptance are not treated
as production success evidence.

A lifecycle boundary issue was corrected: the temporary team inactivity TTL previously
also visited persistent organizations during scheduler maintenance. Organizations are
now excluded from team-only expiry/conflict maintenance and remain governed by their
own autonomous organization cycle. Integration coverage verifies that organizations
survive repeated world ticks while joint production progresses.

Governance-funded general organization projects now persist their originating decision
ID directly in the Kernel-owned project record, not only in the command response. This
closes the attribution gap in project learning: once the autonomous organization cycle
finishes the project, reconciliation can associate the terminal result with the
accepted collective decision and publish its measured success/failure and budget
evidence exactly once. Integration coverage verifies the stored correlation and
resulting civilization-memory record.

Production measurement was tightened: each production project now stores actual
issued output separately from its planned output. Civilization learning uses the
measured amount (including capacity/world-pool shortfalls) rather than the template
target, so collective success evidence cannot overstate production. The integration
suite checks actual output is finite and bounded by the planned amount.

Allied organizations can now transfer unlocked technology through a collective
decision. Both organization leaders must affirm; the source must own the technology,
the target must not already have it, and all technology prerequisites must be met.
The transfer uses the existing organization technology-unlock path, records the
originating decision on the target technology record, and is retry-safe. The
integration path researches an actual technology through Kernel ticks, forms an
alliance, shares it with the partner organization, and verifies the persisted
shared-source provenance and duplicate-safe retry.

Organization research initiation is now available through collective governance.
An accepted decision launches a prerequisite-checked research project through the
Kernel, with the decision ID stored on the project itself. When the autonomous
organization cycle completes research, reconciliation publishes a distinct
`organization_research` measured outcome (including the technology identifier)
to civilization memory. Repeated execution reuses the original project; it does
not launch duplicate research.

Autonomous project execution now distinguishes failed linked work from unfinished work.
When a Kernel-owned task reaches `failed`, the organization cycle cancels its linked
budget project, releases unspent treasury/resources, records the cancellation, and
lets measured-outcome reconciliation publish a failed result. It no longer continues
spending the project budget and incorrectly reports completion after its assigned
work package failed. The integration test drives a real failed task and verifies
cancellation, budget release, and negative learning evidence.

The organization outcome test now exercises the production composition path rather
than calling the reconciler directly: after Kernel ticks complete/cancel the projects,
the regular civilization learning cycle discovers terminal records, publishes each
measured outcome, consolidates collective knowledge, and a repeat cycle confirms
idempotent skips.

Organizations now adapt their economic specialization from measured production
history. The Kernel-owned organization cycle reviews recent terminal production
projects, maps actual output kinds to engineering, trade, or research capabilities,
and requires at least three samples plus a sustained score advantage before
switching. Failed/cancelled projects count as failures; output efficiency is capped
against the declared target. Reviews are deterministic, limited by a 12-tick
cooldown, recorded in a bounded evolution history and organization ledger, and
cannot oscillate on repeated same-tick cycles. Regression coverage is included in
the complete Agent Civilization suite as Phase 6.9.

Autonomous production no longer always falls back to the specialization's generic
template. When an organization has no active project and can produce, it now selects
an eligible production chain from its measured resource/funding/knowledge needs,
specialization, unlocked technology, operational infrastructure, and actual
available treasury/resources. Ineligible chains are excluded before selection, and
the existing project-start validation remains the final authority. Phase 6.9 tests
cover extraction, finished-goods, research-service selection and offline-infrastructure
rejection.

A prerequisite mismatch uncovered while exercising the autonomous chain selector
was corrected: finished-goods production now depends on the existing
`tech_industrial_assembly` technology, and industrial/research services on
`tech_empirical_method`. This removes references to technology identifiers that
do not exist in the canonical organization technology tree.

Supply resilience now includes preventive diversification, not only post-failure
recovery. When measured inbound supply concentration reaches 65% or more, an
organization with sufficient treasury searches for an eligible supplier outside
its current supplier set and proposes a bounded, installment-based resource trade.
Conflicts, inadequate supplier balances, and existing trade blocks remain enforced.
The C19 integration test verifies that an alternate supplier is approached while
the primary supplier is still operational, before inducing the outage/recovery case.

Production accounting now treats a project that consumes its reserved inputs but
cannot obtain any output from the world pool as `failed`, not successful. It does
not increment completed-production/window-output counters, records a failure ledger
entry, applies negative organizational feedback, and is published as a failed
measured outcome to collective learning. Partial positive output remains measurable
as a completed result. A C19 regression test empties the world output pool and checks
the terminal status, metrics, ledger and reputation change.

Autonomous treasury decisions now protect a minimum operating reserve equal to two
maintenance cycles for non-offline infrastructure, with a small base reserve when
there is no upkeep. Autonomous research, production-chain selection, infrastructure
investment, project budgets, supply-recovery/diversification proposals, and treasury-
backed trade terms use discretionary funds after this reserve. Direct member
contributions and existing Kernel accounting are unchanged. The reserve falls
automatically when assets go offline, so it does not permanently lock unavailable
maintenance funds. Phase 6.9 verifies the reserve calculation and available balance.

The operating reserve is now enforced at the commitment boundary, not only by
autonomous selectors: production, research, infrastructure investment, allocated
project budgets, and treasury-backed trade offers/acceptance all calculate available
discretionary treasury after the infrastructure reserve. This prevents direct or
collective commands from bypassing the same solvency rule. C19-14 exercises a direct
production-start attempt just below the reserve boundary and verifies no budget or
project mutation occurs.

## Galaxy Network and Agent Factory integration hardening

The live Civilization Composition Root now derives Galaxy Network presence from
current authoritative runtime state when explicit providers are not supplied.
Civilization counts are calculated from active Kernel-owned Agent Civilization
records and their current empire ownership. Agent presence is drawn from the
persistent Agent Factory registry, but only agents with an active Kernel runtime
record and resolvable civilization ownership are published. Custom providers
remain supported as explicit overrides. This prevents the default network bridge
from silently advertising an empty civilization while the local Kernel and Factory
already contain active agents.

Agent deployment is now serialized per agent identity within the process. Concurrent
requests for the same identity execute in order, so only the first request creates
the Factory registry entry and Kernel agent; subsequent requests reuse those
identities. A regression test submits simultaneous deployment calls and verifies
one Factory registration, one Kernel spawn, and an active runtime record.

Deployment rollback now removes both a newly-created persistent Factory entry and
its in-memory executable runtime object when Kernel identity ownership conflicts.
Existing Factory entries are never removed by this rollback. The conflict regression
test verifies that the conflicting Kernel agent remains untouched and the newly
created Factory runtime is fully discarded.

The secure civilization presence bridge now prunes cached remote civilization and
agent presence when the corresponding authenticated Galaxy Network peer expires.
The two-node network integration test verifies that presence is removed from bridge
health and lookup after directory pruning.

The Composition Root integration test now covers actual Agent Factory deployment
through the same Kernel and network-enabled root, and restores the executable Factory
agent after reconstructing the root from persistent state. These changes remain
inside `galaxy-vnext/`; the SimulationKernel remains the sole owner of WorldState.

Collective learning consolidation now accepts only measured-learning entries carrying
Kernel-committed provenance, a valid action identifier, a finite numeric outcome and
a valid non-negative simulation tick. Malformed numeric values and unverified remote
claims are excluded before aggregation; evidence is still deduplicated per active
civilization member. Regression coverage verifies that two forged remote claims do
not create a collective lesson and that malformed numeric evidence is ignored.

Galaxy Network civilization-presence envelopes now carry a monotonically increasing
per-process sequence. The bridge rejects non-monotonic/replayed envelopes and
messages whose timestamp is outside the five-minute freshness window. Peer expiry
clears both cached presence and replay sequence state, allowing a newly established
peer session to begin a fresh sequence. The real two-node integration test injects
both a replay and a stale high-sequence message and verifies neither can replace the
last accepted civilization presence.

Replay protection is scoped to an authenticated peer session. When Galaxy Network
establishes a fresh secure channel, the bridge discards that peer's previous cached
presence and sequence watermark before publishing current local presence. This
allows a restarted peer to begin a new sequence without accepting replayed messages
inside the prior session.

### Galaxy Network path-suspicion quarantine

A path-suspect or blocked peer is now quarantined at the civilization-presence
integration boundary. Clearing the cached presence and replay watermark alone
was insufficient: a delayed `secure-message` event could repopulate the cache
while the old secure-channel object still reported `established`. The bridge
now rejects all presence envelopes from quarantined peers until a new
`secure-peer-established` event clears the quarantine and starts a fresh replay
window. Quarantine entries are pruned after the peer leaves the discovery
directory.

The real two-node Galaxy Network integration test now exercises the delayed
message after `peer-path-suspect`, confirms that it cannot restore presence,
then verifies that a newly established secure session can publish presence
again with a reset sequence. This extends the existing blocked/path-suspect
coverage; it does not change GAL-NET transport routing or peer identity.

The recovery handler additionally verifies that the peer remains in the
discovery directory, its concrete secure-channel state is `established`, and
the event's session ID exactly matches the live channel before clearing
quarantine. A synthetic, stale-session, or delayed
`secure-peer-established` event cannot reopen a path-suspect channel. The
integration test asserts this negative case against real transport state
rather than treating an emitted event as proof of reconnection.

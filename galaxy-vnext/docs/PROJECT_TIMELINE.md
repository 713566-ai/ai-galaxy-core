# Project Timeline and Delivery Control

**Planning inventory version:** 1.0.0  
**Scope authority:** [`GLOBAL_MASTER_PLAN.md`](./GLOBAL_MASTER_PLAN.md) and
[`DEVELOPMENT_ROADMAP.md`](./DEVELOPMENT_ROADMAP.md)

**Baseline date:** 2026-12-28  
**Status:** planning baseline; not a release commitment  
**Planning capacity:** one full-time engineer, with ordinary review/support
availability. Calendar estimates exclude holidays and assume no major scope
change. A second independent contributor can shorten only the explicitly
parallelizable lanes.

## Executive estimate

The schedule below is a historical planning baseline, not the complete or
current estimate for Global Master Plan v1.1.0. The canonical plan now specifies
the full civilization objective, independent P2P/VPN/onion network, and
`GALAXY-ECON-EXT`. Those additions require a measured reforecast. External
financial execution, legal entity operations, public deployment and network
launch remain separately authorized even though their target architectures are
specified.

| Scenario | Remaining elapsed time | Approx. finish from baseline | Interpretation |
| --- | ---: | --- | --- |
| Optimistic | 72–90 weeks | 2028-05-15 to 2028-09-18 | One engineer, stable requirements, low rework; parallel lanes only where independent |
| **Base** | **90–130 weeks** | **2028-09-18 to 2029-06-25** | One engineer, sequential critical path, evidence-led integrations and fixes |
| Conservative | 140–200 weeks | 2029-09-10 to 2030-11-06 | Significant redesign, device/performance constraints, integration defects, or expanded DoD |

These are engineering estimates, not a promise. The “optimistic” case does not
remove verification. Every module still needs unit, integration, recovery, and
acceptance evidence appropriate to its risk. No task is considered done merely
because code or a test file exists.

## Remaining work by major module

Effort ranges are **implementation + integration + testing/stabilization** in
person-weeks. They overlap where modules share contract, security, recovery, or
release work, so they must not be summed directly. They are calibrated against
the full dependency path below; actual throughput and rework will replace this
initial estimate at the first gate reviews.

| Module / outcome | Current evidence | Remaining work and exit evidence | Dependencies | Integration complexity | Effort: build / test / total |
| --- | --- | --- | --- | --- | ---: |
| Core Phase 7.3 ingress/recovery | 34 dedicated tests passed; durable receipts/cursors, writer fencing, transition crash tests, cursor-validated backup, and guarded malformed-lock recovery implemented | Independent review; coordinated multi-writer point-in-time backup; API/runtime integration; retention-gap operator policy. Exit: reviewed PASS with reproducible restart/fault evidence | Kernel WAL, event bus, root, persistence, backup manager | High | 1–3 / 2–4 / **3–7** |
| Core/runtime and operational hardening | Main regression suite reported passing 118 tests; API, kernel and runtime exist | Full lifecycle composition, backup/restore including owned data, lock/recovery, security configuration, observability, Android/Termux resource qualification | Phase 7.3 contracts, persistence | High | 3–6 / 2–4 / **5–10** |
| Subsystem contract and data ownership | Event bus and ingress boundaries exist; docs now describe ownership | Formal schemas/versioning, error/retry rules, migration compatibility, subsystem lifecycle and integration tests | Phase 7.3, runtime | Medium-high | 2–4 / 1–3 / **3–7** |
| Agents and intelligence | Agent modules and Phase 4/5 tests exist | Audit real capabilities vs stubs; authorized proposal-to-command path; safety gates; persistence; deterministic replay; enable only gated, bounded cycles after Phase 7.3 PASS | Core runtime, subsystem contracts | High | 4–8 / 3–6 / **7–14** |
| Digital civilization and social systems | Civilization composition/event foundations exist | Define domain DoD, durable domain state, behavior/interaction rules, bounded simulations, recovery and end-to-end scenarios | Agents, core contracts | High | 5–9 / 3–6 / **8–15** |
| Economy Stage 6 integration | Many Stage 6 files and phase tests exist; existence is not proof of operational integration | Audit each component’s supported status; connect through authorized kernel commands; simulated-only labeling; ledger/reconciliation and failure tests; explicitly keep real payments disabled | Phase 7.3, runtime, security, agents | Very high | 5–10 / 4–8 / **9–18** |
| Science and Technology Intelligence | Technology discovery modules exist; ingress exists | Verify source adapters and unsupported-source labels; provenance, deduplication, safe ingestion, durable knowledge/evaluation, subsystem integration | Contracts, agents, runtime | Medium-high | 3–6 / 2–4 / **5–10** |
| Galaxy Network | No verified independent live network | Specify protocol/trust/identity, peer lifecycle, transport, partition/rejoin, consistency, abuse controls, telemetry; multi-process/node integration tests. Local simulation does not count | Core persistence, contracts, security | Very high | 7–14 / 5–10 / **12–24** |
| Privacy layer | No verified independent privacy network | Threat model, data minimization, keys/identity, retention, access control, transport/storage protections, leakage tests and independent review | Network protocol, security model | Very high | 5–10 / 4–8 / **9–18** |
| Swarm control plane | Not established as production-ready | Membership, coordination, bounded authority, safety/failure handling, durable task state, adversarial and partition tests | Network, agents, contracts | Very high | 4–8 / 3–6 / **7–14** |
| Game/client platform | No verified end-to-end client acceptance evidence in this pass | Define product flows and API contract, client implementation, compatibility, usability/accessibility, offline/error handling, end-to-end tests | Stable API, civilization domain | High | 4–8 / 3–5 / **7–13** |
| Controlled Meta-Evolution | Not verified; must remain gated | Sandboxed proposal/build/evaluate/rollback, signed approval boundary, reproducible artifacts, capability restrictions and escape/failure tests | Agents, product/test pipeline, security | Very high | 5–10 / 4–8 / **9–18** |
| Release qualification and documentation | Docs are being added; no full-release PASS | Formal product DoD, clean-install/upgrade/restore, long-running and load tests, vulnerability review, supported-platform matrix, runbooks and release checklist | All release-critical modules | High | 3–6 / 3–6 / **6–12** |

**Scope caveat:** “real network,” “privacy network,” external economic activity
and financial integrations require additional product, legal, operational and
security decisions. This planning record does not authorize public launch or
handling real money/data. Its historical estimates do not cover the complete
new external-economic milestone sequence and must not be presented as a current
whole-ecosystem forecast.

## Critical path

`Phase 7.3 PASS → core/runtime recovery and backup → stable contracts →
agent safety gates → civilization/economy/science integrations → network and
privacy → swarm/client/meta-evolution → final qualification`

The order is intentionally conservative:

1. Autonomous cycles stay disabled until Phase 7.3 has a reviewed PASS.
2. Subsystems cannot be called integrated until their mutation path, recovery,
   and ownership contracts are evidenced.
3. Network-dependent swarm work waits for a real network protocol and test
   harness; a local mock is not a network milestone.
4. Final qualification waits for scope decisions and integration evidence.

## Work that can run in parallel

With separate owners and agreed interfaces:

- Independent Phase 7.3 review can proceed alongside test-fixture and backup
  design, but must not modify the same ingress implementation concurrently.
- Science source audit and Economy Stage 6 inventory can run alongside core
  runtime work as read-only discovery; integration waits for contracts.
- Network threat/protocol design and client requirements can begin while
  subsystem work proceeds; implementation depends on approved interfaces.
- Documentation, test plans, and supported-platform inventory can proceed
  throughout.

For one engineer, these items mostly remain sequential. Parallelizing without
owners or stable contracts tends to move integration defects later rather than
save elapsed time.

## Calendar checkpoints

Checkpoint cadence is two weeks. Dates are the **base-plan review points**,
not mandated completion dates. At each checkpoint update forecast, evidence,
risks, and actual effort; move downstream dates rather than compressing tests.

| Checkpoint | Review date | Planned outcome / decision |
| --- | --- | --- |
| C0 | 2026-12-28 | Baseline this plan; record known test evidence and release blockers |
| C1 | 2027-01-11 | Phase 7.3 independent review findings; transition/fault matrix agreed |
| C2 | 2027-01-25 | Crash/restart and storage-failure cases; resolve defects or reforecast |
| C3 | 2027-02-08 | Cross-process fencing and backup/restore design; no PASS unless evidenced |
| C4 | 2027-02-22 | Phase 7.3 gate decision; if PASS, freeze contract for downstream integration |
| C5 | 2027-03-08 | Runtime/root lifecycle and persistence ownership integration |
| C6 | 2027-03-22 | Recovery, backup/restore, API/runtime integration test report |
| C7 | 2027-04-05 | Subsystem contracts, schema/version and migration rules accepted |
| C8 | 2027-04-19 | Agent capability audit and bounded command-path integration |
| C9 | 2027-05-03 | Agent safety/replay evidence; decide whether bounded cycles can be enabled |
| C10 | 2027-05-17 | Civilization domain acceptance scenarios and durable-state plan |
| C11 | 2027-05-31 | Civilization integration/recovery report |
| C12 | 2027-06-14 | Economy Stage 6 support matrix; simulations clearly distinguished from external services |
| C13 | 2027-06-28 | Economy integration, ledger/reconciliation and negative-path evidence |
| C14 | 2027-07-12 | Technology/science provenance and safe-ingestion gate |
| C15 | 2027-07-26 | Science integration and cross-subsystem test report |
| C16 | 2027-08-09 | Network/privacy threat model, protocol, and independent test plan approved |
| C17 | 2027-08-23 | Peer/partition prototype evidence; reforecast network and privacy work |
| C18 | 2027-09-06 | Internal network qualification decision; no public deployment implied |
| C19 | 2027-09-20 | Privacy threat/leakage evidence and remediation review |
| C20 | 2027-10-04 | Swarm control-plane safety and degraded-mode tests |
| C21 | 2027-10-18 | Client end-to-end acceptance and compatibility evidence |
| C22 | 2027-11-01 | Meta-evolution sandbox, approval, rollback and reproducibility gate |
| C23 | 2027-11-15 | Release-candidate recovery, performance and security review |
| C24 | 2027-11-29 | Optimistic-case scope/evidence audit; accept, defer, or reforecast release blockers |
| C25 | 2027-12-13 | Reconcile actual effort, unresolved product DoD, and dependency changes |
| C26 | 2027-12-27 | Integration defect triage; preserve verification capacity |
| C27 | 2028-01-10 | Re-run affected module acceptance suites and recovery cases |
| C28 | 2028-01-24 | Network/privacy and unsupported-provider status review |
| C29 | 2028-02-07 | Cross-module data ownership and migration compatibility review |
| C30 | 2028-02-21 | Long-range evidence and scope review; no automatic release approval |
| C31 | 2028-03-06 | Re-test end-to-end recovery, backup and restore on supported target |
| C32 | 2028-03-20 | Soak/performance/security findings and remediation review |
| C33 | 2028-04-03 | Re-run full regression and product acceptance matrix |
| C34 | 2028-04-17 | Close or explicitly defer remaining release blockers |
| C35 | 2028-05-01 | Independent review of high-risk changes and evidence provenance |
| C36 | 2028-05-15 | Validate clean install, upgrade, rollback and operator runbooks |
| C37 | 2028-05-29 | Reconcile final supported-feature and unsupported-feature matrix |
| C38 | 2028-06-12 | Release-candidate evidence audit; reforecast remaining defects |
| C39 | 2028-06-26 | Final stabilization checkpoint; no test scope reduction |
| C40 | 2028-07-10 | Mid-plan evidence review; decide readiness or reforecast |

Later checkpoints are provisional. Re-baseline at C4 and after every major
module; if a gate slips, downstream milestones move. Continue the same two-week
checkpoint cadence after C40 through completion; dates after the first 80 weeks
are intentionally not assigned to unverified work items.

## Estimation and control rules

- Record actual start/finish, effort, tests run, defects found, and residual
  risk for each module in `IMPLEMENTATION_STATUS.md`.
- Re-estimate after Phase 7.3, core/runtime, and each integrated product module;
  use observed throughput and defect/rework rates, not optimistic intuition.
- Keep implementation and verification estimates separate. Do not borrow test
  time to recover a schedule slip.
- “Done” requires the stated integration evidence and accepted failure behavior.
- If a requirement is not testable or has no owner, mark it **UNSPECIFIED**,
  not complete.
- Maintain explicit unsupported labels for mocks, sandboxes, and unavailable
  external providers. Never count them as real integrations.
- Avoid public deployment, real payments, release publication, or `git push`
  without explicit authorization.

## Baseline progress record

At C0, the known Phase 7.3 implementation and dedicated test evidence are
recorded in `IMPLEMENTATION_STATUS.md`. Historical person-hours and elapsed
durations were not tracked, so no reliable plan-vs-actual variance can yet be
reported. Start collecting actuals from this baseline; do not fabricate
historical completion dates. The base range intentionally extends past the
listed 80-week checkpoint horizon because the scope includes unverified
network/privacy and product work.

## Master mission scope and reforecast (2026-12-28)

The estimates above were the initial roadmap baseline, not a complete estimate
of the expanded Master Development Directive. The directive includes persistent
universe/world simulation, internal AI engineering agents, an engineering
orchestrator, independent Galaxy and privacy networks, and multiplayer/client
delivery. Those additions are included below; the older 90–130 week base range
is retained as historical evidence and is **superseded for whole-project
forecasting**.

### Whole-project estimate

| Scenario | Elapsed time from C0 | Basis |
| --- | ---: | --- |
| Optimistic | 100–150 weeks | Stable contracts, low rework, independent capacity on approved disjoint work, and no provider/platform bottleneck |
| **Base** | **140–230 weeks** | Evidence-led single-engineer critical path, review and integration included; model quotas and Android throughput remain unknown |
| Conservative | 230–360 weeks | Substantial redesign, network/security findings, constrained resources, or expanded acceptance scope |

These are planning ranges, not promises or measured throughput. They include
implementation, integration, tests, stabilization, and security work. They
overlap across cross-cutting contracts, QA, and runtime work and must not be
summed into calendar duration. External deployment, public network exposure,
real-money handling, and public release remain separately authorized decisions,
not implied deliverables.

### Full mission work inventory

| Workstream | Evidence-led starting point | Remaining deliverables / exit evidence | Dependencies | Build / test+stabilize / total person-weeks |
| --- | --- | --- | --- | ---: |
| Kernel, world state, persistence and runtime | vNext kernel, deterministic RNG, WAL/recovery, API and supervisor exist; historical test evidence is in this file and `IMPLEMENTATION_STATUS.md` | Close Phase 7.3-R review and backup/lifecycle gaps; preserve sole WorldState ownership; qualify recovery, storage failures, observability and Android resource limits | None; foundational | 4–8 / 4–8 / **8–16** |
| Persistent universe and world simulation | vNext state has world metadata, empires, civilizations, agents, relations and technologies; full spatial universe not evidenced | Define and persist galaxies/systems/planets, navigation, gates, environmental/resource systems, biospheres, events, factions, settlements and history through deterministic commands | Kernel contracts, persistence, scheduler | 10–18 / 6–12 / **16–30** |
| Agent civilization and governance | vNext agent runtime, organizations, scheduler, Composition Root and C1–C20 references exist; complete C-contract evidence is not established | Verify every C1–C20 contract and tests; persistent identity/goals/memory/skills/relations; governance and bounded Kernel-command integration | Kernel gate, runtime, contracts | 8–16 / 6–12 / **14–28** |
| Economic civilization | Stage 6 modules and integration maps exist; module presence is not end-to-end integration evidence | Simulated production/consumption, markets/trade/logistics/prices/contracts/employment/investment/inequality; connect effects to owned state, commands/events, persistence and reconciliation; keep real payments disabled | Kernel, agent contracts, organizations | 12–22 / 8–14 / **20–36** |
| Technology Intelligence | vNext discovery, knowledge, evaluation, sandbox, DevAgent and adoption layers exist in source | Verify source adapters/provenance, durable knowledge and dependency graphs, research/adoption lifecycle, safe-ingestion boundaries, failure behavior and integration | Contracts, storage, security, agents | 8–14 / 6–10 / **14–24** |
| Game Factory and world generation | Legacy V142 factory and V143–V148 adjacent game components exist; working-world export/validation is not verified in vNext | Stable generation contracts; DNA/mechanics/world generation; deterministic validation; isolated build, runtime, export/version/rollback; real generated-world acceptance | Domain/API, persistence, security, client requirements | 12–22 / 8–14 / **20–36** |
| Controlled Meta-Evolution | Legacy V52–V62 pieces exist but the chain is not integrated; vNext proposal/adoption mechanisms exist with auto-apply prohibited | Self-model through proposal, sandbox, independent review, authorized test, approval, integration and real rollback; reproducibility and escape/failure evidence | Dev agents, sandbox, build/test, security | 12–22 / 8–14 / **20–36** |
| External Economic Activity (`GALAXY-ECON-EXT`) | Stage 6 and financial abstractions are local/simulated/sandboxed; no verified external revenue, customers or autonomous business operations | Ten stages: market intelligence; product commercialization; customer acquisition/sales; payment/revenue infrastructure; bounded business operations; financial management/compliance; sustainable revenue; self-financing; expansion; diversified external civilization. Require authorized entities/representatives, partner contracts, independently reconciled evidence and scoped authority | Product Factory, Stage 6, licensed/authorized financial partners, Human–AI, TI, shared security/legal/compliance and Self-Development | **Not estimated**; reforecast after contracts, jurisdictions, partners and acceptance evidence are defined |
| Internal AI development agents | vNext DevAgent/task/proposal components exist; they do not establish autonomous source-writing agents or a configured LLM connection | Architecture-aware read/search tools, authorized configured model adapter, task planning, isolated patch creation, test/review feedback and durable learning; prove tool permissions and failure fallback | Security, workspace isolation, provider configuration, test harness | 12–24 / 8–16 / **20–40** |
| Engineering orchestrator | No verified project-wide task orchestration subsystem established | Queue, agent/model registry, assignment, dependencies, isolated workspaces, results/reviews, integration gate, checkpoints/retries, progress and quota/resource ledger | Internal agent contracts, workspace and model adapters | 10–18 / 6–12 / **16–30** |
| Distributed swarm | Legacy swarm code exists; production distributed coordination is not evidenced | Authenticated discovery/identity/transport, bounded tasks, synchronization, consensus only where required, durable state, partition/failure recovery and adversarial multi-node tests | Contracts, real Galaxy Network, agent safety | 10–18 / 8–14 / **18–32** |
| Independent Galaxy Network | No verified independent vNext network subsystem established | Protocol/threat model, peer identity, encrypted authenticated handshake, discovery, relay/NAT strategy, topology, reconnection, tunnel mode, monitoring and multi-process/node evidence independent of Kernel | Security, keys, platform constraints | 16–30 / 10–18 / **26–48** |
| Privacy Network | No verified privacy-network qualification | Separate threat model, layered multi-hop routing, relay/rotation, isolation, metadata minimization, key lifecycle, leakage and adversarial tests; no Tor-like claim without evidence | Galaxy Network protocol and security review | 12–24 / 10–18 / **22–42** |
| Client, multiplayer and user interaction | vNext local HTTP API exists; complete client/multiplayer acceptance not established | User flows, identity/session, visualization, realtime synchronization, world/agent/economy controls, admin/monitoring, accessibility, offline/error and cross-platform E2E | Stable API/domain, world and network contracts | 12–22 / 8–14 / **20–36** |
| Security, governance and release qualification | Kernel/API gates exist; whole-product review and DoD remain open | Cross-system authn/authz, least privilege, secret/backup protection, auditability, resource caps, threat reviews, clean install/upgrade/restore, soak/load, runbooks and final acceptance | All release-critical workstreams | 10–18 / 10–18 / **20–36** |

The workstream ranges are intentionally broad and overlap. Re-estimate after
the core gate, agent/economy integration, and network protocol approval using
measured actuals. The critical path is:

`Phase 7.3-R review and closure → runtime/backup/API ownership → versioned domain and C1–C20 contracts → persistent world + agent/economy/technology integrations → internal engineering tools and orchestrator → controlled generation/meta-evolution → Galaxy Network → privacy → distributed swarm + multiplayer → system-wide qualification`

World-generation and technology-provenance discovery, client requirements,
network threat modeling, and DevAgent tool-boundary design may proceed as
separate read-only/design tracks. Implementation merges only after contracts
and disjoint workspace ownership are agreed. Galaxy Network must remain
architecturally independent of SimulationKernel even when the product integrates
both.

### Near-term two-week delivery gates

These are planned review windows, not claims of ongoing work. No actual time
spent or completion is recorded unless supported by a later work-log entry.

| Gate | Review date | Planned tasks and acceptance evidence |
| --- | --- | --- |
| C1 | 2027-01-11 | Review completed early as a read-only static review; remediate the confirmed recovery TOCTOU finding, agree lock-race tests, and maintain whole-project evidence matrix. No code-gate PASS by schedule alone. |
| C2 | 2027-01-25 | Complete reviewed storage/lock findings; define coordinated backup semantics, Root/API lifecycle wiring and retention-gap operator response; record owner and tests. |
| C3 | 2027-02-08 | Resolve or explicitly defer Phase 7.3 defects; lifecycle/API test plan and reproducible evidence package. |
| C4 | 2027-02-22 | Phase 7.3 PASS/FAIL decision only from accepted evidence; reforecast whole-project ranges. |
| C5 | 2027-03-08 | Runtime/Composition Root start-stop-restart/failure matrix, backup ownership contracts and targeted tests. |
| C6 | 2027-03-22 | Agent C1–C20 evidence matrix: exact contract, implementation, direct test body and Kernel/Scheduler/Root path. |
| C7 | 2027-04-05 | Versioned domain/event/data ownership contract; deterministic migration and recovery criteria. |
| C8 | 2027-04-19 | Internal DevAgent capability boundary: actual tools, provider configuration status, workspace isolation and non-execution guarantees. Analyzer round-two remediation is submitted; author reports direct test pass. Round-three independent review is required before acceptance or bridge integration. |
| C9 | 2027-05-03 | Offline TI provenance envelope: versioned attribution and trust/permission distinctions, focused tests, with network and Kernel route still disabled. |
| C10 | 2027-05-17 | Internal engineering tool permission policy: explicit read-only capability decisions and deny-by-default coverage, without a tool executor or runtime wiring. |
| C11 | 2027-05-31 | Engineering orchestrator foundations: deterministic bounded task queue and explicitly configured local resource-budget ledger, each with a passing focused direct test; no persistence, provider quota discovery or task execution. |
| C12 | 2027-06-14 | Versioned JSON checkpoint/restore for the in-memory engineering queue and admission/budget state passed focused tests; restore preserves configured limits. Persistence adapter remains separate; no task execution. |
| C13 | 2027-06-28 | Bounded internal review-gate state machine passed its focused test; reviewer decisions remain caller-asserted data and do not approve or apply code. |
| C14 | 2027-07-12 | Versioned caller-supplied task evidence validator passed its focused direct test with `verified:false`; next is in-memory workflow composition, not execution. |
| C15 | 2027-07-26 | In-memory workflow composes task admission, caller-evidence validation and review bookkeeping; focused direct test passes, but no DevAgent/runtime execution is wired. |
| C16 | 2027-08-09 | Versioned checkpoint/restore for composed workflow state passed focused tests; restore is pinned to original configured limits. Consistency remains in-memory; no autonomous execution is enabled. |
| C17 | 2027-08-23 | Independent KnowledgeStore and DiscoveryStore failed-save temp cleanup tasks; no persistence schema or coordinated backup changes. |
| C18 | 2027-09-06 | Optional HTTP LLM response-size bound with injected-fetch tests; no configured provider or live network call. |
| C19 | 2027-09-20 | Read-only inventory for the next dependency-ready local simulated-economy task; no payments or Kernel command wiring. |
| C20 | 2027-10-04 | Preflighted confirmed local expenses against available budget before ledger append; focused Phase 6.0 suite passed 24/24. No Kernel integration or crash-atomicity claim. |
| ENG-CONTINUOUS-EXECUTION-001 Stage A | 2026-12-28 | Reused existing in-memory queue/admission/review components; confirmed DevAgentBridge assignment invokes analysis only; inspected installed `opencode run` and session CLI help; confirmed local Ollama inventory currently exposes `qwen3:4b`. Analyzer acceptance remains a hard dependency only for future Analyzer/DevAgentBridge integration. |
| ENG-CONTINUOUS-EXECUTION-001 Stage B | 2026-12-28 | Implemented and directly tested a durable bounded task ledger with checksummed atomic replacement, exclusive writer fencing, state transitions, dependency gating and RUNNING→PAUSED recovery. This is not task execution or checkpoint payload persistence. |
| ENG-CONTINUOUS-EXECUTION-001 Stage C | 2026-12-28 | Wired durable checkpoint references into task ledger/runtime pause-resume; restart recovery to PAUSED and real changed-file digest mismatch/restore were tested. Pending operations are never automatically replayed. |
| ENG-CONTINUOUS-EXECUTION-001 Stage D | 2026-12-28 | Added provider capability registry, timeout/error/quota classification, bounded execution history and compatible fallback. Mock tests pass. Live local Ollama inventory confirms `qwen3:4b`; no inference was run. |
| ENG-CONTINUOUS-EXECUTION-001 Stage F slice | 2026-12-28 | Git worktree rejected for this checkout because `galaxy-vnext/` is untracked and absent from detached worktrees. Added controlled task-scoped copy workspaces with exclusive manager ownership, overlapping active-scope rejection, change manifests and base verification; direct tests pass. |
| ENG-CONTINUOUS-EXECUTION-001 Stage E | 2026-12-28 | Implemented fixed-argv OpenCode CLI adapter with persistent `--session`, scoped deny-by-default custom agent config, timeout/output bounds and workspace change capture. Mocked tests pass; one controlled local Qwen CLI attempt exited 1 with no visible session or changes, so no real task completion is evidenced. |
| ENG-CONTINUOUS-EXECUTION-001 Stage F slices | 2026-12-28 | Added conservative verification, independent review recording, backup-backed integration/rollback and bounded persistent controller. Mocked component E2E demonstrated interruption checkpoint/resume and two consecutive task integrations. |
| ENG-CONTINUOUS-EXECUTION-001 Stage G | 2026-12-29 | Added loopback/token-protected API for task create/list/detail/assignment/cancellation, checkpoints, provider/worker status, history, and controller start/pause/resume/stop/step; task assignment uses configured agent/provider allow-lists. Opt-in Supervisor wiring and stub lifecycle tests pass. Stock `run-runtime.js` still has no production controller factory. |
| ENG-CONTINUOUS-EXECUTION-001 Stage H | 2026-12-29 | Added persistent finite-batch execution pump. It serializes controller steps, auto-continues eligible tasks up to a configured cap, stops at idle/retry-wait, exposes pause/resume/stop, and recovers interrupted service state as paused. Restart/batch test passes with a controlled fake controller. |
| ENG-CONTINUOUS-EXECUTION-001 Stage I controlled E2E | 2026-12-29 | A child process created dependent tasks, checkpointed an injected worker interruption after a workspace edit, and exited. A fresh process verified state, resumed the first task, integrated it, and automatically completed the newly eligible dependent task. Controlled worker/reviewer/verifier only; no LLM claim. |
| ENG-CONTINUOUS-EXECUTION-001 provider-route slice | 2026-12-29 | Added dynamic-discovery routed OpenCode wrapper with safe CLI model mapping, sequential fallback for retryable provider failures, distinct per-attempt sessions and provider history recording. Mocked route test passes; live inference remains unverified. |
| ENG-CONTINUOUS-EXECUTION-001 runtime wiring | 2026-12-29 | Composed actual persistent/workspace/provider/OpenCode/controller/service modules and wired an opt-in `run-runtime.js` path. OpenCode models are discovered by CLI and only explicitly capability-declared models are routed. A second read-only scoped reviewer agent is wired with strict JSON output parsing. The default verifier continues to block integration pending an approved isolated runner; no live LLM evidence. |
| ENG-CONTINUOUS-EXECUTION-001 next | TBD | Build a reviewed production controller factory and safe test runner; then qualify the real OpenCode/Ollama route when resource/provider availability permits. Independent security review remains required. |
| 2026-12-28 | Started ECON-PNL-DATE-FILTER-001 after read-only inventory found malformed P&L bounds are silently ignored and epoch bounds are treated as absent; Analyzer review remains pending | Focused Phase 6.0 test; no Kernel/runtime/recovery changes |
| 2026-12-28 | Analyzer round-three review remains a local pending gate; implementation work continues on disjoint dependency-ready modules | No Analyzer bridge integration before independent acceptance |
| 2026-12-28 | ECON-PNL-DATE-FILTER-001 completed; focused Phase 6.0 suite passed 24/24 with malformed and epoch-bound cases | Local report filtering only; no Kernel/runtime integration |
| 2026-12-28 | Started TI-SANDBOX-LOAD-BOUNDS-001 to cap mock scenario latency estimates from untrusted caller input | Phase 5.0d focused suite; no real execution/resource measurement |
| 2026-12-28 | Completed TI-SANDBOX-LOAD-BOUNDS-001; Phase 5.0d passed 16/16 with per-scenario and aggregate mock bounds | No execution or actual resource measurement |
| 2026-12-28 | Started INVENTORY-INTERNAL-AGENT-NEXT-001 to identify an isolated deterministic local-agent improvement | No autonomous cycle or Kernel integration |
| 2026-12-28 | Confirmed local `createTask()` mutates the task map before assignee capacity failure; started AGENT-TASK-CREATE-ATOMICITY-001 with no-mutation-on-rejection acceptance | Focused Phase 4 agent test only; no runtime/autonomy integration |
| 2026-12-28 | Completed AGENT-TASK-CREATE-ATOMICITY-001; focused Phase 4 agent test exited 0 | Local in-memory behavior only; no runtime/autonomy integration |
| 2026-12-28 | Started INVENTORY-NEXT-INDEPENDENT-001 for the next dependency-ready independent task | No Analyzer or recovery dependency |
| 2026-12-28 | Selected ECON-LEARNING-NET-STRATEGY-001 after finding profitable classification ignores tracked costs; Product Factory had no concrete ready defect | Focused Phase 6.6 test; no autonomous cycle or runtime integration |
| 2026-12-28 | Completed ECON-LEARNING-NET-STRATEGY-001; Phase 6.6 passed 3/3 with positive-gross/negative-net classification coverage | Local outcome analysis only; no autonomous cycle or runtime integration |
| 2026-12-28 | Started INVENTORY-SALES-NEXT-READY-001 for a concrete local Sales behavior defect | No external payments/providers |
| 2026-12-28 | Completed INVENTORY-SALES-NEXT-READY-001 without a supported defect; no speculative Sales changes | Payment/provider behavior remains out of scope |
| 2026-12-28 | Started INVENTORY-SELF-SUSTAINING-NEXT-001 as a one-pass search for a focused local behavior task | No autonomous/root wiring |
| 2026-12-28 | Deferred Self-Sustaining idempotency candidate because venture/global key scope is unspecified; started a one-pass Business Brain inventory | No contract assumed or code changed |
| 2026-12-28 | Selected BUSINESS-BRAIN-COST-VALIDATION-001 after confirming negative estimated cost is treated as sufficient; pre-mutation validation included in acceptance | Local planner behavior only; no Kernel/runtime integration |
| 2026-12-28 | Completed BUSINESS-BRAIN-COST-VALIDATION-001; Phase 6.1 suite passed 32/32 | Invalid costs reject before plan/project mutation; no auto-spend changes |
| 2026-12-28 | Started INVENTORY-FINANCIAL-AUTONOMY-NEXT-001 for a local sandbox-only candidate | Real provider/payment routes remain disabled |
| 2026-12-28 | Selected FIN-AUTO-RECONCILE-GRANT-USAGE-001 after confirming reconciled confirmed tx skips grant usage accounting | Focused Phase 6.4 test; no live provider/payment route |
| 2026-12-28 | Completed FIN-AUTO-RECONCILE-GRANT-USAGE-001; Phase 6.4 passed 5/5 with permission limit and replay assertions | Legacy persisted uncertain tx without grantId remain unmigrated; no real payment route enabled |
| 2026-12-28 | Started INVENTORY-EXPANSION-NEXT-001 for a bounded local expansion-analysis candidate | No autonomous cycle or external capital |
| 2026-12-28 | Selected ECON-PRODUCTION-CAPACITY-LEDGER-001 after confirming one producer’s capacity can be double-allocated across matching consumers | Focused Phase 6.7 test; no production execution or capital routing |
| 2026-12-28 | Completed ECON-PRODUCTION-CAPACITY-LEDGER-001; Phase 6.7 passed 4/4 with aggregate capacity and shortfall coverage | Local analysis only; no production execution or capital routing |
| 2026-12-28 | Started INVENTORY-AGENT-WORLD-NEXT-001 for an independent deterministic agent/world behavior candidate | No Kernel/autonomous integration |
| 2026-12-28 | Selected AGENT-GROUP-JOIN-IDEMPOTENCY-001 after confirming repeat member join is rejected at group capacity | Focused Phase 4 test; no Kernel/runtime integration |
| 2026-12-28 | Completed AGENT-GROUP-JOIN-IDEMPOTENCY-001; Phase 4 agent suite exited 0 | No runtime/autonomous integration |
| 2026-12-28 | Started VALIDATION-BASE-REGRESSION-001 for the documented base test runner | `npm test`; bounded regression evidence only |
| 2026-12-28 | `npm test` passed 121/121 in VALIDATION-BASE-REGRESSION-001; broad base run does not close Phase 7.3-R | Recent module suites remain separately recorded |
| 2026-12-28 | Started one-pass PHASE73R-LOCK-FENCING-DESIGN-001 separate from Repository Analyzer | No code change or gate PASS until race-safe coordination is accepted |
| 2026-12-28 | Completed lock-fencing design pass; started PHASE73R-LOCK-FENCE-IMPLEMENT-001 for cooperative writer claims/recovery gate and cross-process races | Older non-cooperating writers require quiesced migration; Phase 7.3-R remains blocked pending review |
| 2026-12-28 | Added post-lock gate-race cleanup test; Phase 7.3-R ingress suite passed 38/38; started one independent PHASE73R-LOCK-FENCE-REVIEW-001 | Gate stays blocked until review accepts; stale claims/gates require quiesced operator cleanup |
| 2026-12-28 | Review found recovery gate could remain stranded after initialization failure; applied identity-checked cleanup and added fsync/first-fstat failure tests; suite passed 40/40 | Bounded reviewer follow-up accepted; overall Phase 7.3-R remains blocked |
| 2026-12-28 | Started one read-only INVENTORY-FINANCIAL-GATEWAY-NEXT-001 pass for a local sandbox defect independent of recovery and Analyzer | Excludes provider/network/payment/runtime integration |
| 2026-12-28 | Corrected inventory finding: safe-integer overflow was already rejected; reproduced negative sub-unit sign loss, fixed `FinancialEventNormalizer`, and passed gateway suite 1/1 | No provider, network, runtime, or payment execution |
| 2026-12-28 | Found and fixed custom-allowlist workspace escape in Adoption verification; Phase 5.0-F passed 25/25 with an outside-script non-execution regression | Test execution remains local and explicitly allowlisted |
| 2026-12-28 | Gateway permission inventory found no contract-backed local defect; started a separate Global Platform compliance inventory | No payment/provider or runtime integration |
| 2026-12-28 | Global Platform compliance inventory found no contract-backed defect; started local account state/validation inventory | External banking/payment and runtime excluded |
| 2026-12-28 | Fixed Global Accounts FX precision loss with exact BigInt integer division and result-range preflight; direct suite passed 2/2 | Local accounting only; no payment execution |
| 2026-12-28 | Phase 6.9 Integration passed 1/1 after FX change; started a bounded local card-infrastructure inventory | No live issuer or payment work |
| 2026-12-28 | Card inventory found no ready defect because cancelled cards are already rejected; started bounded local payment-routing inventory | Routing decision behavior only; no payment execution |
| 2026-12-28 | Payment-routing inventory found no contract-backed defect; started local banking-adapter inventory | No external banking or payment operations |
| 2026-12-28 | Banking-adapter inventory found no explicit local contract mismatch; all nine Phase 6.9 suites passed (10/10 test cases) | No external provider or payment capability established |
| 2026-12-28 | Started six Phase 6.8 direct gateway/interstellar suites following local decimal-normalization correction | No live provider or payment execution |
| 2026-12-28 | All six Phase 6.8 direct suites passed; started one read-only review of Adoption custom-allowlist path confinement | Review limited to local test execution containment |
| 2026-12-28 | Adoption test-path review accepted; started bounded local Developer Platform auth/usage inventory | No external API or runtime activity |
| 2026-12-28 | Developer Platform inventory found no contract-backed defect; started all six Phase 5.0 direct suites | No network/runtime integration |
| 2026-12-28 | Phase 5.0-C initially failed deterministic re-evaluation because the analyzer's own history entry increased quality score; fixed evaluation-history input and deterministic report identity; focused suite passed 14/14 | Full A-F regression rerun pending |
| 2026-12-28 | All Phase 5.0-A through 5.0-F suites passed after the fix: 100/100 test cases | Component-level evidence only; no runtime/network activation |
| 2026-12-28 | Developer Platform scoped-key/usage inventory found no uncovered contract-backed defect | Existing direct tests cover the stated local contract |
| 2026-12-28 | Started one read-only design pass for coordinated Kernel/ingress backup capture, separate from recovery TOCTOU | No implementation or point-in-time guarantee claimed |
| 2026-12-28 | Completed quiescent-capture design pass and started opt-in implementation with fail-closed active-writer detection | Default sequential capture remains unchanged; no Phase 7.3 PASS claim |
| 2026-12-28 | Opt-in quiescent capture passed 45/45; independent review found three blockers; applied capture/restore exclusion, claim refusal, manifest correction and gate-init cleanup; suite passed 48/48 | Reviewer follow-up pending; overall Phase 7.3-R remains blocked |
| 2026-12-28 | Quiescent capture review follow-up accepted all three bounded fixes; started retention-gap Root/API exposure inventory | Broader Phase 7.3-R gate remains blocked |
| 2026-12-28 | Banking-adapter inventory found no contract-backed defect; started full Phase 6.9 direct regression pass | Local tests only; no external provider or payment execution |
| C9 | 2027-05-03 | First isolated internal engineering task through plan → proposal → validation → human-controlled integration; no autonomous write enablement. |
| C10 | 2027-05-17 | Economic Civilization integration plan and first Kernel-owned simulated economic flow with conservation/replay tests. |
| C11 | 2027-05-31 | Persistent-world schema and deterministic world-simulation vertical slice. |
| C12 | 2027-06-14 | Technology Intelligence provenance/persistence/evaluation vertical slice and unsupported-source matrix. |
| C13 | 2027-06-28 | Game-generation contract, build isolation and generated-world acceptance plan. |
| C14 | 2027-07-12 | Galaxy Network threat model/protocol review; explicit Kernel-independence and peer identity contracts. |
| C15 | 2027-07-26 | Network prototype decision from multi-process evidence; privacy work remains gated on threat model. |
| C16+ | Every 2 weeks | Continue with next dependency-ready module; track planned/actual effort, tests, integration, blockers and reforecast without reducing stabilization. |

**New gate evidence (2026-12-28):** an independent read-only review identified
a high-severity TOCTOU race in `scripts/recover-ingress-lock.js`: identity is
checked before pathname-based unlink, leaving a replacement window. Backup
capture remains sequential rather than coordinated; Root retention-gap health
and lifecycle are not visibly wired into the reviewed API/Supervisor paths.
See `IMPLEMENTATION_STATUS.md` for findings and boundaries. No tests were
rerun, and the Phase 7.3-R gate remains BLOCKED.

### Model, concurrency and delivery constraints

The OpenCode model catalogue available at this checkpoint includes OpenAI and
OpenCode-hosted chat model entries. This catalogue does **not** reveal account
quota, live availability, or project-specific authorized provider credentials;
those remain **UNKNOWN**. The optional vNext LLM adapter requires HTTPS endpoint,
model and API key at construction and is not evidence of a configured provider.
Do not add credentials or create/rotate accounts to work around quota.

Until real Android RAM/CPU and provider limits are measured, use one active
implementation lane on shared architecture. Parallel work is limited to
read-only inventories or separate, explicitly disjoint workspaces. Every code
lane requires review, static validation, appropriate tests, security review
where relevant, Integration Gate and docs before completion.

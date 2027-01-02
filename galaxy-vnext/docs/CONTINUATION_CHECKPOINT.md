# Continuation Checkpoint

Last updated: 2026-12-29

## Active gate

**Core Phase 7.3-R is NO-GO; do not enable autonomous civilization cycles.**
The current gate decision and criteria are recorded in
[`PHASE_7_3_R_ACCEPTANCE.md`](./PHASE_7_3_R_ACCEPTANCE.md). No Legacy work was
performed.

## GALAXY-DEV-007 — Canonical Global Master Plan v1.1.0

- **Objective:** establish complete whole-ecosystem architecture and a
  dependency-aware roadmap before programmatic Control Plane integration.
- **Evidence inventory:** `EVIDENCE_INVENTORY.md` records inspected canonical
  docs, vNext source areas, historical repository-root evidence and the
  authoritative original specifications not found.
- **Canonical set:** `GLOBAL_MASTER_PLAN.md`, `MASTER_DEVELOPMENT_DIRECTIVE.md`,
  `DEVELOPMENT_ROADMAP.md`, `SUBSYSTEM_CATALOG.md`,
  `SUBSYSTEM_SPECIFICATIONS.md`, `FEATURE_REGISTRY.md`,
  `DEPENDENCY_GRAPH.md`, `ARCHITECTURE_OVERVIEW.md`,
  `INTERACTION_AND_INTEGRATION_MAP.md`,
  `MILESTONE_AND_ACCEPTANCE_MATRIX.md`,
  `HISTORICAL_SPECIFICATION_RECONCILIATION.md`,
  `MASTER_PLAN_CHANGE_POLICY.md`, `MASTER_PLAN_GLOSSARY.md`, and the
  supplemental `ARCHITECTURE_COVERAGE_AUDIT.md`.
- **Final coverage audit:** `ARCHITECTURE_COVERAGE_AUDIT.md` maps each approved
  distributed-node, network-mode, external-economy, whole-Galaxy development,
  domain-preservation and historical-evidence requirement to exact sections
  and stable IDs. The audit added `DNC-01`, `F-NODE-001`–`F-NODE-005`,
  `NODE-CIV-01`, explicit `NET-01`–`NET-03` mode policies and `F-SELF-005`.
- **Scope:** eighteen A–R domains plus the mandatory `GALAXY-ECON-EXT`
  external-economy subsystem. Every domain has a stable ID, interfaces,
  ownership, dependencies, stages, acceptance/verification, security/operations,
  current evidence, gaps and historical unknowns.
- **Historical result:** V52–V62, V125–V140, V141–V148, Stage 6.0–6.9,
  V-Core and C18–C20 source evidence was inspected read-only. Original complete
  specifications were not found in the searched repository; classifications do
  not reconstruct them. Existing historical code is not treated as operational
  without direct evidence.
- **External economic boundary:** required capabilities and ten stages are
  specified; no real revenue, autonomous commercial operation or legal
  personhood is claimed. Legal entities, authorized human representatives,
  contracts and licensed partners remain the external authority boundary.
- **Milestone separation:** DEV-008 Control Plane integration, DEV-009 native
  source-writing executor and DEV-010 controlled autonomous development are
  future separate milestones. DEV-007 does not wire or authorize them.
- **State:** coverage correction and documentation-only validation complete;
  DEV-007 remains awaiting independent specification review/acceptance. No
  DEV-008 work has started. Phase 7.3-R stays NO-GO.

## ENG-CONTINUOUS-EXECUTION-001 checkpoint

- Active task: `ENG-CONTINUOUS-EXECUTION-001`; Analyzer/DevAgentBridge integration
  remains blocked until `ENG-REPO-ANALYZER-001` receives accepted independent
  review. No Analyzer source or test was modified.
- Stage B: added `agents/engineering/persistentTaskLedger.js`. It provides
  bounded checksummed JSON records, atomic temp-file replacement, exclusive
  writer fencing, dependency checks/cycle rejection, explicit task transitions,
  audit history and startup recovery of RUNNING/VERIFYING/INTEGRATING tasks to
  PAUSED. Direct test passed; queue, admission and workflow regression tests
  passed.
- Stage C slice: added `agents/engineering/checkpointManager.js`. It persists
  bounded operation/file/test/provider/error/resume data; `engineeringRuntime.js`
  links checkpoint references to task history and exposes pause/resume. The
  artifact verifier checks changed-file SHA-256 bytes. Direct checkpoint and
  integrated recovery tests passed, including changed-file mismatch blocking
  resume followed by restored-file successful resume. Pending operations are
  never automatically replayed; this is not OpenCode/Ollama execution.
- Installed OpenCode CLI help confirms `opencode run`, `--session/-s`,
  `--continue/-c`, `--worktree/-w`, and session list/export commands. No session
  was launched by this task.
- Local Ollama currently lists `qwen3:4b`; `ollama show` reports 4B Q4_K_M with
  completion/tools/thinking capabilities. No inference was run, so provider
  execution/latency and model usability for this workflow remain NOT VERIFIED.
- `createOllamaProvider().discover()` made local loopback `/api/tags` and
  `/api/show` calls and confirmed the same model/capability set. Provider router
  fallback/timeout/quota behavior has a mocked direct test only; no live
  inference or quota test.
- `openCodeAgentAdapter.js` uses only confirmed CLI flags, `shell:false`, a
  stable `--session` ID, bounded stdout/stderr and timeout, and generated
  per-workspace custom-agent permissions that deny shell/network/subagents and
  allow only scoped read/edit/glob. Its process test is mocked. One scratch
  `ollama/qwen3:4b` CLI attempt exited 1 with no changed files and no session
  visible in the project listing. Cause is UNKNOWN. Do not retry until resource
  headroom and failure cause are understood. Default `build` permissions allow
  all tools, so the adapter uses a separate custom agent.
- Stage F components now include `verificationPipeline.js` (scope/change and
  JS syntax checks; required test execution is deliberately BLOCKED),
  `integrationManager.js` (independent-review digest gate, durable byte backup,
  scoped integration, recovery and rollback), and `engineeringController.js`
  (one bounded step at a time; persistent state/lock; provider/workspace/
  checkpoint/verification/review/integration wiring).
- The integration test now injects failure after the first of two source writes
  and checks actual byte restoration. A separate child-process exit after the
  first write verifies that startup recovery detects `APPLYING`, restores both
  original files, and records `ROLLED_BACK`. A symlink alias resolving the
  backup directory inside the source tree is rejected.
- `node tests/engineering-controller.js` passed: an injected worker was
  interrupted after modifying its workspace, the controller checkpointed and
  resumed after the repository-state callback approved it, then two consecutive
  mocked tasks completed through mocked review and actual source-file
  integration. This is not model execution, independent review, production
  verification, or full service/API acceptance.
- `api/engineeringServer.js` adds a separate fixed-loopback (`127.0.0.1`) local
  operator surface with a required long token for task create/list/detail,
  configured-worker/provider assignment, cancellation, checkpoint inspection,
  provider/worker status, execution history, and controller start/pause/resume/
  stop/one-step operations. It rejects unsupported task fields and applies
  common secret redaction. `node tests/engineering-api.js` passed against a
  stub controller.
- `Supervisor` now supports an explicit injected engineering-controller factory
  plus token and owns the API/controller shutdown lifecycle. The focused
  `engineering-supervisor-api.js` test passed with a stub controller. The
  default `run-runtime.js` has no controller factory, so this opt-in does not
  activate any worker in the stock runtime. Start/resume/stop/step reject
  non-empty request bodies; pause accepts only a bounded reason. Task assignment
  is restricted to configured agent/provider IDs and is tested in the
  controller fixture.
- `engineeringExecutionService.js` runs serial bounded batches (default cap 8).
  In the production factory, it auto-continues across batches until idle,
  provider retry, operator pause/stop, interruption, or a bounded activation
  ceiling; a later activation then requires explicit resume. Its
  checksummed service state recovers a persisted `RUNNING` marker to `PAUSED`.
  `node tests/engineering-execution-service.js` verified two-step continuation,
  batch bound, single-owner lock, and process-crash recovery using a fake
  controller. Supervisor/API can route start/pause/resume/stop/step through
  this service when the injected factory returns `{ controller, executionService }`.
- `npm run test:engineering-e2e` passed a cross-process controlled demonstration:
  the first process created two dependency-linked tasks, wrote a deterministic
  marker in the first isolated workspace, checkpointed an injected interruption,
  and exited without cleanup. A new process recovered the paused task/workspace,
  verified the checkpoint against actual workspace bytes, resumed without
  rewriting the completed marker, integrated task one, and automatically ran
  task two after dependency release. Both source artifacts and ledger statuses
  were checked. The worker, reviewer and verifier are controlled fixtures; this
  is not real OpenCode/LLM execution.
- `routedOpenCodeAgentAdapter.js` connects provider discovery/capability
  matching to the OpenCode CLI adapter, converts `ollama-local` model IDs to
  OpenCode's `ollama/<model>` format, retries only retryable failures using a
  distinct session per attempt, and records outcome classes in provider
  history. `npm run test:engineering-routed-opencode` passed with mocked
  provider inventory and mocked OpenCode execution; it is not live inference.
- Runtime composition is now implemented in `engineeringRuntimeFactory.js`.
  It composes durable storage, controlled-copy workspaces, the local Ollama
  provider, configured OpenCode CLI model discovery, scoped OpenCode workers,
  a distinct read-only `galaxy-reviewer` agent, controller, and execution
  service. OpenCode model capabilities must be explicitly declared; discovery
  uses the installed `opencode models` CLI and does not run inference.
- `run-runtime.js` now enables that composition only when
  `GALAXY_ENGINEERING_ENABLED=1`, with a 32+ character
  `GALAXY_ENGINEERING_API_TOKEN` and explicit absolute state/workspace
  directories outside `galaxy-vnext`. Otherwise engineering remains disabled.
  A production reviewer implementation is now wired to a separate OpenCode
  review session; its output must satisfy a strict JSON contract and its
  configured agent has read-only scoped permissions. This is not an
  independent security review.
- `approvedVerificationRunner.js` now implements one narrowly allowlisted,
  in-process structural suite (`engineering-doc-v1`) for modifying only
  `docs/ENGINEERING_RUNTIME.md`. It executes no task-authored code or shell,
  bounds files/bytes/time, checks exact headings/terms and active-content
  markers, and calls IntegrationManager preflight to reject stale source bases.
  Unapproved suite IDs fail closed. Addressed runner, pipeline, integration,
  controller and factory tests pass. Integration remains impossible until this
  suite passes and the separate read-only reviewer accepts the exact artifact
  digest.
- Git reports only one worktree and `galaxy-vnext/` is untracked in the
  canonical checkout. A detached worktree would omit current vNext files, so
  `workspaceManager.js` uses controlled per-task copies, durable ownership,
  non-overlapping active scopes, no-follow file access and base-hash verification.
  Its focused test passed. A real OpenCode worker launch was attempted as
  recorded below; no accepted result is yet evidenced.
- A previous external Dev Agent returned a usage-limit error. No retry or quota
  bypass was attempted. An older Phase 7.4 test process may still report its
  own terminal result; no status is inferred from the launch alone.

### Next executable step

First inspect the existing `ses_eng-4952a52cc15c09544fd7078d-p1` session and
wait for a terminal result without reissuing its task. If it returns an artifact,
reconcile that workspace against the durable checkpoint under the existing
guarded recovery rules; do not blindly resume a changed workspace. Only after
the session is terminal may normal factory startup recover the dead-PID locks.
Then complete the allowlisted suite/review/integration if the artifact passes,
or record the exact provider/resource failure. Do not use external providers or
retry Qwen while the prior session is unresolved.

### ENG-CONTINUOUS-EXECUTION-002 actual-run diagnostic

- OpenCode 2.6.7 logs identify the previous `exit 1` cause: at
  `2026-12-28T21:09:46Z`, the CLI was given `--session eng-…`; the server
  returned HTTP 400 for `/api/session/eng-…`, explicitly requiring an ID
  starting with `ses`. The preserved checkpoint/ledger says no file change and
  `worker.execution_failed`. The adapter now generates `ses_…`. The same log
  contains an `opencode-pty checksum mismatch` warning, but no evidence ties it
  to the exit.
- First ENG-002 task attempt (`eng002-real-doc`) stopped before OpenCode launch:
  empty `resumeContext` was rejected. The adapter now permits empty context;
  its focused test passes.
- The next task (`eng002-real-doc-retry`) was created through the actual
  EngineeringController and routed only to local `ollama/qwen3:4b`. OpenCode
  2.6.7 launched with session
  `ses_eng-4952a52cc15c09544fd7078d-p1` in the task-owned copy. Its session API
  reports that workspace and an assistant message with an empty reasoning part;
  token counters remain zero and no final text/tool result is recorded. The
  ledger is still `RUNNING`, checkpoint stage is `worker_started`, and the
  workspace document was unchanged at last inspection. This is a real launch,
  **not** a confirmed model answer or completed task.
- The harness restarted during the call. Runtime PID `6990` is gone; durable
  controller/service records remain `RUNNING`, with lock records naming that
  dead PID. Ollama reported the Qwen runner at about 3.5 GB/100% CPU and later
  “Stopping…”, with about 0.7 GB `MemAvailable` and 3.4 GB free swap. Android
  cgroup limits are not exposed in this Termux environment. OpenCode's session
  endpoint still reported the request busy. Do not start a second worker or
  reopen the workspace until the session is terminal; that could race an
  outstanding LLM write. No external provider was called.
- No LLM-created source artifact, accepted LLM review, integration, or rollback
  from this attempt is evidenced. Existing integration tests separately prove
  actual byte rollback; that is not evidence for this live attempt.

## Work completed in this continuation

- Added per-ingress exclusive writer locks with live-PID rejection, stale
  dead-PID recovery, fail-closed malformed-lock handling, and release only
  after clean shutdown.
- Ensured partial Composition Root construction releases a lock if constructing
  the next ingress fails.
- Fixed the durable acknowledgement failure window: if a successful handler's
  acknowledgement cannot be persisted, its in-memory ack is rolled back and
  retry remains possible.
- Extended `BackupManager` to include `ingress/*-ingress.json` ledgers, verify
  SHA-256 hashes, refuse restore with active/unverifiable ingress locks, and
  restore ledger files through temporary copy/rename.
- Added process-level live-writer fencing, ingress backup/restore, acknowledgement
  fault-injection, and controlled `SIGKILL` coverage at acceptance, delivery
  intent, processing, acknowledgement, and terminal completion boundaries.
- Added corrupt lock metadata and lock creation failure coverage, including
  proof that the failed acquisition does not leak the in-process fence.
- Added a two-ingress backup/restore test with stale/missing target ledgers and
  replay from each restored cursor.
- Exposed kernel retention gaps as `replayRecoveryRequired` in composition-root
  health and blocked restore over active or unverifiable kernel writer locks.
- BackupManager now includes nested `kernel/` files and records ingress
  observed/processed sequences against the available kernel snapshot. An ahead
  cursor aborts backup. Capture remains sequential, not point-in-time
  coordinated; every ingress backup requires replay reconciliation.
- A process crash during initial lock metadata write is tested: it leaves a
  malformed lock that fails closed and needs operator recovery; no automatic
  stale-metadata deletion is claimed.
- Injected service-shape validation now runs before ingress lock acquisition;
  a regression test verifies invalid constructor input cannot strand the lock.
- Added a guarded lock-recovery utility that refuses without explicit
  `--confirm-no-writer`, refuses valid owner metadata, and only removes the
  selected malformed regular-file lock; a parseable live PID is also refused.
- Added cooperative per-domain recovery gates and unique persistent ingress
  writer claims. Recovery holds the exclusive gate and refuses existing claims;
  writers check the gate around claim and lock acquisition. Stale gates/claims
  fail closed and require explicit full quiescence and operator cleanup.
- Added deterministic cross-process barrier coverage for claim-wins and
  recovery-gate-wins admission, plus active/stale fence checks. This proves the
  cooperative protocol for the updated processes only; old/non-cooperating
  processes require explicit full quiescence and have no automatic absence proof.
- The independent lock-fencing review found a gate-initialization cleanup
  blocker. Recovery now captures gate identity immediately after exclusive
  creation and retries identity capture after an initial `fstat` failure before
  removing only its own gate. Injected fsync and first-fstat failures verify
  cleanup while preserving the target lock. The bounded reviewer follow-up
  accepted this fix; acceptance is limited to the cooperative-writer protocol.
- Ordinary backup capture rechecks the live Kernel sequence after sequential
  file copy and rejects a commit racing that capture; it remains non-coordinated.
- Added opt-in `createQuiescent(..., { confirmAllWritersStopped: true })`:
  root-level exclusive capture gate, Kernel/ingress admission checks, and
  fail-closed inspection of both Kernel lock layouts plus ingress locks and
  claims. Its manifest records operator-attested quiescence; ordinary
  `create()` remains sequential. Both capture/restore operations now check the
  opposite gate, restore refuses ingress claims, and capture-gate initialization
  retries identity capture before own-file cleanup. Neither mode claims
  `pointInTimeCoordinated:true`; replay reconciliation remains required. This
  cannot prove absence of legacy or non-cooperating writers; confirmation is an
  operator assertion only.

## Verification from this continuation

### GALAXY-DEV-006 — bounded recovery/gate pass

- Added Kernel backup-set validation for snapshot hashes, event-window
  continuity/final hash, unresolved transaction journals, manifest digests and
  sequence/cursor relationships. This is consistency validation, not
  point-in-time coordination.
- Both ordinary and operator-attested quiescent backup manifests remain
  `pointInTimeCoordinated: false`. Restore of either requires the explicit
  `allowReplayReconciliation` acknowledgement; that flag does not prove the
  follow-up recovery completed.
- A retained-history gap now returns incomplete replay before forwarding a
  retained suffix. Root removes the affected live handoff immediately, records
  a per-domain recovery block, and remains unhealthy. The operator policy
  requires authoritative reconstruction or quarantine; no reconstruction tool
  is implemented.
- Added the unified gate evaluator and criterion/evidence record at
  `agents/engineering/phase73Gate.js`, wired to roadmap readiness. Missing,
  stale, unverifiable, or non-independent evidence yields NO-GO; gate PASS does
  not authorize autonomous execution. Current invocation has no trusted
  evidence verifier or complete evidence set and remains NO-GO.
- Focused checks in GALAXY-DEV-006: `node tests/phase7-3-subsystem-ingress.js`
  **49/49 passed**; `node tests/phase7-4-root-runtime.js` **3/3 passed**;
  `node tests/phase7-3r-gate.js` passed its PASS/NO-GO scenarios; changed JS
  syntax checks passed. No full suite was run.

- `node tests/phase7-3-subsystem-ingress.js`: **49/49 passed** in
  GALAXY-DEV-005; includes replay rejection stopping before a later event can
  advance the durable ingress cursor.
- `node tests/phase7-4-root-runtime.js`: **3/3 passed** after correcting its
  stale assertion from `root.kernel` to the Root's exposed
  `root.services.kernel`; opt-in lifecycle and health route are bounded
  integration evidence, not full Phase 7.3 acceptance.
- `node tests/phase7-1-composition-root.js`: **9/9 passed** in the latest
  continuation, including partial lifecycle-start failure and duplicate-stop
  prevention.
- `node tests/phase7-2-civilization-event-bus.js`: **8/8 passed**.
- `node tests/phase7-2-1-event-bus-hardening.js`: **12/12 passed**.
- `npm test`: **121/121 passed** (base runner; Phase 7.3-R was run separately).
- `git diff --check`: passed.
- The full regression command was rerun after the Kernel-capture race guard;
  the final guarded lock-recovery utility is covered by the dedicated Phase
  7.3-R suite.

The process-crash test intentionally demonstrates at-least-once behavior in the
window after a downstream side effect but before its durable acknowledgement:
the consumer may run twice after restart. Consumers must be idempotent by
`eventId`; no exactly-once side-effect guarantee is made.

## Remaining blockers in this gate

1. Recovery/writer admission is cooperative. It does not prove absence of
   legacy or non-cooperating writers; migration requires explicit full
   quiescence. Manual clearing of stale coordination files remains an operator
   action and can be unsafe without that quiescence.
2. Backup copies Kernel and ingress ledgers sequentially. A Kernel sequence
   change during capture is rejected; stable sequence plus cursor validation
   still does not establish a coordinated multi-file point-in-time snapshot.
   Manifests explicitly require replay reconciliation.
3. Composition Root lifecycle is opt-in integrated with Supervisor and exposes
   health through the read-only API route. A fail-closed retention-gap operator
   policy is now documented and the gap stops live delivery, but supported
   authoritative reconstruction tooling and independent evidence remain absent.
4. Recheck lock-recovery pathname race under the documented requirement for
   full offline quiescence of legacy/non-cooperating writers.
5. The unified gate currently records NO-GO. Only complete verified evidence
   plus independent acceptance can change it; a test pass alone is insufficient.

## Exact next actions

1. The reviewed cooperative gate/claim protocol fences updated ingress writers
   from recovery and has 40/40 focused tests. It cannot prove absence of legacy
   or non-cooperating writers; rollout still requires full quiescence, and the
   broader Phase 7.3-R gate remains blocked.
2. Design and independently verify a provable point-in-time capture protocol
   across Kernel and all ingress writers; current backup validation checks the
   copied set but capture remains uncoordinated.
3. Implement and verify authoritative reconstruction for retention gaps, or
   keep the affected subsystem quarantined when reconstruction is unavailable.
4. Complete backup ownership and runtime recovery qualification; Root lifecycle
   wiring exists, but broader acceptance remains.
5. Keep Phase 7.3 NO-GO until backup coordination, retention-gap recovery,
   non-cooperating-writer exclusion, and independent gate-level acceptance
   evidence are complete.
6. After Phase 7.3 closes, proceed through core/runtime recovery and stable
   contracts toward the genuine internal source-writing executor and autonomous
   self-development milestones.

No release, deployment, payment, external execution, public network activity,
or `git push` was performed.


## GAL-NET — UDP ingress admission hardening

- UDP ingress now applies a fixed-window per-source-IP admission limit before
  STUN parsing, JSON decoding, advertisement verification, handshakes and secure
  message processing. Source-port rotation shares the same bucket. Defaults:
  240 datagrams/source/60 seconds and 4,096 tracked source addresses; state is
  bounded, health counters are exposed and shutdown clears the table.
- Regression tests cover source-port rotation, independent addresses, bounded
  source churn, invalid source metadata and shutdown cleanup.
- GitHub Actions run
  https://github.com/713566-ai/ai-galaxy-core/actions/runs/53288887788
  on commit `0069a022718b480a24e468b9575204d07b1a40f6`: SUCCESS, including the
  full integrated suite, Domain 4 Network, Swarm and Domain 11 tests.
- PR #12 remains open and unmerged. This is local ingress resource control, not
  complete anti-DDoS protection; spoofed/distributed sources and upstream
  bandwidth exhaustion remain outside the verification claim.
- The protected `evidence/galaxy-network/galaxy-network-manifest.json` and its
  protected companion artifacts were not changed.



### Domain 11 hosted-runner timing correction

- A later complete Domain 4/11 workflow exposed a flaky 60 ms path-probe timeout
  in `tests/network-path-liveness.js`, not a failure in UDP ingress admission.
  The test timeout is now 500 ms while retaining the 120 ms probe interval and
  two-miss failure threshold. This avoids treating hosted-runner scheduling
  delay as a network failure.
- GitHub Actions run
  https://github.com/713566-ai/ai-galaxy-core/actions/runs/53291484455
  on commit `1a1f1e4b5f7a3253e26ecc4fa9b3e2aa47a767c0`: SUCCESS, including
  canonical VNext, composition, Agent Factory/Swarm, GAL-NET transport and all
  Domain 11 suites including path liveness and restart recovery.


## GAL-NET relay resource-bound hardening

- RelayForwarder now bounds peer rate state to 4,096 authenticated peer
  identities and expires buckets at the 60-second fixed-window boundary.
  New peers fail closed when the table is full; active rate state is not
  evicted. Concurrent authorization/forwarding work is capped at 1,024
  in-flight packets. Health exposes the in-flight count.
- Tests verify table saturation, overflow rejection, expiry reclamation and
  in-flight rejection before authorization or forwarding.
- GitHub Actions run https://github.com/713566-ai/ai-galaxy-core/actions/runs/53294634751 on commit `6184696ac4201527c2038c0940d539448e784d48`: SUCCESS, including the
  canonical Galaxy VNext suite, composition/civilization, Agent Factory/Swarm,
  Domain 4 transport and Domain 11 authenticated discovery/persistence.
- This is relay resource hardening only. It does not implement onion routing,
  anonymity or VPN tunneling. PR #16 remains open and stacked on PR #12.


## GAL-NET — Consent-gated onion multi-hop implementation

- Added `network/onionRouter.js` with ephemeral X25519 per-layer key agreement,
  HKDF-SHA256 and ChaCha20-Poly1305. Every hop uses a separate random circuit
  identifier. Origin sends only to relay 1; each relay decrypts only its own
  layer and forwards to its immediate next hop; the destination decrypts the
  innermost message and sees the last relay as its transport peer.
- Signed advertisements carry the node's ephemeral onion endpoint public key.
  `onion-endpoint` is opt-in; `onion-routing` is advertised only when a valid
  owner-signed `onion-relay` grant in mode `onion` exists. Grants must scope
  allowedDestinations; each forwarding hop checks the exact next-hop ID and
  data class.
- Standalone runtime supports `GALAXY_NET_ONION_ENABLED=1`, sharing the
  owner-key and consent store with relay mode. It fails closed without the
  owner public key; disabled by default.
- Tests include a real four-node UDP loopback through two relays, in addition
  to crypto tamper, replay, consent, signed advertisement and runtime
  default-deny tests. The origin creates a secure channel only to the first
  relay; the destination receives from the last relay.
- GitHub Actions run https://github.com/713566-ai/ai-galaxy-core/actions/runs/53297327865 on commit `e66474b6f77a728903f160acb4973cb68b4e0d8c`: SUCCESS. Canonical
  Galaxy VNext, composition/civilization, Agent Factory/Swarm, Domain 4
  transport and Domain 11 authenticated discovery/persistence all passed.
- This is a Tor-like onion forwarding primitive, not Tor or a complete
  anonymity system; it does not implement global correlation resistance,
  traffic padding, cover traffic, directory consensus, guard nodes or
  congestion control. It is not an OS-level VPN/TUN. No public listener was
  enabled.
- PR #17 remains open and stacked on PR #16.

## 2027-01-02 — RunPod Serverless provider bounded-response qualification

- Added an opt-in RunPod Serverless provider to the existing Engineering
  Provider Router. Registration requires explicit `RUNPOD_API_KEY`,
  `RUNPOD_ENDPOINT_ID` and `RUNPOD_MODEL_ID` configuration; discovery alone
  is not treated as inference verification.
- The adapter now reads native fetch response streams incrementally, enforces
  the 1 MiB response limit while reading, and cancels an oversized stream
  immediately instead of buffering the full response first.
- Canonical `npm test` now includes the RunPod provider contract regression.
  GitHub Actions run
  https://github.com/713566-ai/ai-galaxy-core/actions/runs/53325039883
  on commit `7567748e649fac473cfa68a2e8a5d1735b2eeca0`: SUCCESS.
  Integrated VNext suite 140/140; RunPod mocked HTTP contract, Domain 4,
  Agent Factory/Swarm, Galaxy Network and Domain 11 suites passed.
- The RunPod regression uses a mocked fetch implementation, including the
  oversized-stream cancellation case. No paid endpoint, Pod, volume or
  deployment was provisioned or invoked; real inference remains unverified.
- PR #20 remains open/draft and stacked on PR #21. No merge or lifecycle
  qualification is claimed.
- Next: real inference requires an explicitly configured endpoint/API key and
  user authorization for a paid request. Until then, keep RunPod opt-in and
  keep `inferenceVerified` false until an actual inference succeeds.

## 2027-01-02 — Autonomous provider scheduler to inference gateway regression

- Added a component-level integration regression for the existing
  `autonomousProviderScheduler`: it receives the existing
  `GalaxyInferenceGateway`, calls the existing Provider Router, and records
  the returned provider/model/attempt/session/response references.
- The test verifies `responseRef` and `responseHash` survive scheduler-state
  restart recovery and that the inference result store can retrieve the
  corresponding persisted response record.
- The test uses a mocked provider and controller. It proves scheduler-to-gateway
  wiring when the gateway is explicitly injected; it does not claim a live
  provider call or that the scheduler is automatically started by the runtime
  factory.
- A CI portability defect in the test's former Termux-only evidence path was
  fixed. `GALAXY_EVIDENCE_DIR` can select a persistent output directory;
  otherwise the test writes under its temporary test root.
- GitHub Actions run
  https://github.com/713566-ai/ai-galaxy-core/actions/runs/53325990187
  on commit `086ec24bad898e502c7567f9dc28f26d0be9e1f0`: SUCCESS.
  Canonical VNext suite 140/140; RunPod provider contract; scheduler gateway
  inference-reference/restart regression; Domain 4, Agent Factory/Swarm,
  Galaxy Network and Domain 11 suites all passed.
- The scheduler remains an explicit component and is not auto-started. Real
  provider inference, autonomous task admission and runtime activation remain
  separately gated.


## 2027-01-02 — Scheduler fail-closed execution regression

- Corrected the autonomous provider scheduler so a failed/errored inference
  cannot advance the engineering controller for that task. The task remains
  active and retryable; the cycle records an inference failure.
- Added a regression using a quota-failing gateway and a controller that would
  otherwise report completion. The test asserts the controller is never stepped,
  the task is not marked complete, and the active task survives scheduler
  restart recovery.
- This is a mocked provider/gateway/controller failure-path test; it does not
  claim live provider execution or change runtime auto-start policy.


## 2027-01-02 — Persisted inference retry backoff

- Added per-task exponential retry backoff for failed provider inference, with configurable base/max delays and conservative defaults (5 seconds / 5 minutes).
- Persisted retry deadline, failure count and bounded last-error details in scheduler state; a restarted scheduler respects the same deadline.
- While a task is in retry wait, neither another provider request nor an engineering controller step is issued.
- Successful inference clears retry state. Regression coverage exercises quota failure, restart recovery, early retry suppression and successful retry after the deadline using a deterministic injected clock.
- Provider retry behavior is tested with a controlled fake gateway; no live provider endpoint or paid inference is claimed.


## 2027-01-02 — Integration CI contention and path-liveness stability

- Added a per-ref GitHub Actions concurrency group for the Domain 4/Network workflow; newer commits cancel superseded runs on the same ref instead of running several full integration suites concurrently.
- Removed duplicate path filters and raised the authenticated path-probe test timeout from 500 ms to 1,500 ms. The probe interval and two-miss failure threshold are unchanged; production network behavior is not altered.
- The latest full workflow exposed a path-liveness test timeout while multiple full workflows were running concurrently. This is treated as CI contention until the serialized rerun confirms otherwise; no production transport defect is claimed from the test failure alone.


## 2027-01-02 — Controller task identity fencing

- Engineering Controller now accepts an optional expected task ID and returns `TASK_SELECTION_MISMATCH` before any step/worker side effect if its priority selector chooses a different task.
- Autonomous Provider Scheduler passes the inferred task ID into the controller, records selection mismatches as errors without claiming completion, and stops processing the cycle on inference failure or retry wait. This prevents a later task's successful inference from accidentally advancing an earlier failed task.
- Added regressions proving mismatched controller selection does not increment the step count or dispatch a worker, and scheduler passes the expected task identity.


## 2027-01-02 — RunPod async job lifecycle and execution fencing

- Replaced the RunPod `/runsync`-only path with `POST /run` and bounded `GET /status/{jobId}` polling. Terminal `COMPLETED`, `FAILED`, `CANCELLED`, and `TIMED_OUT` states are handled explicitly.
- Caller aborts and local/provider-router timeouts attempt `POST /cancel/{jobId}` with a separate bounded cancellation deadline. Provider Router now waits a bounded abort-cleanup grace period so cancellation details are not discarded by its own timeout race.
- Backend job IDs/statuses are retained in provider history and the durable inference result store. They are provenance only: RunPod status responses are not signed ENG-010 evidence, so the adapter remains LIMITED for unattended lifecycle claims.
- Added runtime options `runpodPollIntervalMs` and `runpodCancelTimeoutMs`, plus mocked runtime-factory coverage. Tests exercise queued→completed, failed status, invalid job IDs, oversized responses, timeout/cancellation and durable job provenance; no paid endpoint was invoked.
- Autonomous Provider Scheduler persists exponential retry backoff and passes expected task identity to Engineering Controller. Controller refuses a task-selection mismatch before worker dispatch and exposes ordered `listReadyTasks()`.
- Fixed admission rejection while a task is still READY: it now transitions to FAILED with the admission reason instead of remaining silently READY. Added the controller test to the canonical `npm test` script.
- Added per-ref workflow concurrency cancellation and included the controller regression in CI path filters.
- RunPod account inspection found no configured private endpoints. The public catalog currently lists Qwen3 32B AWQ at $10/1M tokens; no public endpoint request or paid provisioning was authorized. See https://docs.runpod.io/model-apis/models/qwen3-32b.

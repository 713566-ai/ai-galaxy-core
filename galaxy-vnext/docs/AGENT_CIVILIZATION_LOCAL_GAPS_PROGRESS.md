# Agent Civilization — Local Gaps Progress

Status date: 2027-01-01
Working branch: `feature/agent-civilization-local-gaps`

This record tracks implementation only. It does not promote a capability to
integrated or operationally qualified status merely because a module or test
exists.

## Scope protection

- All changes in this workstream are under `galaxy-vnext/`.
- Existing Agent Factory / Domain #4 implementation is consumed, not rewritten.
- Provider / Domain #5 and Galaxy Network / Domain #11 sources are not modified.
- Step 1, Remaining Eight, v7, v8-A, v8-B and historical status records are not
  modified.
- Galaxy Network remains independent of SimulationKernel.
- Kernel remains the source of truth for committed agent outcomes and canonical
  WorldState. Civilization memory and decision ledgers are separate subsystem
  stores.

## Requirement status

| Requirement | Current status | Evidence / remaining work |
|---|---|---|
| C1–C16 contract compliance | NOT CLOSED | Existing `tests/phase4-agents.js` covers lifecycle, goals, tasks, memory, communication, learning, cooperation, DevAgents, security and runtime. The repository still lacks a stable one-to-one C1–C16 contract-to-code-to-test matrix. Do not infer full closure from broad test coverage. |
| C17 | BOUNDED TEST COVERAGE EXISTS | `tests/phase4-c17-strategy.js`; 9 named strategic tests. Full current-branch rerun and requirement mapping remain. |
| C18 | BOUNDED TEST COVERAGE EXISTS | `tests/phase4-c18-dynamics.js`; 5 named dynamics tests. The canonical specification records original C18–C20 specifications as unresolved. |
| C19 | BOUNDED TEST COVERAGE EXISTS | `tests/phase4-c19-infrastructure.js`; infrastructure/interdependence scenarios exist. Full current-branch rerun and source contract mapping remain. |
| C20 | BOUNDED TEST COVERAGE EXISTS | `tests/phase4-c20-emergence.js`; emergent civilization scenarios exist. Full current-branch rerun and source contract mapping remain. |
| Persistent agent/civilization memory | IMPLEMENTED — LOCAL COMPONENT | Agent-owned memory remains in Kernel persistence. New shared store supports private, explicit-reader and civilization visibility, bounded records, checksummed atomic replacement, exclusive writer lock, stale-writer rejection, restart recovery and fail-closed corruption handling. Runtime/API wiring and broader crash tests remain. |
| Measured learning and capability development | IMPLEMENTED — INTEGRATION BRIDGE ADDED | New bridge submits the existing `learn` operation through AgentScheduler/Kernel, reads back committed action history and skill state, then publishes a durable civilization learning record. `runTick()` wraps the existing scheduler cycle and publishes the latest committed learning result for active agents. Retry repairs a Kernel-commit-before-memory-publish interruption. The end-to-end repository test is added but has not been executed against a full checkout in this environment. |
| Collective decisions | IMPLEMENTED — LOCAL COMPONENT | Persistent decision ledger supports electorate validation, immutable votes, quorum, supermajority, explicit tie/no-supermajority conflicts, bounded re-deliberation (maximum three rounds), checksummed atomic persistence and stale-writer rejection. Governance authority/policy wiring and Kernel/event integration remain. |
| Agent Factory integration | PARTIAL / NOT CLOSED | Existing `agents/factory/agentFactory.js` and registry are preserved. The new civilization services are not yet wired to provision deployed civilization agents through the actual factory runtime. |
| Galaxy Network integration | NOT CLOSED — NO MOCK CLAIM | The published branch contains Galaxy Network architecture/evidence but no complete runtime adapter contract to consume here. The local Network workstream is protected and is not modified by this task. Integration must bind to the actual runtime implementation, not an invented mock interface. |

## Added implementation

- `civilization/persistentMemory.js`
- `civilization/collectiveDecision.js`
- `civilization/learningCycle.js`
- `tests/agent-civilization-local-gaps.js`
- `tests/agent-civilization-learning-cycle.js`
- package scripts:
  - `npm run test:agent-civilization-local-gaps`
  - `npm run test:agent-civilization-learning`

The local focused test run for the memory and decision components passed
**11/11 assertion groups** in the implementation workspace. This is not a
claim that the full repository suite or the newly added Kernel integration
test has been run on this branch.

## Next implementation sequence

1. Wire the persistent memory and collective decision services into the
   civilization composition/runtime without changing Kernel ownership.
2. Run the new tests and the existing C1–C20 suites on the full repository;
   fix all failures.
3. Build the missing C1–C20 trace matrix from authoritative historical
   specifications and current code. Mark unavailable source contracts as
   unresolved rather than inventing requirements.
4. Connect measured learning to scheduled autonomous outcomes, including
   interruption/restart recovery and capability regression checks.
5. Bind civilization deployment to the actual Agent Factory runtime.
6. Bind civilization nodes to the actual Galaxy Network runtime when that
   implementation is present in the working branch; do not use mocks as
   evidence of network integration.

# Engineering execution runtime

The engineering runtime is opt-in and binds its operator API only to
`127.0.0.1`. It is disabled by default. State and task workspaces must be
outside `galaxy-vnext/`; the factory rejects paths inside the source tree.

## Start

From `galaxy-vnext/` in Termux, with the Ollama service already running:

```sh
export GALAXY_SERVE_HTTP=0
export GALAXY_ENGINEERING_ENABLED=1
export GALAXY_ENGINEERING_API_TOKEN="$(node -e "process.stdout.write(require('node:crypto').randomBytes(32).toString('hex'))")"
export GALAXY_ENGINEERING_STATE_DIR="$HOME/.local/share/ai-galaxy/engineering/state"
export GALAXY_ENGINEERING_WORKSPACE_DIR="$HOME/.local/share/ai-galaxy/engineering/workspaces"
export GALAXY_RUNTIME_STATUS_PATH="$GALAXY_ENGINEERING_STATE_DIR/runtime.status.json"
npm run runtime
```

The token is held in the current shell environment and is not printed by the
startup command. Keep it private. Runtime status (including the dynamically
assigned engineering API port) is written to the configured runtime status
file at `$GALAXY_RUNTIME_STATUS_PATH`. The engineering server does not bind a
public interface.

`opencode models` is queried at startup and before task selection. OpenCode CLI
models are routed only when explicitly declared in
`GALAXY_ENGINEERING_MODEL_CAPABILITIES`, for example:

```sh
export GALAXY_ENGINEERING_MODEL_CAPABILITIES='{"provider/model":["completion","coding"]}'
```

Only declare capabilities you have verified for that configured model. The
local Ollama inventory and capabilities are discovered from its loopback API.
Discovery does not run inference. The runtime never retries a provider merely
to test it.

The operator API accepts authenticated JSON requests at the loopback address
and assigned port. `POST /tasks` creates tasks; `POST /start` begins bounded
automatic continuation; `POST /pause`, `/resume`, and `/stop` control it. See
`api/engineeringServer.js` for the bounded request contract.

## Current acceptance boundary

The controller, workspace isolation, durable queue/checkpoints, routing,
OpenCode worker, read-only reviewer, recovery, and API are composed by the
runtime factory. However, the built-in verification pipeline intentionally
blocks integration until an approved isolated test runner and complete
security/regression evidence are available. Do not interpret a successful
runtime start or provider discovery as a successful task or acceptance.

No live OpenCode worker task has been verified in this environment. The
previous local Qwen OpenCode attempt failed for an unknown reason and is not
being retried until diagnosed. OpenCode's configured model list was observed,
but configured external providers are not invoked by discovery.

## Persistent project control plane (library API)

`agents/engineering/internalEngineeringTeam.js` composes the persistent
`projectControlPlane` alongside the existing roles and orchestrator. GALAXY-DEV-007
now provides `docs/GLOBAL_MASTER_PLAN.md` and
`docs/MASTER_DEVELOPMENT_DIRECTIVE.md`, plus subsystem and feature registries.
The current ingestor still has a fixed canonical document list and lexical
workstream extraction from the timeline. Its existing recognized-name scan may
discover the new Master Development Directive, but it does not yet ingest,
validate or reconcile the complete v1.0 requirement set, stable feature IDs,
all subsystem specifications or external-economy stages. Full canonical
Control Plane integration is GALAXY-DEV-008 and has not been implemented by
DEV-007. Do not infer whole-plan readiness from candidate discovery.

The snapshot records source digests, a document-role hierarchy, source-line
links for generated roadmap tasks, and explicit unresolved findings. Status
table matching is lexical and marked ambiguous when multiple rows tie; it is
not evidence that a workstream is complete.

The first supervised objective admission entry point is:

```js
await team.projectControlPlane.submitTask(roadmapTaskId, {
  allowedFileScope: ['<repository-relative approved path>'],
  approved: true,
  approvedBy: 'operator-identity',
  executionContour: 'external',
  executionModel: 'provider/model',
});
```

This call is not an HTTP authorization boundary. The caller must authenticate
the operator, choose the exact roadmap task and file scope, and supply the
approval identity. It durably registers the task and admission checkpoint only;
it does not invoke Analyst, Architect, or a developer. A separate explicit
`await team.projectControlPlane.prepareTask(roadmapTaskId)` invokes analysis and
architecture preparation. `executeTask(taskId, { approved: true, operatorId,
model })` separately gates developer dispatch. Integration still requires
independent review, exact artifact-digest approval, and `approveIntegration`
followed by `integrate`.

The persisted snapshot exposes a stable `nextTaskRecommendation` from currently
unblocked planned work, ordered by roadmap priority and task ID. This is a
backlog recommendation only: it does not admit, prepare, dispatch, or integrate
the task. Autonomous execution remains blocked by the roadmap's Phase 7.3-R
gate, and the current control plane requires explicit per-task scope and
execution approval. The recommendation is not an authorization.
The snapshot also exposes `phase73RReadiness`, with separate implementation,
bounded-verification, acceptance, and policy-authorization states. Current
component evidence does not satisfy gate-level acceptance; the coordinated
backup, retention-gap recovery policy, and independent gate decision remain
blockers. Future ordinary-task progression is intended to be policy-authorized
without permanent per-task operator approval, while sensitive/destructive
operations retain separate safeguards.

Execution contours are explicit: `external` is the supervised OpenCode worker
adapter; `internal` is available only when a caller injects and labels an
internal developer executor (`developerContours`). No internal source-writing
executor is supplied or implied by this wiring. OpenCode session results do
not establish backend lifecycle authority, and uncertain attempts remain
fenced from automatic redispatch. The library control plane is not wired to
the HTTP server or the runtime factory in this change.

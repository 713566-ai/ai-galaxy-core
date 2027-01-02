# RunPod GPU inference provider

RunPod is an optional adapter behind the existing Provider Router and Galaxy
Inference Gateway. It does not create Pods, Serverless Endpoints, Network
Volumes, or any other paid resource.

## Enable only an already-provisioned endpoint

Provide all three values to the engineering runtime:

- `RUNPOD_API_KEY` — secret API key; keep it in the runtime secret store.
- `RUNPOD_ENDPOINT_ID` — an existing Serverless endpoint identifier.
- `RUNPOD_MODEL_ID` — model identifier accepted by that endpoint's worker.

The runtime registers RunPod only when all three are present. A partial
configuration fails closed with a configuration error. No credentials are
written into repository files, task prompts, scheduler state, or logs.

Optional settings:

- `runpodTimeoutMs` — request timeout (default 60 seconds).
- `runpodPriority` — router priority (default 80).
- `runpodFetch` — injectable fetch implementation for deterministic tests.

The adapter submits synchronous requests to
`https://api.runpod.ai/v2/{endpointId}/runsync`. The endpoint worker must
accept `input.prompt` and `input.model`, and return text in one of the
recognized RunPod/OpenAI-compatible response shapes. Non-terminal jobs are
not treated as successful inference.

## Routing and evidence

RunPod is a secondary provider candidate. The configured GPT primary and its
existing fallback policy remain preferred. A real successful request is
required before the Provider Router marks inference as verified; discovery
alone is not execution evidence. The adapter reports paid/unknown quota status
and does not claim exact remote job lookup, cancellation, or authoritative
terminal-state evidence.

The adapter is not activated unless explicitly configured. Merely installing
the code cannot incur RunPod charges. Sending a request to a configured
endpoint may incur charges according to the user's RunPod account.

## Performance expectations

A GPU endpoint can improve throughput for supported inference workloads when
its model is faster than the current provider and enough concurrent capacity is
available. It can also add network startup latency and cost. Compare p50/p95
latency, tokens per second, successful tasks per minute, timeout rate and cost
per successful task before changing routing priority. Do not assume a GPU
endpoint is faster for small prompts or CPU-bound engineering steps.

## Verification

Run `npm run test:runpod-provider` from `galaxy-vnext/`. The test uses a
stubbed HTTP transport and does not call a paid endpoint.

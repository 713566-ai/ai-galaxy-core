# RunPod GPU Provider integration

RunPod is an opt-in inference provider for the existing Engineering Provider
Router and Galaxy Inference Gateway. It does not create Pods, Serverless
Endpoints, Network Volumes, or paid resources.

## Configuration

Set all three values in the environment of the Galaxy engineering runtime:

- `RUNPOD_API_KEY`: RunPod API key. Keep it in a secret manager/environment;
  never commit it or place it in task prompts.
- `RUNPOD_ENDPOINT_ID`: ID of an already-created RunPod Serverless endpoint.
- `RUNPOD_MODEL_ID`: model identifier expected by that endpoint's worker.

Optional runtime settings:

- `runpodTimeoutMs` (default 60 seconds)
- `runpodFetch` (dependency injection for tests)

When any required value is absent, the runtime does not register RunPod.
The adapter submits synchronous jobs to
`https://api.runpod.ai/v2/{endpointId}/runsync` using
`input.prompt` and `input.model`. The endpoint worker must implement that
input contract and return text in one of the recognized output shapes. A
worker that expects a different payload requires a provider-specific mapping
before production use.

## Safety and evidence

- Discovery is configuration discovery only; it does not verify credentials,
  endpoint health, GPU availability, or successful inference.
- A real successful inference through the Provider Router is required before
  `inferenceVerified` becomes true.
- The adapter is a limited request/response integration. It does not claim
  authoritative backend operation identity, exact lookup/cancellation, or
  unattended lifecycle qualification.
- HTTP 429, auth failures, timeouts and 5xx responses are classified for the
  existing retry/fallback policy.
- No cloud resource is provisioned by startup or discovery. RunPod spend occurs
  only when an already-configured endpoint receives a job.
- The default router remains unchanged when RunPod configuration is absent.

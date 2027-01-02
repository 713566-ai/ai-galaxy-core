# RunPod GPU Provider integration

RunPod is an opt-in inference provider for the existing Engineering Provider
Router and Galaxy Inference Gateway. It does not create Pods, Serverless
Endpoints, Network Volumes, or paid resources.

## Configuration

Set all three values in the environment of the Galaxy engineering runtime:

- `RUNPOD_API_KEY`: RunPod API key. Keep it in a secret manager/environment;
  never commit it or place it in task prompts.
- `RUNPOD_ENDPOINT_ID`: ID of an already-created RunPod Serverless endpoint, or a public Model API endpoint slug (public endpoints require no deployment).
- `RUNPOD_MODEL_ID`: model identifier expected by that endpoint's worker.

Optional runtime settings:

- `runpodTimeoutMs` (default 5 minutes; bounded to 10 minutes)
- `runpodFetch` (dependency injection for tests)
- `runpodPollIntervalMs` (default 1 second; 50 ms–30 seconds)
- `runpodCancelTimeoutMs` (default 3 seconds; bounded backend cancellation request)
- `runpodPollIntervalMs` (default 1 second; bounded to 50 ms–30 seconds)

When any required value is absent, the runtime does not register RunPod.
A public endpoint slug can be used in `RUNPOD_ENDPOINT_ID` without provisioning a private endpoint. Public Model APIs are pay-per-use; for example, the currently listed Qwen3 32B AWQ endpoint is documented at $10 per 1M tokens. Do not enable it without an explicit spend decision. See https://docs.runpod.io/model-apis/models/qwen3-32b.
The adapter uses the asynchronous `/run` → `/status/{jobId}` flow, retains the backend job ID and terminal status in inference history, and attempts `/cancel/{jobId}` when the client aborts or the request deadline expires. RunPod status responses are not cryptographically signed under ENG-010, so this does not qualify as authoritative lifecycle evidence; the adapter remains LIMITED for unattended lifecycle claims.
## Safety and evidence

- Discovery is configuration discovery only; it does not verify credentials,
  endpoint health, GPU availability, or successful inference.
- A real successful inference through the Provider Router is required before
  `inferenceVerified` becomes true.
- The adapter returns a RunPod job ID, polls exact job status, and attempts exact job cancellation, but these API responses are not cryptographically signed under ENG-010. The adapter therefore remains LIMITED and does not claim authoritative terminal evidence or unattended lifecycle qualification.
- HTTP 429, auth failures, timeouts and 5xx responses are classified for the
  existing retry/fallback policy.
- No cloud resource is provisioned by startup or discovery. RunPod spend occurs
  only when an already-configured endpoint receives a job.
- The default router remains unchanged when RunPod configuration is absent.


### Async job lifecycle

- Submission uses `POST /run`; status is polled using `GET /status/{jobId}` until a terminal status is observed.
- Caller aborts and local deadlines trigger a bounded `POST /cancel/{jobId}` attempt. Cancellation is recorded as confirmed only when RunPod returns `CANCELLED`.
- Every status and cancellation response must carry the exact submitted job ID; mismatched or missing IDs are rejected. Transient status-read failures (HTTP 429/5xx or network `TypeError`) retry against the same job ID with bounded exponential backoff; inference submission is never retried automatically.
- If the `/run` response is lost after dispatch, or an adapter fails to settle after an abort grace period, the Provider Router records `uncertain_submission` and stops automatic provider failover. The Engineering Controller's existing worker lifecycle fence then prevents replay until the attempt is reconciled.
- A local abort error is not remote cancellation evidence. Failover after an aborted operation is allowed only when the adapter provides confirmed backend cancellation or another authoritative terminal outcome; otherwise the attempt is fenced as uncertain.
- Backend job ID and status are retained in provider history and the inference result store. These fields are provenance, not cryptographically verified ENG-010 evidence.
- The adapter's total client deadline defaults to 5 minutes to allow for Serverless cold starts; status poll interval defaults to 1 second. The Provider Router applies a per-provider timeout to RunPod without extending the timeout of other providers. Provider Router waits up to 5 seconds for adapter abort cleanup so confirmed backend cancellation can be retained. No live endpoint was invoked in regression tests.

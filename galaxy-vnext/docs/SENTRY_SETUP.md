# Sentry observability

The VNext Node.js API can report server failures and request traces to the
Sentry project `splet/ai-galaxy-core`.

## Configuration

Set these environment variables in the runtime or secret manager. Do not commit
a real DSN or auth token:

- `SENTRY_DSN` — the project's client DSN. If unset, Sentry remains disabled.
- `SENTRY_ENVIRONMENT` — normally `development`, `staging`, or `production`.
- `SENTRY_RELEASE` — optional release identifier; defaults to
  `ai-galaxy-core@1.0.0` for this package version.
- `SENTRY_TRACES_SAMPLE_RATE` — optional number from 0 to 1. Defaults to 1.0
  outside production and 0.1 in production.

For a local Termux session, for example:

```sh
cd galaxy-vnext
export SENTRY_DSN='[set the project DSN locally]'
export SENTRY_ENVIRONMENT=development
npm install
npm start
```

The DSN is intentionally not embedded in source files. Use the hosting
provider's secret/environment configuration for deployed environments.

## Instrumentation behavior

- `instrument.js` is loaded with Node's `--import` before the API module and
  initializes the SDK only when `SENTRY_DSN` is present.
- Unhandled exceptions and tracing are enabled by the Node SDK.
- API errors classified as HTTP 5xx are captured with component and stable
  error-code tags. Expected 4xx validation/auth/control-flow responses are not
  reported as exceptions.
- User context, request headers, cookies, request bodies, and query strings are
  removed before an event is sent. Do not add secrets or personal data to
  exception messages or custom tags.
- Monitoring failures are isolated and must not prevent the API from returning
  its normal error response.

## Verification

Run:

```sh
npm run test:sentry-instrumentation
```

This is a deterministic configuration/privacy test; it does not prove that a
real application event has reached Sentry.

For end-to-end verification, start the actual API with the DSN configured and
the temporary verification trigger enabled:

```sh
SENTRY_VERIFY_ERROR=1 npm start
```

From a second Termux session, call the loopback-only trigger:

```sh
curl -i http://127.0.0.1:8787/__sentry_verify__
```

The API should return HTTP 500. The trigger is available only when
`SENTRY_VERIFY_ERROR=1` and the request originates from loopback. After the
issue appears in Sentry, disable the flag and remove the temporary trigger
before merging or deploying this branch. Do not expose it publicly.

For production JavaScript builds, inspect the actual emitted stack frames first.
If the running server is bundled or minified, emit hidden source maps and upload
matching Debug-ID artifacts from CI before deployment. Direct Node execution of
the source files normally does not need a source-map upload step.

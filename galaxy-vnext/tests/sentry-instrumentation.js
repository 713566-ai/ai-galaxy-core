'use strict';

const assert = require('node:assert/strict');
const packageInfo = require('../package.json');

const { initializeSentry, parseSampleRate, scrubEvent } = require('../instrument');

assert.equal(parseSampleRate(undefined, 0.1), 0.1);
assert.equal(parseSampleRate('0.25', 0.1), 0.25);
assert.equal(parseSampleRate('2', 0.1), 0.1);
assert.equal(parseSampleRate('not-a-number', 0.1), 0.1);

// Every supported production entrypoint must preload the same Sentry owner.
// This prevents the API, Supervisor runtime, standalone network and tick
// processes from silently running without the configured telemetry.
for (const scriptName of ['start', 'runtime', 'network', 'tick']) {
  assert.match(
    packageInfo.scripts[scriptName] || '',
    /node\s+--import\s+\.\/instrument\.js/,
    `npm ${scriptName} must preload Sentry instrumentation`,
  );
}
assert.match(packageInfo.scripts.test, /tests\/sentry-instrumentation\.js/,
  'npm test must execute the Sentry instrumentation regression');

let capturedConfig = null;
const fakeSdk = {
  init(config) {
    capturedConfig = config;
  },
};

assert.equal(initializeSentry({}, fakeSdk), false);
assert.equal(capturedConfig, null);

assert.equal(initializeSentry({
  SENTRY_DSN: 'https://public@example.ingest.sentry.io/123',
  NODE_ENV: 'production',
}, fakeSdk), true);
assert.equal(capturedConfig.environment, 'production');
assert.equal(capturedConfig.release, 'ai-galaxy-core@1.0.0');
assert.equal(capturedConfig.tracesSampleRate, 0.1);
assert.equal(capturedConfig.sendDefaultPii, false);

const event = {
  user: { id: 'private-user' },
  request: {
    headers: { authorization: 'secret' },
    cookies: 'session=secret',
    data: { password: 'secret' },
    query_string: 'token=secret',
    url: 'https://example.test/api/health',
  },
};
const scrubbed = scrubEvent(event);
assert.equal('user' in scrubbed, false);
assert.equal('headers' in scrubbed.request, false);
assert.equal('cookies' in scrubbed.request, false);
assert.equal('data' in scrubbed.request, false);
assert.equal('query_string' in scrubbed.request, false);
assert.equal(scrubbed.request.url, 'https://example.test/api/health');

console.log('Sentry instrumentation: ok');

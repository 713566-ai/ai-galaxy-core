'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { createInferenceResultStore, redactSensitiveText, RESPONSE_HASH_CONTRACT } = require('../agents/engineering/inferenceResultStore');

async function main() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'galaxy-inference-result-'));
  try {
    const storePath = path.join(root, 'inference-results.json');
    let store = createInferenceResultStore(storePath);
    const attemptId = `inference:${crypto.randomUUID()}`;
    const responseText = 'A real-shaped provider response with no secret. Bearer test-secret-must-not-survive.';
    const entry = store.record({
      attemptId,
      taskId: 'provider-result-task',
      sessionId: 'ses_eng-provider-result-task-1',
      providerId: 'mock-provider-for-restart-test',
      accountRef: null,
      modelId: 'mock/model',
      endpointUrl: 'https://example.com/v1/chat/completions',
      requestTimestamp: new Date().toISOString(),
      latencyMs: 17,
      httpStatus: 200,
      responseText,
      finishReason: 'stop',
      inputTokenUsage: 12,
      outputTokenUsage: 9,
      executionStatus: 'SUCCEEDED',
    });
    assert.equal(entry.responseText.includes('test-secret-must-not-survive'), false);
    assert.match(entry.responseHash, /^[a-f0-9]{64}$/);
    assert.equal(store.get(attemptId).attemptId, attemptId);

    store = createInferenceResultStore(storePath);
    const recovered = store.get(attemptId);
    assert.equal(recovered.sessionId, 'ses_eng-provider-result-task-1');
    assert.equal(recovered.httpStatus, 200);
    assert.equal(recovered.responseHash, crypto.createHash('sha256').update(recovered.responseText).digest('hex'));
    assert.deepEqual(RESPONSE_HASH_CONTRACT, {
      algorithm: 'SHA-256', encoding: 'UTF-8',
      canonicalization: 'none; responseText is hashed exactly as stored', hashedValue: 'responseText',
    });
    assert.equal(redactSensitiveText('Authorization: Bearer abc123 secret'), 'Authorization: Bearer [REDACTED] secret');

    console.log('inference result store: persistence, response hash, redaction, and restart recovery ok');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});

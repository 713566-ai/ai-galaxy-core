'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { createProviderRouter } = require('../agents/engineering/providerRouter');
const { createInferenceResultStore } = require('../agents/engineering/inferenceResultStore');
const { createCheckpointManager } = require('../agents/engineering/checkpointManager');
const { createGalaxyInferenceGateway } = require('../agents/engineering/galaxyInferenceGateway');

function derivedSession(taskId, attemptCount = 1) {
  return `ses_eng-${crypto.createHash('sha256').update(taskId).digest('hex').slice(0,24)}-${attemptCount}`;
}

async function main() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'galaxy-inference-gateway-'));
  try {
    const statePath = path.join(root, 'router.json');
    const resultPath = path.join(root, 'results.json');
    const resultStore = createInferenceResultStore(resultPath);
    const router = createProviderRouter({ statePath, inferenceResultStore: resultStore, timeoutMs: 1000 });
    router.register({
      id: 'gateway-demo',
      async discover() { return [{ id: 'demo-model', capabilities: ['completion'] }]; },
      async execute(model, prompt) { return { content: `bounded-response:${crypto.createHash('sha256').update(prompt).digest('hex').slice(0,16)}` }; },
    });
    await router.discover();
    const checkpointManager = createCheckpointManager(path.join(root, 'checkpoints'));
    const gateway = createGalaxyInferenceGateway({ providerRouter: router, checkpointManager, inferenceResultStore: resultStore });
    const result = await gateway.submitInference({
      taskId: 'gateway-task',
      sessionId: derivedSession('gateway-task'),
      agentId: 'galaxy-architect',
      prompt: 'Return a bounded test response.',
      contextRef: 'gateway integration test context',
      requiredCapabilities: ['completion'],
      attemptCount: 1,
    });
    assert.equal(result.status, 'SUCCEEDED');
    assert.equal(result.providerId, 'gateway-demo');
    assert.equal(result.modelId, 'demo-model');
    assert.equal(result.liveVerified, false);
    assert.match(result.responseHash, /^[a-f0-9]{64}$/);
    assert.ok(result.checkpointRef);

    const reopenedStore = createInferenceResultStore(resultPath);
    const persisted = reopenedStore.get(result.responseRef);
    assert.ok(persisted);
    assert.equal(persisted.sessionId, derivedSession('gateway-task'));
    assert.equal(persisted.responseHash, result.responseHash);

    console.log('Galaxy inference gateway: existing Router, checkpoint, result store, and restart recovery integration ok (mocked provider only)');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});

'use strict';

const assert = require('node:assert/strict');
const { createHttpLlmProvider } = require('../agents/llmProvider');

const originalFetch = globalThis.fetch;
const originalResponse = globalThis.Response;

function responseFrom(chunks, options = {}) {
  let cancelled = false;
  const stream = new ReadableStream({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(chunk);
      if (!options.keepOpen) controller.close();
    },
    cancel() { cancelled = true; },
  });
  const response = {
    ok: options.ok !== false,
    body: stream,
    get cancelled() { return cancelled; },
  };
  return response;
}

function bytes(text) {
  return new TextEncoder().encode(text);
}

async function run() {
  const provider = createHttpLlmProvider({
    endpoint: 'https://provider.invalid/v1/chat',
    model: 'test-model',
    apiKey: 'test-key',
  });
  const context = {
    observation: {},
    understanding: {},
    candidates: [{ type: 'inspect', score: 1, reason: 'safe' }],
  };

  globalThis.fetch = async () => responseFrom([
    bytes(JSON.stringify({ choices: [{ message: { content: '{"actionType":"inspect","reason":"ok"}' } }] })),
  ]);
  assert.deepEqual(await provider.suggest(context), { actionType: 'inspect', reason: 'ok' });

  globalThis.fetch = async () => responseFrom([
    bytes(JSON.stringify({ choices: [{ message: { content: '{"actionType":"execute","reason":"no"}' } }] })),
  ]);
  assert.equal(await provider.suggest(context), null);

  const oversized = responseFrom([bytes('x'.repeat(17 * 1024))], { keepOpen: true });
  globalThis.fetch = async () => oversized;
  assert.equal(await provider.suggest(context), null);
  assert.equal(oversized.cancelled, true);

  globalThis.fetch = async () => responseFrom([bytes('not json')], { ok: false });
  assert.equal(await provider.suggest(context), null);
  globalThis.fetch = async () => responseFrom([bytes('{broken')]);
  assert.equal(await provider.suggest(context), null);
}

run().finally(() => {
  globalThis.fetch = originalFetch;
  globalThis.Response = originalResponse;
}).catch(error => {
  console.error(error);
  process.exitCode = 1;
});

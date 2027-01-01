'use strict';

const { err } = require('../kernel/errors');
const { CAPS } = require('./constants');

const MAX_HTTP_RESPONSE_BYTES = 16 * 1024;

async function readBoundedResponse(res) {
  const body = res && res.body;
  if (!body || typeof body.getReader !== 'function' || typeof TextDecoder !== 'function') {
    throw new Error('Bounded response reading is unavailable');
  }
  const reader = body.getReader();
  const chunks = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!(value instanceof Uint8Array)) throw new Error('Invalid response chunk');
      total += value.byteLength;
      if (total > MAX_HTTP_RESPONSE_BYTES) {
        try { await reader.cancel(); } catch (_) { /* best effort */ }
        throw new Error('Response exceeds byte limit');
      }
      chunks.push(value);
    }
  } finally {
    try { reader.releaseLock(); } catch (_) { /* best effort */ }
  }
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
}

/**
 * Optional LLM intelligence provider. Disabled by default: base agents are fully
 * deterministic and work without any LLM or network access.
 *
 * An attached provider may only rank/select among candidates already produced by
 * the deterministic decision engine. It cannot emit commands, mutate state, or
 * bypass kernel authorization.
 */
function createNoopLlmProvider() {
  return {
    enabled: false,
    name: 'none',
    async suggest(_context) { return null; },
  };
}

function validateSuggestion(suggestion, context) {
  if (suggestion === null || suggestion === undefined) return null;
  if (typeof suggestion !== 'object' || Array.isArray(suggestion)) {
    throw err('llm.invalid_suggestion', 'LLM suggestion must be an object or null');
  }
  const allowed = new Set(context.candidates.filter(c => c.admissible !== false).map(c => c.type));
  if (suggestion.actionType !== undefined && !allowed.has(suggestion.actionType)) {
    throw err('llm.invalid_suggestion', 'LLM selected an inadmissible or unknown action');
  }
  if (suggestion.reason !== undefined && String(suggestion.reason).length > CAPS.MAX_TEXT_LEN) {
    throw err('llm.invalid_suggestion', 'LLM reason too long');
  }
  return {
    actionType: suggestion.actionType || null,
    reason: suggestion.reason ? String(suggestion.reason).slice(0, CAPS.MAX_TEXT_LEN) : null,
  };
}

function createFunctionLlmProvider(fn, name = 'custom-llm') {
  if (typeof fn !== 'function') throw err('schema.invalid', 'LLM provider function required');
  return {
    enabled: true,
    name,
    async suggest(context) {
      const out = await fn(context);
      return validateSuggestion(out, context);
    },
  };
}

function createHttpLlmProvider({ endpoint, model, apiKey, timeoutMs = 4000, name = 'http-llm' }) {
  if (typeof endpoint !== 'string' || !endpoint.startsWith('https://') || typeof model !== 'string' || typeof apiKey !== 'string') {
    throw err('schema.invalid', 'HTTPS endpoint, model and apiKey required for HTTP LLM provider');
  }
  return {
    enabled: true,
    name,
    async suggest(context) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), Math.max(200, Math.min(30000, timeoutMs)));
      try {
        const res = await fetch(endpoint, {
          method: 'POST',
          headers: { 'content-type': 'application/json', authorization: `Bearer ${apiKey}` },
          body: JSON.stringify({
            model,
            temperature: 0,
            max_tokens: 128,
            messages: [
              { role: 'system', content: 'Choose one actionType from the provided candidates. Respond with JSON {"actionType":"...","reason":"..."}. Do not provide commands or code.' },
              { role: 'user', content: JSON.stringify({ observation: context.observation, understanding: context.understanding, candidates: context.candidates.map(c => ({ type: c.type, score: c.score, reason: c.reason })), memoryContext: Array.isArray(context.memoryContext) ? context.memoryContext.slice(0, 8) : [] }) },
            ],
          }),
          signal: controller.signal,
        });
        if (!res.ok) return null;
        const body = JSON.parse(await readBoundedResponse(res));
        const text = body?.choices?.[0]?.message?.content;
        if (typeof text !== 'string') return null;
        const match = text.match(/\{[\s\S]*\}/);
        if (!match) return null;
        return validateSuggestion(JSON.parse(match[0]), context);
      } catch (_) {
        return null; // LLM is strictly optional; failures fall back to deterministic engine
      } finally {
        clearTimeout(timer);
      }
    },
  };
}

module.exports = {
  createNoopLlmProvider, createFunctionLlmProvider, createHttpLlmProvider, validateSuggestion,
};

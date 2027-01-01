'use strict';

// Evidence-only assertion instrumentation. It wraps node:assert methods without
// changing their arguments, return values, exceptions, or pass/fail semantics.
const fs = require('node:fs');
const Module = require('node:module');

const targetFile = process.env.ASSERTION_COUNT_FILE;
const counts = Object.create(null);
const wrapped = new WeakSet();

function bump(name) {
  counts[name] = (counts[name] || 0) + 1;
}

function instrumentAssertModule(exports, namespace) {
  if (!exports || (typeof exports !== 'function' && typeof exports !== 'object')) return exports;
  if (wrapped.has(exports)) return exports;
  wrapped.add(exports);

  for (const key of Object.getOwnPropertyNames(exports)) {
    if (key === 'AssertionError' || key === 'strict' || key === 'default') continue;
    const descriptor = Object.getOwnPropertyDescriptor(exports, key);
    if (!descriptor || typeof descriptor.value !== 'function') continue;
    const original = descriptor.value;
    if (original.__galaxyAssertionCounter) continue;
    const instrumented = function galaxyAssertionWrapper(...args) {
      bump(`${namespace}.${key}`);
      return original.apply(this, args);
    };
    instrumented.__galaxyAssertionCounter = true;
    try {
      Object.defineProperty(exports, key, { ...descriptor, value: instrumented });
    } catch (_) {
      // Some built-in properties may be non-configurable. Static analysis remains
      // available if runtime wrapping is rejected by the Node runtime.
    }
  }
  return exports;
}

const originalLoad = Module._load;
Module._load = function galaxyInstrumentedLoad(request, parent, isMain) {
  const loaded = originalLoad.call(this, request, parent, isMain);
  if (request === 'node:assert' || request === 'assert') {
    instrumentAssertModule(loaded, 'assert');
    if (loaded && loaded.strict) instrumentAssertModule(loaded.strict, 'assert.strict');
  } else if (request === 'node:assert/strict' || request === 'assert/strict') {
    instrumentAssertModule(loaded, 'assert.strict');
  }
  return loaded;
};

process.on('exit', () => {
  if (!targetFile) return;
  const total = Object.values(counts).reduce((sum, value) => sum + value, 0);
  const payload = {
    version: 1,
    pid: process.pid,
    totalAssertionCalls: total,
    byMethod: counts,
    note: 'Counts executed assert-method calls in the parent test process. Assertions inside spawned child runners are counted only if those children also load this hook.',
  };
  try {
    fs.writeFileSync(targetFile, JSON.stringify(payload, null, 2) + '\n', { mode: 0o600 });
  } catch (_) {
    // Exit handlers cannot usefully report I/O failure to the test runner.
  }
});

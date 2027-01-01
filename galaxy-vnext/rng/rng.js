'use strict';

function rotl(x, k) {
  return ((x << k) | (x >>> (32 - k))) >>> 0;
}

function toUint32(x) {
  return x >>> 0;
}

function fnv1a32(str) {
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h >>> 0;
}

function makeSplitmix32(seed32) {
  let state = toUint32(seed32);
  return function next() {
    state = (state + 0x9e3779b9) >>> 0;
    let z = state;
    z = Math.imul(z ^ (z >>> 15), z | 1) >>> 0;
    z ^= (z + Math.imul(z ^ (z >>> 7), z | 61)) >>> 0;
    return ((z ^ (z >>> 14)) >>> 0);
  };
}

function makeXoshiro128ss(state) {
  let s0 = toUint32(state.s0);
  let s1 = toUint32(state.s1);
  let s2 = toUint32(state.s2);
  let s3 = toUint32(state.s3);
  if ((s0 | s1 | s2 | s3) === 0) s0 = 0xdeadbeef;
  return {
    nextUint32() {
      const result = Math.imul(rotl(Math.imul(s1, 5) >>> 0, 7), 9) >>> 0;
      const t = (s1 << 9) >>> 0;
      s2 ^= s0;
      s3 ^= s1;
      s1 ^= s2;
      s0 ^= s3;
      s2 ^= t;
      s3 = rotl(s3, 11);
      return result >>> 0;
    },
    getState() {
      return { s0: s0 >>> 0, s1: s1 >>> 0, s2: s2 >>> 0, s3: s3 >>> 0 };
    }
  };
}

const STREAMS = ['world', 'economy', 'combat', 'diplomacy', 'agents', 'system'];

function createRng(seedString) {
  if (typeof seedString !== 'string' || seedString.length < 1 || seedString.length > 128) {
    throw new Error('seedString must be 1..128 chars');
  }
  const seedMaterial = 'galaxy-vnext:v1:' + seedString;
  const rootSeed32 = fnv1a32(seedMaterial);
  const sm = makeSplitmix32(rootSeed32);
  const streams = {};
  const counters = {};
  for (const name of STREAMS) {
    let s0 = sm();
    let s1 = sm();
    let s2 = sm();
    let s3 = sm();
    if ((s0 | s1 | s2 | s3) === 0) s0 = 0xdeadbeef;
    const gen = makeXoshiro128ss({ s0, s1, s2, s3 });
    streams[name] = gen;
    counters[name] = 0;
  }
  function ensureStream(name) {
    if (!streams[name]) throw new Error(`Unknown RNG stream: ${name}`);
    return name;
  }
  return {
    algo: 'xoshiro128ss_v1',
    seed: seedString,
    nextUint32(stream) {
      ensureStream(stream);
      counters[stream] += 1;
      return streams[stream].nextUint32();
    },
    nextFloat(stream) {
      return this.nextUint32(stream) / 4294967296;
    },
    nextInt(stream, min, maxInclusive) {
      if (!Number.isInteger(min) || !Number.isInteger(maxInclusive) || maxInclusive < min) {
        throw new Error('invalid int range');
      }
      const range = maxInclusive - min + 1;
      return min + Math.floor(this.nextFloat(stream) * range);
    },
    getState() {
      const out = { algo: 'xoshiro128ss_v1', seed: seedString, streams: {} };
      for (const name of STREAMS) {
        out.streams[name] = { ...streams[name].getState(), counter: counters[name] };
      }
      return out;
    }
  };
}

function restoreRng(state) {
  if (!state || state.algo !== 'xoshiro128ss_v1' || typeof state.seed !== 'string') {
    throw new Error('invalid rng state');
  }
  const rng = createRng(state.seed);
  // Overwrite stream states/counters by replaying not possible; instead rebuild with internal state injection.
  // Simpler: create object with injected states.
  const streams = {};
  const counters = {};
  for (const name of STREAMS) {
    const s = state.streams && state.streams[name];
    if (!s) throw new Error(`missing rng stream ${name}`);
    for (const k of ['s0','s1','s2','s3']) {
      if (!Number.isInteger(s[k]) || s[k] < 0 || s[k] > 0xffffffff) throw new Error(`invalid rng state ${name}.${k}`);
    }
    if (!Number.isInteger(s.counter) || s.counter < 0) throw new Error(`invalid rng counter ${name}`);
    if (((s.s0|0) | (s.s1|0) | (s.s2|0) | (s.s3|0)) === 0) throw new Error(`rng zero state ${name}`);
    streams[name] = makeXoshiro128ss(s);
    counters[name] = s.counter;
  }
  return {
    algo: 'xoshiro128ss_v1',
    seed: state.seed,
    nextUint32(stream) {
      if (!streams[stream]) throw new Error(`Unknown RNG stream: ${stream}`);
      counters[stream] += 1;
      return streams[stream].nextUint32();
    },
    nextFloat(stream) { return this.nextUint32(stream) / 4294967296; },
    nextInt(stream, min, maxInclusive) {
      if (!Number.isInteger(min) || !Number.isInteger(maxInclusive) || maxInclusive < min) throw new Error('invalid int range');
      const range = maxInclusive - min + 1;
      return min + Math.floor(this.nextFloat(stream) * range);
    },
    getState() {
      const out = { algo: 'xoshiro128ss_v1', seed: state.seed, streams: {} };
      for (const name of STREAMS) out.streams[name] = { ...streams[name].getState(), counter: counters[name] };
      return out;
    }
  };
}

module.exports = { createRng, restoreRng, fnv1a32, STREAMS };

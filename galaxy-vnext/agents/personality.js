'use strict';

const { err } = require('../kernel/errors');
const { clamp01, finiteNumber } = require('./state');
const { RNG_STREAM } = require('./constants');

const TRAITS = Object.freeze(['cooperation', 'curiosity', 'risk', 'sociability', 'diligence', 'adaptability']);

function generatePersonality(rng, overrides = {}) {
  const p = {};
  for (const trait of TRAITS) {
    if (overrides[trait] !== undefined) {
      p[trait] = clamp01(finiteNumber(overrides[trait], `personality.${trait}`, 0, 1));
    } else {
      // Discrete steps make RNG-derived traits reproducible across platforms.
      p[trait] = Math.round(rng.nextFloat(RNG_STREAM) * 20) / 20;
    }
  }
  return p;
}

function adaptTrait(personality, trait, delta, reason, tick, history) {
  if (!TRAITS.includes(trait)) throw err('schema.invalid', 'unknown personality trait');
  const before = personality[trait];
  const after = clamp01(Math.round((before + delta) * 100) / 100);
  personality[trait] = after;
  if (history && after !== before) {
    history.push({ tick, trait, before, after, reason });
    while (history.length > 12) history.shift();
  }
  return { before, after, changed: after !== before };
}

function temperament(personality) {
  const score = (personality.cooperation * 0.3 + personality.sociability * 0.2 +
    personality.diligence * 0.3 + personality.adaptability * 0.2);
  return score >= 0.65 ? 'collaborative' : (score <= 0.35 ? 'competitive' : 'balanced');
}

module.exports = { TRAITS, generatePersonality, adaptTrait, temperament };

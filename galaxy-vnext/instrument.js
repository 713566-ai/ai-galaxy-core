'use strict';

const Sentry = require('@sentry/node');
const packageInfo = require('./package.json');

function parseSampleRate(value, fallback) {
  if (value === undefined || value === null || value === '') return fallback;
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed >= 0 && parsed <= 1 ? parsed : fallback;
}

function scrubEvent(event) {
  if (!event || typeof event !== 'object') return event;
  delete event.user;
  if (event.request && typeof event.request === 'object') {
    delete event.request.headers;
    delete event.request.cookies;
    delete event.request.data;
    delete event.request.query_string;
  }
  return event;
}

function initializeSentry(env = process.env, sdk = Sentry) {
  const dsn = typeof env.SENTRY_DSN === 'string' ? env.SENTRY_DSN.trim() : '';
  if (!dsn) return false;

  const environment = env.SENTRY_ENVIRONMENT || env.NODE_ENV || 'development';
  const production = environment === 'production';
  sdk.init({
    dsn,
    environment,
    release: env.SENTRY_RELEASE || `ai-galaxy-core@${packageInfo.version}`,
    tracesSampleRate: parseSampleRate(
      env.SENTRY_TRACES_SAMPLE_RATE,
      production ? 0.1 : 1.0,
    ),
    sendDefaultPii: false,
    beforeSend: scrubEvent,
  });
  return true;
}

const initialized = initializeSentry();

module.exports = {
  initialized,
  initializeSentry,
  parseSampleRate,
  scrubEvent,
};

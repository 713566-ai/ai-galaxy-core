'use strict';

const http = require('http');
const crypto = require('crypto');
const { URL } = require('url');
const { SimulationKernel } = require('../kernel');
const config = require('../config/config');
const { computeDomainStateHash } = require('../domain/worldState');
const { err } = require('../kernel/errors');
const limits = require('../kernel/limits');
const Sentry = require('@sentry/node');

function sendJson(res, status, body) {
  const data = JSON.stringify(body);
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': Buffer.byteLength(data),
    'cache-control': 'no-store',
  });
  res.end(data);
}

function readBody(req, maxBytes) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > maxBytes) {
        req.removeAllListeners('data');
        req.resume(); // drain rest so we can still reply 400 cleanly
        reject(err('limit.request_too_large', `request body exceeds ${maxBytes} bytes`));
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (!chunks.length) return resolve('');
      resolve(Buffer.concat(chunks).toString('utf8'));
    });
    req.on('error', reject);
  });
}

function parseJsonBody(raw) {
  if (!raw) return {};
  try {
    return JSON.parse(raw);
  } catch (e) {
    throw err('schema.invalid_json', 'invalid JSON body');
  }
}

function constantTimeEquals(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || !b || a.length !== b.length) return false;
  return crypto.timingSafeEqual(Buffer.from(a, 'utf8'), Buffer.from(b, 'utf8'));
}

// Clients can only present a token. Role, source, command class and scopes are
// assigned exclusively by the server's token -> principal table below.
function authorizeCommandRequest(req, cfg = config) {
  if (cfg.readOnly || !cfg.apiToken) {
    throw err('auth.write_disabled', 'API write mode disabled: configure GALAXY_API_TOKEN');
  }
  const presented = req.headers['x-galaxy-token'];
  if (typeof presented !== 'string' || !presented) {
    throw err('auth.unauthorized', 'missing x-galaxy-token');
  }
  if (cfg.systemToken && constantTimeEquals(presented, cfg.systemToken)) {
    return {
      role: 'system', sourceKind: 'system', sourceId: 'server-system-token',
      tokenId: 'system-token', scopes: ['system:tick'],
    };
  }
  if (cfg.adminToken && constantTimeEquals(presented, cfg.adminToken)) {
    return {
      role: 'admin', sourceKind: 'api', sourceId: 'server-admin-token',
      tokenId: 'admin-token', scopes: ['admin:commands'],
    };
  }
  if (constantTimeEquals(presented, cfg.apiToken)) {
    return {
      role: 'operator', sourceKind: 'api', sourceId: 'server-api-token',
      tokenId: 'api-token', scopes: [],
    };
  }
  throw err('auth.unauthorized', 'invalid x-galaxy-token');
}

function createServer(kernel, options = {}) {
  const cfg = { ...config, ...options };
  const compositionRoot = options.compositionRoot || null;
  const maxBody = options.maxBodyBytes || limits.MAX_API_BODY_BYTES;
  const writeEnabled = !!cfg.apiToken && !cfg.readOnly;

  const server = http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
      const method = req.method || 'GET';

      // Temporary, opt-in, loopback-only trigger for verifying the real API -> Sentry path.
      if (method === 'GET' && url.pathname === '/__sentry_verify__' &&
          process.env.SENTRY_VERIFY_ERROR === '1' &&
          ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(req.socket.remoteAddress)) {
        throw Object.assign(new Error('Sentry verification error from Galaxy VNext API'), {
          code: 'sentry.verification',
        });
      }

      if (method === 'GET' && url.pathname === '/api/health') {
        return sendJson(res, 200, {
          ok: true, service: 'galaxy-vnext', tick: kernel.getState().meta.tick,
          writeEnabled, time: new Date().toISOString(),
        });
      }
      if (method === 'GET' && url.pathname === '/api/civilization/health' && compositionRoot) {
        return sendJson(res, 200, { ok: true, health: compositionRoot.health() });
      }
      if (method === 'GET' && url.pathname === '/api/network/status' && compositionRoot) {
        const network = compositionRoot.services && compositionRoot.services.galaxyNetwork;
        if (!network) return sendJson(res, 503, { ok: false, error: { code: 'galaxy_net.unavailable' } });
        return sendJson(res, 200, { ok: true, network: network.health(), peers: network.directory.list() });
      }
      if (method === 'GET' && url.pathname === '/api/agent-factory/status' && compositionRoot) {
        const factory = compositionRoot.services && compositionRoot.services.agentFactory;
        if (!factory) return sendJson(res, 503, { ok: false, error: { code: 'agent_factory.unavailable' } });
        const agents = factory.registry.list();
        return sendJson(res, 200, {
          ok: true,
          agentFactory: {
            registeredCount: agents.length,
            agents: agents.map((agent) => ({ id: agent.id, role: agent.role, status: agent.status })),
            templates: Object.keys(factory.templates).sort(),
          },
        });
      }
      if (method === 'GET' && url.pathname === '/api/state') {
        const meta = kernel.getStorageMeta();
        return sendJson(res, 200, {
          ok: true, state: kernel.getState(),
          storageMeta: {
            baseSeq: meta.baseSeq,
            lastCommittedEventSeq: meta.lastCommittedEventSeq,
            queueLength: meta.commandQueue.length,
            scheduler: meta.scheduler,
          },
        });
      }
      if (method === 'GET' && url.pathname === '/api/events') {
        const afterSeq = Number(url.searchParams.get('afterSeq') || 0);
        const limit = Number(url.searchParams.get('limit') || 100);
        const events = kernel.getEvents(Number.isFinite(afterSeq) ? afterSeq : 0, Number.isFinite(limit) ? limit : 100);
        return sendJson(res, 200, { ok: true, events });
      }
      if (method === 'GET' && url.pathname === '/api/agents') {
        return sendJson(res, 200, { ok: true, agents: kernel.getAgents() });
      }
      if (method === 'GET' && url.pathname === '/api/empires') {
        return sendJson(res, 200, { ok: true, empires: kernel.getEmpires() });
      }
      if (method === 'POST' && url.pathname === '/api/command') {
        if (!writeEnabled) throw err('auth.write_disabled', 'API write mode disabled: configure GALAXY_API_TOKEN');
        const raw = await readBody(req, maxBody);
        const body = parseJsonBody(raw);
        const auth = authorizeCommandRequest(req, cfg);
        const envelope = body.command && typeof body.command === 'object' ? body.command : body;
        const enqueue = kernel.proposeCommand(envelope, auth);
        let applied = null;
        if (enqueue.status === 'queued' || (enqueue.status === 'duplicate' && enqueue.duplicateOf === 'queued')) {
          for (let i = 0; i < 256; i++) {
            const r = kernel.applyNext();
            if (!r || r.status === 'idle') break;
            if (r.commandId === envelope.commandId) { applied = r; break; }
          }
        } else if (enqueue.status === 'duplicate' && enqueue.duplicateOf === 'terminal') {
          applied = enqueue.result;
        }
        return sendJson(res, 200, {
          ok: true, enqueue, applied,
          stateHash: computeDomainStateHash(kernel.getState()),
        });
      }

      return sendJson(res, 404, { ok: false, error: { code: 'not_found', message: 'Not found' } });
    } catch (e) {
      const code = e.code || 'internal.error';
      const status = code.startsWith('auth.') ? (code === 'auth.write_disabled' ? 403 : 401)
        : (code.startsWith('schema.') || code.startsWith('command.') || code.startsWith('conflict.') ||
           code.startsWith('limit.') || code.startsWith('queue.') || code.startsWith('idempotency.') ||
           code.startsWith('tick.') ? 400 : 500);
      if (status >= 500) {
        try {
          Sentry.withScope((scope) => {
            scope.setTag('galaxy.component', 'api');
            scope.setTag('galaxy.error_code', code);
            Sentry.captureException(e);
          });
        } catch (_) {
          // Monitoring must never prevent the API from returning its error response.
        }
      }
      return sendJson(res, status, { ok: false, error: { code, message: e.message, details: e.details || null } });
    }
  });

  return server;
}

function startServer(options = {}) {
  const cfg = { ...config, ...options };
  if (!cfg.apiToken && !cfg.readOnly) {
    throw err('auth.token_required', 'GALAXY_API_TOKEN is required for write mode; set GALAXY_READ_ONLY=1 for read-only mode');
  }
  const kernel = options.kernel || new SimulationKernel({ dataDir: cfg.dataDir }).init({
    seed: cfg.seed, worldId: cfg.worldId, tickStepMs: cfg.tickStepMs,
  });
  const server = createServer(kernel, { ...cfg, maxBodyBytes: limits.MAX_API_BODY_BYTES });
  return new Promise((resolve, reject) => {
    server.on('error', (e) => { kernel.close(); reject(e); });
    server.listen(cfg.port, cfg.host, () => {
      const addr = server.address();
      resolve({ server, kernel, url: `http://${addr.address}:${addr.port}` });
    });
  });
}

if (require.main === module) {
  startServer().then(({ url }) => {
    console.log(`Galaxy vNext API listening at ${url}`);
    console.log('Endpoints: GET /api/health /api/state /api/events /api/agents /api/empires POST /api/command');
  }).catch((e) => {
    console.error('Failed to start Galaxy vNext API:', e.message);
    process.exit(1);
  });
}

module.exports = { createServer, startServer, authorizeCommandRequest };

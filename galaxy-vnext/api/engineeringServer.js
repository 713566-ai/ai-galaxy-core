'use strict';

// Local operator surface for the engineering controller. This is deliberately
// separate from the Galaxy command API and cannot bind a non-loopback address.
const http = require('node:http');
const crypto = require('node:crypto');

const HOST = '127.0.0.1';
const MAX_BODY_BYTES = 4096;
const TASK_ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;
const TASK_FIELDS = new Set([
  'taskId', 'title', 'description', 'priority', 'dependencies',
  'allowedFileScope', 'prohibitedOperations', 'acceptanceCriteria', 'requiredTests',
  'canonicalFeatureIds', 'canonicalSubsystemIds', 'canonicalMilestoneIds',
  'canonicalSpecificationVersion', 'featureEvidence',
]);

function redact(value) {
  if (typeof value === 'string') {
    return value
      .replace(/\b(Bearer)\s+[A-Za-z0-9._~+/-]+=*/gi, '$1 [REDACTED]')
      .replace(/\b(api[_-]?key|token|password|secret)\b(\s*[:=]\s*)([^\s,;]+)/gi, '$1$2[REDACTED]');
  }
  if (Array.isArray(value)) return value.map(redact);
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [
      key,
      /(?:api[_-]?key|token|password|secret)/i.test(key) ? '[REDACTED]' : redact(item),
    ]));
  }
  return value;
}

function sendJson(res, status, body) {
  const data = JSON.stringify(body);
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': Buffer.byteLength(data),
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff',
  });
  res.end(data);
}

function tokenMatches(presented, expected) {
  if (typeof presented !== 'string' || !presented || presented.length !== expected.length) return false;
  return crypto.timingSafeEqual(Buffer.from(presented, 'utf8'), Buffer.from(expected, 'utf8'));
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let bytes = 0;
    const chunks = [];
    req.on('data', (chunk) => {
      bytes += chunk.length;
      if (bytes > MAX_BODY_BYTES) {
        req.destroy();
        reject(Object.assign(new Error('request body too large'), { statusCode: 413 }));
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (!chunks.length) return resolve({});
      try {
        const value = JSON.parse(Buffer.concat(chunks).toString('utf8'));
        if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('body must be a JSON object');
        resolve(value);
      } catch (error) {
        reject(Object.assign(new Error('invalid JSON body'), { statusCode: 400 }));
      }
    });
    req.on('error', reject);
  });
}

function createEngineeringServer(controller, options = {}) {
  if (!controller || typeof controller.status !== 'function' ||
      ![
        'start', 'pause', 'resume', 'stop', 'step',
        'addTask', 'listTasks', 'getTask', 'getTaskResult', 'assignTask', 'cancelTask',
        'getCheckpoint', 'providerStatus', 'workerStatus', 'executionHistory',
      ].every((method) => typeof controller[method] === 'function')) {
    throw new TypeError('engineering controller interface is required');
  }
  const executionService = options.executionService || null;
  const accountManager = options.accountManager || null;
  const internetModelDiscovery = options.internetModelDiscovery || null;
  const internetSourceResearcher = options.internetSourceResearcher || null;
  if (executionService && !['status', 'start', 'resume', 'pause', 'stop', 'step']
    .every((method) => typeof executionService[method] === 'function')) {
    throw new TypeError('engineering execution service interface is invalid');
  }
  const operator = executionService || controller;
  const token = options.token;
  if (typeof token !== 'string' || token.length < 32 || token.length > 256) {
    throw new TypeError('engineering API token must be 32–256 characters');
  }
  const port = options.port === undefined ? 0 : options.port;
  if (!Number.isInteger(port) || port < 0 || port > 65535) throw new TypeError('port is invalid');
  const server = http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url || '/', `http://${HOST}`);
      if (req.method === 'GET' && url.pathname === '/health') {
        return sendJson(res, 200, { ok: true, service: 'galaxy-engineering-local', host: HOST });
      }
      if (url.pathname !== '/status' && url.pathname !== '/start' &&
          url.pathname !== '/pause' && url.pathname !== '/resume' &&
          url.pathname !== '/stop' && url.pathname !== '/step' &&
           url.pathname !== '/tasks' && url.pathname !== '/providers' &&
           url.pathname !== '/workers' && url.pathname !== '/history' &&
           url.pathname !== '/accounts' &&
           url.pathname !== '/accounts/providers' &&
           url.pathname !== '/catalog' &&
           !/^\/accounts\/acctref_[a-f0-9]{32}\/auth$/.test(url.pathname) &&
           !/^\/tasks\/[^/]+(?:\/(?:assign|cancel|checkpoint|result))?$/.test(url.pathname)) {
        return sendJson(res, 404, { ok: false, error: 'not_found' });
      }
      const supplied = req.headers['x-galaxy-engineering-token'];
      if (!tokenMatches(supplied, token)) {
        return sendJson(res, 401, { ok: false, error: 'unauthorized' });
      }
      if (req.method === 'GET' && url.pathname === '/status') {
        return sendJson(res, 200, {
          ok: true, status: redact(controller.status()),
          ...(executionService ? { execution: redact(executionService.status()) } : {}),
        });
      }
      if (req.method === 'GET' && url.pathname === '/tasks') {
        return sendJson(res, 200, { ok: true, tasks: redact(controller.listTasks()) });
      }
      if (req.method === 'GET' && url.pathname === '/providers') {
        return sendJson(res, 200, { ok: true, providers: redact(controller.providerStatus()) });
      }
      if (req.method === 'GET' && url.pathname === '/workers') {
        return sendJson(res, 200, { ok: true, workers: redact(controller.workerStatus()) });
      }
      if (req.method === 'GET' && url.pathname === '/history') {
        const taskId = url.searchParams.get('taskId');
        if (taskId !== null && !TASK_ID.test(taskId)) return sendJson(res, 400, { ok: false, error: 'invalid_task_id' });
        const history = controller.executionHistory(taskId === null ? undefined : taskId);
        if (history === null) return sendJson(res, 404, { ok: false, error: 'task_not_found' });
        return sendJson(res, 200, { ok: true, history: redact(history) });
      }
      if (req.method === 'GET' && url.pathname === '/accounts') {
        if (!accountManager) return sendJson(res, 503, { ok: false, error: 'account_manager_unavailable' });
        return sendJson(res, 200, { ok: true, accounts: redact(await accountManager.refresh()) });
      }
      if (req.method === 'GET' && url.pathname === '/accounts/providers') {
        if (!accountManager) return sendJson(res, 503, { ok: false, error: 'account_manager_unavailable' });
        return sendJson(res, 200, {
          ok: true,
          providers: accountManager.discoverProviders(),
          authenticationMethods: 'OpenCode native provider picker; provider-specific methods are not exposed by a stable machine-readable API.',
        });
      }
      if (req.method === 'GET' && url.pathname === '/catalog') {
        if (!internetModelDiscovery || !internetSourceResearcher) {
          return sendJson(res, 503, { ok: false, error: 'provider_discovery_unavailable' });
        }
        const limit = url.searchParams.has('limit') ? Number(url.searchParams.get('limit')) : 64;
        const offset = url.searchParams.has('offset') ? Number(url.searchParams.get('offset')) : 0;
        if (!Number.isSafeInteger(limit) || limit < 1 || limit > 128 ||
            !Number.isSafeInteger(offset) || offset < 0 || offset > 100_000) {
          return sendJson(res, 400, { ok: false, error: 'catalog_page_invalid' });
        }
        const models = internetModelDiscovery.snapshot();
        const research = internetSourceResearcher.snapshot();
        return sendJson(res, 200, redact({
          ok: true,
          refreshedAt: models.refreshedAt,
          researchedAt: research.researchedAt,
          sourceCount: models.sources.length,
          discoveredSourceCount: research.sources.length,
          sources: models.sources.slice(0, 64),
          discoveredSources: research.sources.slice(0, 64),
          providers: models.providers.slice(0, 64),
          totalModels: models.models.length,
          offset,
          limit,
          models: models.models.slice(offset, offset + limit),
          hasMore: offset + limit < models.models.length,
        }));
      }
      const taskRoute = url.pathname.match(/^\/tasks\/([^/]+)(?:\/(assign|cancel|checkpoint|result))?$/);
      if (taskRoute) {
        const taskId = decodeURIComponent(taskRoute[1]);
        if (!TASK_ID.test(taskId)) return sendJson(res, 400, { ok: false, error: 'invalid_task_id' });
        const operation = taskRoute[2] || null;
        if (req.method === 'GET' && !operation) {
          const task = controller.getTask(taskId);
          return task ? sendJson(res, 200, { ok: true, task: redact(task) })
            : sendJson(res, 404, { ok: false, error: 'task_not_found' });
        }
        if (req.method === 'GET' && operation === 'checkpoint') {
          const checkpoint = controller.getCheckpoint(taskId);
          return checkpoint ? sendJson(res, 200, { ok: true, checkpoint: redact(checkpoint) })
            : sendJson(res, 404, { ok: false, error: 'checkpoint_not_found' });
        }
        if (req.method === 'GET' && operation === 'result') {
          const result = controller.getTaskResult(taskId);
          return result ? sendJson(res, 200, { ok: true, result: redact(result) })
            : sendJson(res, 404, { ok: false, error: 'task_not_found' });
        }
      }
      if (req.method !== 'POST') {
        res.setHeader('allow', url.pathname === '/status' || url.pathname === '/tasks' ||
          url.pathname === '/providers' || url.pathname === '/workers' || url.pathname === '/history' ||
           url.pathname === '/accounts' || url.pathname === '/accounts/providers' ||
           url.pathname === '/catalog' ||
          (url.pathname.startsWith('/tasks/') && !url.pathname.endsWith('/assign') &&
           !url.pathname.endsWith('/cancel')) ? 'GET' : 'POST');
        return sendJson(res, 405, { ok: false, error: 'method_not_allowed' });
      }
      const body = await readBody(req);
      if (url.pathname === '/accounts') {
        if (!accountManager) return sendJson(res, 503, { ok: false, error: 'account_manager_unavailable' });
        if (Object.keys(body).some((key) => key !== 'providerId') ||
            (body.providerId !== undefined && typeof body.providerId !== 'string')) {
          return sendJson(res, 400, { ok: false, error: 'account_provider_id_invalid' });
        }
        const account = await accountManager.createProfile({ providerId: body.providerId });
        return sendJson(res, 201, { ok: true, account: redact(account) });
      }
      const authRoute = url.pathname.match(/^\/accounts\/(acctref_[a-f0-9]{32})\/auth$/);
      if (authRoute) {
        if (!accountManager) return sendJson(res, 503, { ok: false, error: 'account_manager_unavailable' });
        if (Object.keys(body).some((key) => key !== 'method') ||
            (body.method !== undefined && typeof body.method !== 'string')) {
          return sendJson(res, 400, { ok: false, error: 'invalid_authentication_request' });
        }
        const result = accountManager.startAuthentication(authRoute[1], body.method);
        return sendJson(res, result.started ? 202 : 409, { ok: result.started, ...result });
      }
      if (url.pathname === '/tasks') {
        if (Object.keys(body).some((key) => !TASK_FIELDS.has(key)) || body.status !== undefined) {
          return sendJson(res, 400, { ok: false, error: 'task_has_unsupported_fields' });
        }
        if (!executionService) {
          return sendJson(res, 503, {
            ok: false,
            error: 'execution_service_unavailable',
            message: 'Task admission is disabled until the bounded execution service is configured.',
          });
        }
        const task = controller.addTask(body);
        try {
          if (executionService.status().status !== 'RUNNING') executionService.start();
        } catch (error) {
          return sendJson(res, 503, {
            ok: false,
            error: 'task_admitted_execution_start_failed',
            taskId: task.taskId,
            message: redact(String(error.message || 'execution service could not be started')).slice(0, 512),
          });
        }
        return sendJson(res, 202, {
          ok: true,
          taskId: task.taskId,
          task: redact(task),
          execution: redact(executionService.status()),
        });
      }
      const taskOperationRoute = url.pathname.match(/^\/tasks\/([^/]+)\/(assign|cancel)$/);
      if (taskOperationRoute) {
        const taskId = decodeURIComponent(taskOperationRoute[1]);
        if (!TASK_ID.test(taskId)) return sendJson(res, 400, { ok: false, error: 'invalid_task_id' });
        if (taskOperationRoute[2] === 'cancel') {
          if (Object.keys(body).length) return sendJson(res, 400, { ok: false, error: 'cancel_body_must_be_empty' });
          return sendJson(res, 200, { ok: true, task: redact(controller.cancelTask(taskId)) });
        }
        if (Object.keys(body).sort().join(',') !== 'agentId,providerId') {
          return sendJson(res, 400, { ok: false, error: 'assignment_requires_agent_and_provider' });
        }
        return sendJson(res, 200, { ok: true, task: redact(controller.assignTask(taskId, body)) });
      }
      if (url.pathname === '/start') {
        if (Object.keys(body).length) return sendJson(res, 400, { ok: false, error: 'start_body_must_be_empty' });
        return sendJson(res, 200, { ok: true, status: operator.start() });
      }
      if (url.pathname === '/pause') {
        if (Object.keys(body).some((key) => key !== 'reason')) {
          return sendJson(res, 400, { ok: false, error: 'pause_body_has_unsupported_fields' });
        }
        const reason = body.reason === undefined ? 'local API pause' : body.reason;
        if (typeof reason !== 'string' || reason.length > 256) {
          return sendJson(res, 400, { ok: false, error: 'invalid_reason' });
        }
        return sendJson(res, 200, { ok: true, status: await operator.pause(reason) });
      }
      if (url.pathname === '/resume') {
        if (Object.keys(body).length) return sendJson(res, 400, { ok: false, error: 'resume_body_must_be_empty' });
        return sendJson(res, 200, { ok: true, status: operator.resume() });
      }
      if (url.pathname === '/stop') {
        if (Object.keys(body).length) return sendJson(res, 400, { ok: false, error: 'stop_body_must_be_empty' });
        return sendJson(res, 200, { ok: true, status: await operator.stop() });
      }
      if (url.pathname === '/step') {
        if (Object.keys(body).length) return sendJson(res, 400, { ok: false, error: 'step_body_must_be_empty' });
        return sendJson(res, 200, { ok: true, result: redact(await operator.step()) });
      }
      return sendJson(res, 404, { ok: false, error: 'not_found' });
    } catch (error) {
      const status = error.statusCode || (error instanceof TypeError ? 400 : 409);
      return sendJson(res, status, {
        ok: false,
        error: error.code || 'engineering_operation_failed',
        message: redact(String(error.message || 'operation failed')).slice(0, 512),
      });
    }
  });
  return Object.freeze({
    server,
    listen() {
      return new Promise((resolve, reject) => {
        const onError = (error) => { server.off('listening', onListening); reject(error); };
        const onListening = () => {
          server.off('error', onError);
          const address = server.address();
          resolve({ host: HOST, port: address.port, url: `http://${HOST}:${address.port}` });
        };
        server.once('error', onError);
        server.once('listening', onListening);
        server.listen(port, HOST);
      });
    },
    close() {
      return new Promise((resolve, reject) => {
        if (!server.listening) return resolve();
        server.close((error) => error ? reject(error) : resolve());
      });
    },
  });
}

module.exports = { createEngineeringServer, HOST, MAX_BODY_BYTES };

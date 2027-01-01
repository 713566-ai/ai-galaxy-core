'use strict';

const crypto = require('node:crypto');
const { classifyProviderError } = require('./providerRouter');

const RETRYABLE = new Set([
  'quota_exhausted', 'rate_limited', 'timeout', 'unavailable', 'auth_expired',
]);
const DEFAULT_PROVIDER_MAP = Object.freeze({ 'ollama-local': 'ollama' });

function createRoutedOpenCodeAgentAdapter(options = {}) {
  const providerRouter = options.providerRouter;
  const agentAdapter = options.agentAdapter;
  const accountManager = options.accountManager || null;
  if (!providerRouter || typeof providerRouter.discover !== 'function' ||
      typeof providerRouter.candidates !== 'function' ||
      typeof providerRouter.recordExecution !== 'function') {
    throw new TypeError('providerRouter with discovery, candidates, and execution recording is required');
  }
  if (!agentAdapter || typeof agentAdapter.run !== 'function') throw new TypeError('OpenCode agent adapter is required');
  const providerMap = { ...DEFAULT_PROVIDER_MAP, ...(options.providerMap || {}) };
  const maxCandidates = options.maxCandidates === undefined ? 4 : options.maxCandidates;
  if (!Number.isInteger(maxCandidates) || maxCandidates < 1 || maxCandidates > 16) {
    throw new TypeError('maxCandidates is invalid');
  }
  const requiredCapabilities = options.requiredCapabilities || (() => ['completion']);
  if (typeof requiredCapabilities !== 'function') throw new TypeError('requiredCapabilities must be a function');

  async function run(input) {
    if (!input || typeof input !== 'object' || !input.task || typeof input.task !== 'object') {
      throw new TypeError('task execution input is required');
    }
    await providerRouter.discover();
    const required = requiredCapabilities(input.task);
    const estimatedContext = Math.ceil(
      (JSON.stringify(input.task).length + String(input.resumeContext || '').length) / 4,
    );
    let candidates = providerRouter.candidates(required, {
      contextTokens: Number.isSafeInteger(estimatedContext) ? estimatedContext : 0,
    });
    const route = input.routing && typeof input.routing === 'object' ? input.routing : null;
    let preferredProviderId = input.providerId || null;
    let preferredModelId = input.modelId || null;
    if (!preferredModelId && typeof input.model === 'string' && input.model.includes('/')) {
      const slash = input.model.indexOf('/');
      const routeProvider = input.model.slice(0, slash);
      preferredModelId = input.model.slice(slash + 1);
      if (!preferredProviderId) {
        preferredProviderId = Object.keys(providerMap).find((id) => providerMap[id] === routeProvider) || routeProvider;
      }
    }
    if (route && Array.isArray(route.fallbackOrder)) {
      const available = new Map(candidates.map((candidate) =>
        [`${candidate.providerId}\0${candidate.modelId}\0${candidate.accountRef || ''}\0${candidate.serviceProfileId || ''}`, candidate]));
      const startIndex = Number.isSafeInteger(route.selectedOrderIndex) ? route.selectedOrderIndex : 0;
      candidates = route.fallbackOrder.slice(startIndex).map((requested, offset) => {
        if (!requested || typeof requested.providerId !== 'string' || typeof requested.modelId !== 'string') return null;
        const candidate = available.get(`${requested.providerId}\0${requested.modelId}\0${requested.accountRef || ''}\0${requested.serviceProfileId || ''}`);
        return candidate ? { ...candidate, routeIndex: startIndex + offset } : null;
      }).filter(Boolean);
    } else if (preferredProviderId || preferredModelId) {
      candidates = candidates.slice().sort((a, b) => {
        const aExact = a.providerId === preferredProviderId && a.modelId === preferredModelId;
        const bExact = b.providerId === preferredProviderId && b.modelId === preferredModelId;
        if (aExact !== bExact) return aExact ? -1 : 1;
        const aProvider = a.providerId === preferredProviderId;
        const bProvider = b.providerId === preferredProviderId;
        if (aProvider !== bProvider) return aProvider ? -1 : 1;
        return a.priority - b.priority;
      });
      if (input.providerId || input.modelId || input.model) {
        candidates = candidates.filter((candidate) =>
          (!preferredProviderId || candidate.providerId === preferredProviderId) &&
          (!preferredModelId || candidate.modelId === preferredModelId));
      }
    }
    candidates = candidates.slice(0, maxCandidates);
    if (!candidates.length) {
      throw Object.assign(new Error('no capable configured provider is currently available'), {
        code: 'provider.unavailable',
      });
    }
    const failures = [];
    const controllerOwnsWorkerSwitches =
      input.agentId !== 'galaxy-architect' && input.agentId !== 'galaxy-reviewer';
    for (let index = 0; index < candidates.length; index += 1) {
      const candidate = candidates[index];
      const providerName = providerMap[candidate.providerId] || candidate.providerId;
      const model = `${providerName}/${candidate.modelId}`;
      const executionBinding = candidate.accountRef ? Object.freeze({
        providerId: candidate.providerId,
        modelId: candidate.modelId,
        accountRef: candidate.accountRef,
        serviceProfileId: candidate.serviceProfileId,
      }) : null;
      const boundAdapter = executionBinding && typeof agentAdapter.forExecutionBinding === 'function'
        ? agentAdapter.forExecutionBinding(executionBinding) : agentAdapter;
      if (executionBinding && (!boundAdapter || boundAdapter === agentAdapter)) {
        throw Object.assign(new Error('isolated OpenCode account execution adapter is not configured'), {
          code: 'provider.account_binding_unavailable',
        });
      }
      if (!Number.isSafeInteger(input.task.attemptCount) || input.task.attemptCount < 1) {
        throw new TypeError('task attemptCount is required for session routing');
      }
      const expectedSession = input.agentId === 'galaxy-reviewer'
        ? `ses_eng-review-${crypto.createHash('sha256')
          .update(`${input.task.taskId}:${input.task.attemptCount}:${input.resumeContext || ''}`).digest('hex').slice(0, 32)}`
        : input.agentId === 'galaxy-architect'
          ? `ses_eng-architect-${crypto.createHash('sha256')
            .update(input.task.taskId).digest('hex').slice(0, 24)}-${input.task.attemptCount}`
        : `ses_eng-${crypto.createHash('sha256').update(input.task.taskId).digest('hex').slice(0, 24)}-${input.task.attemptCount}`;
      if (input.sessionId && input.sessionId !== expectedSession &&
          !new RegExp(`^${expectedSession}-p[2-9][0-9]*$`).test(input.sessionId)) {
        throw new TypeError('sessionId is not bound to this task and attempt');
      }
      const baseSession = input.sessionId || expectedSession;
      const sessionId = index === 0
        ? baseSession
        : `${baseSession.slice(0, 116)}-p${index + 1}`;
      const startedAt = Date.now();
      try {
        const result = await boundAdapter.run({ ...input, model, sessionId, executionBinding });
        const durationMs = Date.now() - startedAt;
        providerRouter.recordExecution({
          providerId: candidate.providerId,
          modelId: candidate.modelId,
          ...(executionBinding ? {
            accountRef: executionBinding.accountRef,
            serviceProfileId: executionBinding.serviceProfileId,
          } : {}),
          outcome: 'succeeded',
          durationMs: Date.now() - startedAt,
          task: input.task,
        });
        if (executionBinding && accountManager &&
            typeof accountManager.recordExecution === 'function') {
          accountManager.recordExecution(executionBinding, 'succeeded');
        }
      return {
        ...result,
          providerId: candidate.providerId,
          modelId: candidate.modelId,
          sessionId,
          attemptCount: input.task.attemptCount,
        attemptId: `${input.task.taskId}:${input.task.attemptCount}`,
        attemptedProviders: failures.map((failure) => ({
          providerId: failure.providerId, modelId: failure.modelId, errorClass: failure.errorClass,
        })),
        ...(route ? {
          routing: {
            ...route,
            selectedProviderId: candidate.providerId,
            selectedModelId: candidate.modelId,
            ...(executionBinding ? { executionBinding } : {}),
            selectedOrderIndex: candidate.routeIndex === undefined ? index : candidate.routeIndex,
            fallbackReason: failures.length
              ? `fallback_after_${failures[0].errorClass}` : route.fallbackReason,
            selectedAt: new Date().toISOString(),
          },
        } : {}),
      };
      } catch (error) {
        const details = error && error.details;
        const terminalConfirmed = Boolean(details && details.sessionId === sessionId &&
          details.terminationConfirmed === true && details.childCloseObserved === true &&
          details.terminalObserved === true &&
          ['failed', 'interrupted'].includes(details.terminalOutcome) &&
          details.backendCancellationConfirmed === true);
        if (!terminalConfirmed) throw error;
        const errorClass = classifyProviderError(error);
        providerRouter.recordExecution({
          providerId: candidate.providerId,
          modelId: candidate.modelId,
          ...(executionBinding ? {
            accountRef: executionBinding.accountRef,
            serviceProfileId: executionBinding.serviceProfileId,
          } : {}),
          outcome: errorClass,
          durationMs: Date.now() - startedAt,
          task: input.task,
        });
        if (executionBinding && accountManager &&
            typeof accountManager.recordExecution === 'function') {
          accountManager.recordExecution(executionBinding, errorClass);
        }
        failures.push({
          providerId: candidate.providerId, modelId: candidate.modelId, errorClass,
        });
        if (!RETRYABLE.has(errorClass)) throw error;
        const next = candidates[index + 1];
        if (controllerOwnsWorkerSwitches) {
          if (next) {
            const nextBinding = next.accountRef ? {
              providerId: next.providerId,
              modelId: next.modelId,
              accountRef: next.accountRef,
              serviceProfileId: next.serviceProfileId,
            } : null;
            throw Object.assign(new Error(`provider route failed (${errorClass}); a new worker attempt is required`), {
              code: `provider.${errorClass}`,
              details: {
                ...details,
                routeSwitch: {
                  failedSessionId: sessionId,
                  errorClass,
                  providerId: next.providerId,
                  modelId: next.modelId,
                  accountRef: next.accountRef || null,
                  serviceProfileId: next.serviceProfileId || null,
                  selectedOrderIndex: Number.isSafeInteger(next.routeIndex) ? next.routeIndex : index + 1,
                },
              },
            });
          }
          throw Object.assign(new Error(`provider route failed (${errorClass}); no alternate binding is available`), {
            code: `provider.${errorClass}`,
            details: { ...details, attemptedRoutes: failures },
          });
        }
      }
    }
    const errorClass = failures.length ? failures[failures.length - 1].errorClass : 'unavailable';
    throw Object.assign(new Error('all capable OpenCode provider routes failed'), {
      code: `provider.${errorClass}`,
      details: { attempted: failures },
    });
  }

  async function inspectSession(sessionId, context = {}) {
    const binding = context && context.executionBinding;
    const boundAdapter = binding && typeof agentAdapter.forExecutionBinding === 'function'
      ? agentAdapter.forExecutionBinding(binding) : agentAdapter;
    if (!boundAdapter || typeof boundAdapter.inspectSession !== 'function') {
      return {
        state: 'unknown',
        reason: binding ? 'bound_session_inspection_unavailable' : 'session_inspection_unavailable',
        sessionId,
      };
    }
    return boundAdapter.inspectSession(sessionId);
  }

  return Object.freeze({ run, inspectSession });
}

module.exports = { createRoutedOpenCodeAgentAdapter, RETRYABLE, DEFAULT_PROVIDER_MAP };

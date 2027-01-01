'use strict';

const crypto = require('node:crypto');

function createGalaxyInferenceGateway(options = {}) {
  const providerRouter = options.providerRouter;
  const checkpointManager = options.checkpointManager || null;
  const inferenceResultStore = options.inferenceResultStore || null;
  if (!providerRouter || typeof providerRouter.run !== 'function' ||
      typeof providerRouter.candidates !== 'function') {
    throw new TypeError('existing Provider Router is required');
  }
  async function submitInference(input = {}) {
    if (!input || typeof input !== 'object' || Array.isArray(input) ||
        typeof input.taskId !== 'string' || !input.taskId.trim() ||
        typeof input.sessionId !== 'string' || !input.sessionId.trim()) {
      throw new TypeError('Galaxy inference taskId/sessionId are required');
    }
    const requiredCapabilities = Array.isArray(input.requiredCapabilities)
      ? input.requiredCapabilities : ['completion'];
    if (requiredCapabilities.some((item) => typeof item !== 'string')) {
      throw new TypeError('requiredCapabilities are invalid');
    }
    const task = {
      taskId: input.taskId,
      title: typeof input.title === 'string' ? input.title.slice(0, 256) : `Galaxy inference ${input.taskId}`,
      description: typeof input.contextRef === 'string' ? input.contextRef.slice(0, 8192) : '',
      allowedFileScope: Array.isArray(input.allowedFileScope) ? input.allowedFileScope : [],
      acceptanceCriteria: Array.isArray(input.acceptanceCriteria) ? input.acceptanceCriteria : ['Return a bounded inference response.'],
      attemptCount: Number.isSafeInteger(input.attemptCount) && input.attemptCount > 0
        ? input.attemptCount : 1,
    };
    const sessionId = typeof input.sessionId === 'string' && input.sessionId.trim()
      ? input.sessionId : `ses_eng-${crypto.createHash('sha256').update(input.taskId).digest('hex').slice(0,24)}-${task.attemptCount}`;
    const expectedSession = `ses_eng-${crypto.createHash('sha256').update(input.taskId).digest('hex').slice(0,24)}-${task.attemptCount}`;
    if (sessionId !== expectedSession && !new RegExp(`^${expectedSession}-p[2-9][0-9]*$`).test(sessionId)) {
      throw Object.assign(new TypeError('Galaxy inference session is not bound to task and attempt'), {
        code: 'gateway.session_identity_mismatch',
      });
    }
    let checkpointRef = null;
    if (checkpointManager && typeof checkpointManager.write === 'function') {
      const checkpoint = checkpointManager.write({
        taskId: input.taskId,
        stage: 'inference_submitted',
        completedOperations: [],
        changedFiles: [],
        repositoryState: [],
        testResults: [],
        agentId: typeof input.agentId === 'string' ? input.agentId : 'galaxy-inference-client',
        provider: null,
        attemptCount: task.attemptCount,
        attemptId: `${input.taskId}:${task.attemptCount}`,
        sessionId,
        errors: [],
        nextAction: 'wait_for_provider_terminal_state',
        resumeInstructions: 'Restore provider/account binding and task context from the router checkpoint.',
      });
      checkpointRef = checkpoint.checksum;
    }
    const prompt = typeof input.prompt === 'string' && input.prompt.trim()
      ? input.prompt : typeof input.contextRef === 'string' ? input.contextRef : '';
    if (!prompt) throw new TypeError('inference prompt/contextRef is required');
    const startedAt = new Date().toISOString();
    const result = await providerRouter.run(task, prompt, requiredCapabilities, {
      sessionId,
      routingPolicy: input.routingPolicy || null,
      contextRef: input.contextRef || null,
    });
    const responseRef = typeof result.responseRef === 'string' ? result.responseRef : null;
    const persisted = responseRef && inferenceResultStore && typeof inferenceResultStore.get === 'function'
      ? inferenceResultStore.get(responseRef) : null;
    return Object.freeze({
      attemptId: typeof result.attemptId === 'string' ? result.attemptId :
        `${input.taskId}:${crypto.randomUUID()}`,
      taskId: input.taskId,
      sessionId,
      providerId: result.providerId || null,
      accountRef: result.accountRef || null,
      modelId: result.modelId || null,
      status: result.status,
      responseRef,
      responseHash: result.responseHash || persisted && persisted.responseHash || null,
      usage: result.usage || { inputTokens: null, outputTokens: null },
      error: result.errorClass || result.errors && result.errors.at(-1) || null,
      checkpointRef,
      submittedAt: startedAt,
      liveVerified: false,
    });
  }
  return Object.freeze({ submitInference });
}

module.exports = { createGalaxyInferenceGateway };

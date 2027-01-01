'use strict';

const crypto = require('node:crypto');

const MESSAGE_TYPES = Object.freeze([
  'task_assignment',
  'analysis_result',
  'architecture_plan',
  'implementation_request',
  'implementation_result',
  'verification_result',
  'review_decision',
  'failure_report',
  'dependency_notification',
]);
const ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;

function createAgentMessageBus(options = {}) {
  const now = options.now || (() => new Date());
  const handlers = new Map();
  const history = [];
  const maxHistory = options.maxHistory === undefined ? 2048 : options.maxHistory;
  if (!Number.isSafeInteger(maxHistory) || maxHistory < 1 || maxHistory > 10000) {
    throw new TypeError('maxHistory is invalid');
  }

  function register(agentId, handler) {
    if (typeof agentId !== 'string' || !ID.test(agentId) || typeof handler !== 'function') {
      throw new TypeError('agent registration is invalid');
    }
    if (handlers.has(agentId)) throw new Error(`agent already registered: ${agentId}`);
    handlers.set(agentId, handler);
    return () => handlers.delete(agentId);
  }

  function create(input) {
    if (!input || typeof input !== 'object' || Array.isArray(input)) {
      throw new TypeError('message input is invalid');
    }
    const required = ['taskId', 'sourceAgent', 'targetAgent', 'messageType', 'payload', 'correlationId'];
    for (const field of required) if (!Object.prototype.hasOwnProperty.call(input, field)) {
      throw new TypeError(`message ${field} is required`);
    }
    if (!ID.test(input.taskId) ||
        (input.parentTaskId !== undefined && !ID.test(input.parentTaskId)) ||
        !ID.test(input.sourceAgent) || !ID.test(input.targetAgent) ||
        !ID.test(input.correlationId) || !MESSAGE_TYPES.includes(input.messageType)) {
      throw new TypeError('message identity or type is invalid');
    }
    if (input.payload === undefined || typeof input.payload === 'function' ||
        typeof input.payload === 'symbol') throw new TypeError('message payload is invalid');
    const payload = structuredClone(input.payload);
    return Object.freeze({
      messageId: crypto.randomUUID(),
      taskId: input.taskId,
      ...(input.parentTaskId === undefined ? {} : { parentTaskId: input.parentTaskId }),
      sourceAgent: input.sourceAgent,
      targetAgent: input.targetAgent,
      messageType: input.messageType,
      timestamp: now().toISOString(),
      payload,
      correlationId: input.correlationId,
    });
  }

  async function send(input) {
    const message = create(input);
    const handler = handlers.get(message.targetAgent);
    if (!handler) {
      const error = Object.assign(new Error(`target agent is not registered: ${message.targetAgent}`), {
        code: 'agent.target_unavailable',
      });
      history.push({ message, status: 'undelivered', errorCode: error.code });
      if (history.length > maxHistory) history.shift();
      throw error;
    }
    try {
      const response = await handler(structuredClone(message));
      const record = { message, status: 'delivered', response: structuredClone(response) };
      history.push(record);
      if (history.length > maxHistory) history.shift();
      return { message, response };
    } catch (error) {
      history.push({
        message,
        status: 'failed',
        errorCode: error.code || 'agent.handler_failed',
        error: String(error.message || 'agent handler failed').slice(0, 512),
      });
      if (history.length > maxHistory) history.shift();
      throw error;
    }
  }

  return Object.freeze({
    register,
    create,
    send,
    listAgents: () => Array.from(handlers.keys()).sort(),
    history: () => structuredClone(history),
  });
}

module.exports = { createAgentMessageBus, MESSAGE_TYPES };

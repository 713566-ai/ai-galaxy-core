'use strict';

const { err } = require('../kernel/errors');
const { hashObject } = require('../kernel/canonical');
const { CAPS, LIFECYCLE_STATE, MESSAGE_STATUS, MESSAGE_PRIORITY } = require('./constants');
const { boundedPush, deterministicId, shortId, shortText } = require('./state');
const { createTask } = require('./tasks');

const INBOX_CAP = 32;

function priorityOf(value) {
  const p = value === undefined ? 'normal' : String(value);
  if (!(p in MESSAGE_PRIORITY)) throw err('schema.invalid', 'invalid message priority');
  return p;
}

function recentMessageSignature(from, body, ac) {
  const sig = hashObject({ from, body }).slice(0, 16);
  let seen = 0;
  for (let i = ac.messageOrder.length - 1; i >= 0 && seen < 8; i--) {
    const m = ac.messages[ac.messageOrder[i]];
    if (!m) continue;
    if (m.from !== from) continue;
    if (m.signature === sig) return true;
    seen += 1;
  }
  return false;
}

function insertInbox(ac, recipientId, message, tick) {
  const rec = ac.agents[recipientId];
  if (!rec || rec.lifecycle.state !== LIFECYCLE_STATE.ACTIVE) return false;
  const inbox = rec.communication.inbox;
  if (inbox.includes(message.id)) return true; // exactly-once delivery
  if (inbox.length >= INBOX_CAP) {
    // Evict lowest priority then oldest delivered message (never pending).
    let victimIdx = -1;
    let worstPriority = Infinity;
    for (let i = 0; i < inbox.length; i++) {
      const m = ac.messages[inbox[i]];
      const pr = m ? MESSAGE_PRIORITY[m.priority] || 1 : 1;
      if (pr < worstPriority) { worstPriority = pr; victimIdx = i; }
    }
    if (victimIdx >= 0) {
      const victim = ac.messages[inbox[victimIdx]];
      if (victim) {
        if (victim.status === MESSAGE_STATUS.DELIVERED && rec.communication.unread > 0) {
          rec.communication.unread -= 1;
        }
        victim.status = MESSAGE_STATUS.EXPIRED;
        victim.expiredTick = tick;
        victim.deliveryReason = 'inbox_overflow';
      }
      inbox.splice(victimIdx, 1);
    }
  }
  inbox.push(message.id);
  inbox.sort((a, b) => {
    const ma = ac.messages[a], mb = ac.messages[b];
    return ((mb ? MESSAGE_PRIORITY[mb.priority] : 0) - (ma ? MESSAGE_PRIORITY[ma.priority] : 0))
      || (a.localeCompare(b));
  });
  rec.communication.unread += 1;
  rec.communication.receivedCount += 1;
  rec.communication.lastMessageTick = tick;
  return true;
}

function _evictOldestMessage(ac) {
  let victimIdx = -1;
  for (let i = 0; i < ac.messageOrder.length; i++) {
    const m = ac.messages[ac.messageOrder[i]];
    if (!m || m.status === MESSAGE_STATUS.READ || m.status === MESSAGE_STATUS.EXPIRED || m.status === MESSAGE_STATUS.DROPPED) {
      victimIdx = i;
      break;
    }
  }
  if (victimIdx < 0) {
    for (let i = 0; i < ac.messageOrder.length; i++) {
      const m = ac.messages[ac.messageOrder[i]];
      if (m && m.status !== MESSAGE_STATUS.PENDING) {
        victimIdx = i;
        break;
      }
    }
  }
  if (victimIdx < 0) return false;
  const [evictedId] = ac.messageOrder.splice(victimIdx, 1);
  const victim = ac.messages[evictedId];
  delete ac.messages[evictedId];
  if (victim && victim.to && ac.agents[victim.to]) {
    const comm = ac.agents[victim.to].communication;
    const idx = comm.inbox.indexOf(evictedId);
    if (idx >= 0) {
      comm.inbox.splice(idx, 1);
      if (victim.status === MESSAGE_STATUS.DELIVERED && comm.unread > 0) {
        comm.unread -= 1;
      }
    }
  }
  return true;
}

function _registerMessage(ac, message) {
  ac.messages[message.id] = message;
  if (!ac.messageOrder.includes(message.id)) {
    ac.messageOrder.push(message.id);
  }
  while (ac.messageOrder.length > CAPS.MESSAGES) {
    if (!_evictOldestMessage(ac)) break;
  }
  if (ac.metrics) ac.metrics.messagesSent += 1;
  return message;
}

function deliverMessage(ac, message, tick) {
  if (message.status === MESSAGE_STATUS.DELIVERED || message.status === MESSAGE_STATUS.READ) return message;
  if (message.status !== MESSAGE_STATUS.PENDING) return message;
  if (ac.agents[message.to] && insertInbox(ac, message.to, message, tick)) {
    message.status = MESSAGE_STATUS.DELIVERED;
    message.deliveredTick = tick;
    message.attempts += 1;
    message.deliveryReason = 'delivered';
    if (ac.metrics) ac.metrics.messagesDelivered += 1;
    return message;
  }
  if (message.expiresTick !== null && tick > message.expiresTick) {
    message.status = MESSAGE_STATUS.EXPIRED;
    message.expiredTick = tick;
    message.deliveryReason = 'ttl_expired';
  }
  return message;
}

function sendMessage(state, ac, input, tick) {
  const from = shortId(input.from, 'from');
  const sender = ac.agents[from];
  if (!sender) throw err('schema.invalid', 'sender not spawned');
  if (sender.lifecycle.state !== LIFECYCLE_STATE.ACTIVE) {
    throw err('conflict.inactive_agent', 'sender is not active');
  }
  const body = shortText(String(input.body || input.subject || 'message'), 'body', CAPS.MAX_TEXT_LEN);
  const subject = shortText(String(input.subject || body.slice(0, 48)), 'subject', 80);
  const priority = priorityOf(input.priority);
  const hopCount = Math.max(0, Math.min(CAPS.MAX_MESSAGE_HOPS + 1, Math.floor(Number(input.hopCount) || 0)));
  const ttlTicks = Math.max(1, Math.min(32, Math.floor(Number(input.ttlTicks) || 8)));
  const rateCount = ac.messageOrder.filter(id => {
    const m = ac.messages[id];
    return m && m.from === from && m.createdTick === tick && m.status !== MESSAGE_STATUS.DROPPED;
  }).length;
  if (rateCount >= CAPS.MAX_MESSAGES_PER_AGENT_TICK) {
    throw err('limit.message_rate', 'agent message rate exceeded for tick');
  }
  const signature = hashObject({ from, body }).slice(0, 16);
  const base = {
    from,
    kind: shortText(String(input.kind || 'info'), 'kind', 32),
    subject,
    body,
    priority,
    signature,
    hopCount,
    causationId: input.causationId || null,
    threadId: input.threadId || null,
    payload: input.payload && typeof input.payload === 'object'
      ? JSON.parse(JSON.stringify(input.payload)) : {},
    attempts: 0,
    createdTick: tick,
    deliveredTick: null,
    expiresTick: tick + ttlTicks,
    deliveryReason: null,
  };

  const makeMessage = (extra = {}) => ({
    id: deterministicId('msg', from, tick, ac.metrics ? ac.metrics.messagesSent : ac.messageOrder.length, body, extra.to || extra.groupId || ''),
    ...base,
    status: MESSAGE_STATUS.PENDING,
    ...extra,
  });

  // Loop protection: hop ceiling, causation dedupe, and repeated-body detection.
  const blocked = (reason) => {
    const msg = makeMessage({ to: null, groupId: null, status: MESSAGE_STATUS.DROPPED, deliveryReason: reason });
    msg.expiresTick = null;
    _registerMessage(ac, msg);
    if (ac.metrics) ac.metrics.rejected += 1;
    sender.communication.sentCount += 1;
    return msg;
  };
  if (hopCount > CAPS.MAX_MESSAGE_HOPS) return blocked('max_hops');
  if (input.causationId && ac.messageOrder.some(id => {
    const m = ac.messages[id];
    return m && m.from === from && m.causationId === input.causationId && m.signature === signature;
  })) return blocked('loop_causation_duplicate');
  if (recentMessageSignature(from, body, ac)) return blocked('loop_repetition');

  sender.communication.sentCount += 1;
  sender.communication.lastMessageTick = tick;

  if (input.groupId) {
    const groupId = shortId(input.groupId, 'groupId');
    const group = ac.groups[groupId];
    if (!group) throw err('schema.invalid', 'group not found');
    const members = group.members.filter(id => id !== from && ac.agents[id]);
    if (!members.length) return blocked('empty_group');
    const delivered = [];
    for (const memberId of members.slice(0, CAPS.AGENT_COUNT)) {
      const msg = makeMessage({ to: memberId, groupId });
      _registerMessage(ac, msg);
      deliverMessage(ac, msg, tick);
      delivered.push(msg.id);
    }
    return { groupId, delivered };
  }

  if (!input.to) throw err('schema.invalid', 'to or groupId required');
  const to = shortId(input.to, 'to');
  if (!ac.agents[to]) return blocked('unknown_recipient');
  const msg = makeMessage({ to, groupId: null });
  _registerMessage(ac, msg);
  deliverMessage(ac, msg, tick);
  return msg;
}

/** Guarantees pending messages are eventually delivered, expired, or dropped exactly once. */
function deliverPending(ac, tick) {
  let delivered = 0;
  let expired = 0;
  const ids = ac.messageOrder.filter(id => ac.messages[id] && ac.messages[id].status === MESSAGE_STATUS.PENDING);
  ids.sort((a, b) => {
    const ma = ac.messages[a], mb = ac.messages[b];
    return (MESSAGE_PRIORITY[mb.priority] - MESSAGE_PRIORITY[ma.priority])
      || (ma.createdTick - mb.createdTick)
      || a.localeCompare(b);
  });
  for (const id of ids) {
    const before = ac.messages[id].status;
    deliverMessage(ac, ac.messages[id], tick);
    if (ac.messages[id].status === MESSAGE_STATUS.DELIVERED) delivered += 1;
    else if (ac.messages[id].status === MESSAGE_STATUS.EXPIRED && before !== MESSAGE_STATUS.EXPIRED) expired += 1;
  }
  return { delivered, expired };
}

function markRead(ac, agentId, messageId, tick) {
  const rec = ac.agents[agentId];
  if (!rec) throw err('schema.invalid', 'agent not spawned');
  const msg = ac.messages[messageId];
  if (!msg || msg.to !== agentId) throw err('schema.invalid', 'message not addressed to agent');
  if (msg.status === MESSAGE_STATUS.DELIVERED) {
    msg.status = MESSAGE_STATUS.READ;
    msg.readTick = tick;
    if (rec.communication.unread > 0) rec.communication.unread -= 1;
  }
  return msg;
}

function publishSharedKnowledge(ac, input, tick) {
  const from = shortId(input.from, 'from');
  if (!ac.agents[from]) throw err('schema.invalid', 'sender not spawned');
  const topic = shortText(String(input.topic), 'topic', 80);
  const content = shortText(String(input.content), 'content', CAPS.MAX_TEXT_LEN);
  const confidence = Math.max(0, Math.min(1, Number(input.confidence === undefined ? 0.7 : input.confidence)));
  const existing = ac.sharedKnowledge.find(k => k.topic === topic && k.content === content);
  if (existing) {
    existing.confidence = Math.max(existing.confidence, confidence);
    existing.uses += 1;
    return existing;
  }
  const item = {
    id: deterministicId('sk', from, topic, content),
    topic,
    content,
    confidence,
    from,
    tick,
    uses: 1,
  };
  boundedPush(ac.sharedKnowledge, item, CAPS.SHARED_KNOWLEDGE);
  return item;
}

function retrieveSharedKnowledge(ac, query = {}, limit = 5) {
  const terms = String(query.terms || query.topic || '')
    .toLowerCase().split(/[^a-z0-9_:.-]+/).filter(Boolean).slice(0, 8);
  return ac.sharedKnowledge
    .map(item => {
      const text = `${item.topic} ${item.content}`.toLowerCase();
      const hits = terms.length ? terms.filter(t => text.includes(t)).length / terms.length : 0.2;
      return { item, score: Math.round((hits * 0.7 + item.confidence * 0.3) * 1000) / 1000 };
    })
    .sort((a, b) => (b.score - a.score) || (b.item.tick - a.item.tick) || a.item.id.localeCompare(b.item.id))
    .slice(0, Math.max(1, Math.min(16, limit)));
}

function delegateTask(ac, input, tick) {
  const from = shortId(input.from, 'from');
  const to = shortId(input.to, 'to');
  if (!ac.agents[from] || !ac.agents[to]) throw err('schema.invalid', 'delegation requires existing agents');
  if (from === to) throw err('schema.invalid', 'cannot delegate to self');
  const task = createTask(ac, {
    id: input.id,
    kind: input.kind || 'share_knowledge',
    title: input.title,
    creatorId: from,
    assigneeId: to,
    delegatedFrom: from,
    goalId: input.goalId || null,
    priority: input.priority === undefined ? 0.6 : input.priority,
    payload: input.payload || {},
  }, tick);
  const msg = sendMessage(stateOf(ac), ac, {
    from,
    to,
    kind: 'delegation',
    subject: `Delegated: ${task.title}`,
    body: input.body || `Delegated task ${task.id}: ${task.title}`,
    priority: input.priority >= 0.8 ? 'high' : 'normal',
    payload: { taskId: task.id, kind: task.kind },
  }, tick);
  task.payload.delegationMessageId = msg.id;
  return { task, message: msg };
}

// sendMessage only needs ac; stateOf keeps the signature uniform with other modules.
function stateOf(ac) { return { agentCivilization: ac }; }

module.exports = {
  MESSAGE_STATUS, MESSAGE_PRIORITY,
  sendMessage, deliverMessage, deliverPending, markRead,
  publishSharedKnowledge, retrieveSharedKnowledge, delegateTask,
};

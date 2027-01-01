'use strict';

const crypto = require('node:crypto');
const { EventEmitter } = require('node:events');

const PROTOCOL = 'galaxy-swarm-task/1';
const MAX_TASK_BYTES = 65_536;
const TASK_ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;
const MAX_EXECUTED_TASKS = 2048;
const EXECUTED_TASK_TTL_MS = 10 * 60_000;

class SwarmNodeBridge extends EventEmitter {
  constructor(options = {}) {
    super();
    if (!options.network || typeof options.network.sendSecure !== 'function' ||
        typeof options.network.on !== 'function') {
      throw new TypeError('an authenticated GalaxyNetwork instance is required');
    }
    if (!options.swarmIntelligence || typeof options.swarmIntelligence.registerMember !== 'function') {
      throw new TypeError('canonical SwarmIntelligence is required');
    }
    if (!options.consentStore || typeof options.consentStore.authorize !== 'function') {
      throw new TypeError('owner-bound NodeConsentStore is required');
    }
    if (typeof options.executeTask !== 'function') {
      throw new TypeError('executeTask callback is required to connect remote work to the local Agent Factory/dispatcher');
    }
    this.network = options.network;
    this.swarm = options.swarmIntelligence;
    this.consentStore = options.consentStore;
    this.revocationLedger = options.revocationLedger || null;
    this.executeTask = options.executeTask;
    this.taskTimeoutMs = Number.isInteger(options.taskTimeoutMs)
      ? Math.max(1000, Math.min(options.taskTimeoutMs, 120_000)) : 30_000;
    this.pending = new Map();
    this.executedTasks = new Map();
    this.remoteMembers = new Set();
    this.knownRemoteMembers = new Set();
    this.started = false;
    this._onPeer = () => this.refreshRoster();
    this._onPeerBlocked = () => this.refreshRoster();
    this._onMessage = (message) => this._handleMessage(message).catch((error) => {
      this.emit('bridge-error', error);
    });
  }

  start() {
    if (this.started) return this.health();
    this.network.on('secure-peer-established', this._onPeer);
    this.network.on('peer-blocked', this._onPeerBlocked);
    this.network.on('secure-message', this._onMessage);
    this.started = true;
    this.refreshRoster();
    return this.health();
  }

  refreshRoster() {
    const secure = new Set();
    for (const peer of this.network.topology()) {
      if (!peer.nodeId) continue;
      const record = this.network.directory.get(peer.nodeId);
      if (!record) continue;
      const revoked = Boolean(this.revocationLedger &&
        (this.revocationLedger.isRevoked(peer.nodeId) || this.revocationLedger.isConflicted(peer.nodeId)));
      if (!peer.secure && !revoked) continue;
      const memberId = 'node:' + peer.nodeId;
      secure.add(memberId);
      this.knownRemoteMembers.add(memberId);
      if (revoked) this.network.blockPeer(peer.nodeId, 'persisted-owner-consent-revocation');
      this.swarm.registerMember({
        id: memberId,
        role: Array.isArray(record.roles) && record.roles.length ? record.roles[0] : 'remote-node',
        capabilities: Array.isArray(record.capabilities) ? record.capabilities : [],
        trust: revoked ? 'revoked' : 'authenticated',
      });
    }
    for (const memberId of this.knownRemoteMembers) {
      if (!secure.has(memberId)) {
        const nodeId = memberId.slice('node:'.length);
        const revoked = Boolean(this.revocationLedger &&
          (this.revocationLedger.isRevoked(nodeId) || this.revocationLedger.isConflicted(nodeId)));
        this.swarm.registerMember({
          id: memberId, role: 'remote-node', capabilities: [],
          trust: revoked ? 'revoked' : 'suspended',
        });
      }
    }
    this.remoteMembers = secure;
    return [...secure].sort();
  }

  _authorize(role, destination, dataClass) {
    return this.consentStore.authorize({
      role, mode: 'p2p/mesh', destination, dataClass,
    });
  }

  _pruneExecutedTasks(now = Date.now()) {
    for (const [key, entry] of this.executedTasks) {
      if (!entry.promise && entry.expiresAt <= now) this.executedTasks.delete(key);
    }
    while (this.executedTasks.size >= MAX_EXECUTED_TASKS) {
      const oldestCompleted = [...this.executedTasks].find(([, entry]) => !entry.promise);
      if (!oldestCompleted) break;
      this.executedTasks.delete(oldestCompleted[0]);
    }
  }

  async offerTask(peerNodeId, task, options = {}) {
    if (!this.started) throw new Error('SwarmNodeBridge must be started before task distribution');
    if (typeof peerNodeId !== 'string' || !/^[a-f0-9]{64}$/.test(peerNodeId)) {
      throw new TypeError('valid remote node identity is required');
    }
    if (!task || typeof task !== 'object' || Array.isArray(task)) {
      throw new TypeError('task must be a plain object');
    }
    const taskId = typeof task.taskId === 'string' ? task.taskId : '';
    if (!TASK_ID.test(taskId)) throw new TypeError('task.taskId is invalid');
    const dataClass = typeof options.dataClass === 'string' ? options.dataClass : 'task-metadata';
    const encoded = JSON.stringify(task);
    if (Buffer.byteLength(encoded, 'utf8') > MAX_TASK_BYTES) {
      throw new RangeError('distributed task exceeds 64 KiB');
    }
    if (this.revocationLedger &&
        (this.revocationLedger.isRevoked(peerNodeId) || this.revocationLedger.isConflicted(peerNodeId))) {
      throw Object.assign(new Error('remote node is blocked by a verified owner revocation'), {
        code: 'galaxy_net.remote_node_revoked',
      });
    }
    const channel = this.network.secureChannels.get(peerNodeId);
    if (!channel || channel.state !== 'established' || !this.network.directory.get(peerNodeId)) {
      throw new Error('remote node does not have an authenticated secure channel');
    }
    const authorization = this._authorize('task-dispatcher', peerNodeId, dataClass);
    if (!authorization.allowed) {
      throw Object.assign(new Error('owner consent denied remote task dispatch: ' + authorization.reason), {
        code: 'galaxy_net.task_dispatch_denied',
      });
    }
    if (this.pending.has(taskId)) throw new Error('task is already awaiting a remote result');
    let resolvePending;
    let rejectPending;
    const promise = new Promise((resolve, reject) => {
      resolvePending = resolve;
      rejectPending = reject;
    });
    const timer = setTimeout(() => {
      this.pending.delete(taskId);
      rejectPending(new Error('remote task result timed out'));
    }, this.taskTimeoutMs);
    if (typeof timer.unref === 'function') timer.unref();
    this.pending.set(taskId, { peerNodeId, resolve: resolvePending, reject: rejectPending, timer });
    try {
      await this.network.sendSecure(peerNodeId, {
        protocol: PROTOCOL, type: 'offer', taskId, dataClass, task,
      });
    } catch (error) {
      clearTimeout(timer);
      this.pending.delete(taskId);
      rejectPending(error);
    }
    return promise;
  }

  async _handleMessage(message) {
    if (!message || typeof message.from !== 'string' || !message.value ||
        message.value.protocol !== PROTOCOL) return;
    const value = message.value;
    if (value.type === 'consent-revocation') {
      if (!this.revocationLedger) {
        this.emit('revocation-rejected', { from: message.from, reason: 'revocation_ledger_unavailable' });
        return;
      }
      const result = this.revocationLedger.accept(value.revocation);
      if (result.accepted || result.reason === 'owner_sequence_conflict') {
        this.network.blockPeer(message.from, 'verified-owner-consent-revocation');
        this.refreshRoster();
      }
      this.emit(result.accepted ? 'revocation-accepted' : 'revocation-rejected', { from: message.from, result });
      return;
    }
    if (!TASK_ID.test(String(value.taskId || ''))) return;
    if (value.type === 'result') {
      const pending = this.pending.get(value.taskId);
      if (!pending || pending.peerNodeId !== message.from) return;
      clearTimeout(pending.timer);
      this.pending.delete(value.taskId);
      pending.resolve({
        taskId: value.taskId,
        status: value.status,
        result: value.result || null,
        remoteNodeId: message.from,
      });
      this.emit('task-result', { taskId: value.taskId, remoteNodeId: message.from, status: value.status });
      return;
    }
    if (value.type !== 'offer' || !value.task || typeof value.task !== 'object' ||
        Buffer.byteLength(JSON.stringify(value.task), 'utf8') > MAX_TASK_BYTES ||
        value.task.taskId !== value.taskId || typeof value.dataClass !== 'string') return;
    const authorization = this._authorize('task-worker', this.network.identity.nodeId, value.dataClass);
    if (!authorization.allowed) {
      await this.network.sendSecure(message.from, {
        protocol: PROTOCOL, type: 'result', taskId: value.taskId, status: 'denied',
        result: { reason: authorization.reason },
      });
      return;
    }
    const taskKey = message.from + ':' + value.taskId;
    const fingerprint = crypto.createHash('sha256')
      .update(JSON.stringify({ task: value.task, dataClass: value.dataClass }))
      .digest('hex');
    this._pruneExecutedTasks();
    let cached = this.executedTasks.get(taskKey);
    if (cached && cached.fingerprint !== fingerprint) {
      this.emit('task-id-conflict', { fromNodeId: message.from, taskId: value.taskId });
      await this.network.sendSecure(message.from, {
        protocol: PROTOCOL, type: 'result', taskId: value.taskId, status: 'failed',
        result: { code: 'remote_task_id_conflict', message: 'taskId was already used for a different task payload' },
      });
      return;
    }
    if (cached) this.emit('task-deduplicated', { fromNodeId: message.from, taskId: value.taskId, inFlight: Boolean(cached.promise) });
    if (!cached) {
      if (this.executedTasks.size >= MAX_EXECUTED_TASKS) {
        await this.network.sendSecure(message.from, {
          protocol: PROTOCOL, type: 'result', taskId: value.taskId, status: 'denied',
          result: { code: 'remote_task_capacity', message: 'remote task idempotency cache is at capacity' },
        });
        return;
      }
      cached = { fingerprint, expiresAt: Date.now() + EXECUTED_TASK_TTL_MS,
        promise: null, status: null, result: null };
      this.executedTasks.set(taskKey, cached);
      cached.promise = (async () => {
        let status = 'completed';
        let result;
        try {
          const output = await this.executeTask(value.task, {
            taskId: value.taskId, fromNodeId: message.from, dataClass: value.dataClass,
          });
          const encoded = JSON.stringify(output === undefined ? null : output);
          if (Buffer.byteLength(encoded, 'utf8') > MAX_TASK_BYTES) {
            throw Object.assign(new Error('remote task result exceeds 64 KiB'), { code: 'remote_result_too_large' });
          }
          result = JSON.parse(encoded);
        } catch (error) {
          status = 'failed';
          result = { code: error.code || 'remote_task_failed', message: String(error.message || error).slice(0, 512) };
        }
        cached.status = status;
        cached.result = result || null;
        cached.expiresAt = Date.now() + EXECUTED_TASK_TTL_MS;
        cached.promise = null;
        return { status: cached.status, result: cached.result };
      })();
    }
    const outcome = cached.promise ? await cached.promise : { status: cached.status, result: cached.result };
    await this.network.sendSecure(message.from, {
      protocol: PROTOCOL, type: 'result', taskId: value.taskId,
      status: outcome.status, result: outcome.result,
    });
    this.emit('task-executed', { taskId: value.taskId, fromNodeId: message.from, status: outcome.status });
  }

  async broadcastConsentRevocation(revocation) {
    if (!this.started) throw new Error('SwarmNodeBridge must be started before revocation propagation');
    if (!revocation || revocation.nodeId !== this.network.identity.nodeId ||
        !this.consentStore.listGrants().some((grant) =>
          grant.grantId === revocation.grantId && grant.revoked === true)) {
      throw new Error('only a locally applied owner revocation for this node can be propagated');
    }
    const peers = this.network.topology().filter((peer) => peer.secure);
    const results = await Promise.allSettled(peers.map((peer) =>
      this.network.sendSecure(peer.nodeId, {
        protocol: PROTOCOL, type: 'consent-revocation', revocation,
      })
    ));
    const sent = results.filter((result) => result.status === 'fulfilled').length;
    this.emit('revocation-broadcast', { revocationId: revocation.revocationId, sent, peers: peers.length });
    return { sent, failed: peers.length - sent };
  }

  health() {
    return {
      started: this.started,
      localNodeId: this.network.identity.nodeId,
      remoteMembers: [...this.remoteMembers].sort(),
      pendingTasks: this.pending.size,
      cachedRemoteTasks: this.executedTasks.size,
      maxCachedRemoteTasks: MAX_EXECUTED_TASKS,
      maxTaskBytes: MAX_TASK_BYTES,
    };
  }

  stop() {
    if (!this.started) return this.health();
    this.network.off('secure-peer-established', this._onPeer);
    this.network.off('peer-blocked', this._onPeerBlocked);
    this.network.off('secure-message', this._onMessage);
    for (const pending of this.pending.values()) {
      clearTimeout(pending.timer);
      pending.reject(new Error('SwarmNodeBridge stopped'));
    }
    this.pending.clear();
    this.started = false;
    return this.health();
  }
}

function createAgentFactoryTaskExecutor(agentFactory, options = {}) {
  if (!agentFactory || typeof agentFactory.invokeAgent !== 'function') {
    throw new TypeError('Agent Factory with invokeAgent is required');
  }
  const defaultAgentId = typeof options.defaultAgentId === 'string' ? options.defaultAgentId : null;
  return async (task, context = {}) => {
    const agentId = typeof task.agentId === 'string' ? task.agentId : defaultAgentId;
    if (!agentId) throw new TypeError('distributed task requires agentId or a default Agent Factory agent');
    const prompt = typeof task.prompt === 'string' && task.prompt.trim()
      ? task.prompt
      : typeof task.objective === 'string' && task.objective.trim()
        ? task.objective : JSON.stringify(task.payload || task);
    return agentFactory.invokeAgent(agentId, {
      taskId: context.taskId || task.taskId,
      prompt,
      ...(typeof task.sessionId === 'string' ? { sessionId: task.sessionId } : {}),
      ...(Array.isArray(task.requiredCapabilities) ? { requiredCapabilities: task.requiredCapabilities } : {}),
    });
  };
}

module.exports = { SwarmNodeBridge, createAgentFactoryTaskExecutor, SWARM_TASK_PROTOCOL: PROTOCOL };

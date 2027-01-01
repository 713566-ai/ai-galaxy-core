'use strict';

const crypto = require('node:crypto');
const { EventEmitter } = require('node:events');

const PROTOCOL = 'galaxy-swarm-task/1';
const MAX_TASK_BYTES = 65_536;
const TASK_ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;
const MAX_EXECUTED_TASKS = 2048;
const EXECUTED_TASK_TTL_MS = 10 * 60_000;
const REVOCATION_SYNC_PAGE_SIZE = 12;
const TASK_RETRY_INTERVAL_MS = 500;
const TASK_MAX_ATTEMPTS = 3;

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
    if (options.transportManager !== undefined &&
        (!options.transportManager || typeof options.transportManager.send !== 'function')) {
      throw new TypeError('transportManager must expose send(nodeId, data)');
    }
    this.transportManager = options.transportManager || null;
    this.swarm = options.swarmIntelligence;
    this.consentStore = options.consentStore;
    this.revocationLedger = options.revocationLedger || null;
    this.taskReceiptStore = options.taskReceiptStore || null;
    if (this.taskReceiptStore && (typeof this.taskReceiptStore.begin !== 'function' ||
        typeof this.taskReceiptStore.complete !== 'function' || typeof this.taskReceiptStore.fail !== 'function')) {
      throw new TypeError('taskReceiptStore must expose begin(), complete() and fail()');
    }
    this.executeTask = options.executeTask;
    this.taskTimeoutMs = Number.isInteger(options.taskTimeoutMs)
      ? Math.max(1000, Math.min(options.taskTimeoutMs, 120_000)) : 30_000;
    this.taskRetryIntervalMs = Number.isInteger(options.taskRetryIntervalMs)
      ? Math.max(50, Math.min(options.taskRetryIntervalMs, 5000)) : TASK_RETRY_INTERVAL_MS;
    this.taskMaxAttempts = Number.isInteger(options.taskMaxAttempts)
      ? Math.max(1, Math.min(options.taskMaxAttempts, 5)) : TASK_MAX_ATTEMPTS;
    this.pending = new Map();
    this.executedTasks = new Map();
    this.revocationSyncInFlight = new Set();
    this.revocationSyncTimers = new Map();
    this.revocationSyncTimeoutMs = Number.isInteger(options.revocationSyncTimeoutMs)
      ? Math.max(3000, Math.min(options.revocationSyncTimeoutMs, 60000)) : 15000;
    this.remoteMembers = new Set();
    this.knownRemoteMembers = new Set();
    this.started = false;
    this.transportReceiveAbort = null;
    this.transportReceivePromise = null;
    this._onPeer = (event) => {
      this.refreshRoster();
      if (event && typeof event.nodeId === 'string') {
        this.syncRevocations(event.nodeId).catch((error) => this.emit('bridge-error', error));
      }
    };
    this._onPeerBlocked = () => this.refreshRoster();
    this._onMessage = (message) => this._handleMessage(message).catch((error) => {
      this.emit('bridge-error', error);
    });
  }

  _sendSecure(peerNodeId, value) {
    if (this.transportManager) return this.transportManager.send(peerNodeId, value);
    return this.network.sendSecure(peerNodeId, value);
  }

  async _runTransportReceiveLoop(signal) {
    while (this.started && !signal.aborted) {
      const item = await this.transportManager.receive({ timeoutMs: 1000, signal });
      if (signal.aborted || !this.started) break;
      if (!item || !item.message) {
        if (!this.transportManager.selectTransports().length) {
          await new Promise((resolve) => setTimeout(resolve, 100));
        }
        continue;
      }
      try {
        await this._handleMessage(item.message);
      } catch (error) {
        this.emit('bridge-error', error);
      }
    }
  }

  start() {
    if (this.started) return this.health();
    this.network.on('secure-peer-established', this._onPeer);
    this.network.on('peer-blocked', this._onPeerBlocked);
    if (this.transportManager) {
      this.transportReceiveAbort = new AbortController();
      this.transportReceivePromise = this._runTransportReceiveLoop(this.transportReceiveAbort.signal)
        .catch((error) => this.emit('bridge-error', error));
    } else {
      this.network.on('secure-message', this._onMessage);
    }
    this.started = true;
    this.refreshRoster();
    for (const peer of this.network.topology().filter((item) => item.secure)) {
      this.syncRevocations(peer.nodeId).catch((error) => this.emit('bridge-error', error));
    }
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

  _touchRevocationSync(peerNodeId) {
    const previous = this.revocationSyncTimers.get(peerNodeId);
    if (previous) clearTimeout(previous);
    const timer = setTimeout(() => {
      this.revocationSyncTimers.delete(peerNodeId);
      this.revocationSyncInFlight.delete(peerNodeId);
      this.emit('revocation-sync-timeout', { peerNodeId });
    }, this.revocationSyncTimeoutMs);
    if (typeof timer.unref === 'function') timer.unref();
    this.revocationSyncTimers.set(peerNodeId, timer);
    this.revocationSyncInFlight.add(peerNodeId);
  }

  _completeRevocationSync(peerNodeId) {
    const timer = this.revocationSyncTimers.get(peerNodeId);
    if (timer) clearTimeout(timer);
    this.revocationSyncTimers.delete(peerNodeId);
    this.revocationSyncInFlight.delete(peerNodeId);
  }

  async syncRevocations(peerNodeId) {
    if (!this.started) throw new Error('SwarmNodeBridge must be started before revocation synchronization');
    if (!this.revocationLedger) return { sent: false, reason: 'revocation_ledger_unavailable' };
    if (typeof peerNodeId !== 'string' || !this.network.secureChannels.get(peerNodeId) ||
        (this.network.secureChannels.get(peerNodeId).state !== 'established' ||
        !this.network.secureChannels.get(peerNodeId).localHelloAcknowledged)) {
      return { sent: false, reason: 'secure_peer_unavailable' };
    }
    if (this.revocationSyncInFlight.has(peerNodeId)) {
      return { sent: false, reason: 'already_in_progress' };
    }
    this._touchRevocationSync(peerNodeId);
    try {
      await this._sendSecure(peerNodeId, {
        protocol: PROTOCOL, type: 'consent-sync-request', cursor: 0,
      });
    } catch (error) {
      this._completeRevocationSync(peerNodeId);
      throw error;
    }
    this.emit('revocation-sync-started', { peerNodeId });
    return { sent: true, peerNodeId };
  }

  async _sendRevocationSyncPage(peerNodeId, cursor) {
    if (!this.revocationLedger || !Number.isSafeInteger(cursor) || cursor < 0) return;
    const page = this.revocationLedger.exportSyncPage(cursor, REVOCATION_SYNC_PAGE_SIZE);
    await this._sendSecure(peerNodeId, {
      protocol: PROTOCOL, type: 'consent-sync-page', ...page,
    });
  }

  async _gossipRevocationState(excludedPeerId) {
    if (!this.revocationLedger) return;
    const peers = this.network.topology().filter((peer) =>
      peer.secure && peer.nodeId !== excludedPeerId);
    await Promise.allSettled(peers.map((peer) => this._sendRevocationSyncPage(peer.nodeId, 0)));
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

  _scheduleTaskRetry(taskId, pending) {
    if (this.pending.get(taskId) !== pending || pending.attempts >= this.taskMaxAttempts) return;
    if (pending.retryTimer) clearTimeout(pending.retryTimer);
    pending.retryTimer = setTimeout(() => {
      pending.retryTimer = null;
      this._sendTaskAttempt(taskId).catch((error) => this.emit('bridge-error', error));
    }, this.taskRetryIntervalMs);
    if (typeof pending.retryTimer.unref === 'function') pending.retryTimer.unref();
  }

  async _sendTaskAttempt(taskId) {
    const pending = this.pending.get(taskId);
    if (!pending) return;
    pending.attempts += 1;
    const attempt = pending.attempts;
    try {
      await this._sendSecure(pending.peerNodeId, {
        protocol: PROTOCOL, type: 'offer', taskId,
        fingerprint: pending.fingerprint,
        dataClass: pending.dataClass, task: pending.task,
      });
      this.emit(attempt === 1 ? 'task-attempt' : 'task-retry', {
        taskId, peerNodeId: pending.peerNodeId, attempt,
      });
    } catch (error) {
      this.emit('task-send-error', { taskId, peerNodeId: pending.peerNodeId, attempt,
        code: error.code || 'send_failed', message: String(error.message || error).slice(0, 256) });
      if (error.code === 'galaxy_net.peer_revoked') {
        clearTimeout(pending.timer);
        this.pending.delete(taskId);
        pending.reject(error);
        return;
      }
    }
    if (this.pending.get(taskId) === pending) this._scheduleTaskRetry(taskId, pending);
  }

  async dispatchTask(task, options = {}) {
    if (!this.started) throw new Error('SwarmNodeBridge must be started before task distribution');
    if (!task || typeof task !== 'object' || Array.isArray(task) ||
        typeof task.taskId !== 'string' || !TASK_ID.test(task.taskId)) {
      throw new TypeError('dispatchTask requires a task with a valid taskId');
    }
    if (typeof this.swarm.composeTeam !== 'function' || typeof this.swarm.listMembers !== 'function') {
      throw new TypeError('canonical SwarmIntelligence must expose composeTeam() and listMembers()');
    }
    const objective = typeof options.objective === 'string' && options.objective.trim()
      ? options.objective
      : (typeof task.objective === 'string' && task.objective.trim()
        ? task.objective : (typeof task.prompt === 'string' && task.prompt.trim()
          ? task.prompt : String(task.kind || 'Distributed Agent Factory task')));
    const requiredCapabilities = options.requiredCapabilities !== undefined
      ? options.requiredCapabilities
      : (Array.isArray(task.requiredCapabilities) ? task.requiredCapabilities : []);
    const requiredRoles = options.requiredRoles !== undefined
      ? options.requiredRoles
      : (Array.isArray(task.requiredRoles) ? task.requiredRoles : ['worker']);
    const team = this.swarm.composeTeam({
      taskId: task.taskId,
      objective,
      requiredCapabilities,
      requiredRoles,
      maxMembers: Number.isInteger(options.maxMembers) ? options.maxMembers : 8,
    });
    const roster = new Map(this.swarm.listMembers().map((member) => [member.id, member]));
    const candidates = team.assignments.filter((assignment) => {
      if (typeof assignment.agentId !== 'string' || !assignment.agentId.startsWith('node:')) return false;
      const nodeId = assignment.agentId.slice('node:'.length);
      const member = roster.get(assignment.agentId);
      const channel = this.network.secureChannels.get(nodeId);
      return this.remoteMembers.has(assignment.agentId) && member &&
        member.trust === 'authenticated' && channel && channel.state === 'established' && channel.localHelloAcknowledged &&
        !(this.revocationLedger &&
          (this.revocationLedger.isRevoked(nodeId) || this.revocationLedger.isConflicted(nodeId)));
    });
    if (!team.complete || !candidates.length) {
      throw Object.assign(new Error('Swarm found no consent-eligible authenticated remote worker for this task'), {
        code: 'galaxy_net.no_remote_worker',
        unmet: team.unmet,
      });
    }
    let lastPreflightError = null;
    for (const assignment of candidates) {
      const nodeId = assignment.agentId.slice('node:'.length);
      try {
        const result = await this.offerTask(nodeId, task, options);
        return { ...result, selectedNodeId: nodeId, team };
      } catch (error) {
        if (error.code === 'galaxy_net.task_dispatch_denied' ||
            error.code === 'galaxy_net.remote_node_revoked') {
          lastPreflightError = error;
          continue;
        }
        // Once a datagram may have been delivered, execution is uncertain.
        // Never fail over to another worker and risk duplicate side effects.
        throw error;
      }
    }
    throw lastPreflightError || Object.assign(
      new Error('all Swarm-selected remote workers failed local consent preflight'),
      { code: 'galaxy_net.no_remote_worker' }
    );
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
    if (!channel || channel.state !== 'established' || !channel.localHelloAcknowledged ||
        !this.network.directory.get(peerNodeId)) {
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
      const pending = this.pending.get(taskId);
      if (!pending) return;
      if (pending.retryTimer) clearTimeout(pending.retryTimer);
      this.pending.delete(taskId);
      rejectPending(new Error('remote task result timed out after ' + pending.attempts + ' delivery attempts'));
    }, this.taskTimeoutMs);
    if (typeof timer.unref === 'function') timer.unref();
    const normalizedTask = JSON.parse(encoded);
    const fingerprint = crypto.createHash('sha256')
      .update(JSON.stringify({ task: normalizedTask, dataClass }))
      .digest('hex');
    this.pending.set(taskId, {
      peerNodeId, resolve: resolvePending, reject: rejectPending, timer,
      retryTimer: null, attempts: 0, dataClass, task: normalizedTask, fingerprint,
    });
    this._sendTaskAttempt(taskId).catch((error) => this.emit('bridge-error', error));
    return promise;
  }

  async _handleMessage(message) {
    if (!message || typeof message.from !== 'string' || !message.value ||
        message.value.protocol !== PROTOCOL) return;
    const value = message.value;
    if (value.type === 'consent-sync-request') {
      if (!this.revocationLedger || !Number.isSafeInteger(value.cursor) || value.cursor < 0) return;
      await this._sendRevocationSyncPage(message.from, value.cursor);
      return;
    }
    if (value.type === 'consent-sync-page') {
      if (!this.revocationLedger || !Number.isSafeInteger(value.cursor) ||
          !Number.isSafeInteger(value.nextCursor) || value.cursor < 0 ||
          value.nextCursor < value.cursor || !Array.isArray(value.records) ||
          value.records.length > REVOCATION_SYNC_PAGE_SIZE ||
          typeof value.done !== 'boolean') return;
      let changed = false;
      for (const record of value.records) {
        if (!record || !['revocation', 'conflict'].includes(record.type) ||
            !record.revocation || typeof record.revocation !== 'object') continue;
        const subject = record.revocation.nodeId;
        const wasConflicted = typeof subject === 'string' && this.revocationLedger.isConflicted(subject);
        const result = this.revocationLedger.accept(record.revocation);
        if ((result.accepted && !result.duplicate) ||
            (result.reason === 'owner_sequence_conflict' && !wasConflicted)) changed = true;
        if (result.accepted || result.reason === 'owner_sequence_conflict') {
          if (typeof subject === 'string') this.network.blockPeer(subject, 'verified-owner-consent-revocation-sync');
        } else if (result.reason !== 'stale_owner_sequence') {
          this.emit('revocation-sync-record-rejected', { from: message.from, result });
        }
      }
      this.refreshRoster();
      if (changed) await this._gossipRevocationState(message.from);
      if (!value.done && value.nextCursor > value.cursor) {
        this._touchRevocationSync(message.from);
        await this._sendSecure(message.from, {
          protocol: PROTOCOL, type: 'consent-sync-request', cursor: value.nextCursor,
        });
      } else if (value.done) {
        this._completeRevocationSync(message.from);
        this.emit('revocation-sync-complete', { peerNodeId: message.from, cursor: value.nextCursor });
      }
      return;
    }
    if (value.type === 'consent-revocation') {
      if (!this.revocationLedger) {
        this.emit('revocation-rejected', { from: message.from, reason: 'revocation_ledger_unavailable' });
        return;
      }
      const subject = value.revocation && value.revocation.nodeId;
      const wasConflicted = typeof subject === 'string' && this.revocationLedger.isConflicted(subject);
      const result = this.revocationLedger.accept(value.revocation);
      if (result.accepted || result.reason === 'owner_sequence_conflict') {
        if (typeof subject === 'string') this.network.blockPeer(subject, 'verified-owner-consent-revocation');
        this.refreshRoster();
        if ((result.accepted && !result.duplicate) ||
            (result.reason === 'owner_sequence_conflict' && !wasConflicted)) {
          await this._gossipRevocationState(message.from);
        }
      }
      this.emit(result.accepted ? 'revocation-accepted' : 'revocation-rejected', { from: message.from, result });
      return;
    }
    if (!TASK_ID.test(String(value.taskId || ''))) return;
    if (value.type === 'result') {
      const pending = this.pending.get(value.taskId);
      if (!pending || pending.peerNodeId !== message.from) return;
      if (value.fingerprint !== pending.fingerprint) {
        this.emit('task-result-rejected', {
          taskId: value.taskId, remoteNodeId: message.from, reason: 'fingerprint_mismatch',
        });
        return;
      }
      clearTimeout(pending.timer);
      if (pending.retryTimer) clearTimeout(pending.retryTimer);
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
    const fingerprint = crypto.createHash('sha256')
      .update(JSON.stringify({ task: value.task, dataClass: value.dataClass }))
      .digest('hex');
    if (value.fingerprint !== fingerprint) {
      this.emit('task-offer-rejected', {
        fromNodeId: message.from, taskId: value.taskId, reason: 'fingerprint_mismatch',
      });
      return;
    }
    const authorization = this._authorize('task-worker', this.network.identity.nodeId, value.dataClass);
    if (!authorization.allowed) {
      await this._sendSecure(message.from, {
        protocol: PROTOCOL, type: 'result', taskId: value.taskId, fingerprint, status: 'denied',
        result: { reason: authorization.reason },
      });
      return;
    }
    const taskKey = message.from + ':' + value.taskId;
    this._pruneExecutedTasks();
    let cached = this.executedTasks.get(taskKey);
    if (cached && cached.fingerprint !== fingerprint) {
      this.emit('task-id-conflict', { fromNodeId: message.from, taskId: value.taskId });
      await this._sendSecure(message.from, {
        protocol: PROTOCOL, type: 'result', taskId: value.taskId, fingerprint, status: 'failed',
        result: { code: 'remote_task_id_conflict', message: 'taskId was already used for a different task payload' },
      });
      return;
    }
    if (cached) this.emit('task-deduplicated', { fromNodeId: message.from, taskId: value.taskId, inFlight: Boolean(cached.promise) });
    if (!cached) {
      if (this.executedTasks.size >= MAX_EXECUTED_TASKS) {
        await this._sendSecure(message.from, {
          protocol: PROTOCOL, type: 'result', taskId: value.taskId, fingerprint, status: 'denied',
          result: { code: 'remote_task_capacity', message: 'remote task idempotency cache is at capacity' },
        });
        return;
      }
      if (this.taskReceiptStore) {
        let admission;
        try {
          admission = this.taskReceiptStore.begin({
            senderNodeId: message.from, taskId: value.taskId, fingerprint,
          });
        } catch (error) {
          await this._sendSecure(message.from, {
            protocol: PROTOCOL, type: 'result', taskId: value.taskId, fingerprint, status: 'denied',
            result: { code: error.code || 'task_receipt_unavailable',
              message: String(error.message || error).slice(0, 512) },
          });
          return;
        }
        if (admission.conflict) {
          this.emit('task-id-conflict', { fromNodeId: message.from, taskId: value.taskId });
          await this._sendSecure(message.from, {
            protocol: PROTOCOL, type: 'result', taskId: value.taskId, fingerprint, status: 'failed',
            result: { code: 'remote_task_id_conflict',
              message: 'taskId was already used for a different task payload' },
          });
          return;
        }
        if (!admission.accepted) {
          const receipt = admission.receipt;
          const interrupted = receipt.status === 'interrupted' || receipt.status === 'running';
          cached = {
            fingerprint,
            expiresAt: Date.now() + EXECUTED_TASK_TTL_MS,
            promise: null,
            status: interrupted ? 'failed' : receipt.status,
            result: interrupted
              ? { code: 'remote_task_interrupted',
                  message: 'prior execution did not durably commit a result; automatic re-execution is denied' }
              : receipt.result,
          };
          this.executedTasks.set(taskKey, cached);
        }
      }
      if (!cached) {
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
            if (this.taskReceiptStore) {
              this.taskReceiptStore.complete(message.from, value.taskId, fingerprint, result);
            }
          } catch (error) {
            status = 'failed';
            result = { code: error.code || 'remote_task_failed',
              message: String(error.message || error).slice(0, 512) };
            if (this.taskReceiptStore) {
              try { this.taskReceiptStore.fail(message.from, value.taskId, fingerprint, result); }
              catch (persistError) {
                result = { code: 'task_receipt_persist_failed',
                  message: String(persistError.message || persistError).slice(0, 512) };
              }
            }
          }
          cached.status = status;
          cached.result = result || null;
          cached.expiresAt = Date.now() + EXECUTED_TASK_TTL_MS;
          cached.promise = null;
          return { status: cached.status, result: cached.result };
        })();
      }
    }
    const outcome = cached.promise ? await cached.promise : { status: cached.status, result: cached.result };
    await this._sendSecure(message.from, {
      protocol: PROTOCOL, type: 'result', taskId: value.taskId, fingerprint,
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
    if (!this.revocationLedger) {
      throw new Error('a persistent owner-verifying revocation ledger is required for reliable propagation');
    }
    const retained = this.revocationLedger.accept(revocation);
    if (!retained.accepted) {
      throw new Error('owner revocation could not be retained locally: ' + retained.reason);
    }
    const peers = this.network.topology().filter((peer) => peer.secure);
    const results = await Promise.allSettled(peers.map((peer) =>
      this._sendSecure(peer.nodeId, {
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
      taskRetryIntervalMs: this.taskRetryIntervalMs,
      taskMaxAttempts: this.taskMaxAttempts,
      cachedRemoteTasks: this.executedTasks.size,
      maxCachedRemoteTasks: MAX_EXECUTED_TASKS,
      taskReceipts: this.taskReceiptStore ? this.taskReceiptStore.health() : null,
      maxTaskBytes: MAX_TASK_BYTES,
      revocationSyncPageSize: REVOCATION_SYNC_PAGE_SIZE,
      revocationLedger: this.revocationLedger ? this.revocationLedger.health() : null,
      transportManager: this.transportManager ? this.transportManager.health() : null,
    };
  }

  stop() {
    if (!this.started) return this.health();
    this.network.off('secure-peer-established', this._onPeer);
    this.network.off('peer-blocked', this._onPeerBlocked);
    if (this.transportReceiveAbort) this.transportReceiveAbort.abort();
    this.transportReceiveAbort = null;
    this.transportReceivePromise = null;
    if (!this.transportManager) this.network.off('secure-message', this._onMessage);
    for (const pending of this.pending.values()) {
      clearTimeout(pending.timer);
      if (pending.retryTimer) clearTimeout(pending.retryTimer);
      pending.reject(new Error('SwarmNodeBridge stopped'));
    }
    this.pending.clear();
    for (const timer of this.revocationSyncTimers.values()) clearTimeout(timer);
    this.revocationSyncTimers.clear();
    this.revocationSyncInFlight.clear();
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

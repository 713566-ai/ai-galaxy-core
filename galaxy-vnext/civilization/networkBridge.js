'use strict';

const PROTOCOL = 'galaxy-civilization/1';
const MAX_CIVILIZATIONS = 128;
const MAX_AGENTS = 512;

function createCivilizationNetworkBridge(options = {}) {
  // Resolve the concrete GAL-NET implementation lazily. This bridge accepts
  // only the real GalaxyNetwork class; it deliberately has no mock transport.
  let GalaxyNetwork;
  try {
    ({ GalaxyNetwork } = require('../network'));
  } catch (error) {
    throw Object.assign(new Error(
      'the actual Galaxy Network runtime dependency could not be loaded from galaxy-vnext/network',
    ), { code: 'civ_network.runtime_missing', cause: error });
  }
  const network = options.network;
  if (!(network instanceof GalaxyNetwork)) {
    throw new TypeError('network must be an instance of the real GalaxyNetwork runtime');
  }
  if (typeof network.sendSecure !== 'function' ||
      typeof network.on !== 'function' || typeof network.off !== 'function' ||
      !network.directory || typeof network.directory.list !== 'function' ||
      typeof network.health !== 'function') {
    throw new TypeError('GalaxyNetwork runtime does not expose the required secure peer APIs');
  }
  if (!network.identityLifecycle || typeof network.identityLifecycle.resolve !== 'function') {
    throw Object.assign(new Error('owner-authorized NodeIdentityLifecycle is required for civilization network integration'), {
      code: 'civ_network.identity_lifecycle_required',
    });
  }
  function assertIdentityActive() {
    const identityStatus = network.identityLifecycle.resolve(network.identity.nodeId);
    if (!identityStatus || identityStatus.status !== 'active') {
      throw Object.assign(new Error('local Galaxy Network identity is not owner-authorized and active'), {
        code: 'civ_network.identity_not_active',
      });
    }
    return identityStatus;
  }
  const eventBus = options.eventBus || null;
  if (eventBus && typeof eventBus.subscribe !== 'function') {
    throw new TypeError('eventBus must expose subscribe(listener)');
  }
  const civilizationProvider = typeof options.civilizationProvider === 'function'
    ? options.civilizationProvider : () => [];
  const agentProvider = typeof options.agentProvider === 'function'
    ? options.agentProvider : () => [];
  const remotePresence = new Map();
  const remoteSequences = new Map();
  // A suspect/blocked peer remains quarantined until a fresh authenticated channel.
  const quarantinedPeers = new Set();
  const listeners = new Set();
  let outboundSequence = 0;
  let started = false;
  let unsubscribeKernelEvents = null;
  let refreshPromise = null;
  let refreshRequested = false;
  let lastError = null;

  function boundedPresence() {
    const civilizations = civilizationProvider();
    if (!Array.isArray(civilizations)) throw new TypeError('civilizationProvider must return an array');
    return civilizations.slice(0, MAX_CIVILIZATIONS).map((item) => ({
      civilizationId: String(item.civilizationId || '').slice(0, 128),
      name: String(item.name || '').slice(0, 160),
      agentCount: Number.isSafeInteger(item.agentCount) ? Math.max(0, item.agentCount) : 0,
    })).filter(item => item.civilizationId);
  }

  function localPresence(extraAgent = null) {
    const agents = agentProvider();
    if (!Array.isArray(agents)) throw new TypeError('agentProvider must return an array');
    const uniqueAgents = new Map();
    for (const item of agents.concat(extraAgent ? [extraAgent] : [])) {
      if (!item || typeof item.agentId !== 'string' ||
          typeof item.civilizationId !== 'string') continue;
      uniqueAgents.set(item.agentId, item);
    }
    return {
      civilizations: boundedPresence(),
      agents: [...uniqueAgents.values()].slice(0, MAX_AGENTS).map(item => ({
        agentId: item.agentId.slice(0, 128),
        civilizationId: item.civilizationId.slice(0, 128),
        role: typeof item.role === 'string' ? item.role.slice(0, 64) : '',
        capabilities: Array.isArray(item.capabilities)
          ? item.capabilities.filter(x => typeof x === 'string').slice(0, 32) : [],
      })).filter(item => item.agentId && item.civilizationId),
    };
  }

  async function sendToPeer(nodeId, type, data) {
    if (!started) throw new Error('civilization network bridge is not started');
    assertIdentityActive();
    if (network.state !== 'started') throw new Error('Galaxy Network runtime is not started');
    return network.sendSecure(nodeId, {
      protocol: PROTOCOL,
      type,
      senderNodeId: network.identity.nodeId,
      sentAt: Date.now(),
      sequence: ++outboundSequence,
      data,
    });
  }

  async function publishPresence(nodeId) {
    return sendToPeer(nodeId, 'civilization_presence', localPresence());
  }

  function onSecurePeerEstablished(event) {
    if (!event || typeof event.nodeId !== 'string') return;
    // EventEmitter notifications are not themselves proof of a live channel.
    // In particular, a delayed/replayed event after path suspicion must not
    // clear quarantine while the transport still considers the channel suspect.
    const channel = network.secureChannels && network.secureChannels.get(event.nodeId);
    const peer = network.directory.list().find(item => item.nodeId === event.nodeId);
    const channelHealth = channel && typeof channel.health === 'function' ? channel.health() : null;
    if (!peer || !channel || channel.state !== 'established' ||
        !channelHealth || event.sessionId !== channelHealth.sessionId) return;
    // A newly authenticated channel is a new replay domain. Discard the old
    // peer sequence and presence before publishing into the fresh session.
    remoteSequences.delete(event.nodeId);
    remotePresence.delete(event.nodeId);
    quarantinedPeers.delete(event.nodeId);
    publishPresence(event.nodeId).catch((error) => {
      lastError = { code: error.code || 'civ_network.publish_failed', message: error.message };
    });
  }

  function onPeerUnavailable(event) {
    if (!event || typeof event.nodeId !== 'string') return;
    remotePresence.delete(event.nodeId);
    remoteSequences.delete(event.nodeId);
    quarantinedPeers.add(event.nodeId);
  }

  async function publishAllPeers() {
    if (!started) throw new Error('civilization network bridge is not started');
    assertIdentityActive();
    const peers = network.directory.list().filter(peer => peer.nodeId !== network.identity.nodeId);
    const results = await Promise.allSettled(peers.map(peer => publishPresence(peer.nodeId)));
    return {
      peers: peers.length,
      sent: results.filter(result => result.status === 'fulfilled').length,
      failed: results.filter(result => result.status === 'rejected').length,
    };
  }

  function requestPresenceRefresh() {
    if (!started) return;
    refreshRequested = true;
    if (refreshPromise) return;
    refreshPromise = (async () => {
      while (refreshRequested && started) {
        refreshRequested = false;
        const report = await publishAllPeers();
        lastError = report.failed > 0
          ? { code: 'civ_network.partial_refresh', message: `presence refresh failed for ${report.failed} of ${report.peers} peers` }
          : null;
      }
    })().catch(error => {
      lastError = { code: error.code || 'civ_network.refresh_failed', message: error.message };
    }).finally(() => {
      refreshPromise = null;
      if (refreshRequested && started) requestPresenceRefresh();
    });
  }

  function onKernelEvent(event) {
    if (!event || ![
      'agent.spawned', 'agent.lifecycle_transition', 'agent.deleted',
      'civilization.created', 'empire.created',
    ].includes(event.type)) return;
    requestPresenceRefresh();
  }

  function pruneRemotePresence() {
    // Presence is valid only while a channel is established, but quarantine
    // must outlive a transient channel loss. Drop it only when discovery has
    // actually forgotten the peer; otherwise a recovering path could bypass
    // quarantine simply by making prune run while the channel is suspect.
    const directoryPeerIds = new Set(network.directory.list().map(peer => peer.nodeId));
    const trackedPeerIds = new Set([
      ...remotePresence.keys(), ...remoteSequences.keys(), ...quarantinedPeers,
    ]);
    for (const nodeId of trackedPeerIds) {
      if (!directoryPeerIds.has(nodeId)) {
        remotePresence.delete(nodeId);
        remoteSequences.delete(nodeId);
        quarantinedPeers.delete(nodeId);
      } else {
        const channel = network.secureChannels && network.secureChannels.get(nodeId);
        if (!channel || channel.state !== 'established') {
          remotePresence.delete(nodeId);
          remoteSequences.delete(nodeId);
        }
      }
    }
  }

  function onSecureMessage(message) {
    pruneRemotePresence();
    try { assertIdentityActive(); }
    catch (error) {
      lastError = { code: error.code || 'civ_network.identity_not_active', message: error.message };
      return;
    }
    if (!message || typeof message.from !== 'string' || !message.value ||
        message.value.protocol !== PROTOCOL || message.value.type !== 'civilization_presence' ||
        message.value.senderNodeId !== message.from ||
        !Number.isSafeInteger(message.value.sequence) || message.value.sequence < 1 ||
        !Number.isSafeInteger(message.value.sentAt) ||
        Math.abs(Date.now() - message.value.sentAt) > 5 * 60 * 1000 ||
        !message.value.data ||
        !Array.isArray(message.value.data.civilizations) ||
        !Array.isArray(message.value.data.agents)) return;
    const peer = network.directory.list().find(item => item.nodeId === message.from);
    const channel = network.secureChannels && network.secureChannels.get(message.from);
    if (!peer || !channel || channel.state !== 'established' || quarantinedPeers.has(message.from)) return;
    const previousSequence = remoteSequences.get(message.from) || 0;
    if (message.value.sequence <= previousSequence) return;
    const civilizations = message.value.data.civilizations.slice(0, MAX_CIVILIZATIONS)
      .filter(item => item && typeof item.civilizationId === 'string')
      .map(item => ({
        civilizationId: item.civilizationId.slice(0, 128),
        name: typeof item.name === 'string' ? item.name.slice(0, 160) : '',
        agentCount: Number.isSafeInteger(item.agentCount) ? Math.max(0, item.agentCount) : 0,
      }));
    const agents = message.value.data.agents.slice(0, MAX_AGENTS)
      .filter(item => item && typeof item.agentId === 'string' &&
        typeof item.civilizationId === 'string')
      .map(item => ({
        agentId: item.agentId.slice(0, 128),
        civilizationId: item.civilizationId.slice(0, 128),
        role: typeof item.role === 'string' ? item.role.slice(0, 64) : '',
        capabilities: Array.isArray(item.capabilities)
          ? item.capabilities.filter(x => typeof x === 'string').slice(0, 32) : [],
      }));
    for (const item of civilizations) Object.freeze(item);
    for (const item of agents) {
      Object.freeze(item.capabilities);
      Object.freeze(item);
    }
    const record = Object.freeze({
      nodeId: message.from,
      receivedAt: Date.now(),
      civilizations: Object.freeze(civilizations),
      agents: Object.freeze(agents),
    });
    remoteSequences.set(message.from, message.value.sequence);
    remotePresence.set(message.from, record);
    for (const listener of listeners) {
      try { listener(record); } catch (_) {}
    }
  }

  return Object.freeze({
    start() {
      if (started) return health();
      assertIdentityActive();
      if (network.state !== 'started') {
        throw Object.assign(new Error('start the actual GalaxyNetwork runtime before its civilization bridge'), {
          code: 'civ_network.transport_not_started',
        });
      }
      network.on('secure-peer-established', onSecurePeerEstablished);
      network.on('secure-message', onSecureMessage);
      network.on('peer-blocked', onPeerUnavailable);
      network.on('peer-path-suspect', onPeerUnavailable);
      started = true;
      if (eventBus) unsubscribeKernelEvents = eventBus.subscribe(onKernelEvent);
      for (const peer of network.directory.list()) {
        if (peer.nodeId === network.identity.nodeId) continue;
        publishPresence(peer.nodeId).catch(error => {
          lastError = { code: error.code || 'civ_network.publish_failed', message: error.message };
        });
      }
      return health();
    },
    async publishAll() { return publishAllPeers(); },
    async publishAgent(agent) {
      if (!started) throw new Error('civilization network bridge is not started');
      assertIdentityActive();
      if (!agent || typeof agent.agentId !== 'string' ||
          typeof agent.civilizationId !== 'string') throw new TypeError('agent identity is required');
      const data = localPresence(agent);
      const peers = network.directory.list().filter(peer => peer.nodeId !== network.identity.nodeId);
      const results = await Promise.allSettled(
        peers.map(peer => sendToPeer(peer.nodeId, 'civilization_presence', data))
      );
      return {
        peers: peers.length,
        sent: results.filter(result => result.status === 'fulfilled').length,
        failed: results.filter(result => result.status === 'rejected').length,
      };
    },
    getLocalPresence() {
      assertIdentityActive();
      return { nodeId: network.identity.nodeId, ...localPresence() };
    },
    subscribe(listener) {
      if (typeof listener !== 'function') throw new TypeError('listener must be a function');
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    getPeerPresence(nodeId) {
      pruneRemotePresence();
      return remotePresence.get(nodeId) || null;
    },
    health,
    stop() {
      if (!started) return health();
      network.off('secure-peer-established', onSecurePeerEstablished);
      network.off('secure-message', onSecureMessage);
      network.off('peer-blocked', onPeerUnavailable);
      network.off('peer-path-suspect', onPeerUnavailable);
      if (unsubscribeKernelEvents) {
        try { unsubscribeKernelEvents(); } catch (_) {}
        unsubscribeKernelEvents = null;
      }
      started = false;
      return health();
    },
  });

  function health() {
    pruneRemotePresence();
    let identityStatus = null;
    try { identityStatus = assertIdentityActive().status; }
    catch (error) { identityStatus = error.code || 'inactive'; }
    return {
      ok: started && network.state === 'started' && identityStatus === 'active',
      started,
      identityStatus,
      transport: network.health(),
      peerPresenceCount: remotePresence.size,
      quarantinedPeerCount: quarantinedPeers.size,
      lastError,
    };
  }
}

module.exports = { createCivilizationNetworkBridge, CIVILIZATION_NETWORK_PROTOCOL: PROTOCOL };

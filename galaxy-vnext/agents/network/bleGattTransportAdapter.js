'use strict';

const { TransportAbstraction } = require('./transportAbstraction');
const { BleFragmentReassembler, encodeMessage } = require('./bleFrameCodec');

function validBytes(value) {
  return Buffer.isBuffer(value) || value instanceof Uint8Array;
}

class BleGattTransportAdapter extends TransportAbstraction {
  constructor(options = {}) {
    const plugin = options.plugin;
    const secureChannelProvider = options.secureChannelProvider;
    if (!plugin || typeof plugin.capabilities !== 'function' ||
        typeof plugin.addListener !== 'function' ||
        typeof plugin.startBleDiscovery !== 'function' ||
        typeof plugin.sendGattFrame !== 'function') {
      throw new TypeError('a compatible GalaxyRadio GATT plugin is required');
    }
    if (!secureChannelProvider ||
        typeof secureChannelProvider.encryptForNode !== 'function' ||
        typeof secureChannelProvider.decryptFromAddress !== 'function' ||
        typeof secureChannelProvider.isPeerAuthenticated !== 'function') {
      throw new TypeError('an authenticated GAL-NET secure-channel provider is required');
    }
    super({
      id: options.id || 'galaxy-net-ble-gatt',
      kind: 'bluetooth-le-gatt',
      cost: Number.isFinite(options.cost) ? options.cost : 2,
      speed: Number.isFinite(options.speed) ? options.speed : 2,
      reliability: Number.isFinite(options.reliability) ? options.reliability : 0.65,
    });
    this.plugin = plugin;
    this.secureChannelProvider = secureChannelProvider;
    this.identityBindingVerified = secureChannelProvider.identityBindingVerified === true;
    this.maxQueue = Number.isInteger(options.maxQueue)
      ? Math.max(1, Math.min(options.maxQueue, 4096)) : 256;
    this.reassembler = new BleFragmentReassembler({
      maxConcurrentMessages: options.maxConcurrentMessages,
      maxBufferedBytes: options.maxBufferedBytes,
      ttlMs: options.reassemblyTtlMs,
      clock: options.clock,
    });
    this.queue = [];
    this.waiters = [];
    this.listenerHandles = [];
    this.closed = false;
    this.droppedMessages = 0;
    this.rejectedMessages = 0;
    this.nativeCapabilities = null;
    this.onFrame = (event) => { this._acceptFrame(event).catch(() => { this.rejectedMessages += 1; }); };
    this.onDisconnect = (event) => this._dropPeerState(event && event.address);
    this.ready = this._initialize();
  }

  async _initialize() {
    const capabilities = await this.plugin.capabilities();
    this.nativeCapabilities = capabilities && typeof capabilities === 'object' ? capabilities : {};
    if (this.closed) return this.capabilities();
    const frameListener = await this.plugin.addListener('gattFrameReceived', this.onFrame);
    this.listenerHandles.push(frameListener);
    const disconnectListener = await this.plugin.addListener('gattPeerDisconnected', this.onDisconnect);
    this.listenerHandles.push(disconnectListener);
    return this.capabilities();
  }

  async refreshCapabilities() {
    if (this.closed) return this.capabilities();
    await this.ready;
    const capabilities = await this.plugin.capabilities();
    this.nativeCapabilities = capabilities && typeof capabilities === 'object' ? capabilities : {};
    return this.capabilities();
  }

  capabilities() {
    const nativeAvailable = Boolean(this.nativeCapabilities &&
      this.nativeCapabilities.bleGattAvailable === true);
    return {
      id: this.id,
      kind: this.kind,
      available: !this.closed && nativeAvailable && this.identityBindingVerified,
      cost: this.metrics.cost,
      speed: this.metrics.speed,
      reliability: this.metrics.reliability,
      secure: this.identityBindingVerified,
      identityBound: this.identityBindingVerified,
      gattAvailable: nativeAvailable,
      connectedPeers: this.nativeCapabilities &&
        Number.isInteger(this.nativeCapabilities.gattConnectedPeers)
        ? this.nativeCapabilities.gattConnectedPeers : 0,
      receiveQueueDepth: this.queue.length,
      receiveQueueLimit: this.maxQueue,
      reassembly: this.reassembler.health(),
      droppedMessages: this.droppedMessages,
      rejectedMessages: this.rejectedMessages,
    };
  }

  async discover(options = {}) {
    if (this.closed) throw new Error('BLE GATT transport adapter is closed');
    await this.ready;
    const durationMs = Number.isInteger(options.durationMs)
      ? Math.max(1000, Math.min(options.durationMs, 60000)) : 15000;
    return this.plugin.startBleDiscovery({ durationMs });
  }

  async send(nodeId, data) {
    if (this.closed) throw new Error('BLE GATT transport adapter is closed');
    await this.ready;
    if (!this.identityBindingVerified) {
      throw Object.assign(new Error('No verified GAL-NET identity binding is installed for BLE'),
        { code: 'galaxy_net.ble_identity_binding_unavailable' });
    }
    if (!this.capabilities().available) {
      throw Object.assign(new Error('BLE GATT is not active or qualified'), {
        code: 'galaxy_net.ble_gatt_unavailable',
      });
    }
    const secured = await this.secureChannelProvider.encryptForNode(nodeId, data);
    if (!secured || typeof secured.address !== 'string' || !validBytes(secured.frame) ||
        this.secureChannelProvider.isPeerAuthenticated(nodeId, secured.address) !== true) {
      throw Object.assign(new Error('BLE peer has no authenticated GAL-NET identity binding'), {
        code: 'galaxy_net.ble_peer_not_authenticated',
      });
    }
    const mtu = typeof this.secureChannelProvider.mtuForAddress === 'function'
      ? this.secureChannelProvider.mtuForAddress(secured.address) : 23;
    const encoded = encodeMessage(secured.frame, { mtu });
    for (const frame of encoded.frames) {
      await this.plugin.sendGattFrame({
        address: secured.address,
        value: frame.toString('base64'),
      });
    }
    return {
      transportId: this.id,
      nodeId,
      address: secured.address,
      messageId: encoded.messageId,
      fragmentsSent: encoded.fragmentCount,
      bytesSent: encoded.payloadBytes,
    };
  }

  async _acceptFrame(event) {
    if (this.closed || !event || typeof event.address !== 'string' ||
        typeof event.value !== 'string' || event.value.length > 1024) return;
    const bytes = Buffer.from(event.value, 'base64');
    if (!bytes.length || bytes.toString('base64').replace(/=+$/g, '') !==
        event.value.replace(/=+$/g, '')) {
      this.rejectedMessages += 1;
      return;
    }
    const mtu = Number.isInteger(event.mtu) ? event.mtu : 23;
    const result = this.reassembler.accept(event.address, bytes, { mtu });
    if (!result.accepted) {
      this.rejectedMessages += 1;
      return;
    }
    if (!result.complete) return;
    if (!this.identityBindingVerified) {
      this.rejectedMessages += 1;
      return;
    }
    const decoded = await this.secureChannelProvider.decryptFromAddress(event.address, result.payload);
    if (!decoded || typeof decoded.nodeId !== 'string' ||
        this.secureChannelProvider.isPeerAuthenticated(decoded.nodeId, event.address) !== true) {
      this.rejectedMessages += 1;
      return;
    }
    const message = {
      from: decoded.nodeId,
      value: decoded.value,
      transportId: this.id,
      messageId: result.messageId,
    };
    const waiter = this.waiters.shift();
    if (waiter) waiter.resolve(message);
    else if (this.queue.length < this.maxQueue) this.queue.push(message);
    else this.droppedMessages += 1;
  }

  _dropPeerState(address) {
    if (typeof address !== 'string') return;
    for (const key of this.reassembler.messages.keys()) {
      if (key.startsWith(address + ':')) {
        const entry = this.reassembler.messages.get(key);
        this.reassembler.bufferedBytes -= entry.receivedBytes;
        this.reassembler.messages.delete(key);
      }
    }
  }

  async receive(options = {}) {
    await this.ready;
    if (this.queue.length) return this.queue.shift();
    if (this.closed) return null;
    const timeoutMs = Number.isInteger(options.timeoutMs)
      ? Math.max(0, Math.min(options.timeoutMs, 300000)) : 0;
    return new Promise((resolve) => {
      const signal = options.signal;
      let timer = null;
      let settled = false;
      const cleanup = () => {
        if (timer) clearTimeout(timer);
        if (signal) signal.removeEventListener('abort', onAbort);
        const index = this.waiters.indexOf(waiter);
        if (index >= 0) this.waiters.splice(index, 1);
      };
      const waiter = {
        resolve: (value) => {
          if (settled) return;
          settled = true;
          cleanup();
          resolve(value);
        },
      };
      const onAbort = () => waiter.resolve(null);
      if (signal && signal.aborted) {
        resolve(null);
        return;
      }
      if (signal) signal.addEventListener('abort', onAbort, { once: true });
      if (timeoutMs) {
        timer = setTimeout(() => waiter.resolve(null), timeoutMs);
        if (typeof timer.unref === 'function') timer.unref();
      }
      this.waiters.push(waiter);
    });
  }

  close() {
    if (this.closed) return;
    this.closed = true;
    for (const handle of this.listenerHandles.splice(0)) {
      if (handle && typeof handle.remove === 'function') {
        try { handle.remove(); } catch (_) {}
      }
    }
    for (const waiter of this.waiters.splice(0)) waiter.resolve(null);
    this.queue.length = 0;
    this.reassembler.clear();
  }
}

module.exports = { BleGattTransportAdapter };

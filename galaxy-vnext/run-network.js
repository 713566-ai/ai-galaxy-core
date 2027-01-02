'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { GalaxyNetwork, NodeIdentity } = require('./network');
const { NodeConsentStore } = require('./agents/network/nodeConsentStore');
const { TransportManager } = require('./agents/network/transportManager');
const { UdpTransportAdapter } = require('./agents/network/udpTransportAdapter');

function readJsonEnv(name, fallback) {
  const raw = process.env[name];
  if (!raw) return fallback;
  try {
    const value = JSON.parse(raw);
    if (!Array.isArray(value)) throw new Error('must be a JSON array');
    return value;
  } catch (error) {
    throw new Error(name + ' ' + error.message);
  }
}

async function main() {
  const port = process.env.GALAXY_NET_PORT === undefined
    ? 0
    : Number(process.env.GALAXY_NET_PORT);
  if (!Number.isInteger(port) || port < 0 || port > 65535) {
    throw new Error('GALAXY_NET_PORT must be an integer from 0 to 65535');
  }
  const dataDir = path.resolve(process.env.GALAXY_NET_DATA_DIR ||
    path.join(os.homedir(), '.ai-galaxy', 'network'));
  const seedNodes = readJsonEnv('GALAXY_NET_SEEDS', []);
  const legacyPeers = readJsonEnv('GALAXY_NET_LEGACY_PEERS', []);
  const stunServers = readJsonEnv('GALAXY_NET_STUN_SERVERS', []);
  const capabilities = readJsonEnv('GALAXY_NET_CAPABILITIES',
    ['galaxy-node', 'peer-discovery']);
  const identityPath = path.join(dataDir, 'node-identity.json');
  const identity = NodeIdentity.loadOrCreate(identityPath);
  let relay;
  let onion;
  let tunnelGateway;
  let tunnelClient;
  const relayEnabled = process.env.GALAXY_NET_RELAY_ENABLED === '1';
  const onionEnabled = process.env.GALAXY_NET_ONION_ENABLED === '1';
  const tunnelGatewayEnabled = process.env.GALAXY_NET_TUNNEL_GATEWAY_ENABLED === '1';
  const tunnelClientEnabled = process.env.GALAXY_NET_TUNNEL_CLIENT_ENABLED === '1';
  if (relayEnabled || onionEnabled || tunnelGatewayEnabled) {
    const ownerPublicKeyFile = process.env.GALAXY_NET_OWNER_PUBLIC_KEY_FILE;
    if (!ownerPublicKeyFile) {
      throw new Error('relay, onion or tunnel gateway mode requires GALAXY_NET_OWNER_PUBLIC_KEY_FILE');
    }
    const ownerKeyPath = path.resolve(ownerPublicKeyFile);
    const ownerKeyStat = fs.lstatSync(ownerKeyPath);
    if (!ownerKeyStat.isFile() || ownerKeyStat.isSymbolicLink() || ownerKeyStat.size < 1 ||
        ownerKeyStat.size > 16 * 1024) {
      throw new Error('GALAXY_NET_OWNER_PUBLIC_KEY_FILE must be a bounded regular file');
    }
    const ownerPublicKeyPem = fs.readFileSync(ownerKeyPath, 'utf8');
    // Validate all static tunnel configuration before opening the consent ledger.
    // A bad target path must fail as a configuration error, not be masked by unrelated
    // state (for example, a consent ledger bound to a different data directory).
    let allowedTargets = null;
    if (tunnelGatewayEnabled) {
      const targetsFile = process.env.GALAXY_NET_TUNNEL_TARGETS_FILE;
      if (!targetsFile) throw new Error('GALAXY_NET_TUNNEL_GATEWAY_ENABLED=1 requires GALAXY_NET_TUNNEL_TARGETS_FILE');
      const targetsPath = path.resolve(targetsFile);
      const targetsStat = fs.lstatSync(targetsPath);
      if (!targetsStat.isFile() || targetsStat.isSymbolicLink() || targetsStat.size < 2 ||
          targetsStat.size > 64 * 1024) {
        throw new Error('GALAXY_NET_TUNNEL_TARGETS_FILE must be a bounded regular JSON file');
      }
      allowedTargets = JSON.parse(fs.readFileSync(targetsPath, 'utf8'));
      if (!Array.isArray(allowedTargets)) {
        throw new Error('GALAXY_NET_TUNNEL_TARGETS_FILE must contain a JSON array');
      }
    }
    const consentStore = new NodeConsentStore({
      filePath: path.resolve(process.env.GALAXY_NET_CONSENT_FILE ||
        path.join(dataDir, 'node-consent.json')),
      nodeId: identity.nodeId,
      ownerPublicKeyPem,
    });
    if (relayEnabled) relay = { enabled: true, consentStore };
    if (onionEnabled) onion = { enabled: true, consentStore };
    if (tunnelGatewayEnabled) tunnelGateway = { enabled: true, consentStore, allowedTargets };
  }
  if (tunnelClientEnabled) tunnelClient = { enabled: true };

  const network = new GalaxyNetwork({
    identity,
    host: process.env.GALAXY_NET_HOST || '127.0.0.1',
    publicHost: process.env.GALAXY_NET_PUBLIC_HOST || process.env.GALAXY_NET_HOST || '127.0.0.1',
    port,
    registryPath: path.join(dataDir, 'node-registry.json'),
    lanDiscovery: process.env.GALAXY_NET_LAN_DISCOVERY === '1',
    lanMulticastAddress: process.env.GALAXY_NET_LAN_MULTICAST_ADDRESS || '239.255.42.99',
    lanMulticastPort: process.env.GALAXY_NET_LAN_MULTICAST_PORT === undefined
      ? 45872 : Number(process.env.GALAXY_NET_LAN_MULTICAST_PORT),
    seedNodes,
    legacyPeers,
    stunServers,
    stunRefreshIntervalMs: process.env.GALAXY_NET_STUN_REFRESH_MS === undefined
      ? 300000 : Number(process.env.GALAXY_NET_STUN_REFRESH_MS),
    capabilities,
    relay,
    onion,
    tunnelGateway,
    tunnelClient,
    refreshIntervalMs: process.env.GALAXY_NET_REFRESH_MS === undefined
      ? 30_000
      : Number(process.env.GALAXY_NET_REFRESH_MS),
  });

  const transportManager = new TransportManager({
    parallelTransports: process.env.GALAXY_NET_PARALLEL_TRANSPORTS === '1',
  });
  const udpTransportAdapter = new UdpTransportAdapter(network, { bufferIncoming: false });
  transportManager.register(udpTransportAdapter);

  await network.start();
  let stopping = false;
  const stop = async (signal) => {
    if (stopping) return;
    stopping = true;
    try {
      udpTransportAdapter.close();
      const status = await network.stop();
      process.stdout.write(JSON.stringify({
        ok: true,
        event: 'galaxy_network.stopped',
        signal,
        nodeId: status.nodeId,
      }) + '\n');
      process.exitCode = 0;
    } catch (error) {
      process.stderr.write(JSON.stringify({
        ok: false,
        event: 'galaxy_network.stop_failed',
        signal,
        message: error.message,
      }) + '\n');
      process.exitCode = 1;
    }
  };
  process.on('SIGINT', () => { stop('SIGINT'); });
  process.on('SIGTERM', () => { stop('SIGTERM'); });

  process.stdout.write(JSON.stringify({
    ok: true,
    event: 'galaxy_network.started',
    ...network.health(),
    transportManager: transportManager.health(),
    advertisementCapabilities: network.advertisement().capabilities,
    dataDir,
    note: 'Signed inter-network discovery and authenticated encrypted peer transport are enabled. Mesh relay and onion forwarding require owner-signed consent. Secure TCP tunnel mode is an allowlisted application-level VPN-like tunnel, not an OS-level VPN/TUN. Onion mode is not Tor or a complete anonymity system.',
  }) + '\n');
}

main().catch((error) => {
  process.stderr.write(JSON.stringify({
    ok: false,
    event: 'galaxy_network.start_failed',
    message: error.message,
  }) + '\n');
  process.exitCode = 1;
});

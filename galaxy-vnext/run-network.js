'use strict';

const os = require('node:os');
const path = require('node:path');
const { GalaxyNetwork } = require('./network');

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

  const network = new GalaxyNetwork({
    host: process.env.GALAXY_NET_HOST || '127.0.0.1',
    publicHost: process.env.GALAXY_NET_PUBLIC_HOST || process.env.GALAXY_NET_HOST || '127.0.0.1',
    port,
    identityPath: path.join(dataDir, 'node-identity.json'),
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
    refreshIntervalMs: process.env.GALAXY_NET_REFRESH_MS === undefined
      ? 30_000
      : Number(process.env.GALAXY_NET_REFRESH_MS),
  });

  await network.start();
  process.stdout.write(JSON.stringify({
    ok: true,
    event: 'galaxy_network.started',
    ...network.health(),
    dataDir,
    note: 'Signed inter-network discovery, authenticated encrypted peer transport and rendezvous-assisted UDP hole punching are enabled; optional STUN reports the server-reflexive mapped endpoint but does not provide ICE nomination or guarantee NAT traversal. VPN and onion routing remain separate modes.',
  }) + '\n');

  let stopping = false;
  const stop = async (signal) => {
    if (stopping) return;
    stopping = true;
    try {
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
}

main().catch((error) => {
  process.stderr.write(JSON.stringify({
    ok: false,
    event: 'galaxy_network.start_failed',
    message: error.message,
  }) + '\n');
  process.exitCode = 1;
});

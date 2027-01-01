# Agent network identity, discovery and consent

This package contains the local node-identity and owner-consent primitives used
by the first GAL-NET prototype. It does not own `WorldState` and has no
dependency on `SimulationKernel`.

## Node identity

```js
const { NodeIdentity } = require('./nodeIdentity');

const identity = NodeIdentity.loadOrCreate('./data/node-identity.json', {
  profile: {
    capabilities: ['agent-execution', 'relay-forwarding'],
    roles: ['worker'],
  },
});
```

The identity ID is SHA-256 over the Ed25519 SubjectPublicKeyInfo DER. Private
key material is stored only in the identity file with restrictive file
permissions; advertisements contain the public key, profile, endpoint, expiry
and an Ed25519 signature. Loading verifies that the stored public key matches
the private key and that the stored ID matches the derived fingerprint.

## Loopback discovery and registry

```js
const { NodeRegistry } = require('./nodeRegistry');
const { LoopbackDiscovery } = require('./loopbackDiscovery');

const registry = new NodeRegistry({ filePath: './data/peer-registry.json' });
const discovery = new LoopbackDiscovery({ identity, registry });

await discovery.start(); // binds only to 127.0.0.1
// Nodes publish signed endpoint records in the local discovery directory,
// discover peers automatically, then authenticate through SecureChannel.
```

The default discovery directory is an OS temporary directory shared by
processes under the same user. Production deployments should supply an
application-private `discoveryDirectory` and a stable data directory.
Registry insertion is performed only after the authenticated SecureChannel
handshake; identity/key binding is checked again by the registry. Legacy peer
records remain untrusted bootstrap hints and cannot be promoted without a
fresh authenticated handshake.

## Owner consent

`NodeConsentStore` requires the node ID and an owner public key. There
is no default owner and no implicit grant. If an owner key is not bound, or a
matching owner-signed grant is absent, admission is denied.

The store verifies domain-separated Ed25519 signatures for grants and
revocations, enforces node binding, role/mode, destination, data-class,
segment, egress, duty-window and quota constraints, and records decisions in
a locally persisted hash-chained audit history. Private owner keys are never
stored by the consent store. The local audit chain detects modification and
reordering; it cannot by itself prevent whole-file rollback by a privileged
filesystem attacker without an external or hardware-backed monotonic anchor.

Relay forwarding treats consent as a mandatory gate. The optional
`authorizeForward` callback is an additional local policy check and
cannot replace a valid `NodeConsentStore` grant. Consent revocation is enforced locally and can be propagated to authenticated
peers as an owner-signed notice. Receivers verify the signature against an
explicit node-to-owner-key trust resolver and persist a monotonic revocation
ledger. Conflicting valid owner statements at one sequence quarantine the node
rather than choosing one. A receiver that accepts a revocation blocks the peer in its local UDP
transport and tears down its existing SecureChannel. This local propagation
does not claim a global revocation service or guaranteed delivery while a
peer is offline; disconnected peers must synchronize revocation state before
being admitted for privileged work.

## Security and deployment boundary

The loopback test proves local process discovery and authenticated handshake,
not public-network discovery, NAT traversal or multi-host resilience. Current
CI evidence is from a Linux runner; Android/Termux and independently operated
Linux VPS qualification have not been performed. The
identity and consent code is a local prototype and has not received independent
cryptographic review. Owner-key enrollment/recovery, hardware-backed custody,
external anti-rollback anchoring, distributed revocation propagation and
production operational policy are not claimed as complete.


## Owner-authorized identity lifecycle

`NodeIdentityLifecycle` is the next local control-plane layer. It requires an
explicit owner public key and owner-signed, domain-separated proofs for
enrollment, rotation, revocation and recovery. Routine rotation requires both
the old node key and replacement node key to prove possession; recovery uses
the owner proof plus the replacement-key proof. Each accepted transition is
stored in a tamper-evident local event chain with a monotonic owner sequence.
Old node IDs resolve to their rotated/recovered successor; revoked identities
resolve as revoked and cannot be used for new authenticated relay admission.
Pass the lifecycle instance as `identityLifecycle` to `LoopbackDiscovery` to
prevent an expired, rotated or revoked local identity from publishing discovery.

The lifecycle store persists public records and signatures only. It does not
export or store private keys. Replacement identity key material must be
persisted separately by the platform key-storage layer. Owner-key enrollment,
hardware-backed custody, external rollback anchors, distributed revocation
propagation and independent cryptographic review remain outstanding; this
local prototype is not a production identity authority.


## Local-network UDP discovery

```js
const { GalaxyNetwork } = require('../../network');

const network = new GalaxyNetwork({
  identity,
  host: '0.0.0.0',
  publicHost: '192.168.1.20', // address reachable on this LAN
  port: 0,
  lanDiscovery: true,
  lanMulticastAddress: '239.255.42.99',
  lanMulticastPort: 45872,
});
await network.start();
```

LAN discovery is opt-in. Each node sends a signed advertisement over a
link-local-scope UDP multicast group (TTL 1). Receivers verify the Ed25519
advertisement, use the observed source interface address plus the signed
transport port as an endpoint candidate, then establish a SecureChannel before
the peer is trusted. The multicast discovery socket is separate from the
unicast transport socket. Network multicast filtering, Wi-Fi client isolation,
host firewalls and interface selection can prevent discovery; this does not
claim discovery across routed subnets or the public Internet.

## Agent Factory and Swarm task bridge

```js
const { SwarmNodeBridge, createAgentFactoryTaskExecutor } = require('./swarmNodeBridge');

const bridge = new SwarmNodeBridge({
  network,
  swarmIntelligence,
  consentStore,
  executeTask: createAgentFactoryTaskExecutor(agentFactory, { defaultAgentId: 'node-worker-agent' }),
});
bridge.start();
const result = await bridge.offerTask(remoteNodeId, task);
```

The bridge adds authenticated remote nodes to the existing canonical Swarm
roster using their signed role/capability profile. Task offers and results are
carried only over established SecureChannel sessions. The sender requires an
owner grant for `task-dispatcher`; the receiver independently requires an
owner grant for `task-worker`. The supplied `executeTask` callback is the
explicit adapter point into the node's existing Agent Factory/dispatcher. The
bridge does not mutate `WorldState`, bypass the SimulationKernel, or claim
distributed consensus. Task payloads are capped at 64 KiB. Remote task
execution is a local prototype and still requires multi-host operational
qualification and an independently reviewed trust/deployment model.


### Distributed revocation ledger

```js
const { ConsentRevocationLedger } = require('./consentRevocationLedger');

const revocations = new ConsentRevocationLedger({
  filePath: './data/peer-revocations.json',
  ownerKeyResolver: (nodeId) => trustedOwnerKeys.get(nodeId) || null,
});
const bridge = new SwarmNodeBridge({
  network, swarmIntelligence, consentStore,
  revocationLedger: revocations,
  executeTask,
});
```

The owner-key resolver is an explicit trust input; a public key carried by an
untrusted peer is never trusted merely because it arrived in a signed notice.
An accepted revocation is forwarded by the originating node over established
secure channels. Receivers update the Swarm member trust state to revoked and
block further task offers to that node. Conflicting owner-signed revocations
with the same owner sequence are persisted as an equivocation event and fail
closed. Nodes that are offline receive no guarantee of immediate update and
must obtain the revocation ledger state before being admitted for privileged
work.

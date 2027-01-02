# Galaxy Network

## Relay forwarding

Relay forwarding is an opt-in transport layered on the existing signed peer
directory and `SecureChannel`. It forwards an origin-to-destination encrypted
envelope through up to four relay nodes. Relays do not decrypt the inner
payload. The origin signs the immutable route and envelope metadata; each hop
adds a signature binding the route ID, hop index, sender and next node.

```js
const network = new GalaxyNetwork({
  host: '127.0.0.1',
  port: 0,
  relay: {
    enabled: true,
    // A valid owner-signed mesh-relay grant is mandatory.
    consentStore: nodeConsentStore,
    // Optional additional policy; it cannot replace owner consent.
    authorizeForward: ({ from, originNodeId, destinationNodeId, routeIndex }) =>
      localRelayPolicy({ from, originNodeId, destinationNodeId, routeIndex }),
  },
});

await network.start();
await network.sendViaRelay(
  [relayNodeId],
  destinationNodeId,
  { type: 'application.message', payload: { hello: 'galaxy' } },
);
```

`relay.enabled` defaults to false. When enabled, the node advertises the
`relay-forwarding` capability. Forwarding defaults to deny unless a valid owner-signed `mesh-relay` consent
is supplied through `consentStore`. An optional authorization callback is an
additional policy gate and cannot override missing or revoked owner consent.
The node advertises `relay-forwarding` only while a valid owner grant for
`mesh-relay` / `p2p/mesh` is active; revocation withdraws that capability.
Relay state is
available through `network.health().relay`; `network.stop()` removes the
forwarding listener. Per-peer fixed-window rate state is bounded to 4,096
authenticated peer identities and expires after 60 seconds; new peers are
rejected while the table is full rather than evicting active rate state.
Concurrent forwarding/authorization work is capped at 1,024 in-flight packets
and fails closed at capacity.

## Security boundary and current limitations

This feature is **opaque relay forwarding**, not Tor/onion routing and not a
VPN tunnel. The origin-to-destination `SecureChannel` handshake is currently
established directly, so the destination must already be discoverable and
reachable for that handshake. Relays can see the origin, destination, route,
timing and traffic volume, although they cannot read the inner application
payload. It does not provide anonymity, traffic-analysis resistance, IP
address hiding, or arbitrary IP packet tunneling.

Do not advertise this mode as anonymous or use it as a substitute for a VPN.
True onion routing requires a separate per-hop key agreement and layered
onion packet format; VPN mode requires a distinct authenticated IP tunnel,
routing table, MTU and lifecycle design. Both remain separate capabilities
and are not implied by this relay implementation.

## Local discovery, endpoint refresh and transport recovery

LAN multicast discovery is opt-in and uses a separate UDP socket:

```js
const network = new GalaxyNetwork({
  identity,
  host: '0.0.0.0',
  publicHost: '192.168.1.20', // replace with this node's reachable LAN address
  port: 0,
  lanDiscovery: true,
  lanMulticastAddress: '239.255.42.99',
  lanMulticastPort: 45872,
});
await network.start();
```

Advertisements are Ed25519-signed. The receiver verifies the advertisement,
uses the observed local-interface source address with the signed transport
port, and only trusts the node after SecureChannel authentication. Endpoint
refresh and signed peer referrals update the dynamic topology. Multicast TTL
is one; Wi-Fi client isolation, multicast filtering, firewalls and routed
subnets can still prevent discovery.

UDP handshake retries are bounded by the existing handshake timeout. Exact
duplicate signed hellos return the cached response, so a lost response can be
retransmitted safely. A session-bound Ed25519 acknowledgement confirms that
the peer received the local hello; application traffic and trusted topology
admission wait for that acknowledgement. A lost acknowledgement is retried
through the hello exchange. Nodes can establish a fresh secure channel after
a local runtime restart. The optional RFC 5389 STUN client is configured
with `stunServers: [{ host, port }]`; its mapped endpoint is exposed as
diagnostic state through `network.health().stun`. A discovered mapped endpoint is included in the node's signed advertisement
and becomes a lower-priority endpoint candidate after signature verification.
STUN mapping discovery is not a guarantee of inbound reachability or NAT
traversal. Existing signed referrals and UDP hole-punch attempts are
best-effort and do not qualify symmetric-NAT traversal or multi-host reliability.

## Swarm-selected remote task dispatch

Call `SwarmNodeBridge.dispatchTask(task, options)` to let the canonical
`SwarmIntelligence.composeTeam()` select an eligible remote worker from the
authenticated roster. Required roles/capabilities are matched against signed
peer profiles; the selected node must still have an established secure
channel, authenticated trust and valid local owner consent. The returned
result includes `selectedNodeId` and the team plan.

The bridge does not automatically fail over to a second worker after a task
offer may have been delivered. A timeout leaves execution uncertain; silently
trying another worker could duplicate external side effects. Only failures
detected during local preflight may move to another selected candidate.

## Swarm task delivery recovery

Remote Agent Factory task offers use bounded application-level retries over
the authenticated UDP SecureChannel. The default policy allows three delivery
attempts, 500 ms apart; local runtimes may configure a 50–5000 ms retry interval
and one to five attempts. A stable task ID and identical payload are reused on
each attempt. The receiver's bounded ten-minute in-memory cache handles concurrent retries,
while a persistent hash-chained receipt journal commits the task fingerprint
before execution and the result before replying. Completed and failed results
survive bridge/process restart; reusing a task ID with a different payload is
rejected.

If the receiver restarts while a task is still marked running, recovery marks
that receipt `interrupted` and refuses automatic re-execution. This prevents
blind duplicate side effects, but it is not exactly-once execution: the task
may have completed an external side effect just before the crash and before
its result was committed. Interrupted tasks require explicit reconciliation.
The journal is bounded to 2048 task receipts and 16 MiB; at capacity it fails
closed rather than silently dropping execution history.

## Offline owner-revocation synchronization

When an authenticated peer reconnects, the Swarm bridge requests bounded pages
from its persistent owner-revocation ledger. Each page contains the original
owner-signed revocation statements; receivers independently resolve the
owner public key and verify the Ed25519 signature before persisting or
enforcing a revocation. The sender's local journal cursor is used only for
paging and is not trusted as a remote audit-chain proof.

Newly accepted statements are gossiped to other currently connected peers.
Conflicting owner statements at the same owner sequence are retained as
signed conflict evidence and fail closed. Reconnecting nodes therefore catch
up on revocations held by a connected peer, including revocations for nodes
other than the immediate sender.

This is best-effort connected-peer anti-entropy, not a global revocation
service: a node can only catch up from peers it can authenticate and reach.
Offline peers, disconnected network partitions, expired owner-key trust
bindings, and records older than a peer's retained ledger cannot be repaired
without another reachable copy. Page transport is bounded to 12 journal
entries per secure message; the ledger retains its existing size and entry
limits.

## Composition-root Agent Factory / Swarm bridge

The canonical civilization composition root can opt into the bridge with
`swarmBridge.enabled: true`. It injects the same `GalaxyNetwork` instance
and the same `SwarmIntelligence` instance already owned by `AgentFactory`;
it does not create a second Swarm or depend on `SimulationKernel`. Startup
order is network then bridge; shutdown order is bridge then network. The
default composition root keeps the bridge disabled.

The local runtime enables this integration with:

```sh
GALAXY_SWARM_BRIDGE_ENABLED=1
GALAXY_SWARM_OWNER_PUBLIC_KEY_FILE=/absolute/path/local-owner-public.pem
GALAXY_SWARM_OWNER_KEYS_FILE=/absolute/path/trusted-node-owner-keys.json
GALAXY_SWARM_DEFAULT_AGENT_ID=worker-agent-id
GALAXY_SWARM_TASK_RETRY_MS=500
GALAXY_SWARM_TASK_MAX_ATTEMPTS=3
node galaxy-vnext/run-runtime.js
```

The local owner public-key file is required. The optional owner-key JSON file
maps remote 64-character node IDs to their trusted owner public-key PEMs, for
example `{"<node-id>":"-----BEGIN PUBLIC KEY-----..."}`. Unknown owner keys
fail closed. Public keys are trust anchors, not private signing keys; no owner
private key is read or persisted by the runtime.

By default, persistent consent, revocation and task receipt state live under
`<GALAXY_DATA_DIR>/galaxy-network/node-consent.json`,
`<GALAXY_DATA_DIR>/galaxy-network/peer-revocations.json` and
`<GALAXY_DATA_DIR>/galaxy-network/task-receipts.json`. Override those
paths with `GALAXY_SWARM_CONSENT_FILE`,
`GALAXY_SWARM_REVOCATION_LEDGER_FILE` and
`GALAXY_SWARM_TASK_RECEIPT_FILE`. The consent file must contain
owner-signed grants for the local node's dispatcher/worker roles and the
intended peer destinations; bridge activation alone grants no authority.
The runtime emits the composition-root health snapshot in its startup JSON so
operators can verify that both the network and bridge actually started.

## Scope boundary

The local UDP prototype now includes multicast discovery, signed dynamic peer
referrals, bounded handshake and task-delivery retry/reconnect, optional STUN mapping diagnostics,
owner-signed revocation propagation with reconnect catch-up/gossip and a secure node-to-node Swarm task bridge.
It does not implement a complete VPN/TUN tunnel, Tor-like onion routing, a
public rendezvous service, distributed consensus, or production-grade
multi-host NAT traversal. The local STUN test uses an in-process UDP responder;
it is not evidence of a public STUN service or independent VPS qualification.


## Consent-gated onion multi-hop forwarding

Galaxy Network has an opt-in onion packet mode in `network/onionRouter.js`.
A node started with `onion: { enabled: true }` advertises a signed ephemeral
X25519 onion endpoint key and the `onion-endpoint` capability. It advertises
`onion-routing` only when its owner consent store grants role
`onion-relay`, mode `onion/multi-hop`.

An origin calls `network.onionRouter.send(relayNodeIds, destinationNodeId,
value, options)`. The route is explicit and bounded to four relays. Each hop
uses a separate random circuit identifier and an independently encrypted
layer. Layers use ephemeral X25519 Diffie-Hellman, HKDF-SHA256 and
ChaCha20-Poly1305. Relays learn only their authenticated previous peer and the
next hop inside their own layer; the final destination decrypts the innermost
message and sees the last relay as its transport peer.

Each relay requires an owner-signed `onion-relay` grant whose allowed
destination includes its next hop and whose data-class policy allows the
packet. The default mode is disabled. Onion keys are ephemeral per process
start and are included only in signed advertisements.

**Privacy boundary:** this is a Tor-like layered forwarding primitive, not the
Tor network. It does not provide directory consensus, guard-node policy,
traffic padding, cover traffic, congestion control or protection against a
global timing/traffic-correlation observer. It is not an OS-level VPN and does
not create a TUN interface. Relay metadata still reveals each relay's adjacent
peers. Do not describe it as production anonymity.

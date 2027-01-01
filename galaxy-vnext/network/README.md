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
forwarding listener.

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
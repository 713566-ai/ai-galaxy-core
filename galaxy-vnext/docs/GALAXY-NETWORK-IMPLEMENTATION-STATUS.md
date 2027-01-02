# Galaxy Network implementation status

**Status date:** 2027-01-01
**Scope:** post-architecture implementation addendum for Domain 11 (`GAL-NET`).

## Relationship to canonical architecture evidence

The files under `evidence/galaxy-network/` remain the immutable Task 3 architecture
baseline and retain their original manifest/checksum contract. Their statements that
no implementation existed describe the repository at the time that evidence was
captured. This addendum records subsequent source changes; it does not rewrite or
silently invalidate the protected architecture evidence.

## Implemented in `galaxy-vnext/network/`

- Ed25519 node identity, signed/expiring peer advertisements and replay-protected
  peer discovery.
- Authenticated peer `SecureChannel` transport with AEAD message encryption and
  replay checks.
- Optional opaque relay forwarding over one to four relay hops.
- Origin signature binding the immutable route and end-to-end envelope.
- Per-hop signature binding the route ID, hop index, forwarding node and next node.
- Default-deny forwarding callback, per-peer rate limit, replay cache, concurrent
  duplicate suppression and bounded cache cleanup.
- Relay capability advertisement, health reporting and shutdown cleanup.
- Public `GalaxyNetwork.sendViaRelay(...)` API; relay remains disabled unless
  `network.relay.enabled === true` is configured.
- Inter-network UDP discovery through configured seed/rendezvous nodes.
- Dynamic peer topology with bounded signed peer referrals and gossip snapshots.
- Encrypted peer-path ping/pong, RTT and missed-probe health, authenticated
  endpoint selection, suspect-path detection, endpoint fanout during recovery,
  and automatic SecureChannel handshake retry after path loss. A fresh signed
  peer hello can replace an older session under a per-peer rekey rate limit.
- Referral signatures bind the issuer, peer identity, observed endpoint and expiry;
  each referred peer still has to complete its own identity-authenticated
  SecureChannel handshake.
- Opt-in IPv4 LAN multicast discovery (TTL 1) with signed advertisements and
  authenticated follow-up handshakes.
- Bounded multi-interface endpoint candidate sets, rendezvous-observed UDP
  endpoint candidates, simultaneous outbound hello attempts (UDP hole punching),
  authenticated endpoint rebinding and a separate `publicHost` setting for
  wildcard-bound sockets.
- Discovery health metrics for announcements, accepted referrals, endpoint
  updates, hole-punch attempts and topology size.
- Peer directory rejects older signed advertisements; only a newer owner-signed
  advertisement can replace or withdraw a STUN mapping. Duplicate endpoint
  observations preserve the strongest available provenance (authenticated
  handshake, signed STUN advertisement, signed referral, LAN or observed).
- Paged owner-revocation synchronization over authenticated SecureChannels,
  reconnect-triggered catch-up, bounded sync timeouts and connected-peer gossip.
  Remote statements are independently verified against the subject node's owner
  key before persistence or transport blocking; conflicting owner statements
  are retained and propagated as fail-closed trust state.
- SwarmNodeBridge integration with the canonical Swarm roster and Agent Factory
  `invokeAgent` execution path, guarded by owner-signed task-dispatch/worker
  consent grants and a persisted, hash-chained remote revocation ledger.
- Bounded remote task idempotency cache: duplicate `(senderNodeId, taskId)` offers
  reuse the prior result; a reused task ID with a different payload is rejected.
  Cache capacity is bounded and entries expire; this cache is process-local, not
  a durable exactly-once execution guarantee.
- Standalone `run-network.js` can load an owner public key and persisted consent
  ledger to configure relay mode. Relay mode is opt-in; without a valid owner
  `mesh-relay` grant, it remains default-deny and is not advertised.
- Optional RFC 5389 IPv4 STUN Binding client using the same bound Galaxy UDP
  socket, with transaction-ID and response-source validation, bounded server
  list/timeouts, mapped-address diagnostics, expiry and periodic refresh. Fresh
  mappings are signed into advertisements and exchanged through signed referrals.
- STUN-derived server-reflexive IPv4 endpoints are included in each node's signed
  advertisement, accepted only with the node signature, carried in signed peer
  referrals and inserted into bounded endpoint candidate sets. Connectivity
  handshakes probe candidate endpoints concurrently; configured/public endpoints
  remain distinct from the mapped candidate.

## Transport Abstraction Layer and Transport Manager (NET-04 initial slice)

- `agents/network/transportAbstraction.js` defines the common adapter contract:
  `send(nodeId, data)`, `receive()`, `discover()` and `capabilities()`.
- `agents/network/udpTransportAdapter.js` adapts the existing GalaxyNetwork
  authenticated SecureChannel/IP/UDP implementation. It exposes a bounded
  receive queue, timeout/cancellation support, discovery and live availability.
- `agents/network/transportManager.js` registers adapters, filters unavailable
  or cooling-down transports, ranks by reliability/speed/cost, retries through
  eligible alternatives after adapter failure, supports explicit parallel
  fan-out, aggregates discovery and returns first received data while cancelling
  losing receive waiters.
- `civilization/compositionRoot.js` constructs and exposes the manager alongside
  the independent GalaxyNetwork service; `run-network.js` exposes the live
  manager in standalone runtime health/startup output. The manager is not a
  SimulationKernel dependency and does not own or mutate WorldState.
- `SwarmNodeBridge` routes outbound Agent Factory/Swarm task and consent
  traffic through the root-owned Transport Manager when injected. Inbound
  authenticated messages continue through GalaxyNetwork's existing event
  delivery path, avoiding a competing receive consumer. The manager's
  `receive()` API is independently available for other consumers.
- UDP receive buffering is bounded and reports queue pressure; event-driven
  runtimes disable redundant adapter buffering while retaining the existing
  authenticated network event fan-out. Explicit manager receive consumers can
  opt into bounded buffering.
- The Android Capacitor `GalaxyRadioPlugin` now has source-level BLE
  discovery plus a primary GATT server/client, service advertising, RX write
  and TX notification characteristics, MTU negotiation, serialized bounded
  writes/notifications, permission checks and lifecycle cleanup.
- `agents/network/bleFrameCodec.js` implements bounded fragmentation and
  out-of-order reassembly; `bleGattTransportAdapter.js` requires an injected
  authenticated GAL-NET secure-channel provider and refuses operation unless
  its identity-binding qualification is explicit. The adapter is not wired
  into the Composition Root or Transport Manager because native NodeIdentity
  binding is not yet implemented.
- This remains source-level NET-04 work, not a build-qualified Android
  transport. IP/UDP remains the only production adapter registered by these
  runtimes. Bluetooth Classic, Wi-Fi Direct, SDR/LoRa/radio, NFC and infrared
  adapters are not implemented or advertised as available. Physical BLE
  interoperability and multi-radio fan-out are not claimed.

## Verification actually performed

- Canonical VNext regression suite and Domain 4/Galaxy Network workflow run on
  GitHub Actions with Node.js 24.
- Unit checks for signed route binding, per-hop proof verification, replay
  rejection, default-deny policy, concurrent duplicate handling and lifecycle.
- Localhost UDP integration with four independent GalaxyNetwork instances:
  origin, two relays and destination. The test verifies end-to-end payload
  delivery through both relay hops.
- A real three-node UDP integration test verifies inter-network discovery through
  a separate rendezvous node, signed peer referrals, topology convergence and
  authenticated peer-to-peer SecureChannel establishment.
- A separate two-node UDP multicast test verifies local-network discovery,
  signed identity checks and authenticated dynamic topology.
- The UDP integration ran on loopback in GitHub Actions. It verifies the
  rendezvous/referral/hole-punch code path, including a third node learning and
  probing a distinct server-reflexive candidate, but does not prove reachability
  across arbitrary public networks or production NATs.
- NET-04 regression evidence: the canonical suite passes 137/137; the
  Composition Root suite passes 10/10; the Domain 4 + Network workflow passes.
  The transport-manager test uses two independent live GalaxyNetwork instances
  and verifies authenticated UDP delivery through manager.send/receive,
  bounded receive buffering, capability selection, failover and parallel
  fan-out. The Swarm bridge integration verifies outbound task traffic through
  the manager while preserving owner-consent and task idempotency controls.

## Explicitly not implemented or not qualified

- Android BLE discovery and GATT server/client have source-level
  implementation only. The tracked Android scaffold is not currently
  build-qualified: generated `capacitor.settings.gradle` /
  `capacitor.build.gradle` files and tracked Capacitor package dependencies
  are absent. No Gradle build, phone scan, GATT connection, cryptographic
  NodeIdentity binding or physical BLE interoperability test is claimed.
  BLE remains unavailable to TransportManager until that binding is
  implemented and verified.
- Tor-equivalent onion routing with layered per-hop encryption and traffic-analysis
  protections.
- VPN tunnel interface, TUN/VpnService integration, IP routing, DNS handling,
  kill-switch or leak qualification.
- TURN interoperability, symmetric-NAT prediction, full ICE candidate-pair
  prioritization/nomination, RFC 7675 STUN consent freshness, ICE restart,
  multi-rendezvous failover or public bootstrap infrastructure. The encrypted
  Galaxy path-liveness ping/pong is transport health/recovery, not ICE consent
  freshness. STUN-derived candidates are exchanged and probed by the existing
  simultaneous UDP handshake,
  but this is not full ICE and does not guarantee traversal through symmetric or
  restrictive NAT. Android Wi-Fi
  multicast delivery may also be filtered by the network/OS; use configured
  rendezvous seeds as the fallback. Current rendezvous-assisted UDP hole punching works only when the NAT mapping
  is peer-reachable; symmetric or restrictive NAT may require a separately
  configured relay path.
- Relay forwarding now consumes the persisted owner-signed NodeConsentStore in
  both the library and standalone runtime; runtime startup requires the owner's
  public key file and relay advertisement is withheld without a valid
  `mesh-relay` grant. Additional deployment-level abuse policy, quotas and
  operational controls still require production qualification.
- Multi-host adversarial/privacy qualification and independent cryptographic review.
- Public relay/exit operation. Bind remains loopback by default; do not expose a
  node publicly based only on localhost tests.

## Security boundary

Relay mode is opaque forwarding, not anonymity. Origin establishes the existing
end-to-end SecureChannel directly with the destination before sending through the
relay path. Relays see their adjacent peers and route metadata; the destination
must be directly discoverable/reachable for the current handshake. The inner
application payload is encrypted end-to-end. This mode is not a VPN and does not
hide the origin from the destination.

## Next engineering boundary

The next NAT step is to add explicit ICE candidate-pair state, STUN connectivity
checks, nomination and RFC 7675 consent freshness; then add TURN-compatible
relay allocation only if the complete protocol is implemented and tested. Do not
label this as ICE until nomination, pair prioritization, consent freshness and
restart behavior are implemented and tested.



Onion routing must be implemented as a distinct mode with per-hop key agreement,
layered authenticated encryption, hop-local routing metadata, replay isolation,
separate parsing and tests that prove no relay learns the full route. It must not
be represented as complete by the current opaque relay implementation. VPN mode
must remain a separate protocol and lifecycle.

Before public deployment, complete owner-consent and abuse controls, multi-host
tests, threat-model/security review and the applicable governance requirements
recorded in `evidence/galaxy-network/`.
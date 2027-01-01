# Domain 4 + Domain 11 runtime integration

## Current composition

The runtime now constructs one `CivilizationCompositionRoot` and exposes its kernel to
`Supervisor`. Domain 4 uses the existing engineering Agent Factory and its canonical
checksummed registry; it does not create a parallel agent execution engine.

Domain 11 is a sibling service in the same composition root. It receives capability
metadata from the Agent Factory and scheduler, but it is not given direct ownership of
the SimulationKernel. The kernel remains the sole WorldState owner.

At runtime startup, `run-runtime.js` enables the civilization composition by default.
Set `GALAXY_CIVILIZATION_ENABLED=0` only to run the legacy VNext kernel-only runtime.

## Galaxy Network discovery

- Each node has a persistent Ed25519 identity at
  `<GALAXY_DATA_DIR>/galaxy-network/node-identity.json`.
- The private key file is created with owner-only permissions (0600).
- UDP announcements carry the public key, derived node ID, capabilities, expiry,
  nonce and Ed25519 signature.
- Receivers verify the signature, derived node ID, validity window and replay nonce.
- Peer records expire; signed seed announcements are refreshed periodically.
- The default bind is `127.0.0.1`; no public interface is opened implicitly.

Runtime environment:
- `GALAXY_NETWORK_HOST` — bind address, default `127.0.0.1`.
- `GALAXY_NETWORK_PORT` — UDP port, default `0` (OS-assigned).
- `GALAXY_NETWORK_SEEDS` — JSON array of `{ "host": "...", "port": 1234 }`.
- `GALAXY_NETWORK_REFRESH_MS` — signed seed refresh interval, default 30000.
- `GALAXY_CIVILIZATION_ENABLED` — default enabled; set to `0` for kernel-only mode.
- `GALAXY_LEGACY_AGENTS_FILE` — optional absolute path to a JSON array of old agent records, or an object containing an `agents` array. Files over 8 MiB are rejected. The import report appears in civilization health.

## Historical AI Galaxy compatibility

The old `p2p-discovery.js` peer shape is accepted only as an untrusted bootstrap hint.
It is never inserted into the authenticated peer directory. The peer must prove
possession of its Ed25519 private key by presenting a valid signed advertisement.

The Agent Factory exposes `importLegacyAgents(records)`. It converts historical agent
records into canonical Domain 4 agents, maps known historical roles to supported
contracts, retains legacy role/empire/progression fields in the agent configuration,
and reports imported, skipped and rejected records. Supply a snapshot through
`GALAXY_LEGACY_AGENTS_FILE` to import it at runtime startup. It does not execute legacy
scripts or modify legacy source files.

## Runtime observability

When HTTP is enabled, `GET /api/civilization/health` reports the composition-root
health, including Agent Factory and Galaxy Network. `GET /api/health` continues to
report kernel/API health. Shutdown is owned by Supervisor and stops the composition
root, including the UDP socket.

## Current transport implementation and security boundary

The independent GAL-NET service now includes:
- persistent Ed25519 node identity and signed, expiring UDP peer advertisements;
- authenticated peer-to-peer `SecureChannel` sessions with AEAD and replay checks;
- optional opaque relay forwarding over up to four relay nodes;
- origin-signed immutable route/envelope metadata and per-hop signed forwarding proofs;
- default-deny relay policy, per-peer rate limits, replay suppression and lifecycle cleanup;
- relay capability advertisement and `network.health().relay` observability.

Enable relay forwarding explicitly in the `network` options with
`relay: { enabled: true, authorizeForward: callback }`, then call
`network.sendViaRelay(routeNodeIds, destinationNodeId, payload)`. The authorization
callback must return exactly `true`; absent policy is deny. The network remains
independent of SimulationKernel and does not receive a Kernel reference.

**This is opaque relay transport, not Tor/onion routing and not a VPN.** The origin
currently establishes its end-to-end SecureChannel directly with the destination
before relaying application envelopes. Therefore the destination must already be
discoverable/reachable for handshake; this relay mode does not solve NAT traversal
or hide the origin from the destination. Each relay sees its adjacent hop and the
relay route is visible to the participating relays. The inner application payload
remains end-to-end encrypted. No anonymity, traffic-analysis resistance, IP
address hiding or arbitrary IP tunneling is claimed.

VPN tunnel mode, Tor-like layered onion routing, NAT traversal, replaceable
bootstrap/rendezvous, owner-consent grant/revocation store, multi-host adversarial
qualification and independent cryptographic review remain outstanding. UDP
continues to bind to loopback by default; do not expose public relay operation
until owner-consent, abuse policy, deployment and governance requirements are
implemented and reviewed. Localhost multi-node tests are not distributed-network
or privacy qualification.

## Verification

Run from `galaxy-vnext/`:

```sh
npm run test:domain4-network
```

The GitHub Actions workflow `.github/workflows/galaxy-domain4-network.yml` runs the
same suite on Node.js 24.


## Factory-to-civilization lifecycle

`agentFactory.createInCivilization(template, configuration, options)` is the canonical bridge from Domain 4 into the live civilization. It creates and persists the engineering agent specification, then asks `AgentScheduler.spawnAgent()` to register the base identity and spawn the autonomous lifecycle record using kernel commands. The factory does not write `WorldState` directly. The resulting agent appears in the kernel-owned `state.agents` and `state.agentCivilization.agents` collections and is eligible for scheduler rounds. Registration requires the scheduler's system/operator/admin authority; agent-originated commands cannot register arbitrary identities.

## Runtime activation and compatibility

The integrated Composition Root is enabled explicitly with `GALAXY_CIVILIZATION_ENABLED=1` (or `GALAXY_COMPOSITION_ROOT_ENABLED=1` / `GALAXY_NETWORK_ENABLED=1`). It defaults off to preserve the pre-existing kernel data directory and prevent a second, empty kernel from shadowing a world created by the legacy runtime layout. In integrated mode the root owns the kernel under its civilization data directory; use a consistent data directory for all restarts. Network binding remains loopback by default.

## Kernel-to-subsystem event routes (bounded integration)

The civilization composition root can activate durable downstream routes with
`enableDownstreamEventRoutes: true`. The composed runtime enables this option
when its composition-root contour is explicitly enabled. The default
composition-root constructor remains opt-in so isolated ingress consumers and
recovery tests retain explicit ownership of their subscriptions.

The economic ingress routes committed kernel events into the existing
Business Brain and Economic Learning stores:
- `economy.trade` → sales experience;
- `agent.action` → production experience;
- `agent.learn` → department-performance experience;
- `agent.task_finished` → project-lifecycle experience.

Both stores receive deterministic event-derived IDs; Economic Learning also
uses the kernel event ID as its idempotency key. The route records observed
simulation outcomes only. It does not create real revenue, verified external
performance, payments, or external commercial actions.

Technology ingress currently classifies in-world research/proposal events as
kernel-simulation provenance. It deliberately does not convert simulated
research into external technology evidence or approve/adopt changes. The
Technology Intelligence adoption and approval lifecycle remains authoritative
for external technology intake.

Health exposes route activation and bounded counters. Economic Expansion,
Technology Intelligence knowledge adoption, autonomous cycles, external
network operation, and financial execution remain separate capabilities and
are not marked integrated by this route.

## Shared AI Provider gateway integration

When the engineering runtime is enabled, its existing `GalaxyInferenceGateway`
and `InferenceResultStore` are attached to the Composition Root's
Technology Intelligence service. This reuses the same provider router,
credential/account policy, checkpointing and persisted inference results;
Technology Intelligence does not create a parallel provider or credential
path. The attachment is request-scoped and does not start autonomous inference.
Composition health reports whether the gateway and result store are attached.

# AI Galaxy Canonical Goal — Section 4

**Document role:** canonical-goal companion excerpt for Domain #11.
**Normative architecture:** `GLOBAL_MASTER_PLAN.md` § 4, Domain #11 (GAL-NET).
**Roadmap trace:** `DEVELOPMENT_ROADMAP.md`, milestone `NET-04`.
**Status:** specified target architecture; not an implementation or deployment claim.

This file records the requested Section 4 addition. It does not replace or
restate the other canonical-goal sections; the complete ecosystem objective,
authority rules, subsystem ownership and change process remain in
`GLOBAL_MASTER_PLAN.md`.

## 4. Galaxy Network as the foundation of distributed existence

Galaxy Network is the independent, resilient communication substrate of the
AI Galaxy civilization. It must not be limited to Internet connectivity or
IP/UDP. It must be extensible across alternative physical and local channels,
including:

1. **Bluetooth:** BLE and Bluetooth Classic.
2. **Wi-Fi:** infrastructure/local network, Wi-Fi Direct and supported
   ad-hoc/peer modes.
3. **Radio:** SDR, LoRa and other lawful radio technologies through compatible
   adapters, drivers and hardware.
4. **Other local channels:** NFC, infrared and future media supported by
   hardware and platform APIs.

The common Transport Abstraction Layer exposes the following contract to
Galaxy Network:

- `send(nodeId, data)`
- `receive()`
- `discover()`
- `capabilities()`

Adapters normalize message framing, link state, MTU/fragmentation,
backpressure, errors, cancellation, timeouts and resource reporting. They do
not create node identities, authorize peers or replace GAL-NET end-to-end
security. Discovery output remains untrusted until authenticated and bound to
a GAL-NET identity.

The **Transport Manager** selects and schedules available transports according
to reachability, owner policy, cost, throughput, latency, reliability, energy
consumption, security properties and workload priority. It supports automatic
fallback, recovery and simultaneous use of multiple eligible transports where
ordering, deduplication, resource budgets and policy permit. Link health and
selection decisions must be observable; unavailable links must not be
advertised as operational.

**Deployment boundary:** Android/Termux without root is not assumed to provide
full Bluetooth, Wi-Fi Direct/ad-hoc, SDR or arbitrary radio functionality.
Bluetooth and Wi-Fi Direct adapters require an Android component using the
appropriate platform APIs and permissions; privileged interface/routing
operations may require OS support. SDR/LoRa/radio require suitable external
hardware and drivers, commonly on a separate Linux node or through a qualified
bridge. NFC and infrared require corresponding device hardware and APIs.
The core runtime reports missing adapters, permissions or hardware as
unavailable; it must never simulate them or claim that a specification is
already implemented.

The Transport Layer is part of GAL-NET and is consumed by P2P/mesh, relays,
VPN-like tunnels and onion routing. GAL-NET provides authenticated,
policy-scoped connectivity to Agent Civilization, Swarm Intelligence,
Distributed Galaxy Node Civilization and Autonomous Self-Development. These
channels enable the civilization's distributed existence but do not bypass
domain ownership, authorization, identity or security boundaries. Galaxy
Network remains independent of SimulationKernel.

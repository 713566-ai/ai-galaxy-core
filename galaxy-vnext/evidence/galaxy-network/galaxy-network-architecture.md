# Galaxy Network (GAL-NET) — Architecture Specification

- **Purpose:** Define the architecture, interfaces, protocols, node-owner consent, platform constraints and staged implementation roadmap for `GAL-NET` (Domain #11): an independent P2P/mesh, Galaxy VPN and Tor-like onion-routing network. This is an architecture document, not an implementation and not a claim that a working network exists.
- **Date:** 2027-01-01
- **Source data:** Canonical repository contracts read on 2027-01-01: `docs/GLOBAL_MASTER_PLAN.md` (plan v1.2, domain #11, independent network principle), `docs/ARCHITECTURE_OVERVIEW.md` (planes, network independence and modes, DNC-01), `docs/SUBSYSTEM_SPECIFICATIONS.md` (`GAL-NET`, `DNC-01`, `NET-01`, `NET-02`, `NET-03`), `docs/SUBSYSTEM_CATALOG.md`, `docs/FEATURE_REGISTRY.md`, `docs/INTERACTION_AND_INTEGRATION_MAP.md`, `docs/DEPENDENCY_GRAPH.md`. Repository inspection on 2027-01-01 found no `GAL-NET` runtime implementation in `galaxy-vnext`; historical legacy network files are not adopted. No live network test was run and no privileged infrastructure was used.
- **Related sources:** `evidence/galaxy-network/galaxy-network-components.json`, `galaxy-network-protocols.json`, `galaxy-network-limitations.json`, `galaxy-network-node-consent.json`, `galaxy-network-roadmap.json`, `galaxy-network-manifest.json`; prior evidence directories `evidence/step1-automation/` and `evidence/targeted-closure/` were read only for format/context and were not modified.
- **Evidentiary status:** `DOCUMENT_READY` (architecture specification only). Implementation status: `NOT_IMPLEMENTED`. Live multi-node qualification: `BLOCKED` (requires Linux VPS/other nodes, privileged networking where applicable, real owner consent and independent security/governance review).
- **SHA-256:** `e14e9f46f8e9242c4b872ddad05b43e196313b46a2b8e6b6b95dc82bdcecdec0` (SHA-256 over this document with this metadata line removed; full-file SHA-256 is recorded in galaxy-network-manifest.json)

## 1. Scope, Authority and Non-Claims

### 1.1 Purpose

`GAL-NET` is the independent network substrate of Galaxy. It must provide:

1. an authenticated P2P/mesh network with peer discovery, route selection, NAT traversal, relays and recovery (`NET-01`);
2. a separate Galaxy VPN mode for protected tunnels between enrolled devices, gateways and private segments (`NET-02`);
3. a separate Galaxy Tor-like onion-routing mode with multi-hop circuits, layered encryption, entry/middle/exit relays, rotation and failure replacement (`NET-03`);
4. shared network identity, key lifecycle, trust, consent, audit and abuse boundaries that satisfy `DNC-01` (`F-NODE-001`–`F-NODE-005`).

### 1.2 Non-claims and constraints

- This document is **not** an implementation, not a deployment and not a verified capability. It does not claim `VERIFIED`, live multi-node behavior, anonymity, unlinkability, availability or censorship resistance.
- `GAL-NET` must not import `SimulationKernel` and must be able to start, persist, recover and expose status without `GAL-CORE`.
- `GAL-NET` is the authoritative owner of Galaxy Network node identity records, public-key bindings, identity status, peer/DHT records, capability/service advertisements, relay records, routes, topology, circuits and transport health. `SHARED-INFRA` may store or operate private key material and cryptographic operations only under authenticated, scoped, auditable owner/GAL-NET authorization; it is not an identity authority.
- Node owners control enrollment, routine key rotation, recovery, resource grants and revocation. This document does **not** create a governance authority, delegation, approval or emergency role. Any future "delegated GAL-NET incident/security authority" must be established by a real, separate governance instrument with documented scope and audit; until then, only the node owner can revoke.
- VPN and onion routing are **different modes** with separate interfaces, protocols, security models, limitations, policies and test suites. They are not one conditional protocol switched by a flag. The mesh is the base peer substrate and is not an anonymity layer.
- No existing status is changed: Section 9 is not closed, historical A1 remains `BLOCKED_ARTIFACT_NOT_PERSISTED`, G3/D2/Sandbox constraints remain, `DEV-009`/`DEV-010` are not started, `APPROVED_SUITES` and `persistent-storage-manifest.json` v6 are untouched.
- A real end-to-end deployment requires external infrastructure and real owner/governance/user actions; until then implementation remains `NOT_IMPLEMENTED` and any live claim is `BLOCKED`.

### 1.3 Normative references

| Reference | Role in this specification |
| --- | --- |
| `GLOBAL_MASTER_PLAN.md` §4, §5 | Domain #11 scope and independent-network principle. |
| `ARCHITECTURE_OVERVIEW.md` §1, §1A, §4 | Plane separation, node identity authority boundaries, mode separation. |
| `SUBSYSTEM_SPECIFICATIONS.md` `GAL-NET`, `DNC-01`, `NET-01`, `NET-02`, `NET-03` | Normative contracts and acceptance expectations. |
| `FEATURE_REGISTRY.md` `F-NET-001`–`F-NET-004`, `F-NODE-001`–`F-NODE-005` | Feature identifiers in `SPECIFIED` lifecycle only; no implementation implied. |
| `DATA_OWNERSHIP.md`, `DEPENDENCY_GRAPH.md` | Ownership and dependency boundaries. |

## 2. Architecture Overview

### 2.1 Logical decomposition

```
                       +--------------------------------------+
                       |        GAL-NET control plane         |
                       |  node identity/key lifecycle         |
                       |  discovery/DHT + signed records      |
                       |  topology/health + mode route policy |
                       |  node-owner consent + audit/abuse    |
                       +------------------+-------------------+
                                          |
             +----------------------------+----------------------------+
             |                            |                            |
     +-------v--------+          +--------v---------+          +-------v--------+
     | P2P/Mesh mode  |          | Galaxy VPN mode  |          | Onion mode     |
     | NET-01         |          | NET-02           |          | NET-03         |
     | peer paths,    |          | VPN client +     |          | entry/middle/  |
     | relays, NAT    |          | gateway, virtual |          | exit relays,   |
     |                |          | interface/routes |          | layered cells  |
     +-------+--------+          +--------+---------+          +-------+--------+
             |                            |                            |
             +----------------------------+----------------------------+
                                          |
                       +------------------v-------------------+
                       | Shared cryptographic transport +     |
                       | platform adapters (candidate)        |
                       | Termux user-space / Linux VPS /      |
                       | Android VpnService app boundary      |
                       +--------------------------------------+
```

Shared primitives are limited to identity verification, signed-record framing, cryptographic suites (with mode-specific context/domain separation), local durable storage and platform socket adapters. Mode behavior, interfaces, policy, relay eligibility, key usage context, threat model and conformance tests remain separate.

### 2.2 Mode separation matrix

| Dimension | P2P/Mesh (`NET-01`) | Galaxy VPN (`NET-02`) | Onion (`NET-03`) |
| --- | --- | --- | --- |
| Primary purpose | Authenticated peer/service connectivity and routing | Protected tunnel from enrolled client/device/site to authorized gateway/private segment | Multi-hop circuit for reduced linkage; local opt-in proxy or tunneled egress |
| Separate interface | `MeshService` | `VpnModeService` (`vpn.*`) | `OnionModeService` (`onion.*`) |
| Protocol profile | Signed peer handshake, mesh route frames, store-and-forward relay | WireGuard-compatible tunnel profile (candidate baseline) with per-peer identity binding and mode context | Tor-like telescoping layered cells across entry/middle/exit relays (candidate baseline) |
| Relay eligibility | Owner-consented mesh relay/NAT helper | Explicitly enrolled gateway with owner-approved routes/egress | Owner-consented entry/middle/exit relay with role-scoped policy |
| Address/privacy model | Node IDs; peers see peer/route metadata | Gateway and endpoints see traffic metadata within tunnel boundaries; gateway sees destination | Each hop sees only adjacent-hop information; observer/correlation risks remain |
| Anonymity claim | None; explicitly not an anonymity layer | None; protected transport only | Partial linkage reduction only; no absolute anonymity/global-observer resistance promise |
| Failure behavior | Direct path fallback, relay switch, topology refresh | Reconnect, mode-scoped kill-switch, route/DNS re-evaluation | Circuit rebuild/rotation; fail closed for leaked destination policy |
| Owner consent scope | mesh-relay capability | vpn-gateway routes/egress/segments | onion-entry / onion-middle / onion-exit roles; exit policy |
| Primary platform constraints | Termux outbound sockets acceptable; inbound/CGNAT needs relay; Linux VPS for public reachability | Android needs `VpnService` app or privileged root for TUN; Linux VPS root/NET_ADMIN for TUN, forwarding and NAT | Termux can host client-side SOCKS proxy; relays need stable bandwidth/VPS; `VpnService` needed for per-app tunnel |

No shared `mode`-conditioned packet handler is permitted: selection is by explicit service interface and policy pipeline. A request for VPN cannot silently traverse onion mode, and vice versa.

## 3. Components and Interfaces

The authoritative machine-readable component list is `galaxy-network-components.json`. Summary:

| Component | Responsibility | Primary interface boundary | Mode binding |
| --- | --- | --- | --- |
| `GN-C01` Node Identity & Key Lifecycle | Authoritative node identity record, key rotation, revocation status; no private-key export | `identity.enroll/rotate/revoke/resolve` | Shared substrate (all modes) |
| `GN-C02` Discovery, DHT & Signed Records | Signed, expiring peer/capability/service/relay descriptors, bootstrap alternatives, selective disclosure | `discovery.publish/lookup/subscribe` | Shared substrate; mode-scoped records |
| `GN-C03` Authenticated Transport & Framing | Node-authenticated encrypted sessions, replay protection, stream/relay framing; domain-separated mode suites | `transport.open/accept/close` | Shared primitives; separate mode profiles |
| `GN-C04` Relay & NAT Traversal | Consented NAT traversal and store-and-forward/packet relay; mode-scoped relay caps | `relay.offer/forward/close` | `relay` role for mesh/VPN/onion as separately granted |
| `GN-C05` Topology, Route Selection & Recovery | Health-aware topology, separate `mesh`/`vpn`/`onion` route planners, failover, partition handling | `routing.planMesh/planVpn/planOnionPath/observeHealth` | Separate per-mode planners |
| `GN-C06` Node-Owner Consent & Revocation | Verify, record, enforce and revoke per-role owner grants; fail closed without valid grant | `consent.grant/verify/revoke/status` | Required for all relay/gateway/exit roles |
| `GN-C07` Galaxy VPN Mode | Enrolled VPN client/gateway, tunnel lifecycle, virtual interface/routes/DNS policy, leak controls (separate from onion) | `vpn.establish/status/rotate/revoke` | `vpn` only |
| `GN-C08` Onion Mode & Circuits | Entry/middle/exit relay roles, layered cells, circuit build/use/rotate/teardown (separate from VPN) | `onion.buildCircuit/openStream/rotate/teardown` | `onion` only |
| `GN-C09` Audit, Health, Abuse & Isolation | Tamper-evident local audit, health/telemetry minimization, abuse reporting, safe shutdown, isolation boundaries | `audit.append/export`, `health.status`, `abuse.report` | Shared operations; mode-scoped policies |

### 3.1 Key interface contracts (normative shape; not implemented)

All contracts are versioned and return signed/authenticated records. Private keys never cross the storage boundary in plaintext and are never exported.

```text
identity.enroll({ownerProof, nodePubKey, suite, profileDigest})
  -> {nodeId, identityRecord, status:"enrolled"|"rejected", reason?}
identity.rotate({nodeId, ownerProof, oldKeyProof, newPubKey})
  -> {identityRecord, transitionWindow, status}
identity.revoke({nodeId, actor, proof, reason, sequence})
  -> {revocationRecord, status:"revoked"|"rejected"}
identity.resolve({nodeId}) -> {identityRecord, status, revocation?}

discovery.publish({nodeId, signedAdvertisements, ttl}) -> {accepted, recordIds}
discovery.lookup({kind, scope, mode, filter}) -> {signedRecords, provenance, cached}
discovery.bootstrap({endpoints, signedInvitation?}) -> {session, peers, degraded?}

consent.grant({nodeId, ownerProof, roles, scope, quotas, dataClasses, egress, validFrom, expiresAt})
  -> {grantId, signedGrant, sequence}
consent.verify({grantId, nodeId, requiredRole, mode, destination?, dataClass?, now})
  -> {valid:boolean, reason, grantDigest}
consent.revoke({nodeId, actor, proof, grantId, reason, sequence})
  -> {revocationRecord, propagationStatus}
consent.status({nodeId}) -> {activeGrants, revokedGrants, sequence}

vpn.establish({profileId, gatewayDescriptor, routes, dnsPolicy, leakPolicy})
  -> {tunnelId, localInterface, assignedAddresses, state}
vpn.status({tunnelId}) -> {state, bytes, lastHandshake, routes, leaksDetected}
vpn.revoke({tunnelId, reason}) -> {state:"closed", drained?}

onion.buildCircuit({purpose, hops, exitPolicy, dataClass, maxAgeSec, maxBytes})
  -> {circuitId, hopCount, guardId?, expiry}
onion.openStream({circuitId, destination, port}) -> {streamId, state}
onion.rotate({circuitId, reason}) -> {oldCircuitId, newCircuitId?, state}
onion.teardown({circuitId, reason}) -> {state, cellsDiscarded}
```

### 3.2 Persistence and ownership

`GAL-NET` owns its node identity records (public bindings/status only where keys are held externally), peer/DHT records, signed consent grants/revocations, relay descriptors, topology/health, VPN tunnel metadata and onion circuit/descriptor metadata in its own durable store. Private key material stays in node-local secure storage or SHARED-INFRA custody under owner/GAL-NET authorization. Audit logs are append-only with hash chaining and bounded retention. No SimulationKernel state is required.

## 4. Identity, Discovery, Transport and Routing

### 4.1 Node identity and key lifecycle

- **Node ID:** derived from the canonical public-key binding and cryptographic suite, not from IP address, process, device model or current role. Candidate baseline: Ed25519 signing key plus X25519 key-agreement key; `nodeId = SHA-256("galaxy-node-id-v1" || suite || canonicalPubKeyBundle)`.
- **Enrollment:** node owner authorizes key creation/enrollment with proof of control (local owner signature over challenge and profile digest, or out-of-band invitation-bound proof on a VPS). `GAL-NET` issues the authoritative identity record and binds it to an owner key fingerprint. No implicit enrollment by network presence.
- **Rotation:** old key signs the new key binding, owner authorizes the transition, and both keys are accepted only within a bounded overlap window; peers cache status with explicit expiry and must verify revocation/status freshness.
- **Revocation/compromise:** signed revocation increments a monotonic sequence; peers reject revoked keys, invalidate sessions/tokens/circuits, and require owner-verified recovery for replacement keys. Emergency revocation by a delegated incident authority is not assumed to exist in this document.
- **Key custody:** node-local encrypted storage where feasible; on Android/Termux without root, this is application-private storage or an explicit external helper; hardware-backed custody is a `SHARED-INFRA` integration boundary, not claimed here.

### 4.2 Discovery and signed records

- Discovery stores signed, versioned, expiring records: node profile, capabilities/services, relay descriptors, consent-grant references, route/health hints. Exact capacity/location fields are private by default and selectively disclosed.
- Bootstrap and lookup work through replaceable mechanisms: signed invitations, out-of-band known-peer exchange, cached known peers, and one or more independent rendezvous/DHT endpoints. No single bootstrap or coordinator is a required global authority.
- Records are authenticated against the node’s current identity key, carry monotonic sequence/expiry, and are rejected on invalid signature, stale sequence, expired TTL or revoked identity.
- Selective disclosure uses scoped advertisement topics; nodes must not publish private owner data, exact home location or unrestricted capability inventory.

### 4.3 Transport and framing

- **Candidate cryptographic baseline (requires independent security review):** X25519 key agreement, Ed25519 signatures, HKDF-SHA-256 key derivation, ChaCha20-Poly1305 AEAD, transcript-bound handshake authentication, explicit protocol version and mode context labels (e.g., `galnet-mesh-v1`, `galnet-vpn-v1`, `galnet-onion-v1`). Exact algorithm finalization is a governance/security-review gate, not an implementation claim.
- **Authentication:** every session binds the remote node identity key and verifies current identity status (not revoked/expired). Replay protection uses monotonic counters/sliding windows; rekeying is bounded in time and bytes; errors fail closed without leaking key material.
- **Framing:** length-prefixed, versioned frames with flow control, keepalive, maximum frame/cell sizes and idle timers. Relay and onion frames use distinct format identifiers so a VPN packet parser cannot accept onion cells and vice versa.
- **Metadata:** transport encryption does not hide all metadata (endpoint IPs, timing, volume). Each mode documents its own metadata exposure.

### 4.4 Relay, NAT traversal and routing

- Relays are replaceable, owner-consented roles. They never act as an implicit global authority. A relay advertisement includes signed descriptor, supported roles (`mesh-relay`, `vpn-gateway`, `onion-entry`, `onion-middle`, `onion-exit` are separately granted), limits, consent grant ID/generation and expiry.
- NAT traversal may use outbound rendezvous/relay/punching where platform allows. Mobile carriers/CGNAT may make inbound paths impossible; the architecture therefore requires outbound-capable relay fallback.
- `GN-C05` owns three separate planners: mesh path selection (latency/health/trust/relay), VPN route/segment policy (authorized gateway, private routes, DNS, kill-switch) and onion path selection (eligible relays, hop diversity, exit policy, guard persistence). Cross-mode fallback requires explicit policy and authorized grant; it is never silent.
- Recovery handles churn, partition/rejoin, stale records, duplicate identities, revoked peers and relay failure with health-aware re-planning and bounded retries.

## 5. Node-Owner Consent (Mandatory Mechanism)

Consent is a mandatory, enforced precondition for relay, VPN gateway and onion relay roles, and for any shared network resource. Detailed schemas and lifecycle are in `galaxy-network-node-consent.json`.

1. **Verification.** The node owner is identified by an owner key bound at enrollment. A grant is accepted only with a valid owner signature (or scoped delegated owner proof) over the canonical grant payload containing node ID, roles, allowed modes, destinations/egress policy, data classes, quotas/rate/concurrency, validity window/TTL and policy version. For local devices the owner approves interactively; for a VPS the owner signs an offline/out-of-band enrollment grant. No node is assumed to have consent by default, and no "everyone is a relay" default exists.
2. **Recording.** The signed grant is stored in the node’s durable append-only consent store with a monotonic sequence and hash chain. The grant ID/digest and expiry are referenced in signed advertisements. Every admission decision (session/circuit/tunnel) verifies signature, scope, expiry and revocation state; audit records actor, grant ID, sequence, reason and outcome without payload content.
3. **Revocation.** The owner can revoke at any time with a signed revocation record and next sequence. The node enforces it locally first: stop accepting new work, close affected tunnels/circuits/sessions, fence in-flight work under the documented drain policy, and publish revocation to peers/discovery. Peers reject the grant when they see a revocation or its TTL expires and re-verify on refresh; onion circuits containing the revoked relay are torn down/replaced; VPN tunnels through it are closed. Re-enrollment or key replacement requires owner-verified proof.
4. **No consent / invalid consent behavior.** Fail closed: do not advertise the role, do not select the node in any route planner, refuse forwarding/gateway/circuit participation, and do not retain or process payload data. Expired grants are treated as absent for new sessions. Existing sessions stop at the boundary defined by the policy (no silent continuation). Galaxy may never commandeer idle capacity.
5. **Security/governance linkage.** Consent records are authorization evidence for local enforcement and audit; they do not grant legal permission for unlawful traffic or external actions. Exit relay abuse policy, jurisdiction constraints, retention and emergency revocation delegation require real governance/legal determinations before production; this document fabricates none.

## 6. Galaxy VPN Mode (`NET-02`)

**Purpose and use cases.** Connect an enrolled device/site to an authorized gateway and private segment over an encrypted tunnel; site-to-site and device-to-site links; protected transport over untrusted access networks. VPN is **not** anonymity.

- **Separate interface:** `VpnModeService` (`vpn.establish/status/rotate/revoke`). No onion circuit call paths.
- **Candidate protocol baseline:** WireGuard-compatible Noise_IKpsk2-style handshake with X25519/ChaCha20-Poly1305 and per-peer static identity bound to a `GAL-NET` node identity; final protocol profile requires security review. Tunnel carries IP packets over a virtual interface; gateway enforces route/ACL policy per enrolled peer.
- **Security requirements:** mutual peer/gateway authentication, forward secrecy, key rotation, replay protection, tunnel-scoped kill-switch, DNS policy enforcement, IPv4/IPv6 leak prevention, least-privilege routes, gateway access policy, audit and revocation. Gateway operator can observe metadata and allowed traffic; this is explicit in policy.
- **Limitations:** Android/Termux cannot create a system TUN interface or change routes without root; a real Android VPN requires an app using `VpnService` and explicit user permission, which is outside a plain Termux process. Linux VPS gateway needs root or `CAP_NET_ADMIN` for TUN, forwarding, NAT/firewall and DNS; requires public reachability/ports, bandwidth, DDoS and abuse controls. VPN does not hide destination from the gateway or provide anonymity. Reconnect and network-change behavior differ across mobile doze/NAT.
- **Platforms:** Linux VPS (preferred gateway/relay endpoints, kernel or user-space WireGuard); Android via dedicated `VpnService` app + user consent; Termux user-space client may only provide local proxy/limited tunnel without system-wide routing unless a privileged helper or external app exists; other nodes with TUN and UDP support.

## 7. Galaxy Onion Routing Mode (`NET-03`)

**Purpose and use cases.** Reduce linkage between client and destination by routing through multiple independently operated relays with layered encryption; local opt-in SOCKS5/proxy or explicitly tunneled application traffic. Onion reduces some linkage; it does not guarantee anonymity or defeat a global observer.

- **Separate interface:** `OnionModeService` (`onion.buildCircuit/openStream/rotate/teardown`), plus local `SOCKS5` listener for opted-in applications. No VPN `vpn.*` operations.
- **Multi-hop routing and circuits.** A circuit contains at least entry (guard), middle and exit hops selected from signed relay descriptors. Candidate baseline uses fixed-size cells with telescoping circuit construction (X25519 per-hop keys, ChaCha20-Poly1305, HKDF-SHA-256, Ed25519 relay signatures). Each relay receives only adjacent-hop routing information and removes/applies its layer; exit enforces its published exit policy. Circuit IDs are local to each hop; padding/flow-control policy is specified for review.
- **Route rotation.** Circuits expire by max age/bytes; `onion.rotate` builds a replacement, switches new streams only after successful build (if policy allows make-before-break), and drains old streams under bounded timeout. Failed relays trigger circuit failure handling and re-selection with hop diversity constraints. Guard/entry persistence is configurable to reduce route fingerprinting; exit/middle selection enforces AS/subnet/region diversity where observable.
- **Security/threat model.** Entry/exit observation, colluding/Sybil relays, traffic correlation, timing/volume analysis, endpoint compromise, malicious exit, DNS/application leaks, route fingerprinting, denial of service and relay abuse. Default fail-closed policies: no direct DNS/application bypass when onion mode is requested, explicit exit policy, no silent clear-net fallback, restricted local proxy binding, audit without logging destinations.
- **Limitations.** Higher latency/lower throughput than VPN; mobile battery/doze/network churn and CGNAT make relays poor on Termux; exit relay operation has legal/abuse exposure; UDP and arbitrary application protocols need explicit exit support; anonymous use is not guaranteed against global observers, colluding relays or compromised endpoints. Android per-app traffic capture requires `VpnService`; plain Termux client is limited to proxy-aware applications unless a separate Android app exports a tun-based local interface. Linux VPS is the preferred relay/exit environment with bandwidth and abuse handling.
- **Platforms:** Termux (client proxy mode; constrained relay experiment only with owner consent and battery/bandwidth policy), Linux VPS (entry/middle/exit relays with systemd, monitoring, egress policy), Android `VpnService` app for per-app/device tunnel, other nodes with UDP/TCP outbound + stable relay capacity.

## 8. Platform Compatibility and Infrastructure Boundaries

| Capability | Android/Termux (no root) | Android VpnService app (user permission) | Linux VPS / container |
| --- | --- | --- | --- |
| User-space sockets/daemons (Node.js/Go candidate) | Yes (subject to background/doze/battery policy) | Yes in app process | Yes |
| Node identity/signing, local durable consent store | Yes, app-private/encrypted storage subject to platform; no hardware-backed claim from Termux alone | Yes, Android Keystore possible if implemented | Yes, OS perms/TPM optional |
| Outbound peer connections, local SOCKS proxy | Yes | Yes | Yes |
| Inbound public listener / NAT traversal | Unreliable behind CGNAT/mobile NAT; outbound-only + relay fallback required | Same network constraints; app foreground/background rules apply | Yes with public IP/firewall; container needs published ports |
| System TUN / route / DNS changes | No without root; root changes device security posture and is not baseline | Yes via `VpnService` with explicit user approval | Yes with root/`CAP_NET_ADMIN` (`tun`, routes, nftables/iptables, forwarding) |
| VPN gateway/NAT/private segments | Not viable as no-root Termux baseline | Not a server gateway role | Yes with privileges and provider terms |
| Onion client proxy | Yes (proxy-aware apps only) | Yes + per-app/device capture | Yes |
| Onion relay/exit | Constrained: background limits, quotas, NAT; owner consent required | Not recommended as server role | Preferred: stable bandwidth/ports, monitoring, abuse process |
| Multi-node qualification | Cannot prove alone | Cannot prove alone | Required (plus at least one distinct platform/network path) |

Boundary tests are listed in `galaxy-network-limitations.json`; all are `NOT_RUN` in this document. They include local protocol/crypto/negative tests, consent/revocation tests, multi-host NAT/partition tests, VPN leak/kill-switch tests on both Linux and VpnService, onion circuit/rotation/correlation/exit-policy tests, abuse/fault injection and independent security review. Localhost-only tests cannot prove distributed or privacy properties.

## 9. Security, Operations and Failure Handling

- **Isolation:** mode policy engines, packet/cell parsers and key-context labels are isolated; untrusted relay input is validated with bounds before allocation; resource limits prevent amplification/DoS. `GAL-NET` does not expose SimulationKernel or filesystem authority to remotes.
- **Audit:** append-only, hash-chained local audit for identity lifecycle, consent grant/revoke, gateway/circuit admissions, policy denials, abuse reports and administrative actions; no payload logging by default. Audit export redacts private keys and personal data.
- **Abuse/exit policy:** relay operators publish exit policy and abuse contact; abuse reports flow to the responsible operator through a defined channel; illegal traffic policy and jurisdiction require separate legal/governance review before operation.
- **Recovery/safe shutdown:** fail-closed on malformed records, revoked identity or invalid consent; drain/close tunnels and circuits; preserve durable identity/consent/audit with crash-safe writes; restart re-verifies local consent and revocation before advertising. Unknown integrity/authority state does not proceed.
- **Key compromise:** quarantine/revoke, invalidate sessions/circuits, propagate status, owner-verified re-enrollment, audit review of affected workloads/data.

## 10. Implementation Roadmap Summary

The phased plan is machine-readable in `galaxy-network-roadmap.json` with separate VPN and onion tracks:

1. `p2p` — architecture/specification freeze, identity/consent/transport foundation and local protocol tests (autonomous drafting/local prototype only under explicit task scope; security review required).
2. `p2p`/`relay` — discovery, mesh routing, NAT/relay with mandatory owner consent; requires multi-node/Linux VPS validation.
3. `vpn` — specification/threat-model review → client/gateway implementation and local validation → multi-node/Linux gateway + Android `VpnService` leak/route qualification → release gate.
4. `onion` — specification/threat-model review → relay/circuit implementation and local validation → multi-node security, correlation/leak, exit-policy and abuse qualification → release gate.

No phase is marked complete by this document. Implementation, distributed qualification, infrastructure provisioning and governance/security approvals remain required.

## 11. Evidence and Integrity

All artifacts in `evidence/galaxy-network/` include purpose, date, source data, related sources, evidentiary status and a self-digest. Full-file SHA-256 values are recorded in `galaxy-network-manifest.json`; `sha256sum -c galaxy-network-artifacts.sha256` and `sha256sum -c galaxy-network-manifest.sha256` verify integrity. This directory is the only evidence directory written for Task 3; prior evidence directories and `persistent-storage-manifest.json` v6 were not modified.

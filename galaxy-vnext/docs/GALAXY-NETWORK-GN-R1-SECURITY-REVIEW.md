# GAL-NET GN-R1 Security Review Package

**Review stage:** GN-R1 — specification, threat-model and data-flow freeze  
**Status:** prepared for independent security/governance review; NOT APPROVED  
**Baseline inspected:** 2027-01-01  
**Scope:** P2P/mesh (NET-01), with VPN (NET-02) and onion (NET-03) treated as separate future modes.

This package is a review input, not an approval, implementation authorization, deployment record or capability claim. The protected architecture/evidence files under evidence/galaxy-network/ are intentionally unchanged.

## 1. Required review decision

The independent reviewer and authorized governance/owner representatives must decide whether the threat model, identity ownership, discovery trust, transport suite, relay consent and mode boundaries are sufficiently specified to authorize the bounded GN-R2 local prototype. A reviewer must record findings, severity, evidence, required remediation and a signed/attributable disposition. The author of this package cannot approve their own work.

No public listener, public relay, gateway, exit node, external infrastructure, real owner key, or production use is authorized by this document.

## 2. Assets and security objectives

| Asset | Security objective |
|---|---|
| Node identity and signing key | Authenticity, owner control, rotation, revocation, recovery; no private-key export |
| Owner consent grants | Explicit role/scope/expiry/quota; durable audit; immediate local revocation |
| Peer and service descriptors | Authenticity, freshness, bounded visibility, provenance and revocation awareness |
| Session keys and payloads | Mutual authentication, forward secrecy, AEAD integrity, replay resistance and rekey |
| Relay/gateway resources | Default-deny admission, consent validation, quotas, abuse controls and bounded resource use |
| Topology and route metadata | Minimize disclosure; document what each peer/relay/observer learns |
| VPN routes/DNS/IP packets | Strict route authorization and leak prevention; VPN is not anonymity |
| Onion circuits/cells | Per-hop knowledge minimization; explicit correlation/collusion limits; no absolute anonymity claim |
| Local state and audit | Crash consistency, rollback/tamper detection, retention and owner-only access |

## 3. Adversaries and trust boundaries

Threat actors include unauthenticated Internet senders, malicious authenticated peers, Sybil identities, compromised peers, malicious or colluding relays, malicious bootstrap/rendezvous operators, hostile access-network observers, compromised endpoints, local malware with filesystem access, and operators attempting to exceed an owner's consent.

Trust boundaries:
1. Owner/device ↔ node identity and consent store.
2. Local process ↔ key custody/storage.
3. Bootstrap/invitation/DHT ↔ signed peer records.
4. UDP/TCP socket ↔ authenticated transport session.
5. Origin ↔ each relay hop ↔ destination.
6. Mesh mode ↔ VPN mode ↔ onion mode (strict parser and key-domain separation).
7. Galaxy subsystem ↔ GAL-NET APIs (no Kernel ownership or implicit authority).
8. Local user-space process ↔ privileged Android VpnService/Linux TUN adapter.

## 4. Mode-specific threat model

### 4.1 P2P / mesh (NET-01)

Threats: forged or replayed advertisements; endpoint substitution; Sybil/flooding; stale/revoked identity; bootstrap compromise or outage; partition/rejoin and churn; malicious route advertisement; relay denial or traffic manipulation; UDP spoofing; metadata exposure; resource exhaustion.

Required controls: signed versioned records with monotonic sequence and expiry; current identity/revocation lookup; invitation and multiple replaceable bootstrap paths; bounded DHT/cache and rate quotas; explicit provenance; route validation and loop/hop bounds; consent-gated relays; authenticated transport; partition/rejoin reconciliation; no anonymity claim.

### 4.2 Galaxy VPN (NET-02) — separate protocol and review

Threats: compromised gateway/client; gateway visibility; unauthorized segment/egress; IPv4/IPv6/DNS leaks; route races; tunnel drop; kill-switch failure; key theft; stale gateway grant; MTU/fragmentation and reconnect issues.

Required controls: dedicated VPN service/interface and parser; owner-signed gateway/route grants; gateway pinning; least-privilege routes; fail-closed kill-switch; explicit IPv4/IPv6/DNS leak tests; bounded rekey/reconnect; no onion fallback; separate acceptance suite. Android system tunnel requires a dedicated VpnService app and explicit OS permission; plain Termux is not sufficient.

### 4.3 Onion (NET-03) — separate protocol and review

Threats: entry/exit collusion; Sybil relay capture; traffic correlation/timing/volume; malicious exits; circuit fingerprinting; route leaks; circuit replay/build manipulation; resource exhaustion; compromised client.

Required controls: layered authenticated encryption with per-hop keys; fixed-size/versioned cells; telescoping circuit establishment; each relay learns only adjacent hops; circuit rotation/rebuild and exit policy; isolation from VPN/mesh parsers and keys; explicit limitations against global observers and collusion. No absolute anonymity claim.

## 5. Code-to-spec review findings (current branch inspection)

These findings describe the currently present prototype code; they do not waive the GN-R1 gate.

| ID | Severity | Finding | Required disposition before the affected capability is accepted |
|---|---|---|---|
| R1-F01 | Critical | Current node identity is an Ed25519 key identity, but the specified owner-bound enrollment, owner proof, key rotation, revocation and recovery lifecycle are not implemented. | Implement and independently review GN-C01 owner binding and durable revocation before accepting enrollment or relay roles. |
| R1-F02 | Critical | Relay forwarding policy is a local callback. It is not the specified durable owner-signed consent grant, scope/quota lease, revocation store or hash-chained audit. | Keep forwarding default-deny; do not advertise public relay readiness; implement GN-C06 and test grant/expiry/revoke before enabling owner-consented roles. |
| R1-F03 | High | Current peer discovery is signed UDP advertisement to configured seed endpoints; it is not DHT, invitation exchange, selective disclosure or replaceable bootstrap orchestration. | Specify bootstrap provenance, request/response semantics, peer gossip/DHT and cache ownership; prove bootstrap loss and malicious-record handling. |
| R1-F04 | High | Discovery admission accepts a self-signed node identity without a current owner enrollment/revocation assertion. | Treat peers as cryptographically self-consistent but untrusted candidates until identity enrollment/trust policy exists. |
| R1-F05 | High | The current ANNOUNCE handler replies only when a peer is new. It has no explicit request/response message distinction; naively replying to every refresh would create response loops. | Before changing behavior, define nonce-correlated DISCOVERY_REQUEST/RESPONSE with bounded retries, anti-amplification and duplicate suppression. |
| R1-F06 | High | The transport implementation currently uses X25519/HKDF-SHA-256/AES-256-GCM, while the architecture lists a candidate X25519/HKDF-SHA-256/ChaCha20-Poly1305 suite and leaves final selection to independent cryptographic review. | Reviewer must select/approve a concrete suite and transcript/domain-separation profile; add rekey/time/byte limits and downgrade tests. |
| R1-F07 | High | The current SecureChannel is a point-to-point UDP session. It does not implement the specified length-prefixed stream framing, general transport abstraction, persistent key lifecycle or cross-mode suite negotiation. | Keep current implementation labelled prototype; specify independent transport profiles and parsers before VPN/onion reuse. |
| R1-F08 | High | Relay forwarding requires origin to establish a direct SecureChannel with the final destination first; relay metadata remains visible to participating relays. | Do not claim NAT traversal or anonymity. Design rendezvous/relayed handshake separately; onion mode requires per-hop layered encryption, not this relay wrapper. |
| R1-F09 | Medium | Peer advertisements contain self-asserted host/port endpoints; source endpoint and advertised endpoint are not reconciled into a validated NAT mapping. | Define endpoint validation, observed-address handling, rebinding and NAT candidate checks. |
| R1-F10 | Medium | UDP ingress does not yet demonstrate protocol-wide per-source admission quotas for ANNOUNCE and handshake traffic. | Add bounded parsing, per-source/per-identity rate limits, anti-amplification and resource-exhaustion tests. |
| R1-F11 | Medium | The current transport is IPv4 UDP only; no TCP/IPv6 fallback, stream framing or network-change recovery qualification is present. | Document staged transport support and test address-family/network-change behavior before broad compatibility claims. |
| R1-F12 | Medium | Current replay windows and peer nonce cache are in-memory and session-scoped; restart/identity rollback and durable monotonic sequence semantics are not established. | Define restart/replay semantics, persistent revocation sequence and storage rollback detection. |

## 6. Data-flow and retention questions requiring explicit answers

1. Which peer descriptor fields are public, selectively disclosed, invitation-only or private?
2. Which bootstrap/cache/DHT operators can correlate node identity, IP address, capabilities and query timing?
3. What is retained locally for peer records, endpoint history, failed handshakes, relay admission and revocation, and for how long?
4. How are stale or revoked records invalidated across disconnected partitions?
5. What metadata is visible to each mesh peer, VPN gateway, onion relay, exit and access-network observer?
6. How are consent grants and revocation distributed when a node is offline?
7. What is the recovery process after owner-key loss, filesystem rollback or suspected key compromise?
8. What exact log redaction rules prevent payload, key, token and sensitive destination leakage?

## 7. Mandatory negative and adversarial tests

- Invalid signature, wrong node ID/key binding, unknown protocol version and unsupported suite.
- Expired/future-dated records, sequence rollback, duplicate nonce, replay after restart and revoked key.
- Seed outage, one bootstrap compromised, duplicate bootstrap endpoints, malformed DHT records and invitation replay.
- Advertisement flooding, oversized datagrams, amplification attempts, spoofed source endpoint and resource exhaustion.
- Partition/rejoin, peer churn, address rebinding, stale route, route loop and relay disappearance.
- Consent absent, wrong role/mode/scope, expired grant, quota exhausted, owner revocation during active forwarding and offline revocation propagation.
- Cross-mode parser confusion: mesh frames rejected by VPN/onion and vice versa.
- VPN IPv4/IPv6/DNS leak, route escape, tunnel drop and kill-switch.
- Onion path compromise/collusion simulations, circuit replay, cell-size/metadata leakage and circuit replacement.
- Crash during identity/consent/audit writes; tamper/rollback of durable sequence and hash chain.

## 8. Review exit criteria and authorization boundary

GN-R1 may be marked reviewed only when:
- each Critical/High finding has a documented disposition and owner;
- the three mode threat models and metadata/data-flow/retention map are accepted;
- the cryptographic suite decision and key lifecycle are reviewed by an independent qualified reviewer;
- owner-consent and revocation authority boundaries are accepted without inventing a governance body;
- the reviewer records an attributable PASS/CONDITIONAL PASS/FAIL with evidence and unresolved-risk register;
- the authorized owner/governance decision explicitly scopes any GN-R2 local prototype.

Until those conditions are met, GN-R1 remains DOCUMENT_PREPARED_NOT_APPROVED. This file does not authorize public networking, public relay, VPN operation, onion operation or any external infrastructure. GN-R3/GN-R7/GN-R10 distributed qualification still requires distinct external hosts and owner-authorized infrastructure.

## 9. Source references

- docs/GLOBAL_MASTER_PLAN.md — independent network and whole-ecosystem scope.
- docs/SUBSYSTEM_SPECIFICATIONS.md — GAL-NET, NET-01, NET-02, NET-03, DNC-01.
- evidence/galaxy-network/galaxy-network-architecture.md
- evidence/galaxy-network/galaxy-network-components.json
- evidence/galaxy-network/galaxy-network-protocols.json
- evidence/galaxy-network/galaxy-network-limitations.json
- evidence/galaxy-network/galaxy-network-node-consent.json
- evidence/galaxy-network/galaxy-network-roadmap.json
- Current prototype source: network/nodeIdentity.js, network/secureChannel.js, network/index.js, network/relayForwarder.js, and tests/galaxy-network.js.

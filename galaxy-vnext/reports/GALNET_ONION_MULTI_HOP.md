# GAL-NET — Consent-gated onion multi-hop forwarding

**Status:** IMPLEMENTED_AND_CI_VERIFIED.

**Evidence:** GitHub Actions [run 53297327865](https://github.com/713566-ai/ai-galaxy-core/actions/runs/53297327865), conclusion `success`, tested commit `e66474b6f77a728903f160acb4973cb68b4e0d8c`.

Galaxy Network now has an opt-in onion packet router integrated with the
authenticated secure-message transport. Each node can advertise a signed,
ephemeral X25519 onion endpoint key. Relay capability is advertised only when
the local owner consent store grants `onion-relay` in `onion` mode.

Origin packets are built as independent encrypted layers using ephemeral
X25519 Diffie-Hellman, HKDF-SHA256 and ChaCha20-Poly1305. Per-hop circuit IDs
prevent a single stable route identifier from being visible at every relay.
The origin sends only to the first relay; each relay decrypts only its own
layer and forwards to the next peer; the final relay sends the still-encrypted
innermost envelope to the destination. The destination sees the final relay as
its transport peer, not the origin.

Bounds: 1–4 relays, 30-second maximum packet lifetime, 24 KiB plaintext per
layer, bounded replay/rate/in-flight state. Each relay requires owner-signed
consent scoped to its next hop and data class.

The integration tests cover X25519/ChaCha20-Poly1305 round-trip and tamper
rejection, a two-hop mock transport test, and a real four-node UDP loopback
flow across authenticated GalaxyNetwork peers. The real test verifies that
the origin establishes a secure channel only to the first relay, each relay
learns only its next hop, the destination sees the last relay, and the
innermost payload is delivered. Additional cases cover replay rejection,
invalid layer authentication, missing owner consent, signed endpoint
advertisement and runtime opt-in/default-deny configuration.

This is a Tor-like layered forwarding primitive, not Tor and not a complete
anonymity system. Global traffic correlation, timing, packet-size analysis,
directory consensus, guard-node selection, padding, cover traffic and
congestion control are not implemented. It is not an OS-level VPN/TUN tunnel.
No public listener is enabled by this change.

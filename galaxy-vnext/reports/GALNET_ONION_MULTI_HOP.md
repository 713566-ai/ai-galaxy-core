# GAL-NET — Consent-gated onion multi-hop forwarding

**Status:** implementation and loopback regression added; CI verification pending.

Galaxy Network now has an opt-in onion packet router integrated with the
authenticated secure-message transport. Each node can advertise a signed,
ephemeral X25519 onion endpoint key. Relay capability is advertised only when
the local owner consent store grants `onion-relay` in `onion/multi-hop` mode.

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

The integration test covers X25519/ChaCha20-Poly1305 round-trip and tamper
rejection, a real two-hop message flow over authenticated mock peer transport,
adjacent-hop visibility, replay rejection, invalid layer authentication,
missing owner consent, and signed endpoint advertisement.

This is a Tor-like layered forwarding primitive, not Tor and not a complete
anonymity system. Global traffic correlation, timing, packet-size analysis,
directory consensus, guard-node selection, padding, cover traffic and
congestion control are not implemented. It is not an OS-level VPN/TUN tunnel.
No public listener is enabled by this change.

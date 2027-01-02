# GAL-NET — Relay resource-bound hardening

**Status:** IMPLEMENTED_AND_CI_VERIFIED.

**Evidence:** GitHub Actions [run 53294634751](https://github.com/713566-ai/ai-galaxy-core/actions/runs/53294634751), conclusion `success`, tested commit `6184696ac4201527c2038c0940d539448e784d48`.

RelayForwarder now bounds its authenticated-peer fixed-window rate table to
4,096 entries. Buckets expire at the 60-second window boundary; when the table
is full, new peer identities are rejected rather than evicting active state and
allowing rate-limit bypass. Concurrent forwarding/authorization work is
separately capped at 1,024 in-flight packets. Health exposes the in-flight
count.

Regression fills the peer table, verifies overflow rejection and expiry
reclamation, then verifies in-flight saturation rejects before consent/policy
callbacks or forwarding. Existing opaque relay semantics remain unchanged:
this is not onion routing or VPN tunneling.

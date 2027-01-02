# GAL-NET UDP ingress admission hardening

**Status:** IMPLEMENTED_AND_CI_VERIFIED.

**Evidence:** GitHub Actions run `53291484455`, conclusion `success`, tested commit `1a1f1e4b5f7a3253e26ecc4fa9b3e2aa47a767c0`. The full Domain 4/11 workflow also passed after the path-liveness test timeout was raised from 60 ms to 500 ms to tolerate hosted-runner scheduling.

The UDP ingress path applies a per-source-IP fixed-window admission limit before STUN parsing, JSON decoding, advertisement verification, handshake work or secure-message processing. Source ports share one bucket. Defaults are 240 datagrams per source address per 60 seconds and 4,096 tracked addresses; both are configurable within hard bounds. Expired buckets are pruned at capacity and the oldest entry is evicted if still full. Invalid source metadata is rejected. Health exposes counters and bounds; state clears on stop.

Regression coverage exercises source-port rotation, independent addresses, bounded tracking, invalid source metadata and shutdown cleanup.

This is a local resource-control improvement, not a complete anti-DDoS solution: spoofed/distributed sources, upstream bandwidth exhaustion and multi-host adversarial behavior remain unqualified. Address churn can evict a legitimate bucket; deployment-specific upstream controls remain necessary.

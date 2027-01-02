# GAL-NET UDP ingress admission hardening

**Status:** IMPLEMENTED_AND_CI_VERIFIED.

**Evidence:** GitHub Actions run `53288887788`, conclusion `success`, tested commit `0069a022718b480a24e468b9575204d07b1a40f6`.

The UDP ingress path applies a per-source-IP fixed-window admission limit before STUN parsing, JSON decoding, advertisement verification, handshake work or secure-message processing. Source ports share one bucket. Defaults are 240 datagrams per source address per 60 seconds and 4,096 tracked addresses; both are configurable within hard bounds. Expired buckets are pruned at capacity and the oldest entry is evicted if still full. Invalid source metadata is rejected. Health exposes counters and bounds; state clears on stop.

Regression coverage exercises source-port rotation, independent addresses, bounded tracking, invalid source metadata and shutdown cleanup.

This is a local resource-control improvement, not a complete anti-DDoS solution: spoofed/distributed sources, upstream bandwidth exhaustion and multi-host adversarial behavior remain unqualified. Address churn can evict a legitimate bucket; deployment-specific upstream controls remain necessary.

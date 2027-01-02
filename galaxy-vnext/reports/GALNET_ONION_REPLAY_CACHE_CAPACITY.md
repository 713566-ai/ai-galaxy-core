# GAL-NET onion relay — fail-closed replay-cache capacity

The onion relay no longer evicts unexpired replay identifiers when its bounded
replay cache reaches capacity. Eviction could allow a previously accepted
circuit or delivery ID to be replayed before its TTL elapsed. Expired entries
are pruned; while all retained entries remain live, new forward/delivery
packets are rejected with `replay_cache_full`. Regression coverage fills the
20,000-entry cache and verifies no live identifier is evicted.

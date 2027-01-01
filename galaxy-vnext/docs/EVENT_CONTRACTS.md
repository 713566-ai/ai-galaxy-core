# Event Contracts

## Kernel event to subsystem ingress

1. A command is validated and authorized by the kernel.
2. The kernel commits state and event envelope through its WAL transaction.
3. `KernelEventAdapter` accepts only an event that exactly matches the retained
   committed journal record for its `seq`.
4. The adapter publishes with a private kernel-origin capability.
5. A subsystem ingress checks contract version, event envelope, allowed type,
   source, monotonic sequence/time, and event fingerprint.
6. The ingress durably records acceptance before reporting acceptance.
7. Handlers run in stable registration order; each successful handler ID is
   durably acknowledged.

## Trusted provenance

Caller-provided `source`, context, or a constructed `EventEnvelope` is not
trusted. Public `accept()` rejects. `acceptFromKernel()` requires the
composition-root capability, and the adapter independently verifies journal
membership before publication. The token is held in private class fields.

## Idempotency and recovery

- Same event ID and same fingerprint returns a duplicate receipt.
- Same event ID with different content is rejected as a conflict.
- Processed receipt and its fingerprint survive restart.
- Pending records are made eligible for replay after restart.
- `processedCursor` is advanced only after all recipients acknowledge.
- Kernel journal replay begins after that durable cursor, subject to retention
  gap reporting.
- Stable recipient IDs allow completed recipients to be skipped when another
  recipient failed.

## Ordering and shutdown

Ingress processing is serial and preserves event order. A failure blocks later
queued events until retry. Shutdown first detaches the kernel adapter, drains
the event bus, then closes ingress. If work remains or times out, the root
reports the exact pending event IDs and does not report a clean stop.

## Delivery semantics

The boundary provides durable ingress receipts and retryable at-least-once
delivery. It does not claim globally exactly-once side effects. Consumers must
deduplicate by event ID or transact their side effect with their own durable
inbox.

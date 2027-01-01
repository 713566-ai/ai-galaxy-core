# Subsystem ingress contracts (Phase 7.3-R)

Economic and technology ingress are independent consumers of the existing
kernel event journal. Their registries, receipts, sequence cursors, handler
snapshots, and shutdown states are separate.

## Trusted origin boundary

`source.kind === "kernel"` and event hashes are not proof of origin. The
Composition Root creates an in-process capability that is held in JavaScript
private fields by the Root, CivilizationEventBus, KernelEventAdapter, and its
two ingress instances. The capability is never read from event data or caller
context.

The KernelEventAdapter accepts a live event only if its complete canonical
envelope matches the event at that sequence in `SimulationKernel.getEvents()`.
It then publishes through the capability-protected
`CivilizationEventBus.publishFromKernel()` path. The Bus marks the delivery
origin out-of-band, and the Root's ingress subscription passes its private
capability to `acceptFromKernel()`. Ordinary `buildEvent()` values, public Bus
publication, fabricated sender contexts, and guessed capabilities cannot use
that path.

Authorization is inherited from the existing command boundary: commands that
produce kernel events pass `normalizeAndAuthorize()` before commit. Kernel
system events are trusted as kernel-origin events. This is an in-process
provenance boundary, not cryptographic signing, and it does not protect against
arbitrary malicious code already executing inside the Node process or against a
compromised kernel.

The old caller-supplied `authorize` callback is not an origin credential and
is no longer used. No public endpoint or external provider gets a trusted
kernel capability. New non-kernel event producers need their own explicitly
controlled boundary before they can be routed.

## Admission and receipts

The transport wrapper remains:

```js
{ contractVersion: 1, event: /* original committed buildEvent() envelope */ }
```

The envelope is validated and compared with the committed kernel journal before
acceptance. Its `eventId` and canonical fingerprint are retained in the
process-local receipt table. Reusing an ID with a different fingerprint is
rejected; replaying the same ID/fingerprint in the same process is reported as
duplicate. No handler means no accepted route: Composition Root refuses to
connect an ingress without at least one explicit downstream handler.

`accepted` means validated and recorded in this process; `delivered` means
assigned to a recipient snapshot; `processing` means a handler attempt is
active; `processed` means every snapshot recipient returned successfully;
`failed` means at least one recipient failed; and `rejected` means admission
was denied. A thrown handler is never reported as processed.

## Shutdown and pending work

Shutdown first stops new publication and waits for active handlers up to the
configured timeout. If failures or queued/delivered/accepted events remain, the
Bus or ingress stays `closing` and returns exact pending counts and event IDs.
It does not claim successful closure. Retry is permitted while `closing` to
resolve the retained backlog; after the final transition to `closed`, retry and
new admission are forbidden. A second Root stop completes cleanup once pending
work is resolved.

An event that failed blocks later events to preserve source order, but later
items remain in the queue and are included in the shutdown result. They are not
discarded or silently counted as processed.

## Journal replay and checkpoint contract

The kernel `events.jsonl`/WAL remains the only durable source of event contents.
Ingress does not create a second event journal or persist processing receipts.
When an ingress is explicitly connected, KernelEventAdapter reads the retained
kernel journal window, validates each event against the committed journal, and
replays it through CivilizationEventBus to currently registered handlers.
New process instances replay that retained window again; downstream effects
must therefore be idempotent by `(eventId, fingerprint)` or maintain their own
transactional idempotency.

The current checkpoint is deliberately volatile and consumer-local: each
ingress tracks the highest accepted sequence per kernel source in memory. There
is no durable processed checkpoint. Kernel `baseSeq`/`lastCommittedEventSeq`
describe the retained replay window, not consumer progress. Replay reports
`gapBeforeRetainedWindow` when compaction has removed earlier history, and
reports incomplete reads instead of claiming a complete replay.

This provides retained-window replay, not crash-safe delivery across journal
compaction, not atomicity between downstream effects and receipts, and not
exactly-once business effects. A crash after a handler effect but before the
process-local receipt is lost can cause the same event to be delivered again.
The design does not claim exactly-once.

## Safety boundaries

No event handler is connected by default. The Root does not invoke economic or
technology subsystem methods, start autonomous cycles, install technology,
perform financial actions, call banking APIs, execute transactions, or mutate
WorldState as part of ingress.

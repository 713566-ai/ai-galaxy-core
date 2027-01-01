# Data Ownership

## Core state

`SimulationKernel` is the sole writer/owner of canonical `WorldState`.
Subsystems may read committed events and submit authorized commands through the
kernel command pipeline; they must not mutate the kernel state directly.

## Persistence boundaries

| State | Owner | Persistence |
| --- | --- | --- |
| WorldState, command queue, kernel idempotency, scheduler metadata | `SimulationKernel` / `Persistence` | Kernel snapshot, transaction journal, event log |
| Committed event forwarding and kernel-origin validation | `KernelEventAdapter` | Source of truth is the committed kernel journal |
| Economic ingress receipt ledger and cursor | `EconomicSubsystemIngress` | Checksummed atomic JSON under `<root dataDir>/ingress/` |
| Technology ingress receipt ledger and cursor | `TechnologySubsystemIngress` | Checksummed atomic JSON under `<root dataDir>/ingress/` |
| Downstream economic/technology domain state | Owning subsystem store | Separate subsystem persistence; not owned by ingress |

## Ingress record semantics

- `accepted`: durable event receipt exists; delivery may not yet have started.
- `delivered` / `processing`: recipient snapshot exists and delivery is in
  progress.
- `failed`: at least one recipient failed; later events remain ordered behind it.
- `processed`: all configured recipients acknowledged the event.
- `rejected`: validation, provenance, capacity, or lifecycle boundary rejected it.

Recipient IDs must be stable across restart for durable partial-delivery
recovery. A successful recipient acknowledgement is stored before proceeding to
the next recipient. A handler with non-idempotent external side effects still
has an unavoidable crash ambiguity unless its effect and acknowledgement share
an atomic transaction.

## Mutation path

External/network/agent proposals must go through authenticated commands.
Committed kernel events are forwarded only after journal verification and
through the private kernel-origin capability. Ingress handlers are downstream
consumers, not alternate WorldState writers.

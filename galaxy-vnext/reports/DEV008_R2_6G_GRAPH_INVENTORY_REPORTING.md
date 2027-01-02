# DEV-008 R2.6-G — Dependency graph inventory reporting

**Status:** implementation and regression added; CI verification pending.

The control-plane report now exposes a bounded dependency graph inventory:
typed edge count, visual declaration count, visual subsystem IDs, source
provenance and the explicit direction policy. This prevents consumers from
mistaking visual graph membership for a dependency edge and makes the
incomplete typed graph visible without changing the canonical document.

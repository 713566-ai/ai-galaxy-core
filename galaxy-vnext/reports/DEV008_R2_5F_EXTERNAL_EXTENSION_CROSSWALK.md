# DEV-008 R2.5-F — External economy extension feature crosswalk

**Status:** implementation and regression added; CI verification pending.

The domain coverage report now keeps the external economy subsystem
GALAXY-ECON-EXT separate from the eighteen core domains while exposing its own
source-bound feature crosswalk. Each extension feature includes the canonical
FEATURE_REGISTRY source line/digest, lifecycle and mapping status, and any
extension-specific subsystem contract references.

Regression coverage verifies extension ID/subsystem identity, feature
ID/count equality, registry provenance and reconciliation of all known
subsystem-feature pairs across the eighteen core domains plus the separate
external extension. Legitimate multi-subsystem features are represented once
per subsystem, not collapsed or double-counted within a subsystem.

No canonical specifications or protected evidence are changed. No lifecycle
promotion, task admission or execution occurs.

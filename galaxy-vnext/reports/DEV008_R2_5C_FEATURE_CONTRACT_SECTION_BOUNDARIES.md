# DEV-008 R2.5-C — Exact feature contract section boundaries

**Status:** implementation and regression added; CI verification pending.

The MasterSpec ingestor previously treated every feature-ID row appearing after
the DNC-01 heading anywhere inside the GAL-NET level-two section as a
cross-subsystem DNC-01 contract. That boundary extended past DNC-01 into the
later NET-01/NET-02/NET-03 mode subsections. As a result, NET-specific rows
could be labelled as DNC-01 cross-subsystem contracts even when their mapping
happened to resolve to the same single subsystem.

The parser now identifies the actual DNC-01 level-three subsection and its next
level-two/three heading boundary. Cross-subsystem mapping applies only to rows
inside that subsection. Contract records retain both the level-two subsystem
heading and the exact level-three subsection heading/line.

Regression coverage checks all exact feature contract rows against the real
Subsystem Specifications source lines and digest. It separately asserts that
F-NODE-001–005 are DNC-01 cross-subsystem contracts, while F-NET-001–004 remain
mode-specific feature contracts.

No canonical specification or registry is modified; no alias is inferred and
no lifecycle state is promoted. The regression is not verified until CI for
this commit succeeds.

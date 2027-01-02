# DEV-008 R2.6-F — Visual dependency graph node provenance

**Status:** implementation and regression added; CI verification pending.

The canonical dependency graph currently includes visual topology statements
rather than a complete typed edge list. The ingestor now records each known
subsystem ID found in the authoritative graph sections with exact section,
line, indentation, marker, original declaration and document digest. Each
record is explicitly classified as
VISUAL_NODE_ONLY_NOT_A_TYPED_DEPENDENCY_EDGE.

Visual topology is never promoted to a directed dependency edge. Only explicit
DEPENDS_ON / DEPENDENT_OF declarations populate the typed edge set. The
reconciliation can now distinguish a subsystem's presence in the visual graph
from an explicit typed dependency declaration.

# DEV-008 R2.6-F — Visual dependency graph node provenance

**Status:** IMPLEMENTED_AND_CI_VERIFIED. GitHub Actions run https://github.com/713566-ai/ai-galaxy-core/actions/runs/53300710595 on commit `8ef38912e47d1548a9cf33a6bb4adb508fb1544c` completed successfully.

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

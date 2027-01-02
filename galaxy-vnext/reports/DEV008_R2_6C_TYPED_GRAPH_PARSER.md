# DEV-008 R2.6-C — Typed dependency graph parser safety contracts

**Status:** focused regressions added; CI verification pending.

The typed dependency graph parser now has direct regression coverage for
DEPENDS_ON and DEPENDENT_OF normalization, non-dependency relationship entry
tracking, unknown subsystem IDs, malformed declarations, ambiguous visual
hierarchies, missing authoritative sections and directed dependency cycles.

The canonical DEPENDENCY_GRAPH.md currently contains visual/narrative topology
and does not provide a complete set of typed DEPENDS_ON declarations. The
parser therefore continues to preserve those visual statements as ambiguous
rather than inventing edge direction. No canonical graph is rewritten and no
dependency is inferred from indentation alone.

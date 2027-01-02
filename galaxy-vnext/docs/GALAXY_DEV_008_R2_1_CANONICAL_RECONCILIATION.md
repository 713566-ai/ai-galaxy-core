# GALAXY-DEV-008 R2.1 Canonical Reconciliation Evidence

Generated deterministically from the current canonical import. This is an audit inventory, not acceptance.

Feature rows: **73**; mappings: CONTEXTUAL_MENTION=7, EXACT_FEATURE_CONTRACT=5, GROUPED_REFERENCE=2, MISSING_SPECIFICATION=59. Missing expected registry IDs: **F-EXT-METRIC-001**.

## Dependency graph and catalog reconciliation

The normalized parser direction is prerequisite → dependent. Only typed `DEPENDS_ON` and `DEPENDENT_OF` lines create edges. The current canonical graph has no typed dependency declarations, so normalized edge count is zero; this is not a claim that the architecture has no dependencies. Its visual/prose declarations remain blockers.

Graph edges: **0**; graph entry declarations: **0**; parser ambiguity/malformed/cycle findings: **33**; confirmed graph/catalog contradictions: **0**; catalog-only parsed declarations: **16**; unresolved catalog fragments: **24**.

| Subsystem | Graph prerequisites | Catalog parsed declarations | Negative declarations | Unresolved catalog text | Catalog line |
| --- | --- | --- | --- | --- | --- |
| `GAL-CORE` | — | `SHARED-INFRA` (“Shared infrastructure”) | — | “platform runtime.” — not an exact documented dependency phrase | 10 |
| `AI-INTEL` | — | `AGENT-CIV` (“agent civilization.”); `AI-PROVIDER` (“providers”); `GAL-CORE` (“Core”) | — | — | 11 |
| `AI-PROVIDER` | — | `SELF-DEV` (“self-development.”); `SHARED-INFRA` (“Shared security”) | — | “network” — not an exact documented dependency phrase | 12 |
| `AGENT-CIV` | — | `AI-INTEL` (“intelligence”); `GAL-CORE` (“Core”); `HUMAN-AI` (“human ecosystem.”); `UNIVERSE` (“universe”) | — | — | 13 |
| `AGENT-FACTORY` | — | `AGENT-CIV` (“agent civilization”); `AI-INTEL` (“Intelligence”); `SELF-DEV` (“self-development.”) | — | “provider” — not an exact documented dependency phrase | 14 |
| `UNIVERSE` | — | `ECON` (“economy”); `GAL-CORE` (“Core”) | — | “agents” — not an exact documented dependency phrase; “network for distributed scenarios.” — not an exact documented dependency phrase | 15 |
| `GAME-FACTORY` | — | `AGENT-FACTORY` (“agent factory”); `PLATFORM` (“platform”); `PRODUCT-FACTORY` (“Product factory”); `UNIVERSE` (“universe.”) | — | — | 16 |
| `PRODUCT-FACTORY` | — | `AI-INTEL` (“Intelligence”); `GALAXY-ECON-EXT` (“external economy.”); `SELF-DEV` (“self-development”); `TECH-INTEL` (“TI”) | — | “provider” — not an exact documented dependency phrase | 17 |
| `ECON` | — | `GAL-CORE` (“Core”); `UNIVERSE` (“universe”) | — | “agents” — not an exact documented dependency phrase; “product.” — not an exact documented dependency phrase | 18 |
| `FIN-PLATFORM` | — | `GALAXY-ECON-EXT` (“external economy”); `SHARED-INFRA` (“Shared security”) | — | “compliance/legal authority.” — not an exact documented dependency phrase | 19 |
| `GAL-NET` | — | — | `GAL-CORE` (“no Kernel dependency”) | “.” — not an exact documented dependency phrase; “platform/network resources” — not an exact documented dependency phrase; “Shared security/key-management service” — not an exact documented dependency phrase | 20 |
| `HUMAN-AI` | — | `PLATFORM` (“Platform”); `SHARED-INFRA` (“shared identity/security”) | — | “agents” — not an exact documented dependency phrase; “network.” — not an exact documented dependency phrase; “product” — not an exact documented dependency phrase | 21 |
| `TECH-INTEL` | — | `PLATFORM` (“platform.”); `SELF-DEV` (“self-development”); `SHARED-INFRA` (“shared security”) | — | “Provider” — not an exact documented dependency phrase | 22 |
| `SWARM` | — | `AGENT-CIV` (“agent civilization”); `AGENT-FACTORY` (“Agent factory”); `GAL-NET` (“GAL-NET”); `SHARED-INFRA` (“shared security.”) | — | — | 23 |
| `META-EVOL` | — | `SELF-DEV` (“Self-development”); `TECH-INTEL` (“TI”) | — | “build/test infrastructure.” — not an exact documented dependency phrase; “provider” — not an exact documented dependency phrase; “security” — not an exact documented dependency phrase | 24 |
| `SELF-DEV` | — | — | — | “engineering runtime/provider/security.” — not an exact documented dependency phrase; “Every subsystem” — not an exact documented dependency phrase | 25 |
| `PLATFORM` | — | `GAL-CORE` (“Core”); `HUMAN-AI` (“human ecosystem”); `SHARED-INFRA` (“shared infra”) | — | “network.” — not an exact documented dependency phrase | 26 |
| `SHARED-INFRA` | — | — | — | “including GAL-NET key-management integration.” — not an exact documented dependency phrase; “Platform and all subsystems” — not an exact documented dependency phrase | 27 |
| `GALAXY-ECON-EXT` | — | `ECON` (“ECON”); `FIN-PLATFORM` (“FIN-PLATFORM”); `HUMAN-AI` (“human ecosystem”); `PRODUCT-FACTORY` (“product factory”); `SELF-DEV` (“self-development.”); `TECH-INTEL` (“TI”) | — | — | 28 |

## Feature-by-feature exact traceability

| Feature ID | Registry subsystem | Lifecycle | Mapping status | Specification provenance | Unresolved reason |
| --- | --- | --- | --- | --- | --- |
| `F-CORE-001` | `GAL-CORE` | VERIFIED_BOUNDED | MISSING_SPECIFICATION | — | No exact individual feature contract row found in authoritative subsystem specifications. |
| `F-CORE-002` | `GAL-CORE` | SPECIFIED | MISSING_SPECIFICATION | — | No exact individual feature contract row found in authoritative subsystem specifications. |
| `F-CORE-003` | `GAL-CORE` | SPECIFIED | MISSING_SPECIFICATION | — | No exact individual feature contract row found in authoritative subsystem specifications. |
| `F-CORE-004` | `GAL-CORE` | SPECIFIED | MISSING_SPECIFICATION | — | No exact individual feature contract row found in authoritative subsystem specifications. |
| `F-CORE-005` | `GAL-CORE` | SPECIFIED | MISSING_SPECIFICATION | — | No exact individual feature contract row found in authoritative subsystem specifications. |
| `F-AI-001` | `AI-INTEL` | SPECIFIED | MISSING_SPECIFICATION | — | No exact individual feature contract row found in authoritative subsystem specifications. |
| `F-AI-002` | `AI-INTEL` | SPECIFIED | MISSING_SPECIFICATION | — | No exact individual feature contract row found in authoritative subsystem specifications. |
| `F-AI-003` | `AI-INTEL` | SPECIFIED | MISSING_SPECIFICATION | — | No exact individual feature contract row found in authoritative subsystem specifications. |
| `F-PROV-001` | `AI-PROVIDER` | SPECIFIED | MISSING_SPECIFICATION | — | No exact individual feature contract row found in authoritative subsystem specifications. |
| `F-PROV-002` | `AI-PROVIDER` | SPECIFIED | MISSING_SPECIFICATION | — | No exact individual feature contract row found in authoritative subsystem specifications. |
| `F-PROV-003` | `AI-PROVIDER` | SPECIFIED | MISSING_SPECIFICATION | — | No exact individual feature contract row found in authoritative subsystem specifications. |
| `F-AGENT-001` | `AGENT-CIV` | SPECIFIED | MISSING_SPECIFICATION | — | No exact individual feature contract row found in authoritative subsystem specifications. |
| `F-AGENT-002` | `AGENT-CIV` | SPECIFIED | MISSING_SPECIFICATION | — | No exact individual feature contract row found in authoritative subsystem specifications. |
| `F-AGENT-003` | `AGENT-CIV` | SPECIFIED | MISSING_SPECIFICATION | — | No exact individual feature contract row found in authoritative subsystem specifications. |
| `F-AFACT-001` | `AGENT-FACTORY` | SPECIFIED | MISSING_SPECIFICATION | — | No exact individual feature contract row found in authoritative subsystem specifications. |
| `F-AFACT-002` | `AGENT-FACTORY` | SPECIFIED | MISSING_SPECIFICATION | — | No exact individual feature contract row found in authoritative subsystem specifications. |
| `F-AFACT-003` | `AGENT-FACTORY` | SPECIFIED | MISSING_SPECIFICATION | — | No exact individual feature contract row found in authoritative subsystem specifications. |
| `F-AFACT-004` | `AGENT-FACTORY` | SPECIFIED | MISSING_SPECIFICATION | — | No exact individual feature contract row found in authoritative subsystem specifications. |
| `F-UNIV-001` | `UNIVERSE` | SPECIFIED | MISSING_SPECIFICATION | — | No exact individual feature contract row found in authoritative subsystem specifications. |
| `F-UNIV-002` | `UNIVERSE` | SPECIFIED | MISSING_SPECIFICATION | — | No exact individual feature contract row found in authoritative subsystem specifications. |
| `F-UNIV-003` | `UNIVERSE` | SPECIFIED | MISSING_SPECIFICATION | — | No exact individual feature contract row found in authoritative subsystem specifications. |
| `F-UNIV-004` | `UNIVERSE` | SPECIFIED | MISSING_SPECIFICATION | — | No exact individual feature contract row found in authoritative subsystem specifications. |
| `F-GAME-001` | `GAME-FACTORY` | SPECIFIED | MISSING_SPECIFICATION | — | No exact individual feature contract row found in authoritative subsystem specifications. |
| `F-GAME-002` | `GAME-FACTORY` | SPECIFIED | MISSING_SPECIFICATION | — | No exact individual feature contract row found in authoritative subsystem specifications. |
| `F-GAME-003` | `GAME-FACTORY` | SPECIFIED | MISSING_SPECIFICATION | — | No exact individual feature contract row found in authoritative subsystem specifications. |
| `F-GAME-004` | `GAME-FACTORY` | SPECIFIED | MISSING_SPECIFICATION | — | No exact individual feature contract row found in authoritative subsystem specifications. |
| `F-PROD-001` | `PRODUCT-FACTORY` | SPECIFIED | MISSING_SPECIFICATION | — | No exact individual feature contract row found in authoritative subsystem specifications. |
| `F-PROD-002` | `PRODUCT-FACTORY` | SPECIFIED | MISSING_SPECIFICATION | — | No exact individual feature contract row found in authoritative subsystem specifications. |
| `F-PROD-003` | `PRODUCT-FACTORY` | SPECIFIED | MISSING_SPECIFICATION | — | No exact individual feature contract row found in authoritative subsystem specifications. |
| `F-ECON-001` | `ECON` | SPECIFIED | MISSING_SPECIFICATION | — | No exact individual feature contract row found in authoritative subsystem specifications. |
| `F-ECON-002` | `ECON` | SPECIFIED | MISSING_SPECIFICATION | — | No exact individual feature contract row found in authoritative subsystem specifications. |
| `F-ECON-003` | `ECON` | SPECIFIED | MISSING_SPECIFICATION | — | No exact individual feature contract row found in authoritative subsystem specifications. |
| `F-ECON-004` | `ECON` | SPECIFIED | MISSING_SPECIFICATION | — | No exact individual feature contract row found in authoritative subsystem specifications. |
| `F-FIN-001` | `FIN-PLATFORM` | SPECIFIED | MISSING_SPECIFICATION | — | No exact individual feature contract row found in authoritative subsystem specifications. |
| `F-FIN-002` | `FIN-PLATFORM` | SPECIFIED | MISSING_SPECIFICATION | — | No exact individual feature contract row found in authoritative subsystem specifications. |
| `F-FIN-003` | `FIN-PLATFORM` | SPECIFIED | MISSING_SPECIFICATION | — | No exact individual feature contract row found in authoritative subsystem specifications. |
| `F-NET-001` | `GAL-NET` | SPECIFIED | MISSING_SPECIFICATION | — | No exact individual feature contract row found in authoritative subsystem specifications. |
| `F-NET-002` | `GAL-NET` | SPECIFIED | MISSING_SPECIFICATION | — | No exact individual feature contract row found in authoritative subsystem specifications. |
| `F-NET-003` | `GAL-NET` | SPECIFIED | MISSING_SPECIFICATION | — | No exact individual feature contract row found in authoritative subsystem specifications. |
| `F-NET-004` | `GAL-NET` | SPECIFIED | MISSING_SPECIFICATION | — | No exact individual feature contract row found in authoritative subsystem specifications. |
| `F-NODE-001` | `GAL-NET`, `SHARED-INFRA` | SPECIFIED | EXACT_FEATURE_CONTRACT | docs/SUBSYSTEM_SPECIFICATIONS.md:439,440 (`GAL-NET` — Galaxy Network: independent P2P, VPN and onion infrastructure; section 366; SHA-256 1fb56e5539b646d7993f36e17c6edcdf73e5d8f60c1da3ebc806e3824404ae91) | — |
| `F-NODE-002` | `GAL-NET`, `SWARM` | SPECIFIED | EXACT_FEATURE_CONTRACT | docs/SUBSYSTEM_SPECIFICATIONS.md:441 (`GAL-NET` — Galaxy Network: independent P2P, VPN and onion infrastructure; section 366; SHA-256 1fb56e5539b646d7993f36e17c6edcdf73e5d8f60c1da3ebc806e3824404ae91) | — |
| `F-NODE-003` | `GAL-NET`, `SHARED-INFRA` | SPECIFIED | EXACT_FEATURE_CONTRACT | docs/SUBSYSTEM_SPECIFICATIONS.md:442,443 (`GAL-NET` — Galaxy Network: independent P2P, VPN and onion infrastructure; section 366; SHA-256 1fb56e5539b646d7993f36e17c6edcdf73e5d8f60c1da3ebc806e3824404ae91) | — |
| `F-NODE-004` | `SWARM`, `SHARED-INFRA` | SPECIFIED | EXACT_FEATURE_CONTRACT | docs/SUBSYSTEM_SPECIFICATIONS.md:444,445,446 (`GAL-NET` — Galaxy Network: independent P2P, VPN and onion infrastructure; section 366; SHA-256 1fb56e5539b646d7993f36e17c6edcdf73e5d8f60c1da3ebc806e3824404ae91) | — |
| `F-NODE-005` | `GAL-NET`, `SWARM`, `SHARED-INFRA` | SPECIFIED | EXACT_FEATURE_CONTRACT | docs/SUBSYSTEM_SPECIFICATIONS.md:447,448 (`GAL-NET` — Galaxy Network: independent P2P, VPN and onion infrastructure; section 366; SHA-256 1fb56e5539b646d7993f36e17c6edcdf73e5d8f60c1da3ebc806e3824404ae91) | — |
| `F-HUMAN-001` | `HUMAN-AI` | SPECIFIED | MISSING_SPECIFICATION | — | No exact individual feature contract row found in authoritative subsystem specifications. |
| `F-HUMAN-002` | `HUMAN-AI` | SPECIFIED | MISSING_SPECIFICATION | — | No exact individual feature contract row found in authoritative subsystem specifications. |
| `F-HUMAN-003` | `HUMAN-AI` | SPECIFIED | MISSING_SPECIFICATION | — | No exact individual feature contract row found in authoritative subsystem specifications. |
| `F-TI-001` | `TECH-INTEL` | SPECIFIED | MISSING_SPECIFICATION | — | No exact individual feature contract row found in authoritative subsystem specifications. |
| `F-TI-002` | `TECH-INTEL` | SPECIFIED | MISSING_SPECIFICATION | — | No exact individual feature contract row found in authoritative subsystem specifications. |
| `F-TI-003` | `TECH-INTEL` | SPECIFIED | MISSING_SPECIFICATION | — | No exact individual feature contract row found in authoritative subsystem specifications. |
| `F-SWARM-001` | `SWARM` | SPECIFIED | MISSING_SPECIFICATION | — | No exact individual feature contract row found in authoritative subsystem specifications. |
| `F-SWARM-002` | `SWARM` | SPECIFIED | MISSING_SPECIFICATION | — | No exact individual feature contract row found in authoritative subsystem specifications. |
| `F-META-001` | `META-EVOL` | SPECIFIED | MISSING_SPECIFICATION | — | No exact individual feature contract row found in authoritative subsystem specifications. |
| `F-META-002` | `META-EVOL` | SPECIFIED | MISSING_SPECIFICATION | — | No exact individual feature contract row found in authoritative subsystem specifications. |
| `F-SELF-001` | `SELF-DEV` | SPECIFIED | GROUPED_REFERENCE | — | Only a range/group mention exists; not an individual contract. |
| `F-SELF-002` | `SELF-DEV` | SPECIFIED | MISSING_SPECIFICATION | — | No exact individual feature contract row found in authoritative subsystem specifications. |
| `F-SELF-003` | `SELF-DEV` | SPECIFIED | MISSING_SPECIFICATION | — | No exact individual feature contract row found in authoritative subsystem specifications. |
| `F-SELF-004` | `SELF-DEV` | SPECIFIED | MISSING_SPECIFICATION | — | No exact individual feature contract row found in authoritative subsystem specifications. |
| `F-SELF-005` | `SELF-DEV` | SPECIFIED | GROUPED_REFERENCE | — | Only a range/group mention exists; not an individual contract. |
| `F-PLAT-001` | `PLATFORM` | SPECIFIED | MISSING_SPECIFICATION | — | No exact individual feature contract row found in authoritative subsystem specifications. |
| `F-PLAT-002` | `PLATFORM` | SPECIFIED | MISSING_SPECIFICATION | — | No exact individual feature contract row found in authoritative subsystem specifications. |
| `F-PLAT-003` | `PLATFORM` | SPECIFIED | MISSING_SPECIFICATION | — | No exact individual feature contract row found in authoritative subsystem specifications. |
| `F-INFRA-001` | `SHARED-INFRA` | SPECIFIED | MISSING_SPECIFICATION | — | No exact individual feature contract row found in authoritative subsystem specifications. |
| `F-INFRA-002` | `SHARED-INFRA` | SPECIFIED | MISSING_SPECIFICATION | — | No exact individual feature contract row found in authoritative subsystem specifications. |
| `F-INFRA-003` | `SHARED-INFRA` | SPECIFIED | MISSING_SPECIFICATION | — | No exact individual feature contract row found in authoritative subsystem specifications. |
| `F-EXT-001` | `GALAXY-ECON-EXT` | SPECIFIED | CONTEXTUAL_MENTION | — | ID occurs in contextual prose, not a normative feature-specific contract row. |
| `F-EXT-002` | `GALAXY-ECON-EXT` | SPECIFIED | CONTEXTUAL_MENTION | — | ID occurs in contextual prose, not a normative feature-specific contract row. |
| `F-EXT-003` | `GALAXY-ECON-EXT` | SPECIFIED | CONTEXTUAL_MENTION | — | ID occurs in contextual prose, not a normative feature-specific contract row. |
| `F-EXT-004` | `GALAXY-ECON-EXT` | SPECIFIED | CONTEXTUAL_MENTION | — | ID occurs in contextual prose, not a normative feature-specific contract row. |
| `F-EXT-005` | `GALAXY-ECON-EXT` | SPECIFIED | CONTEXTUAL_MENTION | — | ID occurs in contextual prose, not a normative feature-specific contract row. |
| `F-EXT-006` | `GALAXY-ECON-EXT` | SPECIFIED | CONTEXTUAL_MENTION | — | ID occurs in contextual prose, not a normative feature-specific contract row. |
| `F-EXT-007` | `GALAXY-ECON-EXT` | SPECIFIED | CONTEXTUAL_MENTION | — | ID occurs in contextual prose, not a normative feature-specific contract row. |

## Missing registry ID and lifecycle evidence

| ID | Status | Evidence |
| --- | --- | --- |
| `F-EXT-METRIC-001` | Missing registry row; intentionally not created. | Mentioned in `FEATURE_REGISTRY.md` prose, absent from registry table; owner/lifecycle/row not fabricated. |
| `F-CORE-001` | Registry says `VERIFIED_BOUNDED`; evidence inconsistency unresolved. | Exact contract mapping absent, and no feature-scoped verification record is bound by the registry row; import finding `feature.lifecycle_evidence_unbound.f-core-001`. Lifecycle was not changed. |

## Source documents

Feature contract extraction was searched over every extant path in `CANONICAL_FILES`; only the five F-NODE contracts in `SUBSYSTEM_SPECIFICATIONS.md` produce exact individual contract rows. The `FEATURE_REGISTRY.md` rows are intentionally excluded as their own evidence.

## DEV-008 catalog reconciliation follow-up

The catalog dependency parser now recognizes additional explicit, domain-specific
aliases (`provider`, `platform runtime`, and `security`) and expands
slash-separated dependency lists when the complete phrase is not itself a
documented compound alias. Punctuation-only remnants are discarded.

Generic words such as `agents`, `network`, and `product` deliberately remain
unresolved: they are not promoted to subsystem dependencies without a canonical
alias. Compound aliases such as `shared identity/security` remain intact.
Regression tests cover both positive extraction and these negative cases.

Direct verification: `npm run test:engineering-r2-1` passed in GitHub Actions
run [53219398601](https://github.com/713566-ai/ai-galaxy-core/actions/runs/53219398601).
The complete Agent Civilization suite plus the DEV-008 regression test also
passed on the same branch head in run
[53219398627](https://github.com/713566-ai/ai-galaxy-core/actions/runs/53219398627).

This follow-up improves catalog parsing only. It does not close the dependency
graph, the remaining feature-contract mappings, DEV-008 acceptance, or the
independent review gate.

## DEV-008 dependency-graph ingestion follow-up

The dependency parser now reads the canonical fenced whole-ecosystem tree as
structured hierarchy evidence. It resolves exact catalog subsystem IDs,
normalizes each parent-to-child relationship as a `VISUAL_HIERARCHY` edge,
retains line/digest/source references, and keeps freeform arrows outside the
fenced tree unresolved rather than promoting them to dependencies. Typed
`DEPENDS_ON` / `DEPENDENT_OF` declarations continue to work inside fenced
blocks; malformed typed declarations remain blocking findings. Plain
indentation without a branch marker is not treated as an edge.

This enables the machine-readable graph to recover the explicit hierarchy
already present in `docs/DEPENDENCY_GRAPH.md`, while retaining unresolved
freeform governance/task arrows and catalog-vs-graph mismatches for review.
It does not infer edges from ownership/creation/association relationships,
does not close all graph-entry ambiguity, and does not close DEV-008.

Engineering regression workflow on the current branch head passed:
[Galaxy Engineering Tests](https://github.com/713566-ai/ai-galaxy-core/actions/runs/53220367713).
The complete Agent Civilization suite plus DEV-008 regression suite also passed on the same commit: [Agent Civilization Tests](https://github.com/713566-ai/ai-galaxy-core/actions/runs/53220469176).

## DEV-008 cross-subsystem feature-contract grouping

The DNC-01 requirements for `F-NODE-001` through `F-NODE-005` are now
grouped as one cross-subsystem specification reference per feature, retaining
all individual contract line numbers and the declared subsystem owners from
the Feature Registry. Repeated clauses within the same DNC-01 contract no
longer create false `AMBIGUOUS_MAPPING` results. The generated feature
traceability inventory now records five exact feature-contract mappings out of
73 registry rows. This does not establish implementation evidence or advance
any lifecycle state.

Regression assertions cover all five IDs, one grouped specification reference
per feature, and retained contract lines. The DEV-008 engineering suite passed
on commit `3de5165ab917a70f50d3b45cd788e8447b69f9fc` in
[Galaxy Engineering Tests](https://github.com/713566-ai/ai-galaxy-core/actions/runs/53220645693);
the full Agent Civilization + DEV-008 suite passed on the same commit in
[Agent Civilization Tests](https://github.com/713566-ai/ai-galaxy-core/actions/runs/53220645734).

## DEV-008 canonical graph-entry coverage

The graph importer now distinguishes a subsystem's presence from a typed
dependency edge. The canonical fenced graph contains 19 subsystem IDs: tree
nodes are represented by source-backed parent/child hierarchy edges, while
`META-EVOL` and `SELF-DEV` remain graph entries with unresolved arrow
relationships rather than invented dependency edges. The regression test
asserts that the imported entry set equals the complete canonical subsystem
ID set and that the integrated import emits no
`dependency.graph_subsystem_entry_missing` finding.

The engineering suite passed on commit
`2ff5964d67f17201af9b557a2da05c5f0935866e`:
[Galaxy Engineering Tests](https://github.com/713566-ai/ai-galaxy-core/actions/runs/53220872796).
The full Agent Civilization and DEV-008 suites passed on the same commit:
[Agent Civilization Tests](https://github.com/713566-ai/ai-galaxy-core/actions/runs/53220872926).

## DEV-008 typed non-dependency relationships

The graph importer now preserves `OWNS`, `CREATES`, and
`ASSOCIATED_WITH` as a separate, source-backed `relationships` collection.
They no longer disappear during dependency extraction and are never promoted
to prerequisite/dependent edges. The canonical graph's Agent Factory
creation statement is now represented as two explicit `CREATES` declarations
for Agent Civilization and Swarm. Regression tests verify relationship type,
direction, line provenance, and separation from dependency edges.

The engineering suite passed on commit
`d392b01c6e308b8dbe3cc0531cf79ccde54e60b2`:
[Galaxy Engineering Tests](https://github.com/713566-ai/ai-galaxy-core/actions/runs/53221128697).

The graph now also represents the two explicitly scoped governance/task
relationships as `PROPOSES_TO: META-EVOL -> ALL_SUBSYSTEMS` and
`COORDINATES: SELF-DEV -> ALL_SUBSYSTEMS`. These remain non-dependency
relationships with a typed target scope, not prerequisite edges. Tests cover
the scope semantics and ensure the source subsystem IDs are registered without
inventing individual edges to every subsystem.

Engineering verification passed on commit
`c80934d81bbc0886937b65a4e337d049146e042c`:
[Galaxy Engineering Tests](https://github.com/713566-ai/ai-galaxy-core/actions/runs/53221336196).

## DEV-008 catalog/graph mismatch register status

The latest import contains 19 canonical subsystem comparisons. Only two
(`FIN-PLATFORM` and `SHARED-INFRA`) currently match exactly; 17 retain
catalog-vs-graph differences. Nineteen catalog dependency fragments remain
unresolved. Each mismatch keeps the catalog source reference, graph source
references, and separate `graphOnly` / `catalogOnly` sets. No dependency is
silently added, removed, or reversed to force a match. This remains an open
canonical reconciliation item requiring authoritative architecture decisions.

The parsed non-dependency relationship collection is now carried through the
full canonical import as `canonicalArchitecture.dependencyGraph.relationships`,
alongside dependency edges and graph entries. Consumers therefore retain the
typed creation/proposal/coordination information instead of losing it at the
import boundary. The integration test verifies the four canonical
relationships and their explicit target scopes.

## DEV-008 conservative catalog alias handling

Generic `provider` and `security` fragments are no longer promoted to
`AI-PROVIDER` or `SHARED-INFRA`. The parser requires the documented
domain-specific forms (`AI provider`, `shared security`, etc.); ambiguous
single-word fragments remain unresolved. Slash-list parsing still extracts
the recognized items while preserving unresolved fragments. The graph parser
also returns a stable shape with empty `relationships` when the authoritative
section is absent.

Engineering verification passed on commit
`5a46b2ccec5e89f6ce7aa1a31fb4a0fdafa48ddc`:
[Galaxy Engineering Tests](https://github.com/713566-ai/ai-galaxy-core/actions/runs/53221852416).
The full Agent Civilization + DEV-008 suite also passed on that commit:
[Agent Civilization Tests](https://github.com/713566-ai/ai-galaxy-core/actions/runs/53221852395).

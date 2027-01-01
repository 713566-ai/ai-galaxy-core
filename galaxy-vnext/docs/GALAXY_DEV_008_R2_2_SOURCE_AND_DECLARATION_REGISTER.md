# GALAXY-DEV-008 R2.2 Source and Declaration Register

**Capture:** 2026-12-30, current checkout, branch `audit/android-safe`  
**Status:** corrective reconciliation evidence; **not acceptance**  
**Scope:** source authority, dependency/catalog declarations, feature-contract provenance  
**Canonical changes:** none. This register does not amend or supersede a canonical source.

## 1. Outcome

R2.2 established the authority boundaries that can be read directly from the
current documents and recorded each declaration class without promoting
ambiguous text into architecture. It did **not** resolve the missing governance
authority needed to approve canonical clarification or additive changes.
Therefore DEV-008 remains **NOT ACCEPTED / BLOCKED** and no downstream milestone
or executor is authorized.

The material supports the following scoped hierarchy, not a universal
precedence rule for conflicting declarations:

| Scope | Source and exact declaration | R2.2 treatment |
| --- | --- | --- |
| Mission and immutable architecture invariants | `GLOBAL_MASTER_PLAN.md` §§1–2, especially lines 30–58 | Governing baseline for mission, subsystem scope, ownership and protected architecture. |
| Change authority and canonical amendments | `MASTER_PLAN_CHANGE_POLICY.md` §§Authority, Change classes, Required change lifecycle and Audit record (lines 7–15, 17–48, 71–77) | Canonical changes require an authorized governance decision and appropriate reviews. The policy does not identify the approver. A Markdown record alone is not proof of identity/signature. |
| Subsystem requirements and detailed contracts | `SUBSYSTEM_SPECIFICATIONS.md` lines 3–10 | Normative architecture contracts under the Global Master Plan; requirement IDs refer to the feature registry. |
| Subsystem identity and catalog declarations | `SUBSYSTEM_CATALOG.md` lines 3–8 | Subsystem registry; explicitly names the Global Master Plan as normative source and specifications for requirements/component detail. Its `Dependencies` column is retained as a separate declaration source, not converted into graph edges. |
| Feature IDs and lifecycle | `FEATURE_REGISTRY.md` lines 3–16 | Stable feature identifiers and lifecycle declarations. Registry presence or lifecycle alone is not a feature contract or accepted implementation evidence. |
| Dependency graph | `DEPENDENCY_GRAPH.md` lines 3–8 | Claims authority for dependency contracts and cites the Global Master Plan/specifications. The document currently expresses most relationships visually or in prose without typed direction. No rule in the inspected sources says how to reconcile a catalog/graph conflict. |
| Roadmap and acceptance | `DEVELOPMENT_ROADMAP.md`, `MILESTONE_AND_ACCEPTANCE_MATRIX.md` | Roadmap sequencing and milestone acceptance respectively; neither silently overrides protected architecture or supplies absent subsystem contracts. |

This table is a source-role inventory, not a newly approved precedence amendment.
In particular, no source authorizes the importer or this audit to decide that
catalog membership, visual nesting, arrows, ownership, creation, or a generic
mention means `DEPENDS_ON`.

## 2. Dependency and catalog declaration register

Inputs inspected:

| Document | Version / source identity | Evidence |
| --- | --- | --- |
| `docs/DEPENDENCY_GRAPH.md` | Graph version `1.2.0` | SHA-256 `b52b3cbd82c703cacdfa566c5719a1ff89edc34475cb9c2a968eb9b344c171fe` |
| `docs/SUBSYSTEM_CATALOG.md` | Catalog version `1.2.0` | SHA-256 `d1dcb6ae4852214b0517d1a4f4a05046ea384e4faf6331ad7ea549a4728cb7f3` |

The parser accepts only explicit typed `DEPENDS_ON` and `DEPENDENT_OF`
declarations and normalizes their direction to prerequisite → dependent.
Current results:

| Declaration class | Source location | Parsed result | Resolution |
| --- | --- | --- | --- |
| Typed graph dependency | `DEPENDENCY_GRAPH.md`, whole-ecosystem section, lines 32–69 | 0 edges | No typed declaration is present. This does not mean there are no architectural dependencies. |
| Graph prose/visual declarations | Same section, lines 36–64 and 66–68 | 32 line-level ambiguity findings | Keep unresolved. Tree nesting and arrows do not alone identify prerequisites; entries include ownership/creation/proposal/coordination descriptions as well as system relationships. |
| Graph subsystem coverage | Whole-ecosystem section | 19 subsystem IDs lack typed graph entries | Blocking graph completeness finding; no IDs or edges inferred. |
| Catalog positive declarations | `SUBSYSTEM_CATALOG.md`, dependency cells, lines 10–28 | 16 distinct subsystem declarations across catalog rows | Retain as catalog-only declarations. They are not promoted into graph edges. |
| Catalog unresolved fragments | Same locations | 24 fragments | Preserve verbatim with line provenance; not mapped by substring or generic-term inference. |
| Catalog negative declaration | `GAL-NET`, line 20 | `no Kernel dependency` → negative declaration against `GAL-CORE` | Preserve separately; it is not a positive edge. |
| Confirmed graph/catalog contradictions | Comparison across the 19 subsystem rows | 0 | No contradiction is asserted when the graph side has no typed declaration. |

**Auditable source locations:** the subsystem-specific catalog rows are
`SUBSYSTEM_CATALOG.md:10–28`; the corresponding normalized declaration,
negative-declaration and unresolved-fragment records are regenerated by
`masterSpecIngestor.js`. The detailed row-by-row parser output and exact fragment
text remain in `GALAXY_DEV_008_R2_1_CANONICAL_RECONCILIATION.md` §“Dependency
graph and catalog reconciliation”. No source line was rewritten in R2.2.

**Required unresolved decision:** an authorized governance decision must
clarify whether and how catalog dependency cells participate in the normative
graph, approve typed graph declarations (including direction and relationship
semantics), resolve any real graph/catalog contradiction, and supply affected
owner review. Until then, the graph remains incomplete and the typed edge count
remains zero.

## 3. Feature-contract and registry reconciliation

Feature extraction was run against the ingestor's 17 canonical input paths.
Exact contracts require an individual normative feature row in the appropriate
subsystem section; mentions, prose, and grouped references are not contracts.

| Evidence | Current result | Resolution |
| --- | --- | --- |
| Feature registry table | 73 rows; expected `F-EXT-METRIC-001` row absent | Do not create a row without an authorized registry decision establishing its subsystem, requirement text and lifecycle. |
| Individual contracts in subsystem specifications | 5 exact rows, all `F-NODE-001`–`F-NODE-005`, at `SUBSYSTEM_SPECIFICATIONS.md:439–448` | Preserve these existing individual contracts and provenance. |
| Other feature references in specifications | 2 grouped references; 7 contextual mentions; 59 registry rows with no exact individual contract | No grouped/prose text is upgraded to a feature contract. Detailed per-ID results remain in `GALAXY_DEV_008_R2_1_CANONICAL_RECONCILIATION.md` §“Feature-by-feature exact traceability”. |
| `F-EXT-METRIC-001` mentions | `FEATURE_REGISTRY.md:96` prose; `SUBSYSTEM_SPECIFICATIONS.md:776` prose; `ARCHITECTURE_COVERAGE_AUDIT.md:69,71,74,113` contextual references | These establish that the identifier/metric concept is mentioned, not that an individual registry row or contract exists. No row or contract was fabricated. |
| `F-CORE-001` | `FEATURE_REGISTRY.md:20` says `VERIFIED_BOUNDED`; no exact individual contract and no feature-scoped evidence bound in that row | Preserve lifecycle as declared; keep `feature.lifecycle_evidence_unbound.f-core-001` blocking until supported by authoritative contract and evidence or authorized correction. |

The scan does not establish that no evidence exists outside the inspected
canonical input set. It establishes only that the current canonical inputs do
not provide the missing exact contracts/bindings. `FEATURE_REGISTRY.md` is not
used as its own specification evidence.

## 4. Provenance and governance boundary

- Current repository status at capture is `## audit/android-safe` with
  `?? galaxy-vnext/`. Git cannot establish file-level baseline or authorship
  provenance for this tree.
- R2.1-reported canonical input digests are used as the inspection baseline;
  this register is an audit artifact, not a cryptographic governance approval.
- No owner, approver, reviewer identity, approval signature, or change proposal
  was inferred. The change policy requires an authorized decision for canonical
  changes but the inspected repository does not establish who can issue it.
- No canonical source, implementation module, acceptance criterion, or
  milestone status was modified by this register.

## 5. Status and next authorized inputs

**R2.2 result: PARTIALLY COMPLETE / BLOCKED.** Source roles and declaration
provenance are inventoried, but architecture reconciliation is blocked on:

1. Identified authorized governance authority and recorded decision under
   `GALAXY-GMP-CHANGE`.
2. Owner-reviewed typed dependency declarations and a conflict-resolution rule
   for graph versus catalog.
3. Authoritative individual feature contracts and registry decisions for
   missing rows, including `F-EXT-METRIC-001` if its row is to be established.
4. Feature-scoped contract and verification evidence or an authorized
   correction for `F-CORE-001`.

P3 trust/reviewer independence, P4 broader concurrent recovery coverage, and P7
retention/restart policy remain unresolved. P6 remains fixed only within its
declared bounds. No DEV-009/DEV-010 work or Phase 7.3-R execution is authorized.

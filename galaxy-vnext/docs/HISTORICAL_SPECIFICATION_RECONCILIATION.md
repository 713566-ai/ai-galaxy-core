# Historical Specification Reconciliation

**Master Plan baseline:** v1.1.0  
**Evidence inventory:** [`EVIDENCE_INVENTORY.md`](./EVIDENCE_INVENTORY.md)  
**Rule:** source code demonstrates only the behavior directly represented and
verified. It cannot fill in an absent original specification.

## Classification key

- `CONFIRMED_HISTORICAL_SPECIFICATION`: an authoritative original spec was found.
- `CONFIRMED_IMPLEMENTATION`: source and applicable direct evidence support the
  bounded behavior.
- `EXPERIMENTAL_IMPLEMENTATION`: source exists, but operational/security or
  integrated behavior is not established.
- `PARTIAL_EVIDENCE`: some source or tests exist; scope/coverage is incomplete.
- `HISTORICAL_REFERENCE_ONLY`: an asserted historical label/reference exists,
  without recoverable authoritative detail.
- `PROPOSED_EXTENSION`: an explicit v1.1 future architecture decision.
- `UNRESOLVED`: original facts or evidence needed to settle the item are absent.

No authoritative original specification for the listed generations was found
in the repository search. Thus no row below is classified
`CONFIRMED_HISTORICAL_SPECIFICATION`.

## V-Core and earlier Galaxy Core

| Item / classification | Source location and direct evidence | Intended capability supported by evidence | Current status / v1.1 mapping | Confidence / unresolved questions |
| --- | --- | --- | --- | --- |
| Early Core / `PARTIAL_EVIDENCE` | Root `core.js`; `core-v142.js`–`core-v148.js`; `galaxy-vnext/kernel/` and `docs/IMPLEMENTATION_STATUS.md`. Root `core.js` labels V141 a Game Factory layer; vNext has a separate deterministic `SimulationKernel`. | Historical monolithic world/swarm/game hosting; current vNext separates Kernel and domains. | Map historical Core to `GAL-CORE`; preserve `SimulationKernel` as sole `WorldState` owner. | Medium for source labels; original V-Core requirements, exact generation boundaries and migration lineage unresolved. |
| V-Core title / `UNRESOLVED` | Search found versioned source, but no authoritative V-Core master spec. | No details inferred. | Do not use “V-Core” as a contract or claim. | Low; locate original source/specification if it exists elsewhere. |

## Meta-Evolution V52–V62

| Item / classification | Source location and direct evidence | Intended capability supported by evidence | Current status / v1.1 mapping | Confidence / unresolved questions |
| --- | --- | --- | --- | --- |
| V52 weighted evolution consensus / `EXPERIMENTAL_IMPLEMENTATION` | `v52-agents/orchestrator.js`, agent modules. Combines Architect, Chaos, BugHunter, Optimizer and Gatekeeper scores; code includes randomized/placeholder metrics. | Multi-agent weighted votes and conflict recording. | `META-EVOL`; proposal governance only, never authorization by vote alone. | Medium; original consensus invariants, independence, calibration and adversarial behavior unresolved. |
| V53 swarm/genomes / `EXPERIMENTAL_IMPLEMENTATION` | `v53-swarm/{swarm,agent,genome,evolution}.js`. Agents query localhost state/actions, score and mutate genomes. | Population-based agent behavior/evolution. | `SWARM` and `AGENT-FACTORY`. | Medium; source contract, persistence, deterministic replay and safe external action boundary unresolved. |
| V54 meta-evolution / `EXPERIMENTAL_IMPLEMENTATION` | `v54-meta/{meta-controller,evolution,meta-genome}.js`. Meta-agents alter mutation/selection rules and score outcomes. | Evolve policies that govern lower-level evolution. | `META-EVOL`; sandboxed policy proposal/evaluation. | Medium; no validated fitness, independent review or safe state boundary established. |
| V55 self-model / `EXPERIMENTAL_IMPLEMENTATION` | `v55-self-aware/{self-model,orchestrator}.js`. Stores metrics, reflections and labels “consciousness”; one metric includes random stability. | Metrics-based self-description and reflection loop. | `AI-INTEL` self-model, explicitly computational and not evidence of sentience. | Medium; validity, provenance, persistence and original normative intent unresolved. |
| V57 Will / `PARTIAL_EVIDENCE` | `v57-will/will-engine.js`, goal and conflict controllers. Weighted goal selection and reward-updated biases. | Goal prioritization with bounded biases. | `AI-INTEL` / governance policies; objectives remain externally authorized. | Medium; authority, conflicts and persistence not specified. |
| V58 Meta-Will / `PARTIAL_EVIDENCE` | `v58-meta/metaWill.js`; heuristic world signals adjust mutation, exploration, selection and stability rules. | Adapt evolution-policy parameters to selected metrics. | `META-EVOL`; proposals in a sandbox only. | Medium; original constraints and evaluation evidence unresolved. |
| V59 real loop / `EXPERIMENTAL_IMPLEMENTATION` | `v59-core/realLoop.js`, `v59-loop/realLoop.js`; timer loop samples state and updates Meta-Will. | Repeated feedback loop. | `GAL-CORE` lifecycle/clock only after deterministic scheduling and explicit gates. | Medium; crash handling, durable scheduling and production lifecycle unresolved. |
| V60 self-organizing registry/rewriter / `EXPERIMENTAL_IMPLEMENTATION` | `v60-self/registry.js`, `selfRewriter.js`; dynamic module registry, policy rewrite decisions and mutation of in-memory rules. | Module registration and adaptation. | `META-EVOL` with capability and policy restrictions. | Medium; isolation, audit, authorization and state rollback unresolved. |
| V61 JS mutation / `EXPERIMENTAL_IMPLEMENTATION` | `v61-mutation/codeMutator.js`; random line mutation, backup/restore and syntax validation path. | Source mutation experiment. | `META-EVOL` proposal + isolated candidate patch, not direct production rewrite. | High for code existence; no safe deterministic patch, tests, review, durable rollback or successful integration established. |
| V62 proposal/auditor/patcher / `PARTIAL_EVIDENCE` | `v62-self/{metaWill,swarm}.js`, `auditor/auditor.js`, `patcher/patcher.js`. Heuristic patch proposals, narrow text checks, field mutation and rollback stack. | Proposal, simple audit, rule-field patch and nominal rollback. | `META-EVOL` lifecycle; audit, test, approval, apply and rollback must be independent and verifiable. | Medium; `PatcherV62.rollback()` pops a record but does not restore the target value; no complete chain established. |
| V52–V62 unified chain / `UNRESOLVED` | The above files have separate exports and partial links; vNext TI adoption is separately gated. | No complete end-to-end generation chain demonstrated. | Treat historical pieces as experiments, not a shipped autonomous evolver. | High confidence that evidence is incomplete; exact original architecture remains missing. |

## Swarm V125–V140

| Item / classification | Source location and direct evidence | Intended capability supported by evidence | Current status / v1.1 mapping | Confidence / unresolved questions |
| --- | --- | --- | --- | --- |
| V125 connector / `EXPERIMENTAL_IMPLEMENTATION` | `swarm-v125.js`; scans `core-v*.js`, spawns local child processes, assigns ports, polls/synchronizes. | Local process orchestration and world synchronization. | `SWARM` depends on independent `GAL-NET`, but the historical localhost connector is not that network. | High for code intent; authentication, lifecycle, consistency, and safe execution unresolved. |
| V127–V132 swarm iterations / `PARTIAL_EVIDENCE` | `swarm-v127.js`–`swarm-v132.js`; Express endpoints/state, localhost core/game polling, node health and worker coordination patterns. | Local coordinator and status/worker concepts. | `SWARM` proposal; no distributed guarantee inferred. | Medium; per-version specification and compatibility history absent. |
| V133 goals / `PARTIAL_EVIDENCE` | `goals-v133.js`; goal creation, priority/progress/history functions. | Goal state and completion concepts. | `AI-INTEL` goals and `SWARM` planning. | Medium; no canonical goal model or verified autonomy policy. |
| V134 planner / `PARTIAL_EVIDENCE` | `planner-v134.js`; goal decomposition, step execution/adaptation/history labels. | Plans and step tracking. | `AI-INTEL` planning; execution needs separate authority. | Medium; source-level behavior is not a durable development orchestrator. |
| V136 world builder / `PARTIAL_EVIDENCE` | `world-builder-v136.js`; generated empire/agent/event sets and game synchronization helpers. | Procedural faction/agent/event generation. | `UNIVERSE` / `GAME-FACTORY`. | Medium; world schema, determinism and persistence absent from source evidence reviewed. |
| V137 gameplay / `PARTIAL_EVIDENCE` | `gameplay-engine-v137.js`; battles, economic/world events and balance functions. | Local gameplay simulation. | `GAME-FACTORY` and `UNIVERSE` simulation. | Medium; end-to-end game acceptance absent. |
| V138 government / `PARTIAL_EVIDENCE` | `government-v138.js`; leader selection and political/diplomacy behavior. | Simulated governance. | `AGENT-CIV` governance. | Medium; authority and governance constitutional requirements unresolved. |
| V139 consciousness / `EXPERIMENTAL_IMPLEMENTATION` | `swarm-consciousness-v139.js`; state labels, memory and personality-like aggregates. | Self-description and collective state metrics. | `SWARM` collective intelligence; no consciousness claim. | High that code exists; construct validity and original specification unresolved. |
| V140 memory/personality / `PARTIAL_EVIDENCE` | `swarm-memory-v140.js`; bounded 100-state history, crisis/growth samples and derived traits. | Bounded collective history and metric-derived traits. | `AI-MEM` / `SWARM` collective memory. | Medium; no durable/semantic memory or tested transfer established. |
| V125–V140 distributed swarm / `UNRESOLVED` | Source uses localhost HTTP and fixed ports; no independent network/security acceptance found. | Historical label “swarm” only. | Must be redesigned against `GAL-NET`, `SWARM` contracts and adversarial multi-node criteria. | High confidence current evidence does not establish distributed swarm; original full design absent. |

## GameFactory V141–V148

| Item / classification | Source location and direct evidence | Intended capability supported by evidence | Current status / v1.1 mapping | Confidence / unresolved questions |
| --- | --- | --- | --- | --- |
| V141 Game Factory layer / `EXPERIMENTAL_IMPLEMENTATION` | Root `core.js`; blueprint generation from world/swarm metrics, local build/export APIs. | Game blueprint and game record generation. | `GAME-FACTORY`; no release claim. | High for code; generated output/runtime acceptance unresolved. |
| V142 design/compose/build/run / `EXPERIMENTAL_IMPLEMENTATION` | `GameFactoryV142.js`; four named phases, generated Express/WS game modules and HTML, `npm install`, process spawn/restart. | Generates a simple game project and attempts to run it. | `GAME-FACTORY` with sandbox, dependency/license review, validation, approval and lifecycle controls. | High for source; build/run was not executed for this inventory; unsafe install/restart patterns are not approved design. |
| V143 creative loop / `creative-loop-v143.js`, `core-v143.js` / `PARTIAL_EVIDENCE` | Imports and labels a creative loop; source has idea/mechanics functions. | Repeated game concept generation. | `GAME-FACTORY` creative loop. | Medium; no complete generation and acceptance evidence. |
| V144 autonomy brain / root `gameBrain` references, `core-v144.js` / `PARTIAL_EVIDENCE` | Core comments describe decisions/evolution and imports GameBrain. | Game design selection/adaptation. | `GAME-FACTORY` game brain. | Low-to-medium; original spec and complete dependency/source behavior unresolved. |
| V145 game civilization / `core-v145.js`, `gameCivilizationV146.js` / `PARTIAL_EVIDENCE` | Source labels game populations, evolution/war/selection. | Game as a simulated ecosystem. | `GAME-FACTORY` game species/civilization. | Medium; no production game simulation evidence. |
| V146 DNA/mutation / `core-v146.js`, `gameDNA.js`, `mutationEngine.js` / `EXPERIMENTAL_IMPLEMENTATION` | DNA and mutation types are imported into a core generation. | Game mechanics/configuration mutation. | `GAME-FACTORY` isolated content evolution. | Medium; deterministic validation, safety and independent evaluation unresolved. |
| V147 species/biosphere / `core-v147.js`, `gameSpecies.js`, `biosphere.js`, `brainClimate.js`, `speciesConflict.js` / `PARTIAL_EVIDENCE` | Species, climate, competition and biosphere loop source. | Evolution of generated game species/genres. | `GAME-FACTORY` game ecosystem. | Medium; no end-to-end product quality or lifecycle evidence. |
| V148 genre factory / `core-v148.js`, `genreFactory.js`, `genreDNA.js`, `industryV148.js`, `brainV148.js` / `EXPERIMENTAL_IMPLEMENTATION` | Genre mutation/drift, trend metrics and API deployment request path. | Genre/species/content generation. | `GAME-FACTORY`; generated output requires sandbox and review. | Medium; uses `Math.random`, in-memory state and local server; stable content quality and safe publishing unresolved. |
| V141–V148 original specification / `UNRESOLVED` | No authoritative versioned requirements document found. `STORE_README.md` is promotional/generated and not a version spec. | Only direct source comments/fields above. | Do not invent version-specific mechanics beyond evidence. | High confidence original detailed spec absent in searched repository. |

## Economic Stages 6.0–6.9

| Stage / classification | Source evidence | Intended capability | Current status / mapping | Unresolved questions |
| --- | --- | --- | --- | --- |
| 6.0 Economic Foundation / `CONFIRMED_IMPLEMENTATION` (bounded local) | `economy/real-economy/`, `docs/ECONOMY_STAGE6_IMPLEMENTATION_MAP.md`, direct Phase 6.0 test. Integer minor-unit accounting; local project/budget/ledger/report. | Simulated/local accounting. | `ECON` local and partial integration; no real payments. | Original full stage spec absent; no complete Kernel command boundary for all operations. |
| 6.1 Autonomous Business Brain / `CONFIRMED_IMPLEMENTATION` (bounded local) | `business-brain/`, Phase 6.1 suite. Goals, analysis, planning and invoked cycles. | Business planning/decision support. | `ECON` local; Root composes service, autonomous cycles disabled. | No external business execution. |
| 6.2 Product & Service Factory / `CONFIRMED_IMPLEMENTATION` (bounded local) | `product-factory/`, build policy and Phase 6.2 tests. Local product/project/build flows. | Product artifact workflow. | `PRODUCT` local; publication, spending and dependency install disabled by policy. | Product delivery/marketability evidence absent. |
| 6.3 Autonomous Sales / `CONFIRMED_IMPLEMENTATION` (bounded local) | `sales/`, Phase 6.3 tests. Local leads/orders/fulfillment/communication/analytics; policy prohibits external publication/payments. | Sales pipeline simulation/planning. | `SALES` local; not external customer acquisition. | Real platform/account/customer contracts absent. |
| 6.4 Financial Autonomy / `CONFIRMED_IMPLEMENTATION` (sandbox/local) | `financial-autonomy/`, Phase 6.4 tests; Root uses mock sandbox, external execution disabled. | Permissioned local budget, planning, reconciliation and risk. | `FIN-PLATFORM` local abstractions, not live finance. | Original real-money authority and jurisdiction criteria absent. |
| 6.5 Self-Sustaining Economy / `CONFIRMED_IMPLEMENTATION` (bounded local) | `self-sustaining/`, Phase 6.5 tests. Venture/org/resource/reinvestment/resilience APIs. | Internal simulated/local sustainability. | `ECON`; not real external business. | Production-cycle/verified outcomes absent. |
| 6.6 Economic Learning & Intelligence / `CONFIRMED_IMPLEMENTATION` (bounded local) | `economic-learning/`, Phase 6.6 tests; experience, outcome, strategy and prediction stores. | Local economic learning and adaptation proposals. | `ECON` / `AI-INTEL`. | Cross-store lifecycle and autonomous operation absent. |
| 6.7 Autonomous Economic Expansion / `CONFIRMED_IMPLEMENTATION` (bounded local) | `economic-expansion/`, exact cycle in controller and contract (`OBSERVE → DISCOVER → EVALUATE → PRIORITIZE → APPROVE → ALLOCATE → ESTABLISH → MONITOR → LEARN → OPTIMIZE`). | Local venture/capital/production-network proposal cycle. | `ECON`; must preserve reserve/risk/capital gates; no actual external business launch. | Historical original stage spec and live capital authority absent. |
| 6.8 Interstellar Economy / `CONFIRMED_IMPLEMENTATION` (simulated) | `interstellar/`, Phase 6.8 tests; tested `economy.trade` Kernel command path. Financial gateway/adapters are local/sandbox. | Simulated interregional/interstellar trade and financial abstractions. | `UNIVERSE`/`ECON`; not actual international trade or payment rail. | Original exact stage requirements and full lifecycle integration absent. |
| 6.9 Global Economic Platform / `PARTIAL_EVIDENCE` | `global-platform/`, Phase 6.9 tests for local accounts, card descriptors, routing, banking/compliance/crypto/developer abstractions. | Intended global finance/platform layer. | `FIN-PLATFORM`; no connected licensed provider or real financial authority. | Original specification and verified live integrations absent. |
| Unified original Stages 6.0–6.9 spec / `UNRESOLVED` | Implementation map is later inventory; source/tests are not original architecture specification. | Stage labels preserved without inventing omitted stage rules. | Reconciled into `ECON`, `FIN-PLATFORM`, `GALAXY-ECON-EXT`. | Obtain source-authoritative stage specifications if available. |

### Stage 6.7 safeguards retained and clarified by v1.1

The historic local cycle order is preserved exactly. Future external-business
adaptation must additionally require: reserve floors before allocation;
bounded per-venture and aggregate exposure; no borrowing without separate
authorization; auditable approval and allocation records; loss, liquidity,
concentration, supplier, and market-exit boundaries; milestone-based funding;
stop/containment and recovery plans; and production-network expansion only
after capacity, demand, compliance and risk review. The order of stage names is
not permission to bypass separate authorization.

## Organizations C18–C20

| Item / classification | Source location and direct evidence | Current status / mapping | Confidence / unresolved |
| --- | --- | --- | --- |
| C18 dynamics / `CONFIRMED_IMPLEMENTATION` (bounded simulation) | `agents/organizations.js`; `tests/phase4-c18-dynamics.js` exercises relationships, mutual aid, trade breach/competition, alliances, reputation and diplomatic stance. | Map to `AGENT-CIV` social/economic interactions. Tests are in-process simulation evidence. | Medium-high for covered cases; full C1–C20 source-to-test matrix and persisted integrated lifecycle absent. |
| C19 infrastructure / `CONFIRMED_IMPLEMENTATION` (bounded simulation) | `agents/organizations.js`; `tests/phase4-c19-infrastructure.js` exercises asset caps/levels, investments, reservation/refund, production and multi-org chains. | Map to `AGENT-CIV`, `UNIVERSE`, `ECON`. | Medium-high for test bodies; not real production or external supply-chain infrastructure. |
| C20 emergence / `CONFIRMED_IMPLEMENTATION` (bounded simulation) | `agents/organizations.js`; `tests/phase4-c20-emergence.js` exercises metrics, clusters, shocks/repair, adaptation, history/bounds and determinism/conservation. | Map to `AGENT-CIV` governance/emergence. | Medium-high for covered cases; not complete civilization simulation. |
| Original C18–C20 specifications / `PARTIAL_EVIDENCE` | Test names/comments and source contracts provide bounded concepts; no original authoritative spec discovered. | Preserve implemented concepts but state the v1.1 normative requirement is the new stable requirement IDs. | Exact original scope, omissions and acceptance remain unresolved. |

## Other repository generations

| Evidence | Classification | Reconciliation |
| --- | --- | --- |
| Root `STORE_README.md` promotional installation/features and links | `HISTORICAL_REFERENCE_ONLY` | Claims such as “fully autonomous” are not accepted as operational evidence. |
| Root `swarm-real-tor.js`, `swarm-real-tor-fixed.js`, `swarm-network-virus*`, `swarm-infected.js`, `swarm-adapter*` | `EXPERIMENTAL_IMPLEMENTATION` / security-sensitive historical source | Not executed or treated as a security-reviewed Galaxy Network. No code reused as a trust/privacy contract. |
| Root `v130-evolution-core.js`, `v151.js`, `v162-swarm.js`, `v163-swarm-net.js`, and `core/v66`–`core/v75` | `PARTIAL_EVIDENCE` | Version-named implementation evidence; lineage and authoritative design documentation not recovered. Map only direct concepts into `GAL-CORE`, `GAME-FACTORY`, `SWARM`, or `META-EVOL`. |
| Root generated/game-build content and generated READMEs | `HISTORICAL_REFERENCE_ONLY` | Artifacts do not establish reproducible generation, product acceptance, safe distribution or maintenance. |
| `galaxy-vnext` current architecture and tests | `CONFIRMED_IMPLEMENTATION` only for individually cited bounded behavior | vNext is the intended canonical target; statuses remain those in `IMPLEMENTATION_STATUS.md`. |
| GALAXY-DEV-007 whole-ecosystem and `GALAXY-ECON-EXT` scope | `PROPOSED_EXTENSION` | Canonical v1.1 requirements from approved scope and mandatory amendments, not recovered facts about older versions. They are planned capabilities, not current implementation. |

## Canonical mappings

Historical names map by demonstrated concern, not by generation number:
V-Core → `GAL-CORE`; V52–V62 → `META-EVOL` / `AI-INTEL`; V125–V140 →
`SWARM`, `AI-MEM`, and `AGENT-CIV`; V141–V148 → `GAME-FACTORY`; Stage 6 →
`ECON`, `PRODUCT`, `FIN-PLATFORM`, and the proposed independent
`GALAXY-ECON-EXT`; C18–C20 → bounded `AGENT-CIV` capabilities. These mappings
are not claims of implementation equivalence or inherited authorization.

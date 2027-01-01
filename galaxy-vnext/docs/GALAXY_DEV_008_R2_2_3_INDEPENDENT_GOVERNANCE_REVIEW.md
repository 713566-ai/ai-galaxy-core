# GALAXY-DEV-008 R2.2.3 Independent Governance Architecture Review

**Reviewed artifact:** `docs/GALAXY_DEV_008_R2_2_2_HYBRID_AUTONOMOUS_GOVERNANCE_ARCHITECTURE.md`
  
**Review type:** read-only adversarial architecture review  
**Verdict:** **REJECTED** as an implementation-ready architecture; retain only as a
useful non-authoritative design draft pending the corrections in §10  
**Implementation / authority:** no implementation exists for the proposed
Council; authority and bootstrap remain blocked  
**Milestones:** DEV-007 **NOT ACCEPTED**; DEV-008 **NOT ACCEPTED / BLOCKED**

This review does not authorize adoption, implementation, governance activation,
canonical policy modification, or any downstream milestone.

## 1. Executive verdict

R2.2.2 is unusually explicit that it is proposed and unauthorised, and it
preserves the Kernel ownership boundary at the design level. It correctly
rejects AI-only self-bootstrap and provides useful initial interfaces, failure
scenarios, and a future roadmap.

It is **not yet safe or sufficiently specified to implement**:

- The proposed quorum counts only present voters. In the AI-continuity case,
  four affirmative votes can approve an ordinary or strategic decision with
  only six of twelve Council seats present. Domain diversity constrains quorum
  composition, but the report does not require affirmative votes themselves to
  span independent domains. A four-seat coordinated minority can therefore
  pass a strategic proposal.
- Provider/model “failure domains” and lineage clusters are not operationally
  defined or verifiable. The report acknowledges this uncertainty but still
  makes them decisive for quorum and authority.
- Constitutional governance has a two-body vote but no anti-capture rule for
  gradual Council/CGP seat replacement, no fixed amendment electorate, and no
  enforceable limit on amendments that successively redefine the protected set.
  Its own membership/succession rules depend on a constitution whose legitimate
  initial root remains absent.
- The bootstrap section correctly says no model is authorized. It gives
  alternatives, not a legitimate project-evidenced bootstrap path. This is the
  principal authorization blocker, not a technical detail.
- Proposed Control Plane interfaces are specifications, not existing APIs.
  Existing IDs, reviewer records, artifact digests, provider routing, and
  callbacks do not authenticate Council authority or independently qualify a
  vote.
- Partition fencing, threshold signing, anti-rollback, identity binding,
  key recovery, and canonical write authorization are described at a
  requirements level but lack protocol/state-machine details and accepted
  implementations.

### Decision

**REJECTED** as implementation-ready. The proposal can serve as an input to a
new, separately authorized design revision. No actual authority can be inferred
from the rejection or from the architecture report.

## 2. Review basis and requirements verification

### Primary evidence inspected

The claims below were checked against the underlying project sources, not
accepted solely from R2.2.2:

- `docs/MASTER_PLAN_CHANGE_POLICY.md` (`GALAXY-GMP-CHANGE` 1.0.0), especially
  `Authority` lines 7–15, `Change classes` 17–33, `Required change lifecycle`
  35–48, `Prohibited shortcuts` 63–69, and `Audit record` 71–77.
- `docs/GLOBAL_MASTER_PLAN.md` (`GALAXY-GMP` 1.2.0), §2 lines 38–58,
  §7 lines 149–157, and §9 lines 174–187.
- `docs/DEVELOPMENT_ROADMAP.md` (`GALAXY-ROADMAP` 1.2.0), DEV-007 through
  DEV-010 rows 75–78.
- `docs/MILESTONE_AND_ACCEPTANCE_MATRIX.md` 1.2.0, DEV-007/008/009/010 rows
  12–15.
- DEV-007 source/acceptance evidence: `docs/EVIDENCE_INVENTORY.md` (scope and
  evidence limitations, lines 1–23), `docs/ARCHITECTURE_COVERAGE_AUDIT.md`
  (`Validation and readiness`, lines 156–173), and
  `docs/DEPENDENCY_GRAPH.md` (authority/order status, lines 1–8 and 153–165).
  These establish review readiness and sequencing, not DEV-007 acceptance.
- `docs/SUBSYSTEM_SPECIFICATIONS.md` (`GALAXY-SUBSYS` 1.2.0), AI-PROVIDER
  lines 87–119 and SELF-DEV lines 657–701.
- `docs/GALAXY_DEV_008_R2_BASELINE.md`, R1 implementation/test observations
  lines 30–41 and test results lines 43–63.
- R1 material is represented by the observations and tests recorded in
  `docs/GALAXY_DEV_008_R2_BASELINE.md`; the R2.2.1 authority audit reports that
  no separate R1 report was found (`docs/GALAXY_DEV_008_R2_2_1_GOVERNANCE_AUTHORITY_AUDIT.md`,
  §`Existing DEV-007 and DEV-008 evidence`, lines 82–100).
- `docs/GALAXY_DEV_008_R2_REMEDIATION_REPORT.md`, disposition lines 1–19 and
  unresolved trust/dependency blockers lines 21–52.
- `docs/GALAXY_DEV_008_R2_1_BASELINE_SUPPLEMENT.md`, blockers lines 142–165.
- `docs/GALAXY_DEV_008_R2_1_REMEDIATION_SUPPLEMENT.md`, ID-P1…P7 lines 28–36
  and remaining blockers lines 150–162.
- `docs/GALAXY_DEV_008_R2_1_CANONICAL_RECONCILIATION.md`,
  `docs/GALAXY_DEV_008_R2_1_FEATURE_TRACEABILITY.md`,
  `docs/GALAXY_DEV_008_R2_2_SOURCE_AND_DECLARATION_REGISTER.md`, and
  `docs/GALAXY_DEV_008_R2_2_1_GOVERNANCE_AUTHORITY_AUDIT.md`.
- `docs/DATA_OWNERSHIP.md` lines 3–7, 34–39; `docs/EVENT_CONTRACTS.md`
  lines 3–21, 23–47; `docs/PHASE_7_3_R_ACCEPTANCE.md` lines 3–12, 27–45.

Implementation evidence inspected includes:

- `agents/engineering/roadmapEngine.js` acceptance validation, lines 1410–1465.
- `agents/engineering/reviewGate.js` caller-asserted reviewer identity comment,
  lines 32–36, and review checks.
- `agents/engineering/engineeringRuntimeFactory.js` reviewer and provider
  wiring, lines 149–209.
- `agents/engineering/internalEngineeringTeam.js` role composition and
  `createRoadmapEngine` construction, lines 23–112.
- `agents/engineering/providerRouter.js` discovery, capability routing and
  provider health, lines 34–143.
- `agents/engineering/integrationManager.js` scoped path and integration
  checks, lines 1–70.
- `agents/engineering/masterSpecIngestor.js`,
  `persistentTaskLedger.js`, `artifactEvidenceVerifier.js`,
  `phase73Gate.js`, `taskAdmission.js`, `toolPermissionPolicy.js`, and the
  relevant DEV-008/review/ledger tests.

### Requirements matrix

This matrix evaluates what R2.2.2 **specifies**, separately from whether the
mechanism exists. `PASS` means the design requirement is directly represented;
it does not mean implementation or authorization.

| # | Agreed requirement | Status | Evidence and review finding |
| --- | --- | --- | --- |
| 1 | Hybrid human and AI membership | **PASS** | R2.2.2 §§3.1–3.2 (lines 94–137) specifies human and AI voting seats plus specialist bodies. Appointment legitimacy remains unestablished. |
| 2 | AI-only ordinary decisions | **PASS** | §§1, 5.2–5.3 (lines 39–49, 300–346) define an AI-continuity quorum and ordinary majority. This is proposed, not authorized or implemented. |
| 3 | AI-only strategic decisions | **PASS** | §§1, 5.2–5.3 expressly permit AI-only strategic votes. Existing policy compatibility remains conditional on a future authorized change (§8.2, lines 563–581). |
| 4 | No mandatory human availability | **PASS** | AI continuity quorum and constitutional AI operation are explicit (§§5.3, 6.2, 6.3). Legal/financial actions remain separate and may retain human/qualified-party requirements. |
| 5 | Collective authority; no unilateral AI control | **PARTIAL** | One-seat/one-vote and two-body constitutional votes (§§3.2, 5.2) prevent formal single-agent approval. But the present-voter denominator permits a small coalition, and common control over multiple seats/keys is not prevented. |
| 6 | Independent review | **PARTIAL** | §§3.1, 4.2, 5.1, 9.1–9.2 require separate reviewers, blind analysis and digest binding. There is no enforceable identity/ownership separation or concrete independent reviewer quorum. Current `reviewGate.js:32–36` explicitly says IDs are caller assertions. |
| 7 | Provider and model diversity | **PARTIAL** | §4.2 (lines 214–244) recognizes correlated lineage and unknown-as-correlated handling. “Material common dependency,” failure-domain definition, attestations, cluster adjudication and minimum affirmative-vote diversity are unspecified/unverified. |
| 8 | Constitutional protection | **PARTIAL** | §6 enumerates protected scope and separate voting. Gradual capture of Council/CGP composition and successive weakening of invariants are not bounded by an anti-entrenchment rule. |
| 9 | Evolvable governance | **PARTIAL** | §§6.2–6.3 propose constitutional changes and succession. Authority to bootstrap, replace guardians, change thresholds and recover compromised roots is circular/underspecified. |
| 10 | Auditable decisions | **PARTIAL** | §§4.3, 7.3, 9.2 and 9.4 specify detailed records, hashes and replicas. No consensus/ordering protocol, trusted identity proof, retention policy, or immutable deployed store exists; a hash is not a legitimacy proof. |
| 11 | Root of Trust | **PARTIAL** | §7.1–7.4 specifies a hierarchy and objects, but the root issuer, key protocol, custody, consensus, recovery quorum and independent trust anchors are not chosen or implemented. |
| 12 | Legitimate bootstrap | **PARTIAL** | §8.1 rejects AI-only and Control Plane self-appointment and names alternatives. It explicitly says none is authorized and no project-evidenced principal exists. No executable bootstrap can currently be completed legitimately. |
| 13 | Delegation and revocation | **PARTIAL** | §§3.3, 7.1–7.2 define mandate certificates, expiry/revocation and succession in principle. Issuer legitimacy, proof format, revocation freshness under partition, and key compromise authority remain unspecified. |
| 14 | Control Plane integration | **PARTIAL** | §9 is a coherent proposed boundary and preserves the Kernel design. Every governance interface is new or only analogous to insufficient task components; none is an existing Governance API. |
| 15 | Failure and recovery behavior | **PARTIAL** | §10 covers all requested scenarios, and §§5.4–5.5, 7.4 add fail-closed behavior. Recovery/partition semantics do not define a proven unique-writer protocol, and some emergency/old-root paths can strand or reactivate authority. |

No requirement is fully verified as an operating capability. Several pass only
as *design intent* and remain contingent on legitimate authorization.

## 3. Adversarial findings

Severity: **CRITICAL** means unsafe to adopt without correction;
**HIGH** means an important integrity/availability property is not established;
**MEDIUM** means a material implementation or operational ambiguity.

| ID / severity | Attack or failure scenario | Affected design component | Evidence | Consequence | Required mitigation | Already addressed in R2.2.2? |
| --- | --- | --- | --- | --- | --- | --- |
| `HAGC-ADV-001` **CRITICAL** | **Governance capture:** four coordinated seats vote YES while six AI seats are present. With six present, ordinary majority is four; strategic 2/3 is also four. Quorum can include four failure domains, but the four YES votes need not span them. | §5.3 quorum/denominator and §5.2 thresholds. | R2.2.2 lines 322–346 and 337–340. Six AI seats may satisfy quorum; denominator is present eligible seats; threshold is present-voter fraction. | Four of twelve seats (one-third) can enact a strategic change; if two share an operator/provider, effective control may be even more concentrated. No unilateral agent is needed. | Require a meaningful affirmative coalition (seat and independent-domain constraints on YES votes), cap common operator/beneficial control across seats, test collusion, and state the unavoidable autonomy/capture tradeoff. Calibrate thresholds against fixed electorate and outage cases. | **PARTIAL.** Collective vote exists, but affirmative-vote diversity and control-domain caps do not. |
| `HAGC-ADV-002` **CRITICAL** | **Model monoculture:** different providers expose the same model lineage, shared safety stack, common retrieval/memory, or common orchestration; provider outage/compromise correlates the Council. | §§3.2, 4.2, 5.3 provider/model diversity. | R2.2.2 lines 119–137, 214–244, 343–346; AI-PROVIDER spec says provider contract, authorized accounts, independent benchmarks and production failover remain open (`SUBSYSTEM_SPECIFICATIONS.md:87–119`). | Quorum can count nominally separate domains that share a single failure/capture point; votes and “independent” reviews become correlated. | Define a conservative, auditable lineage graph and evidence source; count shared control, model, data, orchestration and key operators; require affirmative support across qualified domains; unknown lineage must not count. Independently validate attestations. | **PARTIAL.** It recognizes correlation but does not operationalize or verify independence. |
| `HAGC-ADV-003` **HIGH** | **Strategic autonomy hidden dependency:** a “strategic” architecture proposal triggers affected-owner, legal, financial or security authorization that can only be supplied by an unavailable human; or “human presence not required” is read as permission to waive it. | §§1, 5.2–5.3, 8.2. | R2.2.2 lines 300–313 and 565–578; existing policy requires required human/legal/financial/security authorization (`MASTER_PLAN_CHANGE_POLICY.md:43–45`). | AI-only final decision is not available for the class claimed, or implementation silently bypasses extant policy. | Separate domain-scoped strategic architecture decisions from actions requiring external legal/financial authority. Define which required approvals are delegable and which are not; never imply Council vote creates legal authority. | **PARTIAL.** “Where applicable” and policy-contingency are present, but the exact no-human scope is unresolved. |
| `HAGC-ADV-004` **CRITICAL** | **Constitutional capture by gradual amendment:** Council changes membership/succession or CGP selection in one valid vote, then changes threshold or protected-set interpretation in later votes. | §§3.3, 6.1–6.3. | R2.2.2 lines 172–177, 414–457. Composition and threshold may change “only by the constitutional procedure,” but that procedure uses the potentially captured bodies. | A captured majority can preserve procedural form while progressively removing meaningful checks. “Enumerated invariant” protection can be weakened by redefining interpretation or panel composition. | Define non-amendable baseline invariants under ordinary/strategic authority; require delayed, multi-epoch and non-overlapping reviewer/key transition; lock minimum independent-domain and anti-capture properties; define succession without incumbents appointing their own replacement majority. Explicitly state the residual root legitimacy dependency. | **PARTIAL.** High threshold and separate panel exist; anti-capture and constitutional entrenchment are incomplete. |
| `HAGC-ADV-005` **CRITICAL** | **Bootstrap circularity:** the first Council/CGP or root key is declared valid by the Council it creates, by a Control Plane record, or by AI-generated proof. | §7 trust hierarchy and §8 bootstrap. | R2.2.2 lines 463–474, 548–581; policy says approvers must be established in a relevant governance process (`MASTER_PLAN_CHANGE_POLICY.md:12–15`); R2.2.1 audit §1/§9 says no such process/principal exists. | No legitimate first issuer exists; all later signatures may be cryptographically valid but lack authority. | Preserve bootstrap as a hard external legitimacy blocker. Require a pre-existing legitimately empowered source and a founding instrument; do not permit the Council to validate its own origin. | **YES, as a blocker only.** Alternatives are explicitly unauthorized; no bootstrap is established. |
| `HAGC-ADV-006` **CRITICAL** | **Identity forgery / delegation theft:** an agent copies `seatId`, replays a mandate, uses a compromised model/provider session, or presents a revoked certificate during offline operation. | §§4.1, 7.1–7.2, 9.1. | R2.2.2 lines 189–197, 478–512. It names keys/certificates but does not define binding ceremony, proof-of-possession, key custody, nonce/replay rules, or revocation freshness protocol. Current evidence fields are caller supplied (`roadmapEngine.js:1431–1442`; `reviewGate.js:32–36`). | Forged ballot, review or authorization appears to belong to a valid seat; revoked authority may persist through partitions. | Specify a standard reviewed signature/certificate protocol, protected key custody, proof-of-possession and anti-replay, issuer chain, online/offline revocation policy, epochs, expiration and recovery. Bind model execution results to seat signatures without giving providers root keys. | **PARTIAL.** Identity objects and epochs are proposed; authenticated binding and protocol are absent. |
| `HAGC-ADV-007` **HIGH** | **Reviewer collusion:** proposer, reviewer and voter are distinct IDs but one operator, model lineage, provider account, orchestration process or governance key controls them. | §§3.1, 3.3, 4.1–4.2, 5.1, 9.1. | R2.2.2 lines 101–105, 178–183, 199–244; `reviewGate.js:32–36` explicitly says reviewer IDs are caller assertions. | Procedural separation is nominal; one principal can author, certify evidence, review and vote. | Enforce principal/controller/key/provider ownership separation, not string inequality; bind reviewer assignment before proposal access; require independent-domain review and a verifier not controlled by proposer or voter. Record conflicts and recusals before electorate freeze. | **PARTIAL.** Role separation and conflict declaration are specified; common-control detection/enforcement is not. |
| `HAGC-ADV-008` **HIGH** | **Provider compromise or majority provider loss:** one provider controls several seats/models or all its seats become unavailable. | §§3.2, 4.2–4.3, 5.3, 10 scenarios 2/5. | R2.2.2 lines 119–137, 227–244, 322–346, 666–669; provider router only discovers/routs configured providers and tracks health (`providerRouter.js:34–105`). | A provider compromise can influence quorum, while losing a provider can make the 6-seat/4-domain quorum unattainable. “Proceed if quorum remains” has no defined requalification or seat-replacement timing. | Define hard cap per provider/control plane and lineage; model quorum availability; prequalify alternates; never dynamically lower threshold. If quorum is unavailable, defer strategic/constitutional decisions and preserve current state. | **PARTIAL.** Failure is recognized; share caps and verified diversity are incomplete. |
| `HAGC-ADV-009` **CRITICAL** | **Conflicting partition decisions:** two partitions use the same electorate snapshot or stale “active ballot epoch”; intersecting voters equivocate or both finalizers issue certificates before reconciliation. | §§5.3, 7.3–7.4, 9.2, 9.4. | R2.2.2 lines 328–346, 514–546, 611–620, 654–659, 671–675. “One active ballot epoch,” fencing and leases are named without consensus/quorum-intersection, leader/term, durable lock, or signature-equivocation rules. | Two valid-looking certificates may both satisfy local checks. Later “merge” has no deterministic rule for already executed conflicting changes. | Specify a linearizable/consensus-backed decision finalization or a non-equivocation threshold signing protocol with quorum intersection and fencing tokens. Define execution only after globally unique certificate finality; partitioned components may prepare, never finalize. | **PARTIAL.** Quarantine is stated; unique finality protocol is missing. |
| `HAGC-ADV-010` **HIGH** | **Old-backup recovery attack:** restore a stale governance ledger and stale revocation set when “latest independent checkpoint” is unavailable or shares the same compromise. | §§7.3–7.4, 10 scenario 10. | R2.2.2 lines 514–546, 673–675; current R2.1 P4/P7 still report broad recovery/retention gaps (`R2_1_REMEDIATION_SUPPLEMENT.md:33,36`). | A revoked seat can reappear or valid decisions can disappear; a hash chain alone cannot detect truncation without a trusted monotonic anchor. | Require a root-anchored monotonic epoch/checkpoint from independent trust domains, rollback-resistant storage or equivalent, threshold verification of latest revocations, and explicit behavior when anchors are unavailable: read-only quarantine. Test crash/restart/partition/revocation races. | **PARTIAL.** Stale backups are recognized, but anchor and consensus assumptions are unspecified. |
| `HAGC-ADV-011` **HIGH** | **Emergency abuse/permanent bypass:** repeated holds, “automatic reversion” after an emergency containment, or an undefined emergency Council quorum is used to authorize a substantive change. | §§5.2, 5.5, 6.2, 10. | R2.2.2 lines 307, 376–390, 426–434, 665–675. Emergency class refers to “Council emergency quorum” without defining its threshold. A containment rollback may re-enable the compromised state. | Emergency path can be abused or produce an unsafe automatic reversal; challenge/hold may become de facto indefinite or substantive approval may bypass standard review. | Define emergency quorum and exact permitted operations; containment holds must not grant write authority. Rollback to a known-safe state requires an independently authorized recovery decision, not timer expiry alone. Add non-renewable or separately reviewed extension and after-action invalidation/review. | **PARTIAL.** Containment-only intent/expiry exists; decision semantics and safe rollback are incomplete. |
| `HAGC-ADV-012` **CRITICAL** | **Control Plane escalation:** proposal fields or a `DecisionFinalizer` output are converted to `approved: true`/caller-supplied ID and passed to task integration, or a scoped path includes canonical policy files. | §§9.1–9.4, 10 scenario 8. | R2.2.2 lines 589–620, 636–659; current `integrationManager.js:27–57` protects relative path mechanics but has no governance certificate/root authority check. Runtime docs put operator authentication/scope choice on the caller (`docs/ENGINEERING_RUNTIME.md:90–105`). | Governance proposal bypasses established task gates or directly writes canonical sources without legitimate approval; proposal becomes an authorization token. | Make executor accept only a verified, one-shot capability from an independently configured authority verifier, not proposal/ballot JSON. Enforce canonical path policy at the write boundary; require existing policy/DEV gates; preserve reviewer and verification gates. Reject all unrecognized approval fields. | **PARTIAL.** Design explicitly separates proposal and execution, but the gate is proposed and not implemented; present integration is insufficient. |

## 4. Bootstrap analysis

The current project evidence does not identify an authorized principal or a
bootstrap instrument. `MASTER_PLAN_CHANGE_POLICY.md:12–15` explicitly says
approvers must be established in a relevant governance process; it does not
create that process. `docs/GALAXY_DEV_008_R2_2_1_GOVERNANCE_AUTHORITY_AUDIT.md`,
§§1, 3 and 9, records the exact missing authority, policy-amendment authority
and bootstrap mechanism.

R2.2.2 §8.1 (lines 550–561) correctly calls its options unauthorized. Model A
and B require an already legitimate principal set; Model C requires a valid
founding instrument; Models D and E are rejected. Therefore:

- **Can the Council authorize its own initial authority? No.**
- **Can project files, a user prompt, tests, a Control Plane record, or a
  generated signature establish the root? No evidence supports that.**
- **Can the design continue without a legitimate bootstrap?** It can remain a
  non-authoritative design and support read-only analysis. It cannot issue
  canonical approvals or activate voting authority.

The design must retain this blocker without naming a founder, owner, legal
entity, or operator. A future legitimate external/organizational instrument may
provide a route, but no such source is evidenced here. No test can resolve this
legitimacy question.

## 5. Constitutional security analysis

### What is sound

- R2.2.2 §§6.1–6.2 enumerates a finite protected scope, separates ordinary
  Council decisions from constitutional changes, requires concurrent bodies,
  and rejects a unilateral guardian veto.
- §§6.3 and 7.4 preserve a fail-closed route when root recovery cannot be
  trusted.
- The no-human-required constitutional flow is at least contemplated (§6.2,
  lines 422–425).

### What is not established

1. **The “finite, versioned list” has no immutable interpretation authority.**
   A strategic proposal can gradually redefine what qualifies as “touches” an
   invariant, alter the list, or change the decision process by a sequence of
   individually threshold-passing changes.
2. **The same bodies govern CGP composition and its checks.** The report says
   composition/threshold changes use the constitutional procedure but does not
   prevent the current coalition from replacing guardians in batches and then
   lowering meaningful protection.
3. **The old/new key-overlap rule is not defined.** If the old root is
   compromised or unavailable, “recovery procedure” becomes the real authority;
   that procedure has no defined independent issuer/threshold.
4. **A threshold is not a legitimacy proof.** A supermajority of keys issued
   from an illegitimate or captured root remains illegitimate/captured.
5. **Bounded veto expiry is ambiguous.** Lines 426–434 say unresolved
   constitutional changes do not activate, while the hold expires to a recorded
   decision state. There is no definitive procedure ensuring the hold cannot
   be repeatedly refiled or that a proven invariant violation is not passed
   after the hold expires.
6. **Autonomous evolvability versus immutable trust has no complete resolution.**
   A principled design can make ordinary constitutional rules amendable while
   preserving a small core of process invariants, but R2.2.2 has not specified
   which properties are unamendable by any Council generation, nor a legitimate
   authority to alter those properties.

### Required constitutional model

Before implementation, specify (without assuming bootstrap):

- immutable-during-ordinary-governance rules: no single actor, fixed
  non-equivocation/finality requirement, threshold/independence floor,
  authenticated delegation/revocation, audit continuity, Kernel sole writer,
  and prohibition on self-authorizing policy changes;
- which constitutional clauses may evolve and which require root succession;
- amendment delay, generation/seat-rotation constraints, independent reviewers
  and affirmative-domain diversity;
- panel appointment/removal and recovery when old guardians are unavailable or
  compromised;
- deterministic appeal/hold deadlines and a way to prevent repeated
  same-evidence holds;
- failure behavior that lets ordinary safe decisions continue under the last
  valid constitution while suspending only the disputed high-risk operation.

Even then, no internal procedure can prove its own initial legitimacy. Bootstrap
remains an external prerequisite.

## 6. AI independence analysis

R2.2.2 §4.2 correctly states that different names/prompts/providers are not
independence and that unknown lineage should be correlated. The design remains
non-operational because it does not define a trusted source for lineage
attestations, a falsifiable clustering rule, or what evidence permits splitting
a cluster. `AI-PROVIDER` spec §`AI-PROVIDER` (`SUBSYSTEM_SPECIFICATIONS.md:87–119`)
still lists authorized account management, independent benchmark and
production failover evidence as gaps. Existing `providerRouter.js` discovers
provider/model/capability records and health; it does not attest training
lineage, common operators, provider independence or inference integrity.

Minimum properties recommended for any future voting eligibility:

1. Unique, authenticated seat key and active scoped mandate.
2. No shared controller/beneficial administrator capable of signing multiple
   seats as separate members.
3. Disclosed model family, provider, inference host, training/fine-tuning
   lineage where known, common retrieval/memory, tools, orchestration, and
   security dependencies.
4. Conservative cluster treatment where a shared control or failure dependency
   is unknown.
5. Independent first-pass analysis before common deliberation; no shared
   mutable memory during initial review.
6. Evidence of resistance to common adversarial/correlation tests, updated
   periodically; this is probabilistic evidence, not proof.
7. A provider failure or compromise removes its affected seats as one domain;
   no unqualified fallback is counted.
8. Independence must apply both to quorum **and affirmative votes/reviewers**,
   not only to the set of present seats.

### Critical questions answered

- **Minimum independence:** unique credential/mandate plus demonstrably
  separate control, provider/inference domain, model lineage and review
  evidence; unknown common control counts as one cluster. Different model
  labels alone are insufficient.
- **Voting weight:** prefer equal weight per qualified seat for explainability.
  Use independence as a hard eligibility/quorum/affirmative-domain constraint,
  not a continuously variable opaque weight. Otherwise an unverifiable
  “independence score” becomes a new authority lever. Enforce caps per
  provider, model lineage and common administrator.
- **Majority provider loss:** do not lower threshold or relabel correlated
  models as independent. If qualified AI-only quorum and affirmative-domain
  conditions remain, continue; otherwise defer the decision and keep the last
  accepted architecture. Maintain qualified alternates in advance.
- **Strategic autonomy:** can coexist with constitutional constraints only
  inside a valid delegated scope and with AI-only quorum/affirmative-domain
  thresholds; sensitive external/legal/financial acts remain separately
  authorized. Current policy must first be legitimately changed if autonomous
  Council approvals are otherwise “model-only.”

## 7. Control Plane compatibility and interface implementability

Existing source confirms bounded task/control mechanisms, not a governance
Council. `roadmapEngine.js:1414–1462` checks evidence/artifact and source
digests, record digest and timestamp, then calls optional
`verifyAcceptanceAuthority`; absent verifier means
`acceptance.authority_unverified`. R2.1 ID-P3 (`R2_1_REMEDIATION_SUPPLEMENT.md:32`)
and R2.2.1 `GOV-TRUST-004` state no trusted authority is configured.

`reviewGate.js:32–36` says reviewer IDs are caller assertions, not
authentication. `internalEngineeringTeam.js:37–80` composes one OpenCode agent
with architecture planner, developer and independent-review adapters by
configuration; this does not prove independent model/provider or person
identity. `engineeringRuntimeFactory.js:149–209` derives a reviewer session ID
and routes to discovered models, not an authorized governance identity.
`providerRouter.js:47–105` confirms provider discovery and capability selection
but no independence graph.

`integrationManager.js:27–57` confines safe relative paths and a source root;
it does not verify a governance certificate or deny canonical policy paths.
`docs/ENGINEERING_RUNTIME.md:80–105` places caller authentication/scope and
approval identity responsibility on the caller. These do not meet R2.2.2’s
proposed canonical authorization boundary.

| R2.2.2 proposed interface | Classification | Independent evidence / gap |
| --- | --- | --- |
| `GovernanceProposalAPI.submit` | **MISSING** | No governance proposal schema/API or authenticated proposal principal exists. Existing task admission is not a canonical proposal endpoint. |
| `GovernanceTriage.classify` | **MISSING** | No independent governance class/risk adjudicator. Parser findings are deterministic reconciliation, not authorized change classification. |
| `ReviewOrchestrator.assign` | **EXISTING BUT INSUFFICIENT** | `internalEngineeringTeam.js:73–80`, `engineeringController.js:259–289` run task review and bind a digest; reviewer ID/key/provider independence is not authenticated. |
| `BallotService.open/submit/close` | **MISSING** | No membership electorate snapshot, mandate check, signed ballot, quorum, threshold or partition-safe finality service. |
| `DecisionFinalizer.finalize` | **MISSING** | `roadmapEngine` validates imported acceptance evidence; it does not compute Council decisions or issue threshold certificates. |
| `CanonicalAuthorization.verify` | **EXISTING BUT INSUFFICIENT** | `roadmapEngine.js:1434–1442` has an optional caller-injected callback and fails closed without it. No trust registry, key/mandate verification, revocation, class or change-scope authority is configured. |
| `CanonicalChangeExecutor.apply` | **EXISTING BUT INSUFFICIENT** | `integrationManager.js` has scoped, digest/review/test gated writes and rollback. No governance capability verification or canonical path policy is established. |
| `EvidenceVerifier.verify` | **EXISTING BUT INSUFFICIENT** | `artifactEvidenceVerifier.js`/`roadmapEngine.js` verify bounded bytes/digests and checkpoint state. They do not prove legitimate identity, independent execution, source truth, or approval authority. |
| `GovernanceLedger` | **EXISTING BUT INSUFFICIENT** | `persistentTaskLedger.js` is durable bounded task/project state with revision/checksum behavior; it is not a signed, consensus-ordered, append-only governance ledger with root epochs/revocation checkpoints. |
| `KernelCommandGateway` | **EXISTING BUT INSUFFICIENT** | Kernel command authorization and `KernelEventAdapter` boundaries exist (`DATA_OWNERSHIP.md:3–7,34–39`; `EVENT_CONTRACTS.md:3–21`). A governance-specific adapter/command policy is missing. Council must never receive direct `WorldState` access. |

None of the proposed Council services is **EXISTING AND VERIFIED** as a
governance service. The underlying Kernel ownership contract is existing and
documented; the R2.2.2 integration endpoint is not.

### Kernel and authorization answer

The architecture is compatible **as a design constraint** in §9.3
(R2.2.2 lines 624–634), but it does not guarantee the property in an
implementation. Guarantee requires:

- Council stores decisions outside `WorldState`;
- a separate trusted authorization verifier validates exact, scoped decision
  certificates;
- the Control Plane cannot translate a proposal directly into a privileged
  command;
- domain operations go through authenticated subsystem interfaces;
- any canonical world-state mutation reaches the existing Kernel command
  authorization and commit path;
- the private Kernel-origin event mechanism remains unavailable to Council
  members and ordinary consumers.

Existing `EVENT_CONTRACTS.md:5–21` proves Kernel-side provenance behavior for
events; it does not authorize Council decisions.

## 8. Missing implementation and evidence

The following are **proposed, not implemented** or are existing but insufficient:

- legitimate founding authority and bootstrap instrument;
- trusted governance principal registry, cryptographic enrollment, key custody,
  proof-of-possession, mandate/delegation verification and revocation;
- provider/model/control-plane lineage attestation and independent-domain
  adjudication;
- Council and CGP membership/term/conflict/suspension/succession state machines;
- signed proposal, immutable electorate snapshot and ballot service;
- threshold/finality/partition consensus protocol;
- independent reviewer identity and common-control separation;
- governance-grade evidence snapshots and signed review/evidence certificates;
- append-only governance ledger with anti-rollback checkpoints and
  multi-domain replication;
- one-shot authorization tokens bound to policy version, source/patch digest,
  exact canonical path and expiry;
- canonical write guard integrated at the actual source write boundary;
- safe constitutional recovery and anti-capture tests;
- adversarial suites for provider compromise, split brain, stale restore,
  equivocation, key theft, succession, threshold changes and emergency expiry.

The existing project itself records blockers: DEV-007 acceptance is absent;
DEV-008 is not accepted; dependency and feature mappings remain unresolved;
R2.1 P3 remains partial because authority/reviewer trust is not configured.
Those existing facts are not changed by this review.

## 9. Critical design questions — explicit answers

1. **How can AI-only strategic autonomy coexist with constitutional constraints?**
   By granting AI seats a final collective vote only within a valid,
   versioned delegation; requiring strategic review and affirmative support
   across qualified independent domains; and routing constitutional changes
   through a separate dual-body procedure. This is not active until legitimate
   bootstrap and authorized policy adoption. Current policy remains controlling.
2. **What minimum independence properties must voting members satisfy?**
   Unique authenticated seat credentials and mandates; separate controlling
   principals; disclosed provider/model/training/inference/retrieval/tool
   dependencies; conservative unknown-as-correlated treatment; independent
   first-pass reasoning; and affirmative-vote/reviewer diversity, not merely
   quorum diversity. No current project evidence meets this for a Council.
3. **Voting weight?** Equal seat weight is the preferable baseline for
   transparency; independence should gate eligibility/quorum/affirmative
   diversity, not produce opaque fractional votes. Common-control caps are also
   needed.
4. **Long-term human absence?** Keep AI-only quorum enabled after bootstrap;
   do not count missing humans as abstentions; do not lower thresholds when
   availability falls. If AI quorum/diversity is absent, defer and preserve
   current state.
5. **Loss of a majority of AI providers?** Treat affected seats as unavailable
   or compromised, not as transferable identities. Continue only if the
   prequalified independent AI quorum and affirmative-domain minimum still
   hold; otherwise defer. Prequalified replacement lineage can be admitted only
   through its valid mandate process.
6. **Bootstrap without an already-authorized Council?** It cannot be done by
   the Council itself. A legitimate pre-existing source must issue/authorize a
   founding instrument. Existing project evidence identifies no such source;
   retain the blocker.
7. **Constitutional rules immutable during ordinary governance?** At minimum,
   no unilateral authority, verified identity/delegation, no self-authorization,
   quorum/finality/non-equivocation, independent evidence/audit continuity,
   Kernel sole ownership, and the requirement for constitutional procedure to
   amend the constitution.
8. **How amend constitution without unrestricted escape?** Higher dual
   thresholds, independent reviewers, explicit clause-level diff, delayed
   activation, generation/seat-rotation constraints, non-equivocation,
   old/new key transition and rollback. The current proposal does not yet
   specify adequate anti-capture details; and no internal process proves initial
   legitimacy.
9. **Evidence before executable?** Verified source/evidence/patch digests;
   authenticated signer and active mandate proofs; frozen electorate and
   conflict snapshot; distinct reviewer proofs; lineage/diversity calculation;
   signed ballots and deterministic threshold recomputation; current revocation
   epoch; policy/constitution versions; migration, tests and rollback evidence;
   and one-shot exact-scope authorization certificate.
10. **Guarantee no bypass of Kernel/Control Plane?** Enforce at the write
    boundary with a verifier-issued one-shot capability, canonical path
    restrictions, and a gateway that invokes only existing authorized Kernel
    commands for `WorldState` changes. Proposal or ballot data is never a
    command. No such governance gate currently exists.

## 10. Required corrections to R2.2.2

The review rejects the current text as implementation-ready. A revised design
should correct the following exact sections; this review does not edit R2.2.2.

| Correction | Exact R2.2.2 section | Required change |
| --- | --- | --- |
| `REV-C01` Anti-capture threshold | §5.2–5.3, lines 300–346 | Analyze the four-of-twelve strategic capture case. Define affirmative-vote domain diversity, seat/controller caps, quorum intersection, and threshold denominator tradeoffs. Show that AI-only decision capability still works under stated availability. |
| `REV-C02` Independence semantics | §3.2 and §4.2, lines 111–137 and 214–244 | Define what a provider/model/control failure domain is, authoritative attestation sources, unknown/misreported lineage handling, cluster disputes, and how reviewers are kept independent from voter domains. State residual limits. |
| `REV-C03` Strategic scope | §§1, 5.2–5.3, 8.2, lines 20–49, 300–313, 563–581 | Separate autonomous architecture/priority decisions from legally, financially, externally or irreversibly authorized operations. Reconcile human/legal approvals with current policy; do not imply AI vote creates external authority. |
| `REV-C04` Constitutional anti-capture | §6.1–6.3, lines 393–457 | Define immutable-during-ordinary rules, amendable vs root clauses, seat/key rotation constraints, guardian succession/removal, staged amendment and repeated-hold handling. Prove how gradual capture is constrained while allowing bounded evolution. |
| `REV-C05` Bootstrap | §7.1–7.4 and §8, lines 459–581 | Keep options explicitly hypothetical, but distinguish a future external legitimacy prerequisite from an executable protocol. Identify the evidence the project must receive before any key/seat creation; do not invent an actor. State no adoption/approval path is available from current repository evidence. |
| `REV-C06` Identity/delegation | §§3.3, 4.1, 7.1–7.2, 9.1, lines 139–212, 461–512, 587–599 | Specify credential enrollment, proof-of-possession, issuer chain, scope, expiration, replay protection, revocation freshness, key custody and common-controller separation using reviewed standards. |
| `REV-C07` Partition finality | §§5.3–5.4 and 7.3–7.4, lines 315–374 and 514–546 | Replace “one active epoch/leases” shorthand with an explicit non-equivocation/finality protocol, quorum-intersection assumptions, fencing and deterministic recovery. Define no execution before unique finality. |
| `REV-C08` Provider loss | §§3.2, 4.2–4.3, 5.3, 10, lines 111–137, 214–268, 315–346, 661–675 | Specify provider and beneficial-control caps, failover qualification, loss of majority behavior and seat requalification. Never lower quorum or count correlated alternates. |
| `REV-C09` Emergency semantics | §§5.2, 5.5, 6.2, 10, lines 300–313, 376–390, 414–438, 661–675 | Define emergency quorum and permitted action set; distinguish containment from reversal; prohibit automatic rollback that can reactivate compromised authority; bound renewals and re-review. |
| `REV-C10` Execution authorization | §9.1–9.4, lines 583–659 | Define the actual trust boundary and exact capability validation at the filesystem/command write boundary. Make canonical-path policy explicit, bind one-use token to digest and source version, and preserve DEV-007/008 and existing gates. |
| `REV-C11` Audit/recovery | §7.3–7.4, §9.4 and §10, lines 514–546, 636–659, 661–675 | Define trusted monotonic checkpoint source, replica independence, consensus, retention, anti-rollback and corrupted/missing-anchor behavior. Include evidence proving revoked keys cannot be resurrected. |
| `REV-C12` Numerical validation | §§1, 3.2, 5.2–5.5, lines 39–49, 111–137, 300–390 | Keep numerical values as provisional; add adversarial availability/collusion simulations and explicit pass criteria before ratification. Ensure independence constraints are not merely statements. |
| `REV-C13` Interface status | §§9 and 11, lines 583–659 and 683–720 | Label each API as a proposed interface with no existing implementation; map its future dependency to DEV-007/DEV-008 and acceptance evidence. Do not describe task components as a Governance Council. |

## 11. Final acceptance recommendation

**Verdict: REJECTED.**

R2.2.2 is a useful proposal and correctly preserves the bootstrap blocker, but
its voting math admits a coordinated minority; its independence, identity,
partition-finality, constitutional anti-capture and canonical execution
mechanisms are not precise enough to implement safely. Its own prerequisite
authority is absent. A future revision may be reviewed again after:

1. the corrections in §10 are incorporated in a new design revision;
2. unresolved numerical/cryptographic/consensus choices receive independent
   adversarial and specialist review;
3. legitimate bootstrap evidence is supplied by an authority established
   outside this unauthorised design; and
4. the DEV-007/DEV-008 prerequisites and existing policy are followed without
   self-approval.

This recommendation does not authorize implementation or canonical changes.

## 12. Scope and final status

| Item | Status |
| --- | --- |
| REVIEW COMPLETED | **VERIFIED** — independent source/code comparison and adversarial review documented. |
| REQUIREMENTS VERIFIED | **PARTIAL** — addressed as design requirements, but not all are secure/implementable as written; see §2. |
| DESIGN ACCEPTANCE | **REJECTED** — not implementation-ready. |
| IMPLEMENTATION STATUS | **MISSING** for Council/constitutional governance; bounded task components exist but are insufficient. |
| AUTHORIZATION STATUS | **BLOCKED** — no authorized principal/trust verifier is established. |
| BOOTSTRAP STATUS | **BLOCKED** — no legitimate bootstrap source is identified in project evidence. |
| REMAINING BLOCKERS | `REV-C01`–`REV-C13`, DEV-007 acceptance, DEV-008 canonical reconciliation/acceptance, trusted identity and authority, independent review, provider/model qualification, and governance-grade recovery/finality. |

Only this report is created. R2.2.2, canonical policies, Master Plan, Roadmap,
implementation, tests, legacy files and Phase 7.3-R are not modified or
executed. No credentials, members or Council are created/activated. No tests
were run: tests cannot establish authority or substitute for this read-only
adversarial design review. No commit or push is made.

# GALAXY-DEV-008 R2.2.5 Independent Adversarial Review

**Reviewed design:** `docs/GALAXY_DEV_008_R2_2_4_HYBRID_AUTONOMOUS_GOVERNANCE_ARCHITECTURE.md`  
**Review baseline:** `docs/GALAXY_DEV_008_R2_2_3_INDEPENDENT_GOVERNANCE_REVIEW.md`  
**Primary verdict:** **REJECTED — CRITICAL SECURITY OR AUTHORITY DEFECTS**  
**Review scope:** read-only source and design review; no governance implementation

## 1. Executive verdict

R2.2.4 makes meaningful progress over R2.2.2: it rejects self-bootstrap,
distinguishes proposed interfaces from existing task components, prevents a
four-seat coalition from passing its ordinary/strategic seat thresholds, and
states conservative failure behavior. It remains explicitly non-authoritative.

It does **not** adequately close the R2.2.3 findings as an implementation-ready
architecture. The most consequential issues found in this review are:

1. **Constitutional threshold arithmetic is inconsistent.** The mixed lane has
   12 Council seats, but the constitutional rule says six YES votes out of a
   fixed eight-seat Council electorate. Six is correct for 3/4 of eight, not
   3/4 of twelve (which is nine). This contradicts the fixed-lane electorate
   definition and can lower the mixed-lane constitutional bar.
2. **Lane selection remains an authority lever.** The strategic threshold is
   9/12 in the mixed lane but 7/8 in AI continuity, with humans excluded from
   that ballot. The document says lane is fixed per epoch but does not specify
   an objective schedule, who sets it, or a non-capturable transition rule.
3. **The constitutional rotation cap slows capture but does not prevent it.**
   Up to three of twelve Council seats and two of eight CGP seats can be
   replaced per epoch. Four compliant cohorts can replace every seat; the
   amendment rules do not prevent a persistent coalition that controls the
   required supermajorities from selecting a succession slate.
4. **The 7-replica/5-commit calculation is only an intersection calculation,**
   not a complete consensus protocol. Leader/view changes, lock rules,
   membership changes and the exact meaning of a commit certificate are absent.
5. **One-shot authorization is not atomic across the ledger and filesystem.**
   The proposal names atomic nonce consumption and actual-write enforcement but
   does not specify a transaction/recovery protocol for a crash between token
   consumption, partial multi-file writes and final ledger commit. Existing
   `integrationManager.js` applies files one at a time and has no governance
   capability verifier.
6. **Several safety rules create major availability cliffs.** In the AI lane,
   strategic approval at exactly seven available seats requires all seven YES;
   one NO or abstention then defers. Six available seats make strategic
   approval mathematically impossible. This is stated in part, but the
   availability tradeoff is not validated against expected workloads or fault
   rates.

The review finds **2 PASS, 10 PARTIAL, 1 FAIL, 0 NOT VERIFIABLE** among
REV-C01–REV-C13. “PASS” means the specific correction was adequately handled as
a non-authoritative design statement, not implemented or authorized. There are
**14 new findings: 3 CRITICAL, 10 HIGH, 1 MEDIUM**.

**Recommendation:** another design revision is required before the architecture
can be accepted for implementation planning. It is plausible to implement a
governance system in principle after correction, but R2.2.4 does not yet define
a safe and viable end-to-end system. Bootstrap remains blocked, authority is
not established, implementation is not authorized, DEV-007 remains NOT
ACCEPTED, and DEV-008 remains NOT ACCEPTED / BLOCKED.

## 2. Scope and methodology

This review:

- read the complete R2.2.4 document (970 lines) and R2.2.3 review (499 lines);
- checked claims against policy, canonical architecture, milestone documents,
  provider specification, Kernel/event ownership and the implementation paths;
- inspected actual code for task approval, acceptance validation, provider
  routing, review bookkeeping, workspace confinement, integration writes,
  ledger/checkpoint persistence, Kernel command authorization and API token
  mapping;
- recomputed threshold boundaries and enumerated seat coalitions with a
  deterministic read-only Python calculation; and
- evaluated safety and availability separately.

No tests, implementation, migration, recovery, server or legacy scripts were
run. The Python calculation was an arithmetic enumeration, not a project test
or formal verification.

## 3. Source inventory and verification limits

### 3.1 Design and canonical sources

- `docs/GALAXY_DEV_008_R2_2_4_HYBRID_AUTONOMOUS_GOVERNANCE_ARCHITECTURE.md`,
  §§1–18, especially §§5, 8–15.
- `docs/GALAXY_DEV_008_R2_2_3_INDEPENDENT_GOVERNANCE_REVIEW.md`, §§1–12 and
  correction table in §10.
- `docs/GALAXY_DEV_008_R2_2_2_HYBRID_AUTONOMOUS_GOVERNANCE_ARCHITECTURE.md`,
  reviewed as historical proposal; not treated as evidence of implementation.
- `docs/MASTER_PLAN_CHANGE_POLICY.md`, `Authority` lines 7–15, `Change
  classes` 17–33, `Required change lifecycle` 35–48, `Prohibited shortcuts`
  63–69, `Audit record` 71–77.
- `docs/GLOBAL_MASTER_PLAN.md`, §2 lines 38–58, §5 lines 102–127, §6 lines
  128–147, §7 lines 149–157 and §9 lines 174–187.
- `docs/DEVELOPMENT_ROADMAP.md`, roadmap rules lines 10–28 and program
  milestones DEV-007 through DEV-010 lines 71–78.
- `docs/MILESTONE_AND_ACCEPTANCE_MATRIX.md`, program gates lines 8–16.
- `docs/SUBSYSTEM_SPECIFICATIONS.md`, `GAL-CORE` lines 12–52,
  `AI-PROVIDER` lines 87–119, and `SELF-DEV` (referenced by R2.2.4 at
  lines 90–94).
- `docs/DATA_OWNERSHIP.md`, `Core state` lines 3–7 and `Mutation path` lines
  34–39.
- `docs/EVENT_CONTRACTS.md`, Kernel ingress/provenance lines 3–21 and recovery
  semantics lines 23–47.
- `docs/ARCHITECTURE_COVERAGE_AUDIT.md`, `Validation and readiness` lines
  156–173.
- `docs/GALAXY_DEV_008_R2_2_1_GOVERNANCE_AUTHORITY_AUDIT.md`, findings lines
  14–59 and evidence inventory lines 82–115.
- `docs/ENGINEERING_RUNTIME.md`, manual caller/approval boundary lines 80–119.

### 3.2 Implementation paths inspected

- `agents/engineering/roadmapEngine.js`: acceptance validation lines 1410–1465;
  task admission/approval lines 2462–2563.
- `agents/engineering/reviewGate.js`: caller-asserted reviewer ID comment lines
  32–36 and bounded record/checkpoint handling.
- `agents/engineering/engineeringRuntimeFactory.js`: root setup and workspace/
  integration construction lines 64–119; provider and reviewer wiring lines
  144–209.
- `agents/engineering/internalEngineeringTeam.js`: task-role composition lines
  23–112.
- `agents/engineering/providerRouter.js`: provider registration/discovery,
  candidate routing and health lines 34–153.
- `agents/engineering/integrationManager.js`: path confinement and root handling
  lines 27–57, descriptor-relative operations lines 95–169, recovery/verification
  lines 201–285 and `integrate`/rollback lines 287–364.
- `agents/engineering/workspaceManager.js`: configured file scopes, symlink
  checks and workspace state.
- `agents/engineering/persistentTaskLedger.js`: checksum and local atomic write/
  lock code lines 395–474.
- `agents/engineering/checkpointManager.js`: checksum checkpoint storage and
  resume verification lines 141–224.
- `kernel/kernel.js`: required auth context and command path lines 79–114 and
  337–374.
- `commands/registry.js`: role/source checks in `normalizeAndAuthorize`, lines
  66–102.
- `api/server.js`: server token-to-role table and API command handling lines
  53–87 and 133–153.
- `persistence/persistence.js`, `runtime/backupManager.js`, and
  `runtime/recoveryManager.js`: local Kernel atomic persistence, capture/restore
  fences, hash checks and recovery behavior.

### 3.3 Evidence limits and absent mechanisms

No governance proposal, Council ballot, governance identity/mandate, Root of
Trust, BFT ledger, checkpoint witness, provider-lineage attestor or
`CanonicalAuthorization` implementation was found in the inspected tree.
R2.2.4 itself labels these proposed or missing (§15, lines 855–876). A
repository-wide absence claim is limited to the inspected project tree and
searched code paths; it does not establish that an external authority or system
exists.

`roadmapEngine.js` accepts an optional `verifyAcceptanceAuthority` callback and
fails closed if it is absent/false (lines 1434–1442). A callback seam is not a
configured trust source. `reviewGate.js` expressly says reviewer IDs are caller
assertions (lines 32–36). Task ledgers and checkpoints have checksums and local
atomic writes; those properties do not make them signed, globally ordered
governance state or anti-rollback anchors. No separate DEV-007 acceptance record
or legitimate bootstrap instrument was found, consistent with the R2.2.1 audit.

## 4. REV-C01–REV-C13 reassessment

Status evaluates whether R2.2.4 adequately addresses the correction, not whether
an implementation exists.

| Finding | Defect identified by R2.2.3 | R2.2.4 intended rule and assessment | Failure behavior / verification quality | New residual attack | Status |
| --- | --- | --- | --- | --- | --- |
| **REV-C01** | Four YES votes could pass with six present; no YES-domain floor or control cap. | §5.2 sets 8/12 mixed ordinary, 9/12 mixed strategic, 6/8 AI ordinary and 7/8 AI strategic plus domain floors; §5.3 adds quorum/controller/provider caps. This fixes the simple four-seat arithmetic. But constitutional denominator is inconsistent: §5.2 line 212 and §4.2 lines 167–169 say 6/8 Council YES even in a mixed lane whose electorate is 12. Lane selection is also unresolved. | Simple seat arithmetic is testable. Domain/control truth and lane choice are not yet independently enforceable. | Lane selection can select the lower AI-lane strategic threshold; suspension/recusal definitions can alter eligible membership interpretation. | **PARTIAL** |
| **REV-C02** | Independence domains and lineage evidence were vague/unverifiable. | §6.1 gives a broad transitive dependency graph and unknown-as-correlated rule; §6.2 requires evidence and two assessors. This is substantially better as a taxonomy but has no trusted attester enrollment, evidence minimum, false-declaration penalty, source of provider ownership data or appeal authority. Assessors can share hidden root/identity dependencies. | Correct conservative failure is stated, but verification only checks evidence and assessor identity that do not currently exist. | A provider/controller omits a dependency; two assessors share controller or trust root; false split increases affirmative domains. | **PARTIAL** |
| **REV-C03** | Strategic decisions could imply legal/financial authority or hide mandatory human approval. | §7 separates eligible internal architecture/priority decisions from contracts, payments, filings and external commitments, and says current policy remains controlling. It does not define a complete capability deny-list or stop indirect effects such as external inference spend, publication, provider-account changes or an implementation that launches an external workflow. | General stop-before-execution rule is safe in intent; no mechanism verifies that downstream task/tool side effects remain internal. | “Internal implementation” invokes an external worker, uploads evidence, changes provider configuration or initiates an external action. | **PARTIAL** |
| **REV-C04** | Sequential amendments and guardian replacement could weaken checks. | §8 locks baseline clauses and adds cumulative diffs, 3/4 votes, delays and a 1/4 cohort limit. Those measures slow capture but allow every seat to be replaced in four cohorts; no independent nominator or protected guardian-selection root is defined. The clause interpreter and package grouping are also not independent. | A model-check criterion is proposed but not supplied or passed. | A persistent qualifying supermajority rotates Council/CGP cohorts over multiple epochs, then uses the captured panels to alter amendable rules and interpretations. | **FAIL** |
| **REV-C05** | No legitimate first authority/bootstrap exists. | §§2, 10 and 18 explicitly retain the external legitimacy prerequisite, evidence checklist and non-authoritative status; no founder/operator/root is invented. This addresses the correction as far as a design-only report can. | No technical test can establish legitimacy; only independent evidence review of a real instrument could. | None is resolved internally; absence of such instrument blocks use. | **PASS** |
| **REV-C06** | No enrollment, proof, scope, replay, custody or revocation protocol. | §10 names a credential chain, proof-of-possession, nonces, expiry, revocation and custody, and properly leaves crypto selection provisional. It does not give signature suite/domain-separated canonical encoding, challenge freshness, nonce generation/collision handling, revocation proof format, key-overlap/recovery procedure or exact issuer constraints. | Specialist review and key tests are requested but cannot validate a not-yet-selected protocol. | Valid-looking certificate under compromised/illegitimate issuer, replay after stale revocation, or split recovery authority. | **PARTIAL** |
| **REV-C07** | Vague leases/epochs did not ensure unique finality. | §9 provides snapshots, ballot sequences, signed ballots and a 7/5 BFT candidate. The intersection arithmetic is right, but the actual consensus protocol, view-change/locking rules, commit phase and membership transitions are unspecified. It is not safe to implement a “5-of-7” wrapper based on intersection alone. | A fault-model test is named, not supplied. Protocol safety requires more than the count. | Two certificates across protocol bugs/view changes or reconfiguration; liveness lost in partitions or after replica-domain capture. | **PARTIAL** |
| **REV-C08** | Provider caps, failure behavior and majority loss were unclear. | §§5–6 cap provider/model seats and prohibit in-epoch substitution; provider loss defers without threshold reduction. But independently establishing ownership/control/lineage is unsolved, and alternate qualification is not operational. | Provisional loss simulations are suitable future tests, not present evidence. | One hidden owner or shared model cluster falsely supplies multiple “independent” domains; failure makes all meaningful strategic decisions unavailable. | **PARTIAL** |
| **REV-C09** | Emergency quorum undefined; holds/rollback could become bypasses. | §11 narrows actions, sets 3/5 across three domains, one extension, and explicitly forbids timer reactivation. This is safer than R2.2.2, but local action during partitions, what constitutes a different extension set, activation of holds at every executor, availability when two custodians fail, and malicious denial-of-service are unresolved. | Abuse testing is proposed. No current custodian or enforcement path exists. | Three compromised/common-controlled custodians cause repeated resource denial, or a partitioned executor does not receive/verify the hold. | **PARTIAL** |
| **REV-C10** | No actual write-boundary capability existed. | §12 binds a one-shot capability to authority, versions, paths, patch, expiry and gates; §15 correctly says current integration is insufficient. But atomic capability consumption and a multi-file write cannot be assumed across independent ledger/filesystem stores. The trusted computing base and alternate write-path exclusion are not specified. | Crash-at-consume and path tests are listed, but no transaction/recovery design connects nonce state to file state. | Token consumed without write; patch partially written before durable consumption; alternate process writes canonical file outside executor. | **PARTIAL** |
| **REV-C11** | No trustworthy monotonic checkpoint/recovery model existed. | §13 specifies BFT ledger, witnesses and read-only quarantine on uncertain anchors. It does not specify witness quorum, witness key/root provenance, checkpoint freshness protocol, replica reconfiguration or retention/access rules. | Restore tests are proposed, but no anchors/witnesses are deployed; hashes alone are correctly disclaimed. | Three witnesses share a common controller or stale view; valid history is unavailable, with no safe route except permanent halt. | **PARTIAL** |
| **REV-C12** | Threshold numbers were not tested against capture and availability. | §14 gives provisional values and measurable test ideas. Seat-threshold arithmetic is partly checkable, but constitutional denominator is wrong/ambiguous, lane selection is not modeled, thresholds create strategic unanimity at minimum quorum, and the stated simulations are not present. | The executed enumeration below validates only combinatorial seat counts, not domains, operators, protocol, model behavior or real availability. | Passing abstract threshold tests while independence or lane/seat-state inputs are adversarially controlled. | **PARTIAL** |
| **REV-C13** | APIs could be mistaken for existing code. | §§3.2, 12 and 15 label proposed versus missing/insufficient components and source-inspect the task code. This is substantially adequate status discipline. Some “existing but insufficient” labels refer to analogous task components, not an existing service with the proposed interface; the prose generally makes that distinction. | Code-to-interface review after separately authorized work is an appropriate future check. | Readers may still confuse an analogous task integration or Kernel command API with governance authorization. | **PASS** |

**Counts:** PASS **2**; PARTIAL **10**; FAIL **1**; NOT VERIFIABLE **0**.
These are design-review outcomes, not acceptance or implementation statuses.

## 5. Independent voting mathematics

### 5.1 Seat threshold arithmetic

R2.2.4 §5.2 (lines 206–212) gives:

- mixed ordinary: `ceil threshold = 8 of 12`, affirmative domains ≥4;
- mixed strategic: `9 of 12`, domains ≥5;
- AI ordinary: `6 of 8`, domains ≥4;
- AI strategic: `7 of 8`, domains ≥5.

The simple YES-count rules are internally meaningful. Four YES votes cannot meet
any of these thresholds. The “at least” values already are integers, so no
rounding issue occurs for these four Council cases.

### 5.2 Deterministic coalition enumeration

The executed enumeration tested every seat subset of sizes 1–4:

| Lane | YES coalition size | Number of distinct coalitions | Lowest seat threshold | Passing coalitions |
| --- | ---: | ---: | ---: | ---: |
| Mixed (12) | 1 | 12 | 8 | 0 |
| Mixed (12) | 2 | 66 | 8 | 0 |
| Mixed (12) | 3 | 220 | 8 | 0 |
| Mixed (12) | 4 | 495 | 8 | 0 |
| AI (8) | 1 | 8 | 6 | 0 |
| AI (8) | 2 | 28 | 6 | 0 |
| AI (8) | 3 | 56 | 6 | 0 |
| AI (8) | 4 | 70 | 6 | 0 |

Totals: **793 mixed coalitions** and **162 AI coalitions**, all fail the
ordinary and strategic seat thresholds. Domain conditions can only add
restrictions, assuming their input graph is authentic.

Boundary subset counts (before applying domain/controller restrictions):

| Rule | Threshold-size subsets | One-below subsets | Interpretation |
| --- | ---: | ---: | --- |
| Mixed ordinary 8/12 | `C(12,8)=495` | `C(12,7)=792` | 8 seat votes can pass; 7 cannot. |
| Mixed strategic 9/12 | `C(12,9)=220` | `C(12,8)=495` | 9 can pass; 8 cannot. |
| AI ordinary 6/8 | `C(8,6)=28` | `C(8,5)=56` | 6 can pass; 5 cannot. |
| AI strategic 7/8 | `C(8,7)=8` | `C(8,6)=28` | 7 can pass; 6 cannot. |
| Corrected constitutional mixed 9/12 | `C(12,9)=220` | `C(12,8)=495` | R2.2.4 instead also says 6 of 8; that does not match mixed electorate. |
| Constitutional AI / CGP 6/8 | `C(8,6)=28` | `C(8,5)=56` | Applies only where the fixed denominator is actually eight. |

Reproduction:

```python
from itertools import combinations
from math import comb

for name, n, ordinary, strategic in [
    ("mixed", 12, 8, 9),
    ("AI", 8, 6, 7),
]:
    for size in range(1, 5):
        coalitions = list(combinations(range(n), size))
        assert all(len(c) < ordinary and len(c) < strategic for c in coalitions)
        print(name, size, len(coalitions), "passing=0")
```

This is exhaustive for seat count only. It says nothing about false identity,
common-controller misclassification, lane selection, or compromised threshold
code.

### 5.3 Boundary cases and availability

Assuming the denominator remains the stated full seat count and all seats have
distinct valid controllers:

| Case | Minimum YES | Domain pattern that meets cap of 2 seats/domain | Availability boundary | Result |
| --- | ---: | --- | --- | --- |
| Mixed ordinary | 8/12 | 2+2+2+2 across 4 domains | Quorum 9; at 9 reachable, 8 YES and 1 NO/ABSTAIN can pass | Feasible at threshold if 4 domains are genuinely distinct. |
| Mixed strategic | 9/12 | 2+2+2+2+1 across 5 domains | Quorum 9; at exactly 9 reachable, all 9 must YES | Feasible but unanimous among minimum reachable voters. |
| AI ordinary | 6/8 | 2+2+1+1 across 4 domains | 6 available: all 6 YES. 7 available: six YES and one non-YES can pass | Feasible, but three unavailable seats make the 6 threshold impossible. |
| AI strategic | 7/8 | 2+2+1+1+1 across 5 domains | 7 available: all 7 must YES. 8 available: one non-YES is tolerated | Feasible only with at most one unavailable seat and no dissent at seven availability. |

**One unavailable/compromised AI seat:** a single unavailable seat leaves seven
of eight. Strategic approval remains mathematically possible if the seven
remaining seats all vote YES across five domains. A single compromised
affirmative seat discovered after snapshot removes that YES; only six remain,
so that ballot cannot pass the 7/8 rule and must defer/reopen. R2.2.4 lines
193–199 say compromise can require defer/reopen but do not precisely define
whether the fixed threshold is against eight permanent seat slots or the
snapshot's active electorate. The safe interpretation is eight, but the text
needs to say so explicitly.

**Two unavailable AI seats:** ordinary can still pass only if the six remaining
seats all vote YES across four domains; strategic cannot pass. Three unavailable
seats make ordinary impossible. These are deliberate safety/availability
tradeoffs; no data or simulation establishes that the resulting strategic
deferral rate is operationally viable.

### 5.4 Constitutional denominator inconsistency

R2.2.4 §5.1 defines mixed electorate as 12 and AI lane electorate as 8
(lines 181–184). Yet §5.2 constitutional row says “8-seat Council electorate
in the predeclared lane” and “at least 6 of the fixed 8 Council electorate
seats” (line 212; also §4.2 lines 164–169). In mixed mode the Council
denominator is 12, so 3/4 requires **9**, not 6. The document does not say
whether constitutional amendments always exclude human seats or use the
predeclared Council lane. The six-vote statement silently applies AI-lane
arithmetic to mixed-lane governance. This is an actual math/specification
defect, not an implementation detail.

Constitutional domain floors are nominally feasible with the seat cap: six
Council YES across five domains can be distributed 2+1+1+1+1; six CGP YES
across four domains can be 2+2+1+1. But the 8-seat CGP, seat-domain assignments,
and governance-lane denominator are not fully defined or qualified.

### 5.5 Recusal, suspension, and electorate capture

The document says seats active/mandate-valid “after predeclared suspension/
recusal rules” define the eligible electorate (§5.1 lines 193–199), while
threshold tables call denominators fixed 12/8 and say post-snapshot compromise
does not reduce denominator. It does not state:

- whether a pre-snapshot suspended/recused seat still occupies its fixed
  denominator slot;
- whether an abstention counts as an eligible denominator (apparently yes, but
  not stated in §5);
- who can suspend a likely dissenter before snapshot, with what evidence,
  deadline, appeal and non-retroactive rule;
- how recusal cannot be weaponized to change eligibility or quorum; or
- deterministic selection of the one seat that counts when common control
  across multiple nominal seats is discovered after snapshot.

Keeping fixed 12/8 as the denominator makes suspensions reduce availability and
is safer against threshold shrinkage. If “eligible electorate” instead shrinks
the denominator, a pre-snapshot suspension could lower thresholds. R2.2.4 must
remove that ambiguity rather than relying on a favorable reading.

### 5.6 Lane manipulation and strategic liveness

The mixed strategic bar is 9 YES; the AI bar is 7. If the electorate can choose
AI mode based on expected vote results, seven AI YES can pass while the mixed
lane would fail. Saying the lane is committed before proposals does not prove
it is selected without knowledge of likely agenda, voter preferences or
provider availability. The document gives no objective lane schedule, automatic
trigger, independent selector, minimum duration, anti-evasion rule or
constitutional change procedure. R2.2.4 itself leaves this “open” (§5.1
lines 186–191). Thus no concrete attack barrier can be verified.

At minimum quorum, mixed strategic (9 reachable, 9 YES) and AI strategic (7
reachable, 7 YES) require unanimity among reachable voters. With one dissent or
abstention in those exact availability states, the proposal defers. This is
safe against an affirmative minority but can create strategic deadlock. A
valid architecture must explicitly accept that tradeoff and measure it against
availability evidence; lowering thresholds dynamically is not an acceptable
fix.

## 6. Independence and correlated-failure analysis

R2.2.4 §6.1 (lines 282–308) correctly covers provider ownership, model lineage,
inference, orchestration, memory/retrieval, tools and keys, and says unknown
dependencies merge. The remaining trust problem is how a complete graph enters
the system:

- Hosted providers may withhold base model/training data, serving vendors,
  support administrators or beneficial ownership. A signed provider statement
  proves who signed the statement, not its truth/completeness.
- “Independently reviewable” evidence has no definition of acceptable source,
  source authenticity, freshness, sanctions for false claims or evidence
  retention. A false missing edge can split one correlated cluster into several
  domains and satisfy a 4/5-domain YES floor.
- Two assessors can share training/model lineage, employer, beneficial
  controller, source-of-truth registry, key service or orchestration. “Distinct
  domains” inherits the accuracy of the graph it is asked to attest.
- The qualification procedure excludes assessors who are Council voters “in
  the affected decision” (§6.2 lines 327–333), but the standing dependency graph
  is used for future elections too. It is unclear who has final classification
  authority when the Council/CGP or assessor itself disputes a graph.
- Reviewers are separated from author/executor/evidence producer and each other
  by common-controller/domain language (§5.3 lines 243–247), but the text does
  not clearly forbid those reviewers from voting YES on the same proposal.
  Independent review can therefore be part of the same voting coalition.
- Key service separation is stated as a requirement, but there is no tested
  custody architecture. One controller holding/signing for several seat keys
  defeats nominal seat count despite separate public keys.

Failure behavior (“merge clusters; defer,” §6.2 and §16) is safe if evidence
uncertainty is detected. It cannot detect undisclosed dependencies without
trusted independent evidence. The project’s actual `providerRouter.js` stores
configured provider IDs, discovered model IDs/capabilities and health; it does
not establish model lineage or beneficial-controller independence. The
AI-PROVIDER spec (`SUBSYSTEM_SPECIFICATIONS.md:87–119`) lists independent
benchmarks and authorized account/failover evidence as open.

## 7. BFT and partition-safety analysis

### 7.1 Arithmetic

For 7 replicas and commit quorum size 5, any two 5-member subsets intersect in
at least:

`5 + 5 − 7 = 3 replicas`.

There are `C(7,5)=21` possible quorums and 441 ordered quorum pairs. Exhaustive
subset enumeration gives intersection sizes:

| Intersection | Ordered pairs |
| ---: | ---: |
| 3 | 210 |
| 4 | 210 |
| 5 | 21 |

With at most 2 Byzantine replicas, an intersection of 3 contains at least one
non-Byzantine replica. This is the correct combinatorial bound.

### 7.2 Why intersection is not a consensus proof

R2.2.4 §9.1 step 6 says the honest intersection replica “must preserve the
durable non-equivocation lock” (lines 530–538), but it does not specify a
protocol that defines when a replica may lock, unlock or vote in a later view.
At minimum, safety depends on:

- proposal/prepare/commit phases and signed messages;
- view-change/new-leader proof carrying the highest safe prepared/committed
  value;
- lock persistence and recovery before a replica votes after restart;
- exact commit-certificate definition (which phase and signatures);
- behavior on duplicate/replacement ballots and equivocation;
- authenticated epoch and replica-set transitions, with old/new quorum rules;
- protocol timing/synchrony assumptions and failure detection;
- storage durability and anti-rollback for locks/checkpoints; and
- fault-domain independence and proof that no more than two replicas are
  Byzantine or commonly controlled.

Without these, two certificates might be issued by a protocol bug, unsafe view
change, stale replica membership or compromised common controller even though
the raw sets intersect. Five signatures do not by themselves prove the
signers followed safe locking rules.

### 7.3 Liveness and recovery

Under a connected network and no more than two faulty replicas, a 5-replica
commit quorum is arithmetically available if the five honest replicas can
communicate. A 4/3 partition has no quorum; a 5/2 partition may have one. The
design correctly says partitions without a certificate cannot execute, but
does not specify leader/view changes, timeout bounds, reconfiguration, replica
recovery or how a new 7-member set is authorized. A partition-safe system may
therefore be safe but permanently unavailable.

If three or more replicas are Byzantine/common-controlled, the stated
intersection argument no longer guarantees an honest lock. R2.2.4 says quarantine
beyond the fault bound but provides no detector that can know the bound was
exceeded. Operators cannot assume “detect or quarantine” is automatic.

**Finding:** the design is a useful fault-model sketch, not a sufficiently
specified BFT protocol selection or implementation specification.

## 8. Identity and cryptographic analysis

R2.2.4 §10 correctly defers scheme selection and does not claim existing keys.
The proposed chain still lacks protocol details needed for interoperability and
security:

- The issuer/root certificate profile, algorithm constraints, canonical
  serialization, certificate-policy OIDs/claims, path validation, trust-anchor
  pinning and domain separation are not specified.
- “Purpose” is a field (§10.3 lines 614–619), but no signature-context format
  proves a ballot signature cannot be reinterpreted as a mandate, revocation,
  finality vote or execution capability.
- Proof-of-possession has no challenge origin, randomness/length, expiry,
  single-use ledger binding or transport/channel-binding rule.
- “Unique nonce” has no generation, namespace, entropy, collision, persistence
  or multi-replica consumption protocol.
- Revocation freshness says “latest committed checkpoint,” but does not define
  a maximum age, how the verifier learns it is latest, or the fail policy during
  network isolation beyond stopping finalization. This is conservative for
  writes but can block emergency response.
- Key custody is aspirational (“HSM/secure element or equivalent reviewed
  custody”). Recovery when a root key is lost/compromised has no defined
  independent threshold, custodian identity or cryptographic protocol.
- Old/new cross-signing is only possible when the old key remains trustworthy;
  the “compromised old root” case relies on a recovery authority not specified.
- Model seat identity versus the model worker's outputs, provider-controlled
  runtime, and non-exportable signing key boundary are not concretely bound.

These are appropriately marked provisional, but they mean REV-C06 is PARTIAL.
No cryptographic standard or implementation should be inferred from the
X.509/COSE examples.

## 9. Constitutional anti-capture analysis

### 9.1 Cohort replacement sequence

The cap permits Council replacement of `floor(12/4)=3` seats per epoch and CGP
replacement of `8/4=2` per epoch (§8.2 lines 447–457). Thus four successful
replacement cohorts suffice to rotate all 12 Council and all 8 CGP seats:

| Cohort | Council seats replaced | CGP seats replaced | Cumulative |
| ---: | ---: | ---: | --- |
| 1 | 3 | 2 | 3/12 Council, 2/8 CGP |
| 2 | 3 | 2 | 6/12, 4/8 |
| 3 | 3 | 2 | 9/12, 6/8 |
| 4 | 3 | 2 | 12/12, 8/8 |

The two-epoch activation delay postpones the sequence; it does not prevent it.
The cumulative-package rule can group related amendments, but the text does
not specify a deterministic dependency classifier or say grouped cohorts may
not collectively replace the body. A controller can also spread proposals
beyond the prior-four-epoch window and vary the stated rationale.

This is not a claim that an arbitrary minority can appoint a Council: each
proposal still faces large supermajorities and domain floors. It is a plausible
capture path once a persistent coalition controls those supermajorities in both
bodies or controls the trusted evidence/identity layer. The same captured
governing process then selects successor candidates, and no independent
founding-root constraint prevents a compliant succession sequence.

### 9.2 Interpretation, suspension and appeals

The “locked baseline” is a prose rule, not an independent enforcement
mechanism. The Council, CGP, triage, evidence verifier and root all need a
decision rule for whether an amendment “weakens” a clause. No independent
constitutional interpreter is specified. A proposal may preserve literal
words while changing definitions, scope, exception handling or enforcement.

Removal is supermajority-gated, but immediate quarantine by emergency
custodians can affect guardian availability. The 1/4 cap is not clearly applied
to suspensions, resignations, vacancy fills, reclassification or emergency
quarantines. Repeated appointments after such changes could alter active
membership faster than the nominal replacement cap.

One appeal and one filing per evidence digest block identical replay but not
new digests with semantically equivalent claims. The 14-day review deadline
causes amendment deferral if no quorum, which is safe; it may also allow
strategic delay indefinitely. The design does not define an appeal clock
authority or what happens if evidence is confidential or unavailable.

**Conclusion:** the rules constrain an isolated quick replacement, but do not
prove protection against gradual capture or define a durable independent
interpretation/succession source. REV-C04 fails.

## 10. Strategic and external authority analysis

R2.2.4 §7 (lines 356–400) properly excludes contracts, payments, regulated
filings, external commitments, publication/disclosure under another party's
rights and irreversible external operations. `GLOBAL_MASTER_PLAN.md` §6
(lines 137–143) and `MASTER_PLAN_CHANGE_POLICY.md` lines 28–33, 43–45 protect
those boundaries.

The policy is not operationalized as a transitive effect system:

- “Internal research/testing/implementation” may call an external provider,
  transmit confidential evidence or incur a provider charge.
- A strategic architecture decision may change provider selection, account
  configuration, quota/budget policy or data routing, indirectly causing spend
  or disclosure.
- An approved internal task may produce a publication, send a message, deploy a
  service, create a credential or appoint a representative through a tool or
  downstream component.
- A supposedly reversible plan may trigger an irreversible external effect
  before its source change is committed.

The design needs capability-level effect classification and independent
interlocks at every external-effect endpoint, not just labels on the Council
proposal. No Council approval should be translated into provider credentials,
spending authority or external action. The actual provider router only routes
tasks and tracks health; current AI-PROVIDER contract/authorized account
qualification remains open.

## 11. Emergency-governance analysis

R2.2.4 §11 is explicit that emergency power is containment-only and that expiry
does not re-enable a quarantined resource. These are sound design constraints.
Operational questions remain:

- A 3-of-5 set across three “independent” domains can still be jointly
  administered by one hidden beneficial controller; there is no concrete
  custodian enrollment or evidence source.
- If two custodians are unavailable, compromised or partitioned, no hold can
  be issued. If emergency containment must stop an in-flight external effect,
  a ledgered remote hold may arrive too late; local fail-safe authority and
  its bounds are undefined.
- If a partition prevents the BFT ledger commit, the text does not say whether
  a hold is locally effective, globally effective, or merely an uncommitted
  request. A local deny is safe but can diverge; an uncommitted hold must not
  be reported as globally active.
- A “different 3-of-5 signer set” for extension can overlap in one or two
  custodians; “different” does not mean independent or newly reviewed.
- Three malicious custodians can deny service for 12 hours and seek extension;
  the design has no false-alarm penalty/appeal path that maintains integrity
  while limiting denial-of-service.
- Permanent reactivation correctly requires separate recovery, but the exact
  authority may be unavailable, leaving permanent denial.

This is a defensible safety-first policy only if the system defines the local
containment primitive, executor synchronization, in-flight operation behavior,
and emergency quorum availability. It is not yet an operational emergency
protocol.

## 12. Canonical write-boundary analysis

### 12.1 Current code

`integrationManager.js` protects a configured source root, rejects relative
traversal and symlink parents, reads regular files by descriptors, writes each
file through a temp file/rename, and records an `APPLYING` manifest before
per-file writes (`integrationManager.js:27–57, 95–145, 319–343`). It validates a
caller-provided `allowedFileScope` and a review record with a different string
ID (`lines 228–259`). It does **not** validate governance authority,
`approved: true`, Council ballots, canonical path classes or a one-shot token.
The `sourceRoot` and scope are supplied at construction/request boundaries.

`engineeringOrchestrator.js:366–413` requires `input.approved === true` and a
nonempty caller-provided `approvedBy`, then records those claims. The runtime
documentation (`docs/ENGINEERING_RUNTIME.md:90–98`) explicitly says caller
authentication is outside that API. `roadmapEngine.js:2522–2535` forwards
approval claims; it does not establish principal legitimacy. This is task
workflow, not a governance authorization path.

### 12.2 One-shot token and crash consistency

R2.2.4 §12.1 (lines 700–718) requires atomic one-use consumption at the actual
write boundary. There is no described transaction spanning BFT ledger nonce
consumption, local filesystem writes, multi-file visibility and final execution
record:

1. Consume token, then crash before any file write: authorization is lost;
   safe but not live unless there is a durable transaction/retry state.
2. Write one or more files, then crash before durable consumption/commit:
   partial changes may exist while a retry appears unused.
3. Roll back partial files but fail to commit rollback: recovery must determine
   exact file states and whether token can be reused.
4. Consume token in a remote BFT ledger and write locally: the two stores
   cannot be assumed atomically committed.

The existing integration manager has a recoverable per-file `APPLYING` flow,
not an atomic multi-file transaction visible to all readers. Its startup
recovery attempts rollback; external readers may observe intermediate states.
The proposed “staged coherent update” needs an explicit prepare/commit,
write-ahead intent, idempotent capability state, fenced executor, and recovery
protocol. Token replay must remain denied after ambiguous crashes.

### 12.3 Minimum trusted computing base

To enforce the design, the TCB must include the authority verifier, BFT/finality
verifier, filesystem executor, OS identity/permissions, canonical source
repository/worktree, path policy, ledger/nonce store, recovery procedure,
Kernel command gateway and all processes capable of writes. Direct writes by a
second process, editor, script, Git operation, root user or alternate
integration route bypass a library-level gate unless OS permissions and
operational controls exclude them. R2.2.4 does not establish that exclusive
write control.

Exact path binding is necessary but not sufficient. It must be checked against
canonicalized path identity at write time, with race-safe descriptor-relative
operations, patch digest and before-state revalidation, and a deny-by-default
path classification. No current canonical governance path allowlist exists in
`integrationManager.js`.

## 13. Audit, restore and anti-rollback analysis

R2.2.4 §13 correctly rejects hash-only legitimacy and says missing anchors
quarantine. Remaining gaps:

- Three checkpoint witnesses are named but no required witness quorum,
  signature aggregation, timestamp/freshness bound or anti-equivocation rule
  is defined. If two witnesses are unavailable and one is compromised, the
  “latest independently witnessed checkpoint” cannot be determined.
- Independence of replicas and witnesses depends on the same unresolved
  provider/controller graph and root; “separate domains” is not an attested
  deployment fact.
- Replica membership change and checkpoint-witness rotation are unspecified.
- Retention is explicitly unresolved. Without a policy, confidential ballots,
  provider/model traces and dissent may be retained too long or deleted such
  that the audit chain is incomplete. A redaction digest preserves integrity
  reference, not the lost evidence needed to review a decision.
- Root compromise recovery depends on a recovery threshold in the founding
  instrument, but no threshold/key ceremony or authority for the case where
  that threshold itself is compromised is defined.
- Quarantine is safe but not a recovery method. If every witness/anchor is
  unavailable, the design knowingly cannot restore authority; this is a
  potentially permanent governance outage.

The existing `persistentTaskLedger.js` stores local checksummed JSON under a
process lock and atomically renames a file; `checkpointManager.js` similarly
checks a content checksum. Neither is multi-replica, signed governance state or
rollback-resistant. Kernel `Persistence`/`RecoveryManager` validate local
snapshot/journal consistency; they do not create external governance trust
anchors. Existing `backupManager.js` capture/restore fences are Kernel backup
controls, not Council ledger recovery.

## 14. New adversarial findings

Severity definitions: **CRITICAL** = can undermine protected decision/
authorization integrity or enable unauthorized execution under stated
conditions; **HIGH** = major safety or availability property is not established;
**MEDIUM** = material operational ambiguity or recoverability gap.

### R225-ADV-001 — CRITICAL — Constitutional Council denominator mismatch

- **Affected:** R2.2.4 §5.2 lines 206–212; §4.2 lines 164–169.
- **Scenario/preconditions:** mixed lane is active with the defined 12-seat
  electorate. The constitutional row nevertheless uses an 8-seat Council
  denominator and six YES votes for 3/4.
- **Impact:** the mixed-lane constitutional threshold is specified as 6 rather
  than 9; interpretation may permit a constitutional change with a smaller
  coalition than promised.
- **Why mitigation fails:** §5.1 says mixed=12, but the amendment line hardcodes
  8 and §4.2 repeats six of eight. No precedence rule resolves the conflict.
- **Correction:** make constitutional Council denominator explicitly equal to
  the predeclared lane (12 mixed => 9 YES; 8 AI => 6 YES), specify fixed CGP
  denominator and round-up rules, and verify every path uses the same snapshot.
- **Verification evidence:** independent arithmetic audit, exhaustive
  combination tests for each lane, signed test vectors for absent/suspended/
  recused seats, and review of deployed threshold code.

### R225-ADV-002 — HIGH — Lane selection permits threshold arbitrage

- **Affected:** §5.1 lines 176–191, §5.2 lines 208–212, §8.2.
- **Scenario/preconditions:** the electorate/authority controlling epoch
  scheduling knows a planned strategic proposal will receive seven AI YES but
  fewer than nine mixed YES. It selects or extends an AI-continuity epoch before
  the proposal is formally submitted.
- **Impact:** selection of electorate and threshold changes the outcome; human
  votes are omitted. This is more than availability mode—it is agenda-time
  authority.
- **Why mitigation fails:** “before proposals are known” is not an objective
  trigger or proof; proposals and likely votes can be known informally. No
  selector, lane schedule, transition notice, minimum epoch, or anti-delay
  mechanism is specified.
- **Correction:** define a non-discretionary, precommitted lane schedule or
  transition rule fixed in a legitimate founding constitution, immune to
  proposal-specific changes. Freeze lane regardless of who is online.
- **Verification evidence:** model-check all lane transitions and agenda timing;
  show no proposal can be moved into the lane with a lower threshold after
  preference/availability is known.

### R225-ADV-003 — HIGH — Seat suspension/recusal can alter electorate semantics

- **Affected:** §5.1 lines 193–199; §5.3 lines 232–236.
- **Scenario/preconditions:** a Council/CGP coalition suspends or labels
  dissenting seats recused immediately before a snapshot, or a shared-controller
  finding collapses two seats. The denominator may be read as eligible seats
  rather than permanent fixed slots.
- **Impact:** if denominator shrinks, thresholds shrink; if it remains fixed,
  quorum may become unreachable. The design does not specify the deterministic
  result, review or anti-retaliation procedure.
- **Why mitigation fails:** it says fixed denominator but defines electorate
  using active/mandate-valid seats after suspension/recusal; post-snapshot
  treatment is clearer than pre-snapshot treatment.
- **Correction:** define permanent seat-slot denominator per lane, with
  unavailable/suspended/recused slots treated as non-YES; no threshold
  reduction. Add independent suspension authority, evidence, appeal, notice,
  anti-retaliation and deterministic controller-seat selection.
- **Verification evidence:** exhaustive state-transition tests for each
  suspension/recusal timing and proof that threshold never decreases.

### R225-ADV-004 — CRITICAL — Cohort cap allows complete constitutional-body turnover

- **Affected:** §8.2 lines 440–461; §8.3 lines 463–484.
- **Scenario/preconditions:** a persistent coalition can satisfy the Council
  and CGP supermajority/domain thresholds each epoch and nominate successors
  aligned with it. Replace 3/12 Council and 2/8 CGP seats in four cohorts.
- **Impact:** after four successful cohorts every Council and guardian seat can
  be replaced; delay changes timing, not ultimate capture. The new bodies can
  then reinterpret amendable provisions and appoint later cohorts.
- **Why mitigation fails:** a 1/4 cap is a rate limit, not an anti-capture
  invariant. The same coalition can approve each cohort. The cumulative package
  rule has no mechanical dependency classifier or ban on serial composition
  changes.
- **Correction:** define a non-capturable, independently rooted nomination/
  succession constraint or a stable external trust anchor, and prove that
  amendment thresholds cannot let one captured Council/CGP coalition replace
  the full guardian set. If no such legitimate anchor can be established,
  retain an explicit residual capture risk and do not claim protection against
  gradual capture.
- **Verification evidence:** adversarial sequence/model-checking across
  unlimited epochs, including resignations, suspensions, vacancies, reclassifying
  proposals and split amendment packages.

### R225-ADV-005 — HIGH — Failure-domain qualification can accept false independence

- **Affected:** §6.1–6.3 lines 282–354; §5.3.
- **Scenario/preconditions:** provider omits a common inference host, model
  lineage, controlling company, retrieval corpus or key administrator; two
  assessors rely on the same incomplete provider disclosure or are themselves
  commonly controlled.
- **Impact:** one compromised model/provider/controller is counted as multiple
  domains and can satisfy affirmative-domain floors.
- **Why mitigation fails:** graph categories and “two assessors” are specified,
  but no trusted source, minimum evidence class, independent attester
  qualification, challenge process or penalty for false declaration exists.
- **Correction:** specify trusted evidence provenance and attester enrollment;
  treat unverifiable claims as merged; require independent technical and
  ownership evidence, assessor-domain diversity against the *whole* graph,
  expiry/re-audit, and removal of affected decisions when an edge is discovered.
- **Verification evidence:** blind red-team dependency injection, ownership
  graph audit, assessor common-control tests and false-independence acceptance
  tests.

### R225-ADV-006 — HIGH — Reviewers may also be affirmative voters

- **Affected:** §5.3 lines 243–247; §6.2 lines 327–333; §12 `ReviewOrchestrator`.
- **Scenario/preconditions:** two separate-domain reviewers review the proposal,
  then both vote YES as Council members. Their review and votes count toward
  the same affirmative coalition.
- **Impact:** review is not institutionally independent of decision authority;
  the same members both validate and decide, weakening the independent-review
  requirement.
- **Why mitigation fails:** R2.2.4 separates reviewers from author/executor/
  evidence producer and each other, but does not say proposal reviewers must
  recuse from that proposal’s vote or how reviewer conclusions affect ballot
  eligibility. The “not Council voters” language applies only to qualification
  assessors.
- **Correction:** explicitly decide whether reviewers may vote. Safer baseline:
  proposal reviewers cannot vote on that proposal; if reviewer-voter overlap is
  retained, provide an independent reviewer quorum outside all voting domains
  and prove it cannot be counted as a second authority.
- **Verification evidence:** role-conflict matrix tests across proposer,
  implementer, evidence author, reviewer, verifier and voter, including common
  control and shared provider.

### R225-ADV-007 — HIGH — 7/5 BFT sketch is not a safe protocol specification

- **Affected:** §9.1 steps 6–10 lines 530–557; §9.2 lines 559–570.
- **Scenario/preconditions:** a correct 5-of-7 intersection count is used to
  implement a simplified signer service without a proven view-change/locking
  protocol or safe replica reconfiguration.
- **Impact:** replicas may sign incompatible values across views or membership
  epochs; two executable-looking certificates may exist despite the arithmetic.
- **Why mitigation fails:** intersection ≥3 and ≤2 Byzantine imply a shared
  honest replica only if protocol rules make that replica persist and honor a
  compatible lock. The document does not define those rules or the commit phase.
- **Correction:** select and specify a reviewed BFT protocol/profile, including
  synchrony model, signed message phases, lock and view-change proofs, durable
  recovery, membership reconfiguration, checkpoint rules and fault-domain
  assumptions. Do not implement a bespoke 5-signature approximation.
- **Verification evidence:** protocol-specific formal/spec review, model
  checking, crash/restart and view-change tests, Byzantine equivocation tests,
  and independent implementation audit.

### R225-ADV-008 — HIGH — Root/key and revocation protocol remains underspecified

- **Affected:** §10 lines 572–634 and §13.3 lines 767–785.
- **Scenario/preconditions:** a seat signs a validly formatted but
  wrong-purpose/replayed object, a verifier accepts stale revocation state, or
  root recovery is requested after old/new keys cannot safely cross-sign.
- **Impact:** credential impersonation, replay, stale authority resurrection or
  permanent inability to recover.
- **Why mitigation fails:** nonce/purpose/expiry and possible X.509/COSE are
  named but serialization, domain separation, challenge lifecycle, revocation
  age, key transition and recovery threshold are not defined.
- **Correction:** choose a reviewed standard profile and specify signed
  canonical context, proof-of-possession, nonce namespace/uniqueness, root
  pinning, revocation freshness, old/new overlap and independent recovery
  ceremony after bootstrap.
- **Verification evidence:** crypto specialist review, test vectors, invalid
  purpose/replay/stale-revocation suites, key compromise and recovery exercises.

### R225-ADV-009 — HIGH — Emergency hold is not partition-operationally defined

- **Affected:** §11 lines 636–680; §9 finality.
- **Scenario/preconditions:** three custodians place a hold while one executor
  is partitioned from the ledger; alternatively, two custodians are unavailable
  during an active unsafe operation.
- **Impact:** a hold may be reported active without being globally committed,
  or fail to stop a remote/in-flight operation. A 3-of-5 coalition can also
  cause 12-hour denial of service.
- **Why mitigation fails:** “committed ledger record,” immediate containment
  and 3/5 are stated without defining local-versus-global hold semantics,
  enforcement acknowledgments, in-flight cancellation or extension-set
  independence. Distinct signer sets can overlap.
- **Correction:** specify a monotonic deny-only emergency token and executor
  acknowledgment/fencing protocol; define behavior for partitioned executors,
  active operations, unavailable custodians and false holds. Keep local fail-safe
  effects scoped and auditable; never claim a global hold absent finality.
- **Verification evidence:** network-partition and in-flight-operation tests,
  custodian compromise/common-control scenarios, denial-of-service analysis,
  expiry and re-enable tests.

### R225-ADV-010 — CRITICAL — One-shot capability lacks cross-store crash protocol

- **Affected:** §12.1 lines 700–718; §12.2 lines 720–732; §13.1.
- **Scenario/preconditions:** capability nonce is consumed in the governance
  ledger, then the process crashes before write; or one file is renamed and the
  process crashes before remaining files and final commit record.
- **Impact:** denial of authorized change or a partially applied canonical
  version. If consumption/write recovery is not fenced, a retry can race or
  replay.
- **Why mitigation fails:** “atomic one-use” is a property claim across
  independent ledger/filesystem state; no atomic transaction, intent state,
  coordinator protocol or deterministic recovery transition is specified.
  Existing integration writes files in a loop with a recoverable manifest, not
  an atomic multi-file transaction.
- **Correction:** define prepare/commit/abort states binding token, patch and
  transaction ID; durable write-ahead intent; exclusive fenced executor;
  idempotent recovery that never reuses a consumed capability; atomic version
  pointer/snapshot publication or documented reader isolation; and recovery
  evidence for each crash point.
- **Verification evidence:** fault injection at every state transition,
  concurrent replay attempts, partial-write visibility tests, restart recovery
  and exact before/after digest reconciliation.

### R225-ADV-011 — HIGH — Library-level write gate cannot stop alternate writers

- **Affected:** §12.1–12.2; current `integrationManager.js` lines 27–57,
  128–145, 228–259, 303–343; `engineeringRuntimeFactory.js` lines 64–110.
- **Scenario/preconditions:** authorized executor validates capability, but
  another process/editor/script writes a canonical file directly or runs with
  the same filesystem permissions; caller also supplies broad `allowedFileScope`.
- **Impact:** canonical policy/roadmap changes bypass Council capability and
  audit. Symlink-safe writes within one manager do not constrain all writers.
- **Why mitigation fails:** R2.2.4 says enforce “at actual write boundary” but
  does not establish exclusive OS-level write control, mandatory mediation,
  canonical path registry or prevention of alternate paths. Current integration
  code is task-scope safety, not governance auth.
- **Correction:** define the TCB and enforce OS/repository write permissions so
  only a capability-verifying executor can mutate canonical paths; enumerate
  deny-by-default paths and prohibit direct writes, scripts, Git hooks and
  alternate services. Bind canonical path identity and source root at runtime.
- **Verification evidence:** adversarial direct-write attempts from every
  process identity/API, path traversal/symlink/TOCTOU tests, and code audit of
  all write entry points.

### R225-ADV-012 — HIGH — Internal decisions can trigger external side effects

- **Affected:** §7.1–7.2 lines 356–392; §12 interfaces; provider/task execution.
- **Scenario/preconditions:** Council approves “internal” research or
  implementation that calls a paid provider, uploads source/evidence, changes
  provider routing/quota, publishes output or invokes a downstream action.
- **Impact:** unapproved spend, disclosure, contract/policy violation or
  irreversible external operation occurs despite no explicit external Council
  vote.
- **Why mitigation fails:** external categories are enumerated but no
  transitive side-effect labels, tool denylist, budget boundary, data-egress
  control or external endpoint authorization is wired into decision/execution.
- **Correction:** require effect declarations for every tool/subtask; enforce
  spend, network, data-egress, publication, identity/credential and external
  operation gates at each endpoint. An architectural decision must not mint
  provider credentials or increase budgets.
- **Verification evidence:** taint/effect-flow review and tests attempting
  indirect payment, provider spend, upload, publish, credential creation and
  external representative appointment.

### R225-ADV-013 — MEDIUM — Witness freshness and retention are unresolved

- **Affected:** §13.2–13.3 lines 752–785.
- **Scenario/preconditions:** witness responses disagree or are stale during
  restore; privacy policy requires deleting a payload needed to audit a
  contested decision.
- **Impact:** the system either remains quarantined indefinitely or cannot
  reconstruct whether a revocation/decision was committed; retained evidence
  may violate future privacy obligations.
- **Why mitigation fails:** “at least 3 witnesses” has no quorum/freshness/
  signature/rotation rule and retention is deferred. A hash of redacted bytes
  does not preserve the underlying evidence needed to assess the decision.
- **Correction:** define witness quorum, challenge/response freshness,
  independent key rotation, retention classes, legal holds, encrypted payload
  deletion and minimal audit evidence sufficient for re-evaluation. Missing
  witness quorum must remain explicitly read-only.
- **Verification evidence:** stale and conflicting witness simulations,
  restore-with-revocation tests, retention/redaction audit and key-rotation
  recovery test.

### R225-ADV-014 — HIGH — Strategic AI lane has a severe liveness cliff

- **Affected:** §5.2–5.4 lines 206–278; §14 lines 793–803.
- **Scenario/preconditions:** AI-continuity lane has exactly seven available
  seats and one seat votes NO or ABSTAIN, or only six seats remain after a
  provider/model failure.
- **Impact:** no strategic decision can pass: seven YES are required, and six
  available seats cannot meet threshold. This can stall all strategic
  architecture during common dissent/outage conditions.
- **Why mitigation fails:** the tradeoff is acknowledged but no availability
  distribution, decision-volume model, acceptable deferral rate or resolution
  process is supplied. Fixed thresholds correctly forbid lowering, but no
  viable alternative is proved.
- **Correction:** preserve the anti-capture floor while providing a principled
  availability design (for example, larger independently qualified electorate,
  better prequalified alternates or a ratified multi-round/appeal process that
  does not lower approval count). Define what strategic decisions may safely
  defer.
- **Verification evidence:** representative provider/member availability and
  dissent simulations, domain-loss modeling, measured time-to-decision and
  independent review that no fallback reintroduces minority capture.

## 15. Required corrections and acceptance criteria

Another design revision should, at minimum:

1. Correct the constitutional denominator for each lane and make seat-slot,
   suspension, recusal and abstention semantics unambiguous.
2. Define an objective lane schedule/transition rule that cannot be selected
   based on a pending proposal or expected vote.
3. Define a non-capturable process for constitutional interpretation,
   nomination and succession; show why multi-epoch replacement cannot capture
   both bodies. If impossible without a trusted external root, say so and do
   not claim internal anti-capture.
4. Specify the full evidence/attester trust model for independence, including
   false attestations and verifier common-control risk.
5. Resolve whether proposal reviewers may vote and enforce role separation.
6. Select and specify an actual reviewed BFT protocol profile, including
   view-change, durable locks, recovery, membership change and fault bounds.
7. Select a reviewed cryptographic profile with domain separation, challenge/
   nonce rules, revocation freshness and compromised-root recovery.
8. Specify partition-safe emergency containment, local/global semantics,
   in-flight cancellation, custodian loss and denial-of-service controls.
9. Define an end-to-end write transaction that reconciles one-shot token state,
   multi-file publication and crash recovery; define exclusive writer TCB and
   all canonical path rules.
10. Add transitive external-effect enforcement across provider calls, spending,
    data egress, publication and credentials.
11. Define audit-witness quorum/freshness, retention and catastrophic recovery.
12. Demonstrate availability and deferral rates under independently justified
    failure/dissent models without reducing thresholds.
13. Keep bootstrap blocked absent legitimate external evidence and preserve
    all DEV-007/DEV-008 policy gates.

Before implementation consideration, independent reviewers should obtain:
protocol specifications and proofs for selected consensus/crypto profiles;
exhaustive arithmetic tests; model-checked constitutional and lane transitions;
provider ownership/lineage attestations; end-to-end write-boundary and crash
recovery evidence; external-effect mediation evidence; and independent
authority/bootstrap evidence. Passing tests or signed records alone do not
establish legitimacy.

## 16. Final status and limitations

### Verdict

**REJECTED — CRITICAL SECURITY OR AUTHORITY DEFECTS.** This verdict applies to
acceptance of R2.2.4 as an adequate architecture for implementation planning.
The document is still a useful non-authoritative draft and some individual
corrections (notably the bootstrap blocker and interface-status distinction)
are handled well.

### Required status distinctions

| Dimension | Finding |
| --- | --- |
| Design completeness | Broad coverage, but key protocol/transition/write-boundary semantics remain underspecified. |
| Logical consistency | **Defective**: constitutional mixed-lane denominator contradicts lane electorate and 3/4 arithmetic. |
| Security architecture quality | Important controls are directionally sound; anti-capture, independence evidence, BFT, capability atomicity and emergency operation remain unresolved. |
| Implementation readiness | **Not ready.** Governance services are proposed/missing; existing task code is insufficient. |
| Legitimate authority/bootstrap | **Not established / blocked.** No legitimate founding instrument or principal found. |
| Canonical milestone acceptance | DEV-007 **NOT ACCEPTED**; DEV-008 **NOT ACCEPTED / BLOCKED**. |
| Further design revision | **Required.** |
| DEV-009 / DEV-010 | **May not begin on the basis of this design; remain separate, unauthorized milestones.** |
| Phase 7.3-R | Separate and **NO-GO**; not touched or executed. |

### Count summary

- REV-C findings: **PASS 2 / PARTIAL 10 / FAIL 1 / NOT VERIFIABLE 0**.
- New findings: **14 total — CRITICAL 3, HIGH 10, MEDIUM 1, LOW 0**.
- Critical/high defects remaining: **Yes** (`R225-ADV-001`, `004`, `010` are
  Critical; ten additional High findings remain).
- Implementable in principle after correction: **Possibly**, as a future
  independently reviewed and legitimately authorized system; this review does
  not establish that all requirements can be met under the project’s actual
  provider, authority and availability constraints.
- Bootstrap evidence exists: **No, not in inspected project evidence**.
- Governance authority established: **No**.
- Implementation authorized: **No**.

Only this report is created. No existing file, code, test, configuration,
runtime or project state was modified. No Council, credential, key, trust
setting, authorization behavior or milestone status was changed. No tests,
servers, migrations, recovery operations, DEV-009/DEV-010 work or Phase 7.3-R
activity were performed. No commit or push was made.

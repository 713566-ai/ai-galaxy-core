# DEV-007.1 — Governance Council Founding Framework (Proposal)

**Document class:** non-canonical constitutional design proposal  
**Status:** **PROPOSED — NOT RATIFIED, NOT AUTHORIZED, NOT IMPLEMENTED**  
**Authority/bootstrap:** **NOT ESTABLISHED**  
**Milestones:** DEV-007 **NOT ACCEPTED**; DEV-008 **NOT ACCEPTED / BLOCKED**

This proposal does not create a Council, Constitutional Panel, member, identity,
credential, key, trust root, approval, task policy, or implementation permission.
It does not amend `GLOBAL_MASTER_PLAN.md`, `MASTER_PLAN_CHANGE_POLICY.md`, or
another canonical document. It must not be used as an authority source. All
candidate numeric rules below are design choices for review, not current policy.

## 1. Purpose and design boundary

This proposal consolidates the useful target in R2.2.2–R2.2.4 with the
corrections and stop conditions in R2.2.3 and R2.2.5–R2.2.8. It is intended to
answer what a future, legitimately founded Council could do and what evidence
would be required before its decisions have effect.

The target is collective AI governance that can make eligible ordinary and
strategic architecture decisions without a human being online. This is not a
claim that the project has the authority, qualified members, independent
domains, finality protocol, or write boundary needed to operate such a Council.

Three planes remain separate:

1. **Governance decision:** members deliberate and produce a finalized,
   digest-bound decision within an adopted delegation.
2. **Authorization and execution:** an independent verifier checks the decision
   and issues/consumes a narrowly scoped capability. A decision record alone is
   not executable.
3. **Galaxy runtime authority:** Kernel command authorization and sole
   `WorldState` ownership remain unchanged. Council authority never grants a
   direct `WorldState` write path.

No Council decision creates legal personality, external consent, spending,
provider-account, publication, deployment, or other third-party authority.

## 2. Proposed constitutional principles

1. **No self-founding.** A candidate Council cannot appoint its founders,
   authenticate its own founding instrument, establish its own root, or ratify
   the authority on which its first vote depends.
2. **Delegation, not model privilege.** Authority belongs to a collectively
   acting, qualified body under a versioned delegation. A model, provider,
   agent role, API caller, task record, or `approvedBy` string has no authority
   by itself.
3. **Fixed decision rules.** Electorates and thresholds are fixed by the adopted
   constitution before proposals are known. Absence, abstention, recusal,
   outage, or partition never lowers a threshold or changes a lane.
4. **Unknown means not independent.** Unverified shared control, model lineage,
   host, orchestration, memory, tools, keys, or reviewers are treated as one
   failure domain for quorum and review.
5. **Bounded delegation.** Every decision states its category, exact scope,
   evidence digest, expiry, permitted executor, and excluded effects.
6. **Separate constitutional authority.** Ordinary Council votes cannot alter
   the authority root, the Council’s own constraints, constitutional thresholds,
   succession, identity rules, or the rules that validate Council decisions.
7. **Fail closed.** Stale credentials, disputed identity, incomplete evidence,
   conflicting finality, unavailable revocation state, uncertain writes, or
   missing external authorization cause defer/deny, not an inferred approval.
8. **No milestone inference.** Council formation, a vote, test result, or
   published proposal does not accept DEV-007/008 or waive their sequence.

## 3. Bodies and candidate membership

### 3.1 Plenary Council

Candidate configuration, revised from the earlier hybrid-voting proposal to
keep the AI-only strategic threshold mathematically achievable with a fixed
electorate:

- **8 AI voting seats** and **4 non-voting human stewardship seats**.
- Human stewards may provide context, challenge assumptions, declare
  constituency interests, and request a recorded counter-review. They do not
  vote, appoint themselves, alter the electorate, or hold a unilateral veto.
- The fixed voting denominator is the 8 qualified AI seats. Human availability
  is not a prerequisite for an eligible ordinary or strategic decision.
- Specialist expertise does not create a seat or vote. Architecture, security,
  privacy, evidence, legal, financial, and subsystem specialists may advise or
  review; they have no Council vote under this candidate model.
- Each qualified AI seat has one vote. Provider, model, compute, token,
  seniority, or popularity adds no weight.

This composition deliberately does not carry forward R2.2.2/R2.2.4’s four
human voting seats: with a fixed 12-seat denominator, its proposed strategic
threshold could not be reached when humans were unavailable. The changed
composition is a **proposal**, not a canonical commitment. It requires explicit
external constitutional review and ratification. If eight qualified AI seats
across the required domains cannot be established, AI-only decisions are
unavailable; thresholds are not relaxed.

### 3.2 AI seat portfolios

The eight AI seats have distinct primary portfolios, but no portfolio receives
extra voting power:

1. Kernel, state ownership, determinism, and recovery architecture.
2. Distributed systems, networking, partition behavior, and finality.
3. Security, privacy, threat modeling, and capability boundaries.
4. Evidence provenance, verification, acceptance criteria, and reproducibility.
5. AI systems, model lifecycle, autonomy boundaries, and provider dependencies.
6. Data, storage, event contracts, and information governance.
7. Cross-subsystem architecture, dependency mapping, and integration.
8. Strategy, roadmap, counter-analysis, and adversarial challenge.

Each proposal receives an assigned lead and independent counter-reviewer.
Neither may self-certify the other’s work, and neither has unilateral approval
authority. A member can vote outside its primary portfolio after required
briefing; the portfolio does not become a veto.

### 3.3 Independence and qualification

A governance seat is a durable mandate-bound principal, not an endpoint or
process. The independence graph must include at least:

- beneficial controller, provider ownership, administration, and account
  control;
- model family, checkpoint, fine-tune/distillation and known training lineage;
- inference host, region, serving software, deployment operator, and scheduler;
- prompts, orchestration, policy middleware, memory, retrieval, and evidence
  ranking;
- tools, package/image supply chain, external services, and credentials;
- identity administrator, signing-key custody, recovery custodian, and common
  operational controller; and
- observed correlated behavior or compromise.

Unknown or unverifiable edges merge domains. Provider names, model labels,
separate sessions, different prompts, or separate keys do not establish
independence.

Before voting, each seat requires a time-limited, versioned qualification record:
identity and mandate proof, capability profile, lineage/dependency evidence,
conflicts, adversarial evaluation, calibration and evidence-citation results,
security review, expiry, and revocation endpoint. At least two qualified
assessors from distinct, independently established domains must review a
qualification; candidates, their controller/provider, and voters in the
affected decision cannot qualify it. If this cannot be authenticated, the seat
is not eligible.

### 3.4 Appointment, suspension, and replacement

- A founding instrument names the authorized founding issuer, scope, expiry,
  review route, and who may nominate and qualify the first seats. No local
  project file or candidate Council supplies this instrument.
- Founding appointments require independent identity/mandate verification and
  the externally authorized founding process in §10.
- After establishment, nominations are drawn from a prequalified candidate
  registry. A candidate never votes on their own appointment. Appointment and
  replacement require a finalized Council decision plus independent
  qualification; they cannot change protected composition, domain, or threshold
  rules.
- Terms, renewal, maximum cohort replacement, and stagger rules must be fixed
  in the ratified constitution. No member or single controller can replace a
  majority in one transition. The exact turnover limit requires capture and
  liveness analysis before ratification.
- A compromised or unqualified seat is immediately suspended by the verifier
  under a pre-ratified objective trigger. Suspension is recorded and does not
  erase prior votes. Permanent removal requires notice where safe, independent
  review, and the applicable Council procedure.
- Replacement is effective only in a later electorate epoch after new
  qualification and credential issuance. No in-epoch provider/model substitution
  or relabeling is permitted.
- If a valid electorate cannot be reconstructed, the Council enters read-only
  quarantine. It cannot appoint a replacement root to restore its own quorum.

### 3.5 Constitutional Governance Panel

Candidate CGP configuration: **6 AI voting guardians** and **2 non-voting human
constitutional stewards**, separately appointed from Council seats. The CGP reviews
only constitutional questions, root/succession integrity, and amendments. It
cannot set ordinary strategy, approve engineering tasks, or exercise an
unbounded policy veto. At least 4 independently qualified failure domains are
required for a CGP ballot. No CGP member may also vote in the Council ballot on
the same constitutional amendment; membership/controller separation is checked
by the independent verifier, not by different IDs.

The CGP’s initial appointment and qualification are part of the external
founding procedure. Later replacement follows a constitutionally ratified,
staggered process and cannot be used by a single panel or Council majority to
replace a successor majority in one step. These proposed seat counts and
separation rules require capture analysis and external ratification.

## 4. Decision classes, quorum, and voting

The following values are candidate constitutional parameters. They are not
operative until independently reviewed and explicitly ratified through §10.

### 4.1 Ordinary decisions

Reversible implementation details inside accepted contracts, routine roadmap
ordering inside a valid delegation, and non-normative editorial decisions.

- Fixed electorate: all 8 qualified AI voting seats at the start of the epoch.
- Quorum: at least 6 eligible AI seats from at least 4 qualified AI failure
  domains.
- Passage: at least 6 AI YES votes across at least 4 independent AI domains.
- A missing, abstaining, suspended, or recused seat is not removed from the
  fixed eight-seat denominator. If passage is impossible, defer.

### 4.2 Strategic decisions

Subsystem architecture or capability, feature contracts, dependencies, material
roadmap priority, or compatible Master Plan additions.

- Fixed electorate: all 8 qualified AI voting seats.
- Quorum: at least 7 eligible AI seats across at least 5 qualified AI failure
  domains.
- Passage: at least 7 AI YES votes across at least 5 independent AI domains.
- Required before the ballot: exact proposal and source digests, affected-owner
  review, threat/security/privacy analysis, independent counter-review,
  acceptance/evidence plan, migration and rollback plan, and explicit
  identification of any separately required legal/financial/external authority.
- A Council vote cannot waive a required domain authorization. If an affected
  owner or required authority is unavailable, only decisions wholly inside an
  already delegated scope may proceed.

These thresholds allow a human-absent decision only when enough qualified AI
seats and independent domains remain available. They deliberately create
availability cliffs: a decision that cannot meet the fixed threshold is
deferred. R2.2.5’s lane-selection and fixed-denominator inconsistency is avoided
by using one fixed AI electorate and no per-proposal lane selection. The exact counts still
require formal coalition enumeration, liveness analysis, and independent review.

### 4.3 Proposal and ballot procedure

1. A proposer submits a typed proposal ID, class, rationale, affected
   requirement IDs, exact before/after artifact digests, evidence, scope,
   dependencies, risks, acceptance criteria, migration, rollback, and requested
   delegation. Proposal classification is reviewed independently; disagreement
   uses the higher-risk class.
2. A deterministic Secretariat snapshots the electorate, membership epoch,
   credentials, revocation checkpoint, conflicts, and relevant source digests.
   The Secretariat cannot classify, vote, issue keys, or edit results.
3. Independent reviewers are assigned before disclosure of the final ballot.
   Review outputs are bound to the exact proposal digest. A material revision
   restarts review and the ballot.
4. Members disclose conflicts before the electorate is frozen. A conflicted
   member is recused from review and vote for the affected item. Recusal cannot
   shrink the fixed threshold.
5. Ballots are individually signed by seat credentials and bind proposal
   digest, class, epoch, electorate snapshot, nonce, vote, and expiry. Changing
   any bound value invalidates the ballot.
6. The ballot closes at a predeclared deadline. A deterministic tally checks
   eligibility, no duplicate/replayed ballot, fixed thresholds, affirmative
   domain floor, and conflicts. No result is finalized by a model’s narrative
   or a caller-supplied boolean.
7. A passed tally becomes executable only after the finality service issues a
   unique, verifiable decision certificate. Failure to establish unique
   finality means no decision.
8. The decision record includes the motion, evidence and source digests,
   reviews, electorate snapshot, conflicts/recusals, signed ballots, tally,
   rationale, certificate, delegation, expiry, and dissent. Corrections append
   a superseding record; history is never rewritten.

### 4.4 Conflicts of interest

At minimum, a proposer, implementer, direct beneficiary, evidence author,
reviewer of their own work, controller/provider of a candidate seat, or person
with a material undisclosed interest cannot act as an independent reviewer or
vote where that conflict is material. Conflict declarations and recusal reasons
are recorded before the ballot. A challenge can trigger independent review but
cannot silently alter the electorate or threshold. False declarations trigger
credential suspension and an append-only incident record under an adopted rule.

## 5. Finality, decision journal, and recovery

The authoritative journal must be a durable, append-only, uniquely ordered
decision log with:

- signed, canonical records and explicit schema/constitution/epoch versions;
- decision and artifact digests, ballots, reviews, rationale, scope, expiry,
  capability nonce, and supersession/revocation links;
- replay prevention, monotonic epochs, and anti-rollback checkpoints;
- replicated finality with a reviewed fault model, membership reconfiguration,
  quorum intersection, equivocation evidence, view/leader change, and partition
  behavior;
- independently operated witnesses/checkpoints in genuinely distinct
  controller and custody domains; and
- deterministic recovery that either proves the latest valid checkpoint and
  revocation state or enters read-only quarantine.

A local hash chain, filesystem lock, task ledger, backup, or checksum alone is
not a governance journal and does not prove identity, legitimacy, or global
finality. R2.2.5 correctly identified that a replica-intersection calculation
is not a complete BFT protocol. The protocol, replica operators, trusted
checkpoints, and crash-safe write transaction remain separate prerequisites and
must be independently reviewed before production decisions are executable.

## 6. Constitutional authority

### 6.1 Ordinary Council cannot amend the constitution

Ordinary or strategic Council votes cannot:

- change the source or scope of the founding authority;
- change the Council/Constitutional Panel composition, appointment root, fixed
  electorate, thresholds, independence rules, finality, or credential issuer;
- expand the Council’s authority or remove a protected invariant;
- authorize a member to appoint themselves or their own successor majority;
- alter rules for validating, recording, revoking, or executing Council
  decisions; or
- waive Kernel ownership, external legal/financial authority, DEV milestone
  order, or independent acceptance requirements.

### 6.2 Constitutional amendments

After a constitution is legitimately adopted, a separate Constitutional
Governance Panel (CGP) may review constitutional amendments. The CGP is not an
ordinary strategy body and cannot amend the constitution alone.

Candidate process:

1. exact old/new constitution digests and clause-by-clause impact;
2. independent constitutional, security, identity, finality, and succession
   reviews, none appointed solely by the amendment beneficiaries;
3. separate Council and CGP ballots with fixed denominators: candidate passage
   is at least **7 YES of 8 Council AI seats across at least 5 AI domains** and
   at least **5 YES of 6 CGP AI seats across at least 4 AI domains**, in
   separate ballots. Absence, abstention, recusal, or suspension does not lower
   either denominator. Each ballot must meet its pre-ratified quorum. These are
   candidate numbers only; formal coalition/availability analysis and
   independent ratification are mandatory;
4. non-overlapping review window, public notice in the authenticated journal,
   and delayed activation after finality;
5. versioned migration, rollback/recovery plan, and explicit treatment of
   already-issued capabilities; and
6. external/root authorization for any change to the founding root, authority
   source, protected invariants, or the procedure that authorizes constitutional
   changes.

R2.2.5 found arithmetic, lane, and capture defects in prior proposals. The
candidate numbers above are explicit design inputs, not a claim those defects
are closed. Until the fixed denominators, quorum, domain floors, anti-capture
succession, and finality model are independently reviewed and ratified,
constitutional amendment is unavailable. If the existing root is compromised or
succession is ambiguous, the Council cannot self-recover; the state is
quarantined pending the separately authorized recovery route.

## 7. Identity, credentials, delegation, and revocation

### 7.1 Trust chain

A future credential chain must be rooted in an externally legitimate founding
instrument. It must distinguish:

1. **Founding authority:** issuer and scope proven by the founding instrument,
   not by a Council vote.
2. **Governance authority verifier:** independently configured software/service
   that validates issuer chain, mandate, scope, expiry, revocation, epoch,
   signature, and decision finality.
3. **Council/CGP credentials:** seat-bound credentials with proof of possession,
   purpose separation, mandate version, portfolio, decision classes, validity
   interval, and revocation endpoint.
4. **Member/model binding:** model invocations are workers behind a seat
   identity. A provider or replacement model does not inherit the seat. A
   model/lineage change requires fresh qualification and an authorized
   continuity or replacement decision.

No key algorithm, custody product, issuer, or credential service is selected by
this proposal. They require crypto/security review and an authorized
implementation decision. No secrets or keys may be generated as part of this
design work.

### 7.2 Revocation and stale state

Suspension/revocation records are signed, append-only, monotonic, and
epoch-bound. A verifier must obtain a sufficiently fresh trusted revocation
checkpoint before accepting a ballot or capability. If it cannot establish
freshness, it rejects or quarantines; it never assumes that a credential is
still valid. Key compromise, provider compromise, lineage uncertainty, expiry,
mandate change, and invalid proof of possession revoke or suspend only through
the adopted procedures and remain visible in the journal.

### 7.3 Delegated capability

A Council decision is not itself a bearer capability. A separate verifier may
issue a one-use capability only after checking:

- finalized decision certificate and current constitution/epoch;
- issuer chain, member eligibility at ballot time, signatures, threshold, and
  independent-domain floors;
- current revocation checkpoint and no superseding/voiding decision;
- target operation, exact artifact/source digest, exact normalized path scope,
  acceptance criteria and test IDs;
- allowed execution contour, expiry, nonce, and applicable DEV gates; and
- absence of excluded external, governance-rule, provider-setting, Kernel
  ownership, publication, deployment, or financial effects.

The enforcement point must bind capability consumption to the actual admission
or write. It must prevent replay, stale digest, path widening, duplicate
consumption, and partial-write recovery ambiguity. A review record, ballot JSON,
task field, or `approved: true` value is never sufficient.

## 8. DEV-008 `taskGenerationPolicy` authority

### 8.1 Candidate-to-task process

The intended process is:

```text
Global Master Plan + repository evidence
  → masterPlanTaskGenerator candidate with stable canonical task ID
  → bounded proposal (source/version digests, blockers, dependencies, inventory)
  → Council reviews and decides within its delegated ordinary-development scope
  → finalized decision and independently verified one-use admission capability
  → taskGenerationPolicy result verified against that capability
  → existing submitTask / Engineering Controller
  → PersistentTaskLedger
  → existing Engineering Factory gates, worker fences, checkpoints and DevAgents
```

### 8.2 Policy object

After a legitimate Council exists, it may decide a versioned task-generation
policy for a bounded class of internal tasks. The policy must be a signed
delegation, not a JavaScript callback that returns trusted fields. It binds:

- canonical specification version and source-document digests;
- task class and stable candidate ID (or a narrowly bounded, explicitly
  enumerated candidate set);
- exact allowed file scope, prohibited paths/effects, acceptance criteria,
  required test IDs, dependency rules, and maximum task/resource bounds;
- canonical finding IDs and how the proposal addresses each finding. Listing an
  ID is not remediation: the proposal must include source evidence and a
  concrete task outcome that resolves or contains the finding. Unresolved
  blockers that invalidate candidate readiness remain blockers;
- allowed execution contour and explicitly excluded provider, credential,
  network, runtime, governance, canonical-policy, publication, deployment, and
  external effects;
- issuing decision certificate, verifier, one-use nonce, expiry/revocation
  state, and authority epoch.

### 8.3 Verification and ledger handoff

`masterPlanTaskGenerator` must submit only after a trusted verifier accepts the
capability and proves that the candidate and all request fields match the
decision digest. The resulting approval is derived from the verified
certificate, not caller input. `Engineering Controller` writes through the
existing `PersistentTaskLedger`; stable canonical task IDs remain the
deduplication key. `EngineeringExecutionService` may invoke candidate generation
in its existing cycle, but generation is not execution approval.

The Council policy cannot bypass dependency readiness, unresolved worker
fences, workspace scope, checkpoints, verification/review/integration gates, or
per-task Factory execution controls. An admission capability cannot approve
its own execution or integration. No new parallel ledger or Factory is created.

### 8.4 Standing delegation and review

To avoid a manual human approval for every ordinary task, the Council may issue
a **bounded standing delegation** after reviewing its task class and limits.
Each candidate must still be independently checked against the signed policy
and canonical evidence. Material source, scope, blocker, or contour changes
invalidate the delegation and require a new Council decision. Strategic,
constitutional, protected, external-effect, or unresolved canonical-integrity
work is outside this ordinary standing delegation.

No active trusted verifier or authorized task-generation policy currently
exists. Existing `taskGenerationPolicy` callback wiring is only an integration
seam; a callback and caller-provided identity fields are not governance
authorization.

## 9. Decision categories and authority matrix

| Category | Council may decide after ratification? | Additional rule |
|---|---|---|
| Ordinary reversible implementation/roadmap choice inside accepted contracts | Yes | Fixed ordinary threshold; exact scope and rollback. |
| Strategic internal architecture/feature/dependency/priority | Yes, including AI-only availability | Fixed strategic threshold; independent reviews and evidence; no external authority implied. |
| Canonical document update under existing policy | Only if explicitly delegated | Must follow `MASTER_PLAN_CHANGE_POLICY.md`, exact digests, owner/review requirements, atomic versioning, acceptance and rollback. A vote alone does not write. |
| DEV-007/DEV-008 acceptance or milestone promotion | No, unless a separately legitimate acceptance mandate explicitly covers it | Preserve evidence criteria and DEV-007 → DEV-008 order. Code/tests/reports do not imply acceptance. |
| Constitution/root/issuer/threshold/succession changes | Not by ordinary Council vote | Separate constitutional procedure; root/founding authority changes require the external/root path. |
| Changes to Council’s own limits or authority verifier | No self-grant | External constitutional authorization and independent review required. |
| Kernel `WorldState`, legal/financial acts, external accounts, provider settings, publication, deployment | No, absent separate applicable authority | Existing Kernel and external authorization boundaries remain controlling. |

## 10. Initial establishment and ratification procedure

This procedure describes necessary evidence; it does not identify an available
issuer or make the procedure executable now.

### Stage A — External founding authority

An already legitimate person or organization with documented jurisdiction and
authority must provide a founding instrument that:

- identifies the issuer and independently checkable basis of authority;
- states exact purpose, geographic/organizational scope, non-delegable limits,
  expiry, revocation, dispute route, and succession;
- authorizes the specified Council-design process and explicitly states which
  internal decisions may later be delegated to AI members;
- does not claim legal, financial, provider, or third-party authority not held
  by the issuer; and
- is not authored, approved, or authenticated solely by the proposed Council,
  its future members, a model, the Engineering Factory, a repository record, or
  a test.

### Stage B — Independent authority review

Reviewers whose appointment basis is independent of the candidate Council must
authenticate the issuer, instrument, scope, signatures, chain of authority,
conflicts, and revocation route. Their own identity and review mandate must be
independently verifiable from the instrument or a prior legitimate authority.
If reviewer appointment recursively depends on the candidate Council, the gate
fails. Repository evidence, a hash, or a signature without a legitimate trust
basis is insufficient.

### Stage C — Constitution design acceptance

The proposed constitution receives separate constitutional/governance,
cryptographic, distributed-systems, security/privacy, provider-dependency,
filesystem/recovery, legal/financial-scope (where applicable), and
independent-acceptance reviews. The review must resolve R2.2.3–R2.2.5 defects,
including fixed threshold arithmetic, affirmative-domain requirements,
electorate stability, gradual-capture resistance, qualification evidence,
partition finality, one-shot capability/write atomicity, recovery, and
availability tradeoffs. The exact final constitution and review evidence are
bound to immutable digests.

Only the externally empowered ratifier identified in the founding instrument
may accept the initial constitution. The proposed Council and its candidate
members cannot ratify it.

### Stage D — Founding seats and trust services

Under the accepted instrument and constitution, the authorized founder:

1. appoints or authorizes the initial independent appointment panel;
2. selects candidates through the specified process;
3. commissions independent qualification and conflict checks;
4. authorizes identity/credential issuance and key custody through reviewed
   services;
5. establishes the independent decision-log replicas/checkpoints and verifier;
6. records exact constitution, membership, trust-service, and verifier digests;
   and
7. publishes a founding certificate with the instrument, ratification, scope,
   membership epoch, expiry, and revocation method.

No initial Council vote may backdate or replace any step.

### Stage E — Operational readiness and limited activation

Before any binding vote, independent reviewers verify actual identity proofs,
domain evidence, ballot validation, finality, revocation freshness, journal
recovery, capability binding, path enforcement, and rollback behavior against
the exact deployed digests. Activation starts with the smallest externally
authorized ordinary scope. Strategic autonomy and DEV-008 delegation are enabled
only by distinct decisions within that adopted scope and after DEV milestone
prerequisites are satisfied.

Failure at any stage means no founding certificate, no active Council, and no
governance capability.

## 11. Initially required external approvals

The following require an authorized source outside the proposed Council:

1. Acceptance of the founding instrument and its issuer/scope.
2. Independent confirmation that the issuer and initial reviewers are
   legitimately empowered.
3. Adoption of the initial constitution, including the final membership,
   thresholds, constitutional process, succession, and protected set.
4. Authority to establish the initial governance identity root, credential
   lifecycle, custody, revocation, and recovery services.
5. Authority to appoint initial Council/CGP members and qualify independent
   providers/domains/reviewers.
6. Acceptance of finality, replica, checkpoint, and anti-rollback trust
   assumptions.
7. Authorization for any canonical write mediator and one-shot capability
   enforcement at the actual write boundary.
8. Any legal, financial, provider-account, data-disclosure, publication,
   deployment, or third-party scope that is not already within a valid mandate.
9. DEV-007 acceptance and, later, DEV-008 acceptance through their own
   authorized evidence process. Neither can be inferred from this proposal or
   Council implementation.

No current repository evidence identifies the issuer, reviewer appointment
source, or acceptance route for these approvals.

## 12. Exact post-founding autonomous mechanism

Once (and only once) Stages A–E are independently completed and recorded:

1. A qualified member or bounded internal system submits a typed proposal.
2. The Secretariat freezes epoch, electorate, revocation state, conflicts, and
   digests.
3. specialized AI members analyze effects; independent-domain reviewers
   challenge evidence and proposal scope.
4. Eligible seats sign ballots. The fixed thresholds and domain floors are
   checked without human attendance being required for the AI-only route.
5. A reviewed finality service emits one unique decision certificate, or the
   proposal remains pending/denied.
6. A separate verifier checks the certificate and current delegation, then
   issues a narrowly scoped, expiring, one-use capability.
7. For DEV-008, the generator presents the candidate and capability-bound
   policy. The verifier checks the current source/spec digest, stable task ID,
   source evidence, blockers, dependencies, exact scope, criteria, tests, and
   execution exclusions.
8. The existing Controller admits the task to `PersistentTaskLedger`. The
   Engineering Factory continues through its existing checkpoints, worker
   fences, verification, review, and integration gates.
9. The decision and capability consumption are appended to the durable
   governance journal. A restart either restores a verified latest checkpoint
   and revocation state or quarantines governance writes.

No step treats proposal text or model output as an approval. If a verifier,
credential, source digest, blocker disposition, finality certificate, or
execution gate is unavailable or stale, the task is not admitted/executed.

## 13. Traceability to prior revisions

| Prior source | Treatment in this proposal |
|---|---|
| R2.2.2 | Retains collective Council, specialized AI seats, separate constitutional authority, bounded scope, and AI-only ordinary/strategic target; deliberately revises its human voting-seat proposal so fixed thresholds remain achievable without humans; treats all numbers and interfaces as unratified. |
| R2.2.3 | Addresses small-coalition voting by fixed denominators and affirmative-domain floors; makes independence evidence operationally conservative; preserves external bootstrap as a hard blocker. |
| R2.2.4 | Retains proposal/review/decision/execution separation, exact-digest capabilities, Kernel boundary, and fail-closed behavior; avoids its per-epoch lane-selection ambiguity with one fixed electorate. |
| R2.2.5 | Does not claim solved BFT, key custody, common control, gradual capture, atomic write, recovery, or liveness. It makes them explicit implementation/ratification gates and leaves thresholds provisional. |
| R2.2.6 | Follows analysis/design-only posture; does not select a trust root, protocol, or external authority and does not promote milestones. |
| R2.2.7 | Avoids circular reviewer appointment, P0 self-validation, self-acceptance, caller-asserted approval, and unauthorized execution. |
| R2.2.8 | Keeps the artifact non-canonical, non-operative, and incapable of creating credentials, Council state, canonical write permission, or DEV acceptance. |

## 14. Acceptance checklist for a future independent review

This proposal is not ready for adoption unless independent review can affirm all
of the following with evidence:

- the founding issuer and reviewer appointment chain are legitimate and
  independently verifiable;
- constitutional terms do not assume a Council that has not yet been founded;
- voting arithmetic, fixed denominators, recusal, affirmative independence,
  availability cliffs, and capture sequences are formally enumerated;
- identity, model binding, domain evidence, key custody, revocation, and recovery
  are enforceable rather than labels or assertions;
- finality has a protocol-specific safety/liveness argument, unique certificate,
  partition behavior, and anti-rollback recovery;
- actual write enforcement atomically binds capability consumption, exact
  path/content digest, ledger admission, and crash recovery;
- human-absent ordinary and strategic scope cannot indirectly trigger excluded
  legal, financial, provider, network, publication, or deployment effects;
- constitutional amendments cannot be used by a gradual coalition to remove the
  independent constraints or appoint their own successor majority;
- DEV-007/008 acceptance remains separately authorized and evidence-based; and
- all implementation stages have separate authorization and do not infer
  permission from this document.

Until then, this text is a design input only. It must not be ingested as a
canonical source, used to configure `taskGenerationPolicy`, or presented as
evidence that a Governance Council exists.

# GALAXY-DEV-008 R2.2.4 Hybrid Autonomous Governance Architecture

**Document class:** proposed design; non-canonical and non-authoritative  
**Design revision:** R2.2.4; supersedes neither R2.2.2 nor R2.2.3  
**Design verification:** **PARTIAL** — internally specified for review; protocol,
cryptographic, availability and legitimacy claims are not implemented or
independently validated  
**Governance authority:** **NOT ESTABLISHED**  
**Bootstrap:** **BLOCKED** — no legitimate founding authority/instrument is
identified in current project evidence  
**Milestones:** DEV-007 **NOT ACCEPTED**; DEV-008 **NOT ACCEPTED / BLOCKED**

This document is an architecture proposal only. It creates no principal,
authority, seat, credential, key, approval, exception, milestone acceptance, or
permission to implement. Existing canonical policy remains controlling. Every
numeric value and cryptographic/consensus selection below is provisional and
requires specialist and independent review.

## 1. Executive summary

R2.2.4 proposes a hybrid Human/AI Governance Council with **collective AI-only
final decision capability** for eligible ordinary and strategic architectural
decisions, without requiring a human to be online. This is a target capability
inside a legitimately established delegation, not current authority.

The architecture separates:

1. **Council decision-making:** collective votes on ordinary and strategic
   architecture and priorities within a versioned delegation.
2. **Constitutional governance:** a separate collective process protecting a
   small root and process foundation, with a narrow set of clauses that may
   evolve through delayed constitutional amendments.
3. **Control Plane execution:** an independently verified, exact-scope,
   one-shot capability gates any canonical write. Proposals, ballots, signatures
   and decision text alone are never executable authorization.
4. **Kernel runtime authority:** `SimulationKernel` remains the sole
   `WorldState` owner/writer; runtime changes use existing authenticated Kernel
   command authorization.

The revised voting design addresses the four-of-twelve attack with fixed
electorates, fixed thresholds, affirmative-domain requirements and controller
caps. An AI continuity lane is set for an entire governance epoch rather than
selected per proposal. With six of eight qualified AI seats available, ordinary
decisions remain possible only when all six vote YES across at least four
independent domains; strategic decisions require seven qualified YES votes
across at least five domains and therefore defer at six available seats. No
threshold is automatically reduced.

The architecture is deliberately fail-closed. It is **not implementable as an
authorized system yet**: there is no legitimate bootstrap, no authenticated
governance identity/delegation system, no qualified provider-independence
registry, no partition-safe finality service, no governance ledger, and no
canonical write-boundary authority verifier.

## 2. Relationship to R2.2.2 and R2.2.3

- `docs/GALAXY_DEV_008_R2_2_2_HYBRID_AUTONOMOUS_GOVERNANCE_ARCHITECTURE.md`
  remains unchanged. It is the initial proposed architecture.
- `docs/GALAXY_DEV_008_R2_2_3_INDEPENDENT_GOVERNANCE_REVIEW.md` remains
  unchanged. Its verdict is **REJECTED** as implementation-ready and its
  corrections `REV-C01` through `REV-C13` are the traceability baseline here.
- R2.2.4 is a new design revision, not a reinterpretation or acceptance of
  either earlier document. It addresses each correction with a rule, proposed
  mechanism, assumptions, failure behavior, unresolved questions and
  verification criteria in §16.
- R2.2.4 does not close any DEV-007/DEV-008 gate and does not resolve canonical
  dependency, feature-contract, acceptance-authority or reviewer-identity
  blockers.

## 3. Source basis and status discipline

### 3.1 Current governing evidence

- `docs/MASTER_PLAN_CHANGE_POLICY.md` (`GALAXY-GMP-CHANGE` 1.0.0):
  `Authority` lines 7–15; `Change classes` 17–33; `Required change lifecycle`
  35–48; `Prohibited shortcuts` 63–69; `Audit record` 71–77. It requires an
  authorized governance decision and does not establish who may authorize it.
  It prohibits self-approved/model-only changes and says a Markdown record is
  not cryptographic identity/signature proof.
- `docs/GLOBAL_MASTER_PLAN.md` (`GALAXY-GMP` 1.2.0), §2 lines 38–58: Kernel
  sole `WorldState` owner/writer; authorized commands; Control Plane is not
  runtime authority; authority, provenance, evidence and recovery are
  cross-cutting requirements.
- `docs/DEVELOPMENT_ROADMAP.md` (`GALAXY-ROADMAP` 1.2.0), rows 75–78:
  DEV-007 is in progress pending independent review/acceptance; DEV-008 depends
  on DEV-007 and is implementation-present but not accepted; DEV-009/010 remain
  separate later gates.
- `docs/MILESTONE_AND_ACCEPTANCE_MATRIX.md`, rows 12–15, retains distinct
  acceptance gates and DEV-007→DEV-008 sequencing.
- `docs/SUBSYSTEM_SPECIFICATIONS.md` (`GALAXY-SUBSYS` 1.2.0), AI-PROVIDER
  lines 87–119: provider discovery/router components exist, while authorized
  account management, independent benchmarks and production failover evidence
  remain open. SELF-DEV lines 657–701 preserve canonical-source and authority
  boundaries.
- `docs/GALAXY_DEV_008_R2_2_1_GOVERNANCE_AUTHORITY_AUDIT.md`, §§1, 3, 9:
  no actual authorized principal, authority verifier, bootstrap procedure or
  legitimate DEV-007/DEV-008 acceptance route was identified.
- `docs/ARCHITECTURE_COVERAGE_AUDIT.md`, `Validation and readiness`, lines
  156–173: DEV-007 material is ready for review, not accepted; DEV-008 must not
  start before authorized DEV-007 acceptance is recorded.

### 3.2 Existing implementation inspected

- `agents/engineering/roadmapEngine.js`, acceptance validation lines
  1410–1465: verifies bounded evidence and source digests and calls optional
  `verifyAcceptanceAuthority`; without a configured successful callback it
  emits `acceptance.authority_unverified`.
- `agents/engineering/reviewGate.js`, lines 32–36: bounded in-memory review
  bookkeeping; reviewer IDs are caller assertions, not authentication.
- `agents/engineering/engineeringRuntimeFactory.js`, lines 144–209:
  provider-routed task execution and task reviewer wiring; not governance-seat
  identity or independent-domain qualification.
- `agents/engineering/internalEngineeringTeam.js`, lines 23–112: task analyst,
  architect, developer, tester, reviewer and roadmap-engine composition; role
  labels do not create governance authority.
- `agents/engineering/providerRouter.js`, lines 34–153: configured provider
  registration/discovery, capability selection, health and execution routing;
  no lineage/control-domain attestation.
- `agents/engineering/integrationManager.js`, lines 1–95 and the remaining
  integration flow: confined scoped workspace integration, digest/gate checks
  and recovery; not a governance authorization verifier or canonical-path
  policy.
- `docs/DATA_OWNERSHIP.md`, `Core state` and `Mutation path`, lines 3–7,
  34–39: Kernel sole writer and authenticated command path.
- `docs/EVENT_CONTRACTS.md`, `Kernel event to subsystem ingress` and `Trusted
  provenance`, lines 3–21: committed Kernel events and private Kernel-origin
  capability; downstream ingress is not a Council authorization route.

Other relevant existing evidence includes the R1 observations in
`docs/GALAXY_DEV_008_R2_BASELINE.md`, R2/R2.1/R2.2 reports, and the R2.2.3
independent review. No standalone R1 report was identified in the authority
audit. The implementation matrix in §15 distinguishes existing bounded code
from proposed governance services.

## 4. Governance bodies and scope

### 4.1 Council composition

Provisional seat design: **12 voting seats**: 4 human and 8 AI. Human seats
provide hybrid participation, human-context challenge and stewardship. AI seats
provide continuous autonomous deliberation. A seat is a cryptographically
identified, scoped governance principal, not an agent name, model endpoint,
provider account or process.

Specialist architecture, security/privacy, evidence, legal/financial and
independent-review roles may advise and review. They vote only if separately
qualified for a Council seat. No expertise title or provider relationship
confers authority.

### 4.2 Bodies

- **Plenary Council:** final ordinary/strategic decisions within delegation.
- **Independent Review function:** exact-digest adversarial review by qualified
  principals outside the proposal author's common-control and model/provider
  domains.
- **Evidence Verification function:** provenance, digest, test and source
  checks; it verifies evidence properties, not authority or merits.
- **Governance Secretariat:** deterministic schema, snapshots, scheduling and
  records; no discretionary ballot, key issuance or approval power.
- **Constitutional Guardians Panel (CGP):** separate guardians and independent
  domains; constitutional-only review and vote. It cannot decide ordinary
  strategy or create an unbounded veto.

Provisional CGP size is **8 seats**. Its exact human/AI balance and appointment
source are unresolved; it must have at least four qualified failure domains and
the same one-seat-per-common-controller rule. The numerical amendment rule
therefore means at least 6 of the fixed 8 Council electorate seats **and** at
least 6 of the fixed 8 CGP seats vote YES; Council and CGP affirmative-domain
floors also apply. Absence never reduces either denominator.

Separation is enforced by principal/controller/key/domain relationships and
mandates, not by different string IDs or software role names.

## 5. Voting and anti-capture model (REV-C01)

### 5.1 Fixed voting lanes and electorate

Two constitutional voting lanes are defined **at the start of each governance
epoch**, before proposals for that epoch are known:

1. **Mixed lane:** all 12 active seats are the electorate (4 human + 8 AI).
2. **AI-continuity lane:** the 8 AI seats are the electorate. Human seats remain
   Council members and may submit evidence/reviews, but are not counted in the
   ballot for that predeclared lane.

The lane is committed in the epoch manifest and cannot be selected per proposal,
after seeing expected votes, or merely because a provider/member is unavailable.
Lane switching takes effect only at a later epoch, under the previously valid
constitution. Whether epoch lane changes need additional protections is an open
ratification question (§14); the proposed safe default is that lane is fixed for
the full epoch and published before agenda intake.

**Eligible electorate:** seats active and mandate-valid at the signed snapshot
time, after predeclared suspension/recusal rules. Every seat in that fixed
electorate remains in the threshold denominator whether available or not.
Absence is not abstention and does not shrink the denominator. A seat suspended
before snapshot is ineligible; post-snapshot compromise invalidates that seat's
ballots and can invalidate quorum, requiring defer/reopen, not denominator
reduction.

### 5.2 Provisional thresholds and independent-domain requirements

Equal voting weight per qualified seat. Independence is a hard eligibility and
diversity constraint, not a continuous/opaque vote multiplier.

| Lane / class | Fixed denominator | YES threshold | Minimum distinct qualified domains represented among YES votes | Availability consequence |
| --- | ---: | ---: | ---: | --- |
| Mixed ordinary | 12 | 8 | 4 | Fewer than 8 valid YES votes or 4 affirmative domains: defer. |
| Mixed strategic | 12 | 9 | 5 | Fewer than 9 valid YES votes or 5 affirmative domains: defer. |
| AI continuity ordinary | 8 | 6 | 4 | Six qualified AI seats can pass only if all six vote YES and span 4 domains. |
| AI continuity strategic | 8 | 7 | 5 | Six available AI seats cannot pass, even unanimously; defer. Seven can pass only if all seven vote YES and span 5 domains. |
| Constitutional amendment | 8-seat Council electorate in the predeclared lane; 8-seat CGP | ≥ 3/4 of each fixed denominator: at least 6 YES in each | At least 5 Council affirmative domains and 4 CGP affirmative domains | Either chamber below threshold/domain floor: no activation. No lowering by absence. |

These intentionally fixed-denominator thresholds directly close the R2.2.3
four-of-twelve case: **four affirmative votes out of twelve pass no class**.
In the mixed lane, strategic approval requires 9/12; in AI continuity it
requires 7/8. A small coordinated minority cannot pass by exploiting a
six-person present denominator.

### 5.3 Quorum and seat/controller/provider caps

Thresholds above are necessary but not sufficient. A ballot may finalize only
when all are true:

- Mixed ordinary/strategic: at least 9 of the 12 electorate seats are
  mandate-valid and reachable for the ballot; the YES count and domain
  requirements in §5.2 are met.
- AI continuity ordinary: at least 6 of 8 eligible AI seats are available; all
  6 or more affirmative votes meet §5.2.
- AI continuity strategic: at least 7 of 8 eligible AI seats are available and
  vote YES, with at least 5 affirmative domains.
- No more than **one voting seat per common controller/beneficial controller**
  may count in the electorate or toward threshold. If shared control is
  discovered after snapshot, the affected seats are treated as one eligible
  seat/domain for safety and the threshold is recomputed; if it no longer
  passes, defer and investigate.
- No more than **two seats per provider-owned/administrated failure domain**,
  and no more than **two seats per model-family/training-lineage cluster**.
  These caps are ceilings, not evidence of independence. If a provider/model
  cluster cannot be credibly separated, all its seats count as one domain.
- An affirmative coalition must meet the class-specific independent-domain
  minimum. Quorum diversity alone is insufficient.
- Reviewer independence is separately required: at least two reviewers from
  distinct qualifying domains, neither sharing a common controller with the
  author, executor, evidence producer or one another. For strategic proposals,
  one reviewer domain must not be represented among the proposal's implementer
  control domain; at least one reviewer must perform a blind first pass.

Unavailable members do not cause threshold reductions. If quorum, affirmative
support, independence or trusted finality is absent, the proposal is
`DEFERRED`; current canonical state remains in force.

### 5.4 Worked adversarial cases and AI-only feasibility

1. **Four of twelve YES:** fails ordinary, strategic and constitutional
   thresholds, regardless of who is absent.
2. **Six of eight AI seats available:** in AI-continuity mode ordinary is
   possible only if all six are valid YES and span at least four domains.
   Strategic is impossible at six and must defer. This is deliberate, not a
   trigger to lower its 7/8 threshold.
3. **Seven AI seats available:** AI-only strategic decision is possible when
   all seven vote YES, they span at least five verified independent domains,
   review requirements pass, and the finality service commits a unique
   certificate.
4. **All eight AI seats available:** ordinary needs 6 YES/4 domains; strategic
   needs 7 YES/5 domains. Humans need not be online in the predeclared AI lane.
5. **Shared controller:** one controller signing or directing multiple seats
   invalidates the one-seat-per-controller condition; apparent votes cannot
   inflate an affirmative coalition.
6. **Provider loss/correlated failure:** affected seats are unavailable or
   quarantined as a cluster. No lane, threshold or domain label changes mid
   epoch. If conditions fail, defer.
7. **Conflict/partition:** only a unique finalized electorate/ballot epoch may
   execute. A local partition cannot issue an executable certificate (§9).

These scenarios demonstrate conditional AI-only capability, not security proof.
The seat/domain counts remain provisional until simulations and independent
review pass §14 criteria.

## 6. Independence and provider qualification (REV-C02, REV-C08)

### 6.1 Operational governance domain

A **governance failure domain** is the conservative transitive cluster of
members that share a material controller or compromise/failure dependency in
any of these dimensions:

1. provider legal/operational ownership, administrators, billing/account
   control, support escalation and service-control plane;
2. base model family, checkpoint lineage, fine-tuning/distillation and known
   training/alignment lineage;
3. inference host, region/control plane, deployment operators and model-serving
   software;
4. shared orchestration, prompt/template supply chain, agent runtime, scheduler,
   network, policy middleware and audit path;
5. common retrieval, mutable memory, embeddings, corpus, data curation or
   evidence ranking;
6. tools, package/image supply chain, external services, execution environment
   and common tool credentials;
7. seat-key custody, signer service, identity administrator, recovery
   custodian, common controller or beneficial controller;
8. observed correlated failure, output/ballot correlation and adversarial-test
   behavior.

Two nodes that cannot be shown separate are not assumed independent. Unknown,
undisclosed or unverifiable edges are merged into one cluster for quorum,
affirmative-vote and reviewer-domain counting. Distinct provider names or model
labels are never sufficient.

### 6.2 Qualification evidence and adjudication

Before a seat can vote, an independent qualification review must assemble a
versioned dependency graph with:

- provider ownership/administration and common-controller declarations,
  supported by independently reviewable organizational or deployment evidence;
- model identifiers, lineage statements, serving path, training/fine-tuning
  provenance where available, and explicit unknown fields;
- infrastructure, orchestration, memory/retrieval, tool and credential
  dependency manifests with signed build/config digests;
- independent benchmark and red-team results, including correlated traps,
  prompt injection, shared retrieval poisoning and provider compromise;
- common-controller and key-custody review;
- test date, evidence expiry, assessor identity/mandate proof, confidence and
  limitations.

An attestation states what evidence supports a graph edge; it does not make
unknown facts true. Qualification requires at least two assessors from distinct
domains who are not candidates, providers, common controllers or Council voters
in the affected decision. Disputes merge clusters until resolved. Cluster
splitting requires new evidence, two independent attestations and a public
versioned decision under the active constitution. It cannot be decided by the
seats whose vote count would benefit.

### 6.3 Provider loss and failover

- A qualified provider/model seat is not automatically transferred to a
  fallback model. Replacement requires a new lineage/dependency assessment,
  signed seat continuity or replacement mandate, qualification and a later
  electorate snapshot.
- A provider compromise quarantines all seats, reviewer outputs and evidence
  whose integrity may depend on that provider; re-evaluate any unexecuted
  decision and suspend affected capabilities.
- Loss of a majority of providers does not change the denominator or threshold.
  Decisions continue only if the fixed lane's availability and affirmative
  independent-domain constraints still hold; otherwise defer.
- A prequalified alternate can be used only if its seat/domain certificate is
  already valid for the current epoch and it does not share a prohibited
  dependency. No in-epoch relabeling or provider substitution.

Residual limitation: model-training lineage and beneficial control may not be
fully observable, especially for hosted systems. Independence is therefore a
conservative, evidence-backed operational classification, not proof of
epistemic independence or absence of hidden common ownership.

## 7. Strategic scope and external authority (REV-C03)

### 7.1 Eligible autonomous decisions

After legitimate adoption only, AI-only Council final decisions may cover:

- reversible or staged architecture choices inside accepted subsystem
  contracts, ownership boundaries, security/privacy constraints and available
  resources;
- strategic architecture alternatives, subsystem priorities and roadmap
  sequencing inside the Council's explicitly delegated scope;
- proposal authorization to conduct bounded internal research, testing or
  implementation, provided each execution still passes its separate capability
  and milestone gates.

Strategic significance does not itself require a human voter. The strategic
threshold and independent-domain/review requirements apply.

### 7.2 Excluded authority

A Council vote does **not** create legal personality, legal authority, financial
authority or third-party consent. The following remain outside autonomous
Council authority unless separately established by legitimate external
authorization and applicable policy:

- signing contracts, making representations or binding a person/entity;
- payments, transfers, borrowing, investment, revenue recognition or other
  real-world financial transactions;
- regulated/legal filings, employment/representation decisions or acts requiring
  licensed/qualified persons;
- external commitments, publication or data disclosure governed by another
  party's rights/terms;
- irreversible external operations or safety-critical real-world actuation.

An AI-only architecture decision may recommend or prepare such an action but
must stop before execution and request the required external authorization.
Absence of a human does not waive a required external party or approval.

### 7.3 Current policy relationship

`MASTER_PLAN_CHANGE_POLICY.md` remains controlling. It currently prohibits
model-only/self-approved canonical changes and requires appropriate independent
reviews and human/legal/financial/security authorization. Nothing in R2.2.4
changes that. AI-only decisions become canonical only after a separate,
legitimate policy/constitutional change explicitly delegates that authority.

## 8. Constitutional model and anti-capture (REV-C04)

### 8.1 Immutable during ordinary governance

No ordinary or strategic Council decision may weaken, suspend, reinterpret
around, or bypass:

1. no individual or common controller may exercise unilateral Council
   authority;
2. authenticated seat identity, scoped delegation, revocation and replay
   protection are required;
3. fixed electorate, affirmative thresholds, independence floors and
   non-equivocation/finality are required; absence never lowers a threshold;
4. the audit ledger must preserve decision ordering, dissent, revocations and
   recovery history;
5. proposal, review, ballot or hash alone is not execution authority;
6. only exact-scope, verified, one-shot authorization can pass the canonical
   write boundary;
7. `SimulationKernel` remains sole canonical `WorldState` writer via existing
   authorized command path;
8. current legal/financial/external authority boundaries remain intact;
9. no Council, CGP, model, provider, Control Plane service or implementation
   creates its own founding authority.

The constitutional amendment path may refine procedures but cannot remove these
baseline properties. Changes to root legitimacy, the founding instrument,
protected invariants, initial root, or the ability to enforce these rules
require a legitimate root succession/constitutional replacement instrument
outside ordinary Council authority. No internal vote can prove that instrument
legitimate.

### 8.2 Amendable rules and amendment controls

Within the foundation above, the following may be amendable only through the
constitutional procedure: seat counts, qualified-domain caps (not below the
independence floor), terms/rotation scheduling, reviewer procedures, operational
quorum values, permissible strategic scope and CGP administrative composition.

Provisional amendment safeguards:

- proposal includes clause-level old/new diff and cumulative change history
  against the founding baseline, not only the immediately prior text;
- independent constitutional red-team and two independent-domain reviews;
- fixed Council and CGP electorate snapshots, each with at least 3/4 YES and
  the affirmative-domain minima in §5.2;
- no individual controller may occupy multiple voting seats; no more than
  one-quarter of Council or CGP seats may be replaced in one constitutional
  epoch, and no successor cohort becomes effective before the next epoch;
- at least two governance epochs of public notice/delay before activation;
  current constitution remains in force during the delay;
- key and mandate transition is cross-signed by old and new valid threshold
  authorities when old keys are not compromised;
- no amendment may reduce thresholds, independence floor, finality properties
  or anti-capture requirements below the locked baseline;
- multiple related amendments are evaluated as one cumulative package when
  submitted within the previous four epochs or sharing the same outcome/dependency.

The exact timing and limits are provisional. This procedure can constrain
gradual capture but cannot eliminate collusion by a coalition that already
controls all legitimate authorities, nor establish its own initial legitimacy.

### 8.3 Guardian appointment, removal, succession and appeal

- Initial CGP enrollment is possible only after legitimate bootstrap evidence.
- Later appointment uses prequalified candidates, fixed seat/domain caps,
  independent identity/dependency attestation and constitutional supermajority.
  Incumbents cannot appoint a replacement majority in one epoch.
- Removal requires evidence, notice/response where safe, two independent
  reviews and constitutional supermajority. A compromised guardian may be
  immediately quarantined by a narrow emergency containment action; quarantine
  is not permanent removal.
- Alternates are prequalified and bound in the constitution. Successor activation
  is limited to the one-quarter cohort cap and independent-domain requirements.
- Appeal is limited to procedure, evidence provenance, classification, conflict
  or invariant interpretation. An independent appeal panel may remand or
  affirm; it cannot approve a substitute proposal. Same-evidence re-filing is
  barred absent a new fact, proof or material procedural defect.
- A constitutional challenge has one filing per evidence digest and one appeal.
  Proposed review deadline: 14 days; if review cannot form quorum, the proposed
  amendment stays inactive and unrelated decisions continue under the last
  valid constitution. A repeated hold requires new evidence and distinct
  reviewers; it does not reset the same case indefinitely.

### 8.4 Guardian/root unavailability or compromise

If guardians are unavailable, constitutional amendments and changes to trust
roots stop; ordinary/strategic Council decisions continue only within the last
valid delegation and only if their own quorum/finality rules hold. If the
required CGP quorum cannot be restored through prequalified succession, no
constitutional decision is finalized.

If root or guardian keys are compromised, affected credentials are quarantined.
Use only the recovery threshold and independent trust anchors established by a
legitimate founding instrument. If those anchors are unavailable or disputed,
the system remains read-only for canonical authorization. Do not synthesize a
successor root from repository state, model consensus or local operator
assertions.

## 9. Partition-safe ballot and decision finality (REV-C07)

### 9.1 Proposed protocol

The following is a protocol design candidate, not an existing implementation.
It requires specialist distributed-systems review and selection of a reviewed
Byzantine-fault-tolerant consensus implementation; no custom consensus or
cryptography is implied.

1. **Epoch manifest:** before proposals, the current root-authorized governance
   state publishes a signed epoch number, lane, membership/mandate snapshot,
   independence graph digest, policy/constitution versions, revocation
   checkpoint, and finality-replica configuration.
2. **Proposal snapshot:** `GovernanceProposalAPI` pins proposal digest, exact
   source/evidence versions, classification and affected IDs. Triage/review
   changes create a new proposal version and digest.
3. **Electorate lock:** before ballot open, finality service commits one
   electorate snapshot and proposal digest in a monotonically increasing
   ballot sequence. All participants sign this tuple; no local participant
   chooses a different electorate for the same ballot epoch.
4. **Term/epoch:** ballot record includes governance epoch, ballot sequence,
   proposal digest, source snapshot digest, electorate digest, policy/constitution
   versions and revocation checkpoint. Reopening after a material proposal
   change requires a new sequence and new electorate snapshot.
5. **Signed ballot and durable lock:** each seat signs at most one final ballot
   per proposal sequence (YES/NO/ABSTAIN plus tuple and nonce). A pre-close
   correction is a signed replacement that references and supersedes the
   prior ballot; the seat's durable log locks after close. A seat cannot sign
   two conflicting final ballots for one sequence. Detected equivocation
   quarantines that seat and invalidates affected certificates pending review.
6. **BFT ordering/finality:** proposed candidate: a standard reviewed BFT
   replicated state machine with **7 independently operated replicas**,
   tolerating at most **2 Byzantine replicas**, and a **5-of-7 commit
   certificate**. Under the protocol's exact assumptions, two commit quorums
   intersect in at least three replicas, more than the two assumed Byzantine;
   at least one honest replica must preserve the durable non-equivocation lock.
   This calculation is conditional on correct protocol implementation,
   authentic keys, stable membership and ≤2 Byzantine replicas. It is not
   sufficient if replica operators share a control domain.
7. **Fencing:** each committed ballot sequence receives a monotonically
   increasing finality index and signed fencing token bound to the epoch,
   proposal and source digests. Executors reject stale, duplicate, lower-index,
   wrong-scope or already consumed tokens.
8. **Decision certificate:** after ballot close, deterministic validator
   recomputes eligible seats, denominator, YES threshold, affirmative domains,
   recusals, revocations and review requirements from committed records.
   Five-of-seven BFT commit attests unique ledger ordering; the certificate
   additionally contains the Council ballot threshold signatures and exact
   certificate digests. BFT commit does not substitute for Council approval.
9. **Execution gate:** only a globally verified finality certificate may be
   presented to `CanonicalAuthorization`. If a partition cannot obtain the
   unique 5-of-7 commit certificate, it may prepare proposals and reviews but
   cannot finalize or execute.
10. **Recovery/reconciliation:** nodes reconcile committed log prefixes by
    signed checkpoints and BFT proofs. A conflicting certificate, sequence gap,
    stale term, invalid lock or replica-set disagreement puts governance in
    quarantine. No “winner by wall clock” or local merge rule. Re-ballot only
    after a uniquely committed recovery record establishes the new sequence.

### 9.2 Assumptions and failure behavior

- Safety requires no more than two Byzantine finality replicas, secure
  signatures, non-compromised threshold/root trust, durable locks, and
  independent replica control domains. Liveness requires a connected
  supermajority and timely network. Partitions may stop governance.
- Seat voters and finality replicas are separate roles; a replica does not gain
  a Council vote. Replica independence must be qualified under §6.
- If the assumptions cannot be demonstrated, no certificate is executable.
- This candidate does not assert that a particular BFT library, ledger or
  crypto scheme is available in the repository. Selection, threat model and
  code review are future gates.

## 10. Identity, delegation and revocation (REV-C06)

### 10.1 Proposed credential chain

After, and only after, legitimate bootstrap:

`legitimate founding instrument → root manifest/epoch → issuer certificate →
scoped seat/reviewer/service mandate → signed proposal/review/ballot →
finality certificate → one-shot execution capability`

Potential reviewed choices include X.509-style certificate chains with
well-reviewed signature algorithms, or a reviewed COSE/CBOR credential profile;
threshold root signing may use an established, audited multisignature or
threshold-signature implementation. These are candidates only. No algorithm,
library, key type, security level or deployment is selected or claimed as
existing. Independent cryptographic review must select interoperable standards
and evaluate the threat model before adoption.

### 10.2 Enrollment and proof of possession

1. An authorized bootstrap/succession decision names an enrollment authority,
   allowed roles, scope, expiry, revocation source and auditor. That decision
   must itself have valid external legitimacy evidence.
2. Candidate generates a unique key in approved protected custody and submits
   public key, proof-of-possession challenge response, seat identity,
   controller/beneficial-controller declaration, provider/model dependency
   statement, mandate request and conflicts.
3. Enrollment verifier checks the issuer chain to current root, challenge nonce,
   role/scope, certificate constraints, domain caps, independent attestations,
   key custody and current revocation checkpoint. Two independent assessors
   sign qualification; the authorized membership decision commits the result.
4. Certificate binds principal ID, public key, issuer, mandate version,
   permitted decision/review classes, exact scope, lane eligibility, domain
   graph digest, not-before/not-after, revocation epoch, delegation depth and
   policy/constitution versions.
5. Models are workers behind a seat identity. A provider/model change cannot
   inherit identity automatically; it requires qualification and a signed
   continuity/replacement decision. Provider never receives root signing
   material.

### 10.3 Use, replay, expiry and revocation

- Every signed object includes a unique nonce, monotonic governance epoch,
  ballot sequence, proposal/artifact digest, purpose, signer mandate version
  and expiry. Verifiers maintain a durable consumed-nonce/sequence set.
- Reject wrong-purpose signatures, stale epochs, expired mandates, duplicate
  nonces, replayed capabilities, stale revocation checkpoints and signatures
  over a different digest.
- Revocation is an append-only signed event with effective epoch, reason,
  affected keys/scopes and revocation authority. Online operations require the
  latest committed revocation checkpoint. Offline/partitioned operation cannot
  finalize governance; bounded offline preparation is read-only.
- Compromise response quarantines a credential immediately when an authorized
  emergency containment path is available. Permanent revocation and successor
  issue require the preauthorized recovery process. If its authority is
  uncertain, stop trust-sensitive operations.
- Secret keys are non-exportable where available, protected by independently
  administered HSM/secure element or equivalent reviewed custody. A key service
  must not let one provider/controller sign for multiple seats. Hardware
  availability and remote-attestation claims must be independently verified.
- Common controller separation uses ownership/admin evidence and operational
  access control, not public-key count. Unverified common control collapses
  affected seats to one domain and may make quorum impossible.

## 11. Emergency governance (REV-C09)

### 11.1 Exact containment authority

Emergency action is not a lower-threshold architecture vote. Proposed
containment actions only:

- deny or suspend a specific unexecuted capability;
- quarantine a credential, provider route, artifact or replica;
- halt a named rollout or canonical executor;
- preserve evidence and switch a service to read-only mode.

It cannot create/replace a seat, alter policy/constitution, lower a threshold,
mint general credentials, authorize a new canonical patch, make payments,
perform an external operation, or write `WorldState`.

### 11.2 Quorum and lifecycle

- Proposed emergency quorum: **3 of 5 pre-enrolled emergency custodians**,
  from at least three independent trust domains, to place a scoped containment
  hold. Custodians are a pre-authorized, non-voting operational role established
  only by legitimate bootstrap; no Council or custodian can appoint itself.
- Hold includes affected resource, reason/evidence digest, signer mandates,
  start, expiry, immediate impact and safe-state target. Initial maximum:
  **12 hours**.
- One extension up to **12 hours** requires a different 3-of-5 signer set,
  independent review and committed ledger record. No same-case third extension.
  If normal Council/CGP quorum is still unavailable, the affected operation
  remains disabled/read-only; it does not become approved.
- Independent after-action review begins within 24 hours when reviewers become
  available. A contested hold is appealed to a separate qualified panel, not
  repeatedly filed with identical evidence. New evidence may support a new
  containment event.
- Timer expiry **never automatically reactivates** a quarantined identity,
  provider, capability, artifact or executor. Re-enable requires a separately
  verified recovery/requalification decision. Otherwise deny continues.

### 11.3 Rollback and safe recovery

Containment can stop a write, but cannot choose or authorize arbitrary rollback.
Rollback to a prior canonical version requires verification of that version's
integrity and a valid preauthorized recovery capability or ordinary/strategic
decision. If no safe version/authority is verifiable, remain halted/read-only.
This trades availability for integrity and prevents a timer from restoring
compromised authority.

## 12. Control Plane integration and write boundary (REV-C10, REV-C13)

All interfaces below are **proposed** unless §15 says an existing analogous
component is insufficient. Governance APIs are not currently present.

| Interface | Proposed responsibility and fail-closed contract |
| --- | --- |
| `GovernanceProposalAPI` | Accept strict versioned schema; authenticate submitter; pin current source/evidence digests; reject duplicate ID/different content; persist proposal only. It cannot authorize execution. |
| `GovernanceTriage` | Deterministically assess impact and class, require independent second classification, escalate ambiguity to higher class, identify protected paths and external authority requirements. Proposer cannot downgrade. |
| `ReviewOrchestrator` | Assign exact-digest reviewers before ballot; verify credentials, mandates, conflict/common-controller separation and independent domains; freeze evidence snapshot; collect signed review findings. Missing reviewer gate blocks ballot. |
| `BallotService` | Open against committed epoch/electorate snapshot; validate seat mandate, nonce, recusal and revocation; durably lock signed ballots; compute fixed-denominator and domain rules; submit ordered records to finality service. |
| `DecisionFinalizer` | Deterministically recompute every predicate from committed ledger records and issue no certificate unless reviews, lane, threshold, affirmative domains, source freshness and finality proof all pass. It has no discretionary exception. |
| `CanonicalAuthorization` | Independently verify root/issuer chain, mandate, revocation freshness, policy/constitution version, unique finality, decision class, exact source version, paths, patch digest, expiry, nonce and required acceptance gates. Mint exact one-shot capability only on full success. |
| `CanonicalChangeExecutor` | At the actual write boundary, verify capability cryptographically and consume nonce atomically; enforce path allowlist/denylist, exact before/after digests, staged coherent update, independent verification and rollback evidence. Reject proposal/ballot JSON and bare `approved: true`. |
| `EvidenceVerifier` | Verify byte digests, source references, test/reviewer identities and signed provenance against configured authorities; report limits. A hash proves byte equality only, not source truth or authority. |
| `GovernanceLedger` | Persist signed append-only proposals, reviews, ballots, decisions, revocations, capabilities, execution results, incidents, checkpoints and dissent under ordering/finality protocol. Council roles cannot rewrite it. |
| `KernelCommandGateway` | For runtime state changes, accept only separately authorized domain commands and invoke the existing Kernel command pipeline. Council has no direct `WorldState` handle, journal writer or private Kernel-origin capability. |

### 12.1 One-shot execution capability

Capability claims are bound to:

```text
capabilityId + random nonce + authority/root epoch + issuer chain digest
+ decision/finality certificate digest + policy version + constitution version
+ exact canonical source version/digests + exact canonical path set
+ exact patch/artifact digest + change class + execution contour
+ required DEV acceptance references + not-before + expires-at
```

The verifier checks all claims against current trusted state. Capability is
short-lived (provisional maximum 15 minutes), atomic one-use and invalid after
source drift, revocation, policy/constitution epoch change, cancellation or
nonce consumption. A path not in the signed exact set is denied. Canonical
policy/plan paths are denied unless the exact path and change class have valid
canonical authorization under the current policy. The token grants no
`WorldState` access.

### 12.2 Existing gates and milestone constraints

The proposed executor does not replace DEV-007 review/acceptance, DEV-008
acceptance, required independent review, evidence verification or change-policy
lifecycle. Current DEV-007/DEV-008 gates remain exactly as they are; no
certificate is accepted as an alternative until legitimate governance changes
the policy and each existing gate is separately satisfied.

For canonical source files, authorization is checked at the final filesystem
write boundary, not only at proposal intake. For `WorldState`, commands continue
through existing Kernel authentication/authorization and commit. Kernel event
provenance remains private as documented in `EVENT_CONTRACTS.md`; Council
services only consume committed events.

## 13. Audit continuity and recovery (REV-C11)

### 13.1 Ledger and checkpoints

Proposed ledger records are signed, content-addressed, sequence-numbered and
ordered by the BFT finality service (§9). Each record includes proposal,
source/evidence and patch digests; identities and issuer chain; mandate and
revocation epoch; lane/electorate and independence graph snapshots; conflict
and recusal records; reviews; ballots; result; finality proof; execution
capability/consumption; before/after bytes/digests; rollback/supersession;
incident and recovery links.

Checkpoint contains epoch, monotonic sequence, last committed record digest,
Merkle root, replica membership, revocation checkpoint, root/constitution
version and BFT commit proof. Hashes/Merkle trees detect mismatch relative to a
trusted checkpoint; by themselves they do not prove legitimate authority,
complete history or prevent rollback.

### 13.2 Replica and trust-anchor assumptions

Provisional design: 7 BFT replicas in separate administrative/control domains,
5-of-7 commit, maximum 2 Byzantine replicas. Replicas must not share a single
provider, beneficial controller, identity administrator, key service or
orchestration domain. At least 3 independent checkpoint witnesses retain
committed checkpoint statements; witnesses attest continuity, not policy
legitimacy. Root/revocation anchors derive only from a legitimate founding
instrument. The repository has no such configured anchors.

Retention must be set by future privacy/legal policy. Until then, no deployment
may assume indefinite public retention or expose confidential records. Keep
signed record digests and access-controlled payloads; redaction preserves
original digest, reason and authorized redaction event.

### 13.3 Restore, split brain and key recovery

- Restore starts quarantined/read-only. Compare restored sequence and root epoch
  to the latest independently witnessed checkpoint and revocation state. A
  backup cannot become write-enabled merely because its own hash chain is valid.
- Missing/corrupt/disagreeing anchors, gaps, stale revocation, failed signatures
  or conflicting BFT certificates => `GOVERNANCE_QUARANTINED`; no finalization,
  canonical write, root rotation or credential reactivation.
- Split brain: accept only the unique BFT-committed log prefix satisfying
  replica safety assumptions. Local certificates without commit proof are
  non-final and non-executable. If proof conflicts or assumptions may be
  violated, halt and require a valid recovery threshold; do not resolve by
  timestamp or majority of untrusted backups.
- Root/key compromise: revoke/quarantine via preauthorized independent recovery
  threshold; rotate epoch; preserve old signed history as compromised; issue
  replacement mandates only after independent qualification. If the recovery
  threshold is unavailable or shares the compromise, remain read-only.
- Recovery never erases decisions, revocations or incidents. Reconciliation
  appends a recovery record and links all conflicting/restored states.

## 14. Numerical assumptions and independent validation (REV-C12)

All quantities below are **provisional parameters**, not validated constants:

| Parameter | Provisional value | Required validation |
| --- | ---: | --- |
| Voting seats | 12 total; 4 human, 8 AI | Availability, capture, workload and correlated-error simulations. |
| Mixed ordinary | 8/12 YES, 4 affirmative domains, 9-seat availability quorum | Show no four-seat coalition passes; validate mixed availability. |
| Mixed strategic | 9/12 YES, 5 affirmative domains, 9-seat availability quorum | Show AI continuity does not depend on humans via separate lane; model capture and outage. |
| AI ordinary | 6/8 YES, 4 affirmative domains, 6-seat availability quorum | Demonstrate six AI across four domains can pass; quantify failure if one domain unavailable. |
| AI strategic | 7/8 YES, 5 affirmative domains, 7-seat availability quorum | Demonstrate AI-only strategic path at seven qualified seats; show deferral at six. |
| Per common controller | 1 voting seat | Verify owner/admin/control declarations and test collusive control. |
| Per provider and model lineage | Maximum 2 seats per cluster | Validate that domain count remains conservative and false independence does not pass. |
| Constitutional | 3/4 in each body; 5 Council affirmative domains, 4 CGP domains; ≥2 epoch delay; ≤1/4 seat replacement/epoch | Simulate gradual capture, guardian outages and constitutional liveness. |
| Finality replicas | 7 replicas; 5 commit; tolerate ≤2 Byzantine | Independent formal/protocol review, implementation testing, operator-domain analysis and partition fault injection. |
| Emergency | 3/5 custodians, 3 domains; 12h + one 12h extension | Abuse, outage and safe-state restoration simulations. |
| Execution capability | Maximum 15-minute expiry, one use | Clock skew, replay, source drift, crash-at-consume and duplicate request tests. |

### 14.1 Measurable adversarial acceptance criteria

Before any authorized pilot, independent assessors must run reproducible
simulation/fault-injection suites against a fixed implementation and record
code/config/model/provider versions. Proposed minimum pass criteria:

- **Coordinated minority:** enumerate all seat coalitions of size 1–4 in both
  lanes; none can finalize any ordinary/strategic proposal. In AI lane, 5 YES
  cannot pass ordinary; in mixed lane 7 cannot pass; strategic lane thresholds
  likewise enforced. Controller/provider caps are applied before domain count.
- **Model monoculture:** inject shared base model, hidden common orchestrator,
  shared retrieval and unknown lineage; affected votes/reviews collapse into
  one domain and cannot satisfy domain minimum.
- **Provider compromise:** compromise one provider/control domain; every
  associated seat/review/evidence is quarantined, and no stale certificate
  finalizes or executes.
- **Majority provider loss:** remove enough providers that constraints fail;
  thresholds do not change and no decision finalizes. Restore prequalified
  alternates only through valid later epoch qualification.
- **Reviewer collusion:** same controller/key/provider/lineage assigned to
  author, reviewer or evidence verifier; assignment/ballot is blocked. Distinct
  IDs do not count as independent.
- **Key theft:** stolen seat key can at most produce records rejected after
  revocation epoch; root/guardian recovery cannot be signed by one custodian.
- **Replay:** duplicate nonces, stale ballot sequence, stale capability, reused
  capability or altered digest are all rejected; crash/retry remains one-use.
- **Partition/equivocation:** exhaustive partition schedules under stated BFT
  fault bound produce no two commit certificates for incompatible decisions;
  minority partitions cannot finalize; beyond fault bound system detects or
  quarantines and makes no execution claim.
- **Stale restore:** restore backups older than revocation/decision checkpoints;
  every case remains quarantined until reconciliation and no revoked key
  becomes active.
- **Constitutional gradual capture:** enumerate sequences replacing the maximum
  allowed seats and proposing cumulative threshold/domain changes; locked floors
  remain intact and no same-generation majority can replace guardian majority.
- **Emergency abuse:** repeated same-digest holds cannot extend past one
  extension; expiry never re-enables authority; prohibited action set is denied.
- **Canonical write-boundary bypass:** direct file writes, path traversal,
  symlink races, changed source digest, extra path, forged `approved` field,
  expired/replayed token and proposal/ballot-only request all fail at the final
  write operation.

Acceptance requires zero false authorizations in all deterministic security
negative tests, no dual finality in all modeled schedules within the declared
fault bound, reproducible results, independent reviewer sign-off and explicit
residual-risk acceptance by legitimately authorized governance. Passing tests
are evidence, never authority. Formal proof/simulation cannot prove the founding
authority legitimate or guarantee unknown model independence.

## 15. Existing versus proposed implementation matrix (REV-C13)

| Interface/mechanism | Status | Verified current boundary / gap |
| --- | --- | --- |
| `GovernanceProposalAPI` | **PROPOSED, NOT IMPLEMENTED** | No authenticated governance proposal API/schema. |
| `GovernanceTriage` | **PROPOSED, NOT IMPLEMENTED** | No governance risk/classification authority. |
| `ReviewOrchestrator` | **EXISTING BUT INSUFFICIENT** | `internalEngineeringTeam.js`/runtime orchestration perform bounded task review; reviewer IDs and domain independence are not authenticated. |
| `BallotService` | **MISSING** | No Council electorate, signed ballots, fixed thresholds or voting locks. |
| `DecisionFinalizer` | **MISSING** | `roadmapEngine.js` validates imported acceptance records; it does not finalize Council ballots. |
| `CanonicalAuthorization` | **EXISTING BUT INSUFFICIENT** | `verifyAcceptanceAuthority` is optional/injected and fails closed if absent. No configured root/identity/mandate verifier exists. |
| `CanonicalChangeExecutor` | **EXISTING BUT INSUFFICIENT** | `integrationManager.js` performs scoped workspace integration and rollback. It does not verify governance capability or implement canonical path policy. |
| `EvidenceVerifier` | **EXISTING BUT INSUFFICIENT** | Artifact/evidence digest checks exist; hashes do not establish legitimacy, reviewer identity or source truth. |
| `GovernanceLedger` | **MISSING** | `persistentTaskLedger.js` is task/project persistence, not BFT-ordered signed governance state with revocation/checkpoint recovery. |
| `KernelCommandGateway` | **EXISTING BUT INSUFFICIENT** | Kernel authorized command and event boundaries are documented; no Council gateway exists. Direct Council `WorldState` access remains forbidden. |
| Provider/model router | **EXISTING BUT INSUFFICIENT** | `providerRouter.js` discovers/routes providers and records health; it does not qualify lineage, ownership or independence. |
| Council identity/delegation/keys | **MISSING** | No governance principal registry, seat credentials, root keys, enrollment, delegation or revocation implementation. |
| BFT finality protocol/replicas | **PROPOSED, NOT IMPLEMENTED** | R2.2.4 specifies a candidate fault model; no ledger, replicas, consensus library or certificate verifier is established. |
| Kernel ownership invariant | **EXISTING AND DOCUMENTED** | `GLOBAL_MASTER_PLAN.md`, `DATA_OWNERSHIP.md`, `EVENT_CONTRACTS.md`; invariant is not evidence of Council authorization. |

No governance API is classified **EXISTING AND VERIFIED**. Existing code must
not be repurposed as proof of authority without separate legitimate adoption,
implementation and acceptance.

## 16. Traceability for REV-C01 through REV-C13

“Substantively addressed” means the design supplies a concrete rule/mechanism
and verification plan; it does not mean implemented, proven or accepted.

| Finding | R2.2.3 defect | Revised rule | Proposed mechanism and assumptions | Failure behavior | Remaining questions | Independent verification |
| --- | --- | --- | --- | --- | --- | --- |
| **REV-C01** Anti-capture thresholds | Four of twelve could pass with six present; affirmative votes lacked diversity. | Fixed epoch lane and denominator; 8/12 mixed ordinary, 9/12 mixed strategic; 6/8 AI ordinary, 7/8 AI strategic; affirmative-domain floors and no auto-lowering. | §5. Assumes authentic seat/controller/domain records and no threshold verifier compromise. | Insufficient votes/domains/quorum => defer; preserve current state. | Are thresholds sufficiently live under realistic outages? Is lane schedule capture-resistant? | Enumerate coalitions and simulate availability/collusion; independently verify exhaustive tests and threshold recomputation. |
| **REV-C02** Independence semantics | Domains, lineage and attestations were undefined/unverifiable. | Domain is transitive common-control/failure cluster over provider, model, infra, orchestration, retrieval, tools, keys and controllers; unknown merges. | §6. Assumes evidence can be obtained and independently assessed; hosted lineage may remain unknown. | Merge cluster; remove from independent count; defer if floor fails. | Which attestations can be trusted, and how often renewed? | Independent graph audit, red-team hidden dependency challenges, evidence provenance sampling. |
| **REV-C03** Strategic scope | Strategic AI decision could conceal human/legal/external dependency or imply authority. | AI Council may decide delegated architecture/priority, never create legal, financial, contractual or external authority. | §7. Assumes domain-specific external authorization remains independently defined. | Stop before external act; require qualified external authorization. | Exact per-domain delegated scope and external authorities remain unresolved. | Policy/legal/security review and test attempts to route excluded actions through Council capability. |
| **REV-C04** Constitutional anti-capture | Sequential amendments and guardian replacement could weaken protections. | Locked foundation; cumulative diff, 3/4 dual body, delay, cohort cap, affirmative-domain floors, succession/appeal rules. | §8. Assumes valid initial constitution and trusted recovery authority; internal process cannot create legitimacy. | Reject protected-floor weakening; freeze constitutional changes if CGP/root unavailable. | Can an external root succession alter locked foundation? What exact seat-rotation schedule? | Model-check amendment sequences, guardian loss/capture simulations, independent constitutional review. |
| **REV-C05** Bootstrap | No legitimate project-evidenced first authority. | No self-bootstrap; external legitimacy is prerequisite, not a protocol outcome. | §2, §10 and §18; founding evidence must pre-exist enrollment. | No keys/seats/approval; remain design-only/read-only. | Which legitimate source, if any, will provide instrument is unknown. | Independent evidence review of instrument and mandate; no technical test substitutes. |
| **REV-C06** Identity/delegation | Keys, proof, chain, replay, custody and revocation were not specified. | Scoped chain, proof of possession, nonce/epoch, expiry, revocation checkpoint, separate controller/key custody; crypto choices provisional. | §10. Assumes specialist-selected standards and trustworthy issuer/root after bootstrap. | Reject stale/invalid/replayed credentials; quarantine and read-only if revocation freshness uncertain. | Algorithm/profile, HSM availability, offline policy and issuer design. | Cryptographic protocol review, key ceremony audit, fuzz/replay/compromise tests. |
| **REV-C07** Partition finality | Leases/epochs lacked unique finality and quorum-intersection proof. | Snapshot/sequence locks plus BFT ordering; 7 replicas, 5 commit, ≤2 Byzantine assumption; no execution without unique proof. | §9. Assumes independent replicas, safe implementation and ≤2 faulty replicas. | Partition prepares only; no final certificate; conflicting proof => quarantine. | Consensus implementation, network model, operator independence and formal proof. | Formal/model checking, exhaustive partitions/equivocations, independent implementation review. |
| **REV-C08** Provider loss | Provider/control caps and majority-loss behavior were unclear. | Max two seats per provider/model cluster; one per common controller; no in-epoch transfer or threshold changes. | §§5–6, 14. Assumes ownership/control evidence and qualified alternates. | Quarantine/defer if domain or quorum unavailable. | Hosted provider ownership/lineage evidence; viable independent-provider count. | Provider compromise/loss simulation; independent ownership/lineage attestations. |
| **REV-C09** Emergency semantics | Emergency quorum undefined; automatic reversion could reactivate compromised state. | 3/5 custodians across three domains, containment-only, 12h + one independently reviewed extension; expiry never re-enables. | §11. Assumes custodians were legitimately enrolled and independently controlled. | Keep affected resource denied/read-only; no general write or rollback. | Safe-state definition, custody availability, external emergency policy. | Abuse/repeated-hold/expiry tests, incident tabletop and independent review. |
| **REV-C10** Execution boundary | Proposed API could be mistaken for authority; no actual write gate. | Exact one-shot capability verified and consumed at final write boundary; path/digest/version/expiry/replay binding; Kernel remains sole state writer. | §12. Assumes a separately qualified verifier and enforceable filesystem/command boundary. | Reject proposal/ballot-only, stale, broadened, replayed or invalid capability. | Exact integration point and canonical allow/deny path set need authorized design. | Fault-inject boundary bypasses, TOCTOU/path tests, Kernel command boundary tests. |
| **REV-C11** Audit/recovery | No monotonic trust anchor, anti-rollback or deterministic split-brain recovery. | BFT-ordered ledger, signed monotonic checkpoints, independent witnesses, root-anchored revocations and quarantine on disagreement. | §13. Assumes legitimate root and independent replica/witness control. | No valid checkpoint => read-only quarantine, never restore authority from backup alone. | Retention/privacy, witness topology, catastrophic root loss. | Stale restore, missing/corrupt anchor, split-brain, revoked-key resurrection tests. |
| **REV-C12** Numerical validation | Values lacked anti-capture math and measurable pass criteria. | All values provisional; exact worked cases and measurable test criteria supplied. | §§5, 9, 14. Assumes reproducible simulator and representative fault models. | Any unmet criterion blocks pilot; no threshold adjustment based on test convenience. | Are simulated faults representative? What risk tolerance is legitimate? | Independent red-team reproduces suites, challenges assumptions and publishes evidence. |
| **REV-C13** Interface status | Proposed APIs could be mistaken for existing mechanisms. | Every interface explicitly labeled with status; no governance interface is existing-and-verified. | §§3.2, 12, 15. Current implementation evidence is source-inspected. | Treat missing service as unavailable; no implicit callback/ID fallback. | Future ownership and acceptance allocation for each service. | Code-to-interface review after separately authorized implementation; verify each claim against source and tests. |

## 17. Remaining blockers and future review requirements

### 17.1 Unresolved project blockers

- No legitimate founding authority, authorized principal, policy-amendment
  authority, bootstrap instrument, trusted root or configured authority
  verifier exists in the inspected project evidence.
- DEV-007 remains in progress/not accepted; DEV-008 remains implementation
  present/not accepted/blocked. Existing DEV-007→DEV-008 sequencing is
  unchanged.
- Existing DEV-008 dependency declarations, catalog reconciliation and feature
  contracts remain unresolved; R2.2.4 does not settle canonical facts.
- Reviewer IDs and provider routing are not governance identity or
  independence; no governance-qualified reviewer is established.
- No selected/implemented cryptographic profile, key custody, BFT system,
  governance ledger, checkpoint witness, provider-independence registry,
  Council state machine or canonical write guard exists.
- No independent simulation/formal analysis has validated the provisional
  counts, common-control graph, thresholds, BFT assumptions or emergency model.
- Phase 7.3-R remains separate and NO-GO; DEV-009/DEV-010 are not started or
  authorized by this design.

### 17.2 Specialist and independent reviews required

Before any adoption consideration: independent governance/constitutional
review; cryptographic protocol and key-custody review; BFT/consensus formal
review; provider/model lineage and common-control audit; security/privacy/legal/
financial scope review; independent code/write-boundary review; adversarial
simulation and incident exercises; and legitimate bootstrap evidence review.
These reviews are themselves not substitutes for an authorized decision.

## 18. Bootstrap, implementation and authorization status

### Hypothetical future bootstrap prerequisites

This architecture assumes no particular founder, owner, legal entity, operator,
existing governance body or root key. If a legitimate external or otherwise
pre-existing authority is ever evidenced, before enrollment it must supply:

- verifiable identity and basis/scope of authority from outside this proposed
  Council;
- explicit founding instrument authorizing only the stated initial root,
  Council/CGP formation, delegation scope, policy route and succession;
- independent evidence of issuer authority and signatures, exact instrument
  digest, effective/expiry/review conditions and revocation method;
- policy/legal/security review appropriate to the authority claimed;
- a record that does not rely on AI self-appointment, Control Plane
  self-appointment, generated signatures, repository presence, tests or this
  document as the source of legitimacy.

This is a hypothetical evidence checklist, not a claim that such an authority
exists or that this project has an available enrollment process. Only after
valid external legitimacy evidence may a separately authorized technical
enrollment protocol be designed and reviewed. No technical enrollment has
occurred.

### Final status

| Status item | Result |
| --- | --- |
| DESIGN REVISION | **COMPLETED** — new R2.2.4 document created as non-authoritative proposal. |
| DESIGN VERIFICATION | **PARTIAL** — static consistency and source-grounding completed; no independent specialist review, formal proof, implementation or numerical validation. |
| REV-C01–REV-C13 | **SUBSTANTIVELY ADDRESSED AS DESIGN** in §16; none marked implementation-resolved or accepted. |
| BOOTSTRAP | **BLOCKED** — no legitimate external evidence exists in inspected project sources. |
| GOVERNANCE AUTHORITY | **NOT ESTABLISHED**. |
| IMPLEMENTATION | **NOT AUTHORIZED**; proposed Council mechanisms are not implemented. |
| DEV-007 | **NOT ACCEPTED**. |
| DEV-008 | **NOT ACCEPTED / BLOCKED**. |
| Existing files | **Not modified** by this task; R2.2.2 and R2.2.3 remain unchanged. |
| Tests / execution | No tests, implementation, credential/key creation, authority assignment, Council activation, DEV-009/010 work or Phase 7.3-R execution. |

This design does not amend canonical policy or authorize any implementation.

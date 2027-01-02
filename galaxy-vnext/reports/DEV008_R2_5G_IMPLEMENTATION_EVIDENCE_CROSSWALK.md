# DEV-008 R2.5-G — Domain feature implementation-evidence crosswalk

**Status:** implementation and regression added; CI verification pending.

The eighteen core-domain feature crosswalks and the separate external economy
extension now expose each mapped feature's implementation-evidence state and
reason, plus explicitly discovered artifact candidates limited to artifact
path and SHA-256 digest. These remain candidate references, not verified
implementation evidence. A candidate cannot promote lifecycle state.

The real-source regression requires an explicit evidence state on every
crosswalk row and validates candidate path/digest shape. This makes the
domain-to-feature-to-evidence chain inspectable without upgrading documentary
claims or conflating artifact discovery with independent verification.

No canonical specification, registry, protected manifest or lifecycle state
is modified. No task is admitted or executed.

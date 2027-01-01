# Testing Strategy

## Current test entry points

- `npm test`: kernel, persistence, security, runtime, agent, and Phase 4.1
  regression suite.
- `npm run test:phase7-1`: composition-root contracts.
- `npm run test:phase7-2`: civilization event bus contracts.
- `npm run test:phase7-2-1`: event bus hardening and shutdown behavior.
- `npm run test:phase7-3`: trusted subsystem ingress and shutdown/recovery
  contracts.

## Current evidence

The main regression command passed 121/121 tests in the current Termux
environment. Dedicated Phase 7.1, 7.2, 7.2.1, and 7.3-R commands historically
passed 8/8, 8/8, 12/12, and 40/40 respectively; Phase 7.1 has since passed
9/9 in the latest continuation after adding partial-start failure cleanup.
The direct Phase 5.0-A through 5.0-F suites passed 100/100 test cases; all
nine Phase 6.9 suites passed 10/10 test cases; all six Phase 6.8 suites passed
6/6 test cases.

Phase 7.3-R uses isolated test data directories and covers forged provenance,
authorization, committed-journal matching, duplicate/conflicting event IDs,
order-preserving retries, shutdown with pending IDs, restart replay,
multi-handler partial delivery, checksum corruption, an injected `ENOSPC` on
acceptance persistence, a child-process live-writer fence, ingress backup/
restore, and child-process `SIGKILL` at durable receipt/ack/checkpoint
transitions, plus corrupt/unwritable lock-file failures, two-ingress restore,
active writer restore refusal, retention-gap health signaling, and rejection of
an ingress cursor ahead of the captured kernel commit sequence.
It also rejects a Kernel commit injected during the sequential copy window.
Lock creation crash coverage verifies fail-closed behavior; automatic recovery
from malformed owner metadata is not claimed.
The guarded operator recovery command is tested for explicit confirmation,
live-PID refusal, malformed-lock-only removal, writer-claim/recovery-gate
interleavings, stale-fence refusal, and cleanup after injected recovery-gate
initialization failures. Independent review accepted this protocol only for
cooperating updated processes.

## Limitations

- The 121-test main suite does not import the Phase 7.3-R suite; it must be run
  separately.
- Legacy/non-cooperating writer absence is not automatically provable; migration
  requires explicit full quiescence. Coordinated multi-ingress point-in-time
  backup and retention-gap operator recovery are not yet fully qualified. Backup evidence
  covers sequential cursor validation, not coordinated capture.
- Multi-hour soak tests, 10k/100k tick qualification, independent node tests,
  and real P2P tests are not established by the current test evidence.
- Existing test subprocesses are scoped to their own temporary directories;
  production data is not a test fixture.

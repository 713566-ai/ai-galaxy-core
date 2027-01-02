# DEV-008 R2.5-B — Domain-to-feature traceability regression

**Status:** IMPLEMENTED_AND_CI_VERIFIED.

**Evidence:** GitHub Actions run `53289706372`, conclusion `success`, tested commit `f9638df90f0538ed1559fa5b8b833c7768b76a25`.

The reconciler extracts the explicit eighteen-row core domain register,
keeps `GALAXY-ECON-EXT` separate, matches domain and subsystem IDs by exact
equality, and emits per-domain mapped feature IDs/counts plus source references.
This regression closes a verification gap by checking each per-domain link
rather than relying only on aggregate counts and matching names.

It verifies eighteen unique IDs; exact domain/subsystem identity; per-domain
feature ID/count equality with canonical subsystem coverage; reverse resolution
to feature-registry rows; source document, line and digest for both documents;
and aggregate mapping-total equality.

No canonical source, registry, catalog, evidence manifest or lifecycle state is
modified. No task is admitted or executed. The assertions are not verified
until the CI run for this commit succeeds.

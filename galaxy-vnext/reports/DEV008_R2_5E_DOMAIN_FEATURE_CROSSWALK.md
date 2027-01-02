# DEV-008 R2.5-E — Source-bound domain-to-feature crosswalk

**Status:** IMPLEMENTED_AND_CI_VERIFIED.

**Evidence:** GitHub Actions run `53292446026`, conclusion `success`, tested commit `b6182f47915147d15876c12d05a53068019502d3`.

Each of the eighteen canonical Global Master Plan core domain records now
contains its exact feature crosswalk. Every mapped feature carries its
canonical FEATURE_REGISTRY source line and digest, lifecycle/mapping labels,
and any subsystem-specific contract references with document digest, source
line, section/subsection boundaries, exact contract rows and contract kind.

The real-source regression checks exact domain/subsystem ID identity, equality
between mapped feature IDs and detailed provenance records, exact registry
source provenance, subsystem contract provenance, deterministic ordering,
no double counting across core domains, and complete coverage of every feature
assigned to one of the eighteen core domain IDs.

The separate GALAXY-ECON-EXT extension remains outside the eighteen core
domains. Features mapped only to that extension are not incorrectly counted as
core-domain features. No canonical source document or protected GAL-NET
manifest is changed. No lifecycle promotion, task admission or execution is
performed.

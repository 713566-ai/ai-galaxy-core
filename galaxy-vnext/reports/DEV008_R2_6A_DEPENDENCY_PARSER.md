# DEV-008 R2.6-A — Catalog dependency phrase and identifier parsing

**Status:** implementation and focused regressions added; CI verification pending.

The catalog dependency parser now tokenizes documented subsystem aliases within
comma/semicolon-separated dependency phrases rather than requiring each whole
fragment to equal one alias. It recognizes explicit subsystem IDs embedded in
prose, preserves exact positive declaration provenance, records negative
dependency declarations separately, detects ambiguous aliases, and leaves
unrecognized substantive terms visible as unresolved instead of silently
dropping them.

The regression covers multi-phrase dependencies, explicit IDs joined by
connectives, mixed positive/negative declarations, and the GAL-NET no-Kernel
dependency boundary. The alias map remains an explicit allowlist; no fuzzy
substring inference is introduced. This does not alter canonical catalog or
dependency graph documents.

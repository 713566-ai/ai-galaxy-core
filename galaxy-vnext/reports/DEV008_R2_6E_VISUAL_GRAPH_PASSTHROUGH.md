# DEV-008 R2.6-E — Preserve visual graph declarations in reconciliation inventory

The typed graph parser already classified visual hierarchy nodes separately from
directed dependency edges, but the canonical architecture projection omitted
the parser's `visualDeclarations` collection. Consequently, the reconciler
reported zero visual declarations even when the source graph contained them.
The projection now preserves that collection for audit and reconciliation.
Visual declarations remain non-directional and are never promoted to dependency
edges. Canonical graph content is unchanged.

# Authorization boundary inventory — source-anchor regression

**Scope:** nine declared authorization-boundary entries in
`agents/engineering/authorizationBoundaryMap.js`.

The dedicated regression resolves all 13 declared source references across 11
unique files from the repository root, rejects path traversal, reads the actual
tracked source files, and verifies each listed symbol anchor is present.
Negative tests cover a missing symbol and an escaping path.

**Verification:** GitHub Actions run `53289706372`, conclusion `success`,
tested commit `f9638df90f0538ed1559fa5b8b833c7768b76a25`.

This is textual source-anchor validation, not AST binding, control-flow
verification, runtime authorization testing, a completeness proof for every
deployment, or governance approval. The inventory remains explicitly
NON-AUTHORITATIVE and creates no principals, credentials, permissions or
governance authority.

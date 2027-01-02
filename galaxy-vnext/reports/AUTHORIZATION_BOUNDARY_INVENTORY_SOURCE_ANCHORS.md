# Authorization boundary inventory — source-anchor regression

**Scope:** nine declared authorization-boundary entries in
`agents/engineering/authorizationBoundaryMap.js`.

The dedicated regression resolves every declared source path from the
repository root, rejects path traversal, reads the actual tracked source file,
and verifies each listed symbol anchor is present. Negative tests cover a
missing symbol and an escaping path.

This is textual source-anchor validation, not AST binding, control-flow
verification, runtime authorization testing, a completeness proof for every
deployment, or governance approval. The inventory remains explicitly
NON-AUTHORITATIVE and creates no principals, credentials, permissions or
governance authority.

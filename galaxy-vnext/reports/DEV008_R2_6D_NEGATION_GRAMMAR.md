# DEV-008 R2.6-D — Dependency negation grammar regression matrix

The dependency declaration parser's negative-relationship grammar is covered
for five explicit forms: "no dependency on", "no X dependency", "does not
depend on", "is not dependent on", and "independent of". Each negative form
must be retained as a negative declaration and must not produce a positive
dependency edge. A positive "Kernel and platform runtime" control prevents
over-suppression. This is parser-level contract coverage; canonical source
declarations and graph topology remain unchanged.

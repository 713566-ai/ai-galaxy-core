# GAL-NET secure tunnel — owner consent binds the egress segment

The tunnel gateway now passes the selected allowlisted target IP as the
`segment` field to NodeConsentStore authorization. A VPN grant using
`deny-all-except-declared-segments` must therefore explicitly include the
target segment; the gateway's local allowlist alone is not treated as owner
consent. The runtime test grant now declares its loopback segment and the
deny-by-default egress policy.

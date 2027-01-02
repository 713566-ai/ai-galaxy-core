# GAL-NET secure tunnel test consent update

The secure-tunnel end-to-end fixture now supplies the mandatory owner-authorized
egress segment and explicit deny-by-default egress policy. The production
gateway already passes the selected target IP into consent evaluation; this
aligns the integration fixture with the same consent contract used by the
runtime startup test.

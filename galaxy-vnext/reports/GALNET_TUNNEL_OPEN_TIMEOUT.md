# GAL-NET secure tunnel — bounded target connection establishment

A tunnel's TCP target connection is now subject to the declared open timeout.
After connection establishment, the socket switches to the longer idle timeout.
A non-responsive or unreachable allowlisted target therefore cannot hold a
gateway tunnel slot indefinitely while it is still opening.

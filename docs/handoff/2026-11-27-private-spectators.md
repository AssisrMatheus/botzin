# Private-browser spectators

Cloudflare Classic rooms record the same-origin encrypted relay at creation and include it in solo and multiplayer invitations. A host can select direct WebRTC with `?relay=` before creating the room. Published clients are immutable, so the host must start a round on the new release to share a corrected invitation.

The Classic menu browser check with `--solo --relay` expects the server to use `PUBLIC_BOTZIN_CLASSIC_RELAY=/classic-relay`. Its fresh viewer refuses WebRTC connections. Two independent Chromium sessions on the RTX 3070 passed the scoreboard, advancing clock, chat isolation and player departure checks.

The three-browser multiplayer check also passed with WebRTC blocked for the spectator. Both players continued after takeover and reconnection and returned to the room after two rounds.

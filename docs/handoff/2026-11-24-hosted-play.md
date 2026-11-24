# Hosted play

The public staging origin is [server.assisr.com](https://server.assisr.com/). Caddy serves the versioned static files and proxies the three multiplayer endpoints to workerd in the isolated Botzin compose project. The GitHub production deployment uses Workers Static Assets and Durable Objects. See [Cloudflare deployment](../architecture/cloudflare.md) for configuration and release inputs.

Two independent browser profiles on staging exchanged global lobby chat across channels, joined the same room, exchanged room and match chat, and advanced confirmed P2P simulation ticks with distinct seats and no desync. Refresh and tab takeover restored the waiting room. A real-GPU browser downloaded the complete release, reloaded offline and advanced the solo match clock. The hosted English and Portuguese credits each displayed all 117 authored rows in order, scrolled, and returned to the menu. In both the global and room transcripts, the other browser received rendered Markdown while the sender’s editor retained its literal text. Staging run logs are under `work/cloudflare-staging/`.

Both peers kept their seats and advanced confirmed simulation ticks through a new tab, an interrupted connection, a single refresh and simultaneous refreshes. Escape ended the round for both players. Both rejoined the room, played a second round and left it. The relay delivered an encrypted frame and closed cleanly with Cloudflare's WebSocket close compatibility flag enabled.

The tested deployment uses the Caddy staging origin. The production workflow requires two GitHub environment secrets, `CLOUDFLARE_ACCOUNT_ID` and `CLOUDFLARE_API_TOKEN`.

Release `2026-11-24-21.12.6` passed both transports on the public origin. The sandbox's operator-added bot survived the guest's reload. After a staging network interruption, both HTTPS and SSH recovered. Run logs are `recovery-hosted.log` and `latest-relay.log`. The final workspace lint, format, typecheck and test results are in `final-gates.log`.

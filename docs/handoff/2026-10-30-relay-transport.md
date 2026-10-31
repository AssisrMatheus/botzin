# Handoff: T-085 relay transport (2026-10-30)

Done: a second `Transport` (WebSocket relay) passes the transport contract and the T-066 two-browser match, selected
by `?relay=<url>` or `PUBLIC_BOTZIN_RELAY_URL` with no change to `packages/sim` or `apps/game/src/match/`.

- Server: `apps/relay` (Rust, `pnpm --filter @botzin/relay start`). Client: `packages/relay-transport`.
- Seam: `apps/game/src/net/select-transport.ts`. Spec: `docs/specs/networking/relay-protocol.md`. ADR 0013 is
  Proposed: it needs an independent review.
- Run: `pnpm --filter @botzin/relay-transport test` (contract, builds the relay), `pnpm --filter @botzin/game
test:e2e:relay` (two Chromes through a relay).
- Not done: reconnection, per-connection rate limit, production hosting, key rotation.

# T-342: The net e2e reaches READY on both pages

- **Goal:** G4
- **Agent:** re-analyst
- **Oracle:** PASS when `bun run e2e/run.ts --mode net` (from `apps/game`, real GPU, through `tooling/run-record`)
  passes twice on one key, both pages reaching `hud-status` `ready` and playing the mode's steps.
- **Attempts:** 0/3
- **Depends on:** —

## Objective

The two-browser P2P e2e has no passing record: it times out at "the page to be ready" before any step.

## Done when

- [ ] Oracle, ticked from two run records

## Notes / evidence

- Every T-335 run failed the same way (`work/runs/dc77178-1b5265460dac5ecf/t335-net.result`,
  `work/runs/dc77178-ebbc26b177cca4b5/t335-net-a3.result`), and so does a `git archive HEAD` copy with its own install
  (`work/t-335-val/head-net.log`, 93 s), so it is not T-335's change (validator, 2026-11-17, T-335 Validation entry).
- Not the relays: 23 of 28 default Nostr relays accept a WebSocket from this host (same entry). `READY` is
  `window.botzin?.net !== undefined` and `hud-status` = `ready` (`apps/game/e2e/net.ts:44-45`).
- First find why `ready` never shows (console of both pages, the transport's state, whether `?net` loads), then fix
  the cause; never loosen the wait.

## Questions

## Attempt log

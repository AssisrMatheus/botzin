# T-066: Two browsers play one match by URL (rollback over the transport)

- **Goal:** G4
- **Agent:** re-analyst
- **Oracle:** two agent-browser Chrome sessions open the same match URL (room secret in the fragment, INV-NET-003), connect through `@botzin/transport`, exchange `TickInputs` via `botzin-input-codec`, run rollback per ADR 0006 and 0010 with prediction, and play one full turn each: both peers' state hashes are equal at every confirmed tick, the HUDs agree, and the console is empty; works without TURN
- **Attempts:** 1/3
- **Depends on:** T-059 (done), T-017 (done), T-051 (done), T-031 (done)

## Objective

MVP goal 1. The simulation runs in WebAssembly on both peers; TypeScript only moves bytes (INV-STRUCTURE-005). Details: `work/t-059-mail.md`, `docs/tasks/done/T-059-local-vertical-slice.md`.

## Questions

## Attempt log

### Attempt 1: 2026-10-30, re-analyst (Sonnet)

- **Tried:** a two-peer rollback session in `packages/sim/src/net/` (`session.rs`: stamping for `n + D`, prediction by repeating the last input
  without edge actions, ring of `W = 8` states, reconcile-and-resimulate, confirmed ticks with FNV-1a hashes, checkpoint hash every 30 ticks, stall at a
  full window; `delay.rs`: the ADR 0010 controller; `message.rs`: the odinlite MessagePack envelope whose frames are `botzin-input-codec` `TickInputs`),
  the `botzin_net_*` C ABI in `ffi.rs`, and in `apps/game` `match/room.ts` (URL fragment), `net-link.ts` (Transport), `net-driver.ts`, the `pump` timer and
  network panel in the engine, `e2e/net.ts` and `--mode net`.
- **Oracle:** `pnpm --filter @botzin/game test:e2e:net` (`bun run e2e/run.ts --mode net`) -> `PASS game e2e`, twice (2026-10-30). Run 1: 750 hashes on each
  page equal at ticks 1..750, `maxDepth` 0 and 2, delay peaked at 2, shots by both bots seen by both pages, HUDs identical at tick 750, console and page errors
  empty on both pages. Run 2: 754 hashes equal, `maxDepth` 3 and 0.
  Also `cargo test -p botzin-sim` (native 91 incl. 15 net tests; wasm 91 via `pnpm --filter @botzin/sim test`), `pnpm --filter @botzin/game test:e2e --mode dev` still PASS, apps/game `bun test` 50 pass.
  Rust tests include a reference replay: the confirmed inputs of a peer, run straight through `tick_with`, hash exactly like the peers at every tick, over five link
  profiles (latency, jitter, reordering, 8% loss, a 700 ms late start).
- **Learned:** (1) the unreliable channel plus "repeat every unacknowledged input" made loss a non-issue in the tests; (2) the snapshot tail is written once per
  tick, so a rollback inside the same tick needed a `tail_stale` flag or the HUD kept old values; (3) events must come from confirmed ticks only, or a rolled-back
  shot is reported twice; (4) the shell must ask `botzin_net_ready` before sampling input, or a scripted trigger is consumed by a step that did not run, and that call is
  also how a stall reaches the delay controller; (5) the loop runs on a timer because the software WebGPU adapter draws about 4 frames per second; (6) with `?lag=60` the
  controller raised the delay to 2 within the match, as ADR 0010 predicts for a 120 ms round trip.
- **Limits:** two peers; no time sync; rollbacks in the e2e depend on timing, so the check `rollbacks > 0` summed over both pages is not guaranteed (it held in both runs); needs
  public Nostr relays (internet), so it is not in `pnpm test`.
- **Next:** orchestrator: review, move to `done/`, `progress.md`, glossary, handoff (see `docs/mail/T-066.md`).

### Review: 2026-10-30, orchestrator

- **Oracle:** PASS, re-run: `pnpm --filter @botzin/sim build` exit 0; `pnpm --filter @botzin/game test:e2e:net` →
  `PASS game e2e`: one URL, two pages, room secret only in the fragment, no TURN (`iceMode direct`, 0 TURN servers);
  both pages confirmed ticks 1..751 with equal state hashes (no desync); prediction and rollback ran (depth ≤ 4),
  adaptive delay rose to 2 under 60 ms lag. Needs the public Nostr relays. Limits: two peers, no time sync.

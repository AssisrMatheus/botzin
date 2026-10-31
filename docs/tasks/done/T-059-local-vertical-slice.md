# T-059: Local vertical slice — the Rust simulation drives the app

- **Goal:** G3
- **Agent:** re-analyst
- **Oracle:** in `apps/game` (dev, loading originals from `work/` only), an agent-browser test loads one match of `world_1` with two `Bot01Shape` bots in one browser (hot-seat, no network): the `packages/sim` tick runs in WebAssembly on the fixed tick; each frame the renderer reads the latest snapshot through `@botzin/snapshot` and interpolates between the last two (ADR 0006/0010); the converted bot glTF stands on the terrain at the snapshot positions; the React HUD shows the turn phase, clock and both bots' HP from the game bus; scripted inputs fire one `SingleCannon` shot and the HUD and snapshot show the turn advance per `packages/sim`'s rules; the console is empty and the backend is WebGPU; unit tests and `pnpm lint && pnpm typecheck && pnpm test` pass
- **Attempts:** 1/3
- **Depends on:** T-045, T-048, T-050, T-051, T-057 (all done)

## Objective

First playable slice on one machine. Projectile flight and damage come from whatever `packages/sim` implements today (stubs labelled by T-047's work are acceptable; the test asserts what the sim emits, not invented values). No network yet (T-060).

## Notes / evidence

T-057 follow-up: add a renderer-free terrain mesh factory to `packages/terrain-view` (for example `createTerrainMesh({ data, textureUrl })`) and use it in `apps/game`. TypeScript stays the shell (INV-STRUCTURE-005): no game rule in TS. Log through `@botzin/log` and `botzin-log`.

## Questions

## Attempt log

### Attempt 1: 2026-10-30, re-analyst (Sonnet)

- **Tried:**
  - `packages/sim`: `crate-type = ["cdylib", "rlib"]` and a C ABI in `src/ffi.rs` in the pattern of `packages/terrain/src/ffi.rs`
    (`botzin_sim_alloc/dealloc/create/error/step/snapshot/snapshot_ptr/snapshot_len/health_ptr/health_len/tick/tick_ms/free`, scalar
    arguments, no imports). `create` takes the content JSON, the `.ter` bytes and a setup JSON and builds `TerrainWorld::from_content`
    (T-048, placement from T-058's `maps.<id>.terrain`); `step` takes one MessagePack `TickInputs` through `botzin-input-codec` (length 0 is
    neutral); `snapshot(alpha)` writes layout v2 through `botzin-snapshot`, with the tail once per tick. `src/render.rs` projects `MatchState`
    (current and previous) into the `RenderSnapshot` (prev/curr poses, HUD, camera, events). Projectiles stay the `FixedFlight` stub
    (`STUB_FLIGHT_MS` 1500). `rust-gate build-wasm` makes `dist/botzin_sim.wasm` (890 KB, no imports); `package.json` has `build`, `turbo.json` the
    `build` task. No rule was changed.
  - `packages/terrain-view`: `createTerrainMesh` (`src/terrain-factory.ts`, renderer-free; `createTerrainView` now uses it) and the mesh
    diagonal now follows `Split45` (`((x ^ y) & 1) == 0`) so it matches the collision the sim uses.
  - `apps/game`: `src/match/` (fixed loop, interpolation, TickInputs encoder, input source, scripted fire, driver, sim loader, HUD projection),
    `src/renderer/match-engine.ts` (WebGPU scene: terrain mesh, converted `player.glb` bots cloned per bot, projectile sphere, labels, camera),
    `match-model.ts`, `dev-assets.ts`, `frame-diff.ts`, `webgpu.ts`; bus `match/update` and `MatchPanel` in the HUD; dev routes `/__dev/sim.wasm`,
    `/content.json`, `/bot01.glb`; `?match` (dev only), `?script=fire`, `?seed=`. `e2e/match.ts` plus a production-gate check in `e2e/run.ts`. Spec:
    `docs/specs/game/shell.md`, "Simulation loop".
- **Oracle:** PASS. `pnpm --filter @botzin/game test:e2e` -> `PASS game e2e` (preview and dev; the T-057 checks still pass), including in dev:
  WebGPU backend; HUD at tick 0 equals the snapshot (phase `pending`, clock `-`, both HP `100/100`, two `SingleCannon` bots); the glTF bots are drawn at
  the snapshot positions (scene position equals the snapshot's to 1e-3; 2724 pixels change around each bot when the bots are hidden; ray down to the
  terrain mesh gives a gap of 1.0000 = the spawn lift); 16 ms is alpha 0.5 and no tick, 26 ms more is tick 1 with alpha 0.3125; one scripted shot goes
  `pending` -> `starting` (4000 ms) -> `active` (6016 ms, clock 14 984 ms, HUD `15.0`) -> `releasing` (6368 ms, charge 0.096, image `power`) -> `flying`
  (7392 ms, one projectile entity, ammo 4, event `shotFired`) -> `ending` (10 912 ms) -> `starting` of turn 2 for the other client (12 896 ms), HP unchanged;
  real time ran 116 ticks from 3716 ms fed with 19 distinct alphas; console and page errors empty; the preview build ignores `?match`
  (`dist` has no `__dev`, `bot01`, `world_1` or `botzin_sim` string). Unit tests: `cargo test -p botzin-sim` 76 native and 76 on wasm32 (6 new in
  `src/tests/ffi.rs`: exact phase milliseconds through the session, one scripted shot, prev/curr/alpha and the skipped tail, identical bytes for
  identical inputs, every failure code, the raw C ABI), `bun test` in `apps/game` 39 pass, `packages/terrain-view` 7 pass; `turbo run lint typecheck test
--continue` 90/90 (without `@botzin/asset-pack`, whose clippy errors in `tooling/asset-pack` belong to a running worker); T-014's
  `terrain-view test:e2e` still `PASS`.
- **Learned:** (1) Snapshot v2 has no per-bot damage, so HP comes from a side export (`botzin_sim_health_*`); mail in `docs/mail/T-058.md`. (2) Seed `[1, 2]` puts
  a bot on a static platform (sim z 69.3, terrain at 0): the mission's statics are neither drawn nor collided, so the default seed is `[2, 3]` (a scan of
  seeds 0..39 shows almost all land on terrain). (3) The old terrain mesh used one diagonal everywhere; the engine alternates it. (4) A debug `advance`
  that drew on every call queued thousands of renders and the GPU device was lost under load; the animation loop draws now. (5) The host was at load 34
  from other workers: the match renders about 4 frames per second there, so the engine caps a frame at 250 ms and the test compares ticks with the
  time fed, not with the wall clock. (6) Astro `dev` and `preview` daemonise unless `--ignore-lock` (already known).
- **Stubs left:** projectile flight and damage (`FixedFlight`, no damage, HP always full: T-037, T-047), charge curve (`HYPOTHESIS`, T-037), bot movement and aim
  (T-049), `maxTrajectory` (0), statics, image-state animation of the model.
- **Next:** orchestrator: review, move to `done/`, `progress.md`, glossary and the follow-ups listed in `docs/mail/orchestrator.md`. Open it with
  `pnpm --filter @botzin/sim build && pnpm --filter @botzin/game dev` and `http://localhost:4321/?match` (add `&script=fire` for the scripted shot, space
  bar fires otherwise).

### Review: 2026-10-30, orchestrator

- **Oracle:** PASS, re-run: `pnpm --filter @botzin/sim build` exit 0; `pnpm --filter @botzin/game test:e2e` → `PASS game e2e`
  (match checks: WebGPU, HUD = snapshot, bots on terrain, interpolation alpha, scripted shot drives the turn phases);
  `apps/game` `bun test` 39 pass; `botzin-sim` 76 tests pass. Stubs still in place (flight, damage, movement, statics).
  Follow-ups: T-063 (snapshot v3 health), T-064 (statics drawn and collided), T-065 (image states → animations),
  T-066 (two browsers over the transport).

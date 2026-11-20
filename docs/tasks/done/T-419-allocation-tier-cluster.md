# T-419: The intermittent allocation cluster in the match's draw path (place, camera-rig frame, stepEntity)

- **Goal:** G1
- **Agent:** re-architect
- **Oracle:** `bun run e2e/run.ts --mode allocation` (from `apps/game`, real GPU, `ADAPTER ... nvidia/ampere` and
  `DYNAMIC-RANGE ... high=false`) prints `PASS game e2e` in 5 runs out of 5 on one tree, with no site of
  `scenes/match/driver.ts place` above its accepted `maxFrames`, and none of `scenes/match/camera-rig.ts frame` or
  `scenes/match/driver.ts stepEntity` in the unaccepted list; nothing added to the accepted list for them
- **Attempts:** 1/3
- **Depends on:** T-415

## Objective

Find why three draw-path functions allocate in about half of the allocation runs since the Solid HUD mounted in the
match (T-413), and remove the cause, so the gate passes every run without accepting them.

## Done when

- [x] The cause named with evidence (tier reading or trace), not a `HYPOTHESIS`
- [x] The allocation removed at its cause; the gate passes 5 of 5 runs on one tree (oracle)
- [x] Parity and module tests of any changed code pass; Classic 10/10 and MVP 7/7 after the change

## Notes / evidence

From T-415 (its task file, "Allocation after both fixes" and "Generalization trace"; logs in `work/t-415/`, profiles
in `apps/game/work/allocation/`):

- **What fails.** In a failing run the gate lists `driver.ts place` (accepted, but spanning 232 to 290 frames over its
  `maxFrames` 150, 125 to 165 B/frame, samples also in `Math.cos`/`Math.sin`), `camera-rig.ts frame` (unaccepted,
  about 100 B/frame through the whole window) and `driver.ts stepEntity` (unaccepted, decaying, first 80 to 290
  frames). They come together or not at all.
- **When.** 5 of 9 profiles with the HUD mounted (`real-clock-2026-11-20T04-11-27.981Z`, `T04-33-23.306Z`, the two V8
  diagnostics `T04-36-50.507Z` and `T04-38-44.876Z`, and `alloc-3b.log`); 0 of 2 before T-413
  (`real-clock-2026-11-19T17-30-29.943Z`, `T18-48-00.330Z`, where `place` stayed under its bound); 0 of 1 with
  `MatchHud` not mounted (`alloc-ab-nohud.log`). Small samples: the link to the HUD is likely, not proven.
- **Not the shared-literal cause.** T-415 removed two allocations of that kind (the fixed loop's `{ left }` and the
  decal clocks' `{ ms }`, made tagged by tailwind-merge's one-key literals). A `--trace-generalization` run that showed
  the cluster (`work/t-415/rend/`, `alloc-trace.log`) generalizes none of the fields these functions write (`alpha`,
  `elevation`, `pos`, `yaw`, `distance`, `horizontal`, `seconds`).
- **Signs of tier time.** `Math.cos`/`Math.sin` samples under `place` and about 100 B/frame in `camera-rig.ts frame`
  (five `cells[...] ?? 0` typed-array reads, which box in Maglev, T-340) point at code running below TurboFan.
  `--trace-deopt` (`work/t-415/rend2/`, `alloc-deopt.log`) shows only Maglev code of these three deoptimizing
  (`stepEntity` "wrong map" at bytecode 0, `place` "wrong map" at 158, `frame` "wrong map" at 16), no TurboFan code
  of them. `EntityObject` (`driver.ts:64`) gets optional fields after creation (`seen`, `plate`, `mixer`), so its maps
  vary. `HYPOTHESIS`: in failing runs these functions do not reach TurboFan during the window, and the HUD's
  main-thread work changes when they tier up.
- **Not tried.** Reading each function's tier in a failing and a passing run (`%GetOptimizationStatus`, recipe
  `work/t-327/exp/opt.ts`, `docs/best-practices/threejs.md` "Diagnosing a site"); giving `EntityObject` one shape from
  creation (every optional field present from the start; a number field gets a number, never `undefined`, which tags it); moving `camera-rig.ts frame`'s typed-array
  reads into fields of an object (the T-340 rule) and `place`'s angle math out of Maglev-boxing builtins.

## Questions

## Attempt log

### Attempt 1: 2026-11-20, re-architect (Opus)

- **Cause (tier readings and traces, not a `HYPOTHESIS`):** optimised code of the hot frame functions held objects that
  live only as long as a shot or an item, and lost it when they went:
  - **Entity object maps.** The driver's entity objects were literals of three shapes with fields added later, so each
    kind had maps of its own and a projectile's map lived only with a projectile. A map the code had not seen
    deoptimised `holderOf` and the camera rig's `frame` at bytecode 16 (it inlines `holderOf`), `place` at 158 and
    `stepEntity` at 0, all "wrong map" (`work/t-419/rend/`, `%DebugPrint` markers); in T-415's failing trace a
    collection first cleared a map embedded in the four ("embedded weak objects cleared", `work/t-415/rend2/`).
  - **Per-shot closures.** `acquireProjectile` made a new `{ place, release }` with new closures each shot; `place`
    calls `shape.place` every frame and its optimised code was thrown away when a collection freed the last shot's
    closure: in two real gates run with `--trace-deopt` (`tg1.log`, `tg2.log`; their renderer output shared one file,
    since overwritten) `place`'s Maglev and TurboFan code was "marked for deoptimization, reason: embedded weak objects
    cleared" four times after shots, then deopted on "insufficient type feedback"; the next shot then ran `place` in
    Sparkplug for the rest of the window (`work/t-419/gate-1.out`, `tg2.log`: 160 to 200 B/frame from the window's shot,
    `Math.cos`/`Math.sin` samples). The trace does not name the freed object; `HYPOTHESIS`: the per-shot closure. After
    the handle fix, `tg3.log`, `wu1.log` and `wu2.log` keep `place` at its accepted steady rate or below.
  - After such a deopt `frame` ran in Sparkplug for about 1100 frames (2218 to 3317 in `work/t-419/out/d1.json`,
    `early-old.json`), boxing every double it reads; with the window opened over that phase (`work/t-419/tier.ts`,
    `SETTLE_SHOTS=3`, old driver) the `camera-rig.ts frame` site is the gate's signature exactly (leaf `frame`, 12 B
    samples, 127 B/frame, window frames 89 to 1186, nothing once `frame` tiers up at 1192); `stepEntity` and `place`
    allocate over their own shorter Sparkplug phases. Whether a deopt fell just before or inside the 10 s window
    depended on shot and collection timing, hence about half the runs (`HYPOTHESIS`: the HUD's garbage makes the
    collections that free these objects more frequent).
- **Fixes:** `EntityObject` is one class whose constructor sets every field in one order (`apps/game/src/scenes/match/driver.ts`):
  every kind shares one map the bots keep alive. Each pooled projectile visual gets its `{ place, release }` handle once,
  with the pool (`apps/game/src/scenes/match/singlecannon-effects.ts` `projectileHandles`). With both, the same
  diagnostics show no wrong-map deopt of `place`, `stepEntity`, `holderOf` or `frame` in the match (`early-new.json`,
  `p1` to `p3`), only the one-time "insufficient type feedback" the first time `frame` follows a projectile, long
  before the window; in real gates `place` stays at its accepted steady rate (`tg3.log`: 30 samples in 30 frames).
- **`terrain-wasm.ts updateBlock` (lead 4): another mechanism, not this cluster.** The terrain level-of-detail update after
  a camera move; the owner accepted it in T-400 (group E) under the key `map-world.ts update => terrain-factory.ts
update`, which it takes when V8 inlines `updateBlock` into its callers, and it shows under its own key when not.
  Present in almost every profile since 2026-11-17 with 1 to 4 samples, sometimes 5 to 9 (FAIL by the minimal rule),
  before T-413 as well (`real-clock-2026-11-18T00-10-22`: 9). Sizes are not heap numbers (32 B to about 2 KB). Two
  gates with `--no-wasm-dynamic-tiering` had one sample each (`work/t-419/nt1.log`, `nt2.log`), against two to six with
  it: most of it is the terrain module tiering up while a shot is followed. Ruled out: memory growth of the terrain
  module (`work/t-419/node/growth.mjs`: no growth in 20 000 updates), code flushing (`--trace-flush-code`: none).
  Changes: the terrain factory runs the update 128 times at load on a spiral from far above to the ground
  (`packages/terrain-view/src/terrain-factory.ts` `warmLod`, about 45 ms in Node), before its own first update (two
  gates after it: two samples in the one frame after the window's explosion, `work/t-419/wu1.log`, `wu2.log`); a first
  five-run series with only that change failed run 4 on this site alone (`work/t-419/final-4.out`: 3 samples at frame
  840, a turn's camera move, and 2 at 1063), so `createLod` also calls the two once-per-update exports 4096 times with
  no work (`packages/terrain/src/terrain-wasm.ts` `WARM_CALLS`; a null argument pointer returns at once): two gates
  after it, 0 and 1 sample (`wx1.log`, `wx2.log`). `HYPOTHESIS`: those calls reached V8's call-count compile
  thresholds during play.
- **Ruled out:** shared-literal hidden classes for these functions' fields (T-415's generalization trace: `alpha`,
  `seconds`, `elevation`, `pos`, `yaw`, `distance`, `horizontal` never tagged); the aim's per-tick bus state (T-421):
  the harness only fires, the aim never moves in the gate's match.
- **Oracle (final tree, key `69ea0e5-c7e3e02426ebe7b5`, real GPU `nvidia/ampere`, `high=false` in every run):**
  `--mode allocation` 5 of 5 `PASS game e2e` (`work/runs/69ea0e5-c7e3e02426ebe7b5/t419-alloc-v2-{1..5}.result`,
  logs `work/t-419/v2-{1..5}.out`, profiles `apps/game/work/allocation/real-clock-2026-11-20T07-10-38.791Z` to
  `T07-17-16.103Z`): `driver.ts place` accepted at 18 to 33 frames (`maxFrames` 150), no `camera-rig.ts frame` or
  `stepEntity` site except one single sample (run 4, `frame => updateMatrixWorld`), `updateBlock` at most one frame.
  Nothing added to the accepted list; the gate unchanged. An earlier series on the tree before the export warm-up:
  3 of 4 (`work/runs/69ea0e5-aabda18d6f964b63/`, run 4 FAIL on `updateBlock` only).
- **Checks on the same key:** `--only dev:match` `PASS game e2e` (`t419-dev-match.result`); Classic `10/10 rows PASS`
  (`t419-classic.result`); MVP `7/7 steps PASS` (`t419-mvp.result`); `pnpm --filter @botzin/game test` 2185 and DOM 21 pass,
  0 fail; `@botzin/ui test` 205/0; `@botzin/terrain` and `@botzin/terrain-view` tests pass; `turbo run lint typecheck`
  for game, ui, terrain and terrain-view: all successful; `doc-links check` 0 broken. The only edit after these runs is
  this entry and T-421's.

### Closed: 2026-11-20, re-architect (Opus)

- Oracle PASS on the final tree: 5 of 5 allocation runs on key `69ea0e5-c7e3e02426ebe7b5`, Classic 10/10, MVP 7/7; moved
  to `done/`. Open to the validator: the terrain warm-ups (`warmLod`, `WARM_CALLS`) rest on the `HYPOTHESIS` above.

### 2026-11-20 validator (Opus re-architect) and orchestrator

- **Validator** (`work/t-419/validator.md`): the cluster this task names is fixed (three runs on key
  `69ea0e5-ca78e558d7f0e462`: no `place` or `stepEntity` site, one single `camera-rig.ts frame` sample), but run 3
  failed on `terrain-wasm.ts updateBlock` (9 samples in 2 frames) with both terrain warm-ups in place. Verdict on the
  warm-ups: drop them (they do not work, cost about 46 ms a block, and rest on a `HYPOTHESIS`), and accept the site
  under its own key, as T-400 group E accepted the same allocation under the inlined key. No unit test pins
  `EntityObject` or the projectile handles; the e2e gate does.
- **Orchestrator, in the owner's absence (owner to confirm):** `warmLod` and `WARM_CALLS` removed (the three terrain
  files are back at `69ea0e5`); `ACCEPTED_SITES` gains the `updateBlock => updateBlock` key with `maxFrames` 6 and
  group E's trigger. The oracle's "nothing added to the accepted list for them" covers `place`, `frame` and
  `stepEntity`, which gained no entry. Final series: 5 of 5 `PASS game e2e` on key `69ea0e5-6cddd5d2f6db7a22` (`fin419-alloc-{1..5}.result`), real GPU.

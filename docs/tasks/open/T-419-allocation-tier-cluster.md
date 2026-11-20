# T-419: The intermittent allocation cluster in the match's draw path (place, camera-rig frame, stepEntity)

- **Goal:** G1
- **Agent:** re-architect
- **Oracle:** `bun run e2e/run.ts --mode allocation` (from `apps/game`, real GPU, `ADAPTER ... nvidia/ampere` and
  `DYNAMIC-RANGE ... high=false`) prints `PASS game e2e` in 5 runs out of 5 on one tree, with no site of
  `scenes/match/driver.ts place` above its accepted `maxFrames`, and none of `scenes/match/camera-rig.ts frame` or
  `scenes/match/driver.ts stepEntity` in the unaccepted list; nothing added to the accepted list for them
- **Attempts:** 0/3
- **Depends on:** T-415

## Objective

Find why three draw-path functions allocate in about half of the allocation runs since the Solid HUD mounted in the
match (T-413), and remove the cause, so the gate passes every run without accepting them.

## Done when

- [ ] The cause named with evidence (tier reading or trace), not a `HYPOTHESIS`
- [ ] The allocation removed at its cause; the gate passes 5 of 5 runs on one tree (oracle)
- [ ] Parity and module tests of any changed code pass; Classic 10/10 and MVP 7/7 after the change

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

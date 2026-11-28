# T-505: Warm the teleport gun's fade and the wall gun's wall

- **Goal:** G1
- **Agent:** main loop
- **Oracle:** `cd apps/game && T503_ITEMS=SingleCannon,TeleportGun,WallPistol bun e2e/warm-up-measurement.ts stage` on the
  real GPU prints `PASS t503 stage new_pipelines=0` with `teleports>=1 faded=true walls>=1`; the warm-up unit tests pass
- **Attempts:** 1/3
- **Depends on:** T-503

## Objective

Owner report (2026-11-28): the first teleport-gun effect still stutters, and so does the wall gun. The warm-up stage
covers both, so nothing compiles the first time either is used.

## Done when

- [x] The stage has a half-faded copy of every bot and one `teleportEffect` (`warm-up-stage.test.ts`).
- [x] The stage places the deployed shape of every roster weapon that has one (`warm-up-stage.test.ts`).
- [x] The oracle above passes with full coverage. On `main` without the change, the same run shows the late pipelines.

## Notes / evidence

- Without the change, a TeleportGun run gave 4 late pipelines, all `projected-shadow-view.ts` `renderBitmap`
  (`MeshBasicNodeMaterial_30`, blended, cull back, front faces ccw and cw). three.js copies the faded material's
  `transparent` onto the shadow override material, so a fading bot's shadow needs blended pipelines.
- Engineering weapons override `onExplode` with an empty callback (`packages/sim/src/engineering.rs:150`), so a WallPistol
  shot places an `EnergyWall` (`script:base/server/weapons/wallpistol.cs:85-88`, `deployedShape`) and never explodes.

## Questions

## Attempt log

- **main loop, claude-opus-5-5 (attempt 1, 2026-11-28):** Staged a half-faded copy of every bot, one `teleportEffect`,
  and the deployed shape of each roster weapon (`warm-up-stage.ts`, roster `deployed` from `deployedShapeUrls` in
  `scene.ts`). Generalised the oracle's roster (`T503_ITEMS`) and made engineering weapons require a teleport, a faded bot
  and a wall instead of an explosion. Real GPU, roster SingleCannon, TeleportGun, WallPistol: on `main` (`daa31170`)
  `FAIL t503 stage new_pipelines=4` (all `projected-shadow-view.ts` shadow bitmaps of the faded bot); with the change
  `PASS t503 stage new_pipelines=0 recreations=15 ... teleports=1 faded=true walls=1`. The wall added no pipeline on
  `main` either: its first-use cost there is the lazy model load and upload, which the stage now does under the loading
  overlay. Unit tests: warm-up-stage, warm-up and scene.compose give 87 pass, 0 fail.

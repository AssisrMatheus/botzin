# T-096: Dev camera seam to match the original's reference views

- **Goal:** G1
- **Agent:** re-analyst
- **Oracle:** PASS when (1) in dev mode (`?debug`), `?camera=<x,y,z>;<tx,ty,tz>;<fovDeg>` in Torque world coordinates
  (or the rotation form the reference READMEs record) places the match camera exactly there and freezes it, and the
  production build ignores it (bundle/test check); (2) a unit test checks the Torque→three.js conversion against the
  T-087 camera (`work/t-087/camera.md`); (3) agent-browser captures of the port at each reference camera in
  `work/t-087/original/README.md`, `work/t-089/original/README.md` and `work/t-093/original/README.md` are saved beside
  the originals at the same resolution (1024×768); (4) `pnpm --filter @botzin/game test` and `test:e2e` pass.
- **Attempts:** 1/3
- **Depends on:** T-091 (done).

## Objective

The visual reviews of T-087, T-089 and T-093 need the port at the original's recorded cameras; the port has no way to
set an arbitrary camera.

## Done when

- [x] `?camera=` seam in dev only; conversion test
- [x] Port captures at the three reference cameras saved

## Notes / evidence

Reference captures and camera reads: `work/t-087/original/`, `work/t-089/original/`, `work/t-093/original/`.

## Questions

## Attempt log

### Attempt 1: 2026-10-30, re-analyst (Sonnet)

- **Tried:** `renderer/dev-camera.ts` (parser, Torque `(x, y, z)` to scene `(x, z, -y)`, horizontal-to-vertical FOV at the live
  aspect, `applyDevCamera`); `match-engine.ts` reads `?camera=` only when `import.meta.env.DEV && ?debug`, `frameCamera`
  returns early while a dev camera is set, seam methods `match.camera(text|null)` and `match.cameraState()`; `e2e/camera.ts`
  wired into `e2e/run.ts` (dev pass and preview pass). Format: `x,y,z;tx,ty,tz;fov` with `h` (Torque horizontal) or `v`/bare
  (vertical) suffix. The references use `90h`.
- **Oracle:** `pnpm --filter @botzin/game test` -> 127 pass, 0 fail (`dev-camera.test.ts`: 6 tests, conversion against
  `work/t-087/camera.md`); `pnpm --filter @botzin/game test:e2e` -> `PASS game e2e` (74 ok lines, 7 of them `camera:`).
- **Output:** placed Torque position equals the reference to 1e-3, forward to 1e-4, vertical FOV 73.7398 at 1024x768, unchanged after
  `advance(1280 ms)`; `camera(null)` releases; bad text refused. Preview build: `window.botzin.match` undefined and
  `grep botzin-dev-camera-seam apps/game/dist` finds nothing (6 files).
- **Captures:** `work/t-087/original/port-ref.png`, `work/t-089/original/port-ref.png`, `work/t-093/original/port-ref.png`
  (1024x768, HUD overlay included). Viewed beside `sky-water.png` and `sun-bot.png`: terrain slope, river, props and horizon sit
  in the same screen places. That supports the READMEs' inverted-matrix and horizontal-FOV hypotheses visually; no binary check.
- **Surprises:** the port's bots stand elsewhere than the original's player, so only the static scene is comparable.
  `e2e/run.ts` needed a 15-line edit to call the new spec (outside the listed paths, no way to run the spec otherwise).
  Stray agent-browser daemons and an Xvfb :77 older than 40 min were on the host; none were started by this attempt.
- **Next:** orchestrator may close the task and hand the captures to the T-087/T-089/T-093 reviewers.

## Closed (2026-10-30, orchestrator)

PASS on re-run: `pnpm --filter @botzin/game test` 127 pass (6 conversion tests). Worker's `test:e2e` PASS with 7
`camera:` lines; production preview has no seam. Captures `work/t-0{87,89,93}/original/port-ref.png`. The worker's
edit to `apps/game/e2e/run.ts` (wiring the new spec) is accepted.

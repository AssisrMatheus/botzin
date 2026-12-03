# Allocation gate: built server versus dev server (T-333 oracle item 4)

Owner question, 2026-11-16: "maybe use production/built server vs dev server? Does it make it slower". Measured, real GPU
(`nvidia/ampere`), same map (default), same settle (6 s and 3000 frames).

|                   | Dev server (`--mode allocation`)                                                       | Built debug bundle (`--mode allocation --server debug`)                                                                                                                                                                                                                                                       |
| ----------------- | -------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Record            | `work/runs/0b22109-a0c1852322f388d9/t333-gate-dev.result`                              | `work/runs/0b22109-f465479480f6f4dc/t333-gate-built.result`                                                                                                                                                                                                                                                   |
| Build time        | none                                                                                   | 0.8 s (`build:debug` phase, `work/t-333/built.out`)                                                                                                                                                                                                                                                           |
| Server start      | 1.0 s                                                                                  | about 0 s (static `Bun.serve` over `dist-debug/`)                                                                                                                                                                                                                                                             |
| Total run         | 53 s                                                                                   | 152 s (the real-clock window was lengthened twice, and the manual settle took 40 s because the page drew about 60 fps)                                                                                                                                                                                        |
| Does a match load | yes                                                                                    | **no**: `?match` is read only behind `import.meta.env.DEV` (`apps/game/src/shell/Game.tsx:83,115`), a build folds it to false ([release asset staging](../specs/release/versions.md#static-release-staging): original and converted files are served by the dev server only). The page is the flat demo scene |
| Site attribution  | `src/...` port paths (the dev server serves modules as files)                          | none: the profile's frames are `/_astro/Game.*.js`, `engine.*.js` (generated positions), so 0 port sites; V8's heap profile does not apply source maps, and the default build writes none (`dist-debug/_astro` holds 0 `.map` files)                                                                          |
| Site list         | 285 non-engine port sites real clock (224 RECURRING, 41 SINGLE, 20 ONE-OFF), 41 manual | 0                                                                                                                                                                                                                                                                                                             |

Findings.

- A built server is not slower to start (build 0.8 s), but it cannot run the gate on a match, because the match code and
  its data are dev-only by invariant. The 152 s was a demo scene stalling the settle, not a speed property of builds.
- The per-site check alone printed `ok` with 0 sites on the build, a false PASS. The shot witness (the HUD's shot events
  while the harness presses the trigger) closes it: a build has no match, so the real-clock window holds no shot, is
  lengthened twice, and ends `INVALID` (summary `allocation summary: INVALID`, exit code 3), never PASS. The first run above
  (record `t333-gate-built`) predates the witness and was rejected by the old `advance`-site check; the
  re-check with the final code is `t333-v4-built` (below).
- Making a build usable would need a match build that serves the original data (an invariant change, owner only) and a
  source-map step in `allocation-profile.ts` (CDP heap profiles carry generated line and column). Dev-only wrappers
  (`jsxDEV`, Vite) were not compared for that reason.

Recommendation: keep the dev server as the gate's default. `--server debug` stays runnable (the demo scene, for the
levers and bundle questions), and the gate ends it INVALID on a match (no shot in the window).

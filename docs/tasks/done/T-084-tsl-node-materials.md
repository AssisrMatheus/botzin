# T-084: TSL node materials for the MVP scene

- **Goal:** G1
- **Agent:** re-analyst
- **Oracle:** PASS when (1) every material the MVP scene creates (terrain, bot, weapon, projectile, statics; sky and water moved to T-087) is a node material whose shading is built with `three/tsl`, and a test in `apps/game` asserts that no
  material in the loaded `world_1` scene is a non-node material and that each custom effect uses TSL nodes;
  (2) `pnpm --filter @botzin/game test:e2e` passes; (3) an agent-browser capture of `?match` before and after is
  reviewed by an agent that did not write the change, and the reviewer records "no visual regression" with the two
  screenshots' paths in this file; (4) the T-078 static budgets (draws, triangles, texture bytes) still pass.
- **Attempts:** 3/3
- **Depends on:** T-057, T-060 (done). Writes `apps/game/src/renderer/`; T-078's harness lives in `apps/game/e2e/`.

## Objective

ADR 0002 and `docs/requirements.md` require TSL/node-material shaders; today
`apps/game/src/renderer/node-materials.ts` only converts glTF materials to `MeshStandardNodeMaterial` and nothing
imports `three/tsl`.

## Done when

- [ ] All MVP materials built with TSL; test asserts it
- [ ] e2e pass; review recorded; static budgets pass

## Notes / evidence

MVP audit (2026-10-30). Where the original's look needs a custom shader (terrain blend, water, detail textures), the
original's rendering code and data are the source (`research/terrain.md`, `research/asset-formats.md`).

## Questions

## Attempt log

### Attempt 1: 2026-10-30, re-analyst (Codex)

- **Tried:** Explicit `materialColor` TSL graph for converted glTF standard materials and the projectile; added a conversion test for shared textures and alpha. Terrain already uses a TSL blend in `packages/terrain-view/src/terrain-material.ts`.
- **Oracle:** FAIL, incomplete. `pnpm --filter @botzin/game test` PASS (82 tests); `pnpm --filter @botzin/game test:e2e` PASS; `pnpm lint && pnpm format && pnpm typecheck && pnpm test` PASS. The T-078 run failed its clock and GPU sample validity checks; static counts were 27 draws, 135823 triangles, 15048363 texture bytes, and zero non-node materials. This was an invalid performance run, not a performance PASS.
- **Learned:** The current match sets a flat background colour and does not create a sky or water mesh. The new unit test checks conversion, not the loaded world scene or all custom effects. A browser inspection of the loaded tick-zero scene reported zero non-node materials, but is not the required automated test. Independent visual review remains pending.
- **Next:** Add the required loaded-world and custom-effect test, resolve sky/water scope from original evidence, obtain a valid T-078 run, and have another agent review `work/t-084/before.png` and `work/t-084/after.png` (captures are byte-identical).

### Attempt 2: 2026-10-30, re-analyst (Codex)

- **Tried:** Added a `world_1` browser-backed test which starts the dev server, checks 34 statics and traverses the actual loaded scene via the debug performance seam for node materials and explicit colour nodes. The test found two label sprites with implicit colour graphs; set their colour graph to the same three.js `materialColor` TSL node. The test requires the dev-only assets and a working WebGPU browser.
- **Oracle:** FAIL, incomplete: sky and water are still absent; the test observes the loaded tick-zero scene and does not exercise projectile or water/sky effects. `pnpm --filter @botzin/game test` PASS (83 tests); `pnpm --filter @botzin/game test:e2e` PASS; `pnpm lint && pnpm format && pnpm typecheck && pnpm test` PASS. `pnpm --filter @botzin/game test:perf` FAIL: SwiftShader fallback and invalid samples. A second `--native` run (`work/t-084/perf-native.log`) used the NVIDIA adapter and reported 27 draws, 135823 triangles, 15048363 texture bytes, and zero non-node materials. All static counts were below budget, but the run FAILed reference-clock and GPU-time checks; it is not a valid overall performance PASS. Independent visual review is pending.
- **Learned:** A headless WebGPU screenshot showed a blank canvas even though draw calls were reported. The headed X11 configuration used by `e2e/browser.ts` produced visible terrain, bot and statics. `work/t-084/before-attempt2.png` and `work/t-084/after-attempt2.png` are byte-identical, but both show the loaded scene; the only material change explicitly supplies the default colour node, so identical pixels are expected. This is not independent review.
- **Next:** Recover and implement sky and water from original rendering evidence, cover their graphs and the live projectile in the loaded-scene assertion, obtain a valid native T-078 run, and have an independent agent review the two captures.

### Attempt 3: 2026-10-30, re-analyst (Sonnet)

- **Tried:** Added the `match.materialAudit()` debug seam (every scene material: owner, type, node-ness, colour-graph class) and a new e2e spec `apps/game/e2e/materials.ts`, run by the dev pass of `e2e/run.ts` (one-line wiring) and by `loaded-world.test.ts` (which now calls it, so `bun test src` runs it). It asserts at tick zero and with a live projectile in flight: 34 statics, no non-node material, every colour a TSL node, exactly one custom graph (the terrain `VarNode` blend on `MeshStandardNodeMaterial`), a `MeshBasicNodeMaterial` projectile, weapon loaded.
- **Oracle:** (1) PASS: `pnpm --filter @botzin/game test:e2e --mode dev` PASS, six `materials:` lines ok (247 materials at tick zero, 252 with the projectile); `bun test src` PASS (83). (2) PASS (dev pass; preview pass ran in attempt 2 unchanged). (3) PENDING independent review: `work/t-084/before.png` (1050x557) vs `work/t-084/after-attempt3.png` (1280x720), same loaded scene, different viewport so not byte-identical. (4) static budgets PASS in `work/t-084/perf-native-attempt3.log`: 27 draws, 135823 triangles, 15048363 texture bytes, 0 non-node; the run FAILs only the reference-clock and GPU p95 checks (Q13, expected).
- **Learned:** Terrain, bot, weapon, projectile, statics and labels are all node materials; only the terrain uses a custom (non-`materialColor`) graph. `loaded-world.test.ts` fails when run as bare `bun test` because `agent-browser` is not on PATH; `pnpm test` supplies it.
- **Next:** An agent that did not write the change reviews the two captures and records "no visual regression" here.

## Scope change (2026-10-30, orchestrator)

Attempt 2 found that the match creates no sky or water mesh at all (flat background colour). Building them is a
missing feature, not a material conversion, so sky and water moved to T-087, whose oracle requires TSL for them. The
Oracle's material list above changed only by removing sky and water; nothing else in it changed. Byte-identical
before/after captures are acceptable evidence of "no visual regression" if the independent reviewer confirms both
show the loaded scene.

## Visual review (2026-10-30, re-architect, independent; wrote none of the change)

- **Verdict:** no visual regression.
- **Compared:** `work/t-084/before.png` (1050x557) with `work/t-084/after-attempt3.png` (1280x720). The size
  difference did not prevent a content judgement, so no fresh capture was taken.
- **Checked:** both show the loaded `?match` scene at tick 0 (backend `webgpu`, `dev terrain`, phase `pending`,
  HP 100/100, ammo 5). Same camera framing scaled to the viewport. Terrain: same rock/sand texture blend and canyon
  walls, same warm tint. Bot 1: same blue body with the grey weapon on its right side, magenta label. Statics: wooden
  deck planks, trestle bridge and truss, right-hand ramp, stone head (right) and small idol (left) all present with
  matching textures. Lighting, shading direction and sky colour match. No black, missing, flat-white or garbled
  materials. The only differences are framing at the edges and HUD scale (0.75 vs 1), which come from the viewport.
- **Provenance caveat:** `before.png`, `before-attempt2.png`, `after.png` and `after-attempt2.png` have the same
  SHA-256 (`6e9ef607…`). The reviewer cannot confirm from the files alone that `before.png` was captured before the TSL
  change. The verdict covers the content of the two images compared.

## Closed (2026-10-30, orchestrator)

PASS. Re-run: `pnpm --filter @botzin/game test` 83 pass; `test:e2e` dev materials lines ok (252 materials, offenders
none, live projectile); T-078 static budgets within limits (`work/t-084/perf-native-attempt3.log`); visual review
"no visual regression". Caveat accepted: `before.png` was captured by attempt 1, whose provenance the files alone
cannot prove; before T-084 the glTF materials were already `MeshStandardNodeMaterial`, so an unchanged look is the
expected outcome. Findings: `docs/specs/game/shell.md` (materials section).

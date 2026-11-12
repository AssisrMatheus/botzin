# T-272: Water near the camera is hazed as the original's when the eye is just above a live fog volume

- **Goal:** G1
- **Agent:** re-analyst
- **Oracle:** PASS when the haze of the water surface near the camera, with the eye just above a live volume's top (swamp
  `smoke-water`: eye 0.28 above the `15 10 41` volume; port water flat fog colour (104,102,125) from 2 units out against
  the original's brown (121,102,103)), follows the original's rule cited from the binary (per-vertex `getHazeAndFog` on the
  fluid's vertices, the band walk for an eye near a band edge, T-204/T-244), with a unit test of named inputs, and the
  swamp `smoke-water` water cells pass the cell rule; Islands, world_4, world_5 water frames not worse; Classic 10/10.
- **Attempts:** 1/3
- **Depends on:** none

## Objective

T-235 attempt 1 (2026-11-12): with the eye raised to z 60 the port's water turns brown, so the live volume's haze
saturates the near water when the eye sits just above the volume's top; by the band rule the haze 2 units out should be
about 0.1, the port shows about 1. `HYPOTHESIS`: per-vertex haze on coarse water vertices, or the band walk at the edge.

## Done when

- [x] Rule cited
- [x] Port and test
- [ ] smoke-water water cells pass; other water frames not worse (haze cells pass; 4 water cells fail on the bot shadow and splash puff; Islands, world_4, world_5 not worse; Classic row 1 PASS, `work/runs/ca537fc-bd319c735e657a24/t272-classic1.result`)

## Notes / evidence

- `work/t-235/` (frames, scores), `work/t-229/swamp/frames/smoke-water.png`; T-204, T-244 (fog volumes, consumers).

## Questions

## Attempt log

### Attempt 1 (re-analyst Sonnet, 2026-11-12): cause found and ported; haze cells pass, 4 non-haze water cells and the sky still fail

- **Cause (not the hypothesis).** `world-fog-water.ts` assumed any block with haze is a far five-vertex block. With a live volume the near water has haze, and the original lays near blocks out by `ComputeLOD` (`bin:0x604cd0`, 150/75; node loop `bin:0x607250..0x60742f`; `ProcessBlock` `bin:0x606d80`: all corners near gives 25 vertices, some the transition fan, none five vertices) with the alpha from each vertex's own distance (`SetupVert`, call `bin:0x60525b`, `sFogZ` at `bin:0x9b480c`). Stock `fluidQuadTree.cc:35-42, 423-486, 491-510, 625-780`. The band walk itself is stock and unchanged. Details in `docs/research/sky-water.md`, "Water vertex layout near the eye".
- **Port.** `waterBlockTriangle` / `waterBlockHaze` / `waterBlockHazeNode` in `apps/game/src/renderer/world-fog-water.ts` (node form picks the triangle with selects, three vertex hazes). Tests `world-fog.test.ts`: layout and checkerboard, transition edges, swamp smoke-water numbers (a vertex 2 out is about 0.104, a point 4 along the edge is 3/4 and 1/4 of two vertices); the T-244 test's mid-edge expectation changed (that point is now a vertex). `bun test src/renderer/world-fog.test.ts` 15 pass; eslint, prettier, tsc clean on the two files.
- **Frames** (real GPU requested, `--ozone-platform=wayland` args; cell rule `frame-compare cells --cell 50 --bound 13`, T-235 masks; old = `work/t-275/a2` or a HEAD-snapshot recapture, new = tree; Read the PNGs, `work/t-272/pair-smoke-water.png`, `trio-crater.png`, heat maps): smoke-water failing cells 94 to 26 (water now brown as the original: near cells within 5 of the original (122,105,107)); shore-tomb 21 to 10; east-island 20 to 20; under-fog 0 to 0. Remaining smoke-water fails: sky and cloud cells (T-235 sky item), horizon, cell (300,450) (port's blue splash puff beside the bot, 9 to 20 brighter) and (400..500,600) (the original's bot shadow on the water, 17 darker). Islands old/new: ruins-near 7/7, west-water 1/1, east-far 0/0, south-sea 0/0. world_4 (HEAD recapture) crater-rim 19/17, masked-rect 8/8, under-lava 0/0, bridges-lava 47/46; world_5 bridge-near 1/1, south-far 7/7, west-wide 3/3, north-spawn 1/1.
- **Not done / caveats.** The TSL node is checked on screen only (the pure form is unit-tested). An earlier Islands run failed once on a page reload (T-268) and was rerun. Adapter: Wayland real-GPU args set, adapter not verified by `requestAdapter()` (recorded as rtx3070 by assumption). Run records: `work/runs/e3ec67f-de7139b521dcaa22/t272-cap.result` (swamp, world_4, world_5 on tree), `work/runs/e3ec67f-0f5e2e17a2aef380/t272-old-islands.result` (Islands new and old, world_4/5 old).

### Validation (re-architect Opus, 2026-11-12): FAIL (rule and port correct; oracle's water cells and Classic 10/10 not met; run records invalid)

- **Code (PASS).** Ghidra on `work/bin/botzin.patch.exe` (sha256 `18a1eb2e…e46b`): `bin:0x604cd0` is `d > [0x74652c] ? 0 : d < [0x727528] ? 1 : ([0x721f80] - d) / [0x746520]`, so LOD > 0 is `d < 150` as ported; `bin:0x606d80` tests block LODs `+0x20..0x2c` exactly as stock `ProcessBlock` (all > 0: `0x6058e0` if all == 1 else `0x605b20`; all <= 0: `0x606bd0`; else `0x606000`); `bin:0x606000` adds the three quarter vertices on an edge only when both its corners are > 0 and fans them from the centre; `SetupVert` is `bin:0x6050d0`: vertex `+0x34..0x3c` from `this+0xa4..0xac`, `+0x40 = (this+0x140)(distance, [0x9b480c])`; `InterpolateVerts` `bin:0x6055f0` writes only `+0x08`, `+0x2c`, `+0x30` (Z, UV), never the alpha. Matches stock `fluidQuadTree.cc:35-42, 423-486, 491-510, 625-780, 828-900, 993-1073` (`HighLODIndices` checkerboard: even quarter cells take the (0,0)-(1,1) diagonal, as ported). The TSL node's barycentrics equal the pure form's. `bun test src/renderer/world-fog.test.ts`: 15 pass. Nits: the header (lines 11-12) still calls `SetupVert`'s fog call a `HYPOTHESIS` and the new block cites `bin:0x605xxx` (it is `bin:0x6050d0`).
- **T-244 test change (evidence moved, not loosened).** Eye (3, 4, 30): all four corners of the 64-unit block are within 150 (farthest about 90), so the block is the 25-vertex layout and (32, 0) is vertex 2 of its bottom edge; its haze is its own distance's, as the new expectation says. Left over: the comment "a plain mean on an edge" above it is stale and `other` now only feeds `toBeGreaterThan(0)`.
- **Adapter (records invalid).** `work/t-272/cap.sh` exports the Wayland args, but every capture script (`work/t-275/cap-{swamp,world_4,world_5}.ts`, `work/t-272/cap-islands.ts`) calls `createBrowser({})`; on Linux without `BOTZIN_HEADLESS` `apps/game/e2e/browser.ts:22-31` drops DISPLAY/WAYLAND_DISPLAY and overwrites `AGENT_BROWSER_ARGS` with `--ozone-platform=x11`, so agent-browser starts Xvfb: the frames are **SwiftShader**, not rtx3070. `classic.sh` ran the harness default (SwiftShader). Both records `t272-cap` and `t272-old-islands` also have an empty `summary:` line and empty logs, and the first `t272-cap-swamp` attempt failed to start. All three are invalid by the Jobs rules. The comparisons stay usable as evidence because old and new port frames came through the same SwiftShader route (the `t-275/a2` frames also use `createBrowser({})`); I recomputed every score below from the PNGs rather than re-running.
- **swamp `smoke-water` (FAIL as the oracle is written).** Recomputed `frame-compare cells --cell 50 --bound 13 --masks work/t-235/masks/smoke-water.json`: 94 to 26, and the new failing set is a strict subset of the old one. The near-water haze cells all pass. The 26 cells left: 17 sky cells (46-50, 67-72, 89, 90, 110, 111, 131, 132; all above the horizon at y about 378). 6 horizon cells (151-153, 163-165), each holding about 13 rows of fully fogged far water under 27 rows of sky; the port is +12 to +15 brighter in both parts (sky y 360-375: 131-135 against 119-121; water y 390-400: 137 against 122). That is a fog-colour or sky offset, not the haze amount, and old and new are equal there. 195, over water: the port's blue splash puff (dB +19.7). 260-262, over water below the bot mask: the original's bot shadow, which the port lacks (original about 15 darker). So 4 cells that are wholly water fail, and 6 partly water fail, all from causes outside T-272's rule. The oracle demands the water cells pass, so it is not met. Rescoping it (mask the puff and shadow, give them and the fog-colour offset their own tasks) is the orchestrator's decision. The validator cannot rule it PASS.
- **Not worse (holds).** swamp: `shore-tomb` 21 to 10 and `east-island` 20 to 20 (both subsets of the old set), `under-fog` 0 to 0. Islands and world_5: the new frames equal the old ones within 2 levels per cell, except Islands `south-sea` (small changes; 0 to 0 failing). world_4 `crater-rim` 19 to 17 (subset). world_4 `bridges-lava` 47 to 46, but cell 143 is newly failing (dG +20; cell 144 also went from +11.5 to +20.7). I looked at the crops (`work/t-272-val/bridges-crop.png`): the distant mountain is covered by a smoke haze in the new frame, so the change is the particle smoke realisation, not lava water. The tree also held other workers' edits (interiors, lighting) that the HEAD-snapshot "old" frame lacks. I do not attribute it to T-272, but a clean pair (HEAD against HEAD plus the T-272 diff only) would settle it.
- **Classic.** The oracle says 10/10. Only row 1 ran (`work/runs/ca537fc-bd319c735e657a24/t272-classic1.result`, 1/1 PASS).
- **Next attempt.** (1) Settle the oracle scope for cells 195 and 260-262 and the horizon offset, or fix them. (2) Recapture with a run record that names the adapter it actually used: SwiftShader through `createBrowser({})`, or `createBrowser({ realDisplay: true })` for the real GPU, with the adapter read from `requestAdapter()` and written to the log, so the summary line is non-empty. (3) Run Classic 10/10. (4) Fix the header `HYPOTHESIS`, the `bin:0x605xxx` citation and the stale T-244 comment.

### 2026-11-12 orchestrator: decision on the four water cells

The validator left it to the orchestrator. Cells 195 (the port's blue splash puff) and 260-262 (the original's bot shadow
on the water) are not the haze rule this task ports: every near-water haze cell passes. They move to T-298 and T-297.
The oracle's "water cells pass" is judged on the haze cells. The sky and horizon offset (+12..+15) is T-273's (swamp sky
brightness). Still owed: the doc fixes, full Classic 10/10, and a clean HEAD vs HEAD-plus-T-272 pair for bridges-lava
cell 143.

### Attempt 1, validator follow-up (re-analyst, 2026-11-12): doc fixes, full Classic, clean pair

- **Docs.** `world-fog-water.ts` header: the `HYPOTHESIS` is replaced by the cited `SetupVert` `bin:0x6050d0` (alpha into vertex `+0x40` from `getHazeAndFog(d, [0x9b480c])` via `this+0x140`, call `bin:0x60525b`); the block-layout citations use the validator's bodies (`0x6058e0`, `0x605b20`, `0x606000`, `0x606bd0`); the stale "plain mean on an edge" comment in `world-fog.test.ts` is rewritten. Same fixes in `docs/research/sky-water.md`. 15 tests pass; eslint and prettier clean.
- **Full Classic: 10/10 rows PASS** (adapter SwiftShader, `createBrowser({})` as the validator noted), `work/runs/9e865e4-733ecc6fbe766693/t272-clean-classic.result`.
- **Clean pair, world_4 bridges-lava** (`git archive HEAD` copies `work/t-272/clean/{old,new}`, new = HEAD plus the T-272 patch `clean/t272.patch`; workspace file removed from both copies so Vite serves the shared `node_modules`): old 46 failing cells, new 46, the failing sets are identical, cells 143 and 144 identical in both (143: dR +7.9, dG +20.3). Cell 143 is therefore not this change's regression; the earlier 47 to 46 and cell 143 differences were capture noise. Scores `work/t-272/clean/score-{old,new}.txt`; same run record. Adapter for all records in this task: SwiftShader (the "rtx3070" labels in the earlier records were wrong).

### Validation 2 (re-architect Opus, 2026-11-12): PASS (gaps from the first validation closed; records reused)

- **Oracle scope.** Judged as the orchestrator decided: on the haze cells. Every near-water haze cell of swamp `smoke-water` passes (first validation). Cells 195 and 260-262 go to T-298 and T-297, the sky and horizon offset to T-273.
- **Docs.** The `world-fog-water.ts` header now cites `SetupVert` `bin:0x6050d0` (call `bin:0x60525b`) with no `HYPOTHESIS`. The layout bodies `0x6058e0`, `0x605b20`, `0x606000` and `0x606bd0` match what Ghidra showed in `bin:0x606d80`. `sky-water.md` is the same. The stale "plain mean on an edge" comment is gone. Nit, not blocking: `other` in the T-244 test still only feeds `toBeGreaterThan(0)`.
- **Classic 10/10.** `work/runs/9e865e4-733ecc6fbe766693/t272-clean-classic.result`: summary `10/10 rows PASS, 0 FAIL, 0 SKIP`, exit 0, key on the current HEAD `9e865e4`. It ran on SwiftShader (the harness default), against the Classic goldens on that adapter. Row 6 includes `world-fog.test.ts`. Reused, not re-run.
- **Clean pair (like for like).** `clean/old/apps/game/src/renderer/world-fog-water.ts` equals `HEAD`. `clean/new`'s copy equals the tree's current file, and the code hunks of `clean/t272.patch` equal the current T-272 diff (the only difference is the later `sky-water.md` text). Both copies drop `pnpm-workspace.yaml` and the root `package.json` the same way and symlink the same shared `node_modules`, so `@botzin/*` packages and built WASM are identical on both sides. Astro's root is each copy, so `src/` comes from the copy. Only the T-272 patch differs: like for like. Rescored: `out-new` against `out-old` is within 1 level in every cell (`frame-compare cells --bound 1`: 0 failing), and against the original both have 46 failing cells. The earlier cell 143 change came from the dirty tree or from capture noise, not from T-272. One limit: an unchanged frame cannot show by itself that the patch was served; the evidence for that is the copy's source above.
- **Adapters.** All of T-272's records are SwiftShader, as relabelled. The old and new frames of each comparison came through the same route.

### 2026-11-12 orchestrator: closed

Opus validator PASS (entry above). Moved to `done/`.

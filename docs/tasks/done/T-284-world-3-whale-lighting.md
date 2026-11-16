# T-284: world_3's whales are lit and fogged as in the original

- **Goal:** G1
- **Agent:** re-analyst
- **Oracle:** PASS when the ambient actor (`whaleActorData`, `whale.dts`, `fxdata.cs:89`) takes its light and fog from the
  original's code path for shapes (cited: the shape lighting and fog functions in the binary, compared with stock TGE
  `shapeBase`/`TSShapeInstance` render paths), ported with tests, and wired into the scene (ambient Actors: 'dynamic'
  materials, fog origin, the 100-unit ray against interiors and terrain with the 0.5 fallback, recomputed only on the
  original's dirty byte).
  (Oracle narrowed 2026-11-16 by the orchestrator on the attempt-2 validator's verdict: the wiring is correct and moves
  the whale toward the original (`ruins-columns` 17 -> 7 failing, SwiftShader), but the whale cells still fail with a
  likely position cause (the port's whale about 25 px right; whale clock fit `sceneT0` 102). The cell clause moved to
  T-323 with the cells cited. Was: "... ported with tests, and world_3's `ruins-columns` and `ship-bubbles` whale cells
  (74, 153 and the whale body: today dG +20..+39, dB +27..+54) pass the cell rule under the owner-accepted whale clock
  and wind calibrations.")
- **Attempts:** 2/3
- **Depends on:** T-236

## Objective

world_3's whales are lit and fogged as in the original, ported from the original's code and data.

## Done when

- [x] Cause cited from the original's code or data (attempt-2 validator: `bin:0x5fefc1`, `0x6010c9`, ray mask 0xc, 0.5 fallback)
- [x] Port and test (attempt 2: `bun test ./src/renderer/shape-light.test.ts ./src/renderer/scene-lighting.test.ts` 8 pass; `tsc --noEmit` clean; eslint clean)
- [x] Oracle passes (narrowed oracle; validator PASS 2026-11-16; cell clause in T-323)

## Notes / evidence

- Filed by the T-223 orchestrator, 2026-11-12. Source: T-236 validator (2026-11-12) item 6 gap (a); T-236 attempt 1 follow-up (1). Heat frames: `work/t-236/score/`.

## Questions

- **2026-11-16 owner (second owner review 2026-11-16 (`work/review-2026-11-16-second/review-result.json`, SwiftShader frames)):** whale "looks right"; blimp frames approve. No golden re-bless was needed (Classic 10/10 unchanged).
- **2026-11-16 owner:** wiring the whale/Actor light rule is approved. The moved goldens (each map's blimp, Classic
  rows) are re-blessed only after the owner sees the moved frames in review-board; this task never re-blesses.

## Attempt log

### Attempt 1 (re-analyst, 2026-11-12)

- **Class and light routine (REA ghidra, `work/bin/botzin.patch.exe`).** The whale is an `Actor`; its vtable holds `Actor::advanceTime`'s thunk `bin:0x410875` at `bin:0x721160` (`work/t-284` search) and, 4 words before it, slot 51 `bin:0x402b80` (-> `bin:0x65bbb0`) at `bin:0x721150`, and slot `+0xd4` `bin:0x406730` (-> `bin:0x5fef40`, `getLightingAmbientColor`) at `bin:0x721154`; `bin:0x72124c` holds the thunk `bin:0x40ca81` to `ShapeBase::renderObject` `bin:0x4ce0a0`. So an `Actor` takes the Player's rule: light `X * (0.2 + 0.8 N.L)` (diffuse `0.8 X`, ambient `0.2 X`), with the combiner scale 2, and the fog of `ShapeBase::renderObject` (whole shape, haze of the origin's distance, `world-fog-shapes.ts`). The port draws the whale with the static-shape light (mission sun and ambient colours) and per-fragment fog: the cause of the brighter, bluer whale (`HYPOTHESIS` until the capture: not run).
- **X for the whale.** `bin:0x5fef40`: the box-centre ray runs 100 units down (`bin:0x72b6a0`) against interiors and terrain; with no hit (`this+0x54` clear) it returns the stored last colour, `this+0x80..0x8c`, which the constructor chain (`bin:0x5fe0f0` -> `bin:0x5fd9c0`) fills with `[bin:0x71c89c]` = 0.5; it returns 1 in every case (stock returns false and keeps the sun). `this+0x24c` is set to 1 by the `SceneObject` constructor `bin:0x5fe0f0` (the only `c6 86 4c 02 00 00` writer in the image), so X is not forced to black. Whale box centre z at the three records: about 182 (`ruins-columns`, 20.0 s), 230 (`ship-bubbles`, 27.8 s) against terrain 46.7 and 126.8 under it (`/tmp/whalepos.ts`, `terrain.ter`, 0.03125 per unit, block origin (-1024,-1024), `world_3.mis:67`): `ruins-columns` has no hit, so X = (0.5, 0.5, 0.5), no sun or mission-ambient colour; `ship-bubbles` is within 3 units of the 100-unit reach (box-centre dependent).
- **Port, pure part.** `shape-light.ts`: `AMBIENT_RAY_DOWN`, `NO_GROUND_AMBIENT`, `terrainInReach` with a test of named inputs (`bun test src/renderer/shape-light`: 5 pass; eslint clean).
- **Blocked on write scope; oracle not run.** The wiring needs files outside this task's write paths: (1) `match-scene-objects.ts`: build the ambient actors' materials as `'dynamic'` (`convertNodeMaterials(root, lighting, 'dynamic')` in `loadShape`) and `markFogOrigin(holder)`; (2) `match-engine.ts`: give `scene-lighting.ts` the terrain height function (`terrainHeightAt(terrainData.heights, ...)`, already used for the interior probe) so the ray test and the 0.5 fallback apply (the terrain mesh's own vertices are level-of-detail geometry, not a height source). In `scene-lighting.ts` the ray test (box centre of the nearest `Actor` holder, not the mesh origin) and the 0.5 fallback are then a small change. Not applied: it would also change the `Actor` blimp of every map (the same vtable), which the Classic rows score.

### 2026-11-12 orchestrator: parked until T-274 lands

Attempt 1 found the rule (entry above) and ported the pure part (`shape-light.ts`, uncommitted). The wiring needs
`match-engine.ts` (T-274 has uncommitted lines there) and `match-scene-objects.ts` (T-289 attempt 2 may edit it). It
resumes with both granted once T-274 is committed. The dirigible `Actor` shares the vtable, so the change also moves every
map's blimp and Classic's frames: a re-bless needs the owner's approval, with the moved frames shown.

### 2026-11-14 orchestrator: pure part committed; park lifted

Attempt 1's pure part (`AMBIENT_RAY_DOWN`, `NO_GROUND_AMBIENT`, `terrainInReach` in `shape-light.ts`, with tests)
landed as `62dd41f` on 2026-11-14 with no Validation entry. T-274's `match-engine.ts` lines are committed (`8146bfc`), so
the park condition is met: the wiring (`match-scene-objects.ts`, `match-engine.ts`, `scene-lighting.ts`) can resume once
T-274's escalation no longer holds `match-engine.ts`. The blimp and Classic re-bless still needs the owner's approval with
the moved frames shown. The committed part goes to this session's validator batch.

### Validation (2026-11-14, Opus re-architect) - PASS for commit `62dd41f`; T-284 stays open (wiring, oracle)

- **Citations.** objdump on `work/bin/botzin.patch.exe` (no REA session needed: plain x86 reads). Thunks: `0x402b80` -> `0x65bbb0`, `0x406730` -> `0x5fef40`, `0x40ca81` -> `0x4ce0a0`; vtable `0x721150` = `0x402b80`, `0x721160` = `0x410875`, `0x72124c` = `0x40ca81`: match. One slip in the attempt log: `0x406730` sits at `0x721158` (slot `+0xd4` from the same base), not `0x721154` (`0x721154` holds `0x40e6c9`); the code comment does not cite it. `0x5fef40`: the ray starts at the world-box centre (`(+0x1e8 + +0x1f4) * 0.5`, `0x71c730`), its end z is `centre.z - [0x72b6a0]` (double 100.0, `0x5ff05f`), mask `push 0xc` (terrain and interior), container `0x9b4198`; on a miss (`0x5ff07d` -> `0x5ffa2f`) `+0x54` stays 0 and `0x5ffc52` copies `+0x80..0x8c` out and returns `al = 1` (`0x5ffc80`): matches. Constructor `0x5fe0f0` calls `0x5fd9c0` with `ecx = this+0x54`, which stores `[0x71c89c]` (float 0.5) to `+0x80/0x84/0x88` and 1.0 to `+0x8c`; `+0x24c = 1` at `0x5fe114`, the only `c6 86 4c 02 00 00` in the image: matches. `0x65bbb0` scales by `0x7278b8` = 0.8 (diffuse) and `0x728c88` = 0.2 (ambient): matches.
- **Oracle.** Not met and not claimed. Unit check: `bun test src/renderer/shape-light.test.ts src/renderer/sun-flare.test.ts` (12 pass, run 2026-11-14 on HEAD `013147d`, both files unchanged since their commits). No run record applies (no suite ran).
- **Frames.** None: the commit draws nothing.
- **Diff.** Engine-wide constants (`AMBIENT_RAY_DOWN`, `NO_GROUND_AMBIENT`), no per-map or per-bot value; the world_3 numbers sit in the test as named inputs. Nothing wires them yet, so no frame moves. For the wiring: (1) `0x5fef40` casts only when the dirty byte `+0x55` is set (`0x5fefc1`), otherwise it reuses the last result, so the port must recompute at the same moments, not every frame; (2) the ray also hits interiors (mask `0xc`), so `terrainInReach` alone is not the whole test.
- **Verdict.** PASS: the committed part is correct, cited and generic; it stays in the tree.

### Attempt 2 (re-analyst, 2026-11-16): wiring done and unit-tested; oracle NOT run (browser held by the orchestrator)

- **Wiring (uncommitted).** `scene-lighting.ts`: `registerAmbientActor(holder, localBoxCentre)`, `markAmbientDirty`, `ambientColour`, `setTerrainHeight`; the dynamic shape colour reads the cached `X` of the nearest registered ancestor. `refreshAmbient` follows `bin:0x5fef40`: ray from the world-box centre 100 down, interiors first (`interiorProbe`, which already prefers a terrain above the interior hit) then terrain (`terrainInReach` + `groundColorInto` lumel); a miss keeps the last colour (0.5 from the constructor); it returns X in every case. It runs only while the dirty flag (`+0x55`) is set. `match-scene-objects.ts`: whales and the blimp load with `'dynamic'` materials, `markFogOrigin(holder)`, and register; the movie sets the holder matrix through `moveAmbient`, which dirties only when the matrix changed (`setTransform`, stock `sceneObject.cc:577`), so a held frame casts once. `match-engine.ts`: `lighting.setTerrainHeight(terrainHeightAt(...))`. `shape-light.ts`: `groundColorInto` (no allocation). Nothing allocates per frame (scratch vectors; probe returns its shared hit).
- **Not ported (gap, `HYPOTHESIS` it matters for frames).** The stock 0.2-per-100 ms colour ramp toward a new `X` (`sceneObject.cc:2147-2170`, the `fcom` clamps at `bin:0x5ffb3a-0x5ffbf0`): the port snaps to `X`. Matters only when a hit begins or ends. The shape box is the bind-pose geometry box (`Box3.setFromObject`, `HYPOTHESIS` vs the DTS `bounds`).
- **Oracle not run.** Four `map-capture.ts run world_3` attempts (with a `TEMP-BEFORE` copy of the old behaviour) all died at the first `agent-browser set viewport` with os error 11; T-289 was running the same harness. The orchestrator then held browser captures (sequence T-289, T-284, T-299) and asked for the TEMP-BEFORE revert: reverted (copy of the wired file, `grep TEMP-BEFORE` = 0). No frames, no run record, nothing under `work/t-284/moved/` yet.
- **To finish when the browser is released.** (1) Before: temporarily make `loadShape(..., 'dynamic')` -> `'static'` (2 sites in `loadMatchSceneObjects`) and `ambientActor`'s first line `return;`, run `bun run e2e/map-capture.ts run <map> --out work/t-284/before/<map>` for world_3 (then the other four maps), revert. (2) After: same command to `work/t-284/after/<map>`. (3) Compare PNGs, copy moved pairs and write `work/t-284/moved/index.md`; Classic `--rows 1,4,8` before/after. Never re-bless.

### Attempt 2 addendum (2026-11-16, orchestrator release): scored on SwiftShader

- **Adapter.** Owner decision 2026-11-16: the PC has no monitor (headed real-GPU Chrome never paints, os error 11), so SwiftShader. `map-capture.ts run world_3 --swiftshader`, record `work/runs/1b4234c-1883edc19934d9cc/t284-world3-after-swiftshader.{log,result}`, adapter `google/swiftshader`, exit 1.
- **Result: oracle FAIL.** `ruins-columns` 7 failing cells (25, 26, 47, 70, 76, 77, 153), `ship-bubbles` 10 (35-37, 54, 57-58, 76-79), `ruin-high` PASS. Whale cell 74 now passes (dB was +48.6, T-236); 47 dB +43.7 -> +32.3 and 153 dB +22.5 -> +22.8 still fail. So the light rule moves the whale toward the original but the whale cells do not pass: the remaining blue/green excess is a gap (candidates, `HYPOTHESIS`: the 0.2/100 ms colour ramp, the DTS `bounds` box centre for the ray, fog of the shape). Ship-bubbles' failures are a right-side red band, not the whale.
- **Frames.** `work/t-284/moved/index.md`: after frames only plus T-236 frames as a reference; no clean before (tracked tree not reverted again). Other maps' blimp frames and Classic rows not run.

### Attempt 2 addendum 2 (2026-11-16): moved-frame set, isolated pairs, SwiftShader

- Each pair runs from a git export of HEAD `1b4234c` (before) and the same export plus only this task's four files (after), so T-299's uncommitted edits do not mix in (the export's `map-capture.ts` lacks its 1 s pose settle). Exports deleted. Index and records: `work/t-284/moved/index.md`.
- **world_3:** `ruins-columns` 17 -> 7 failing cells, `ship-bubbles` 10 -> 10, `ruin-high` PASS both. Whale cells still do not pass: oracle FAIL stays (remaining gap above). **Other maps:** moved frames world_4 `bridges-lava` (3509 px, 46 -> 46), swamp `east-island` (1147 px, 10 -> 10), deadcolony `bdd-flare` (231 px, PASS both); all other frames 0 px. **Classic:** 10/10 PASS, no moved row (`work/runs/10aed18-baef2704fa8383f6/t284-classic-swiftshader.result`). No golden touched.

### Validation (2026-11-16, Opus re-architect) - PASS for the wiring (attempt 2, uncommitted); oracle FAIL, T-284 stays open

- **Citations.** objdump on `work/bin/botzin.patch.exe`. `bin:0x5fef40`: `ebp = this`; `0x5fefc1` `cmp byte [ebp+0x55],0` skips
  the cast when clear, `0x5fefcb` clears it, then the box centre `(+0x1f4 + +0x1e8)`: matches the port's dirty flag and
  box-centre ray. The only `+0x55 = 1` writer of the SceneObject family is `0x6010c9`, inside `SceneObject::setTransform`
  (matrix copy, `affineInverse`, `resetWorldBox` `0x40d030`, zone remove/insert/checkBins, then `test [ebx+0x40]>>1 & 1`
  = isClientObject, then the vtable `+0x7c` setRenderTransform): the same order as stock `sceneObject.cc:562-580`, so
  "dirty on transform change" is the original's moment (stock dirties on every call; an equal matrix gives an equal
  ray, so skipping it changes nothing while the ramp is not ported). Ray length 100 (`AMBIENT_RAY_LENGTH`,
  `AMBIENT_RAY_DOWN`), mask 0xc (interior probe, then terrain `terrainInReach` + lumel at the ray's x,y as stock
  `sceneObject.cc:2108-2136`), miss keeps the last colour seeded 0.5, `lit = 1` always: matches the 2026-11-14 entry.
  Fog: `markFogOrigin(holder)` on both `Actor` kinds (`ShapeBase::renderObject` thunk, checked 2026-11-14).
- **Oracle.** Map records (export of HEAD `1b4234c` + only this task's four files, edits 14:56-15:04Z, all runs after
  15:34Z): before `a05eb5a-3e64a3aa80bf9ccd/t284-before2-world_3`, `a05eb5a-8f68f6cca32d53e9/...world_4`,
  `10aed18-181c4445333b7683/...swamp`, `10aed18-76d76c364c584391/...metalworld_2`, `10aed18-ec8031bf9cf83cc7/...deadcolony`;
  after `10aed18-52a72879757a3b05/t284-after2-world_3`, `10aed18-c35d52986a67c0cb/...world_4`, `10aed18-1c136b092d6b13a0/...swamp`,
  `10aed18-cb0ba026c76626d8/...metalworld_2`, `10aed18-7c784c8989da6cbc/...deadcolony` (all `-swiftshader`, adapter
  `google/swiftshader` logged). Their `summary:` is empty because `map-capture.ts` at `1b4234c` prints no final line; every
  frame's `SCORE` line is present and the runs exited normally, so I used them. world_3 `ruins-columns` FAIL 17 -> 7,
  `ship-bubbles` FAIL 10 -> 10, `ruin-high` PASS. Classic `10aed18-baef2704fa8383f6/t284-classic-swiftshader`: "Classic
  summary: 10/10 rows PASS", exit 0. Unit: `bun test` shape-light, scene-lighting, interior-ambient: 14 pass (rerun now).
- **Frames.** Viewed the before/after `.800.png` and heat maps of all five moved pairs and the original
  `work/t-229/world_3/frames/ruins-columns.png`. world_3 `ruins-columns`: the port whale goes from bright cyan to the
  original's dark slate blue; cells 47-48, 71-75, 93-98 (dB up to +54.6) pass now. world_4 `bridges-lava`, swamp
  `east-island`, deadcolony `bdd-flare`: the blimp moves only inside masked rectangles; the failing-cell tables, deltas
  included, are identical before and after. No regression outside the whale.
- **Diff.** Generic (no per-map value; constants are the original's), no lever needed (no new tunable), nothing
  allocated per frame (Box3 and centre at registration; scratch `rayStart`/`rayGround`; `matrix.equals`), dispose
  unregisters. Minor, not blocking: the blimp box is `setFromObject` over every detail and hidden non-visual node (no
  `keepLargestDetail`), part of the box-centre `HYPOTHESIS` below.
- **Verdict.** PASS for the wiring as a finished piece: commit it. The oracle still FAILS on the whale cells; this task
  stays open for them. Remaining whale cells (delta = port - original, R/G/B): `ruins-columns` 25 (+17.2/+20.1/+27.6),
  26 (-7.6/-16.0/-17.5, new), 47 (+15.8/+22.0/+32.4), 70 (+9.6/+9.0/+14.2), 76 (-2.3/-10.9/-14.5, new), 77
  (-0.1/-13.3/-18.9, new); `ship-bubbles` 54 (+1.6/-6.0/-18.3, new). Not whale: `ruins-columns` 153 (+6.1/+9.1/+22.8) is
  the seaweed plant at the original's x 290-355, y 345-415 that the port frame lacks; `ship-bubbles` 35-37, 57-58, 76-79
  are the right-side red band (dR +14..+17, dG/dB ~0). Next step, in this order: (1) measure the whale's silhouette
  offset first: the signs flip along the outline (tail cells 25 +, 26 -; head cells 76-77 -), and the port whale ends
  about 25 px right of the original's at 1024 width, so the whale clock fit (`sceneT0` 102, `work/t-236/whale-fit.ts`)
  may cause most of these (`HYPOTHESIS`); (2) only then the light causes, each `HYPOTHESIS` until cited: the 0.2-per-100 ms
  ramp and the last-colour history (a miss keeps whatever an earlier hit left, so the colour depends on the whale's
  path before the record, which a port started late never sees), the DTS `bounds` centre versus the bind-pose
  geometry box, and the shape fog (cell 70 is the only mid-body cell, +14 B). No golden needs a re-bless: Classic passes
  against the committed SwiftShader goldens and no map golden exists for these frames.

### 2026-11-16 orchestrator: closed on the narrowed oracle

The attempt-2 validator passed the wiring (binary checked: dirty byte `+0x55` written only by `0x6010c9` in
`SceneObject::setTransform`; ray from the box centre against interiors then terrain; 0.5 start colour; fog from the
origin; no per-frame allocation, no per-map constant). Classic 10/10 PASS on the SwiftShader goldens: no re-bless. The
whale-cell clause moved to T-323 with the cells and deltas. The moved frames (`work/t-284/moved/`) go to the owner's
second review pass.

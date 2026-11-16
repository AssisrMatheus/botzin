# T-284: world_3's whales are lit and fogged as in the original

- **Goal:** G1
- **Agent:** re-analyst
- **Oracle:** PASS when the ambient actor (`whaleActorData`, `whale.dts`, `fxdata.cs:89`) takes its light and fog from the
  original's code path for shapes (cited: the shape lighting and fog functions in the binary, compared with stock TGE
  `shapeBase`/`TSShapeInstance` render paths), ported with tests, and world_3's `ruins-columns` and `ship-bubbles`
  whale cells (74, 153 and the whale body: today dG +20..+39, dB +27..+54) pass the cell rule under the owner-accepted
  whale clock and wind calibrations.
- **Attempts:** 1/3
- **Depends on:** T-236

## Objective

world_3's whales are lit and fogged as in the original, ported from the original's code and data.

## Done when

- [ ] Cause cited from the original's code or data
- [ ] Port and test
- [ ] Oracle passes

## Notes / evidence

- Filed by the T-223 orchestrator, 2026-11-12. Source: T-236 validator (2026-11-12) item 6 gap (a); T-236 attempt 1 follow-up (1). Heat frames: `work/t-236/score/`.

## Questions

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

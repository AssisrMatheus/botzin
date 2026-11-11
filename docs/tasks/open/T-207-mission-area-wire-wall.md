# T-207: Mission-area wire wall (`wire.png`)

- **Goal:** G1
- **Agent:** re-analyst
- **Oracle:** PASS when (1) the code that draws `wire.png` in the original is cited (address or script path and line),
  and a unit or parity test reproduces the wall's ported rule (placement on the area's edge, height, texture tiling,
  colour, blend, when it shows) for named inputs, each value cited to that code; and (2) the wall cells of
  `work/t-211/original/frames/snow_rock-{real,pink}.800.png` and of the six `wall-{face,angle}-{10,20,35}.800.png`
  shots pass the cell rule (`docs/architecture/validation.md`, "Whole-scene frame comparisons use the cell rule", owner
  2026-11-11) against port frames rendered from the same records; the wall region is fixed in the mask file before the
  run. The orchestrator runs the suites.
- **Attempts:** 1/3
- **Depends on:** T-197 (frames, tool, diagnosis)

## Objective

The port draws the mission-area wall the way the original's code does, once that code is found.

## Done when

- [x] The code that draws `wire.png` in the original is found and cited; until then nothing is ported (`bin:0x497cc0`)
- [x] Port updated with parity tests of the ported rule (`mission-area-wall.test.ts`, 8 tests pass)
- [ ] The oracle's frame check passes on `snow_rock-real` and `snow_rock-pink`; frames under `work/t-207/frames/`
- [ ] `world_1` unchanged, or a changed Classic golden shown to the owner with the reason (orchestrator)
- [ ] Suites pass (orchestrator)

## Notes / evidence

From T-197 attempt 2 ([T-197](T-197-iceland-frame-compare.md) Notes, proposed task 3).

- **What the frames show.** `MissionArea.Texture = "base/data/textures/wire.png"` (`iceland.mis` `I:15`; world_1
  `W:15`) appears in the original as a green grid wall on the area's edge (x = 144 on iceland,
  `Area = "-176 -408 320 320"`, `I:10`): `snow_rock-{real,pink}.png` show it to the right, 4.1-4.2% of the compared
  pixels (`work/t-197/frames/orig-snow_rock-greenlines-crop.png`). The port draws nothing.
- **Who draws it is open.** `scene-objects.test.ts` `COVERAGE.MissionArea` cites stock, which has no
  `prepRenderImage`. The binary's `MissionArea` fields are stock plus `hardCeiling` and `bottom` (strings
  `0x3249e8..0x324a28` of `work/unpacked/botzin.patch.exe`); `Texture` is not among them. Candidates to check
  (`HYPOTHESIS`): a dynamic field read by script (`work/scripts/decompiled/`), another class reading `wire.png`, or a
  render hook near the area's bounds code. Find the reader first; port only after it is cited.
- Reuse `work/t-197/capture.ts`; no Proton launch without the owner's approval.

## Questions

- May the write scope include `apps/game/src/renderer/match-engine.ts`? The scene-object loader is called there with
  only scenery, flare, sun and visibility data; it receives neither the selected content pack nor its MissionArea.
  The wall must use the selected map's data rather than a hard-coded map (see `bin:0x497730` and `bin:0x497cc0`).
  **Orchestrator, 2026-11-10:** granted, solely to pass the selected map's MissionArea to the wall; this continues attempt 1. **Answered:** done, `match-engine.ts` calls `readMissionWall(content, map)` and passes the result to `loadMatchSceneObjects`.

- The material audit (`apps/game/e2e/materials.ts`, run by `loaded-world.test.ts:47`; data from `match-engine.ts` `materialAudit`)
  fails on the wall: its four `missionAreaWallSide` materials are unfogged (a) and custom (b). The original draws the wall
  unfogged: `bin:0x497cc0` has no `GL_FOG` (0xb60) call, the binary's only `glEnable(0xb60)` sites (`0x504785`, `0x597a47`,
  and the lightning and interior ones in stock `lightning.cc:460`, `interiorRender.cc:301`) are each paired with a disable
  (`0x504904`, `0x597b22`), and the scene's haze is the fog texture of each object, which a plain textured quad lacks.
  The audit exempts only named owners, each with exactly one entry, and the list is in the e2e file I may not edit. Needed
  from the orchestrator: add one owner (for example `missionAreaWall`) to `ENVIRONMENT_OWNERS`; I will then merge the four sides
  into one mesh of that name (a per-vertex fade attribute) so it has one entry. Fogging it instead would deviate from the original.
  **Asked 2026-11-10 (suites).** **Orchestrator, 2026-11-10:** approved, `missionAreaWall` added to `ENVIRONMENT_OWNERS`; T-210 confirms `GL_FOG` at the draw. **Done:** one mesh `missionAreaWall`, one unfogged node material, per-vertex `fade`.

## Attempt log

### Attempt 1: 2026-11-10, re-analyst (Codex)

- **Tried:** searched `work/scripts/decompiled/` for `wire`, `MissionArea`, `texture` and field access; compared both
  stock `game/missionArea.{h,cc}` files; used REA/Ghidra 12.1.2 and assembly on `work/unpacked/botzin.patch.exe`
  (SHA-256 `18a1eb2e67ffddffa8e3a70b68331c98cbb6c4d93c4f26dbdb7c14ecd393e46b`).
- **Oracle:** not run: the original renderer is located, but wiring its selected mission data requires a file outside
  the authorized write paths. No port or frame score is claimed.
- **Learned:** `bin:0x48320b` calls `bin:0x497cc0` on the client MissionArea. Contrary to the earlier hypothesis,
  the field-registration code at `bin:0x497730` registers `texture` (`0x7226b4`) at `+0x6c` (`0x4977a8..0x4977b7`);
  Ghidra did not define this function and its xref search omitted those instructions. `bin:0x4978b0` reads the string
  from the update and loads the client texture at `+0x70`. The renderer uses the rectangle at `+0x4c..0x58`, z at
  `+0x64/+0x68`, UV extent 32 (`0x725680`), a 40-unit threshold and divisor (`0x725694`, `0x725688`), and
  source-alpha blending (`0x497dbe..0x497dc8`). See research for limits. The script search found only mission
  assignments and `game.cs:332`'s area check, not a texture reader. Stock MissionArea is a NetObject with no render
  hook (`vendor/tge14/$HWNDPARENT/engine/game/missionArea.h` and `.cc`).
- **Next:** authorize the match-engine wiring, carry the selected MissionArea and texture through the content pack,
  complete the assembly-level rule, then implement and run the fixed oracle. Ghidra's empty direct xrefs do not prove
  absence of indirect or undefined-code references.

### Attempt 1 (continued): 2026-11-10, re-analyst (Claude Sonnet 5.5, after the Codex worker ran out of credits)

- **Verified against the assembly** (`objdump -d -M intel` on `work/unpacked/botzin.patch.exe`, all of Codex's claims hold):
  `bin:0x497cc0` needs `[this+0x70]` (texture handle) and byte `0x9399b9 == 0`; camera from `0x6a64fe`/`0x4085f3`
  (translation x at matrix `+0x0c`, y at `+0x1c`); rect `+0x4c..0x58` (`x, y, w, h`); the registrations at `0x497745..0x4977b7`
  give `area +0x4c`, `hardCeiling +0x64` (name `0x7255f0`), `bottom +0x68` (`0x7255e8`), `texture +0x6c`. Constants:
  `0x725680` = 32.0f, `0x725694` = 40.0f, `0x725688` = 40.0 (double). Order and vertices: sides y-min, y-max, x-min, x-max
  (distance `|cam - edge|` per side at `0x497deb`, `0x497f2e`, `0x49806d`, `0x4981ac`); each quad is (edge start, `bottom`, uv
  0,32), (edge end, `bottom`, 32,32), (edge end, `hardCeiling`, 32,0), (edge start, `hardCeiling`, 0,0); colour
  `glColor4f(1,1,1,1 - d/40)` (`0x497e4a`); `glBlendFunc(SRC_ALPHA, ONE_MINUS_SRC_ALPHA)` (`0x497dbe..0x497dc8`), `GL_MODULATE`,
  cull face and lighting off, restored at `0x4982eb..0x498320`. The texture is loaded as type 4 (`MeshTexture`, `0x4979ae`), so
  the stock manager's filters apply (`gTexManager.cc:1007..1020`: mag linear, min linear-mipmap-nearest, anisotropy 1 + pref).
- **Partial work reviewed:** `mission-area-wall.ts` rewritten (same rule, pure helpers exported, texture filters added);
  `match-scene-objects.ts` kept (tidied); `content.rs`, schema and `environment.rs` kept (doc comment and the importer keep
  `MissionArea` objects for their `Texture` field); the fixture diff was 1,168 lines of reformatting plus 28 lines of
  data: `prettier --write` removed the reformatting, leaving only the two `MissionArea` objects. The schema change is a doc comment,
  so no content type changed and the sim WASM was not rebuilt (cargo fmt, clippy, test of `botzin-game-schema` and
  `botzin-content-import` pass). `match-engine.ts` now passes `readMissionWall(content, map)` (granted write path).
- **Oracle:** part 1 met (code cited, parity tests: `bun test src/renderer/mission-area-wall.test.ts src/renderer/scene-objects.test.ts`,
  15 pass). Part 2 FAIL: wall region (fixed masks + T-197 HUD masks, tolerance 24, shift 0): `snow_rock-real` 69.16%
  (before the wall 72.0%), `snow_rock-pink` 70.65% (before 73.0%). Frames: `work/t-207/frames/{before,after}-snow_rock-*.png`,
  `snow_rock-*-side.png`, `wall-zoom*.png`.
- **Learned:** the wall is drawn and the structure matches (vertical and diagonal lines, same slopes, same fade side), but the lines
  are phase-shifted, so every line costs double. Original vertical lines at screen x 630, 654, 690, 748 give camera-axis distances
  61.3, 51.0, 40.7, 30.7 (period 10.0 = 320 / 32, as ported), i.e. wall y = -240.3, -250.6, -260.9, -270.9; the port draws them at
  y = -252.6, -262.7, -272.8: the original's texture phase is about 1.9 to 2.0 units (6 texels) later. The geometry above gives
  the port's lines; no value in `0x497cc0` explains the shift (`HYPOTHESIS`: the loaded texture is not the file's 32x32 texel grid
  as read by PIL, e.g. the Torque PNG/mip path or a texture-size reduction, or the camera used for the frame differs by about
  2 units in y: the bot's place says no). The original's lines are also pure green where the port's are grey-white; changing
  the filter to the stock one did not change the score. The terrain under the wall region (T-206) also still differs.
- **Next:** find what shifts the phase (read `0x40fd8f` and the Torque GBitmap PNG loader path for wire.png, or capture the
  original's `0x497cc0` vertices/uv with a debugger if the owner approves a Proton launch), then rescore.

### Attempt 1 (continued, 2): 2026-11-10, re-analyst (Claude Sonnet 5.5), orchestrator review items 1 to 3

- **Colour, port side (code):** `wire.png` is 8-bit RGBA colour type 6, no palette, no tRNS, `gAMA` 0.45454 (read with a chunk probe);
  stock `bitmapPng.cc:226-229` keeps it as RGBA with no gamma call, and the `work/converted` WebP holds the same texels (PIL).
  Two port-side faults found. (1) A decoded `<img>` is premultiplied, which blackens the file's white alpha-0 texels
  before filtering: `loadWallTexture` (new, `createImageBitmap` with `premultiplyAlpha: 'none'`, `flipY = false`) fixed it:
  region scores 69.16/70.65 became 71.66/72.82. (2) Blend domain: the original blends bytes in an sRGB-encoded
  framebuffer, three composites in linear half-float (`apps/game/src/renderer/water.ts:10-13`). Measured on the line at
  row 60 over bg (250,222,243), fade 0.65 x texel alpha 0.408 = 0.265, texel (55,216,39): encoded blend gives
  (198,215,187) = the original's pixel (198,215,187) exactly; linear blend gives R 220 = the port's pixel (220,212,213). The port's
  lines are therefore paler by design of the pipeline; the difference per pixel is 22 (inside tolerance 24).
  Not fixed (an encoded-domain blend needs a framebuffer read; no precedent in the repo).
- **Phase (measured, no UV change):** original vertical lines at screen x 630/631, 654, 689/690, 748/749 on both `snow_rock-real`
  and `-pink` (they agree within 1 px); port 635, 660, 699, 765. With f = 512 and d = 14.14 the camera-axis distances differ by a
  constant +1.95, +1.95, +1.9 (t = 50.6, 40.35, 30.3 vs 48.6, 38.4, 28.4): a constant shift is what a camera offset along y gives,
  and a texture-phase error (6 texels) gives it too. Texture orientation was checked against the assembly (u along the edge from
  its start, v 32 at `bottom`; the texture is symmetric in u about 16 texels, so a mirrored or reversed u changes nothing), and
  the horizontal row lines match the original within 1 to 4 px (x = 676..684), which a 1.95 unit y offset would not (about 15
  px). The two readings conflict; `HYPOTHESIS` unresolved. The original's wall distance uses the control object's eye
  (`bin:0x4085f3` with no `pos`: `docs/research/camera.md`, `getCameraTransform`), not the render camera; the port passes the
  render camera (they differ with the chase camera; not changed).
- **Classic cameras vs world_1's area x -232..152, y -480..-96 (distance to nearest edge):** T-093/T-102 (-150.9, -275.9): 81;
  T-087 port camera (-140.8, -269.3): 91; T-087 fog (-142.9, -260.5): 89; T-089 sun-bot (-139.8, -265.8): 92; t-028 original
  (14.6, -328.4): 137; move (12.4, -335.7): 140; fire (-142.7, -272.6): 89; fire-close (-158.8, -261.0): 73; inspector
  camera (-142.5, -257.9): 90. readback `shot`/`tick0` follow the bot at the fire script's spawn, in the same range. None is within 40
  units, so no Classic frame shows the wall.
- **Oracle:** FAIL, unchanged: 71.66% and 72.82% (before the wall: 72.03% and 72.96%). Frames `work/t-207/frames/after-*.png`.

### Attempt 1 (continued, 3): 2026-11-10, re-analyst (Claude Sonnet 5.5), eye distance

- **Ported:** each side's distance and fade now come from the control object's eye, not the render camera
  (`bin:0x4085f3` is `getCameraTransform` with no `pos`, which returns the eye transform: `docs/research/camera.md`).
  `match-engine.ts` `sceneView(snapshot)` writes the followed bot's `Eye` node world position (the node `eyeOf` already
  uses) into `SceneView.eye`; `match-scene-objects.ts` passes it to the wall and falls back to the camera when there is no
  followed bot (`HYPOTHESIS`: a projectile or point camera; the original's control object would be the projectile).
- **Parity test:** `mission-area-wall.test.ts` "wall distance from the control object eye": camera 10 from the x = 144 edge with
  the eye 100 away shows no side; the reverse shows the x-max side; with no eye the camera decides. 17 tests pass with
  `scene-objects.test.ts`; game lint and typecheck clean.
- **Notes:** the blend-domain residual (linear composite vs the original's encoded blend, about 22 per line pixel, inside
  tolerance 24) is recorded above and left. The phase is left for T-210's recapture with the camera read in the same frame.
  No frames re-captured this round; the frame score is unchanged until T-210.

### Attempt 1 (continued, 4): 2026-11-10, re-analyst (Claude Sonnet 5.5), one mesh for the audit

- **Done:** the four sides are one mesh named `missionAreaWall` (16 vertices, one `MeshBasicNodeMaterial`, `fog = false` as the
  original: no `GL_FOG` in `bin:0x497cc0`), with a per-vertex `fade` attribute that `update` fills in place (`Float32Array.fill`,
  `needsUpdate`; no per-frame allocation). The rule is unchanged: side order y-min, y-max, x-min, x-max, a side is 0 from 40
  units of the eye and `1 - d/40` inside, and the mesh is hidden when all four are 0.
- **Checks:** wall and scene-object tests 17 pass (the per-side tests now read the fade attribute and the quad slices);
  `loaded-world.test.ts` passes (the audit finds one `missionAreaWall` entry); game lint, typecheck and Prettier clean.

### Orchestrator review (2026-11-10)

- Code accepted: `bin:0x497cc0`'s rule (four sides from `bottom` to `hardCeiling`, u 0..32, alpha `1 - d/40` from the
  control object's eye `bin:0x4085f3`, `SRC_ALPHA, ONE_MINUS_SRC_ALPHA`, no fog) as one `missionAreaWall` mesh with a
  per-vertex fade, parity tests in `mission-area-wall.test.ts`. The orchestrator added `missionAreaWall` to
  `ENVIRONMENT_OWNERS` (`apps/game/e2e/materials.ts`) with the fog evidence; T-210 is to confirm GL_FOG at the draw.
- Viewed `work/t-207/frames/snow_rock-real-side.png` and `wall-zoom3-real.png`: structure, slopes and fade side match;
  the lines are paler than the original's green and phase-shifted (camera or texture, open).
- Suites (`work/orch-w2b/`): Classic 10/10, `e2e/run.ts`, MVP 7/7 twice, presets, waiting-camera and the completion
  line PASS. First round (`work/orch-w2/`) failed the material audit on the four unfogged sides; fixed as above.
- Frame part still FAIL (71.66%, 72.82%); re-scored on T-210's frames. Stays open.

### Owner review (2026-11-11, T-215 scores)

- Cell-rule scores on T-211's frames (`work/t-215/scores-v6r14/`): snow_rock-real/-pink one cell each (cell 43, (550,100), dG -15); wall-*
  shots 3-17 cells.
- Owner: "From this distance, wire wall is correct, but up close the original game makes it stronger and greener. Find
  the correct falloff curve of the distance from the wall and how it changes its opacity/colour." Also: cells 42-43 on
  the snow_rock spots are the port's wire colour, a bit muted compared with the original; the wall on the wall shots is
  a bit darker in the port. Next attempt: port the distance falloff of the wall's alpha and colour from the wall draw
  (`bin:0x497cc0`, T-211's `wall-*` GL state: blend SRC_ALPHA/ONE_MINUS_SRC_ALPHA, colour alpha 0.754451 at
  `wall-face-10`), with a parity test at named distances.

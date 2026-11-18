# Footprints, foot puffs and lift-off dust (T-185)

> **Status:** Built (footprint decals; the foot puffs and the dust are dead data in the shipped game and are not ported); placement measured on the running original (attempt 2, below)

What a walking bot leaves behind in the original. Scripts are `work/scripts/decompiled/base/server/`; `bin:` is `botzin.patch.exe`
(SHA-256 `18a1eb2e...e46b`, Ghidra 12.1.2, a copy under `work/t-183/`); "stock" is `vendor/tge14/$HWNDPARENT/engine/` (read, nothing copied).

## What happens on a step (stock `Player::updateActionThread`)

`player.cc:2062-2142`, client ghosts only: when the action thread's trigger state 1 is set (the left foot), else state 2 (the right), the foot is at
`offset = -decalOffset` or `+decalOffset` along the bot's right axis (`mat.mulP(Point3F(offset, 0, 0))` of `getRenderTransform()`, `:2084-2086`). A ray from
0.01 above it to 2 below it is cast against terrain, interior and vehicle objects (`:2087-2089`). **Only a terrain hit** gets a print and a puff (`:2092`); a vehicle
only changes the sound. The print is `DecalManager::addDecal(rInfo.point, rot, rInfo.normal, getScale(), decalData)` (`:2138`), `rot` being the transform's column 1 (forward).
The sound follows (`playFootstepSound`, `audio/footsteps.ts`). The trigger bookkeeping is the same as the sound's (T-142): the port reuses `createFootstepTracker`.

**Binary.** The shipped `Player::updateActionThread` is `bin:0x4a4ff0` (reached through the `"MaterialPropertyMap"` string at `bin:0x720bac`, xref `0x4a524b`) and equals
stock where it matters: `isGhost` (`this+0x40` bit 1), the trigger states, `PlayerData+0x3a8` (`decalOffset`) negated for the left foot, the ray down, the hit object's type
mask `& 4` (terrain), `mMPMIndex != -1` (`hit+0x324`) then the map entry and the puff gate (`rInfo.t <= 0.5` at `_DAT_0071c89c`, `mWaterCoverage == 0` at `this+0x69c`),
then the decal call (`PlayerData+0xbdc != 0`, `bin:0x5eae00`), outside the puff's condition, then `bin:0x4a2a20` (`playFootstepSound`).

## The decal manager (stock `DecalManager`)

`decalManager.cc`: `smMaxNumDecals = 256`, `smDecalTimeout = 5000` (`:17-18`); `addDecal` with a scale (`:246-281`) ignores a print whose forward axis has `dot(rot, normal) >= 0.98`,
frees the oldest decal at the cap (`:257-262`), builds `vecX = rot x normal`, `vecY = normal x vecX`, both normalised, scaled by `scale` and by the half sizes `sizeX`, `sizeY`,
around `pos + normal * 0.008`, with corners `+X+Y`, `+X-Y`, `-X-Y`, `-X+Y`. `prepRenderImage` (`:301-326`) frees a decal older than the timeout and fades one in its last quarter,
`fade = 1 - (age - 3750) / 1250`. `renderDecal` (`:363-392`) draws each as a quad with texture coordinates `(0,0) (0,1) (1,1) (1,0)`, alpha test `GL_GREATER 0.1`, blend
`SRC_ALPHA, ONE_MINUS_SRC_ALPHA`, depth mask off, colour `(1, 1, 1, fade)`.
**Botzin's values are the stock defaults**: the registration of `$pref::Decal::maxNumDecals` and `::decalTimeout` (strings `bin:0x7450c0`, `0x7450a0`; the registration at `bin:0x5e9cf0`)
binds the globals `bin:0x904038` (initial value `0x100` = 256) and `bin:0x90403c` (`0x1388` = 5000), and `$pref::decalsOn` is `bin:0x904034` = 1 (read from the unpacked image's initialised
data); no script sets any of them (`grep -rn "Decal::" work/scripts` is empty). `HYPOTHESIS`: the binary's `addDecal` and `renderDecal` equal stock (their call site and the globals match; the bodies were not decompiled).

## The datablocks

| Block                               | Value                                                                                                                                                                        | Source                          |
| ----------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------- |
| `LightMaleFootprint`                | `sizeX 0.125`, `sizeY 0.25`, `~/data/shapes/player/footprint` (16 x 32, RGBA)                                                                                                | `player.cs:541-545`             |
| `FootPrint_g2_01`                   | `sizeX 0.125`, `sizeY 0.25`, `footprint_g2_01` (16 x 32)                                                                                                                     | `player.cs:546-550`             |
| `FootPrint_g2_02`                   | `sizeX 0.25`, `sizeY 0.25`, `footprint_g2_02` (32 x 32)                                                                                                                      | `player.cs:551-555`             |
| `DefaultShape` (every `BotNNShape`) | `DecalData = LightMaleFootprint`, `decalOffset 0.25`, `footPuffEmitter = LightPuffEmitter`, `footPuffNumParts 10`, `footPuffRadius 0.25`, `dustEmitter = LiftoffDustEmitter` | `player.cs:631-636`             |
| `BotG201Shape`, `BotG202Shape`      | `DecalData = FootPrint_g2_01` / `_02`, `decalOffset 0.25`                                                                                                                    | `player.cs:847-848`, `:862-863` |

The sizes are half sizes: a `LightMaleFootprint` print is 0.25 m wide and 0.5 m long.

## The foot puffs and the lift-off dust never play

- A puff needs a `MaterialPropertyMap` entry for the terrain's first material: `tBlock->mMPMIndex[0] != -1` (`player.cc:2100-2105`). `TerrainBlock` sets that index by name from the map
  (`terrData.cc:836`, `getIndexFromName`, else -1). The map object exists (`main.cc:319`) but is filled only by the console function `addMaterialMapping` (`materialPropertyMap.cc:7-17`), and no script of the
  game calls it (`grep -rn "addMaterialMapping\|MaterialPropertyMap" work/scripts` finds nothing; the terrain's materials are `stone`, `sand`, `dirty`, `asset-formats.md`). So the index is -1 for every
  terrain and `LightPuffEmitter`, `footPuffNumParts` and `footPuffRadius` are read and unused. (The same is why every step's sound is the default `FootHardSound`: `research/sounds.md`.)
  `HYPOTHESIS` for a build with other scripts; this is the shipped data.
- `dustEmitter` has **no reader** in stock `player.cc`: the field is declared (`:200`), registered (`:472`), packed (`:595-597`) and preloaded (`:351-353`) only. The binary agrees: `PlayerData+0xbe4`
  (`dustEmitter`; `decalData` is `+0xbdc`, `splash` `+0xbec`) appears in the field table (`bin:0x49f0d0`), pack and unpack (`bin:0x49fc94`, `0x49fcaa`), the constructor (`bin:0x4a8d90`) and the preload
  (`bin:0x4a95b7`, `0x4a95ec`), plus one coincidence in a GUI text parser (`bin:0x5595e8`). The vehicle dust functions (`bin:0x4bad60`, `0x4bb080`) read vehicle datablock fields (`+0x394`, `+0x3e0`), not the player's.
- So the port draws no puff and no dust, by design. Frames for them do not exist because the original does not draw them (no Proton launch was made; it would show nothing).

## In the port

- `render-kit/effects/footprints.ts` (the kit; since T-386 `SHAPE_FOOTPRINTS` and the step, `createFootprintSteps`, are in `scenes/match/effect-triggers.ts`): the datablock table (`DECAL_BLOCKS`, `SHAPE_FOOTPRINTS`), `decalCorners` (`addDecal`'s geometry), and `createFootprints` (the step: `createFootstepTracker` over each bot's `bodySequence` and
  `bodyPosition`, the foot, the ray, the print). It uses the snapshot's `prev` pose: `getRenderTransform()` inside `processTick` is the last drawn frame's, which ends at the previous tick (`HYPOTHESIS`).
  A bot on a static shape or off the ground by more than the ray (2.01 m) leaves nothing: the ray is the simulation's terrain-only cast.
- `render-kit/effects/decal-queue.ts`: the 256-slot ring and the 5000 ms timeout, no allocation; `decalFade`.
- `render-kit/effects/decals.ts`: one `BufferGeometry` of 256 quads per texture, written in place on a step; the fade is on the GPU (a clock uniform minus a per-vertex birth time), alpha test 0.1, depth write off,
  `MeshBasicNodeMaterial` with the default colour graph and the scene fog (a world material of the Classic row 2 audit). A frame with no step touches no buffer; the pool is fixed, `reset` clears it (a restart).
- Sim: `botzin_sim_cast_terrain_ray` and `botzin_sim_cast_terrain_ray_normal` (`packages/sim/src/ffi.rs`), read-only exports over `TerrainWorld::cast_ray`; `Container::castRay` with the engine's mask excludes `TSStatic`
  (`bin:0x5fbff0`). No state, schema or hash change. Test: `tests/ffi.rs` `the_terrain_ray_export_hits_the_terrain_and_misses_the_sky`.
- Dev assets: `/__dev/player/footprint*.webp` (`astro.config.mjs`; `work/converted/data/shapes/player/footprint.webp` from the asset pack, the two G2 images converted with ImageMagick: lossless WebP).
- Tests: `decal-queue.test.ts` (cap, timeout, fade), `footprints.test.ts` (every value equals `player.cs`; quad geometry and corner order; left and right feet; heading; the ray's reach; a slope; G2 decals; reset).

## Frames (`work/t-185/frames/`, agent-browser, 960x540, `?match&debug&clock=manual&camera=...`, W held)

- `dbg2-b.png`: a debug view (the colour replaced by red times the texture's alpha, a one-off edit, reverted) of the newest print, showing the footprint's shape on the slope.
- `near-b.png`, `trail-c.png`: the real material, a bot walking up the starting slope: the prints are dark, 0.25 x 0.5 m, on dark ground, so they are faint (the texture's colour is dark grey at 75% alpha).
- `first-a.png`: the match start. No frame of the original exists under `work/*/`; no Proton launch was made.

## Measured on the original (T-185 attempt 2, iceland.mis)

`work/t-185/original/` (`provenance.md` lists every patch and write: a pink variant of the decal draw patched into a working copy, a walk script, gdb reads). The snow map is `iceland.mis`
(`script:base/missionList.cs` num 7; terrain materials `snow`, `snow_rock`, `icecrack` in `iceland.ter`; sky `sky_iceland.dml`). Three walks (snow, snow_rock, icecrack), each real then pink, a bot walking +y at 5.55 m/s.
A breakpoint on `DecalManager::addDecal` (`bin:0x5eae00`) read each call: 19 prints, `prints.csv`.

| Fact                                                           | Measured                                                                                                                                                                                                                                      | Port                                                                                                                                                                                    |
| -------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Foot offset from the bot (`mRenderObjToWorld`, `Player+0x168`) | **side +-0.2500** (right foot +, left -), **forward 0.0000**, in all 19 prints                                                                                                                                                                | `footprints.ts` `print`: `+-offset` along the right axis, nothing forward. Probe on world_1: prints at -0.246/+0.254 from the previous tick's pose (`port-steps.jsonl`), forward 0.0007 |
| Call arguments                                                 | `pos` = ray hit, `rot` = (0, 1, 0) (column 1 of the transform; the pointer argument), `normal` = the terrain normal (three floats by value; stock order `addDecal(pos, rot, normal, scale, data)`), scale (1, 1, 1), `LightMaleFootprint`     | same                                                                                                                                                                                    |
| Stored corners                                                 | centroid = hit + normal * 0.008; half sizes 0.125 across (vecX) and 0.25 along (vecY); vecX along the bot's right axis tilted with the slope                                                                                                  | `decalCorners` reproduces the 3 stored decals read from memory to **3.05e-5 m** (`parity.ts`)                                                                                           |
| Record layout                                                  | decalData `+0`, corners `+4..+0x30`, allocTime `+0x34`, fade `+0x38` (`bin:0x5eae00` decompile)                                                                                                                                               |                                                                                                                                                                                         |
| Lifetime and fade                                              | the oldest print was gone by about 4.9 s after its allocation; fades read 0.767 and 0.682 at about 4.0 s of age; counts 3, 2, 0, 0, 0 at 5.0, 6.5, 7.5, 8.5, 9.5 s after the walk start                                                       | `decal-queue.ts` (5000 ms, fade from 3750 ms)                                                                                                                                           |
| Cadence                                                        | prints alternate feet every 640-832 ms of sim time (64 ms sampler) at 5.55 m/s, 3.5-4.2 m between prints; a walk start leaves a print about 1.5 s after the placement as the run animation starts                                             | the port's `createFootstepTracker` (T-142); the port probe's bot stopped after two prints (not a walking test), so cadence is not re-measured in the port                               |
| Draw                                                           | `renderDecal` (`bin:0x5ea420`): `GL_MODULATE`, blend `SRC_ALPHA, ONE_MINUS_SRC_ALPHA`, alpha test `GREATER` 0.1, `glColor4f(1, 1, 1, fade)`, quad texcoords as stock                                                                          | `render-kit/effects/decals.ts`                                                                                                                                                          |
| Look                                                           | real: a dark-grey, translucent print (the texture's own grey at about 75% alpha) on any ground, faint on dark or sunlit snow, clearer on ice; pink variant (texture replaced by pink in its own shape): clear                                 | the port's real frames (attempt 1) are the same dark prints; the 95% look comparison waits for the snow map (T-197)                                                                     |
| Camera while walking                                           | a view matrix with identity rotation, at the bot + (-0.11, -4.63, +1.445) (snow), (-0.10, -4.62, +1.45) (snow_rock), (0.04, -4.44, +1.28) (icecrack); the prints land at the bottom of the frame, behind the bot, partly under the chat panel |                                                                                                                                                                                         |

**Placement does not differ from the port; no fix is needed for it.**

### By surface (owner question)

- **Rule (code).** Stock `Player::updateActionThread` (`player.cc:2062-2142`, binary `bin:0x4a4ff0` equal): the ray hits terrain, interiors or vehicles; **only a terrain hit gets a print** and nothing in the print depends on the terrain's material, texture, slope or the water: `addDecal(rInfo.point, rot, rInfo.normal, getScale(), decalData)` with one `DecalData` per bot datablock (`LightMaleFootprint` for every `BotNNShape`; `FootPrint_g2_01/02` for the G2 bots, `player.cs:846-848`). Variation by surface exists only through `MaterialPropertyMap` (puff colour and sound), which has no entry (no `addMaterialMapping` call). `addDecal` skips a print only when `dot(rot, normal) >= 0.98` (the heading nearly along the normal: a wall faced head on). A vehicle or interior hit plays the sound only; water does not stop the ray (the ray mask has no water), so a print under water would be placed on the bed; `HYPOTHESIS`, not walked.
- **Measured.** Snow (62, -292): prints placed, up-facing normals (0.04..0.18, -0.24..-0.07, 0.95..0.99). snow_rock (130, -308): placed on a 0.63-normal slope (tilted prints). icecrack (48, -256): placed on the ledge (normal (0, 0, 1)) and, where the foot's ray meets the ledge's drop, on the vertical face (normal (0.99, 0, 0.13), z 58.3): placed and stretched along the face. Every foot of every walk produced a print; no surface skipped one. The look is the same dark print on each (frames `icecrack-real.png` shows two dark prints on ice, `snow_rock-real.png` one on the slope).
- **Port:** the port's ray is the simulation's terrain-only cast (same rule); one texture, no per-material change (same). Nothing to change.

## Why the port's print was fainter on icecrack: the blend domain (T-209)

**Cause.** The original draws each print into its 8-bit, sRGB-encoded framebuffer with `glBlendFunc(SRC_ALPHA, ONE_MINUS_SRC_ALPHA)`: `out = dst * (1 - a) + texel * a` on the stored bytes,
`a = texelAlpha * fade`. The port's scene target is linear light, so the same dark texel (7, 7, 7) at alpha 150 to 191 weighed far less and the print came out paler. Not a texture, alpha,
count or placement difference. It is the same gap T-207 found for the wire wall (`research/mission-area-wall.md`).

**Evidence (the draw state, T-211 apitrace of `icecrack-real`, `work/t-211/original/icecrack-real/draws.tsv` and `calls.txt`).** The four decal draws are the `glBegin(GL_TRIANGLE_FAN)` at calls
18184246, 18184257, 18184268, 18184279, one per print, each `glColor4f(1, 1, 1, 1)` after it (fade 1): `GL_BLEND` on with `SRC_ALPHA, ONE_MINUS_SRC_ALPHA`, texture unit 0 `GL_MODULATE`
(unit 1 off), `GL_ALPHA_TEST` `GREATER` 0.1, `GL_LIGHTING` off, depth test `LEQUAL`, and no `GL_FOG` toggled in the frame (it is false at the terrain draw before them,
`state-summary.json`), so the print is unfogged. Nothing is drawn twice and the alpha is the datablock's: the same state as stock `renderDecal` (`decalManager.cc:363-392`), no Botzin difference
found in the draw path. (No REA decompile was needed: the per-draw GL state of the running original is the stronger evidence; `bin:0x5ea420` is `renderDecal`, T-185.)

**Pixel proof.** The original frame's pixel (379, 484), the print's most opaque texel (the footprint's peak alpha 191 at texel (7..8, 12), `footprint.png`): the ground there with no print is
(108, 145, 154) (`icecrack-pink/iso-none.png`, same terrain), the frame holds (32, 41, 44). The encoded blend of texel (7, 7, 7) at 191/255 gives (32.3, 41.6, 43.9); solving the frame for alpha over the
whole print gives a maximum of 0.759 (191/255 = 0.749) and a median of 0.574 (the interior's alpha 150/255 = 0.588). A linear-light blend gives about 77 for the green channel. Parity test:
`render-kit/effects/decal-queue.test.ts` (`decalBlend`, `DECAL_ALPHA_TEST`).

**Port.** `render-kit/effects/decals.ts` reads the frame drawn so far (`viewportSharedTexture`), encodes it, mixes the raw texel bytes (textures are `NoColorSpace`) by `texelAlpha * fade`, decodes, discards at
alpha <= 0.1, no fog, no fixed-function blend: the wall's method (`mission-area-wall.ts`). `HYPOTHESIS`: depth mask. The trace shows `glDepthMask` true at these draws where stock sets false; the four prints do not
overlap, so the port keeps depth write off and nothing visible changes.

**Result (800x600, v6 geometry, `work/t-209/`).** Same-frame attenuation (darkest 7x7 of the frame over the same pixels of the print-free ground; the original's from `iso-none.png`, the port's from a
capture with no prints): original 0.425, port 0.425, at the same pixel (375, 481). The print core as T-197 measured it (darkest 7x7 luma over the 80 px window's median, `work/t-209/core.py`): icecrack
original 0.362, port 0.536 before, **0.448** after; snow_rock original 0.350, port 0.358. The residual icecrack gap is the ground the window sees (the print sits in the bot's projected shadow: the port's ground
under the print is 124 with the shadow, 162 without it, the original's 134), not the print.

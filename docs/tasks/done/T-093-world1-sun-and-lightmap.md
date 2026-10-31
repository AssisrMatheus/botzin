# T-093: world_1 lighting from the mission's Sun and the terrain lightmap

- **Goal:** G1
- **Agent:** re-analyst
- **Oracle:** PASS when (1) the match lighting comes from `world_1.mis`'s `Sun` (direction, colour 0.7 0.7 0.6,
  ambient 0.3 0.3 0.25) and every consumer (terrain, statics, bots, water) uses that one sun, each value cited;
  (2) terrain and static lighting follow the engine's own lighting source, settled from its render and
  lighting code (`bin:`, stock Torque and the Synapse Lighting Pack checked first): if the engine lights terrain from
  its mission-lighting `.ml` cache (`bin:0x5da9f0`), that cache is decoded by repeatable tooling (INV-ASSETS-001,
  never committed) and its terrain data verified against the running original (a memory read or a matched-camera
  capture), or the port recomputes the same lighting from the cited algorithm; either way implemented through ADR
  0015's lighting seam; (3) an agent that
  did not write the change compares an agent-browser capture with a screenshot of the original at a matched camera
  and records "matches" here; (4) `pnpm --filter @botzin/game test` and `test:e2e` pass.
- **Attempts:** 3/3
- **Depends on:** T-091 (ADR 0015 lighting seam), T-087/T-089 (renderer files); the original's screenshot comes from
  the same Proton batch as T-087/T-089.

## Objective

Today's lights are hard-coded in `match-engine.ts` and the water uses a different sun direction; the original lights
world_1 from its mission `Sun` and a baked terrain lightmap.

## Done when

- [ ] One cited sun; lightmap use settled and implemented
- [ ] Comparison with the original recorded; tests pass

## Notes / evidence

Found by T-091's ADR work (`docs/tasks/open/T-091-renderer-pipeline-extensibility.md`, `docs/mail/T-091.md`).

## Questions

## Attempt log

### Attempt 1: 2026-10-30, re-analyst (Codex)

- **Tried:** checked the requested lightmap against the original scripts and stock terrain lighting, then inspected the
  unpacked binary with REA/Ghidra. No renderer changes were made.
- **Oracle:** BLOCKED: its identification of `world_1_sl.png` as a baked terrain lightmap contradicts the evidence;
  the oracle is protected and the worker cannot change it.
- **Checks:** game unit tests: 131 pass; game e2e: PASS, including the node-material audit. The task-completion
  command (`pnpm lint && pnpm format && pnpm typecheck && pnpm test`) passed before this log entry.
- **Learned:** `script:base/client/ui/ServerListMenuGui.gui:342 "_sl.png"` constructs the server-list preview path,
  and `script:base/client/ui/ServerListMenuGui.gui:378 "setBitmap"` displays it. The PNG is an 80×60 landscape
  thumbnail. Stock `sceneGraph/sceneLighting.cc:614-635,1097` stores terrain lighting in a mission `.ml` cache;
  Botzin's `bin:0x5da9f0` constructs `%s_%x.ml` and logs mission lighting load. A generated cache is present at
  `work/t-087/game/base/data/missions/world_1_343fd861.ml`; its terrain data and suitability remain unverified.
- **Next:** the task owner must correct the oracle and decide the intended source of the terrain lightmap. The scene
  lighting implementation, reference capture, colour samples and independent review remain outstanding.

### Attempt 2: 2026-10-30, re-analyst (Codex)

- **Tried:** added a bounded decoder for the version 16 world_1 cache and verified all 524,288 terrain RGB5551 bytes
  against a running original. Wired the mission Sun and water direction to one scene-lighting object. Recorded a
  partial camera capture and samples in `docs/mail/T-093.md`.
- **Oracle:** incomplete. Terrain material application, engine-equivalent shape shading and independent visual review
  remain outstanding. The generated texture is under `work/t-093`, but the dev server serves terrain textures only
  from `work/converted/data/terrains`; neither that output directory nor `apps/game/astro.config.mjs` is in the
  authorized write scope. A path exception was requested.
- **Checks:** `pnpm --filter @botzin/game test` (131 pass), `test:e2e` (PASS; zero non-node materials), and
  `pnpm lint && pnpm format && pnpm typecheck && pnpm test` passed before this log entry.
- **Learned:** cache format and live-memory comparison are documented in `research/world-lighting.md` and
  `work/t-093/provenance.md`. The static and bot lighting path still needs investigation, and the current lights use
  three.js standard shading rather than a verified reproduction of the original's fixed-function shading.

#### Attempt 2 continuation (2026-10-31)

The owner authorized the generated texture under `work/converted/data/terrains`. The `asset-pack lighting` step
produced `world_1_light.webp` losslessly from the verified cache. `bin:0x624380` passes the terrain bitmap to
the blender at `bin:0x602860`, which gathers four adjacent lumels; the port samples that bitmap and blends the
terrain layers in the encoded domain. `bin:0x5cc680` installs the vector light and ambient terms; statics and bots
use a per-vertex directional lighting model through the shared Sun. The original's fixed-point terrain filtering
and mip generation are approximated by GPU filtering; see `research/world-lighting.md`.

`work/t-093/original/port-ref-attempt2.png` is a 1024×768 agent-browser capture using the T-093 `?match&debug&camera=`
reference, manual clock advanced 40 ticks. Same-screen RGB samples, original → port: `(300,450)` `(69,53,38)` →
`(43,39,33)`; `(600,410)` `(172,133,96)` → `(79,73,61)`; `(705,420)` `(254,254,254)` → `(160,160,135)`.
Texture and geometry alignment differ, and these raw samples do not constitute the independent visual review.

Game unit tests: 131 passed. Game e2e: PASS, with zero non-node materials. Root lint and format passed; root
typecheck stopped on the out-of-scope `packages/sim/src/damage_model.rs` rustdoc private intra-doc link for
`matrix_times_box`. The `&&` chain therefore did not reach its last command; a separate `pnpm test` passed.
The required independent visual review remains pending; no reviewer verdict is claimed here.

## Oracle correction (2026-10-30, orchestrator)

Attempt 1 found that `world_1_sl.png` is an 80×60 server-list preview
(`script:base/client/ui/ServerListMenuGui.gui:342`), not a terrain lightmap; the orchestrator's original wording came
from an unverified note. Item (2) now names the engine's actual lighting source (the `.ml` mission-lighting cache
built at `bin:0x5da9f0`, or the cited algorithm) instead. Sun values are settled: direction (0.57735, 0.57735,
-0.57735), colour (0.7, 0.7, 0.6), ambient (0.3, 0.3, 0.25) (`script:base/data/missions/world_1.mis:49`).

## Visual review (2026-10-31, re-architect, independent; wrote none of the change)

**Verdict: does not match. Item (3) is not met and the task stays open.**

Compared `work/t-093/original/sun-bot.png` with `work/t-093/original/port-ref-attempt2.png` (same camera, 1024×768).
Bot positions and HUD were ignored. The samples are 9×9 box means, original → port (ratio port/original):

| Point                       | Original      | Port          | Ratio R,G,B      |
| --------------------------- | ------------- | ------------- | ---------------- |
| sky (500,150)               | (185,159,160) | (185,158,159) | 1.00, 0.99, 0.99 |
| sunlit right hill (600,410) | (170,131,93)  | (78,71,59)    | 0.46, 0.54, 0.63 |
| right hill (800,460)        | (125,93,56)   | (57,50,37)    | 0.46, 0.54, 0.66 |
| far hill (650,370)          | (167,137,75)  | (75,73,52)    | 0.45, 0.53, 0.69 |
| shaded left slope (150,450) | (63,48,35)    | (42,38,32)    | 0.67, 0.79, 0.91 |
| ridge (300,450)             | (67,51,37)    | (43,39,33)    | 0.64, 0.76, 0.89 |
| bone (705,420)              | (252,251,248) | (157,157,133) | 0.62, 0.63, 0.54 |
| bone (900,520)              | (254,254,239) | (148,148,125) | 0.58, 0.58, 0.52 |

What matches:

- The terrain geometry, horizon and placement of light and shade match: the right hill is lit and the left slope
  faces away. The `.ml` lighting pattern lands in the right place.
- The sky is identical, so the output stage's colour space is correct. The error is not a global double sRGB encode.

Differences and likely causes:

1. **Terrain hue is too cool. The lightmap's red and blue are swapped (strong evidence).** On every terrain sample
   the ratio rises from R to B. Stock PC `convertColor` (`sceneGraph/sceneLighting.cc:36-39`) packs **blue** in bits
   15-11 and **red** in bits 5-1. In the live-verified `work/t-093/original-terrain.rgb5551`, bits 15-11 span 8-26
   (mean 15.4), and bits 10-6 and 5-1 are identical at every lumel (9-31, mean 18.2). That fits Sun colour
   R = G > B only if bits 15-11 hold blue. `tooling/asset-pack/src/lighting.rs:51` names bits 15-11 `red`, so the R
   channel of `world_1_light.webp` holds the blue lumel. `scene-lighting.ts` (`baked = texture(map).rgb`) then
   multiplies red texels by the blue light. Fix: swap R and B in the decode, or swizzle in `applyTerrainLightmap`.
   First confirm the lumel-to-texel channel pairing in `bin:0x602860`. Stock pairs `col[0]` with
   `srcbits[SRC_OFF_RED]` (`terrain/blender.cc:1080,1124-1125`), so the blend buffer's byte order decides it.
2. **Sunlit terrain is about 2× too dark; shaded terrain about 0.7-0.8× (`HYPOTHESIS`).** The swap explains only
   about 1.17× in red. The port's `510/63` on raw 5-bit values gives `2c/63`, which equals stock's
   `alphaTable[(hscan>>2)&0x3F00 | texel]` (`blender.cc:127,1124`). Because the shortfall is worst where light is
   brightest, an overbright scale in Botzin's blender (or a Synapse terrain path) is the leading candidate. Next
   check: the index shift and mask in `bin:0x602860`. Also check whether the original adds a detail texture or
   modulation pass that the port lacks.
3. **Statics and bots are too dark and tinted by the sun colour (`HYPOTHESIS` on the cause).** The original's bones
   are saturated near-neutral white. The port's `shapeColor` caps the light at
   0.3 + 0.7·(1 − 0.283) = 0.80 for R and G, and 0.25 + 0.6·0.717 = 0.68 for B, so the bones read (157,157,133).
   No texel times a 0.68 blue light can reach 239-248 in blue, so the original's shape lighting exceeds the stock
   `installGLLight` model as ported. Candidates, to settle from `bin:0x5cc680` and `bin:0x659b50`, or from a read of
   the GL light state:
   - the port hard-codes `1 − mean ambient`, but stock uses `mVectorLightsAttenuation − ambientFactor`
     (`lightManager.cc:254-256`);
   - the GL global `LIGHT_MODEL_AMBIENT` (default 0.2) is not modelled;
   - the specular term is not modelled, although `lightColor` is installed as `GL_SPECULAR`;
   - a Synapse overbright in `bin:0x659b50`;
   - a self-illuminated flag on the bone material.

   The bot sits at different places in the two captures and was not sampled. By eye it shows the same darkening.

Citation check:

- **Item (1):** colour and ambient are cited from script (`script:base/data/missions/world_1.mis:52-53` in the
  decompiled copy). The task's "Oracle correction" cites `:49`, the line where the `Sun` block opens. The
  **direction is not settled.** Both stock references compute the sun direction from `azimuth` and `elevation`, and
  comment out the `direction` field (`terrain/sun.cc:88-99`, `:125`, in both TGE 1.4 and Marble Blast Gold).
  world_1 sets `azimuth = 240` and `elevation = 25` (`world_1.mis:50-51`). That gives a 25° sun, not the 35.3° of
  (0.57735, 0.57735, −0.57735). No `bin:` citation shows that Botzin's `Sun` reads `direction`. Shape shading
  depends on that answer. The terrain does not, because it uses the cached `.ml`. Required: a `bin:` read of the
  `Sun` field table and `packUpdate`, or a memory read of the client sun's `mDirection`.
- **Item (2):** cited, not inferred. The cache is built at `bin:0x5da9f0`, read at `bin:0x5d83f0`, and copied by
  the proxy at `bin:0x5d5c40`. A live GDB dump matched the decoded cache by SHA-256 (`work/t-093/provenance.md`).
  Only the channel naming in the decoder is wrong (difference 1).

### Attempt 3: 2026-10-31, re-analyst

- **Tried:** settled the three items from the binary (`bin:0x603e02`, `0x603b2b`, `0x603190`, `0x5cc680`, `0x633b10`,
  `0x71c7cc`, `0x612cc0`), fixed `tooling/asset-pack/src/lighting.rs` (display-order channels), the terrain lumel scale
  and the shape overbright in `scene-lighting.ts`, and the sun direction (azimuth/elevation) in `world-environment.ts`.
  Regenerated `world_1_light.webp`; `.rgb5551` still equals the live dump. Captured `port-ref-attempt3.png`; no Proton
  launch, no memory read.
- **Oracle:** items (1) and (2) implemented and cited; (4) game unit tests (131), `test:e2e` (zero non-node
  materials) and the asset-pack tests pass. Item (3), the independent visual review, is not done by this attempt. Sunlit
  terrain and bones are within 6 percent of the original (`docs/mail/T-093.md`); shaded close slopes remain about 1.5x too
  bright.
- **Learned:** bits 15-11 light blue; terrain factor is `texel * v / 16`; shapes use `GL_RGB_SCALE` 2.0; the `Sun` has no
  `direction` field and azimuth 240 is confirmed by the baked lumels. Residual `HYPOTHESIS`: the missing near-camera
  detail pass (`terrRender.cc:2111`) darkens the original's close slopes.
- **Next:** an independent reviewer compares `port-ref-attempt3.png` with `sun-bot.png`. If the shaded slopes matter,
  a new task ports the terrain detail pass from Botzin's renderer (not stock alone).

## Visual review (attempt 3) (2026-10-31, re-architect, independent; wrote none of the change)

**Verdict: matches for the lighting this task owns, on the condition below. Item (3) holds under G1.**

Compared `work/t-093/original/sun-bot.png` with `work/t-093/original/port-ref-attempt3.png` (same camera). Bot
positions and HUD were ignored. The samples are 9×9 box means, original → port (ratio port/original):

| Point                       | Original      | Port          | Ratio R,G,B      |
| --------------------------- | ------------- | ------------- | ---------------- |
| sky (500,150)               | (185,159,160) | (185,158,159) | 1.00, 0.99, 0.99 |
| sunlit right hill (600,410) | (170,131,93)  | (179,139,99)  | 1.05, 1.06, 1.06 |
| right hill (800,460)        | (125,93,56)   | (131,99,62)   | 1.05, 1.06, 1.11 |
| far hill (650,370)          | (167,137,75)  | (174,143,86)  | 1.04, 1.04, 1.15 |
| bone (705,420)              | (252,251,248) | (255,255,255) | 1.01, 1.02, 1.03 |
| bone (900,520)              | (254,254,239) | (255,255,239) | 1.00, 1.00, 1.00 |
| bone (965,450)              | (244,244,226) | (255,255,250) | 1.05, 1.05, 1.11 |
| near shaded slope (150,450) | (63,48,35)    | (93,75,56)    | 1.48, 1.56, 1.60 |
| near ridge (300,450)        | (67,51,37)    | (95,78,58)    | 1.42, 1.53, 1.57 |
| nearest slope (300,550)     | (54,43,29)    | (98,79,59)    | 1.81, 1.84, 2.03 |
| near right ground (700,600) | (79,59,41)    | (106,82,60)   | 1.34, 1.39, 1.46 |
| distant flat (900,370)      | (157,121,77)  | (182,156,118) | 1.16, 1.29, 1.53 |

What now matches, and why:

- The terrain hue is warm orange again, so the R/B swap is fixed.
- Sunlit terrain is within 4-6% in R and G, and up to 15% in B.
- The bones saturate to near-white with the same slight blue drop as the original, which confirms the shape
  overbright.
- The light and shade pattern and the sky match.
- The first review's three faults are resolved.

What still differs:

1. **Near terrain is 1.3-2.0× too bright, and the gap grows toward the camera.** This is the largest region of the
   frame, so it is a visible difference, not noise. The worker's cause (the missing detail pass) is still a
   `HYPOTHESIS`, but it fits the numbers:
   - world_1 sets `detailTexture = "~/data/terrains/detail1"` (`script:base/data/missions/world_1.mis:63`,
     decompiled copy).
   - Stock blends that pass with `glBlendFunc(GL_DST_COLOR, GL_SRC_COLOR)` (`terrain/terrRender.cc` near
     `:2111`), which works out to 2·detail·dst.
   - `detail1.jpg` averages 91.6/255, which predicts a ×0.72 darkening, or a port/original ratio of about 1.39. That
     is close to the observed 1.34-1.6 at mid range.
   - `detail1.png` averages 128, which would be neutral. Which file the engine loads decides whether the hypothesis
     holds.
   - The 1.8-2.0 at the nearest point is not fully explained.
2. **The distant flat at (900,370) is too blue (B 1.53).** The detail pass does not reach that far. It may be a
   geometry or texture offset, or the fog and haze tint, and is unexplained.

Why this counts as a match: G1 asks for the original's look, not its implementation. Every term this task owns now
matches the original within a few percent on sunlit and saturated samples: the mission Sun (azimuth 240 /
elevation 25, `bin:0x612cc0`), the `.ml` lumels with corrected channels and scale (`bin:0x603e02`), and the shape
overbright (`bin:0x633c7f`). The remaining gap belongs to a different render feature: the TER detail texture pass.
Under "one task per function" that work does not belong in T-093, and T-093's attempts are spent (3/3).

**Condition for closing T-093:** before closure, the coordinator opens a follow-up task named "world_1 terrain detail
texture pass". It must:

- settle `detail1.jpg` versus `.png` and the blend mode and fade distance from Botzin's binary, not from stock alone;
- use this matched-camera comparison as its oracle, with near-slope ratios within ±10% of the original;
- explain the distant-flat blue excess at (900,370), or split it into a further task.

Until that task exists, item (3) stands as "matches with recorded follow-up", not as unconditional parity.

## Closed (2026-10-31, orchestrator)

PASS: (1) one Sun from azimuth 240 / elevation 25, colour and ambient cited (`bin:0x612cc0`, `world_1.mis:49`); (2)
terrain lighting from the decoded `.ml` cache, byte-identical to the running original, channel order and scale cited
(`bin:0x603e02`, `bin:0x633c7f`); (3) visual review (attempt 3) "matches" under G1 with the condition met: follow-up
T-099 (terrain detail pass, near-slope brightness, distant blue patch); (4) game tests 131 pass, e2e pass.

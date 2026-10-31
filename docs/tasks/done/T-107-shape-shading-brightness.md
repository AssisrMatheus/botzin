# T-107: Weapon and bot shading brightness matches the original

- **Goal:** G1
- **Agent:** re-analyst
- **Oracle:** PASS when (1) the shading of DTS shapes (weapon and bot) is settled from the binary (`bin:`): light terms,
  the Synapse texture-environment scale T-093 applied (`bin:0x633c7f`, GL_RGB_SCALE 2.0) and whether it applies to
  mounted images, material/texture modulation; (2) at T-028's pose-1 and pose-2 cameras the cannon's and the bot's mean
  RGB over their silhouettes are within ±10% of the original's (`work/t-028/run/stop-6.png`, `run3/a3b-fire-fire1.png`
  vs port captures with the dev pose seam); (3) an agent that did not write the change records the comparison; (4)
  `pnpm --filter @botzin/game test` and `test:e2e` pass.
- **Attempts:** 2/3
- **Depends on:** T-028.

## Objective

T-028 attempt 3 found the cannon's silhouette matches (IoU 0.965) but the original is about half as bright (RGB
61,46,23 vs the port's 123,93,43).

## Done when

- [ ] Shape shading cited; cannon and bot brightness within ±10%; review recorded; tests pass

## Notes / evidence

`docs/research/bot-weapon-rendering.md`, `docs/research/world-lighting.md` (shape shading), `work/t-028/`.

## Questions

## Attempt log

### Attempt 1: 2026-10-31, re-analyst (Sonnet)

- **Tried:** (1) Static: `bin:0x633b10` (Synapse's `setupTexturing`; the `GL_RGB_SCALE` 2.0 at `bin:0x633c7f` is its detail-map branch, mode 5, stock `ts/tsMesh.cc:368-377`). (2) Four Proton launches (`work/t-107/capture.py`, derived from `work/t-028/capture5.py`; breakpoints and reads only, no writes; SHA-256 of the exe as in T-028): the setup call `bin:0x633b10` per shape instance (mode `[bin:0x9bd2d0]`, env mode `[bin:0x9bd2cc]`, detail level), the `glLightfv` call sites `bin:0x5cc7f8/0x5cc809/0x5cc81a` and the `glLightModelfv` at `bin:0x5ccdc5`, plus the bot's position. (3) Port: `shape-light.ts` (lumel under the object, `X * (0.2 + 0.8 N.L)`), `dynamicShapeColor` with a per-object uniform (`onObjectUpdate`), kind `dynamic` for bot and weapon, statics unchanged. (4) Port captures at T-028's two poses and T-093's camera, `work/t-107/measure.py`.
- **Findings:** the mode at the setup call was 4 (no scale) in all 40 calls, so T-093's mechanism is refuted; each object gets one sun-direction light, diffuse 0.8 X and ambient 0.2 X, X the lightmap colour under it (D = 164/255 for lumel 25, read at the bot's cell (262, 174)); global ambient (0, 0, 0). With no factor the port was 1.9 to 2.0 times too dark at both poses, flat over the brightness range, so the factor 2 stays (measured, mechanism `HYPOTHESIS`). Full record: `docs/research/world-lighting.md` "T-107".
- **Oracle (1)-(2):** port / original mean RGB over the intersection of silhouettes: pose 1 bot body 1.014 1.014 1.018, cannon 0.997 0.993 0.976; pose 2 bot body 1.009 1.005 1.008, cannon 0.984 0.977 0.954 (all within 5%, target 10%); bones at T-093's camera 0.952 0.955 0.954 (statics code path unchanged). (3) the independent comparison is not done (not mine to do): `docs/mail/T-107.md`. (4) `pnpm --filter @botzin/game test` 217 pass; `test:e2e` exit 0 (108 `ok` lines, `work/t-107/e2e.log`); `pnpm lint && pnpm format:check && pnpm typecheck && pnpm test` exit 0.
- **Next:** the orchestrator's independent reviewer; T-108 (the original's detail level at draw time was 0, not 2).

## Independent comparison (2026-10-31, re-architect; wrote none of the change)

**Verdict: FAIL on item (1); items (2), (3), (4) PASS.** The brightness match is real. The ×2 in it is fitted to the same frames
item (2) checks, and the binary has not settled it.

- **(2) Silhouette means, own masks.** My own script and masks, not `measure.py` (scratch `/tmp/t107rev/m.py`, `python -I`).
  Body = blue armour (hue 190-240°, s > 0.2) or neutral armour (s < 0.22), with the cannon box and the pose-2 sky cut out.
  Cannon = hue 15-45°, s > 0.45 inside a box around the hand. Port / original mean RGB:

  | Pose                                       | Surface  | Own masks (each image) | Intersection      | IoU   |
  | ------------------------------------------ | -------- | ---------------------- | ----------------- | ----- |
  | 1 (`stop-6.png` / `port/pose1.png`)        | bot body | 0.996 0.999 1.005      | 1.014 1.014 1.016 | 0.960 |
  | 1                                          | cannon   | 0.952 0.934 0.904      | 1.001 0.996 0.980 | 0.898 |
  | 2 (`a3b-fire-fire1.png` / `port/fire.png`) | bot body | 1.004 1.003 1.002      | 1.005 1.005 1.005 | 0.968 |
  | 2                                          | cannon   | 0.982 0.974 0.960      | 0.987 0.979 0.965 | 0.959 |
  - Every value is within ±10%. The worst is pose 1's cannon blue channel over each image's own mask (0.904): the port's
    cannon mask misses the rim at the top of the disc.
  - Side-by-side crops of the current captures agree by eye. `work/t-107/crop-pose1.png` and `crop-fire.png` were made before
    the ×2 went in (09:21 against the 09:25 captures), so they show a darker port. Do not use them as evidence.

- **Shape of the ×2 (new check).** At pose 1, X ≈ 0.87, so `2·X·(0.2 + 0.8 N·L)` goes above 1 on lit faces. If the ×2 sat in the
  light or material stage (clamped per vertex before the texel), the lit blue faces would come out up to 1.7 times darker than
  the port. In fact the red ratio over blue armour stays at 0.99-1.02 in every original-blue bin up to 220-255 (721 px). So the
  factor scales the texel product before the final clamp, as the port has it, and a factor in the light or material is refuted.
- **(1) Citations confirmed in the unpacked copy** (`work/unpacked/botzin.patch.exe`; the run's copy has SHA-256 `18a1eb2e…`):
  - `bin:0x5cc7f8`, `0x5cc809` and `0x5cc81a` push `0x1203` (`GL_POSITION`), `0x1201` (`GL_DIFFUSE`) and `0x1200`
    (`GL_AMBIENT`) through `[0x9021f0]`, with the diffuse scaled by three `fmul`s at `0x5cc7d3-0x5cc7e9`.
  - `0x5ccdc5` calls `[0x902210]` with `0xb53` (`GL_LIGHT_MODEL_AMBIENT`).
  - `0x633b10` compares `[0x9bd2d0]` with 5. The scale at `0x633c6f-0x633c79` is `0x8573` (`GL_RGB_SCALE`), set from
    `[0x71c7cc]` = 2.0.
  - The run files agree: mode 4 at all 176 setup hits over the four captures (none is 5); diffuse/ambient pairs (0.3325,
    0.0831), (0.5396, 0.1349), (0.6431, 0.1608), all A = D/4; statics (0.5017, 0.3); every `@@A` read (0, 0, 0, 1).
  - So the light terms, the T-093 scale not applying, and mounted images sharing the player's light set are settled from the
    binary.
  - **Not settled: the material/texture modulation, which the oracle names.** The ×2 is the quotient of these same two pose
    frames (`ratio-bins.txt`), and item (2) then checks the port on those frames. That makes it a fitted constant (one free
    parameter over two poses and three channels), and item (2) cannot confirm it. It agrees with T-093's ×2 for statics, which
    is also `HYPOTHESIS`.
  - The rules put screenshot comparison last, after a memory read. A memory read can answer this here, so the mechanism is
    required, not optional.
- **No regression on T-093, T-102 or T-103.**
  - At T-093's camera, `port/statics.png` equals the post-change `work/t-093/original/port-ref.png` (09:33) except the bot and
    the tick counter (6432 px, all inside the bot's box). The bones measure 0.952-0.955, as claimed.
  - I recaptured the current tree at T-103's camera (`camera=-150.9303,-275.8508,80.6000;…;90h`, scratch
    `/tmp/t107rev/t103cam.png`). Against T-103's accepted `work/t-103/a3-v1-on.png`, only 2259 px differ by more than 2, all in
    the bot's box (728-1023, 360-418). The rest of the frame has the same mean (115.96 100.64 85.55), so terrain, plants and
    statics are unchanged.
- **(4)** I re-ran `pnpm --filter @botzin/game test`: 263 pass, 0 fail. The count has grown since attempt 1. Bare `bun test`
  fails one test only because `agent-browser` is not on its PATH. `work/t-107/e2e.log`: 108 `ok`, 0 fail, exit 0.
- **To pass (1), at most one more read under Proton.** At the bot's mesh draw, read unit 0's texture environment
  (`GL_TEXTURE_ENV_MODE`, `GL_COMBINE_RGB`, `GL_RGB_SCALE`), either with a `glGetTexEnvfv` probe or by breaking on the 17
  `GL_RGB_SCALE` setters (`bin:0x633c6f`, `0x633ef4`, `0x634c93`, `0x636a85`, `0x65c258..0x65d35e`) and the `GL_COMBINE` setters,
  logging the last write to unit 0 before the draw. Cite the setter. Do the same for one bone static to close T-093's
  `HYPOTHESIS` too.
  - If it is 2.0 in combine mode, item (1) passes with no code change.
  - If not, the ×2 must be traced elsewhere (texture upload, a second pass) before the port keeps it.

### Attempt 2: 2026-10-31, re-analyst (Sonnet)

- **Tried:** the independent comparison's one memory read (`work/t-107/a2/capture2.py`, from attempt 1's `capture.py`; Proton, `flock work/.proton.lock`, own Xvfb `:152`, per-run game copy `work/t-107/a2/game`). Launch 1 died on a script bug before any read (`a2/run-launch1-bug.txt`); launch 2 produced `a2/capture.json`. At every `glDrawElements` of the mesh renderer (`bin:0x63a722`, in `bin:0x63a5d0`) it called the game's own GL getters (`[0x902114]` glGetTexEnviv, `[0x90210c]` glGetTexEnvfv, `[0x9021d0]` glIsEnabled, `[0x902098]` glGetIntegerv, `[0x902088]` glGetFloatv, `[0x9020c8]` glGetMaterialfv, `[0x902140]` glGetTexLevelParameteriv) for units 0-3 and the global lighting state, 16 dumps over frames 0 and 1 (bot, cannon, two other shapes). Then static: the setters of `GL_RGB_SCALE`.
- **Read (every dump, unit 0, active):** `GL_TEXTURE_ENV_MODE` = `GL_COMBINE`; `GL_COMBINE_RGB` = `GL_MODULATE`; source 0 `GL_TEXTURE`, source 1 `GL_PREVIOUS`, operands `GL_SRC_COLOR`; `GL_RGB_SCALE` 2.0; `GL_ALPHA_SCALE` 1.0; texture `GL_RGB8` 256 x 256 (bot 512 x 512); `GL_COLOR_MATERIAL` off; material ambient and diffuse (1,1,1,1); current colour white; `GL_LIGHT_MODEL_AMBIENT` (0,0,0,1); units 1-3 texturing off; blend, alpha test, fog off. (The `GL_COMBINE_ALPHA` probe used a wrong pname and was not read.)
- **Mechanism (`bin:`):** `bin:0x633b10` (mode 4 path) ends with `glTexEnvi(MODE, GL_MODULATE)` at `bin:0x6347bc` and calls `bin:0x65c570` at `bin:0x6347d1` (thunk `bin:0x40d8e6`, its only caller). `bin:0x65c570` sets `GL_COMBINE`, RGB `GL_MODULATE(GL_TEXTURE, GL_PREVIOUS)`, `GL_RGB_SCALE` = `[bin:0x71c7cc]` = 2.0 (`glTexEnvf` at `bin:0x65c602`), alpha `GL_MODULATE`. Every shape instance runs it, so the scale is the same for the bot, the cannon and the other shapes. T-093's `HYPOTHESIS` holds through this call, not through the mode-5 branch `bin:0x633c7f`. A scale in the light or material stage stays refuted (the reviewer's brightness-bin test; the read shows material (1,1,1), colour material off).
- **Port:** the fitted `SHAPE_OVERBRIGHT` is now `SHAPE_TEXENV_RGB_SCALE` = 2 in `shape-light.ts` with the cited read and setter, used by `shapeColor` (statics) and `dynamicShapeColor` in `scene-lighting.ts`; test in `shape-light.test.ts`. The shading arithmetic is unchanged (the constant moved and was renamed), so the brightness results of attempt 1 stand: bot body 1.01, cannon 0.95-1.00 at both poses, bones 0.95 (bones within 5%).
- **Oracle:** (1) light terms, scale mechanism and its application to mounted images: settled from the binary and a live read (`docs/research/world-lighting.md` "T-107"). (2) unchanged from attempt 1 and the independent comparison. (3) the independent check of the new read is not mine to do. (4) `pnpm --filter @botzin/game test` 264 pass; `test:e2e` exit 1, 4 FAIL lines (`work/t-107/a2/e2e.log`): three `[dev] materials` checks list two custom `MeshBasicNodeMaterial` with a null colour node, which are another agent's uncommitted nameplate meshes (`apps/game/src/renderer/nameplate.ts:237`, edited 09:52 during this run), and one real-time tick-rate check (63 ticks in 4070 ms, a timing check run while the machine was busy), none touching shape shading; the T-107 shape checks pass; `pnpm lint` is red only in other agents' `nameplate*.ts` files (my files lint clean).
- **Not closed:** the bones (T-093 statics) were not identified among the two other shapes read, but they go through the same `bin:0x633b10`; the cannon's and bot's later material groups were not read.
- **Next:** the independent reviewer re-checks item (1) against `a2/capture.json` and `bin:0x65c570`.

## Independent check of attempt 2 (2026-10-31, re-architect)

I wrote none of this change, and I did not launch the original. **Verdict: PASS on item (1).**

- **Static** (`work/unpacked/botzin.patch.exe`, SHA-256 `18a1eb2e…`, REA `--provider ghidra`, plus raw bytes at the file offsets):
  - `bin:0x65c570` sets the unit's environment in this order: `GL_TEXTURE_ENV_MODE` = `GL_COMBINE`, `GL_COMBINE_RGB` =
    `GL_MODULATE`, `SOURCE0` = `GL_TEXTURE`, `SOURCE1` = `GL_PREVIOUS`, both operands `GL_SRC_COLOR`, then
    `GL_RGB_SCALE`, then the alpha terms (`MODULATE`, texture and previous).
  - The scale is written at `bin:0x65c5ee-0x65c602`: `fld [0x71c7cc]`, `push 0x8573`, `push 0x2300`, `call [0x902668]`
    (glTexEnvf). `[bin:0x71c7cc]` holds `00 00 00 40`, which is 2.0f.
  - Its only caller is the thunk `bin:0x40d8e6`, and the thunk's only xref is `bin:0x6347d1` (`e8 10 91 dd ff`), inside
    `bin:0x633b10`.
  - **No branch skips the call.** `bin:0x633b10` takes no instance argument and has no early return. Its mode-5 and
    mode-6 blocks, the env-mode 1 and 2 blocks, and the 9 and 10 blocks all fall through or jump to `LAB_00634761`. That
    block runs unconditionally, and so does `glTexEnvi(MODE, GL_MODULATE)` followed by the call at `0x6347d1`.
  - Nothing in the function tells a mounted image from a player, so the scale applies to every shape that goes through
    this setup.
  - Small correction: `0x6347bc` is the return address of the glBlendFunc call. The glTexEnvi call returns at `0x6347d1`.
    This does not change the finding.
- **Data** (`work/t-107/a2/capture.json`, `run.txt`):
  - **How a draw is attributed.** Each draw goes to the ESI at the most recent `bin:0x633b10` entry. Bot and weapon are
    the `+4` instance pointers of the player's action thread (`+0x8ac`) and of the image thread (slot 0, `+0x370`), read
    at the start of each frame.
  - **The two sources agree.** Setup ESI equals both pointers (bot 75868656, weapon 69120112, two setup hits each per
    frame, all mode 4, return `0x649cb3`), so the attribution is cross-checked.
  - **Dumps.** All 1808 draws are at `bin:0x63a722`; there are 234 bot draws and 432 weapon draws over two frames. All 16
    dumps (6 bot, 6 weapon, 4 other) read active unit `0x84c0` with `GL_TEXTURE_2D` on. Unit 0 reads `0x2200`=`0x8570`,
    `0x8571`=`0x2100`, `0x8580`=`0x1702`, `0x8581`=`0x8578`, `0x8590/0x8591`=`0x300`, `RGB_SCALE` 2.0, `ALPHA_SCALE` 1.0.
  - **Control.** The heartbeat probe, taken outside any shape draw, read `RGB_SCALE` 1.0 and mode `MODULATE`. So the
    probe can tell the two states apart, and the 2.0 belongs to the draws.
  - **Probe bug, harmless.** The `0x8570` key is the wrong-pname `COMBINE_ALPHA` probe the worker reported. It does not
    affect the RGB terms.
  - **Provenance.** The run injected a script (equip `SingleCannon`), allocated a scratch buffer, and switched and
    restored the active texture unit for the per-unit reads. All three are listed in `run.txt`. None of them writes texture
    environment state.
- **Code.**
  - `apps/game/src/renderer/shape-light.ts:16-27` defines `SHAPE_TEXENV_RGB_SCALE = 2`, citing the read and the setter.
  - `scene-lighting.ts:165` (statics) and `:207` (dynamic: bot and weapon) apply it as `texel * light * scale`, clamped.
    That matches GL_COMBINE MODULATE with RGB_SCALE, where the clamp comes after the scale.
  - No `SHAPE_OVERBRIGHT` or other fitted shape factor is left in `renderer/`. The other `.mul(2)` hits are terrain
    detail, water and `nameplate.ts` (another worker's file).
- **Left open (outside item 1):**
  - No bone static was among the "other" dumps. It goes through the same unconditional call, so T-093's statics factor is
    now settled statically, but not by a read.
  - Item (4) is still open: `test:e2e` is red on the nameplate files, and that run is not mine to do.

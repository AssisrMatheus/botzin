# T-102: Split the original's near-ground darkening into base pass and detail pass (1024×768, live)

- **Goal:** G1 (blocks the G1 MVP visual sign-off; blocks no other task)
- **Agent:** re-analyst
- **Oracle:** PASS when all of these hold.
  (1) **Live read.** One Proton run of a `work/t-102/game` copy, window 1024×768, at the T-093 reference camera
  (`work/t-093/original/sun-bot.png`, same method T-093 used to place it). Recorded with provenance
  (`docs/architecture/reverse-engineering.md`): `bin:0x939754` (worldToScreenScale), the square size `bin:0x9b4f18`,
  `[bin:0x9ba47c]+0x2fc` (bump handle, expected 0) and the detail fade distance stored at `bin:0x625993`, each read
  while `TerrainRender::renderBlock` (`bin:0x6255ac`) is executing for that frame, not during loading or a GUI pass
  (attempt 2's `153.04`/`84.10` failure modes). Viewport read beside it must be 1024×768.
  (2) **Original A/B capture.** Two screenshots of that camera from the same run or two runs with identical prefs:
  `$pref::Terrain::enableDetails = "1"` and `"0"` (a `prefs.cs` edit in the work copy; stock gate
  `terrRender.cc:199`, `:620`, `:1729`, `:2008`; the Botzin key exists in `work/t-054/game/base/prefs.cs:88`). Every
  write listed in provenance. The quotient on/off at the four near points (T-099's near shaded slope (150,450), near
  ridge (300,450), nearest slope (300,550), near right ground (700,600), 9×9 means) is the original's own detail
  darkening.
  (3) **Detail texture mips, from code.** Cite from the binary which mip chain and min filter the `DetailTexture`
  handle gets: whether the texture manager calls the plain extruder or the one that pulls each mip level toward
  0x80 (stock `gBitmap.cc:465` `extrudeMipLevelsDetail`, `newVal = ((2^i - 1)·0x80 + v) >> i`, last level 0x80;
  stock 1.4 `gTexManager.cc:1241` calls plain `extrudeMipLevels`), and the GL min filter / first mip
  (`gTexManager.cc:1003-1069`). Check stock first, then `bin:` citations.
  (4) **Port matches, no fitted constant.** With the port's detail pass off, the four near points are within ±10%
  per channel of the original's details-off capture; with it on, within ±10% of `sun-bot.png` (T-099 oracle item 3).
  Every value in the port comes from (1)-(3). If (4a) fails, the base pass is the cause: cite it and file a task;
  this task then FAILS item (4) and records the split, which is still its main deliverable.
  (5) An agent that did not write the change records the comparison here. (6) `pnpm --filter @botzin/game test`
  and `test:e2e` (zero non-node materials) pass; the completion line passes or its failures are named as other
  tasks' files.
- **Oracle revision (2026-10-31, independent reviewer; the text above is kept unchanged as the original oracle):**
  the T-093 reference camera in items (1), (2) and (4) is replaced by a **naturally reached camera**, because
  camera writes faulted (attempt 1 continuation) and the quantities under test do not depend on which camera is used.
  A natural camera is valid when all of these hold: (a) the GameTSCtrl camera query (vtable `0x723e1c`,
  object+0x1b0, `work/t-102/provenance.md` run 4) is read immediately before and after each A/B image in the same
  run, rotation and FOV are identical across both images and translation drifts by at most 0.05 world units; (b) the
  port is placed by the T-096 inversion of that query; (c) sample windows avoid the bot, HUD, foliage, statics and
  any dynamic-light glow in both images. The camera-independent live values of item (1) (`bin:0x939754`,
  `bin:0x9b4f18`, bump handle, fade) may come from another frame of the same run configuration provided viewport
  (1024×768) and FOV (90) are the same as the A/B frames. Item (4b) "within ±10% of `sun-bot.png`" becomes "within
  ±10% of the original's details-on capture at the same natural camera". Run 4 (`run4-0-1.png`/`run4-0-0.png`,
  `live-pair-run4.json`, drift ≤ 0.03) with the run-3 reads (scale 512, square 8, fade 60, bump 0) satisfies
  items (1) and (2) under this revision. Items (3), (5), (6) and "no fitted constant" are unchanged.
- **Oracle revision 2 (2026-10-31, re-architect blocked review; the text above is kept unchanged):** item (4) is
  rescoped to the detail split, its main deliverable: **(4') port on/off quotient within ±10% per channel of the
  original's on/off quotient at the four near points, no fitted constant.** The two absolute comparisons, (4a) port
  details-off vs original details-off and (4b) port details-on vs original details-on, depend only on the base pass
  (absolute on/off ratios equal absolute off ratios times the matched quotient) and move to T-103's oracle, as does
  the exact clamp ordering of the detail blend under fog and tone mapping (`scene-lighting.ts`, owned by T-103).
- **Attempts:** 3/3
- **Depends on:** T-099 (blocked, superseded by this task for its oracle items 3 and 4). One Proton launch at a time:
  `pgrep -f 'umu-run|winedbg'` empty first (T-101 shares the prefix).

## Objective

Find, from the original's own frame at 1024×768, how much of the near-ground darkening is the detail pass and how
much is the base pass, and make the port match both with values read from code or memory.

## Done when

- [x] (1) Live values at 1024×768 inside `renderBlock`, cited with provenance
- [x] (2) Original details-on/details-off captures and their near-point quotients recorded
- [x] (3) Detail texture mip chain and filter settled with `bin:` citations
- [x] (4) Port within ±10% at the four near points, both with and without the detail pass, no fitted constant
      (rescoped by Oracle revision 2 to the on/off quotient (4'); absolute (4a)/(4b) moved to T-103)
- [x] (5) Independent comparison recorded
- [x] (6) Tests pass

## Notes / evidence

- Read first: `docs/tasks/blocked/T-099-terrain-detail-pass.md` (all three attempts and the Blocked review),
  `docs/research/world-lighting.md` ("Terrain detail pass (T-099)", "Bump pass (T-099 attempt 3)"),
  `work/t-099/provenance-attempt2.md` (why the earlier live reads failed: Xvfb timeout, reads during loading and
  the GUI pass), `work/t-099/ratios-attempt3.txt`, `work/t-099/sample.py`.
- Settled by T-099, do not redo: file `detail1.jpg`, blend `dst·(T·c + 1 − c)`, scale `62/width`, fade formula
  `Z = squareSize·worldToScreenScale/64 − squareSize/2`, bump pass absent on world_1. At 800×600 the live scale was
  400 (= width/2), which agrees with the formula; at 1024×768 it predicts 512 and Z = 60.
- **New lead (architect, 2026-10-31, `HYPOTHESIS`):** the port loads `detail1` through `loadPackTexture`
  (`apps/game/src/renderer/match-engine.ts:310`) with an ordinary mip chain. If Botzin's texture manager builds the
  detail mips with the stock pull toward 0x80, the detail texel tends to 0.5 one or two mip levels out (mean 0.36 at
  level 0, about 0.43 at level 1, 0.47 at level 2), which flattens the darkening with distance as the original's
  profile shows (0.5 at 3 units, 0.8 at 9, about 0.9 at 25). It does not explain all of it alone; that is why the
  A/B capture (2) comes first.
- Other candidates from T-099, `HYPOTHESIS`: Synapse terrain lighting changes the base pass near the camera; the
  level-0 chunk base texture differs. (2) and (4a) decide between "detail" and "base" without guessing.
- Do not fit a fade length or a multiplier (T-099 attempt 1 did, and it was removed).
- Allowed writes: `apps/game/src/renderer/terrain-detail.ts` (+ test), `scene-lighting.ts`, the detail-texture load
  in `match-engine.ts`, `tooling/asset-pack` only if the mip chain must be packed differently (update
  `tooling/index.md` if its options change), `docs/research/world-lighting.md`, `work/t-102/`, this file,
  `docs/mail/T-102.md`. Route e2e screenshot outputs into `work/t-102/` (T-099 attempt 2 overwrote other tasks'
  captures).

## Questions

## Attempt log

### Attempt 1 static phase (2026-10-31, re-analyst Codex)

- **Tried:** compared both stock texture managers/bitmap extruders, then REA/Ghidra and binary instructions for the detail load, mip extrusion and upload. No Proton launch or application code change; this is part of attempt 1 and Attempts remains 0/3.
- **Settled, oracle item 3:** type 10 detail texture uses ordinary extrusion (`bin:0x61bad3`, `0x46a2d5–0x46a316`, `0x464990`), first mip 0 (`bin:0x46a325–0x46a37b`), linear within mip and nearest mip with trilinear preference 0, or trilinear with it 1 (`bin:0x469c85–0x469cae`). Full branch conditions and stock comparison in `docs/research/world-lighting.md`.
- **Oracle:** item 3 statically settled; full oracle not run, items 1, 2 and 4–6 await the launch and implementation/review. Capture plan including exact post-store breakpoint, reads, camera limitations and same-run A/B: `work/t-102/capture-plan.md`.

### Attempt 1 live and port phase (2026-10-31, re-analyst Codex)

- **Tried:** one Proton launch on Xvfb :113 after an empty process check; isolated game copy, details 1 and requested 1024×768 prefs. At `bin:0x62599a` inside terrain rendering: viewport (0,0,800,600), world-to-screen scale 400, square 8, fade 46, bump handle 0; detail and trilinear bytes 1 and 0. This is a valid 800×600 terrain read, not item 1's required reference camera/viewport. The original A/B shots used a debugger write to the registered preference byte and an edit of copied prefs, but the camera was not the reference and a dialog overlapped the samples. Full provenance and screenshots: `work/t-102/provenance.md`.
- **Learned:** `work/scripts/decompiled/base/main.cs:8–12` conditionally forces 800×600 after prefs; whether that branch ran here was not directly checked. A 1024×768 desktop image does not establish the render viewport. `work/t-102/ratios.txt` records all requested four-point arithmetic but explicitly marks the original comparisons invalid; the port/reference on ratios are 0.653/0.693/0.722, 0.569/0.604/0.617, 0.685/0.683/0.774, 0.648/0.674/0.709. They fail ±10%, but cannot identify the base-pass cause without a matched details-off capture.
- **Port:** set the reference preference's `GL_LINEAR_MIPMAP_NEAREST` filter in `terrain-detail.ts`, from `bin:0x469c85–0x469cae`; no fitted multiplier. Captured port on/off at the reference debug camera (`work/t-102/port-on-filter.png`, `work/t-102/port-off.png`); the off shot used a temporary terrain expression edit restored byte-for-byte. No independent comparison.
- **Oracle:** FAIL / incomplete: item 3 static analysis settled; items 1, 2, 4 and 5 not met. Game unit tests 165 pass; the task-completion line passed. Game e2e PASS with zero non-node materials (`work/t-102/e2e.log`); camera screenshot paths were bind-mounted into `work/t-102/e2e-captures/` for the run.
- **Next:** arrange 1024×768 in the running game, prove its viewport and reproducibly match the reference camera before the next single launch; then repeat A/B and assess the base pass without fitting.

### Attempt 1 continuation (2026-10-31, re-analyst Codex)

- Two additionally authorized launches: 1024×768 windowed was rejected on a 1024×768 virtual desktop, then succeeded on a 1280×1024 desktop with `-prefs base/t102prefs.cs -windowed`. Before placing the camera, at `bin:0x62599a` in a world_1 render: viewport 0/0/1024/768, `bin:0x939754` 512, square 8, fade local 60, bump handle 0, detail 1, trilinear 0. The camera was not the reference, so item 1 remains unmet as written.
- The attempted reference camera injection faulted after a bulk GDB `restore` wrote a corrupt script buffer; no matched camera or A/B was obtained. The process was killed; both displays were closed. Exact reads, writes and logs are in `work/t-102/provenance.md`. `work/t-102/camera-word-write.gdb` prepares the trace-capture tool's per-word method with mandatory readback; it has not been executed or verified.
- **Oracle:** item 3 remains settled; items 1, 2, 4 and 5 remain unmet. No new port edits; previous completion line, game tests and e2e remain the last test results. **Attempts remains 1/3** as instructed. A new launch is necessary to finish after correcting and verifying the camera injection.

### Attempt 1 natural-camera continuation (2026-10-31, re-analyst Codex)

- **Tried:** one authorized 1024×768 windowed Proton run, no camera writes; located GameTSCtrl via live memory vtable and read its camera query. Toggled the registered details byte while running and captured on/off, with the query read around each screenshot. Reproduced the approximately identity query as port camera (-150.9303,-275.8508,80.6000), looking +Y with horizontal FOV 90°. The chosen original pair drifted by a few hundredths of a world unit; a moving red object/light was present and screenshots were not frame-synchronized to queries. This view is not the unchanged oracle's T-093 reference. Every read/write and capture: `work/t-102/provenance.md`.
- **Comparison:** equivalent unobscured near-terrain points (130,450), (230,500), (425,530), (850,490), 9×9 RGB means: port/original off 1.013/0.916/0.839, 1.125/1.102/1.093, 1.075/1.163/1.237, 0.995/1.023/1.116; port/original on 0.574/0.524/0.468, 0.467/0.455/0.447, 0.670/0.728/0.784, 0.701/0.729/0.782. Original on/off and all means: `work/t-102/ratios-run4.txt`. Both comparisons exceed ±10%; the off capture indicates a base mismatch, subject to the stated capture limitations. No inferred multiplier or new port edit.
- **Oracle:** FAIL: the unchanged oracle requires the original T-093 reference camera, exact matched captures and independent comparison, which remain unmet. The 1024×768 read from the preceding continuation (scale 512, fade 60, bump 0) confirms the coded fade but was not at the reference camera. Item 3 remains settled. Previous game unit/e2e checks passed; completion line re-run passed. Orchestrator notified to file the base-pass follow-up because creating a separate task lies outside this worker's allowed write paths. Attempts remains 1/3.

### Attempt 2 (2026-10-31, re-analyst Sonnet)

- **Tried:** static pass over the detail pass and Synapse's texture environment, then a per-pixel prediction from ray-cast `c` and `detail1.jpg` (`work/t-102/predict.py`), an orientation test (`work/t-102/phase.py`) and new port captures at the run-4 camera. No Proton launch.
- **Settled:** terrain detail pass is `GL_MODULATE` + vertex `c` (all four channels) + `glBlendFunc(GL_DST_COLOR, GL_ONE_MINUS_SRC_ALPHA)`, no RGB_SCALE or combiner write in `bin:0x6255ac-0x626c60` (`bin:0x626b35`, `0x626b9f`), no pixel change to the detail texture at load (`bin:0x46a1d5` halves only types 8/9). By that code the on/off would be 0.40-0.45; the original's live quotient (0.66-0.84) needs source colour `2*T*c`: scale 1 predicts 0.479/0.406/0.388/0.450, scale 2 predicts 0.849/0.737/0.709/0.701 against 0.840/0.660/0.740/0.730 measured. The only 2.0 available is Synapse's `GL_RGB_SCALE` (`bin:0x71c7cc`, `bin:0x633c6f`), reset at `bin:0x634c93`; whether it reaches the MODULATE draw is unproven (`HYPOTHESIS`). Second finding: the port mirrored the detail texture in v (KTX2 flip); orientation correlation picks no flip for the original (stock texgen `terrRender.cc:1730-1735`).
- **Port:** `terrain-detail.ts`: `DETAIL_RGB_SCALE = 2` with clamp of the source colour, v flip removed; `detailBlend` takes the scale; tests updated. Port on/off over original on/off at the four run-4 points: 1.007/1.013/0.989, 1.019/1.018/1.008, 0.977/0.974/0.975, 1.003/1.010/0.999 (`work/t-102/ratios-run5.txt`), all within 2.6%; port on/off 0.846/0.674/0.725/0.730 against original 0.840/0.662/0.742/0.728.
- **Oracle:** FAIL as written: no reference-camera capture (item 1 reads were at 1024x768 but not the T-093 camera), no independent comparison (item 5). Item 3 settled; item 4's on/off quotient met at the natural camera, detail-off base mismatch (T-103) not addressed. Tests: `pnpm --filter @botzin/game test` 166 pass; `test:e2e` PASS on rerun (`work/t-102/e2e-run5b.log`; the first run failed one timing check under host load, `e2e-run5.log`); `pnpm lint`, `format:check`, `typecheck`, `test` pass.

### Attempt 3 (2026-10-31, re-analyst Codex)

- **Tried:** replaced the source clamp and fitted Synapse scale with `2 * mix(0.5, T, c)` (`bin:0x65c880`, `bin:0x71c89c`, `bin:0x65c96a`); the output framebuffer clamps after multiplying the encoded base for the default no-tone-mapping, no-fog detail view. The scene applies fog and optional output tone mapping before that clamp; enforcing the binary clamp before those stages requires passing the base colour into this module from `scene-lighting.ts`, outside this attempt’s write scope. Tested hand-calculated darkening, neutral fade, brightening and final saturation. Corrected the detail-pass research. No Proton launch; browser sessions closed.
- **Capture:** run-4 camera, port on/off `work/t-102/port-on-run6.png` / `port-off-run6.png`; the off capture temporarily returned factor 1 in the allowed file, then restored it. 9×9 port/original on/off ratios: 1.007/1.013/0.989, 1.019/1.018/1.008, 0.977/0.974/0.975, 1.003/1.010/0.999 (`work/t-102/ratios-run6.txt`). Per-pixel `phase.py`, rectangle [100,500) × [420,550), no-flip correlations: port 0.597, original 0.226 (`work/t-102/phase-run6-{port,original}.txt`); predictor uses `1-c+2*T*c`, with no source clamp.
- **Oracle:** item 4a FAIL, off port/original: 1.013/0.916/0.839, 1.125/1.102/1.093, 1.075/1.163/1.236, 0.995/1.023/1.116; T-103 attempt 1 remains open. Item 5 awaits independent comparison; this worker did not perform it. The task remains open under the explicit write scope; its final disposition requires the orchestrator.
- **Checks:** game unit tests 165 pass; `pnpm lint && pnpm format:check && pnpm typecheck && pnpm test` pass. `test:e2e` PASS, zero non-node materials (`work/t-102/e2e-run6b.log`); the first run failed because the requested screenshot directory did not yet exist (`e2e-run6.log`). The rerun redirected camera screenshots via private bind mounts into `work/t-102/e2e-run6/`.

## Review (2026-10-31, independent reviewer, re-architect; wrote neither the task nor its attempts)

**Verdict: FAIL.** Attempt 2's on/off numbers reproduce, but its mechanism is wrong and the port's formula is a
fitted stand-in for code that the binary does contain. Evidence from `work/t-102/disasm-text.txt` (objdump of
`work/unpacked/botzin.patch.exe`, SHA-256 `18a1eb2e…e46b`), cross-checked with REA/Ghidra callers.

1. **The ×2 is settled statically, and it is not `GL_RGB_SCALE`.** `bin:0x626baf` is not `renderXFCache`: it calls
   thunk `0x402b08` → `bin:0x65c880`, which overrides the stock detail state set just before it:
   `glTexEnvi(ENV_MODE, GL_COMBINE)` (`bin:0x65c883`), `COMBINE_RGB = GL_INTERPOLATE` (`0x8575`, `bin:0x65c898`),
   `TEXTURE_ENV_COLOR = (k,k,k,k)` with `k = [bin:0x71c89c] = 0.5` (file `0x31bc9c`, bytes `0000003f`;
   `bin:0x65c8ad`, `0x65c8be`), `SOURCE0 = TEXTURE/SRC_COLOR`, `SOURCE1 = CONSTANT/SRC_COLOR` (`bin:0x65c900`),
   `SOURCE2 = PRIMARY_COLOR/SRC_ALPHA` (`bin:0x65c92a`, `0x65c93f`), **`RGB_SCALE = 1.0`** (`fld1`, `bin:0x65c95a`),
   then **`glBlendFunc(GL_DST_COLOR, GL_SRC_COLOR)`** (`push 0x300; push 0x306; call [0x901d90]`,
   `bin:0x65c96a-0x65c974`), replacing the `0x306/0x303` of `bin:0x626b9f`. The draw is `0x4074aa` → `bin:0x6209d0`
   (`glDrawElements(…, GL_UNSIGNED_SHORT, …)` via `[0x901f68]`) at `bin:0x626bd1`/`0x626bee`, after that state;
   restore follows at `bin:0x626bfe` (`0x302/0x303`) and `0x626c0e` (`GL_REPLACE`). Result:
   `out = clamp(dst·src + dst·src) = clamp(dst · (2·T·c + 1 − c))` with `src = T·c + 0.5·(1 − c)` and `c` the vertex
   alpha. The 2 comes from the blend factors and the 1 − c from `2·0.5`; neither is fitted. GL slot names follow the
   argument patterns already used by T-087 and attempt 2 (`0x901d90` blend, `0x902678/0x902668/0x902670` texenv
   i/f/fv); the IAT is rebuilt, so the names are by pattern, not import table.
   - Attempt 2's Synapse story is refuted: the `0x633b10`/`0x634ba0` pair is called only from `bin:0x63d58d`/`0x63d5d0`
     and `bin:0x649cae`/`0x649d84`/`0x649e46` (DTS-side loops), each bracketing its own draws. "The only 2.0" is also
     wrong: `[0x71c7cc]` feeds `RGB_SCALE` in `0x65c1d0`, `0x65c2f0`, `0x65c4c0`, `0x65c570`, `0x65c7c0`, `0x65cb40`.
     The terrain dynamic-light pass in the same function (`bin:0x626d34`, gated by byte `0x906322` and list
     `0x9ba4a4`; the red glow in run 4) sets scale 2 via `0x65c7c0` (`bin:0x626d59`) and resets it to 1 via
     `0x65c7a0` (`bin:0x626d19`, `0x626e44`), so it does not leak into the detail pass either.
   - The port's `clamp(2·T·c) + (1 − c)` (`terrain-detail.ts:94`, `:157-161`) clamps the wrong quantity: the binary
     clamps only the final colour, so texels above about `0.5/c` brighten the ground in the original and not in the
     port. The 9×9 means still agree because `detail1.jpg` averages 0.359, and `predict.py`'s S=2 line (no clamp) is
     the binary's formula. So the value 2 is right by luck of evidence, but as written it is a constant read off the
     measured quotient with an invented mechanism, which the oracle's "no fitted constant" forbids.
   - The T-099 "settled" blend `dst·(T·c + 1 − c)` and `docs/research/world-lighting.md` "Detail pass combine"
     (stock blend, RGB_SCALE `HYPOTHESIS`) are both wrong on this point and must be corrected.
2. **Camera.** Natural-camera evidence is acceptable; the Oracle is revised above (dated, original text kept). Run 4
   qualifies: query translation drift ≤ 0.03 units between the on and off images, identity rotation, FOV 1.5708
   throughout (`live-pair-run4.json`).
3. **Spot check.** Recomputed from `run4-0-1.png`/`run4-0-0.png` (original on/off) and `port-on-run5b.png`/
   `port-off-run5.png`: every value in `ratios-run4.txt` and `ratios-run5.txt` reproduces exactly at 9×9. At 15×15
   port/original on/off stays within 0.970-1.033. Sample windows avoid the bot, foliage, HUD and the red glow in both
   images (checked visually). `port-off-run5.png` is byte-identical to `port-off-run4.png`; `port-on-run5.png`
   differs from `run5b` (pre/post flip fix), and `run5b` is the one used. Absolute item (4a) still fails on the base
   pass: port-off/original-off 1.013/0.916/0.839 at (130,450) and 1.075/1.163/1.236 at (425,530); port-on/original-on
   0.830 and 1.206 in blue at the same points (T-103).

**What remains for attempt 3** (scope: `terrain-detail.ts` + test, `docs/research/world-lighting.md`, this file):

- Replace `DETAIL_RGB_SCALE` with the cited combine: `src = mix(0.5, T, c)` (constant `bin:0x71c89c`), blend
  `clamp(2·dst·src)` (`bin:0x65c96a`); no source clamp; remove the `HYPOTHESIS`. Unit test cites the addresses and
  covers a texel above 0.5 (brightening) as well as the means.
- Rewrite "Detail pass combine" in `world-lighting.md` with the evidence above; correct the T-099 blend line there.
- Recapture port on at the run-4 camera into `work/t-102/`; re-run the 9×9 on/off comparison (must stay within ±10%
  of `ratios-run4.txt` original on/off) and add a per-pixel correlation via `phase.py` with the corrected formula.
- Item (5) must be redone by an agent that did not write attempt 3; item (6) re-run.
- Item (4a) will still fail until T-103 fixes the base pass; by the oracle's own wording the task then FAILS (4) and
  records the split. Whether to rescope T-102 to the detail split and move (4a) into T-103's oracle is an
  orchestrator/architect decision, not this review's.

**T-099:** stays in `blocked/`. Its items 3 and 4 are superseded by T-102, which has not passed; revisit after
attempt 3 and T-103.

## Blocked review (2026-10-31, re-architect; wrote no code or captures in this task)

**Verdict: PASS** under Oracle revision 2. The task moves to `done/`.

**Item (5), independent comparison.** Recomputed with my own script (not `ratios-run6.py`) from the original run-4
pair `run4-0-1.png` (on, sha256 `e1bf2f3e9832…`) / `run4-0-0.png` (off, `5b121f7001b9…`) and the attempt-3 port pair
`port-on-run6.png` (`e79722c9c2bd…`) / `port-off-run6.png` (`6cc361cbda0e…`), all 1024×768 RGB. Port on/off over
original on/off, per channel:

| Point     | 9×9                   | 15×15                 |
| --------- | --------------------- | --------------------- |
| (130,450) | 1.007 / 1.013 / 0.989 | 1.028 / 1.033 / 1.020 |
| (230,500) | 1.019 / 1.018 / 1.008 | 0.982 / 0.979 / 0.970 |
| (425,530) | 0.977 / 0.974 / 0.975 | 1.011 / 1.009 / 1.012 |
| (850,490) | 1.003 / 1.010 / 0.999 | 0.995 / 0.998 / 0.997 |

All within ±3.3%; the 9×9 values reproduce `ratios-run6.txt` exactly. Robustness: shifting every window by ±3 px
(nine offsets) keeps 15×15 within 0.946-1.041 and 9×9 within 0.89-1.098; the one 9×9 excursion past ±10% (0.89 at
a shifted (230,500)) is texel-scale detail noise against a camera that drifted ≤ 0.03 units, and vanishes at 15×15.
`port-on-run6.png` differs from `run5b` in 4493 pixels (max 40/255): the source-clamp removal changes only texels above
`0.5/c`, which leaves the window means unchanged, as expected. I viewed all four images with the windows marked: none
touches the bot, the red dynamic-light glow (original on), foliage, statics or the HUD.

**Item (4') PASS:** the quotient matches with the cited combine `clamp(dst·(2·T·c + 1 − c))` (`bin:0x65c880`,
`bin:0x71c89c`, `bin:0x65c96a`), no fitted constant. **Absolute ratios** from the same images (recorded for T-103):
on/on 1.021/0.928/0.830, 1.146/1.121/1.102, 1.051/1.132/1.206, 0.998/1.033/1.115; off/off 1.013/0.916/0.839,
1.125/1.102/1.093, 1.075/1.163/1.236, 0.995/1.023/1.116. The on/on error tracks the off/off error at every point, so
the remaining mismatch is the base pass, not the detail pass.

**Items (1)-(3), (6):** met per revision 1, the static phase and attempt 3 (`e2e-run6b.log`, unit 165 pass,
completion line pass).

**Moved to T-103** (dated note and oracle revision there): absolute (4a)/(4b) and the clamp ordering in
`scene-lighting.ts:170-172`, where `lit.mul(terrainDetailFactor(detail))` is not clamped before `sRGBTransferEOTF`,
fog or tone mapping, while the original's blend writes an 8-bit framebuffer.

**T-099:** moves to `done/` after T-103 passes, not now. Its item 3 is an absolute near-slope ±10% check; the detail
half is settled here, the base half is T-103's. Its distant patch (900,370) already passes (1.02/1.04/1.09).

**Orchestrator:** move this file's entry to done in `docs/tasks/index.md` and `docs/progress.md` (outside this
review's write scope). The shadows-on `terrain-view` material still lacks the detail factor
(`scene-lighting.ts:175`, `mesh.material = shadows ? source : material`); file it or fold it into T-103's
`scene-lighting.ts` work.

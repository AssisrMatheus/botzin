# T-205: Classic water reflection as the original draws it

- **Goal:** G1
- **Agent:** re-analyst
- **Oracle:** PASS when (1) a unit or parity test reproduces, from the original's decompiled water render code, the
  vertex colour of the specular and environment passes for named inputs (eye, sun direction, `specularColor`,
  `specularPower`, `envMapIntensity`, the textures bound), each value cited to a binary address; and (2)
  `tooling/frame-compare` scores the water region of `work/t-185/original/frames/icecrack-{real,pink}.png` against a
  port frame from the same camera at 95% or better (within 24, HUD masked as in T-197). The region's rectangle is fixed
  before the run, and the mean luma of the glint area comes out within 5% of the original's (152 at (620,460), 153 at
  (780,560), T-197). The orchestrator runs the suites.
- **Attempts:** 0/3
- **Depends on:** T-197 (frames, tool and diagnosis). Filed by the owner on 2026-11-10; started the same day on the
  owner's go.

## Objective

The port's Classic water reflects the sun and the sky the way the original's code does, ported from the binary, not
tuned to the frame.

## Done when

- [ ] The original's water specular and environment passes are read in the binary and checked against stock
      `fluidRender.cc`, with any difference cited (address, constant)
- [ ] What the specular mask (`specularMaskTex`, `0x346ac0`) and the environment map bind on `iceland` and `world_1`
      is settled from code, not guessed. Today both are `HYPOTHESIS` (`water.ts:220-222`; `sky-water.md`, mission
      field `envMapTexture` not read by `WaterBlock`)
- [ ] Port updated in `apps/game/src/renderer/water.ts`, with parity tests of the ported terms
- [ ] The oracle's frame check passes on icecrack (real and pink); frames saved under `work/t-205/frames/`
- [ ] `world_1` water unchanged or re-blessed with the frames viewed and the reason stated (orchestrator)
- [ ] Suites pass (orchestrator)

## Notes / evidence

- **What the frames show (T-197, `work/t-197/frames/icecrack-real-side.png`).** The water beyond the icecrack ledge
  (surface z 59.2, `iceland.mis` `I:473-474`) accounts for 9-13% of the compared pixels that fail. The port draws a broad, near-white
  sun glint (luma 234 at (620,460), 189 at (780,560)). The original shows a softer sheen there (152, 153), with
  the sun at elevation 15 (`I:51`). This replaces T-197's proposed gap 2 ("Water specular on iceland").
- **Sun reflection, not a mirror (owner, 2026-11-10, as a lead).** The owner expects a sun reflection, not a mirror
  image of the bot. The binary agrees so far: its `WaterBlock` fields are the stock 1.3/1.4 depth-map set
  (`sky-water.md`), with no reflection-texture or render-target field. Its only "reflect" strings belong to the audio
  environment (`reflections` `0x347a50`, `reflectionsDelay` `0x347a00`) and a DTS material flag ("Used as a
  reflectance map." `0x346ce8`). A planar mirror reflection would need new evidence in the binary. Until then it is out
  of scope and `HYPOTHESIS` only.
- **Inputs on iceland** (`work/scripts/decompiled/base/data/missions/iceland.mis:473-510`): `specularColor` "1 1 1 1",
  `specularPower` 6, `envMapIntensity` 0.4, `envMapTexture = "fps/data/skies/sunset_0007"`. The engine has no field
  named `envMapTexture`; it has `envMapOverTexture` `0x346b00` and `envMapUnderTexture` `0x346ae8`. The same pattern
  exists on world_1 (`sky-water.md`).
- **Where to start.** Stock `fluidRender.cc:839-843` (specular vertex colour) and the environment pass. Find the
  matching functions in `work/unpacked/botzin.patch.exe` with REA (Ghidra), and check what the null specular mask and
  the null environment texture sample as in the original's GL path. Port only as much as a faithful port needs
  (ADR 0001).
- **Water region, fixed before the run (orchestrator, 2026-11-10):** T-197's attribution boxes `water`
  (`work/t-197/attribute.py`): icecrack-real (500,430)-(1024,675) (cut at the bottom bar), icecrack-pink
  (560,430)-(900,640). Score each by masking its complement plus the T-197 HUD masks: real `above=0,0,1024,430`,
  `left=0,430,500,245`; pink `above=0,0,1024,430`, `below=0,640,1024,128`, `left=0,430,560,210`,
  `right=900,430,124,210`.
- Reuse the original's frames in `work/t-185/original/frames/`; no Proton launch without the owner's approval.

## Questions

## Attempt log

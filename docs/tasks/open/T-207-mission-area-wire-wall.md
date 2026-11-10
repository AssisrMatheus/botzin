# T-207: Mission-area wire wall (`wire.png`)

- **Goal:** G1
- **Agent:** re-analyst
- **Oracle:** PASS when (1) the code that draws `wire.png` in the original is cited (address or script path and line),
  and a unit or parity test reproduces the wall's ported rule (placement on the area's edge, height, texture tiling,
  colour, blend, when it shows) for named inputs, each value cited to that code; and (2) `tooling/frame-compare` scores
  the wall region of the port frame against `work/t-185/original/frames/snow_rock-{real,pink}.png` at 95% or better on
  each (tolerance 24, shift 0, the T-197 HUD masks). The wall region is fixed here, before the run: T-197's attribution
  box `wire-wall` (590,50)-(1024,300) (`work/t-197/attribute.py`), scored by masking its complement
  (`above=0,0,1024,50`, `below=0,300,1024,468`, `left=0,50,590,250`) plus the HUD masks. The orchestrator runs the suites.
- **Attempts:** 0/3
- **Depends on:** T-197 (frames, tool, diagnosis)

## Objective

The port draws the mission-area wall the way the original's code does, once that code is found.

## Done when

- [ ] The code that draws `wire.png` in the original is found and cited; until then nothing is ported
- [ ] Port updated with parity tests of the ported rule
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

## Attempt log

# T-482: Modern shoreline motion and foam

- **Goal:** G1
- **Agent:** re-analyst, with a separate re-architect validator
- **Oracle:** Compare multiple frames of the same Swamp shore from a fixed camera. Land coverage must advance and retreat with the water surface. Foam must visibly break into patches around contact, with open water visible between patches. Inspect matching Modern frames on World_1 and Islands for legible banks, coherent foam scale and intact open water. Check the liquid tests, actual GPU shader compilation, and the repo completion line.
- **Attempts:** 2/3
- **Depends on:** T-461 liquid renderer

## Objective

Improve the Modern shoreline on Swamp and retain the character of the World_1 and Islands shores.

## Done when

- [x] The fixed-camera Swamp sequence shows run-up and retreat with procedural GPU foam.
- [x] World_1 and Islands pass visual review. Classic rendering and gameplay water height retain their existing behavior.
- [x] The implementation cites the techniques adapted from Garrett Gunnell and 2Retr0. The visual review records the Wind Waker and Warcraft references, including the Warcraft frame and GPU evidence.
- [x] A map can enable sparse animated foam out in open water. At the same camera and phase, switching the open-water control to zero removes those whitecaps and preserves the shore wash. Check an enabled map at its authored default and a calm map at its own default. Record the console command and matched frames.
- [x] Inventory every shipped map with liquid and record the chosen Modern settings with a rationale based on the liquid blocks and map context. Check authored defaults through the normal map entry point.
- [x] Independent validation passes.
- [ ] Repository-wide lint and format checks pass.

## Notes / evidence

The renderer worker owns the liquid shader, required inputs and controls, focused tests, and the governing water specification. Store capture provenance and comparison frames under `work/shoreline/`.

The local Warcraft references are retail captures. Frame 79782 shows Auberdine harbour foam in `p063_e9423_rt2.jpg` and the softer composited edge in `p065_e9571_rt0.jpg`. The water shader's shallow and intersection terms use separate depth inputs (`frame3532/shaders/ps_376804.txt`, lines 814–1011). The composite fades the water contribution with contact thickness (`ps_376189.txt`, lines 1488–1529). Frame 14144 shows the same shader family with an empty foam target in Stormwind Canals. Source exports are under `work/modern-rendering/rd/out/` in the main checkout. The research notes in `work/shoreline/wow.md` and `github.md` distinguish observed behavior from the port's stylization.

## Questions

None.

## Attempt log

- 2026-11-21. Dispatched reference research and implementation in the scoped worktree.
- 2026-11-21. Owner rejected the first rendered foam. The Swamp sequence shows broad lavender patches, and the Islands and World_1 comparisons show straight, bright segments along the bank. Sent the frames back for a thinner wash with irregular strands, open water between them, and a softer edge as each wave recedes. Requested a gameplay-scale view and a Swamp motion clip for comparison.

### Validation (2026-11-21, GPT-6.2 Astra, independent re-architect) — FAIL

- **Islands bank.** In the 1024×768 authored frame `work/shoreline/after/Islands/shore-0.png`, a broad white strip follows the cliff from the left bend across the middle and right bank. Only its outer edge breaks into lace. Against the same-phase `nofoam-0.png`, the mean RGB increase exceeds 35 levels for every pixel from y=375 through 438 at x=450 and y=360 through 422 at x=700. The gameplay frame shows the same white border. Break the contact strip along its length and expose the bank between patches. Recheck these two cameras while preserving the offshore crests.
- **Swamp and World_1.** Reviewed the 36 fixed-camera Swamp frames, the three matched shore/foam-off phases, the width comparison, World_1 before/after and all three gameplay views. Independently reproduced Swamp’s foam-centre rows 512 → 473 → 515 with `work/shoreline/measure.py`. With the signed bed and vertex displacement, the wash moves up the bank and recedes. World_1 retains the narrow bank and clear channel.
- **Offshore and defaults.** The frozen offshore pairs on Islands and iceland show broken crests, and Swamp at its authored default matches explicit zero. Reviewed the 36-frame Islands crest sequence. The Islands offshore camera excludes the bank and the saved Islands shore pair toggles the master `foamStrength`. At the existing Islands shore camera, capture the same phase with only `liquids.openWaterFoam` changed from −1 to 0. Show the bank wash survives while the offshore crests disappear.
- **Map scope and isolation.** The mission inventory agrees with the eight wet maps and nine WaterBlocks. Match scene selection feeds the per-map table and its values reach live uniforms. Captures show authored settings on Islands, swamp, world_1 and iceland. The world_3 sea, both acid maps and both world_4 magma blocks have authored rows and code-path evidence only. Classic skips the Modern hook and gameplay keeps the mission plane. Lava takes its own hook. Modern acid uses the shared foam shader with zero map gains and skips the extra bank swell. Explicit positive foam overrides can still affect Modern acid.
- **Sources.** Checked the pinned upstream fragment code for Gunnell’s roughness and 2Retr0’s summed cascade blend, the Wind Waker recompilation editor citation, Warcraft retail frame 79782 RT2 and its composite, and the cited frame3532 shader ranges. RT2 shows a continuous near-bank intensity gradient and the composite a much softer contact. Describe that observation in the specification. The broken graphic patches are the port’s art direction.
- **Checks.** `work/runs/3d800e7e-63921f0565431c88/t481-validation-unit-trio.result` reports 26 pass. On the same key, `shoreline-lint-links.result` reports “PASS doc-links check: 6839 citations in 1372 files, 409 Covers entries, 0 broken”. The worker’s native GPU log and five quality captures show 11/11 checks with zero GPU errors on NVIDIA Ampere. The GPU evidence is a capture log without a matching run-record result. The parent owns the repository completion line.

### Validation (2026-11-21, GPT-6.2 Astra, independent re-architect re-review) — feature PASS

- **Islands bank.** Compared the rejected full shore and gameplay PNGs with `work/shoreline/cliff/Islands/shore-0.png` and `wet/Islands/shore-00.png` under the same evidence directory. The revised waterline has exposed cliff between clusters. At gameplay scale the middle bank meets clear water and the foreground retains whitecaps. Recounting the previous validator's spans against each version's master-off frame gives 64/64 → 11/64 pixels above +35 mean RGB at x=450 and 63/63 → 0/63 at x=700.
- **Independent controls.** The cliff driver freezes the match camera and liquid clock at 0.8079 s. It captures authored foam, sets only `liquids.openWaterFoam` to zero for the shore-only frame, restores −1, then disables the master for the off frame. Inspected all three full PNGs. Shore-only retains the contact patches (17,139 pixels above +20 against master-off). Restoring offshore adds 31,986 pixels above +12 against shore-only, including distinct crests in the foreground.
- **Map coverage and regression.** Counted nine WaterBlocks across eight original missions and matched all nine to the normal match captures and their resolved settings. The four additional gameplay frames show broken sea crests on world_3, green acid on world_5 and metalworld_2, and both crusted magma surfaces on world_4. The new impact modulation has zero weight at the authored Swamp and World_1 amplitudes. Recomputed Swamp's earlier median contact rows of 512 → 473 → 515 and inspected World_1's clear channel. The change stays in the Modern render hook and leaves the gameplay plane and Classic path intact.
- **Attribution.** Opened retail frame 79782's p63 EID 9423 RT2 and p65 EID 9571 composite. The revised specification correctly describes the near-bank intensity gradient and the softer composited contact. It credits the port's broken silhouettes to its art direction and retains the Wind Waker, Gunnell and 2Retr0 references.
- **Records.** Recomputed the RTX 3070 keys and checked commands, logs and successful exits. Under `work/runs/3d800e7e-ada41da88a0fbedd/`, `t481-cliff-units.result` covers the liquid, water-reference and Modern-look suites (26 pass). `t481-review-links.result` reports “PASS doc-links check: 6839 citations in 1372 files, 409 Covers entries, 0 broken”. Including `--input work/converted` reproduces `3d800e7e-88e73e7e6426faba`. Its `t481-cliff-gpu.result` and `t481-cliff-quality.result` cover the native 2560×1440 liquid scene (4/4) and the shore/pools sweep from Classic through Ultra (11/11). Both logs identify NVIDIA Ampere and zero WebGPU errors.
- **Verdict.** PASS for the feature oracle. The parent owns the repository-wide closing checks.

Repository-wide typechecking, doc-links and tests passed on the final renderer (66/66 test tasks). Repository lint stops at four pre-existing ordering errors in the unchanged particle layer and world environment. Repository formatting also reports pre-existing drift.

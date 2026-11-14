# T-311: Port captures are raw sRGB, like the original's

- **Goal:** G1
- **Agent:** re-analyst
- **Oracle:** PASS when every port frame the harnesses score (`apps/game/e2e/map-capture.ts`, `classic.ts`, and any other
  harness that writes a PNG for `frame-compare`) holds sRGB values with no display colour management, on both adapters:
  a probe page draws a constant colour (for example `(0.2, 0.6, 0.6)` = sRGB `(51, 153, 153)`) on the WebGPU canvas and
  the scored PNG reads exactly that value on the RTX 3070 (`nvidia/ampere`) and on SwiftShader (a unit or harness test
  with run records); the original's capture path is shown to be raw sRGB too (`work/t-229/provenance.md`: Xvfb `:229`,
  `import -window root`, cited); and the game's renderer is not changed.
- **Attempts:** 1/3
- **Depends on:** T-306

## Objective

On the real GPU the agent-browser screenshots carry an embedded "Display P3 Gamut with sRGB Transfer" ICC profile, and
`map-capture.ts:578` / `classic.ts:605` keep the pixel values but drop the profile, so `frame-compare` reads P3 numbers
as sRGB (T-310 validation, 2026-11-14: unconverted `(82, 151, 152)` is sRGB `(51, 153, 153)` through that profile).
SwiftShader screenshots carry no profile. Owner (2026-11-14): captures of the port and the original take the same colour
path, both raw sRGB preferred.

## Done when

- [x] The original's capture path cited as raw sRGB (attempt 1: `work/t-229/run.py:32,43-44,95`, provenance lines 11, 34, 53, 89; PNGs have no iCCP)
- [x] Port captures read the probe's exact sRGB value on both adapters (test, run records) (attempt 1, `srgb-probe.ts`: `work/runs/707daf5-1629aea7f0996f9f/t311-probe-real`, `707daf5-68c796b24cbc83cd/t311-probe-swift`)
- [x] `map-capture.ts`, `classic.ts` and every scoring harness use it; renderer untouched (attempt 1 phase 2: the switches are in `browser.ts` `REAL_GPU_ARGS`, so every `createBrowser` harness gets them; `map-capture.ts` and `classic.ts` also refuse a profiled screenshot; `apps/game/src` untouched)
- [x] T-306's maps re-scored on the real GPU (one record per map) for T-310 and T-307 to read (attempt 1 phase 2, records below)

## Notes / evidence

- Two ways (pick by evidence, say why): force Chrome's output colour profile to sRGB for the harness browsers
  (`--force-color-profile=srgb` in `apps/game/e2e/browser.ts`; T-310 saw no effect from it in one probe: find why), or
  convert each screenshot to sRGB by its embedded profile before it is written and scored. Read the canvas texture
  instead of a composited screenshot only if neither works.
- Real-GPU Classic goldens (`work/t-091/classic-golden-rtx3070-*`) were blessed from P3-encoded screenshots; they will
  move, and re-blessing needs the owner (show both frames).
- Evidence: `work/t-310/out/probe7-real/`, `work/t-310/out/fix4-real-world_3/ship-bubbles.800.png`.
- Write paths: `apps/game/e2e/browser.ts`, `map-capture.ts`, `classic.ts` (only after T-274 reports: it runs Classic
  now), their tests, `tooling/frame-compare` if it must read profiles, `docs/architecture/validation.md` (capture
  colour rule), `work/t-311/`.

## Questions

## Attempt log

### Attempt 1: phase 1, the launch switch (2026-11-14)

Decision: **force sRGB output at launch**, not convert by the ICC profile and not (yet) the readback. Evidence, all in
`docs/research/screenshot-colour-srgb.md` and `work/t-311/` (`probe.ts`, `out/`):

- The profile appears only for an extended-range canvas (`rgba16float`, premultiplied, `toneMapping: extended`, what three.js
  makes of the port's HalfFloat `outputBufferType`); the default `bgra8unorm` canvas reads exact. T-310's earlier probes
  therefore did not exercise the same path. The whole screenshot is P3-encoded: a DOM `rgb(51,153,153)` swatch reads (82, 151, 152) too.
- `--force-color-profile=srgb` reached Chrome (`ps`) and changed nothing: Wayland `WaylandWpColorManagerV1` supplies the display
  space. `--disable-features=WaylandWpColorManagerV1` gives (51, 153, 153), no profile, gamut false, canvas and DOM.
- ICC conversion is not exact: (82, 151, 152) converts to (51.54, 153.09, 153.07), prototype read 52 for red (8-bit P3 is not invertible).
- agent-browser CLI `--args` replaces `AGENT_BROWSER_ARGS` (ps check), so `srgb-capture.ts` `srgbLaunchArgs` passes the whole real-GPU
  list plus the two switches (a copy of `REAL_GPU_ARGS`; phase 2 moves them into `browser.ts`).

Done: `apps/game/e2e/srgb-capture.ts` (+ `.test.ts`, 13 pass with `map-capture.test.ts`), `srgb-probe.ts`, and `map-capture.ts` (launches with
`srgbLaunchArgs()`, throws on a screenshot with an ICC profile, writes the PNG it scores by re-encoding). Oracle probe: real GPU PASS
`work/runs/707daf5-1629aea7f0996f9f/t311-probe-real`, SwiftShader PASS `work/runs/707daf5-68c796b24cbc83cd/t311-probe-swift`; control without
the switches FAIL `(82,151,152)` on the real GPU (`.../t311-probe-real-control`, run at key `707daf5-*` before the helper moved, same flags).
Game page: world_3 `ship-bubbles` on the real GPU no longer has a profile and means 59.4/128.4/143.2 vs SwiftShader 59.7/128.4/143.2
(profile frame 78.8/127.0/141.7): `work/t-311/out/game-real2`, record `t311-game-real-capture2` (before: `game-real`).

NOT done (phase 2, after T-274 reports): `browser.ts` (move the two switches into `REAL_GPU_ARGS`, export, drop the copy; this also fixes
`classic.ts` rows 4 and 7 and every harness using `createBrowser`), a profile guard in `classic.ts` screenshots, re-score T-306's maps on
the real GPU. Readback (`match.capture`) not needed; the HUD-mask check per map was not run. The other Done-when items stay unticked.

### Attempt 1, phase 2 (2026-11-14)

Changes: `browser.ts` exports `SRGB_OUTPUT_ARGS` and `REAL_GPU_ARGS` and the real-GPU list now ends with the two switches (SwiftShader and refusal
argument lists untouched, byte-identical); `srgb-capture.ts` lost the copied list and `srgbLaunchArgs` and keeps `hasIccProfile`/`assertNoProfile`;
`map-capture.ts` and `srgb-probe.ts` use plain `createBrowser({})`; `classic.ts` asserts no profile after both screenshots (rows 4 and 7:
`${prefix}.png`, `terrain-port.png`). Lint clean; `srgb-capture.test.ts` + `map-capture.test.ts` 12 pass. The "control without the switches" probe
(`--no-srgb`) was dropped with the helper; its phase 1 record stands (`work/runs/707daf5-cbc96f0698b7a9d7/t311-probe-real-control`, (82,151,152)).

Records (key prefix `707daf5-`; HEAD moved during the run, keys are per run):

- Probe, fresh: real GPU PASS `cbe42f690ee692f1/t311-probe-real`; SwiftShader PASS `cb1aff17db65c7de/t311-probe-swift` (both read (51,153,153), no profile).
- Real-GPU map re-scores (frames `work/t-311/maps/<map>/`, failing cells, T-306's real number in brackets): world_4 `e9fd5fae82a4df80` crater-rim 59 (119),
  masked-rect 0 (67), under-lava 0 (153), bridges-lava 46 (92); swamp `ae040e8a5a56e307` 10 (16), 98 (99), 10 (12), 0 (41); world_3 `1448200c9ff812c2`
  ruins-columns 17, ship-bubbles 5, ruin-high 0 (each 189); metalworld_2 `1587b3778c25e2dc` 11 (88), 2 (36), 40 (118), 95 (133); deadcolony `b95041237c5b8aa6`
  0, 40, 0, 23 (unchanged). Per map, under each of T-234..T-238.
- Classic rows 4 and 7, `--rows 4,7`: real GPU `95c440c1b083943b/t311-classic-real` 2/2 PASS (row 4: pose1 body 1.015/1.015/1.018, pose1 cannon 0.998/0.994/0.979, fire body
  1.013/1.009/1.012, fire cannon 1.012/1.014/1.028; row 7: 1.026/1.033/1.010, 1.075/1.060/1.052, 0.984/1.017/1.066, 1.016/1.013/1.058). SwiftShader
  `b91c2e8f37c56267/t311-classic-swift` 2/2 PASS (row 4 cannon 0.995/0.991/0.974, 1.009/1.011/1.027; row 7 1.024/1.030/1.008 ... 1.012/1.011/1.049). The T-307 blue excess
  (cannon 1.157, terrain 1.125 to 1.151) is gone on the real GPU with no change to the renderer: it was this capture colour path (confirms the T-307 `HYPOTHESIS`).
  Real and SwiftShader now agree within about 0.01 on every channel.

Not done / caveats: only one real-GPU Classic run (T-307 asks 3 in a row on one key: that is T-307's job). Classic was run while T-274 holds SwiftShader work, in
the tree with T-274's uncommitted `match-engine.ts`/`inspector.ts`. Real-GPU Classic row 1 golden is a readback and was not touched. HUD-mask check for the readback route not
needed. `docs/architecture/validation.md` capture-colour rule not yet written (owner-approved docs write path in the task; left for the validator or next worker: say the harness browsers
launch with sRGB output and a profiled screenshot is refused).

### Validation (2026-11-14, Opus re-architect) - PASS

- **Citations.** `work/t-229/run.py:32,43-44,95`: Xvfb `DISPLAY=':229'`, `WAYLAND_DISPLAY` dropped, `import -display :229 -window root`;
  all 28 `work/t-229/*/frames/*.png` have no iCCP (PIL). `renderer/webgpu.ts:35` `bufferType: HalfFloatType` matches the research note.
- **Oracle.** Re-ran the probe on the current tree: real GPU `work/runs/707daf5-72e98b247f1886b0/t311-probe-real` and SwiftShader
  `707daf5-42a185c661cd4969/t311-probe-swift`, both `PASS srgb probe`, canvas (`rgba16float`, extended) and DOM read (51,153,153), profile
  none, ADAPTER `nvidia/ampere` / `google/swiftshader`. Map and Classic records (`e9fd5fae…`, `ae040e8a…`, `1448200c…`, `1587b377…`,
  `b9504123…`, `95c440c1…` 2/2, `b91c2e8f…` 2/2) carry older keys only because docs changed afterwards: the last code edit
  (`classic.ts`, 21:03:36Z) precedes every one of their starts (21:05:14Z on), and T-274's `match-engine.ts` (21:02:13Z) was present in all
  of them. That diff only adds `startNodeFrame()` inside `match.capture` (the readback); map-capture and Classic rows 4 and 7 take screenshots
  and never call it, so it cannot have moved these records. Accepted as the re-score T-310 and T-307 read; not a substitute for T-307's 3-in-a-row.
- **Frames.** Classic row 4 `final.png` real (`evidence/2026-11-14T21-07-17-409Z`) and SwiftShader (`…21-07-37-283Z`): same look, means
  157.9/154.1/111.5 vs 157.7/153.7/111.3, no iCCP. Port|original pairs (montages `work/t-311/validator/`): world_3 ship-bubbles, world_4
  crater-rim, swamp under-fog, metalworld_2 dirigible-sky, deadcolony rocks-terrain: colour casts now match the original; remaining gaps are
  pose, bot model, HUD and fog, owned by T-234..T-238. No `work/t-311/maps/*/*.png` has an iCCP chunk.
- **Diff.** SwiftShader and refusal branches of `browserEnvironment` are untouched (only `REAL_GPU_ARGS` grew); the switches apply only on
  Linux real-GPU, so Windows and macOS launches are unchanged and an unknown `--disable-features` name is ignored by Chrome on X11; if any
  host still yields a profiled screenshot, `assertNoProfile` throws instead of scoring P3 numbers. The renderer (`apps/game/src`) is not
  touched by T-311. The guard covers every harness that scores PNGs (`map-capture.ts`, `classic.ts` rows 3/4/7); `camera`, `difficulty`,
  `presets`, `waiting-camera`, `run.ts` only save screenshots. Fragility to note: Chrome keeps only the last `--disable-features` switch, so a
  later caller adding its own would silently drop this one; the probe (and the guard) would catch it. `validation.md` rule 5 is accurate
  except two words: the switches are Linux real-GPU only, and only the scoring harnesses refuse a profiled screenshot (orchestrator to word it so).
- **Verdict.** PASS for phases 1 and 2. Readback comparison with `match.capture` not run (T-274 is changing `capture`); the probe on the
  renderer's canvas configuration plus real/SwiftShader agreement is the stronger evidence.

### 2026-11-14 orchestrator: closed

Validation PASS (phases 1 and 2). Moved to `done/`. validation.md rule 5 reworded as the validator asked.

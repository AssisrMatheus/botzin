# T-452: Modern validation base: scenes, levers, measurement (T-450 base phase 2)

- **Goal:** G1
- **Agent:** re-architect (phase worker); a separate re-architect validator judges
- **Oracle:** PASS when all of these hold, on one tree:
  1. `cd apps/game && bun test src/scenes/match/validation src/debug/perf-stats.test.ts src/render-kit/stack/sky-look.test.ts e2e/modern-frames.test.ts src/scenes/match/scene.test.ts src/scenes/match/match-params.test.ts src/scenes/match/resolve.test.ts src/pages/_page-params.test.ts`:
     0 fail (the still driver, the sink layout and poses, the render levers' identity defaults and binding, the perf
     numbers and a complete serialised record, the frame checks, the routing params).
  2. `pnpm --filter @botzin/doc-links start check`: `PASS ... 0 broken`.
  3. One narrow real-GPU smoke (owner, 2026-11-20: full harness runs happen in batches at the end, by the
     orchestrator): `cd apps/game && bun run e2e/modern.ts --scenes sink:world_1 --poses bot --no-triggers
     --perf-frames 120` (2560x1440, all-classic, adapter `nvidia/ampere`) ends `PASS modern summary`: the `bot` frame is
     drawn (mean luma >= 12, >= 50 % of pixels not dark) and `perf.json` is complete (Inspector GPU passes and frames,
     CPU frame ms, fps, draw calls, triangles, memory, render size equal to the requested size, adapter, graphics
     settings). The worker views the frame by eye.
  4. Doc-only for later batches (not this task's oracle): the default `e2e/modern.ts --compare-classic` run of the four
     sinks and `feature:caster` is the batch run's.
- **Attempts:** 1/3
- **Depends on:** T-451

## Objective

Every later Modern phase has scenes to validate in and numbers to read: a kitchen-sink scene per element family (one
scene parameterised by map), a feature-scene scaffold, render-side sky/sun/fog/wind/cloud levers, a serializable perf
snapshot and a harness that captures frames and timings per settings mix. No Modern rendering feature is built.

## Done when

- [x] Kitchen sink on world_1, swamp (thunderstorm), world_4 (lava), metalworld_2 (acid): the map's world, the
      tick-0 bots animating, a looping emitter, explosion and strike triggers, five named poses; no simulation tick.
- [x] Feature-scene registry (`?feature=<name>`) with the `caster` example.
- [x] `sky`, `fog`, `weather` render-side lever groups and the `sink` group, console-driven.
- [x] `window.botzin.perf.snapshot()` in debug sessions (match, sink, features).
- [x] `apps/game/e2e/modern.ts` with the lifecycle rules of the other harnesses.
- [x] Spec [`specs/game/scenes/validation.md`](../../specs/game/scenes/validation.md) with `Covers`; `scene-levers.md`,
      `match.md`, `specs/game/index.md`, `architecture/tooling.md` updated.
- [ ] Validator verdict.

## Notes / evidence

- **Routing without the shell.** The page loads only the match (`shell/Game.tsx`, out of scope), so the request rides on
  the match's params: `?sink` / `?feature=<name>` become `MatchDebugParams.devScene` (`pages/_page-params.ts`: one
  function and one spread, the only page change), `resolve` narrows it, and `createBody` in `scenes/match/scene.ts`
  hands the body to `scenes/match/validation/route.ts` behind `MODE !== 'production' && DEBUG_BUILD && ?debug`. The
  folder sits inside the match because of the lint zone ("a scene reaches another scene only through params and
  navigate") and it runs the match's composition, which `scene.ts` passes in (`MatchComposition`), so no import cycle.
- **No match simulation.** The sink runs `composeMatch` over the match's modules with the still driver: the real tick
  driver over a real session (so bots stand at the simulation's tick-0 places and ray casts work), whose
  `advanceBlock` returns the tick-0 snapshot without stepping. The frame still steps animation, effects, emitters,
  lightning and the camera. The lightning's own schedule runs on sim ticks, so strikes come only from the lever.
- **Looping emitter.** First tried as a second world-emitter set loaded after the match; its layer never passed the
  view test (`drawn 0` with live particles, cause not found within the attempt). Replaced by one more node in the
  map's own set (`readWorldEmitters` override): the map's first emitter datablock (swamp's `swampSmokeEmitter` on maps
  without one), 3 m east of the map's first spawn point (`content.maps.<map>.spawns[0]`), drawn by the match's path
  (`resources().worldEmitters` on swamp went from 4 to 5 nodes, `drawn 3`).
- **Content present** for all four maps in the worktree's links (`work/sim/dev/<map>/content.json`, `work/assets` `.ter`
  files): world_1 `WaterBlock` OceanWater; swamp `Lightning` + `WaterBlock` + 4 `swampSmokeEmitter`; world_4 two `Lava`
  blocks + volcano and magma smoke; metalworld_2 one `WaterBlock` (liquidType `OceanWater` in the content; the acid
  look is its texture) + 4 smoke emitters. deadcolony has the storm but no liquid, so swamp is the thunderstorm sink.
- **Classic unchanged.** The only Classic-path edits are `sky.cloudCover` (the cloud layer's `enabled` uniform is the
  lever's value, default 1, instead of the literal 1) and `sky.cloudSpeed` (speed times 1): identical numbers at the
  defaults. The match binds none of the new groups.
- **perf GPU source.** Per-pass GPU times come from the three.js Inspector's resolved frames (`RendererInspector.js`
  `resolveTimestamp`, r187); without `?inspector` the record says `source: 'none'` and why. The harness always opens
  `?inspector` and hides the DOM (HUD, Inspector panel) for its screenshots; the canvas HUD (radar, wind arrow) stays
  in the frames, as in the match.
- **Classic comparison** (adhoc run at 1280x720, `work/t-452/try2/`): the world_1 sink `sky` frame and the Classic
  match at the same `?camera=` were visibly identical but for the animated sign; the oracle run scores it.
- **Runs.** Oracle 3: `work/t-452/smoke.log`, frame and `perf.json` under `work/runs/<key>/modern/sink-world_1/`.
  Earlier partial full run, used as it is and not rerun (owner): `work/t-452/run1.log`, frames under
  `work/t-452/run1/<scene>/`, 2560x1440, all-classic, real GPU: 14/15 checks PASS; all four sinks drew every pose plus
  the explosion (and swamp's strike), the sink levers fired, their `perf.json` were complete (about 60 fps, GPU
  1.2 to 1.7 ms); the world_1 sink `sky` frame against the Classic match at the same `?camera=`: 99.74 % of pixels within
  12 LSB (mean difference 0.07). It ran the explosion 6 m in front of the bot (since moved behind it) and before two
  fixes: `feature:caster` drew but its perf record had no GPU passes and a 300x150 render size (the feature stage
  attached no Inspector and set no render-scale cap; both fixed after that run). A second full run (run2) was stopped
  on the owner's instruction before it reported.
- **Unverified on the real GPU after the last edits:** the four-sink run with the explosion behind the bot, the
  swamp/world_4/metalworld_2 sinks, `feature:caster` with the Inspector and the cap (its fixed perf record), and
  `--compare-classic`; all for the batch run.

## Questions

- 2026-11-20, for the orchestrator: as T-451's, `shell/Game.tsx` loads only `match` and builds `window.botzin` from a
  fixed key list. With a shell change to `loadScene(url.scene ?? 'match')` and passing every exposed seam through,
  `sink` and `feature` become registry scenes with params of their own and `devScene`, the placeholders
  (`match`/`net` of a feature scene) and the first-frame re-expose go away.

## Attempt log

### Attempt 1 (re-architect, 2026-11-20)

- **Did:** spec `scenes/validation.md`; `scenes/match/validation/` (route, sink, still driver, layout and poses, `sink`
  levers, feature stage, feature registry, `caster`) with tests; `render-kit/stack/sky-look.ts` (`sky`, `fog`,
  `weather` groups, identity defaults) and the two cloud hooks in `sky.ts` / `sky-clouds.ts`; `debug/perf-snapshot.ts`,
  `perf-stats.ts` and `matchSceneOf` exposing `perf` and a body's `seams`; `devScene` in params, page params and
  `resolve`; `e2e/modern.ts` and `modern-frames.ts`.
- **Result:** oracles 1 and 2 PASS (`work/t-452/unit-tests.log`, `work/t-452/doc-links-check.log`); oracle 3 PASS
  (`work/t-452/smoke.log`: adapter nvidia/ampere, `bot` luma 130.1, lit 99.1 %, perf complete, 59.9 fps, GPU 0.40 ms;
  frame `work/runs/578ed60-c7810f4c64ab058a/modern/sink-world_1/bot.png`, viewed). Unverified parts are listed in Notes.
- **Known defect:** the Inspector's small FPS widget (top right) survives the harness's DOM hiding and shows in the
  frames; harmless for the drawn check, to fix before frames are compared (the hide rule misses where the Inspector
  mounts it).
- **Decisions to check:** levers are offsets and multipliers of the mission's values (so one schema serves every map
  and a reset is the mission's look), where `time-of-day-weather.md` plans absolute `sky.azimuth`/`sky.elevation` sent
  to the simulation (deferred by T-450); `weather.*` overrides only the sink's frozen snapshot wind; the sink keeps the
  match's tick-0 bots (two in a local setup) and the canvas HUD.
- **Next:** the validator; then T-453.

### Validation (2026-11-20, Opus re-architect) - FAIL

- **Citations.** `doc-links check` `PASS ... 0 broken`; `refs .../validation/sink.ts` lists `specs/game/scenes/validation.md`
  Covers. Still driver read: it never steps the session; the wind override is a render-side copy of the snapshot.
- **Oracle.** Batch run `work/runs/1bc0cc2-9820a485f10c6f9a/modern-batch-classic.result`: `PASS modern summary: 15/15
  checks, 5 scenes at 2560x1440, settings classic`, adapter nvidia/ampere, `--compare-classic` 99.77 % within 12 LSB;
  `feature:caster` perf now 2560x1440 with GPU passes (the run1 defect is fixed). Valid for the clean tree at 1bc0cc2.
- **Frames.** Viewed every frame of the four sinks and the caster (contact sheets `work/t-450/sheets/*.png`) and the
  Classic pair: all drawn; swamp strike visible; world_4 `liquid` is washed out by the lava fog (Classic look, not a
  defect of this task); world_4 `bot` frames the bot very small. The Inspector FPS widget is still in every first frame.
- **Diff.** Two repository guard tests now fail, both caused by `scenes/match/validation/feature.ts` (new in 0f19a91):
  `src/debug/dev-inspector.test.ts` ("only the match scene imports it": `feature.ts:158` imports `dev-inspector.ts`)
  and `src/scenes/match/debug-seam.test.ts` ("only the debug seam imports the dev camera and dev pose parsers":
  `feature.ts` imports `parseDevCamera`). T-453 reported the first as pre-existing; the second was not reported. The
  production bundle holds neither module (checked), so behaviour is safe, but the tests pin INV-LEVERS-002 / T-392,
  T-393 and are red. Relative sky/fog/weather levers: a sound base (one schema per map, reset = the mission's look; a
  later absolute sim sky state composes under them as the base value).
- **Verdict.** FAIL. Close: make both guard tests pass, either by routing the Inspector attach and the pose parsing of
  the feature stage through the match's composition / debug seam, or by an orchestrator-approved allow-list entry for
  `validation/feature.ts` with its reason (not by the worker). Also hide the Inspector FPS widget in harness frames
  before any frame comparison uses them.

### Attempt 2 (re-architect, 2026-11-20): the validator's FAIL items

- **Did:** `validation/feature.ts` no longer imports `debug/dev-inspector.ts` or `parseDevCamera`: the Inspector (and
  the uniform tracker) come from the match's `loadDebugParts`, passed in with `MatchComposition` (`route.ts` hands it
  to `composeFeature` too); feature poses are data (`FeaturePose`, eye and target, in `poses.ts`), placed with
  `torqueToScene`/`verticalFov` and shown as dev-camera text by `poseText`, so nothing parses text there. The guard
  tests are unchanged. `e2e/modern.ts`'s hide rule takes the Inspector's own elements out of the layout
  (`[data-testid=botzin-dev-inspector]`, `.profiler-toggle`, `.profiler-panel`, `.profiler-shell`: `display: none`;
  the FPS toggle set its own visibility, so `visibility: hidden` on its parent did not hide it). Spec updated.
- **Result:** `bun test src/debug/dev-inspector.test.ts src/scenes/match/debug-seam.test.ts src/scenes/match/validation
  e2e/modern-frames.test.ts`: 0 fail (`work/t-452/fix-tests.log`); typecheck and lint clean on the touched files. One
  world_1 sink `bot` pose on the real GPU for the widget: `work/t-452/fix-smoke.log`, frame
  `work/t-452/fix-smoke/sink-world_1/bot.png`.
- **Unverified:** `feature:caster` on the GPU after the pose change (the batch run's).

### Validation (2026-11-20, Opus re-architect, wave A batch) - PASS

- **Citations.** `doc-links check`: `PASS ... 5447 citations in 1254 files, 301 Covers entries, 0 broken`.
- **Oracle.** `bun test src/debug/dev-inspector.test.ts src/scenes/match/debug-seam.test.ts`: 0 fail. Batch run
  `work/runs/9d2d42c-6f6a8cb44b679662/modern-batch-classic.result`: `PASS modern summary: 13/13`, adapter nvidia/ampere.
- **Frames.** Top-right corner of the base batch (`work/t-450/batch/classic/`) against wave A
  (`work/t-450/wave-a/sheets/inspector-corner.png`): the FPS widget is gone from every wave A frame.
- **Diff.** `validation/feature.ts` no longer imports `dev-inspector.ts` or `parseDevCamera`; guard tests unchanged.
- **Verdict.** PASS. Harness note for the orchestrator: the "drawn (not black)" check passed frames of one flat colour
  (world_4, wave-A-max); it needs a variance floor. Details: `work/t-450/validator-wave-a.md`.

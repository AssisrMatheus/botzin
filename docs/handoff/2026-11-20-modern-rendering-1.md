# Handoff 2026-11-20: Modern rendering, session 1 (paused by the owner)

> **Status:** Session note, final. Milestone parent: [`T-450`](../tasks/open/T-450-modern-rendering.md).

The owner paused the session: no agent is running, nothing is on `main`. Everything is on branch `modern-rendering`
(worktree `work/wt/modern`, HEAD `aa62e55` plus this note) and on three paused phase branches.

## Needs the owner

- **Classic fog levers do not reach plain materials in three.js r187** (T-455, T-460): the Classic fog uniforms lack
  the render group. The fix changes Classic shader bindings, so it waits for your word.
- **`?sink` and `?feature=` are read in `src/pages/_page-params.ts`** (T-452): one function, one spread, one test,
  outside the engine-only scope you set. Say so if it should be routed differently.
- **`window.botzin.graphics` is re-exposed on the match's first frame** because `shell/Game.tsx` builds the handle from
  a fixed key list; a one-line shell change removes the workaround (T-450 "Questions").
- **The reflective-materials table is authored** (`modern-rendering/reflections.md`, "Reflective materials"): 136 of
  138 shape materials in the original are flagged never to environment-map, so bots, weapons, metal panels and
  windows reflect by this port's look values. Review the amounts.
- **Settings folded into your controls** (ADR 0050): local lights into Shadow quality, fog into Volumetrics, weather
  into Particle quality; `render.maxRenderDpr` fixed at 1.75; first-run detection deferred.
- **Deferred by the no-sim rule:** the sky state in the simulation (`SkySetting`, `SetSky`); sun, wind, clouds and
  weather are render-side levers. The night sky is deferred too (T-460).

## What landed on `modern-rendering`

| Task  | State                | What                                                                                               |
| ----- | -------------------- | -------------------------------------------------------------------------------------------------- |
| T-451 | done (validated)     | ADR 0050, 23 settings with `classic` to `ultra`, resolver and rules, `graphics.*` levers, seams    |
| T-452 | done (validated)     | Four kitchen sinks (world_1, swamp, world_4, metalworld_2), feature scenes, perf snapshot, harness |
| T-453 | done (validated)     | Pre-pass, depth pyramid, velocity, frame inputs, the real-time lighting model                      |
| T-456 | done (validated)     | MSAA+FSR 1, SMAA, TAAU, TRAA, RCAS sharpness, dynamic resolution, frame cap                        |
| T-457 | done (validated)     | ADR 0051 output curve, depth of field, motion blur, aberration, distortion, FOV, shake             |
| T-454 | open, one gap        | Cascaded sun shadows, contact shadows. Gap: fixed dither grain on soft edges on metalworld_2       |
| T-455 | open, one gap        | Analytic fog, underwater medium. Gap: a hard horizon line on world_4 at every Modern level         |
| T-460 | built, not validated | `@pmndrs/sky`, clouds at all four levels, cloud shadows, sky cube and SH, sky-to-fog colour        |
| T-458 | built, not validated | ADRs 0027/0028 accepted with conditions, static BVH, rebake scheduler, sky visibility, ambient, AO |
| T-459 | built, not validated | Reflections at every level on liquids and reflective materials                                     |

Validator reports: `work/t-450/validator-base.md`, `work/t-450/validator-wave-a.md` (two passes, per-pass GPU table).
Wave-A-max at 2560x1440 on the sinks: GPU frame 2.5 to 3.8 ms. The merged tree (`aa62e55`) typechecks apart from the
generated paraglide files missing in the worktree; it has had **no GPU run** since the wave B merges.

## Paused, on their own branches (WIP commits, not merged)

| Task  | Branch, worktree                             | Built                                                            | Broken or missing                                                                                             |
| ----- | -------------------------------------------- | ---------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| T-461 | `modern/liquids` `a303f14`, `modern-liquids` | FFT cascades, ripples, foam, caustics, acid, lava, feature scene | Never seen working: compute shaders did not compile (fixed, not re-run); check poses wrong; no timings; docs  |
| T-463 | `modern/lights` `d1308e6`, `modern-lights`   | Pool and light buffer, emissive scan (209 sources), bloom inputs | Lights show only after a graph rebuild at medium (fix untested); particle bloom, world_4 static lights; docs  |
| T-464 | `modern/gi` `12709c3`, `modern-gi`           | Probe grid, BVH bake, gather, scheduler entry, feature scene     | Probes inside closed geometry stay active and darken neighbours; TEMP-DEBUG code; ultra never run; SSGI; docs |

Each task file carries a PAUSED Attempt log entry with the file-by-file state and next steps. T-461 is cut from the
full tree; T-463 and T-464 are cut from `modern/ambient` (`80e0d31`), so they lack the wave A fixes and reflections.
**Two ADRs are numbered 0054** (local lights on `modern/lights`, probe GI on `modern/gi`): renumber one at merge.
The docs check fails on T-461's and T-464's branches until the sections their code cites are written.

## Not started

T-462 volumetrics (light shafts, froxel fog volume), T-465 (particles, GPU skinning, texture filtering, view distance,
weather), T-466 closing (all-max frame at 1440p against 70 to 80 fps, allocation profile, restart memory, validator).

## Next

1. Resume T-461, T-463 and T-464 with SendMessage or a fresh agent from their task files; merge each into
   `modern-rendering` (conflicts land in `pipeline.ts`, `graphics-settings.ts`' step list, `graphics-levers.ts`, the
   feature registry and `quality-tiers.md`; the phase's own agent resolves them best).
2. Third attempts for T-454 (shadow filter grain) and T-455 (world_4 horizon band), then one batch validator over
   wave B (T-458, T-459, T-460) with the four sinks at a wave-B-max mix.
3. T-462 and T-465, then T-466.

## Known issues to carry

- ~~The harness "frame drawn" check passes a flat one-colour frame~~ Done 2026-11-20 (T-454/T-455 attempt 3 phase):
  `e2e/modern-frames.ts` `MIN_LUMA_STDEV` 1 (a flat canvas has stdev 0), test `a frame of one flat colour is not drawn,
however bright`; `specs/game/scenes/validation.md` "The harness" updated.
- The harness's `"levers"` variant key changed nothing in the frame where a live `levers.set` did (T-455 attempt 3,
  `feature:fog`, `fog.distanceScale` 0.3); `levers.setMany` returns a Promise, a likely cause in `e2e/modern.ts` `runMixes`.
- T-460's sky rebake is not a scheduler entry yet; a sky change reaches the ambient at once, without a blend (T-466).
- `STATIC_SUN_SHADOW_BUILT` stays false: terrain still casts into the cascades (T-458, three conditions for T-466).
- T-460's Ultra cloud march has bimodal per-pass timings (median 0.01 ms, p95 2.9 ms): confirm under load.
- T-459's ultra reflections measured 0.59 ms after cuts, once 1.01 ms: the margin under 1.0 ms is not proven.
- three.js r187: `PassTextureNode.clone()` drops uv, level and sampler; a scene pass re-renders when an effect reads
  its textures (`markFresh` in `scene-pass.ts` guards it); never render the scene from inside the scene pass.
- A dev server inside `work/wt/*` does not hot-reload edits; the harnesses start their own.
- Rule for phases (owner, twice): one narrow real-GPU smoke per phase; full runs only in batches.

## Worktrees

`work/wt/modern` (integration) and `modern-liquids`, `modern-lights`, `modern-gi` are live. `modern-shadows`,
`modern-fog`, `modern-resolve`, `modern-lens`, `modern-sky`, `modern-ambient` and `modern-reflect` are merged and can
be removed with `python3 work/par/worktree.py remove <name>`; their evidence under `work/t-45*/` is archived by it.
Some phase evidence was written to the main tree's `work/t-457/` and `work/t-460/`.

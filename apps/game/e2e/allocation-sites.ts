// T-214: the accepted allocation sites. A steady-state match may allocate at a site with a port-code frame only when
// it is listed here with a cited reason (owner rule 2026-11-11: allocation may grow with the app, it just cannot
// allocate per frame or per tick). To accept a site: add `{ key, reason }` where `key` is the `key` the check prints
// for it (`file function => leaf file function`, no line numbers), and `reason` says why it is acceptable
// (allocated once per turn, only on a change, or an engine allocation with a cited line from
// `apps/game/node_modules/three/src/`), plus `maxFrames` and `trigger` (rule v2, below). Mirror it under "Accepted sites" in `docs/tasks/open/T-214-*.md`.

/**
 * One accepted site (rule v2, T-333; `work/t-314-gate/proposal.md` section 5 D and F).
 *
 * - A `steady` entry (the default) is accepted only with `maxFrames` and `trigger`: the most distinct frames its cited
 *   trigger can produce in one window (once per turn: the turns in the window plus 1; a HUD text that changes once per
 *   second: 11; a lazy init: 1), derived from code. The gate fails the entry when its site spans more frames.
 * - A `warm-up` entry is JIT warm-up, not port behaviour. It needs a recorded diagnostic run with a settle of at least
 *   120 s in which the site is absent (the record path, under `work/`, goes in `reason`), and the gate fails it on any
 *   sample in the second half of the window.
 */
export type AcceptedSite = {
  readonly key: string;
  /** `steady` (default) or `warm-up`. */
  readonly kind?: 'steady' | 'warm-up';
  /** The most distinct frames the trigger can produce in one window (required for a `steady` port entry). */
  readonly maxFrames?: number;
  readonly reason: string;
  /** A code citation (`file:line`) for what makes the site allocate. */
  readonly trigger?: string;
};

/** An engine entry point: an accepted site plus an optional frame that must lie below the call in the stack. */
export type EngineEntry = AcceptedSite & {
  /** A function name that must appear in the allocating stack below the callee (the engine path it delegates to). */
  readonly requiresBelow?: string;
};

/** Every accepted site. Empty until the sites T-214 lists are judged (T-314's per-module children remove them). */
export const ACCEPTED_SITES: readonly AcceptedSite[] = [
  // T-329, validated 2026-11-17 (work/t-314-final/residue.md "Verdict on the proposed entries").
  {
    key: 'src/render-kit/animation/thread-pose.ts transitionBodySequence => src/render-kit/animation/thread-pose.ts transitionBodySequence',
    // Owner, 2026-11-19 (T-400): an event site (a body action change), no longer warm-up: the gate saw it late in the
    // window in the gate runs on d29e096 (work/par/archive/t400-wind/t400/wind/). Bound: the action changes a 10 s window can hold, doubled.
    maxFrames: 16,
    reason:
      "The body action-change path (animation-driver.ts syncBodyThread -> transitionBodySequence) allocates when the sim's body sequence changes: an event site, seen late in the window in the wind-compass gate runs on d29e096 (work/par/archive/t400-wind/t400/wind/gate1.out, gate2.out, gate3.out), so no longer accepted as warm-up (owner's minimal-residue rule, 2026-11-19)",
    trigger:
      'src/scenes/match/animation-driver.ts syncBodyThread (body sequence change)'
  },
  // T-400, owner 2026-11-19 ("a minimal amount is inevitable and accepted"; groups in work/t400/proposal.md): the sites
  // left after T-400's rounds, accepted as measured. The HUD's sites stay out (parked by the owner).
  // T-400 group C, owner 2026-11-19; most frames seen 6 (two runs on 572a7d1-06a2727c4c449fb7), doubled.
  {
    key: 'src/render-kit/audio/listener.ts place => src/render-kit/audio/listener.ts place',
    maxFrames: 12,
    reason:
      'render-kit/audio/listener.ts place: the changed double passed to the native AudioParam.value setter is boxed by the binding (stubbing the writes removes it: work/t400/effects/stub-audio.out); written only on change. Records: work/t400/t400-final-1.log, work/t400/t400-final-2.log.',
    trigger: 'src/render-kit/audio/listener.ts place'
  },
  // T-400 group C, owner 2026-11-19; most frames seen 33 (two runs on 572a7d1-06a2727c4c449fb7), doubled.
  {
    key: 'src/render-kit/audio/sound-player.ts update => src/render-kit/audio/sound-player.ts update',
    maxFrames: 66,
    reason:
      'render-kit/audio/sound-player.ts update: same native AudioParam.value setter boxing (work/t400/effects/stub-audio.out); written only on change. Records: work/t400/t400-final-1.log, work/t400/t400-final-2.log.',
    trigger: 'src/render-kit/audio/sound-player.ts update'
  },
  // T-400 group D, owner 2026-11-19; most frames seen 3 (two runs on 572a7d1-06a2727c4c449fb7), doubled.
  {
    key: 'src/render-kit/effects/effect-shapes.ts clipOpacity => (native) max',
    maxFrames: 6,
    reason:
      'per-event helper that stays in Sparkplug (%GetOptimizationStatus after a 50 s settle with shots: work/t400/effects/probe/out/tier1.json); runs per shot or per live effect. Records: work/t400/t400-final-1.log, work/t400/t400-final-2.log.',
    trigger: 'src/render-kit/effects/effect-shapes.ts clipOpacity'
  },
  // T-400 group D, owner 2026-11-19; most frames seen 4 (two runs on 572a7d1-06a2727c4c449fb7), doubled.
  {
    key: 'src/render-kit/effects/effect-shapes.ts clipOpacity => (native) min',
    maxFrames: 8,
    reason:
      'per-event helper that stays in Sparkplug (%GetOptimizationStatus after a 50 s settle with shots: work/t400/effects/probe/out/tier1.json); runs per shot or per live effect. Records: work/t400/t400-final-1.log, work/t400/t400-final-2.log.',
    trigger: 'src/render-kit/effects/effect-shapes.ts clipOpacity'
  },
  // T-400 group D, owner 2026-11-19; most frames seen 18 (two runs on 572a7d1-06a2727c4c449fb7), doubled.
  {
    key: 'src/render-kit/effects/effect-shapes.ts clipOpacity => src/render-kit/effects/effect-shapes.ts clipOpacity',
    maxFrames: 36,
    reason:
      'per-event helper that stays in Sparkplug (%GetOptimizationStatus after a 50 s settle with shots: work/t400/effects/probe/out/tier1.json); runs per shot or per live effect. Records: work/t400/t400-final-1.log, work/t400/t400-final-2.log.',
    trigger: 'src/render-kit/effects/effect-shapes.ts clipOpacity'
  },
  // T-400 group D, owner 2026-11-19; most frames seen 3 (two runs on 572a7d1-06a2727c4c449fb7), doubled.
  {
    key: 'src/render-kit/effects/random.ts randI => src/render-kit/effects/random.ts randI',
    maxFrames: 6,
    reason:
      'per-event helper that stays in Sparkplug (%GetOptimizationStatus after a 50 s settle with shots: work/t400/effects/probe/out/tier1.json); runs per shot or per live effect. Records: work/t400/t400-final-1.log, work/t400/t400-final-2.log.',
    trigger: 'src/render-kit/effects/random.ts randI'
  },
  // T-400 group D, owner 2026-11-19; most frames seen 3 (two runs on 572a7d1-06a2727c4c449fb7), doubled.
  {
    key: 'src/render-kit/effects/random.ts randIn => src/render-kit/effects/random.ts randIn',
    maxFrames: 6,
    reason:
      "random.ts randIn: event tail: 1-5 samples a window, at shots and splashes (work/t400/proposal-effects.md, last table row; work/t400/t400-final-1.log, t400-final-2.log), accepted under the owner's minimal-residue rule of 2026-11-19",
    trigger: 'src/render-kit/effects/random.ts randIn'
  },
  // T-400 group D, owner 2026-11-19; most frames seen 13 (run 1 on f8f4389-22c36367338c4c5c), doubled.
  {
    key: 'src/render-kit/effects/water-volume.ts containsAt => src/render-kit/effects/water-volume.ts containsAt',
    maxFrames: 26,
    reason:
      'per-event helper that stays in Sparkplug (%GetOptimizationStatus after a 50 s settle with shots: work/t400/effects/probe/out/tier1.json); runs per shot or per live effect. Records: work/t400/t400-final-1.log, work/t400/t400-final-2.log.',
    trigger: 'src/render-kit/effects/water-volume.ts containsAt'
  },
  // T-400 group E, owner 2026-11-19; most frames seen 3 (two runs on 572a7d1-06a2727c4c449fb7), doubled.
  {
    key: 'src/render-kit/world/map-world.ts update => packages/terrain-view/src/terrain-factory.ts update',
    maxFrames: 6,
    reason:
      'steady site with a partial cause, accepted as-is by the owner (work/t400/proposal.md group E). Records: work/t400/t400-final-1.log, work/t400/t400-final-2.log.',
    trigger: 'src/render-kit/world/map-world.ts update'
  },
  // T-419, orchestrator in the owner's absence 2026-11-20 (owner to confirm): the same allocation as the T-400 group E
  // entry above, under the key it takes when V8 does not inline `updateBlock` into the factory's `update`. Most frames
  // seen 2 (work/runs/69ea0e5-ca78e558d7f0e462/val419-alloc-3.log); the bound is group E's.
  {
    key: 'packages/terrain/src/terrain-wasm.ts updateBlock => packages/terrain/src/terrain-wasm.ts updateBlock',
    maxFrames: 6,
    reason:
      'the T-400 group E site (work/t400/proposal.md) when `updateBlock` is not inlined: the level-of-detail update in the frames the camera moves. Validator: work/t-419/validator.md.',
    trigger: 'src/render-kit/world/map-world.ts update'
  },
  // T-400 group D, owner 2026-11-19; most frames seen 2 (two runs on 572a7d1-06a2727c4c449fb7), doubled.
  {
    key: 'src/scenes/match/audio/footsteps.ts activate => src/scenes/match/audio/footsteps.ts activate',
    maxFrames: 4,
    reason:
      "footsteps.ts activate: event tail: 1-5 samples a window, at shots and splashes (work/t400/proposal-effects.md, last table row; work/t400/t400-final-1.log, t400-final-2.log), accepted under the owner's minimal-residue rule of 2026-11-19",
    trigger: 'src/scenes/match/audio/footsteps.ts activate'
  },
  // T-400 group D, owner 2026-11-19; most frames seen 3 (two runs on 572a7d1-06a2727c4c449fb7), doubled.
  {
    key: 'src/scenes/match/audio/water-sounds.ts coverageInto => src/scenes/match/audio/water-sounds.ts coverageInto',
    maxFrames: 6,
    reason:
      "water-sounds.ts coverageInto: event tail: 1-5 samples a window, at shots and splashes (work/t400/proposal-effects.md, last table row; work/t400/t400-final-1.log, t400-final-2.log), accepted under the owner's minimal-residue rule of 2026-11-19",
    trigger: 'src/scenes/match/audio/water-sounds.ts coverageInto'
  },
  // T-400 group E, owner 2026-11-19; most frames seen 75 (two runs on 572a7d1-06a2727c4c449fb7), doubled.
  {
    key: 'src/scenes/match/driver.ts place => src/scenes/match/driver.ts place',
    maxFrames: 150,
    reason:
      'steady site with a partial cause, accepted as-is by the owner (work/t400/proposal.md group E). Records: work/t400/t400-final-1.log, work/t400/t400-final-2.log.',
    trigger: 'src/scenes/match/driver.ts place'
  },
  // T-400 group D, owner 2026-11-19; most frames seen 8 (two runs on 572a7d1-06a2727c4c449fb7), doubled.
  {
    key: 'src/scenes/match/effect-triggers.ts emitTrail => src/scenes/match/effect-triggers.ts emitTrail',
    maxFrames: 16,
    reason:
      'per-event helper that stays in Sparkplug (%GetOptimizationStatus after a 50 s settle with shots: work/t400/effects/probe/out/tier1.json); runs per shot or per live effect. Records: work/t400/t400-final-1.log, work/t400/t400-final-2.log.',
    trigger: 'src/scenes/match/effect-triggers.ts emitTrail'
  },
  // T-400 group D, owner 2026-11-19; most frames seen 5 (two runs on 572a7d1-06a2727c4c449fb7), doubled.
  {
    key: 'src/scenes/match/explosion-director.ts explosionScale => src/scenes/match/explosion-director.ts explosionScale',
    maxFrames: 26,
    reason:
      'per-event helper that stays in Sparkplug (%GetOptimizationStatus after a 50 s settle with shots: work/t400/effects/probe/out/tier1.json); runs per shot or per live effect. Records: work/t400/t400-final-1.log, work/t400/t400-final-2.log.',
    trigger: 'src/scenes/match/explosion-director.ts explosionScale'
  },
  // T-400 group D, owner 2026-11-19; most frames seen 3 (two runs on 572a7d1-06a2727c4c449fb7), doubled.
  {
    key: 'src/scenes/match/explosion-director.ts spawn => src/scenes/match/explosion-director.ts spawn',
    maxFrames: 6,
    reason:
      'per-event helper that stays in Sparkplug (%GetOptimizationStatus after a 50 s settle with shots: work/t400/effects/probe/out/tier1.json); runs per shot or per live effect. Records: work/t400/t400-final-1.log, work/t400/t400-final-2.log.',
    trigger: 'src/scenes/match/explosion-director.ts spawn'
  },
  // T-400 group E, owner 2026-11-19; most frames seen 2 (two runs on 572a7d1-06a2727c4c449fb7), doubled.
  {
    key: 'src/scenes/match/kill-lines.ts killLines => (native) next',
    maxFrames: 4,
    reason:
      'steady site with a partial cause, accepted as-is by the owner (work/t400/proposal.md group E). Records: work/t400/t400-final-1.log, work/t400/t400-final-2.log.',
    trigger: 'src/scenes/match/kill-lines.ts killLines'
  },
  // T-400 group E, owner 2026-11-19; most frames seen 2 (two runs on 572a7d1-06a2727c4c449fb7), doubled.
  {
    key: 'src/scenes/match/sim/frame-reader.ts readTail => src/scenes/match/sim/frame-reader.ts readTail',
    maxFrames: 4,
    reason:
      'steady site with a partial cause, accepted as-is by the owner (work/t400/proposal.md group E). Records: work/t400/t400-final-1.log, work/t400/t400-final-2.log.',
    trigger: 'src/scenes/match/sim/frame-reader.ts readTail'
  },
  // T-400 group E, owner 2026-11-19; most frames seen 16 (two runs on 572a7d1-06a2727c4c449fb7), doubled.
  {
    key: 'src/scenes/match/sim/tick-driver.ts stepOnce => src/scenes/match/sim/tick-driver.ts stepOnce',
    maxFrames: 32,
    reason:
      'steady site with a partial cause, accepted as-is by the owner (work/t400/proposal.md group E). Records: work/t400/t400-final-1.log, work/t400/t400-final-2.log.',
    trigger: 'src/scenes/match/sim/tick-driver.ts stepOnce'
  },
  // T-400 group D, owner 2026-11-19; most frames seen 5 (two runs on 572a7d1-06a2727c4c449fb7), doubled.
  {
    key: 'src/scenes/match/singlecannon-effects.ts place => src/scenes/match/singlecannon-effects.ts place',
    maxFrames: 10,
    reason:
      "singlecannon-effects.ts place: event tail: 1-5 samples a window, at shots and splashes (work/t400/proposal-effects.md, last table row; work/t400/t400-final-1.log, t400-final-2.log), accepted under the owner's minimal-residue rule of 2026-11-19",
    trigger: 'src/scenes/match/singlecannon-effects.ts place'
  },
  // T-400 group D, owner 2026-11-19; most frames seen 6 (two runs on 572a7d1-06a2727c4c449fb7), doubled.
  {
    key: 'src/scenes/match/singlecannon-effects.ts placeShockwave => (native) min',
    maxFrames: 12,
    reason:
      'per-event helper that stays in Sparkplug (%GetOptimizationStatus after a 50 s settle with shots: work/t400/effects/probe/out/tier1.json); runs per shot or per live effect. Records: work/t400/t400-final-1.log, work/t400/t400-final-2.log.',
    trigger: 'src/scenes/match/singlecannon-effects.ts placeShockwave'
  },
  // T-400 group D, owner 2026-11-19; most frames seen 10 (two runs on 572a7d1-06a2727c4c449fb7), doubled.
  {
    key: 'src/scenes/match/singlecannon-effects.ts placeShockwave => src/scenes/match/singlecannon-effects.ts placeShockwave',
    maxFrames: 20,
    reason:
      'per-event helper that stays in Sparkplug (%GetOptimizationStatus after a 50 s settle with shots: work/t400/effects/probe/out/tier1.json); runs per shot or per live effect. Records: work/t400/t400-final-1.log, work/t400/t400-final-2.log.',
    trigger: 'src/scenes/match/singlecannon-effects.ts placeShockwave'
  },
  // T-400 group E, owner 2026-11-19; most frames seen 18 (two runs on 572a7d1-06a2727c4c449fb7), doubled.
  {
    key: 'src/scenes/match/world/projected-shadow-view.ts update => src/scenes/match/world/projected-shadow-view.ts update',
    maxFrames: 36,
    reason:
      'steady site with a partial cause, accepted as-is by the owner (work/t400/proposal.md group E). Records: work/t400/t400-final-1.log, work/t400/t400-final-2.log.',
    trigger: 'src/scenes/match/world/projected-shadow-view.ts update'
  },
  // T-400, owner 2026-11-19 (minimal residue); most frames seen 2 (run 1 on f8f4389-22c36367338c4c5c), doubled.
  {
    key: 'src/scenes/match/audio.ts handleTick => src/scenes/match/audio.ts handleTick',
    maxFrames: 4,
    reason:
      "2-sample event site (2 frames in one 10 s window, about 1 B/frame), accepted under the owner's rule of 2026-11-19 (a minimal amount is accepted; re-profile after milestones). Record: work/t400/t400-accepted-1.log.",
    trigger: 'src/scenes/match/audio.ts handleTick (a sounding event)'
  },
  // T-400, owner 2026-11-19 (minimal residue); most frames seen 2 (run 1 on f8f4389-22c36367338c4c5c), doubled.
  {
    key: 'src/scenes/match/effect-starts.ts startTrigger => src/scenes/match/effect-starts.ts startTrigger',
    maxFrames: 4,
    reason:
      "2-sample event site (2 frames in one 10 s window, about 1 B/frame), accepted under the owner's rule of 2026-11-19 (a minimal amount is accepted; re-profile after milestones). Record: work/t400/t400-accepted-1.log.",
    trigger:
      'src/scenes/match/effect-starts.ts startTrigger (a queued effect start)'
  },
  // T-400, owner 2026-11-19 (minimal residue); most frames seen 2 (run 1 on f8f4389-22c36367338c4c5c), doubled.
  {
    key: 'src/scenes/match/singlecannon-effects.ts cast => src/scenes/match/singlecannon-effects.ts cast',
    maxFrames: 4,
    reason:
      "2-sample event site (2 frames in one 10 s window, about 1 B/frame), accepted under the owner's rule of 2026-11-19 (a minimal amount is accepted; re-profile after milestones). Record: work/t400/t400-accepted-1.log.",
    trigger:
      'src/scenes/match/singlecannon-effects.ts cast (a debris or splash ray)'
  }
];

/**
 * three.js entry points the port calls and whose own allocation is the engine's (oracle item 1: attributed with a cited
 * line of the installed source, not counted against the port). `key` is `file function` of the first frame below the
 * port's, as the dev server's pre-bundled dependency names it (`vite-deps/three_webgpu.js`); `reason` cites
 * `apps/game/node_modules/three/src/` (r186). Only list an entry point whose callees do the engine's per-object work:
 * a math helper (`new Vector3`, `clone`) allocates for the port's own call and stays a site.
 */
export const ENGINE_ENTRYPOINTS: readonly EngineEntry[] = [
  {
    key: 'vite-deps/three_webgpu.js render',
    reason:
      'Renderer.render (three/src/renderers/common/Renderer.js:1496, calls _renderScene :1504, from radar.ts, wind-arrow.ts, nameplate.ts and scenes/match/world/projected-shadow-view.ts:194 renderBitmap), RenderPipeline.render (renderers/common/RenderPipeline.js:130, from pipeline.ts: calls _quadMesh.render :149) and QuadMesh.render (renderers/common/QuadMesh.js:112, from scenes/match/world/projected-shadow-view.ts:294 update: calls renderer.render :118). All three end in Renderer._renderScene, which the check requires below the call; inside it the per-object render list, bindings and cache-key work (Node.getCacheKey, nodes/core/Node.js:436, _getChildren :370 over Object.getOwnPropertyNames) runs every frame',
    requiresBelow: '_renderScene'
  },
  {
    key: 'vite-deps/three_webgpu.js _renderScene',
    reason:
      'Renderer._renderScene, three/src/renderers/common/Renderer.js:1654, called by Renderer.render: the same engine work'
  },
  // Owner approval 2026-11-17 (rule v3, docs/research/allocation-gate-rule-v3.md section 4; T-328 attempt 3).
  {
    key: 'vite-deps/three_webgpu.js updateBefore',
    reason:
      'PassNode.updateBefore (three/src/nodes/display/PassNode.js:814) renders the additive particle pass with renderer.render at :909 (ADR 0022, src/render-kit/stack/features/additive-pass.ts); below it Renderer._renderScene does the per-object bindings work (renderers/common/Bindings.js:146-148, :356-367), the same engine work as the render entry. Skipped while no additive particle lives',
    requiresBelow: '_renderScene'
  },
  // T-400 group B, owner 2026-11-19: the same PassNode.updateBefore, which the dev server now pre-bundles into the
  // `three.tsl` chunk (`keyPath` drops the chunk's hash).
  {
    key: 'vite-deps/three.tsl.js updateBefore',
    reason:
      'PassNode.updateBefore (three/src/nodes/display/PassNode.js:814) renders the additive particle pass with renderer.render at :909 (ADR 0022, src/render-kit/stack/features/additive-pass.ts); below it Renderer._renderScene does the per-object bindings work (renderers/common/Bindings.js:146-148, :356-367), the same engine work as the render entry. Skipped while no additive particle lives',
    requiresBelow: '_renderScene'
  }
];

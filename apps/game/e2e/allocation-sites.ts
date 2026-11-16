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
export const ACCEPTED_SITES: readonly AcceptedSite[] = [];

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
      'Renderer.render (three/src/renderers/common/Renderer.js:1496, calls _renderScene :1504, from radar.ts, wind-arrow.ts, nameplate.ts and projected-shadow-view.ts:194 renderBitmap), RenderPipeline.render (renderers/common/RenderPipeline.js:130, from pipeline.ts: calls _quadMesh.render :149) and QuadMesh.render (renderers/common/QuadMesh.js:112, from projected-shadow-view.ts:294 update: calls renderer.render :118). All three end in Renderer._renderScene, which the check requires below the call; inside it the per-object render list, bindings and cache-key work (Node.getCacheKey, nodes/core/Node.js:436, _getChildren :370 over Object.getOwnPropertyNames) runs every frame',
    requiresBelow: '_renderScene'
  },
  {
    key: 'vite-deps/three_webgpu.js _renderScene',
    reason:
      'Renderer._renderScene, three/src/renderers/common/Renderer.js:1654, called by Renderer.render: the same engine work'
  }
];

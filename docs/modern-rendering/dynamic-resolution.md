# Dynamic resolution

> **Status:** Planned

A controller that lowers the scene's render size when the GPU is over budget and raises it again when there is room.
The output size, the HUD and the canvas never change. How the smaller image is brought back to output size is on
[`temporal-aa.md`](temporal-aa.md). Tier values are in [`quality-tiers.md`](quality-tiers.md).

## Reasoning

Almost every Modern feature costs GPU time in proportion to the number of pixels shaded: the scene pass, AO, light
shafts, the resolve, bloom. Resolution is therefore the one control that scales the whole frame at once, and the
only one that can react inside a match without recompiling anything. Shipping engines use it the same way: Unreal
scales the screen percentage between a minimum and maximum against a frame-time budget (`ue-dynres`), Unity HDRP
steps it up and down over evaluation windows (`unity-hdrp-dynres`), and the reference game exposes a fixed render
scale with a spatial upscale (`wow-globalstrings`, "Render Scale", "Resample Quality").

It does **not** help a frame that is slow on the CPU: draw submission, the simulation, garbage collection
(`three-pr-33339`). The controller has to tell the two apart, or it lowers the resolution for nothing.

It is also what lets the `low` tier keep the MVP's phone budget: `low` does not assume its effects are free, it
renders fewer pixels ([`frame.md`](frame.md), "GPU budget").

## The signals a browser gives

| Signal                              | What it is                                                                                                        | Limits                                                                                                                                                                          |
| ----------------------------------- | ----------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| GPU pass time (`timestamp-query`)   | Per render pass and compute call, through `renderer.resolveTimestampsAsync` (`three-renderer` `Renderer.js:3018`) | Optional WebGPU feature, present on about 99% of surveyed WebGPU browsers (`web3dsurvey-ts-all`). Quantised to 100 µs in Chrome. Arrives one or more frames late (`chrome-121`) |
| `requestAnimationFrame` interval    | Time between presented frames                                                                                     | Locked to the display's refresh: a frame that fits reports exactly one interval, so spare capacity is invisible (`mdn-raf`)                                                     |
| `performance.now()` around the draw | CPU time spent building and submitting the frame                                                                  | 100 µs resolution, 5 µs when cross-origin isolated (`mdn-perf-now`). Says nothing about the GPU                                                                                 |

GPU pass time is the primary signal. The port already creates the renderer with timestamp tracking for the
Inspector and `test:perf` (`best-practices/threejs.md`, "GPU compute and timing"). The production build needs the
same option for this controller, which is a change to state in the implementing task: today tracking is a
debug-build setting.

When `timestamp-query` is missing the controller falls back to frame intervals and can only react to **missed**
frames, so it probes: step up after a quiet period, step back on the first miss.

## What changing resolution costs in three.js r186

- `scenePass.setResolutionScale( s )` is the right control: it resizes that pass's targets only (`three-pass`
  `PassNode.js:497-503`). `renderer.setPixelRatio` resizes the canvas and with it every target in the chain
  (`three-canvastarget` `CanvasTarget.js:136-144`), and is never called per frame.
- Every distinct scale **reallocates** the pass's attachments: `setSize` disposes and re-creates colour, emissive,
  velocity and depth (`three-pass` `PassNode.js:935-943`). At 1920x1080 that is about 33 MB of half-float colour,
  velocity and depth per change (arithmetic). There is no viewport-inside-a-fixed-target mode, which is what Unreal
  and the classic Intel design use to make changes free (`ue-dynres`, `binks-2011-gamedev`).
- So the scale moves in **a few fixed steps**, rarely, never continuously.
- `TRAANode` re-seeds its history on any size change; `TAAUNode` keeps its output-size history (`three-traa`
  `TRAANode.js:389-399`, `three-taau`). The temporal family therefore uses `taau` whenever this controller is on.
- **Clustered lights.** `ClusteredLightsNode` sizes its grid from the drawing buffer while fragments index tiles by
  `screenCoordinate`; inside a scaled pass those may disagree (code reading, not run: `HYPOTHESIS`). The first task
  that combines the two tests it.
- A later improvement, if reallocation proves visible: render into a maximum-size target through
  `PassNode.setViewport` (`three-pass` `PassNode.js:979-1035`) and give the resolve a UV scale. The r186 resolve
  nodes read the whole texture's size, so this needs a change in them and is out of scope for the first version.

## Specification

### Scale steps

```text
steps = [ 0.50, 0.59, 0.67, 0.77, 0.87, 1.00 ]      linear scale per axis
```

Each step changes the pixel count by about a quarter, which is about the smallest change that is worth a
reallocation. The ratios 1.5, 1.7 and 2.0 are the quality modes of temporal upscalers (`fsr2-readme`); 0.5 is the
floor because the resolve's jitter sequence is too short beyond 2x ([`temporal-aa.md`](temporal-aa.md), "Pitfalls").

### Controller

Assembled from Unreal's budget, history and panic rules (`ue-dynres`), HDRP's asymmetric up and down windows
(`unity-hdrp-dynres`) and the flip-flop guard of drei's `PerformanceMonitor` (`drei-perfmon`). The numbers are
proposals to tune with levers.

```text
budget      = tier.frameBudgetMs                     GPU ms the scene may take (default: 0.85 x refresh interval)
sample      = GPU ms of this frame's passes          (or the frame interval when timestamps are missing)

every frame:
  window.push( sample )

  panic:  sample > 1.5 x budget on 3 consecutive frames
          -> step down 2, clear window, cooldown 30 frames

  when window holds 30 samples and cooldown is 0:
      t = 90th percentile of window
      t > 0.95 x budget                 -> step down 1, cooldown 30         fast down
      t < 0.75 x budget, 3 windows running -> step up 1, cooldown 60        slow up
      clear window

  guard:  more than 4 direction reversals in 600 frames
          -> stay at the lower of the two steps for 1800 frames
```

- The band between 0.75 and 0.95 of the budget is the hysteresis; without it the controller oscillates between two
  steps whose costs straddle the budget.
- **CPU-bound frames.** When the frame interval is over budget but the GPU sample is under 0.75 of it, the frame is
  CPU-bound and the controller does nothing. Without timestamps it cannot tell, so in fallback mode a step down
  that does not shorten the frame interval within one window is undone and a 600-frame hold is set.
- **What counts as the sample.** The sum of the named passes that scale with resolution: pre-pass, screen-space
  inputs, scene pass, light shafts, resolve. Shadow maps and the fog volume do not scale with it and are left out,
  so a heavy shadow update cannot push the resolution down for no gain.
- **During a match only.** The controller is idle in menus and for the first 60 frames after a preset switch or a
  restart, when shader compilation makes frames slow for reasons resolution cannot fix.
- **No per-frame allocation.** The window is a fixed `Float32Array` ring; the percentile is taken by a partial sort
  of a second fixed array (`best-practices/threejs.md`, "Memory leaks and object pools").

### Parameters

| Parameter                   | Meaning                                          | Range            | Apply                     |
| --------------------------- | ------------------------------------------------ | ---------------- | ------------------------- |
| `dynamicResolution.enabled` | Controller on or off                             | boolean          | `live`                    |
| `dynamicResolution.min`     | Lowest step allowed                              | one of the steps | `live`                    |
| `dynamicResolution.max`     | Highest step allowed                             | one of the steps | `live`                    |
| `dynamicResolution.budget`  | `refresh`, or a frame rate to hold (30, 60, 120) | enum             | `live`                    |
| `render.scale`              | The fixed scale when the controller is off       | 0.5 to 1.0       | `live` (one reallocation) |

`render.scale` is the user's "render scale" slider. `render.maxRenderDpr` (ADR 0018, owner answer 1) still caps the
output size first; this scale applies inside it.

### Code sketch

The controller is pure and has no three.js import, so Bun tests run it without a GPU, like `pipeline-stages.ts`.

```ts
/** The fixed linear scales the scene pass may take. */
export const SCALE_STEPS = [0.5, 0.59, 0.67, 0.77, 0.87, 1] as const;

const WINDOW = 30;

/** One decision of the controller. */
export type ScaleDecision = {
  readonly reason: 'down' | 'hold' | 'panic' | 'up';
  readonly step: number;
};

/** Creates the controller. `budgetMs` is the GPU time the resolution-dependent passes may take. */
export const createResolutionController = (options: {
  readonly budgetMs: number;
  readonly maxStep: number;
  readonly minStep: number;
}) => {
  const window = new Float32Array(WINDOW);
  const sorted = new Float32Array(WINDOW);
  let count = 0;
  let cooldown = 0;
  let over = 0;
  let quietWindows = 0;
  let step = options.maxStep;

  /** Moves the step inside the allowed range and starts a cooldown. */
  const move = (
    delta: number,
    frames: number,
    reason: ScaleDecision['reason']
  ): ScaleDecision => {
    step = Math.min(options.maxStep, Math.max(options.minStep, step + delta));
    count = 0;
    cooldown = frames;
    quietWindows = 0;
    return { reason, step };
  };

  /** Feeds one frame's GPU milliseconds; returns the step to render the next frame at. */
  const sample = (gpuMs: number): ScaleDecision => {
    cooldown = Math.max(0, cooldown - 1);
    over = gpuMs > 1.5 * options.budgetMs ? over + 1 : 0;
    if (over >= 3) {
      over = 0;
      return move(-2, 30, 'panic');
    }

    window[count] = gpuMs;
    count += 1;
    if (count < WINDOW || cooldown > 0) return { reason: 'hold', step };

    sorted.set(window);
    sorted.sort();
    const p90 = sorted[Math.floor(0.9 * (WINDOW - 1))] ?? 0;
    count = 0;

    if (p90 > 0.95 * options.budgetMs) return move(-1, 30, 'down');
    quietWindows = p90 < 0.75 * options.budgetMs ? quietWindows + 1 : 0;
    if (quietWindows >= 3) return move(1, 60, 'up');
    return { reason: 'hold', step };
  };

  return { sample, step: () => step };
};
```

The shell side reads the timestamps without blocking the frame and applies a decision at a frame boundary:

```ts
// Once per frame, after pipeline.render(). The promise resolves a frame or more later; never awaited in the loop.
void renderer.resolveTimestampsAsync('render').then(() => {
  // Per-pass durations by UID (three-backend Backend.js:511-584); summed over the resolution-dependent passes.
  const decision = controller.sample(sumScaledPasses(renderer));
  if (decision.reason !== 'hold') pendingScale = SCALE_STEPS[decision.step];
});

// At the next frame boundary, between two draws (ADR 0018 Decision 1.4, class `rebuild` timing).
if (pendingScale !== undefined) {
  scenePass.setResolutionScale(pendingScale);
  prePass?.setResolutionScale(pendingScale * tier.prePassScale);
  pendingScale = undefined;
}
```

## First-run choice

The controller covers the last 2x of performance. The settings cover the rest, and are chosen once
([`quality-tiers.md`](quality-tiers.md), "Choosing the first settings"):

1. A phone, or no adapter, or `GPUAdapterInfo.isFallbackAdapter` (software): **Classic**, as the owner decided for
   phones (2026-11-10); the player can switch to Modern at any level (`mdn-adapter-info`).
2. Otherwise, behind the loading screen, render the match's first scene for about one second with every setting at
   Medium and then High, reading GPU time; pick the highest uniform level whose 90th percentile is under the class
   budget, then raise or lower single settings by their measured per-level cost.
3. Store the result with the user's settings. Run it again only when the user asks, or when the adapter description
   changes.

`detect-gpu` from pmndrs is the library candidate the project's rules ask to consider first. It is rejected for
this: its benchmark table stopped updating in December 2025, it needs a WebGL context, which the port forbids
(INV-PLATFORM-001), and `GPUAdapterInfo` strings are often empty by design (`detect-gpu`, `mdn-adapter-info`). A
one-second measurement of the real scene is both simpler and more accurate. This comparison belongs in the ADR that
adopts the settings model ([`roadmap.md`](roadmap.md)).

## Pitfalls

- **Vsync hides head-room.** With frame intervals only, every in-budget frame looks the same. Do not step up on
  frame intervals alone without the probe-and-undo rule.
- **Timestamps arrive late and may be missing.** The controller takes whatever arrives; a frame with no sample is
  skipped, not treated as zero.
- **GPU power states.** A lightly loaded GPU drops its clocks and reports long pass times (ADR 0012, Context). A
  controller that steps up when the GPU is idle can make it clock down further. The 0.75 lower band is there to keep
  some load on it; watch for this on desktop GPUs when tuning.
- **Resolution-independent effects.** The fog volume and shadow maps do not get cheaper. A tier whose cost is
  mostly those cannot be rescued by this controller; that is what the tier table is for.
- **Screenshots and oracles.** Every pixel oracle runs with the controller off and `render.scale` 1.

## Oracle additions

Beyond the shared oracles in [`frame.md`](frame.md):

1. **Controller unit tests** (Bun, no GPU): a constant sample at 1.2 times the budget steps down once per window
   until the minimum; at 0.5 times it steps up after three windows; a sample alternating between 0.9 and 1.0 times
   the budget produces no change over 600 frames; three samples at 2 times the budget produce one `panic` of two
   steps; the reversal guard holds after four flips.
2. **Applied scale.** In an agent-browser run, `levers.set( 'graphics.dynamicResolution.forceStep', n )` for each
   step: the scene pass's target size equals `floor( drawingBuffer x step )` and the canvas backing store size is
   unchanged.
3. **No leak.** Stepping through all six steps and back three times returns `renderer.info.memory` to its starting
   value (texture count and bytes).
4. **CPU-bound guard.** With an artificial CPU delay injected by a lever and GPU time under budget, the scale does
   not change over 600 frames.

// The probe GI controller (T-464; global-illumination.md "Probe GI as built"): owned by the Modern ambient, which owns
// the static BVH and the rebake scheduler it traces and bakes through. Over a ready shaded BVH it lays the
// terrain-following grid, relocates the probes and (Ultra) bakes their visibility tiles once (geometry-only), bakes the
// light at load in one go behind the scene's first frames (`scheduler.runNow`, then a fade from the sky ambient over
// `rebake.blendMs`), and registers entry 13 (`probe-gi`) so every later lighting change rebakes it in probe blocks under
// the frame budget and blends it in. The materials read the display copy through `gatherNode` (the ambient's `getGI`).
// Everything is released with the match or when a level change replaces it, after the frame that drew without it.
// spec: docs/modern-rendering/global-illumination.md#probe-gi-as-built-t-464
import { storage, uniform } from 'three/tsl';
import {
  type DirectionalLight,
  type Node,
  type StorageBufferAttribute,
  type WebGPURenderer
} from 'three/webgpu';

import type { TerrainBlock } from './ambient-grid.ts';
import type * as ProbeBakesModule from './probe-gi-bakes.ts';
import type { StaticBvh } from './static-bvh.ts';

import { activeLook } from '../modern-look.ts';
import { probeSunRadianceInto } from './indirect-boost.ts';
import { type RebakeEntry, type RebakeScheduler } from './lighting-rebake.ts';
import {
  DEFAULT_GI_TUNING,
  type GiTuning,
  type ProbeSetup
} from './probe-gi-params.ts';
import {
  createProbeLayout,
  layerHeightsOf,
  type ProbeArea,
  type ProbeLayout,
  probeMemoryBytes,
  skyRadianceCoefficientsInto
} from './probe-grid.ts';

/** The scheduler entry's id (`LIGHTING_DEPENDENTS` order 13). */
export const PROBE_GI_ID = 'probe-gi';

/** What the controller needs from its owner. */
export type ProbeGiContext = {
  readonly log?: (
    line: string,
    data: Readonly<Record<string, unknown>>
  ) => void;
  readonly renderer: WebGPURenderer;
  readonly scheduler: RebakeScheduler;
  /** The sky inputs now (read at each bake's start). */
  readonly sky: () => ProbeSkyInputs;
  readonly sun: DirectionalLight;
};

/** What the bake reads from the ambient at a bake's start: the sky it is anchored to, and the sun. */
export type ProbeSkyInputs = {
  /** The ambient's target folded SH9 (27 numbers), times the ambient intensity: the Classic sky source's path. */
  readonly folded: Float64Array;
  /** The ambient intensity lever (`ambient.intensity`). */
  readonly intensity: number;
  /** The Modern sky's `skySH` (radiance SH9 on the GPU) while Clouds quality draws it; else `undefined`. */
  readonly skySh: Node | undefined;
  /** The target up irradiance the ambient anchors the sky to (pi x the mission ambient), per channel. */
  readonly upTarget: readonly [number, number, number];
};

/** Freed after the next two frames. */
type Retired = { dispose: () => void; frames: number };

/** Creates the controller; it builds nothing until `build` is given a setup over a shaded BVH. */
// spec: docs/modern-rendering/global-illumination.md#probe-gi-as-built-t-464
export const createProbeGi = (context: ProbeGiContext) => {
  const { renderer, scheduler } = context;
  const tuning: GiTuning = { ...DEFAULT_GI_TUNING };
  let setup: null | ProbeSetup = null;
  let layout: ProbeLayout | undefined;
  let buffers: ProbeBakesModule.ProbeBuffers | undefined;
  let bakes: ProbeBakesModule.ProbeBakes | undefined;
  let removeEntry: (() => void) | undefined;
  let retired: Retired[] = [];
  /** 0 until the load bake shows, then rises to 1 over `blendMs` (no pop from the sky ambient to the probes). */
  const shown = uniform(0);
  // T-467 round 4: the map look's probe gain over `gi.intensity` (a snow map's bounce fill lowered for shadow contrast).
  const intensity = uniform(tuning.intensity).onFrameUpdate(
    () => tuning.intensity * activeLook.probeGain
  );
  const share = uniform(tuning.share);
  const normalBias = uniform(tuning.normalBias);
  let fading = false;
  // The last frame's clock (NaN: none yet) in a typed-array cell: a double stored in a closure variable is a new heap
  // number per frame (T-466, `docs/research/hud-allocation.md`).
  const frameClock = new Float64Array([Number.NaN]);
  const timings: Record<string, number> = {};
  const skyTail = new Float64Array(27);
  /** Bumped when the layout is dropped, so a stale load measurement is ignored. */
  let generation = 0;

  /** Retires a disposable: freed once two frames have run. */
  const retire = (item: undefined | { dispose: () => void }) => {
    if (item !== undefined) retired.push({ dispose: item.dispose, frames: 2 });
  };

  /** Writes the bake's uniforms and the probe sky for a bake starting now. */
  const stageValues = () => {
    if (bakes === undefined || buffers === undefined || setup === null) return;

    const values = bakes.values;
    const sun = context.sun;
    const toSun = values.toSun.value;

    toSun.copy(sun.position).normalize();
    // T-517 Part J: the bounced sun only, times the sun's indirect boost (the light itself is only read).
    // spec: docs/modern-rendering/global-illumination.md#indirect-boost-t-517-part-j
    probeSunRadianceInto(
      values.sunRadiance.value,
      sun,
      tuning.cloudTransmittance,
      tuning,
      activeLook
    );
    values.rays.value = setup.rays;
    values.range.value = tuning.rayRange;
    values.sunBias.value = tuning.sunBias;
    values.emissiveScale.value = tuning.emissiveScale;

    const sky = context.sky();

    // The Classic source: radiance-ready coefficients from the ambient's folded target, uploaded into the tail. With the
    // Modern sky the kernel below overwrites them from its `skySH`, unless that SH is still empty (its first projection
    // waits for a whole sky cube): then the bake keeps the Classic sky, not a black one (T-450 wave-B fix), and the
    // projection's `SkyLook` event rebakes the probes over the Modern sky.
    skyRadianceCoefficientsInto(skyTail, sky.folded, sky.intensity);

    const array = buffers.rays.array as Float32Array;

    for (let k = 0; k < 9; k += 1) {
      const at = (buffers.skyOffset + k) * 4;

      array[at] = skyTail[k * 3] ?? 0;
      array[at + 1] = skyTail[k * 3 + 1] ?? 0;
      array[at + 2] = skyTail[k * 3 + 2] ?? 0;
      array[at + 3] = 0;
    }
    buffers.rays.needsUpdate = true;

    if (sky.skySh !== undefined) {
      // T-467: the map look's ambient hue, as the sky ambient anchors it (`ambient.ts`).
      bakes.values.skyHue.value = activeLook.ambientHue;
      bakes.skyFromSh(renderer, sky.skySh, [
        sky.upTarget[0] * sky.intensity,
        sky.upTarget[1] * sky.intensity,
        sky.upTarget[2] * sky.intensity
      ]);
    }
  };

  /** Entry 13: the probe light, bounce by bounce in probe blocks (lighting-rebakes.md, "The dependency table"). */
  const entry: RebakeEntry = {
    /** Keeps what is shown as the previous value. */
    beginBlend: () => {
      bakes?.keep(renderer);
    },
    /** Shows the blend at parameter `t`. */
    blend: (t) => {
      bakes?.blend(renderer, t);
    },
    /** The chunk count of a bake. */
    chunks: () => bakes?.chunks ?? 0,
    id: PROBE_GI_ID,
    /** Runs one chunk. */
    runChunk: (index) => {
      bakes?.runChunk(renderer, index);
    },
    /** Stages the entry's new value. */
    stage: stageValues
  };

  /** Drops the layout, its buffers and kernels (retired), and the entry. */
  const drop = () => {
    removeEntry?.();
    removeEntry = undefined;
    retire(bakes);
    retire(buffers);
    bakes = undefined;
    buffers = undefined;
    layout = undefined;
    shown.value = 0;
    fading = false;
    generation += 1;
  };

  /** GPU completion time of the work submitted so far, from `started`, into `timings[ key ]` (ADR 0017 item 5). */
  const measure = (
    key: string,
    started: number,
    then?: (ms: number) => void
  ) => {
    const mine = generation;

    void (
      renderer.backend as {
        device?: { queue?: { onSubmittedWorkDone?: () => Promise<void> } };
      }
    ).device?.queue
      ?.onSubmittedWorkDone?.()
      .then(() => {
        if (mine !== generation) return;
        const ms = performance.now() - started;

        timings[key] = ms;
        then?.(ms);
      });
  };

  return {
    /** Every bake chunk of the current light now, then the result shown with no blend (oracle 7's one-frame bake). */
    bakeNow: () => {
      if (bakes === undefined) return;
      const started = performance.now();

      stageValues();
      for (let index = 0; index < bakes.chunks; index += 1)
        bakes.runChunk(renderer, index);
      bakes.keep(renderer);
      bakes.blend(renderer, 1);
      measure('lastBakeNowMs', started);
    },
    /**
     * Builds the probes over a shaded BVH: layout, buffers, kernels, relocation and (Ultra) visibility now, then the
     * load bake of every bounce in one go and the entry for later changes. Returns an error when the BVH has no
     * shading attributes (the owner rebuilds it).
     */
    build: (
      modules: typeof ProbeBakesModule,
      bvh: StaticBvh,
      block: TerrainBlock,
      area: ProbeArea
    ): Error | undefined => {
      if (setup === null) return undefined;
      if (!bvh.shaded)
        return new Error('probe GI needs a BVH with albedo and emissive');
      drop();

      const started = performance.now();
      const heights = layerHeightsOf(
        setup.layers,
        tuning.layerBottom,
        tuning.layerTop
      );

      layout = createProbeLayout(
        block,
        { centre: area.centre, size: tuning.extent },
        setup.spacing,
        heights
      );

      const visibility = setup.storage === 'sh+visibility';

      buffers = modules.createProbeBuffers(layout, {
        bounces: setup.bounces,
        rays: setup.rays,
        visibility
      });
      bakes = modules.createProbeBakes(bvh, layout, buffers, {
        bounces: setup.bounces,
        rays: setup.rays
      });
      timings.layoutCpuMs = performance.now() - started;

      // Geometry-only: relocation (32 rays per probe, two rounds), then the Ultra tiles.
      const geometry = performance.now();

      bakes.values.rays.value = 32;
      bakes.values.range.value = tuning.rayRange;
      bakes.values.backfaceRatio.value = tuning.backfaceRatio;
      bakes.values.maxMove.value = setup.spacing / 2;
      bakes.relocate(renderer);
      for (let index = 0; index < bakes.visibilityBlocks; index += 1)
        bakes.visibilityChunk(renderer, index);
      measure('geometryMs', geometry);

      // The load bake: every bounce of every block now (the probes fade in from the sky ambient over `blendMs`).
      const registered = scheduler.register(entry);

      removeEntry = registered instanceof Error ? undefined : registered;
      if (registered instanceof Error)
        context.log?.('probe GI entry refused', {
          message: registered.message
        });

      const light = performance.now();

      if (removeEntry === undefined) {
        stageValues();
        for (let index = 0; index < bakes.chunks; index += 1)
          bakes.runChunk(renderer, index);
        bakes.keep(renderer);
        bakes.blend(renderer, 1);
      } else {
        scheduler.runNow(1 << 7);
      }

      const chunks = bakes.chunks;

      measure('loadBakeMs', light, (ms) => {
        scheduler.setChunkMs(PROBE_GI_ID, ms / Math.max(1, chunks));
      });
      timings.loadSubmitCpuMs = performance.now() - light;
      fading = true;
      frameClock[0] = Number.NaN;

      return undefined;
    },
    /** What a test reads: the setup, the layout, the memory and the measured times. */
    describe: () =>
      setup === null
        ? null
        : {
            chunks: bakes?.chunks ?? 0,
            layers: layout?.layerHeights ?? null,
            memory:
              layout === undefined
                ? null
                : probeMemoryBytes(layout.count, {
                    bounces: setup.bounces,
                    columns: layout.side * layout.side,
                    rays: setup.rays,
                    visibility: setup.storage === 'sh+visibility'
                  }),
            memoryBytes: buffers?.bytes() ?? 0,
            origin: layout?.origin ?? null,
            probes: layout?.count ?? 0,
            ready: bakes !== undefined,
            setup,
            shown: shown.value,
            side: layout?.side ?? 0,
            spacing: layout?.spacing ?? 0,
            timings: { ...timings }
          },
    /** Frees everything now. */
    dispose: () => {
      setup = null;
      drop();
      for (const item of retired) item.dispose();
      retired = [];
    },
    /** Drops the built probes (a level change, a BVH rebuild); the owner calls `build` again. */
    drop,
    /** Once a frame: frees retired pieces and advances the load fade by the frame's own time. */
    frame: (blendMs: number) => {
      if (retired.length > 0) {
        for (const item of retired) item.frames -= 1;
        const due = retired.filter((item) => item.frames <= 0);

        if (due.length > 0) {
          retired = retired.filter((item) => item.frames > 0);
          for (const item of due) item.dispose();
        }
      }

      // The clock is read only while the load fade runs (the fade's start resets it): `performance.now()` is a new heap
      // number per call, paid every frame by the all-classic match before (T-466 allocation gate).
      if (!fading) return;

      const now = performance.now();
      const last = frameClock[0] ?? Number.NaN;
      const frameMs = Number.isNaN(last) ? 0 : now - last;

      frameClock[0] = now;
      shown.value = Math.min(1, shown.value + frameMs / Math.max(1, blendMs));
      if (shown.value >= 1) fading = false;
    },
    /**
     * The materials' probe term: a `vec4` node, irradiance (rgb, times `gi.intensity`) and the probes' weight against
     * the sky ambient (a: inside the grid x `gi.share` x the load fade), or `undefined` before the probes are built.
     */
    gatherNode: (
      modules: typeof ProbeBakesModule,
      position: Node<'vec3'>,
      normal: Node<'vec3'>
    ):
      | undefined
      | {
          readonly irradiance: Node<'vec3'>;
          readonly weight: Node<'float'>;
        } => {
      if (layout === undefined || buffers === undefined) return undefined;

      const total = buffers.irradiance + buffers.visibilityVec4;
      // One read-only node for the irradiance and its visibility tail: one binding, not two.
      const display = storage(buffers.display, 'vec4', total).toReadOnly();
      const layoutNode = storage(
        buffers.layout,
        'vec4',
        buffers.layoutCount
      ).toReadOnly();
      const gather = modules.createProbeGather(
        layout,
        layoutNode,
        display,
        buffers.visibilityVec4 === 0
          ? null
          : { node: display, offset: buffers.irradiance }
      )(position, normal, normalBias) as unknown as Node<'vec4'>;

      return {
        irradiance: gather.xyz.mul(intensity),
        weight: gather.w.mul(share).mul(shown)
      };
    },
    /** The layout now (the check's CPU side). */
    layout: () => layout,
    /** Live GPU resources (buffers count as one). */
    ownedResources: () => (buffers === undefined ? 0 : 1),
    /** Development and debug builds: reads a buffer back (the frame check). */
    read: async (which: 'display' | 'layout' | 'target') => {
      const attribute: StorageBufferAttribute | undefined =
        which === 'display'
          ? buffers?.display
          : which === 'layout'
            ? buffers?.layout
            : buffers?.target;

      if (attribute === undefined) return undefined;

      return new Float32Array(await renderer.getArrayBufferAsync(attribute));
    },
    /** Sets what the level asks; `true` when the built probes no longer match (the owner drops and rebuilds). */
    setSetup: (next: null | ProbeSetup) => {
      setup = next;
    },
    /** Writes `gi` lever values; returns which effects the owner must apply (`layout`, `bvh`, `geometry`, `rebake`). */
    setTuning: (values: Partial<GiTuning>) => {
      Object.assign(tuning, values);
      intensity.value = tuning.intensity;
      share.value = tuning.share;
      normalBias.value = tuning.normalBias;
    },
    /** The setup now. */
    setup: () => setup,
    /** The `gi` levers' live record. */
    tuning: (): Readonly<GiTuning> => tuning
  };
};

/** The probe GI controller. */
export type ProbeGi = ReturnType<typeof createProbeGi>;

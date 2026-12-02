// The Modern sky under the clouds (T-460; ADR 0025, with its review's conditions R1 to R9; time-of-day-weather.md 1.4):
// `@pmndrs/sky` 0.6.0's live sky mesh (one sky-view table tap per sky pixel plus its sun disc), drawn first like the
// Classic sky box. Background mode (R4): the live mesh, not the library cube in `scene.background`, because the mesh
// keeps the sun disc sharp at 2560x1440 and the port renders its own cube with the clouds in it (`sky-cube.ts`); the
// library cube is kept at 16 per face (the smallest its PMREM accepts, R2). Built with `enableAerialPerspective: false`
// (R3); never attached to the scene, so no library light, star sprite or environment slot enters it (R5). It bakes with
// a stand-in camera at a fixed height (R6, the view height held fixed), at creation and again only when the sun the
// `sky` levers move changes or a sky lever (turbidity) is written; while a bake is pending, `frame` calls the
// library's `update` with one shared options object, so nothing is allocated per frame. Colours are anchored to the
// mission: at the mission's own sun, the sky's horizon (2 degrees up, averaged over four bearings) is scaled per channel
// to the mission's `Sky.fogColor` (`setSkyLuminanceFactor`), measured once on the GPU at creation; a lever-moved sun
// keeps that factor, so the sky then changes by the atmosphere's own ratio (time-of-day-weather.md D4).
// spec: docs/modern-rendering/time-of-day-weather.md#14-the-sky-adr-0025-with-its-reviews-conditions
import { Sky } from '@pmndrs/sky';
import {
  cameraPosition,
  mix,
  normalize,
  positionWorld,
  smoothstep,
  uniform,
  vec3,
  vec4
} from 'three/tsl';
import {
  FloatType,
  type Material,
  type Mesh,
  type Node,
  type NodeMaterial,
  PerspectiveCamera,
  RenderTarget,
  Scene,
  Vector3,
  type WebGPURenderer
} from 'three/webgpu';

import {
  applyHorizonLayer,
  HORIZON_LAYER,
  HORIZON_SKY,
  horizonWeight
} from '../../horizon-layer.ts';
import { activeLook } from '../../modern-look.ts';
import { markModernFog } from '../../world-fog-layers-node.ts';
import {
  horizonTint,
  librarySunAngles,
  sameDirection
} from './sky-time-math.ts';

/** `Sky.update`'s options, shared so a call allocates nothing (ADR 0025 R6: omitting it allocates per call). */
const SHARED_OPTS = {};

/** One of the library's lookup-table passes: its pipeline compiles without blocking. */
type LibraryPass = {
  readonly compileAsync: () => Promise<unknown>;
  /** The pass's target (`TransmittanceLUT`, `MultiScatterLUT`, `SkyViewLUT` each own one). */
  readonly renderTarget: RenderTarget;
};

/** The library sky as the port uses it: the members it reads (the library ships loose `any` types). */
type LibrarySky = {
  readonly baker: {
    readonly createSkyMesh: (options: {
      scale?: number;
      showSunDisc?: boolean;
    }) => Mesh;
    readonly multiScatterLUT: LibraryPass;
    /** The library's PMREM; on WebGPU its target is filled by compute and never bound as a render target. */
    readonly pmrem: { readonly target: null | RenderTarget };
    readonly setSkyLuminanceFactor: (factor: readonly number[]) => void;
    readonly skyViewLUT: LibraryPass;
    readonly transmittanceLUT: LibraryPass;
  };
  readonly dispose: () => void;
  readonly needsUpdate: boolean;
  readonly setSunDirection: (sun: {
    azimuth: number;
    elevation: number;
    raw?: boolean;
  }) => unknown;
  readonly setTurbidity: (value: number) => unknown;
  readonly update: (camera: PerspectiveCamera, options: object) => unknown;
};

/**
 * Builds the library sky without its constructor's shader warm-up (T-460 fix). That warm-up runs five
 * `renderer.compileAsync` calls at once (`SkyAtmosphereBaker._compileAll`, `Promise.all`), and r187's `compileAsync`
 * keeps one `_precompilationState` per renderer: when a compile yields (`Renderer.js` `yieldPreCompile`, a busy main
 * thread), another's `_finishPreCompile` clears it and a pipeline is built against the wrong target. Measured on the
 * feature sky after `levers.reset()`: "Cannot destructure property 'useFrameBufferTarget' of
 * 'this._precompilationState'", then "Async render pipeline creation failed (renderPipeline_TransmittanceLUT): ...
 * 'format' ... undefined"; the transmittance table never drew, the anchor read 0 (or a quarter of the real horizon)
 * and the sky drew black. The constructor starts the warm-up only when `renderer.compileAsync` is a function, so it is
 * hidden for that synchronous call; {@link warmUp} compiles the passes one at a time instead.
 */
const withoutLibraryWarmUp = <T>(renderer: WebGPURenderer, build: () => T) => {
  const target = renderer as unknown as Record<string, unknown>;

  Object.defineProperty(target, 'compileAsync', {
    configurable: true,
    value: undefined,
    writable: true
  });

  try {
    return build();
  } finally {
    delete target.compileAsync;
  }
};

/** Reads a life record's flag afresh (an `await` may have set it since the last read). */
const isDisposed = (life: { readonly disposed: boolean }) => life.disposed;

/** Every sky warm-up in the page, one after another, so no two `compileAsync` calls overlap (above). */
let warmUps: Promise<unknown> = Promise.resolve();

/**
 * Compiles the library's three lookup-table passes one at a time, after any other sky's warm-up. A failed compile is
 * dropped: the pass then compiles on its first bake, synchronously, as the cube capture does.
 */
const warmUp = (
  renderer: WebGPURenderer,
  sky: LibrarySky,
  life: { readonly disposed: boolean; inFlight: null | Promise<unknown> }
) => {
  const { multiScatterLUT, skyViewLUT, transmittanceLUT } = sky.baker;
  const next = warmUps.then(async () => {
    for (const pass of [transmittanceLUT, multiScatterLUT, skyViewLUT]) {
      // A sky disposed while its warm-up waited in the queue compiles nothing: a compile of a disposed pass left a
      // render object of its freed material behind, one `SkyViewLUT` per short-lived Clouds level (T-466).
      if (life.disposed) return;

      const outer = renderer.getRenderTarget();

      // The compile in flight, so a `dispose` meanwhile waits for it (below, `dispose`).
      const compile = Promise.resolve()
        .then(() => pass.compileAsync())
        .catch(() => undefined);

      life.inFlight = compile;
      await compile;
      life.inFlight = null;
      // r187 `_finishPreCompile` restores the render target that was current when the compile began: the library's
      // table, set by its `compileIntoTarget` for the compile. A compile that finishes between frames left it current,
      // so the next frame's output drew into the table (and remade a disposed one, T-466): the target is put back.
      if (renderer.getRenderTarget() === pass.renderTarget)
        renderer.setRenderTarget(outer);
      // A sky disposed during this compile is freed by its deferred `dispose`, which ran nothing until now (below).
      if (isDisposed(life)) return;
    }
  });

  warmUps = next;

  return next;
};

/** Where the sky eases from the anchored horizon to the zenith's own colour: sines of 4 and 40 degrees. */
const ZENITH_BAND = [
  Math.sin((4 * Math.PI) / 180),
  Math.sin((40 * Math.PI) / 180)
] as const;

/**
 * The zenith's gain over the per-channel anchor: the luminance-only anchor (the mission horizon's luminance over the
 * raw horizon's) divided by each channel's anchor, capped at 8 (a channel the mission's fog has none of stays dark:
 * world_4's orange sky keeps no blue).
 */
// spec: docs/modern-rendering/clouds.md#sky-and-clouds-as-built
export const zenithGainOf = (
  raw: readonly [number, number, number],
  horizon: readonly [number, number, number],
  anchor: readonly [number, number, number]
): Vector3 => {
  /** Rec. 709 luminance. */
  const luma = (c: readonly [number, number, number]) =>
    0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
  const ratio = luma(horizon) / Math.max(luma(raw), 1e-6);
  /** One channel's gain. */
  const gain = (channel: 0 | 1 | 2) =>
    anchor[channel] <= 1e-6 ? 1 : Math.min(8, ratio / anchor[channel]);

  return new Vector3(gain(0), gain(1), gain(2));
};

/** The elevation, degrees, of the horizon band the anchor measures. */
const HORIZON_ELEVATION = 2;

/** What the sky is anchored to and baked for. */
export type ModernSkyOptions = {
  /** The height the sky is baked at: the map's mean ground height, metres (R6). */
  readonly groundHeight: number;
  /** The mission's horizon, linear RGB: `Sky.fogColor` through `fogColor()` (sky.ts). */
  readonly horizon: readonly [number, number, number];
  /** The mission's own toward-sun vector, scene axes. */
  readonly missionToSun: readonly [number, number, number];
  /** Receives the horizon's tint relative to the mission's after a lever moved the sun (the sky-to-fog hook). */
  readonly onHorizonTint?: (tint: readonly [number, number, number]) => void;
  readonly renderer: WebGPURenderer;
};

/** Creates the sky; `ready` resolves once its shaders compiled and the anchor was measured. */
// spec: docs/modern-rendering/time-of-day-weather.md#14-the-sky-adr-0025-with-its-reviews-conditions
export const createModernSky = ({
  groundHeight,
  horizon,
  missionToSun,
  onHorizonTint,
  renderer
}: ModernSkyOptions) => {
  const sky = withoutLibraryWarmUp(
    renderer,
    () =>
      new Sky(renderer, {
        cubeSize: 16,
        enableAerialPerspective: false
      }) as unknown as LibrarySky
  );
  const mesh = sky.baker.createSkyMesh({ showSunDisc: true });
  const camera = new PerspectiveCamera(10, 4, 1, 1e7);
  const last = new Vector3(Number.NaN, Number.NaN, Number.NaN);
  let lastTurbidity = Number.NaN;
  let bakes = 0;
  // An object, so the async bake sees a `dispose` that ran while it awaited the compile.
  const life: { disposed: boolean; inFlight: null | Promise<unknown> } = {
    disposed: false,
    inFlight: null
  };
  let anchor: readonly [number, number, number] = [1, 1, 1];
  // Set once the anchor is measured: the sky-to-fog tint is measured only after it.
  let anchored = false;
  // T-517 Part G: off while the map look shows the Classic painted box on screen; the tables still bake for the cube.
  let onScreen = true;

  // The zenith's own colour (owner, 2026-11-20: "make it closer to the WoW reference frames"; the sky read washed). The
  // anchor sets each channel so the horizon is the mission's fog colour, and the same per-channel factor greyed the
  // whole dome. Above the horizon band the factor eases to the horizon's luminance ratio alone (`zenithGain`, one
  // channel at a time over the per-channel anchor), so the zenith keeps the atmosphere's saturated blue while the
  // horizon still meets the fog. The band up to 4 degrees, which the anchor and the tint measure, is unchanged. The
  // material is the library's one, shared by every mesh of this sky (the probe, the cube's).
  const zenithGain = uniform(new Vector3(1, 1, 1));
  const skyMaterial = mesh.material as unknown as NodeMaterial;
  const libraryColour = skyMaterial.colorNode as unknown as Node<'vec4'>;
  const up = normalize(positionWorld.sub(cameraPosition)).y;

  // T-467: the map look's zenith. `zenithHue` keeps the horizon's (the mission's) hue up the dome instead of the
  // atmosphere's blue (1 = the per-channel anchor everywhere); `zenithShade` darkens the zenith against the horizon, so
  // a single-hue sky (metalworld_2's green) reads as a gradient, deep at the top and hazy at the horizon.
  const zenithHue = uniform(1).onFrameUpdate(() => activeLook.zenithHue);
  const zenithShade = uniform(1).onFrameUpdate(() => activeLook.zenithShade);

  // T-517: with the Classic fog under a Modern sky (Volumetrics `classic`, Clouds above it) no fog node draws the
  // horizon layer, and the library's ground half showed below the fog bans' lower limit as a dark band between the far
  // plane's edge and the horizon (world_4: (128, 40, 0), `work/look-pass/band`). The sky then draws the layer itself:
  // the mission's fog colour at and below the lower ban, where the original shows its clear colour.
  // spec: docs/modern-rendering/fog.md#the-backdrop-under-the-modern-output-t-517
  const direction = normalize(positionWorld.sub(cameraPosition));
  /** 0 while the anchor's probe draws: the measure reads the atmosphere's own horizon, never the layer's colour. */
  const layerShare = uniform(1);

  skyMaterial.colorNode = vec4(
    applyHorizonLayer(
      libraryColour.rgb.mul(
        mix(
          vec3(1, 1, 1),
          mix(zenithGain, vec3(1, 1, 1), zenithHue).mul(zenithShade),
          smoothstep(ZENITH_BAND[0], ZENITH_BAND[1], up)
        )
      ),
      horizonWeight(direction).mul(HORIZON_LAYER.unfogged).mul(layerShare)
    ),
    libraryColour.a
  );
  mesh.name = 'modern-sky';
  // Hidden until the anchor is measured (T-460 fix): before it the library's raw sky is ~25x the mission's horizon and
  // drew white for the frames the warm-up and the readback take; hidden, the scene's background (the map's fog colour)
  // shows instead.
  mesh.visible = false;
  HORIZON_SKY.drawn = false;
  // The sky is never fogged at its distance (the maps fog at 500 m); the fog bans draw over it, as over the sky box.
  (mesh.material as unknown as { fog: boolean }).fog = false;
  // T-455 attempt 3: under the Modern fog it is fogged as the Classic sky box is (`sky`: all of the fog at and below the
  // horizon), so its ground half meets the fogged terrain: unfogged, world_4 stepped from the sky's (197, 93, 0) above
  // the horizon to the library's ground (73, 27, 0) below at Volumetrics medium with Clouds medium (`work/gaps/before`).
  // spec: docs/modern-rendering/fog.md#the-modern-fog-as-built
  markModernFog(mesh.material as Material, 'sky');
  camera.position.set(0, groundHeight, 0);
  camera.updateMatrixWorld();

  /** Aims the library's sun at a toward-sun vector and marks a bake; the same sun changes nothing. */
  const aim = (x: number, y: number, z: number) => {
    if (x === last.x && y === last.y && z === last.z) return false;

    last.set(x, y, z);
    const { azimuth, elevation } = librarySunAngles([x, y, z]);

    sky.setSunDirection({ azimuth, elevation, raw: true });

    return true;
  };

  /** The mean linear colour of the baked horizon, 2 degrees up over four bearings (a one-time GPU readback). */
  const measureHorizon = async (): Promise<[number, number, number] | null> => {
    // A sky disposed before or during the readbacks measures nothing: the library throws on any `baker` read after its
    // `dispose` ("Sky: instance is disposed", a page error after every Clouds level change, T-450 final validator).
    if (life.disposed) return null;

    const width = 32;
    const height = 4;
    const target = new RenderTarget(width, height, { type: FloatType });
    const scene = new Scene();
    const probe = sky.baker.createSkyMesh({ showSunDisc: false });
    const sum = [0, 0, 0];

    scene.add(probe);
    camera.fov = 2;
    camera.aspect = width / height;
    camera.updateProjectionMatrix();

    for (const bearing of [0, 90, 180, 270]) {
      const radians = (bearing * Math.PI) / 180;
      const up = Math.tan((HORIZON_ELEVATION * Math.PI) / 180);

      camera.lookAt(Math.sin(radians), groundHeight + up, Math.cos(radians));
      camera.updateMatrixWorld();
      renderer.setRenderTarget(target);
      layerShare.value = 0;
      renderer.render(scene, camera);
      layerShare.value = 1;
      renderer.setRenderTarget(null);

      const pixels = (await renderer.readRenderTargetPixelsAsync(
        target,
        0,
        0,
        width,
        height
      )) as Float32Array;

      if (isDisposed(life)) {
        probe.removeFromParent();
        target.dispose();

        return null;
      }

      for (let index = 0; index < width * height; index += 1) {
        sum[0] = (sum[0] ?? 0) + (pixels[index * 4] ?? 0);
        sum[1] = (sum[1] ?? 0) + (pixels[index * 4 + 1] ?? 0);
        sum[2] = (sum[2] ?? 0) + (pixels[index * 4 + 2] ?? 0);
      }
    }

    probe.removeFromParent();
    target.dispose();

    const samples = 4 * width * height;

    return [
      (sum[0] ?? 0) / samples,
      (sum[1] ?? 0) / samples,
      (sum[2] ?? 0) / samples
    ];
  };
  /** The horizon at the mission's sun after the anchor: the mission's fog colour, measured. */
  let missionHorizon: readonly [number, number, number] = horizon;

  /** Measures the baked horizon at the mission's sun and sets the per-channel factor that makes it the mission's. */
  const measureAnchor = async () => {
    const raw = await measureHorizon();

    if (raw === null || isDisposed(life)) return;

    anchor = [
      horizon[0] / Math.max(raw[0], 1e-6),
      horizon[1] / Math.max(raw[1], 1e-6),
      horizon[2] / Math.max(raw[2], 1e-6)
    ];
    missionHorizon = [
      raw[0] * anchor[0],
      raw[1] * anchor[1],
      raw[2] * anchor[2]
    ];
    sky.baker.setSkyLuminanceFactor(anchor);
    zenithGain.value.copy(zenithGainOf(raw, horizon, anchor));
    anchored = true;
    mesh.visible = onScreen;
    HORIZON_SKY.drawn = onScreen;
  };
  // A lever-moved sun's horizon is measured once its bake has finished; the tint goes to `onHorizonTint`.
  let tintPending = false;
  let tintBusy = false;

  /** Frees the library sky: its tables, cube and PMREM (`dispose`, once no compile of its tables is in flight). */
  const releaseSky = () => {
    // `SkyPmrem.dispose` disposes its render target, and three r187 frees a target's textures on that event only
    // for a target it has registered (`Textures.js:222-228`; a render-target texture has no `dispose` listener of its
    // own, `:489`). The library fills its PMREM by compute and never binds the target, so its texture stayed, one
    // 16x16 cube per Clouds rebuild (T-466 memory oracle): the target is registered, then disposed again.
    // The tables' targets the same way: a sky disposed before its first bake never bound them (T-466).
    const { multiScatterLUT, skyViewLUT, transmittanceLUT } = sky.baker;
    const targets = [
      sky.baker.pmrem.target,
      transmittanceLUT.renderTarget,
      multiScatterLUT.renderTarget,
      skyViewLUT.renderTarget
    ];

    // Registered before the library's `dispose` (which disposes each target), so that event frees the textures,
    // including one the scene pass made by sampling a table the library had not drawn yet.
    for (const target of targets)
      if (target !== null) renderer.initRenderTarget(target);
    sky.dispose();
  };

  aim(missionToSun[0], missionToSun[1], missionToSun[2]);

  const ready = (async () => {
    await warmUp(renderer, sky, life);

    if (isDisposed(life)) return;

    // The first bake at the mission's sun, then the anchor measured on it (the factor starts at 1).
    sky.update(camera, SHARED_OPTS);
    bakes += 1;
    await measureAnchor();
  })();

  return {
    /** The per-channel factor the horizon anchor set (1, 1, 1 until measured). */
    anchor: () => anchor,
    /** What a test reads. */
    describe: () => ({
      anchor,
      backgroundMode: 'live-mesh',
      bakes,
      cubeSize: 16,
      library: '@pmndrs/sky@0.6.0',
      sun: [last.x, last.y, last.z]
    }),
    /** Frees the library sky (its tables, cube and PMREM) and takes the mesh out of the scene. */
    dispose: () => {
      life.disposed = true;
      mesh.removeFromParent();
      HORIZON_SKY.drawn = false;

      // A lookup-table compile in flight builds its pipeline against the table's texture after this call: freed now,
      // the texture has no GPU format and r187 logs "Async render pipeline creation failed (renderPipeline_
      // TransmittanceLUT): ... 'format' ... undefined" (iceland, a dusk mix right after a Clouds rebuild; T-450 final
      // validator). The library sky is freed once that compile has settled; the mesh is out of the scene already.
      if (life.inFlight === null) releaseSky();
      else void life.inFlight.then(releaseSky);
    },

    /**
     * Once per frame: re-aims at the scene's sun (the `sky` levers move it) and re-bakes only when it or the turbidity
     * changed, or while the library still has a bake pending. A steady sky makes no library call.
     */
    frame: (toSun: Vector3, turbidity: number) => {
      // T-460 fix: the sky stays at the mission's sun until the anchor is measured there. Re-aimed earlier (a sky built
      // with a lever-moved sun, or the first frame beating the compile), the anchor took the moved sun's horizon as
      // the mission's: the dusk sky was anchored as bright as the mission's, and the sky-to-fog tint read 1.
      if (!anchored || isDisposed(life)) return;

      const moved = aim(toSun.x, toSun.y, toSun.z);

      if (turbidity !== lastTurbidity) {
        lastTurbidity = turbidity;
        sky.setTurbidity(turbidity);
      }

      if (moved || sky.needsUpdate) {
        sky.update(camera, SHARED_OPTS);
        bakes += 1;
      }

      if (moved) tintPending = true;

      // The sky-to-fog hook: the new horizon over the mission's, exactly 1 at the mission's own sun (no readback).
      // T-460 fix: it runs only after the anchor (above; a horizon measured before it is the library's raw sky, ~25x
      // the mission's fog, which clamped the tint to 4 and washed the swamp to white whenever the first frame beat the
      // anchor), and the mission's sun is matched within a tolerance (the scene's sun, normalised again, differs from it
      // by an ulp).
      if (
        tintPending &&
        !tintBusy &&
        !sky.needsUpdate &&
        onHorizonTint !== undefined
      ) {
        tintPending = false;

        if (sameDirection([toSun.x, toSun.y, toSun.z], missionToSun)) {
          onHorizonTint([1, 1, 1]);
        } else {
          tintBusy = true;
          // In its own task, never inside a render (T-460 fix): `frame` runs within the pipeline's render, and the
          // probe's draw there reset the render target, so a frame read into a target (the harness's scene stats)
          // got nothing.
          setTimeout(() => {
            void measureHorizon().then((now) => {
              tintBusy = false;
              if (now !== null && !isDisposed(life))
                onHorizonTint(horizonTint(now, missionHorizon));
            });
          }, 0);
        }
      }
    },
    mesh,
    /** Resolves when the shaders compiled and the anchor is set. */
    ready,
    /** A second live mesh over the same tables (for the sky cube's scene). */
    secondMesh: () => sky.baker.createSkyMesh({ showSunDisc: false }),
    /** Shows the sky on screen, or leaves the screen to the Classic box (T-517 Part G); the cube keeps its own mesh. */
    setOnScreen: (on: boolean) => {
      onScreen = on;
      mesh.visible = anchored && on;
      HORIZON_SKY.drawn = mesh.visible;
    }
  };
};

/** The Modern sky: the success value of {@link createModernSky}. */
export type ModernSky = ReturnType<typeof createModernSky>;

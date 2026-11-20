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
  FloatType,
  type Material,
  type Mesh,
  PerspectiveCamera,
  RenderTarget,
  Scene,
  Vector3,
  type WebGPURenderer
} from 'three/webgpu';

import { markModernFog } from '../../world-fog-layers-node.ts';
import { horizonTint, librarySunAngles } from './sky-time-math.ts';

/** `Sky.update`'s options, shared so a call allocates nothing (ADR 0025 R6: omitting it allocates per call). */
const SHARED_OPTS = {};

/** The library sky as the port uses it: the members it reads (the library ships loose `any` types). */
type LibrarySky = {
  readonly baker: {
    readonly createSkyMesh: (options: {
      scale?: number;
      showSunDisc?: boolean;
    }) => Mesh;
    readonly setSkyLuminanceFactor: (factor: readonly number[]) => void;
  };
  readonly compileAsync: () => Promise<void>;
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
  const sky = new Sky(renderer, {
    cubeSize: 16,
    enableAerialPerspective: false
  }) as unknown as LibrarySky;
  const mesh = sky.baker.createSkyMesh({ showSunDisc: true });
  const camera = new PerspectiveCamera(10, 4, 1, 1e7);
  const last = new Vector3(Number.NaN, Number.NaN, Number.NaN);
  let lastTurbidity = Number.NaN;
  let bakes = 0;
  // An object, so the async bake sees a `dispose` that ran while it awaited the compile.
  const life = { disposed: false };
  let anchor: readonly [number, number, number] = [1, 1, 1];

  mesh.name = 'modern-sky';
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
  const measureHorizon = async (): Promise<[number, number, number]> => {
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
      renderer.render(scene, camera);
      renderer.setRenderTarget(null);

      const pixels = (await renderer.readRenderTargetPixelsAsync(
        target,
        0,
        0,
        width,
        height
      )) as Float32Array;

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
  };
  // A lever-moved sun's horizon is measured once its bake has finished; the tint goes to `onHorizonTint`.
  let tintPending = false;
  let tintBusy = false;

  aim(missionToSun[0], missionToSun[1], missionToSun[2]);

  const ready = (async () => {
    await sky.compileAsync();

    if (life.disposed) return;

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
      sky.dispose();
    },
    /**
     * Once per frame: re-aims at the scene's sun (the `sky` levers move it) and re-bakes only when it or the turbidity
     * changed, or while the library still has a bake pending. A steady sky makes no library call.
     */
    frame: (toSun: Vector3, turbidity: number) => {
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
      if (
        tintPending &&
        !tintBusy &&
        !sky.needsUpdate &&
        onHorizonTint !== undefined
      ) {
        tintPending = false;

        if (
          toSun.x === missionToSun[0] &&
          toSun.y === missionToSun[1] &&
          toSun.z === missionToSun[2]
        ) {
          onHorizonTint([1, 1, 1]);
        } else {
          tintBusy = true;
          void measureHorizon().then((now) => {
            tintBusy = false;
            if (!life.disposed) onHorizonTint(horizonTint(now, missionHorizon));
          });
        }
      }
    },
    mesh,
    /** Resolves when the shaders compiled and the anchor is set. */
    ready,
    /** A second live mesh over the same tables (for the sky cube's scene). */
    secondMesh: () => sky.baker.createSkyMesh({ showSunDisc: false })
  };
};

/** The Modern sky: the success value of {@link createModernSky}. */
export type ModernSky = ReturnType<typeof createModernSky>;

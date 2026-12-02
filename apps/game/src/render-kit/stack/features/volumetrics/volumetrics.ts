// The Modern volumetrics of a pipeline (T-462): what the resolved Volumetrics quality level builds now. `medium` builds
// the volumetric shadow map and the screen-march shafts stage; `high` and `ultra` build the shadow map and the froxel
// fog volume, which the fog feature reads in place of its march (`world-fog-layers-node.ts`, evaluator `volume`) and
// which carries the shafts. `frame` runs the shadow map, the volume's compute passes and the shafts' uniforms before the
// scene pass. A level change builds the new pieces and retires the old ones, which the pipeline frees after a frame has
// drawn without them; Classic and `low` build nothing. Inputs other phases drive: the cloud shadow (T-460), local-light
// in-scatter sources (the local-lights phase, empty here), lightning flashes (the weather phase) and local fog volumes.
// spec: docs/modern-rendering/volumetrics.md#volumetrics-as-built-t-462
import type {
  Camera,
  DirectionalLight,
  Node,
  Scene,
  TextureNode,
  WebGPURenderer
} from 'three/webgpu';

import { float } from 'three/tsl';

import type { StageContext } from '../../pipeline.ts';
import type { LayerFogUniforms } from '../../world-fog-layers-node.ts';

import { createNoiseVolume } from '../clouds/clouds-volume.ts';
import { localLightTuning } from '../local-lights/params.ts';
import {
  createFogVolume,
  type FogVolume,
  type VisibilityAt
} from './fog-volume.ts';
import { createGodRays, type GodRays } from './god-rays.ts';
import { type GroundFogTerrain, groundFogTuning } from './ground-fog-params.ts';
import { createGroundFog, type GroundFog } from './ground-fog.ts';
import { createLightShafts, type LightShafts } from './light-shafts.ts';
import {
  type LocalFogVolume,
  MAX_FLASHES,
  NO_VOLUMETRICS,
  sameVolumetrics,
  type VolumeFlash,
  type VolumeLamp,
  type VolumetricsSetup,
  volumetricTuning
} from './volumetric-params.ts';
import {
  createVolumetricShadow,
  type VolumetricShadow
} from './volumetric-shadow.ts';

/** What the volumetrics read and where their stage goes. */
export type VolumetricsContext = Readonly<{
  camera: Camera;
  /** The frame clock and the drawn wind (the pipeline's `skyFrame`), for the drifting noise. */
  clock?: () => Readonly<{
    seconds: number;
    windSpeed: number;
    windX: number;
    windY: number;
  }>;
  /** The fog's layer uniforms (the render stack's fog model). */
  fog: () => LayerFogUniforms | undefined;
  /** The pre-pass depth texture node (`prePassDepth`), when a pre-pass is mounted (for ground fog ray thickness). */
  prePassDepth?: () => TextureNode | undefined;
  /** Rebuilds the pipeline's graph (the scene stage composites the shafts through {@link composite}). */
  rebuild: () => void;
  renderer: WebGPURenderer;
  scene: Scene;
  sun: DirectionalLight;
}>;

/** Metres a strike's flash sits above its end point in the volume (inside the bolt, between ground and cloud). */
const FLASH_LIFT = 60;

/** One built level. */
type Built = {
  /** The screen-space god rays (T-467 round 4), at `medium` and above. */
  godRays: GodRays | undefined;
  /** Low-lying ground fog sheet on opt-in maps (T-541), at `medium` and above. */
  groundFog: GroundFog | undefined;
  /** The tiling noise volume of `fog.volumeNoise` (`ultra`), baked once. */
  noise: ReturnType<typeof createNoiseVolume> | undefined;
  shadow: undefined | VolumetricShadow;
  shafts: LightShafts | undefined;
  volume: FogVolume | undefined;
};

/** Creates the volumetrics of a pipeline; `retire` hands a replaced piece to the pipeline to free after a frame. */
// spec: docs/modern-rendering/volumetrics.md#volumetrics-as-built-t-462
export const createVolumetrics = (
  context: VolumetricsContext,
  retire: (old: { readonly dispose: () => void }) => void
) => {
  let setup: VolumetricsSetup = NO_VOLUMETRICS;
  let built: Built = {
    godRays: undefined,
    groundFog: undefined,
    noise: undefined,
    shadow: undefined,
    shafts: undefined,
    volume: undefined
  };
  let groundFogTerrain: GroundFogTerrain | undefined;
  let cloudShadow: undefined | VisibilityAt;
  let lamps: readonly VolumeLamp[] = [];
  /** Whether the built volume holds the lamps now. */
  let lampsDrawn = false;
  let flashes: readonly VolumeFlash[] = [];
  /** The strike flashes handed to the volume each frame (`readFlashes`), reused: nothing is allocated per frame. */
  const strikeFlashes = Array.from({ length: MAX_FLASHES }, () => ({
    colour: [1, 1, 1] as [number, number, number],
    intensity: 0,
    position: [0, 0, 0] as [number, number, number],
    radius: 300
  }));
  /** Writes one strike flash the lightning reports into {@link strikeFlashes} (made once, T-466). */
  const visitFlash = (
    index: number,
    x: number,
    y: number,
    z: number,
    value: number,
    colour: Readonly<{ b: number; g: number; r: number }>
  ) => {
    const flash = strikeFlashes[index];

    if (flash === undefined) return;
    flash.position[0] = x;
    flash.position[1] = y + FLASH_LIFT;
    flash.position[2] = z;
    flash.intensity = value * volumetricTuning.flashScatter;
    flash.colour[0] = colour.r;
    flash.colour[1] = colour.g;
    flash.colour[2] = colour.b;
    flash.radius = volumetricTuning.flashRadius;
  };
  let localVolumes: readonly LocalFogVolume[] = [];
  let frameIndex = 0;

  /** The sun's visibility the shafts and the volume read: the shadow map, times the cloud shadow when there is one. */
  const visibilityOf = (shadow: VolumetricShadow): VisibilityAt => {
    const clouds = cloudShadow;

    return clouds === undefined
      ? shadow.visibility
      : (point) => shadow.visibility(point).mul(clouds(point));
  };

  /** Builds the shafts stage over the current shadow map and cloud shadow, replacing any. */
  const buildShafts = (shadow: VolumetricShadow, fog: LayerFogUniforms) => {
    if (built.shafts !== undefined) retire(built.shafts);

    const shafts = createLightShafts(
      {
        camera: context.camera,
        fog,
        layers: setup.layers,
        renderer: context.renderer,
        shadow: visibilityOf(shadow),
        shadowDebug: shadow.debug,
        sun: context.sun
      },
      setup.shaftScale,
      setup.shaftSteps,
      volumetricTuning
    );

    built.shafts = shafts;
    context.rebuild();

    return undefined;
  };

  /** Drops everything built (to the pipeline's retired list). */
  const drop = () => {
    if (built.shafts !== undefined) {
      retire(built.shafts);
      built.shafts = undefined;
      context.rebuild();
    }

    if (built.godRays !== undefined) {
      retire(built.godRays);
      context.rebuild();
    }
    if (built.groundFog !== undefined) retire(built.groundFog);
    if (built.volume !== undefined) retire(built.volume);
    if (built.noise !== undefined) retire(built.noise);
    if (built.shadow !== undefined) retire(built.shadow);
    built = {
      godRays: undefined,
      groundFog: undefined,
      noise: undefined,
      shadow: undefined,
      shafts: undefined,
      volume: undefined
    };
  };

  return {
    /** Whether anything is built. */
    active: () =>
      built.shadow !== undefined ||
      built.volume !== undefined ||
      built.groundFog !== undefined,
    /**
     * The `medium` shafts over the scene pass's colour (the scene stage calls it before the additive particles and the
     * resolve); the colour unchanged when no shafts are built.
     */
    composite: (colour: Node, scenePass: StageContext['scenePass']) => {
      const shafted =
        built.shafts === undefined
          ? colour
          : built.shafts.apply(colour, scenePass);

      // T-467 round 4: the screen-space god rays over the shafted colour, still before the tone curve.
      return built.godRays === undefined
        ? shafted
        : built.godRays.apply(shafted, scenePass);
    },
    /** What a test reads. */
    describe: () => ({
      flashes: flashes.length,
      godRays: built.godRays?.describe() ?? null,
      groundFog: built.groundFog?.describe() ?? null,
      lamps: setup.lamps ? Math.min(lamps.length, 16) : 0,
      localVolumes: localVolumes.length,
      noise: built.noise !== undefined,
      setup: { ...setup },
      shadow: built.shadow?.describe() ?? null,
      shafts: built.shafts?.describe() ?? null,
      volume: built.volume?.describe() ?? null
    }),
    /** Frees everything now (the pipeline's teardown). */
    dispose: () => {
      built.godRays?.dispose();
      built.groundFog?.dispose();
      built.shafts?.dispose();
      built.volume?.dispose();
      built.noise?.dispose();
      built.shadow?.dispose();
      built = {
        godRays: undefined,
        groundFog: undefined,
        noise: undefined,
        shadow: undefined,
        shafts: undefined,
        volume: undefined
      };
      setup = NO_VOLUMETRICS;
    },
    /** Before the scene pass: the shadow map when due, the volume's passes, the shafts' uniforms and ground fog. */
    frame: () => {
      if (
        built.shadow === undefined &&
        built.volume === undefined &&
        built.groundFog === undefined
      )
        return;
      built.shadow?.frame();
      // Placed lamps reach the volume only at `ultra` (`fog.volumeLamps`) and while the debug switch allows.
      const lampsOn = setup.lamps && volumetricTuning.lamps;

      if (lampsOn !== lampsDrawn) {
        lampsDrawn = lampsOn;
        built.volume?.setLamps(lampsOn ? lamps : []);
      }

      const clock = context.clock?.();

      built.volume?.frame(clock);
      built.groundFog?.frame(clock);
      built.shafts?.frame(frameIndex);
      built.godRays?.frame(frameIndex);
      frameIndex += 1;
    },
    /** Live resources this feature owns (textures, passes, stages). */
    ownedResources: () =>
      (built.shadow === undefined ? 0 : 2) +
      (built.volume === undefined ? 0 : 3) +
      (built.shafts === undefined ? 0 : 1) +
      (built.godRays === undefined ? 0 : 1) +
      (built.groundFog === undefined ? 0 : built.groundFog.ownedResources()),
    /**
     * Takes this frame's lightning strikes from the weather (the weather phase's `particles.flashes`) into the volume,
     * when the level asks (`weather.flashInFogVolume`, the volume built): each strike's point lifted toward its bolt,
     * its envelope times `volumetrics.flashScatter`, its colour, `volumetrics.flashRadius`. Per frame, outside the history.
     */
    readFlashes: (
      read: (
        visit: (
          index: number,
          x: number,
          y: number,
          z: number,
          value: number,
          colour: Readonly<{ b: number; g: number; r: number }>
        ) => void
      ) => void
    ) => {
      if (!setup.flashes || built.volume === undefined) return;

      // An indexed loop and a visitor made once: a closure and an iterator per frame were this path's allocation (T-466).
      // eslint-disable-next-line @typescript-eslint/prefer-for-of -- an indexed loop makes no iterator on the frame path (T-466)
      for (let index = 0; index < strikeFlashes.length; index += 1) {
        const flash = strikeFlashes[index];

        if (flash !== undefined) flash.intensity = 0;
      }
      read(visitFlash);
      built.volume.setFlashes(strikeFlashes);
    },
    /**
     * Builds what a resolved Volumetrics level asks for, at a frame boundary: the same setup is kept, another one
     * replaces every piece (the replaced pieces are freed after a frame drew without them).
     */
    set: (next: VolumetricsSetup): Error | undefined => {
      if (sameVolumetrics(next, setup)) return undefined;
      drop();
      setup = next;

      const fog = context.fog();

      if (fog === undefined) return undefined;

      // The shadow map only where shafts need it (`shafts-need-shadows` drops it with Shadow quality `classic`); the
      // volume is built without it then, its cells all lit.
      const shadow =
        setup.shadowMapSize === null
          ? undefined
          : createVolumetricShadow(
              {
                camera: context.camera,
                renderer: context.renderer,
                scene: context.scene,
                sun: context.sun
              },
              setup.shadowMapSize,
              volumetricTuning
            );

      built.shadow = shadow;

      if (setup.grid !== null) {
        if (setup.noise) {
          built.noise = createNoiseVolume();
          built.noise.run(context.renderer);
        }

        const volume = createFogVolume(
          {
            camera: context.camera,
            fog,
            layers: setup.layers,
            ...(built.noise === undefined ? {} : { noise: built.noise.volume }),
            renderer: context.renderer,
            shadow: shadow?.visibility ?? (() => float(1)),
            sun: context.sun
          },
          setup.grid,
          setup.history,
          volumetricTuning,
          localLightTuning
        );

        volume.setSources({ cloudShadow });
        lampsDrawn = setup.lamps && volumetricTuning.lamps;
        volume.setLamps(lampsDrawn ? lamps : []);
        volume.setFlashes(flashes);
        volume.setLocalVolumes(localVolumes);
        built.volume = volume;
      }

      if (setup.shafts === 'march' && shadow !== undefined) {
        buildShafts(shadow, fog);
      }

      // T-541: low-lying ground fog sheet on opt-in maps (`high`, `ultra`).
      if (setup.groundFog) {
        const groundFog = createGroundFog(
          {
            camera: context.camera,
            density: setup.groundFogDensity,
            disturbance: setup.groundFogDisturbance,
            fog,
            prePassDepth: context.prePassDepth?.(),
            renderer: context.renderer,
            scene: context.scene
          },
          groundFogTuning
        );

        if (groundFogTerrain !== undefined) {
          groundFog.setTerrain(groundFogTerrain);
        }
        built.groundFog = groundFog;
      }

      // T-467 round 4: the god rays at every level that builds a shadow map or a volume (`medium` and above).
      if (built.shadow !== undefined || built.volume !== undefined) {
        built.godRays = createGodRays(
          { camera: context.camera, sun: context.sun },
          volumetricTuning
        );
        context.rebuild();
      }

      return undefined;
    },
    /** The cloud shadow the sun's visibility multiplies (T-460); a change rebuilds the passes, not the volumes. */
    setCloudShadow: (next: undefined | VisibilityAt) => {
      if (next === cloudShadow) return;
      cloudShadow = next;
      built.volume?.setSources({ cloudShadow });

      const fog = context.fog();

      if (
        built.shafts !== undefined &&
        built.shadow !== undefined &&
        fog !== undefined
      ) {
        buildShafts(built.shadow, fog);
      }
    },
    /** Updates bot disturber positions (flat `x, y, z, radiusScale` tuples in scene space) for ground fog trails. */
    setDisturbers: (packed: Float32Array, count: number) => {
      built.groundFog?.setDisturbers(packed, count);
    },
    /** The lightning flashes lit this frame (the weather phase; at most four, per frame, never in the history). */
    setFlashes: (next: readonly VolumeFlash[]) => {
      flashes = next;
      built.volume?.setFlashes(next);
    },
    /** Supplies or clears the map's terrain heightfield and water regions for the ground fog sheet (T-541). */
    setGroundFogTerrain: (terrain: GroundFogTerrain | undefined) => {
      groundFogTerrain = terrain;
      built.groundFog?.setTerrain(terrain);
    },
    /**
     * The placed lamps the volume injects (the local-lights phase's static emitters, `localLights.statics()`): read only while the level
     * injects lamps (`fog.volumeLamps`, `ultra`); explosion and projectile lights never come here.
     */
    setLamps: (next: readonly VolumeLamp[]) => {
      if (next === lamps) return;
      lamps = next;
      if (lampsDrawn) built.volume?.setLamps(lamps);
    },
    /** The local fog volumes (at most four), on their owner's clock. */
    setLocalVolumes: (next: readonly LocalFogVolume[]) => {
      localVolumes = next;
      built.volume?.setLocalVolumes(next);
    },
    /** The setup built now. */
    setup: () => setup,
    /** Debug read-out: the share of the volumetric shadow map a caster covers, or null without one. */
    shadowCoverage: async () =>
      built.shadow === undefined ? null : built.shadow.coverage(),
    /** The fog volume the fog feature reads, when one is built. */
    volume: () => built.volume
  };
};

/** The volumetrics: the success value of {@link createVolumetrics}. */
export type Volumetrics = ReturnType<typeof createVolumetrics>;

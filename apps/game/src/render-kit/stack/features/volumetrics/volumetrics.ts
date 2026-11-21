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
  Scene,
  WebGPURenderer
} from 'three/webgpu';

import type { PipelineStage } from '../../pipeline.ts';
import type { LayerFogUniforms } from '../../world-fog-layers-node.ts';

import {
  createFogVolume,
  type FogVolume,
  type VisibilityAt
} from './fog-volume.ts';
import { createLightShafts, type LightShafts } from './light-shafts.ts';
import {
  type LocalFogVolume,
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
  /** Adds the shafts stage to the pipeline (and rebuilds its graph). */
  addStage: (stage: PipelineStage) => Error | undefined;
  camera: Camera;
  /** The fog's layer uniforms (the render stack's fog model). */
  fog: () => LayerFogUniforms | undefined;
  /** Removes a stage by id (and rebuilds the graph). */
  removeStage: (id: string) => Error | undefined;
  renderer: WebGPURenderer;
  scene: Scene;
  sun: DirectionalLight;
}>;

/** One built level. */
type Built = {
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
    shadow: undefined,
    shafts: undefined,
    volume: undefined
  };
  let cloudShadow: undefined | VisibilityAt;
  let lamps: readonly VolumeLamp[] = [];
  let flashes: readonly VolumeFlash[] = [];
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
    if (built.shafts !== undefined) {
      context.removeStage(built.shafts.stage.id);
      retire(built.shafts);
    }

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

    return context.addStage(shafts.stage);
  };

  /** Drops everything built (to the pipeline's retired list). */
  const drop = () => {
    if (built.shafts !== undefined) {
      context.removeStage(built.shafts.stage.id);
      retire(built.shafts);
    }

    if (built.volume !== undefined) retire(built.volume);
    if (built.shadow !== undefined) retire(built.shadow);
    built = { shadow: undefined, shafts: undefined, volume: undefined };
  };

  return {
    /** Whether anything is built. */
    active: () => built.shadow !== undefined || built.volume !== undefined,
    /** What a test reads. */
    describe: () => ({
      flashes: flashes.length,
      lamps: setup.lamps ? Math.min(lamps.length, 16) : 0,
      localVolumes: localVolumes.length,
      notBuilt: setup.noise ? ['fog.volumeNoise'] : [],
      setup: { ...setup },
      shadow: built.shadow?.describe() ?? null,
      shafts: built.shafts?.describe() ?? null,
      volume: built.volume?.describe() ?? null
    }),
    /** Frees everything now (the pipeline's teardown). */
    dispose: () => {
      built.shafts?.dispose();
      built.volume?.dispose();
      built.shadow?.dispose();
      built = { shadow: undefined, shafts: undefined, volume: undefined };
      setup = NO_VOLUMETRICS;
    },
    /** Before the scene pass: the shadow map when due, the volume's passes, the shafts' uniforms. */
    frame: () => {
      if (built.shadow === undefined) return;
      built.shadow.frame();
      built.volume?.frame();
      built.shafts?.frame(frameIndex);
      frameIndex += 1;
    },
    /** Live resources this feature owns (textures, passes, stages). */
    ownedResources: () =>
      (built.shadow === undefined ? 0 : 2) +
      (built.volume === undefined ? 0 : 3) +
      (built.shafts === undefined ? 0 : 1),
    /**
     * Builds what a resolved Volumetrics level asks for, at a frame boundary: the same setup is kept, another one
     * replaces every piece (the replaced pieces are freed after a frame drew without them).
     */
    set: (next: VolumetricsSetup): Error | undefined => {
      if (sameVolumetrics(next, setup)) return undefined;
      drop();
      setup = next;

      const fog = context.fog();

      if (setup.shadowMapSize === null || fog === undefined) return undefined;

      const shadow = createVolumetricShadow(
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
        const volume = createFogVolume(
          {
            camera: context.camera,
            fog,
            layers: setup.layers,
            renderer: context.renderer,
            shadow: shadow.visibility,
            sun: context.sun
          },
          setup.grid,
          setup.history,
          volumetricTuning
        );

        volume.setSources({ cloudShadow });
        volume.setLamps(setup.lamps ? lamps : []);
        volume.setFlashes(flashes);
        volume.setLocalVolumes(localVolumes);
        built.volume = volume;
      }

      return setup.shafts === 'march' ? buildShafts(shadow, fog) : undefined;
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
    /** The lightning flashes lit this frame (the weather phase; at most four, per frame, never in the history). */
    setFlashes: (next: readonly VolumeFlash[]) => {
      flashes = next;
      built.volume?.setFlashes(next);
    },
    /**
     * The placed lamps the volume injects (the local-lights phase's static emitters, `localLights.statics()`): read only while the level
     * injects lamps (`fog.volumeLamps`, `ultra`); explosion and projectile lights never come here.
     */
    setLamps: (next: readonly VolumeLamp[]) => {
      lamps = next;
      built.volume?.setLamps(setup.lamps ? lamps : []);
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

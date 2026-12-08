// The graphics settings of a scene's render stack (ADR 0050): the current choice, one value per setting, resolved by
// `@botzin/graphics-presets` and applied to the pipeline at a frame boundary. Only built features reach the frame;
// a setting whose feature is not built is kept, resolved and reported "not built". Today the built part is selective
// bloom (`bloomIntensity`); every other setting at `classic` is today's Classic frame. A change resolves once and never
// runs per frame. The lever group `graphics` (`graphics-levers.ts`) and the debug commands (`debug/graphics-commands.ts`)
// drive it in debug builds; a settings screen will drive it for players later (ADR 0018 Decision 1.3).
// spec: docs/modern-rendering/quality-tiers.md#levers
import {
  applyToAll,
  type ResolvedSettings,
  resolveSettings
} from '@botzin/graphics-presets/resolve-settings';
import { type DeviceFacts, FULL_DEVICE } from '@botzin/graphics-presets/rules';
import {
  CLASSIC_GEOMETRY_DETAIL_SCALE,
  isLevel,
  type Level,
  SettingsError,
  type SettingValue
} from '@botzin/graphics-presets/settings';

import type { DynamicResolution } from './dynamic-resolution.ts';
import type { Ambient } from './features/ambient.ts';
import type { BloomParams } from './features/bloom.ts';
import type { FrameView } from './features/frame-view.ts';
import type { ResolveTunables } from './features/resolve.ts';

import { setCameraTaste } from '../../renderer/camera-taste.ts';
import {
  type AmbientSetup,
  ambientSetupOf
} from './features/ambient-params.ts';
import {
  type CloudsParams,
  cloudsParamsOf
} from './features/clouds/clouds-params.ts';
import {
  type LiquidSetup,
  liquidSetupOf
} from './features/liquids/liquid-params.ts';
import {
  type LocalLightParams,
  localLightParamsOf
} from './features/local-lights/params.ts';
import {
  type ParticleSetup,
  particleSetupOf
} from './features/particles/particle-params.ts';
import {
  type ReflectionSetup,
  reflectionSetupOf
} from './features/reflection-params.ts';
import {
  type ShadowTuning,
  type SunShadowParams,
  sunShadowParamsOf
} from './features/sun-shadow-params.ts';
import {
  type TextureFilterSetup,
  textureFilterSetupOf
} from './features/texture-filter-params.ts';
import {
  type VolumetricsSetup,
  volumetricsSetupOf
} from './features/volumetrics/volumetric-params.ts';
import { type FrameSetup, frameSetupOf } from './frame-setup.ts';
import { cameraTasteOf, type LensSetup, lensSetupOf } from './lens-setup.ts';
import { type ResolveSetup, resolveSetupOf } from './resolve-setup.ts';
import { viewDistanceOf } from './view-distance.ts';
import { type FogSetup, fogSetupOf } from './world-fog-layers.ts';

/** The debug view of a frame input (`frame.view`, `frame.viewLevel`; T-453). */
export type FrameViewChoice = {
  readonly level: number;
  /** What an HDR view (`emissive`, `localLights`, `particleEmissive`) is divided by; the pipeline's 20 when unset. */
  readonly stretch?: number;
  readonly view: FrameView;
};

/**
 * What the settings apply to: the pipeline's feature switch (ADR 0018 Decision 1.4) and, where the target has one, its
 * frame backbone (T-453: the lighting model, MRT velocity, the pre-pass and the depth pyramid).
 */
export type GraphicsTarget = {
  /** The Modern ambient controller (T-458), where the target has one: its levers and checks read it. */
  readonly ambient?: Ambient;
  /** The run-time render scale the `dynamicResolution` levers drive (T-456), where the target has one. */
  readonly resolution?: DynamicResolution;
  /** The Modern ambient a resolved mix asks for (T-458); `undefined` builds none. */
  readonly setAmbient?: (setup: AmbientSetup | undefined) => Error | undefined;
  /** The Modern sky and clouds of the resolved Clouds quality (T-460); `undefined` keeps the Classic sky. */
  readonly setClouds?: (clouds: CloudsParams | undefined) => Error | undefined;
  readonly setFeatures: (features: {
    readonly bloom?: BloomParams;
  }) => Error | undefined;
  /** Where the target owns a fog (T-455): Classic's, or the Modern layers a Volumetrics level asks for. */
  readonly setFog?: (fog: FogSetup) => Error | undefined;
  readonly setFrame?: (frame: FrameSetup) => Error | undefined;
  readonly setFrameView?: (view: FrameViewChoice) => Error | undefined;
  /** The scene's projected size multiplier for geometry LOD. */
  readonly setGeometryDetail?: (scale: number) => void;
  /** The output transform and the lens stages (T-457, lens-effects.md), applied after the frame they read. */
  readonly setLens?: (lens: LensSetup) => Error | undefined;
  /** The water, acid and lava of the resolved Liquid quality (T-461), where the target has them. */
  readonly setLiquids?: (setup: LiquidSetup) => Error | undefined;
  /** The Modern local lights of the resolved Shadow quality (T-463); `undefined` keeps the Classic lights. */
  readonly setLocalLights?: (
    lights: LocalLightParams | undefined,
    level: string
  ) => Error | undefined;
  /** The Modern particles and the map's weather of the resolved Particle quality (T-465). */
  readonly setParticles?: (setup: ParticleSetup) => Error | undefined;
  /** The water and material reflections of the resolved Reflection quality (T-459), where the target has them. */
  readonly setReflections?: (setup: ReflectionSetup) => Error | undefined;
  /** The resolve and render scale (T-456), where the target has them. */
  readonly setResolve?: (
    setup: ResolveSetup,
    tunables?: ResolveTunables
  ) => Error | undefined;
  /** The sun's real-time shadow of the resolved Shadow quality (T-454); `undefined` builds none. */
  readonly setShadows?: (
    shadows: SunShadowParams | undefined
  ) => Error | undefined;
  /** Writes the sun shadow's tuning (the `shadows` levers, T-454). */
  readonly setShadowTuning?: (values: Partial<ShadowTuning>) => void;
  /** Texture filtering of the resolved level (T-465), where the target has a scene to walk. */
  readonly setTextureFiltering?: (
    setup: TextureFilterSetup
  ) => Error | undefined;
  /** Queues replacement textures for the active world while the current assets remain visible. */
  readonly setTextureQuality?: (quality: Level) => Error | undefined;
  /** View distance (T-465): the far plane, the haze and the sky times the scale, where the target owns them. */
  readonly setViewDistance?: (scale: number) => Error | undefined;
  /** The volumetrics (T-462): the volumetric shadow map, the shafts stage and the fog volume. */
  readonly setVolumetrics?: (setup: VolumetricsSetup) => Error | undefined;
  /** The sun shadow's tuning now. */
  readonly shadowTuning?: () => Readonly<ShadowTuning>;
};

/** The renderer facts the resolver needs (three.js r187 `WebGPUBackend.js:258`; a WebGL 2 backend has no compute). */
export type RendererFacts = {
  readonly backend?: {
    readonly compatibilityMode?: boolean | null;
    readonly isWebGLBackend?: boolean;
    readonly isWebGPUBackend?: boolean;
  };
};

/** Reads the device facts once, after `await renderer.init()`. */
export const readDeviceFacts = (renderer: RendererFacts): DeviceFacts => ({
  // spec: docs/specs/game/engine/renderer-backends.md#the-webgl-2-shell
  classicOnly: renderer.backend?.isWebGLBackend === true,
  compatibility: renderer.backend?.compatibilityMode === true,
  compute: renderer.backend?.isWebGPUBackend === true
});

/** Resolves a choice that is already known to be valid. */
const resolveValid = (
  choice: Readonly<Record<string, unknown>>,
  device: DeviceFacts
) => {
  const resolved = resolveSettings(choice, { device });

  if (resolved instanceof SettingsError) throw resolved;

  return resolved;
};

/** Creates the settings over a pipeline; they start with every setting at `classic`, the frame the stack built. */
// spec: docs/modern-rendering/quality-tiers.md#levers
export const createGraphicsSettings = ({
  device = FULL_DEVICE,
  initialBloom,
  initialTextureQuality,
  target
}: {
  readonly device?: DeviceFacts;
  readonly initialBloom?: number;
  readonly initialTextureQuality?: Level;
  readonly target: GraphicsTarget;
}) => {
  let current: ResolvedSettings = resolveValid(
    {
      ...applyToAll('classic'),
      textureQuality: initialTextureQuality ?? 'classic',
      ...(initialBloom === undefined ? {} : { bloomIntensity: initialBloom })
    },
    device
  );

  // A new scene starts at the original's camera (the taste values are module state the camera reads).
  setCameraTaste(cameraTasteOf(current.params));
  let view: FrameViewChoice = { level: 0, view: 'off' };
  // The frame cap the engine loop applies (Limit fps at Target fps, T-456); attached by the scene that owns the loop.
  let frameCap: ((fps: null | number) => void) | undefined;

  /** Applies Limit fps and Target fps to the attached loop. */
  // spec: docs/modern-rendering/dynamic-resolution.md#frame-cap-as-built-t-456
  const applyFrameCap = (setup: ResolveSetup) => {
    frameCap?.(setup.limitFps ? setup.targetFps : null);
  };

  /**
   * The parts a resolved choice applies to the target, in order: the features (bloom), the frame backbone
   * (`frameSetupOf`, T-453), the sun shadow after it (its contact shadows read the pre-pass the frame built, T-454), the
   * clouds (T-460) and the ambient (T-458), the reflections over the frame and the clouds' sky cube (T-459), the Modern
   * fog (T-455), the resolve and render scale (T-456), the output transform and lens stages (T-457).
   */
  const steps: readonly {
    readonly apply: (settings: ResolvedSettings) => Error | undefined;
    readonly id: string;
  }[] = [
    {
      /** Selective bloom from the preset's features. */
      apply: ({ preset }) => {
        const bloom = preset.features.bloom;

        return target.setFeatures(bloom === undefined ? {} : { bloom });
      },
      id: 'features'
    },
    {
      /** The frame backbone. */
      apply: ({ params }) => target.setFrame?.(frameSetupOf(params)),
      id: 'frame'
    },
    {
      /** The sun's real-time shadow. */
      apply: ({ params }) => target.setShadows?.(sunShadowParamsOf(params)),
      id: 'shadows'
    },
    {
      /** The Modern sky and clouds (T-460): after the shadows, whose real-time sun the cloud shadow scales. */
      apply: ({ params }) => target.setClouds?.(cloudsParamsOf(params)),
      id: 'clouds'
    },
    {
      /** The Modern ambient (T-458): after the shadows (its static sun term chains with their contact term) and the clouds (whose `skySH` it reads); the pre-pass AO reads is the frame's. */
      apply: ({ params }) => target.setAmbient?.(ambientSetupOf(params)),
      id: 'ambient'
    },
    {
      /** The Modern local lights (T-463): after the frame, whose pre-pass the light buffer reads, and the ambient's `getGI`. */
      apply: ({ params, settings }) => {
        const level = settings.shadowQuality;

        return target.setLocalLights?.(
          localLightParamsOf(params),
          isLevel(level) ? level : 'classic'
        );
      },
      id: 'lights'
    },
    {
      /**
       * The water and material reflections (T-459): after the frame (the pre-pass and pyramid the march reads) and the
       * clouds (the `skyCube` they sample when Clouds quality is above `classic`).
       */
      apply: ({ params }) => target.setReflections?.(reflectionSetupOf(params)),
      id: 'reflections'
    },
    {
      /** The Modern liquids (T-461): after the frame (the pre-pass depth their refraction reads); the reflection hook composes inside them. */
      apply: ({ params }) => target.setLiquids?.(liquidSetupOf(params)),
      id: 'liquids'
    },
    {
      /** The volumetrics (T-462): after the clouds (whose shadow they read), before the fog (which reads their volume). */
      apply: ({ params }) =>
        target.setVolumetrics?.(volumetricsSetupOf(params)),
      id: 'volumetrics'
    },
    {
      /** The Modern fog. */
      apply: ({ params }) => target.setFog?.(fogSetupOf(params)),
      id: 'fog'
    },
    {
      /** The Modern particles and weather (T-465): after the frame, whose pre-pass depth the soft fade and splashes read. */
      apply: ({ params }) => target.setParticles?.(particleSetupOf(params)),
      id: 'particles'
    },
    {
      /** View distance (T-465): after the fog, whose mission haze it scales. */
      apply: ({ params }) => target.setViewDistance?.(viewDistanceOf(params)),
      id: 'viewDistance'
    },
    {
      /** Applies the resolved geometry detail scale. */
      apply: ({ params }) => {
        target.setGeometryDetail?.(
          Number(
            params['geometry.detailScale'] ?? CLASSIC_GEOMETRY_DETAIL_SCALE
          )
        );
        return undefined;
      },
      id: 'geometryDetail'
    },
    {
      /** Stream the resolved tier into the current scene. */
      apply: ({ params }) => {
        const quality = params['textures.quality'];

        return target.setTextureQuality?.(
          isLevel(quality) ? quality : 'classic'
        );
      },
      id: 'textureQuality'
    },
    {
      /** Texture filtering (T-465): independent of every other step. */
      apply: ({ params }) =>
        target.setTextureFiltering?.(textureFilterSetupOf(params)),
      id: 'textureFiltering'
    },
    {
      /** The resolve and the render scale. */
      apply: ({ params }) => target.setResolve?.(resolveSetupOf(params)),
      id: 'resolve'
    },
    {
      /** The output transform and the lens stages (T-457): after the frame, whose velocity motion blur reads. */
      apply: ({ params }) => target.setLens?.(lensSetupOf(params)),
      id: 'lens'
    }
  ];

  /**
   * Resolves the whole next choice first, then applies its built part step by step (`steps`). A refusal changes
   * nothing (one transaction): the steps already applied are put back.
   */
  const commit = (choice: Readonly<Record<string, unknown>>) => {
    const next = resolveSettings(choice, { device });

    if (next instanceof SettingsError) return next;

    // Each step applies its part of `next`; on a refusal the steps already applied are put back from `current`, last
    // first, so the frame is the one before the call. A phase adds its step here, in the order its part must apply.
    for (let index = 0; index < steps.length; index += 1) {
      const failure = steps[index]?.apply(next);

      if (failure !== undefined) {
        for (let back = index - 1; back >= 0; back -= 1)
          steps[back]?.apply(current);

        return failure;
      }
    }

    applyFrameCap(resolveSetupOf(next.params));

    current = next;
    // spec: docs/modern-rendering/lens-effects.md#camera-fov-and-camera-shake
    setCameraTaste(cameraTasteOf(next.params));

    return next.report;
  };

  return {
    /** The Modern ambient controller of the target, if any (T-458). */
    ambient: () => target.ambient,
    /** Sets every setting to one level ("apply to all"); returns the report, or why it was refused. */
    applyToAll: (level: string) =>
      isLevel(level)
        ? commit(applyToAll(level))
        : new SettingsError(`${level} is not a level`),
    /**
     * Hands the settings the engine loop's frame cap (`loop.setFrameCap`); returns the detach, which removes the cap. The
     * scene that owns the loop attaches it (T-456).
     */
    attachFrameCap: (setCap: (fps: null | number) => void) => {
      frameCap = setCap;
      applyFrameCap(resolveSetupOf(current.params));

      return () => {
        if (frameCap === setCap) frameCap = undefined;
        setCap(null);
      };
    },
    /** The last resolved result (the preset, every parameter, the report). */
    current: () => current,
    /** The frame backbone the current choice builds (T-453). */
    frame: () => frameSetupOf(current.params),
    /** One setting's value. */
    get: (id: string): SettingValue | undefined => current.settings[id],
    /** The output transform and lens stages the current choice builds (T-457). */
    lens: () => lensSetupOf(current.params),
    /** The report of the current choice: the rules' adaptations and the settings that are not built. */
    report: () => current.report,
    /** The run-time render scale of the target, where it has one (T-456). */
    resolution: () => target.resolution,
    /** The resolve setup the current choice builds (T-456). */
    resolve: () => resolveSetupOf(current.params),
    /** Sets one setting; returns the report, or why it was refused. */
    set: (id: string, value: unknown) =>
      commit({ ...current.settings, [id]: value }),
    /** Sets several settings in one transaction. */
    setMany: (values: Readonly<Record<string, unknown>>) =>
      commit({ ...current.settings, ...values }),
    /** Debug builds (`resolve.*` levers): the temporal nodes' baked values, applied as a rebuild of the stage. */
    setResolveTunables: (tunables: ResolveTunables) =>
      target.setResolve === undefined
        ? new Error('this scene has no resolve stage')
        : target.setResolve(resolveSetupOf(current.params), tunables),
    /** Debug builds (`shadows` levers, T-454): writes the sun shadow's tuning; a target without shadows ignores it. */
    setShadowTuning: (values: Partial<ShadowTuning>) => {
      target.setShadowTuning?.(values);
    },
    /** Debug builds (`frame.view`): shows one frame input over the frame; refused when the target has no views. */
    setView: (next: FrameViewChoice) => {
      const failure =
        target.setFrameView?.(next) ??
        (target.setFrameView === undefined
          ? new Error('this scene has no frame views')
          : undefined);

      if (failure === undefined) view = next;

      return failure;
    },
    /** The sun shadow's tuning, or `undefined` when the target has no sun shadow. */
    shadowTuning: () => target.shadowTuning?.(),
    /** The choice as JSON to copy into source or a settings file: `{ id, settings }`. */
    toJSON: () => ({ id: current.id, settings: current.settings }),
    /** The debug view now. */
    view: () => view
  };
};

/** A scene's graphics settings: the success value of {@link createGraphicsSettings}. */
export type GraphicsSettings = ReturnType<typeof createGraphicsSettings>;

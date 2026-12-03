// The `graphics` lever group (ADR 0050 Decision 5, INV-LEVERS-001): one lever per setting, `graphics.<setting>`, built
// from the level files so a new setting is a new lever without a code change. A dropdown is a select of the five levels,
// a slider a number over its range, a check a flag; each default is the setting's `classic` value. Pure data: the
// schema module is allowed in production; the binding takes the engine's binder, which only a debug session has.
// spec: docs/modern-rendering/quality-tiers.md#levers
import type { GroupSpec, LeverSpec } from '@botzin/levers/schema';

import {
  ACTIVE_SETTINGS,
  isLevel,
  LEVELS,
  valueAtLevel
} from '@botzin/graphics-presets/settings';
import { defineLevers } from '@botzin/levers/schema';

import type { EngineLevers } from '../../engine/engine.ts';
import type { GraphicsSettings } from './graphics-settings.ts';

import { setDebugTextureQuality } from '../../engine/player-graphics.ts';
import { foliageWindLevers, foliageWindTuning } from '../world/foliage-wind.ts';
import {
  ambientLevers,
  type AmbientTuning
} from './features/ambient-params.ts';
import { cloudsLevers, cloudsTuning } from './features/clouds/clouds-params.ts';
import {
  emissiveLevers,
  emissiveTuning
} from './features/emissive/emissive-output.ts';
import { FRAME_VIEWS, isFrameView } from './features/frame-view.ts';
import { rebakeLevers, type RebakeTuning } from './features/lighting-rebake.ts';
import {
  liquidLevers,
  type LiquidTuning,
  liquidTuning
} from './features/liquids/liquid-params.ts';
import {
  localLightLevers,
  localLightTuning
} from './features/local-lights/params.ts';
import {
  particleLevers,
  type ParticleTuning,
  particleTuning
} from './features/particles/particle-params.ts';
import { giLevers, type GiTuning } from './features/probe-gi-params.ts';
import {
  reflectionLevers,
  type ReflectionTuning,
  reflectionTuning
} from './features/reflection-params.ts';
import { DEFAULT_TUNABLES } from './features/resolve.ts';
import {
  shadowLevers,
  type ShadowTuning
} from './features/sun-shadow-params.ts';
import {
  groundFogLevers,
  type GroundFogTuning,
  groundFogTuning
} from './features/volumetrics/ground-fog-params.ts';
import {
  volumetricLevers,
  type VolumetricTuning,
  volumetricTuning
} from './features/volumetrics/volumetric-params.ts';

/** One setting's lever declaration. */
const leverOf = (setting: (typeof ACTIVE_SETTINGS)[number]): LeverSpec => {
  const cite = `${setting.page}; packages/graphics-presets/presets/settings/${setting.id}.json`;
  const classic = valueAtLevel(setting, 'classic');

  if (setting.control === 'dropdown') {
    return { apply: 'rebuild', cite, options: [...LEVELS], value: 'classic' };
  }

  if (setting.control === 'toggle') {
    return { apply: 'rebuild', cite, flag: classic === true };
  }

  const range = setting.range ?? { max: 1, min: 0, step: 0.01 };

  return {
    apply: 'live',
    cite,
    number: [
      typeof classic === 'number' ? classic : range.min,
      range.min,
      range.max,
      range.step
    ]
  };
};

/** The group: `graphics.<setting>` for every setting, in the settings' display order. */
// spec: docs/modern-rendering/quality-tiers.md#levers
export const graphicsLevers = defineLevers(
  'graphics',
  Object.fromEntries(
    ACTIVE_SETTINGS.map((setting) => [setting.id, leverOf(setting)])
  ) as GroupSpec,
  {
    scope: 'presentation',
    source: 'apps/game/src/render-kit/stack/graphics-levers.ts'
  }
);

/**
 * The `frame` group (T-453): a debug view of one frame input over the whole frame, and the pyramid level it shows. Not a
 * setting: it changes what is drawn, never what is built, and a view whose input no setting built is refused.
 */
// spec: docs/modern-rendering/frame.md#the-frame-backbone-as-built
export const frameLevers = defineLevers(
  'frame',
  {
    view: {
      apply: 'rebuild',
      cite: 'docs/modern-rendering/frame.md "The frame backbone as built": the pre-pass normal or linear depth, a depth pyramid level, or the velocity, over the frame (T-453)',
      options: [...FRAME_VIEWS],
      value: 'off'
    },
    viewLevel: {
      apply: 'rebuild',
      cite: 'the depth pyramid level the `pyramid` view shows, 0 = the pre-pass size (T-453)',
      number: [0, 0, 12, 1]
    },
    viewStretch: {
      apply: 'rebuild',
      cite: "what the HDR views (`emissive`, `localLights`, `particleEmissive`) are divided by before display; a check reading a faint output lowers it (T-450 final validator: the projectile's emissive read 0 to 15 LSB at 20)",
      number: [20, 0.05, 100, 0.05]
    }
  },
  {
    scope: 'presentation',
    source: 'apps/game/src/render-kit/stack/graphics-levers.ts'
  }
);

/**
 * The `dynamicResolution` group (T-456, dynamic-resolution.md "As built"): the controller's debug values. Not settings:
 * the mode, the fixed scale and the target are `graphics.dynamicResolution`, `graphics.targetResolution` and
 * `graphics.targetFps`.
 */
// spec: docs/modern-rendering/dynamic-resolution.md#as-built-t-456
export const dynamicResolutionLevers = defineLevers(
  'dynamicResolution',
  {
    forceStep: {
      apply: 'live',
      cite: 'dynamic-resolution.md oracle addition 2: renders at one step (0 = 0.5 to 5 = 1) whatever the mode; -1 hands back to the mode',
      number: [-1, -1, 5, 1]
    },
    loadMs: {
      apply: 'live',
      cite: 'synthetic GPU milliseconds at scale 1, added to the controller sample in proportion to the pixel count (the controller trace, T-456)',
      number: [0, 0, 40, 0.5]
    },
    maxStep: {
      apply: 'live',
      cite: 'dynamic-resolution.md "Parameters" dynamicResolution.max, as a step index',
      number: [5, 0, 5, 1]
    },
    minStep: {
      apply: 'live',
      cite: 'dynamic-resolution.md "Parameters" dynamicResolution.min, as a step index',
      number: [0, 0, 5, 1]
    }
  },
  {
    scope: 'presentation',
    source: 'apps/game/src/render-kit/stack/graphics-levers.ts'
  }
);

/** The `resolve` group (T-456, temporal-aa.md "Parameters"): the temporal nodes' baked values; a change rebuilds the stage. */
// spec: docs/modern-rendering/temporal-aa.md#as-built-t-456
export const resolveLevers = defineLevers(
  'resolve',
  {
    currentWeight: {
      apply: 'rebuild',
      cite: 'temporal-aa.md aa.currentWeight: TAAU currentFrameWeight (r187 TAAUNode.js:133 default 0.025)',
      number: [0.025, 0.025, 0.2, 0.005]
    },
    maxVelocityPixels: {
      apply: 'rebuild',
      cite: 'temporal-aa.md aa.maxVelocityPixels: maxVelocityLength (r187 TRAANode.js:112, TAAUNode.js:122 default 128)',
      number: [128, 32, 256, 1]
    }
  },
  {
    scope: 'presentation',
    source: 'apps/game/src/render-kit/stack/graphics-levers.ts'
  }
);

/** Binds the `dynamicResolution` and `resolve` groups over a target that has them; returns the unbind. */
// spec: docs/modern-rendering/dynamic-resolution.md#as-built-t-456
const bindResolveLevers = (
  binder: EngineLevers,
  settings: GraphicsSettings
) => {
  const resolution = settings.resolution();

  if (resolution === undefined) return () => undefined;

  /** One controller lever. */
  const controllerLever = (
    key: 'forceStep' | 'loadMs' | 'maxStep' | 'minStep'
  ) => ({
    /** The value now. */
    read: () => resolution.levers()[key],
    /** Sets the value. */
    write: (value: unknown) => {
      resolution.setLevers({ [key]: Number(value) });
    }
  });
  let tunables = { ...DEFAULT_TUNABLES };
  /** One temporal tunable; a refused rebuild throws. */
  const tunableLever = (key: 'currentWeight' | 'maxVelocityPixels') => ({
    /** The value now. */
    read: () => tunables[key],
    /** Rebuilds the stage with the value. */
    write: (value: unknown) => {
      const next = { ...tunables, [key]: Number(value) };
      const failure = settings.setResolveTunables(next);

      if (failure !== undefined) throw failure;
      tunables = next;
    }
  });
  const unbindController = binder.bind(dynamicResolutionLevers, {
    forceStep: controllerLever('forceStep'),
    loadMs: controllerLever('loadMs'),
    maxStep: controllerLever('maxStep'),
    minStep: controllerLever('minStep')
  });
  const unbindResolve = binder.bind(resolveLevers, {
    currentWeight: tunableLever('currentWeight'),
    maxVelocityPixels: tunableLever('maxVelocityPixels')
  });

  return () => {
    unbindResolve();
    unbindController();
  };
};

/**
 * Binds the `graphics` group over a scene's settings, and the `frame` view group over the same settings' target; a
 * value the settings refuse throws, so the registry rolls the write back.
 */
// spec: docs/modern-rendering/quality-tiers.md#levers
export const bindGraphicsLevers = (
  binder: EngineLevers,
  settings: GraphicsSettings
) => {
  const unbindFrame = binder.bind(frameLevers, {
    view: {
      /** The view now. */
      read: () => settings.view().view,
      /** Shows a view; a refused one throws. */
      write: (value: unknown) => {
        if (!isFrameView(value))
          throw new Error(`${String(value)} is not a frame view`);

        const failure = settings.setView({ ...settings.view(), view: value });

        if (failure !== undefined) throw failure;
      }
    },
    viewLevel: {
      /** The level now. */
      read: () => settings.view().level,
      /** Sets the level. */
      write: (value: unknown) => {
        const failure = settings.setView({
          ...settings.view(),
          level: Number(value)
        });

        if (failure !== undefined) throw failure;
      }
    },
    viewStretch: {
      /** The stretch now (the pipeline's 20 until set). */
      read: () => settings.view().stretch ?? 20,
      /** Sets the stretch. */
      write: (value: unknown) => {
        const failure = settings.setView({
          ...settings.view(),
          stretch: Number(value)
        });

        if (failure !== undefined) throw failure;
      }
    }
  });
  const unbindGraphics = binder.bind(
    graphicsLevers,
    Object.fromEntries(
      ACTIVE_SETTINGS.map((setting) => [
        setting.id,
        {
          /** The setting's current value. */
          read: () => settings.get(setting.id) ?? 'classic',
          /** Sets the setting; a refusal throws for the registry's rollback. */
          write: (value: unknown) => {
            const result = settings.set(setting.id, value);

            if (result instanceof Error) throw result;
            if (setting.id === 'textureQuality' && isLevel(value))
              setDebugTextureQuality(value);
          }
        }
      ])
    )
  );

  // The `shadows` group (T-454): the sun shadow's tuning, when the target draws one.
  const unbindShadows =
    settings.shadowTuning() === undefined
      ? undefined
      : binder.bind(
          shadowLevers,
          Object.fromEntries(
            Object.keys(shadowLevers.spec).map((key) => [
              key,
              {
                /** The value now. */
                read: () =>
                  settings.shadowTuning()?.[key as keyof ShadowTuning],
                /** Writes the value; the built cascades take it at once. */
                write: (value: unknown) => {
                  settings.setShadowTuning({ [key]: Number(value) });
                }
              }
            ])
          ) as Parameters<typeof binder.bind<typeof shadowLevers.spec>>[1]
        );
  const unbindResolve = bindResolveLevers(binder, settings);
  // The `reflections` group (T-459): the water and material reflections' look values, read once a frame by the built level.
  const unbindReflections = binder.bind(
    reflectionLevers,
    Object.fromEntries(
      Object.keys(reflectionLevers.spec).map((key) => [
        key,
        {
          /** The value now. */
          read: () => reflectionTuning[key as keyof ReflectionTuning],
          /** Writes the value; the next frame reads it. */
          write: (value: unknown) => {
            reflectionTuning[key as keyof ReflectionTuning] = Number(value);
          }
        }
      ])
    ) as Parameters<typeof binder.bind<typeof reflectionLevers.spec>>[1]
  );

  // The `volumetrics` group (T-462): the shafts' and the fog volume's look and debug values, read once a frame.
  const unbindVolumetrics = binder.bind(
    volumetricLevers,
    Object.fromEntries(
      Object.keys(volumetricLevers.spec).map((key) => [
        key,
        {
          /** The value now. */
          read: () => volumetricTuning[key as keyof VolumetricTuning],
          /** Writes the value; the next frame reads it. */
          write: (value: unknown) => {
            const tuning = volumetricTuning as Record<string, boolean | number>;

            tuning[key] =
              typeof volumetricLevers.defaults[
                key as keyof VolumetricTuning
              ] === 'boolean'
                ? value === true || value === 'true'
                : Number(value);
          }
        }
      ])
    ) as Parameters<typeof binder.bind<typeof volumetricLevers.spec>>[1]
  );

  // The `groundFog` group (T-541): low-lying ground fog sheet and disturbance trail tunables, read once a frame.
  const unbindGroundFog = binder.bind(
    groundFogLevers,
    Object.fromEntries(
      Object.keys(groundFogLevers.spec).map((key) => [
        key,
        {
          /** The value now. */
          read: () => groundFogTuning[key as keyof GroundFogTuning],
          /** Writes the value; the next frame reads it. */
          write: (value: unknown) => {
            const tuning = groundFogTuning as Record<string, boolean | number>;

            tuning[key] =
              typeof groundFogLevers.defaults[key as keyof GroundFogTuning] ===
              'boolean'
                ? value === true || value === 'true'
                : Number(value);
          }
        }
      ])
    ) as Parameters<typeof binder.bind<typeof groundFogLevers.spec>>[1]
  );

  // The `liquids` group (T-461): the water, acid and lava look values, read once a frame by the built level (a spectrum
  // key rebuilds the waves' h0).
  const unbindLiquids = binder.bind(
    liquidLevers,
    Object.fromEntries(
      Object.keys(liquidLevers.spec).map((key) => [
        key,
        {
          /** The value now. */
          read: () => liquidTuning[key as keyof LiquidTuning],
          /** Writes the value; the next frame reads it. */
          write: (value: unknown) => {
            const tuning = liquidTuning as Record<
              string,
              boolean | number | string
            >;
            const kind =
              typeof liquidLevers.defaults[key as keyof LiquidTuning];

            // T-517 Part H: `liquids.foam` is the group's one flag.
            tuning[key] =
              kind === 'string'
                ? String(value)
                : kind === 'boolean'
                  ? value === true
                  : Number(value);
          }
        }
      ])
    ) as Parameters<typeof binder.bind<typeof liquidLevers.spec>>[1]
  );

  // The `ambient` and `rebake` groups (T-458): the Modern ambient's look and bake values and the scheduler's.
  const ambient = settings.ambient();
  const unbindAmbient =
    ambient === undefined
      ? undefined
      : binder.bind(
          ambientLevers,
          Object.fromEntries(
            Object.keys(ambientLevers.spec).map((key) => [
              key,
              {
                /** The value now. */
                read: () => ambient.tuning()[key as keyof AmbientTuning],
                /** Writes the value; the controller applies it (a uniform, a rebake or a BVH rebuild). */
                write: (value: unknown) => {
                  ambient.setTuning({
                    [key]: key === 'cutouts' ? String(value) : Number(value)
                  });
                }
              }
            ])
          ) as Parameters<typeof binder.bind<typeof ambientLevers.spec>>[1]
        );
  // The `gi` group (T-464): probe GI's look and bake values.
  const unbindGi =
    ambient === undefined
      ? undefined
      : binder.bind(
          giLevers,
          Object.fromEntries(
            Object.keys(giLevers.spec).map((key) => [
              key,
              {
                /** The value now. */
                read: () => ambient.giTuning()[key as keyof GiTuning],
                /** Writes the value; the controller applies it (a uniform, a rebake, a relayout or a BVH rebuild). */
                write: (value: unknown) => {
                  ambient.setGiTuning({
                    [key]: typeof value === 'boolean' ? value : Number(value)
                  });
                }
              }
            ])
          ) as Parameters<typeof binder.bind<typeof giLevers.spec>>[1]
        );
  const unbindRebake =
    ambient === undefined
      ? undefined
      : binder.bind(
          rebakeLevers,
          Object.fromEntries(
            Object.keys(rebakeLevers.spec).map((key) => [
              key,
              {
                /** The value now. */
                read: () => ambient.rebakeTuning()[key as keyof RebakeTuning],
                /** Writes the scheduler's live value. */
                write: (value: unknown) => {
                  ambient.setRebakeTuning({
                    [key]: key === 'trace' ? value === true : Number(value)
                  });
                }
              }
            ])
          ) as Parameters<typeof binder.bind<typeof rebakeLevers.spec>>[1]
        );

  // The `clouds` group (T-460): the Modern clouds' look values, read each frame by the built clouds; reset on unbind.
  Object.assign(cloudsTuning, cloudsLevers.defaults);
  const unbindClouds = binder.bind(
    cloudsLevers,
    Object.fromEntries(
      Object.keys(cloudsLevers.spec).map((key) => [
        key,
        {
          /** The value now. */
          read: () => cloudsTuning[key as keyof typeof cloudsTuning],
          /** Writes the value; the clouds read it on the next frame (a shape lever re-bakes). */
          write: (value: unknown) => {
            cloudsTuning[key as keyof typeof cloudsTuning] = Number(value);
          }
        }
      ])
    ) as Parameters<typeof binder.bind<typeof cloudsLevers.spec>>[1]
  );

  // The `particles` group (T-465): the Modern particle path's look values, read each frame by the built level; reset
  // on unbind.
  Object.assign(particleTuning, particleLevers.defaults);
  const unbindParticles = binder.bind(
    particleLevers,
    Object.fromEntries(
      Object.keys(particleLevers.spec).map((key) => [
        key,
        {
          /** The value now. */
          read: () => particleTuning[key as keyof ParticleTuning],
          /** Writes the value; the next frame reads it. */
          write: (value: unknown) => {
            const tuning = particleTuning as Record<string, boolean | number>;

            tuning[key] = key === 'strikeNow' ? value === true : Number(value);
          }
        }
      ])
    ) as Parameters<typeof binder.bind<typeof particleLevers.spec>>[1]
  );

  // The `localLights` group (T-463): the local lights' look values, read each frame by the built lights; reset on unbind.
  Object.assign(localLightTuning, localLightLevers.defaults);
  const unbindLocalLights = binder.bind(
    localLightLevers,
    Object.fromEntries(
      Object.keys(localLightLevers.spec).map((key) => [
        key,
        {
          /** The value now. */
          read: () => localLightTuning[key as keyof typeof localLightTuning],
          /** Writes the value; the lights read it on the next frame (`staticShare` at `low` on the next level change). */
          write: (value: unknown) => {
            localLightTuning[key as keyof typeof localLightTuning] =
              Number(value);
          }
        }
      ])
    ) as Parameters<typeof binder.bind<typeof localLightLevers.spec>>[1]
  );

  // The `emissive` group (T-463): the HDR scale of a self-lit texel and the lava's mark, read each frame by the
  // emissive attachment's uniforms (emissives.md "Parameters"); reset on unbind.
  Object.assign(emissiveTuning, emissiveLevers.defaults);
  const unbindEmissive = binder.bind(
    emissiveLevers,
    Object.fromEntries(
      Object.keys(emissiveLevers.spec).map((key) => [
        key,
        {
          /** The value now. */
          read: () => emissiveTuning[key as keyof typeof emissiveTuning],
          /** Writes the value; the attachment reads it on the next frame. */
          write: (value: unknown) => {
            emissiveTuning[key as keyof typeof emissiveTuning] = Number(value);
          }
        }
      ])
    ) as Parameters<typeof binder.bind<typeof emissiveLevers.spec>>[1]
  );

  // The `foliageWind` group: the Modern foliage sway's look values, read each frame by its uniforms; reset on unbind.
  Object.assign(foliageWindTuning, foliageWindLevers.defaults);
  const unbindFoliageWind = binder.bind(
    foliageWindLevers,
    Object.fromEntries(
      Object.keys(foliageWindLevers.spec).map((key) => [
        key,
        {
          /** The value now. */
          read: () => foliageWindTuning[key as keyof typeof foliageWindTuning],
          /** Writes the value; the sway reads it on the next frame. */
          write: (value: unknown) => {
            foliageWindTuning[key as keyof typeof foliageWindTuning] =
              Number(value);
          }
        }
      ])
    ) as Parameters<typeof binder.bind<typeof foliageWindLevers.spec>>[1]
  );

  return () => {
    unbindFoliageWind();
    Object.assign(foliageWindTuning, foliageWindLevers.defaults);
    unbindParticles();
    Object.assign(particleTuning, particleLevers.defaults);
    unbindEmissive();
    Object.assign(emissiveTuning, emissiveLevers.defaults);
    unbindLocalLights();
    Object.assign(localLightTuning, localLightLevers.defaults);
    unbindReflections();
    unbindLiquids();
    unbindGroundFog();
    Object.assign(groundFogTuning, groundFogLevers.defaults);
    unbindVolumetrics();
    unbindAmbient?.();
    unbindGi?.();
    unbindRebake?.();
    unbindResolve();
    unbindGraphics();
    unbindFrame();
    unbindShadows?.();
    unbindClouds();
    Object.assign(cloudsTuning, cloudsLevers.defaults);
  };
};

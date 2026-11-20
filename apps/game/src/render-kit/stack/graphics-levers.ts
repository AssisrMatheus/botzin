// The `graphics` lever group (ADR 0050 Decision 5, INV-LEVERS-001): one lever per setting, `graphics.<setting>`, built
// from the level files so a new setting is a new lever without a code change. A dropdown is a select of the five levels,
// a slider a number over its range, a check a flag; each default is the setting's `classic` value. Pure data: the
// schema module is allowed in production; the binding takes the engine's binder, which only a debug session has.
// spec: docs/modern-rendering/quality-tiers.md#levers
import type { GroupSpec, LeverSpec } from '@botzin/levers/schema';

import {
  LEVELS,
  SETTINGS,
  valueAtLevel
} from '@botzin/graphics-presets/settings';
import { defineLevers } from '@botzin/levers/schema';

import type { EngineLevers } from '../../engine/engine.ts';
import type { GraphicsSettings } from './graphics-settings.ts';

import { cloudsLevers, cloudsTuning } from './features/clouds/clouds-params.ts';
import { FRAME_VIEWS, isFrameView } from './features/frame-view.ts';
import {
  shadowLevers,
  type ShadowTuning
} from './features/sun-shadow-params.ts';

/** One setting's lever declaration. */
const leverOf = (setting: (typeof SETTINGS)[number]): LeverSpec => {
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
    SETTINGS.map((setting) => [setting.id, leverOf(setting)])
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
    }
  },
  {
    scope: 'presentation',
    source: 'apps/game/src/render-kit/stack/graphics-levers.ts'
  }
);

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
    }
  });
  const unbindGraphics = binder.bind(
    graphicsLevers,
    Object.fromEntries(
      SETTINGS.map((setting) => [
        setting.id,
        {
          /** The setting's current value. */
          read: () => settings.get(setting.id) ?? 'classic',
          /** Sets the setting; a refusal throws for the registry's rollback. */
          write: (value: unknown) => {
            const result = settings.set(setting.id, value);

            if (result instanceof Error) throw result;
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

  return () => {
    unbindGraphics();
    unbindFrame();
    unbindShadows?.();
    unbindClouds();
    Object.assign(cloudsTuning, cloudsLevers.defaults);
  };
};

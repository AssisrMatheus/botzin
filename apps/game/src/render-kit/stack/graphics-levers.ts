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

/** Binds the group over a scene's settings; a value the settings refuse throws, so the registry rolls the write back. */
// spec: docs/modern-rendering/quality-tiers.md#levers
export const bindGraphicsLevers = (
  binder: EngineLevers,
  settings: GraphicsSettings
) =>
  binder.bind(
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

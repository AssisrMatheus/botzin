// `window.botzin.graphics` (ADR 0050 Decision 5, INV-LEVERS-002): the console commands over a match's graphics
// settings, for agents through `agent-browser eval`. Reached only through the match's debug seam (`debug-seam.ts`),
// which the match loads behind its debug-build gate, so no production bundle carries it. Every command returns plain
// JSON-ready data; a refusal is `{ error }`, never a throw, so an eval always has a value to read.
// spec: docs/modern-rendering/quality-tiers.md#levers
import {
  ACTIVE_SETTINGS,
  isBuilt,
  isLevel,
  LEVELS,
  valueAtLevel
} from '@botzin/graphics-presets/settings';

import type { GraphicsSettings } from '../render-kit/stack/graphics-settings.ts';

import { setDebugTextureQuality } from '../engine/player-graphics.ts';

/** A command's result: the value, or why it was refused. */
const outcome = <T>(result: Error | T) =>
  result instanceof Error ? { error: result.message } : result;

/** Builds the commands over one scene's settings. */
// spec: docs/modern-rendering/quality-tiers.md#levers
export const createGraphicsCommands = (settings: GraphicsSettings) => {
  /** Keeps the debug session's Texture quality override aligned so a scene reload picks it up. */
  const syncTextureQuality = () => {
    const quality = settings.get('textureQuality');

    if (isLevel(quality)) setDebugTextureQuality(quality);
  };

  return {
    /** Sets every setting to one level (`classic`, `low`, `medium`, `high`, `ultra`); returns the report. */
    applyToAll: (level: string) => {
      const result = settings.applyToAll(level);

      if (!(result instanceof Error)) syncTextureQuality();

      return outcome(result);
    },
    /** The choice as JSON text, to copy into source or a settings file. */
    export: () => JSON.stringify(settings.toJSON(), null, 2),
    /** One setting's value, or every setting's when no id is given. */
    get: (id?: string) =>
      id === undefined
        ? settings.toJSON().settings
        : (settings.get(id) ?? { error: `unknown setting ${id}` }),
    /** Every setting: its control, its levels' values, its range, its current value and whether that value is built. */
    list: () =>
      ACTIVE_SETTINGS.map((setting) => {
        const value = settings.get(setting.id) ?? 'classic';

        return {
          built: isBuilt(setting, value),
          control: setting.control,
          id: setting.id,
          label: setting.label,
          levels: Object.fromEntries(
            LEVELS.map((level) => [level, valueAtLevel(setting, level)])
          ),
          ...(setting.range === undefined ? {} : { range: setting.range }),
          value
        };
      }),
    /** Every resolved parameter, the rules' adaptations and the derived ones included. */
    params: () => settings.current().params,
    /** The preset the render stack consumes for the current choice. */
    preset: () => settings.current().preset,
    /** The resolver's report: each rule's change and each setting that is not built. */
    report: () => settings.report(),
    /** Sets one setting to a level, a number (slider) or a flag (check); returns the report. */
    set: (id: string, value: unknown) => {
      const result = settings.set(id, value);

      if (!(result instanceof Error) && id === 'textureQuality')
        syncTextureQuality();

      return outcome(result);
    },
    /** Sets several settings in one transaction; returns the report. */
    setMany: (values: Readonly<Record<string, unknown>>) => {
      const result = settings.setMany(values);

      if (!(result instanceof Error) && Object.hasOwn(values, 'textureQuality'))
        syncTextureQuality();

      return outcome(result);
    }
  };
};

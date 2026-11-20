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
  isLevel,
  SettingsError,
  type SettingValue
} from '@botzin/graphics-presets/settings';

import type { BloomParams } from './features/bloom.ts';

/** What the settings apply to: the pipeline's feature switch (ADR 0018 Decision 1.4). */
export type GraphicsTarget = {
  readonly setFeatures: (features: {
    readonly bloom?: BloomParams;
  }) => Error | undefined;
};

/** The renderer facts the resolver needs (three.js r187 `WebGPUBackend.js:258`; a WebGL 2 backend has no compute). */
export type RendererFacts = {
  readonly backend?: {
    readonly compatibilityMode?: boolean | null;
    readonly isWebGPUBackend?: boolean;
  };
};

/** Reads the device facts once, after `await renderer.init()`. */
export const readDeviceFacts = (renderer: RendererFacts): DeviceFacts => ({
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
  target
}: {
  readonly device?: DeviceFacts;
  readonly target: GraphicsTarget;
}) => {
  let current: ResolvedSettings = resolveValid(applyToAll('classic'), device);

  /** Resolves the whole next choice first, then applies its built part; a refusal changes nothing (one transaction). */
  const commit = (choice: Readonly<Record<string, unknown>>) => {
    const next = resolveSettings(choice, { device });

    if (next instanceof SettingsError) return next;

    const bloom = next.preset.features.bloom;
    const failure = target.setFeatures(bloom === undefined ? {} : { bloom });

    if (failure !== undefined) return failure;

    current = next;

    return next.report;
  };

  return {
    /** Sets every setting to one level ("apply to all"); returns the report, or why it was refused. */
    applyToAll: (level: string) =>
      isLevel(level)
        ? commit(applyToAll(level))
        : new SettingsError(`${level} is not a level`),
    /** The last resolved result (the preset, every parameter, the report). */
    current: () => current,
    /** One setting's value. */
    get: (id: string): SettingValue | undefined => current.settings[id],
    /** The report of the current choice: the rules' adaptations and the settings that are not built. */
    report: () => current.report,
    /** Sets one setting; returns the report, or why it was refused. */
    set: (id: string, value: unknown) =>
      commit({ ...current.settings, [id]: value }),
    /** Sets several settings in one transaction. */
    setMany: (values: Readonly<Record<string, unknown>>) =>
      commit({ ...current.settings, ...values }),
    /** The choice as JSON to copy into source or a settings file: `{ id, settings }`. */
    toJSON: () => ({ id: current.id, settings: current.settings })
  };
};

/** A scene's graphics settings: the success value of {@link createGraphicsSettings}. */
export type GraphicsSettings = ReturnType<typeof createGraphicsSettings>;

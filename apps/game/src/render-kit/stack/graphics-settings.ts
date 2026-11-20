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
import type { FrameView } from './features/frame-view.ts';

import {
  type CloudsParams,
  cloudsParamsOf
} from './features/clouds/clouds-params.ts';
import {
  type ShadowTuning,
  type SunShadowParams,
  sunShadowParamsOf
} from './features/sun-shadow-params.ts';
import { type FrameSetup, frameSetupOf } from './frame-setup.ts';

/** The debug view of a frame input (`frame.view`, `frame.viewLevel`; T-453). */
export type FrameViewChoice = {
  readonly level: number;
  readonly view: FrameView;
};

/**
 * What the settings apply to: the pipeline's feature switch (ADR 0018 Decision 1.4) and, where the target has one, its
 * frame backbone (T-453: the lighting model, MRT velocity, the pre-pass and the depth pyramid).
 */
export type GraphicsTarget = {
  /** The Modern sky and clouds of the resolved Clouds quality (T-460); `undefined` keeps the Classic sky. */
  readonly setClouds?: (clouds: CloudsParams | undefined) => Error | undefined;
  readonly setFeatures: (features: {
    readonly bloom?: BloomParams;
  }) => Error | undefined;
  readonly setFrame?: (frame: FrameSetup) => Error | undefined;
  readonly setFrameView?: (view: FrameViewChoice) => Error | undefined;
  /** The sun's real-time shadow of the resolved Shadow quality (T-454); `undefined` builds none. */
  readonly setShadows?: (
    shadows: SunShadowParams | undefined
  ) => Error | undefined;
  /** Writes the sun shadow's tuning (the `shadows` levers, T-454). */
  readonly setShadowTuning?: (values: Partial<ShadowTuning>) => void;
  /** The sun shadow's tuning now. */
  readonly shadowTuning?: () => Readonly<ShadowTuning>;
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
  let view: FrameViewChoice = { level: 0, view: 'off' };

  /**
   * Resolves the whole next choice first, then applies its built part: the features, then the frame backbone the
   * parameters derive (`frameSetupOf`). A refusal changes nothing (one transaction): a refused frame puts the features
   * back.
   */
  const commit = (choice: Readonly<Record<string, unknown>>) => {
    const next = resolveSettings(choice, { device });

    if (next instanceof SettingsError) return next;

    const bloom = next.preset.features.bloom;
    const failure = target.setFeatures(bloom === undefined ? {} : { bloom });

    if (failure !== undefined) return failure;

    const frameFailure = target.setFrame?.(frameSetupOf(next.params));

    if (frameFailure !== undefined) {
      const kept = current.preset.features.bloom;

      target.setFeatures(kept === undefined ? {} : { bloom: kept });

      return frameFailure;
    }

    // The sun shadow after the frame: its contact shadows read the pre-pass the frame built (T-454).
    const shadowFailure = target.setShadows?.(sunShadowParamsOf(next.params));

    if (shadowFailure !== undefined) {
      const kept = current.preset.features.bloom;

      target.setFrame?.(frameSetupOf(current.params));
      target.setFeatures(kept === undefined ? {} : { bloom: kept });

      return shadowFailure;
    }

    // The Modern sky and clouds (T-460), one self-contained step: a refusal puts back what the steps above applied.
    const cloudsFailure = target.setClouds?.(cloudsParamsOf(next.params));

    if (cloudsFailure !== undefined) {
      const kept = current.preset.features.bloom;

      target.setShadows?.(sunShadowParamsOf(current.params));
      target.setFrame?.(frameSetupOf(current.params));
      target.setFeatures(kept === undefined ? {} : { bloom: kept });

      return cloudsFailure;
    }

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
    /** The frame backbone the current choice builds (T-453). */
    frame: () => frameSetupOf(current.params),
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

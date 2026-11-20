import type { LightingContribution } from '../lighting-contributions.ts';

/** The lifecycle every feature instance exposes to a preset switch. */
export type FeatureInstance<Params> = {
  readonly describe: () => unknown;
  readonly dispose: () => void;
  readonly ownedResources: () => number;
  readonly update: (params: Params) => Error | undefined;
};

/** A renderer feature owns the resources it creates and releases them at teardown. */
export type GraphicsFeature<
  Context,
  Params,
  Instance extends FeatureInstance<Params>
> = {
  readonly apply: 'live' | 'rebuild';
  readonly create: (context: Context, params: Params) => Instance;
  readonly id: string;
  readonly seam:
    'fog' | 'hud' | 'lighting' | 'particles' | 'scene-pass' | 'stage';
};

/**
 * What a feature on the `lighting` seam adds to the lifecycle: its context contribution, which the pipeline merges into
 * the scene pass's context (`pipeline.addLighting`) instead of adding a stage (ADR 0050 Decision 4). Features on the
 * other seams keep {@link FeatureInstance} unchanged.
 */
// spec: docs/modern-rendering/frame.md#how-features-plug-in
export type LightingFeatureInstance<Params> = FeatureInstance<Params> & {
  readonly contribution: LightingContribution;
};

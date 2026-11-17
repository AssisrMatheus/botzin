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

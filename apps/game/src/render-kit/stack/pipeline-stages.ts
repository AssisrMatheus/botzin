// The ordered, toggleable stage list of the match render pipeline (ADR 0015, decision 3). Pure data and ordering:
// it imports no three.js, so Bun tests run it without a GPU. `pipeline.ts` gives the stages their TSL nodes.

/**
 * The fixed slots, in the order they run. `resolve` (ADR 0050 Decision 4) holds the temporal resolve and upscale in
 * linear HDR, so bloom and the tone curve see the anti-aliased image. AO, GI, contact shadows and the fog volume are
 * not slots: they are `lighting` context contributions the scene pass reads (`lighting-contributions.ts`).
 */
// spec: docs/modern-rendering/frame.md#how-features-plug-in
export const STAGE_SLOTS = [
  'scene',
  'volumetrics',
  'godrays',
  'resolve',
  'bloom',
  'output',
  'display'
] as const;

/** One stage: it turns the previous stage's value into the next one. A disabled stage is left out, not run. */
export type Stage<Value, Context> = {
  readonly build: (previous: Value, context: Context) => Value;
  readonly enabled: boolean;
  readonly id: string;
  /**
   * The stage's place inside its slot, lower first (default 0); equal orders keep insertion order. Lets two phases add
   * stages to one slot in a fixed order (T-457: the resolve, then depth of field and motion blur; the lens last).
   */
  readonly order?: number;
  /** A required stage (the scene pass, the output transform) can't be disabled. */
  readonly required?: boolean;
  readonly slot: StageSlot;
};

/** What a test or the debug seam sees of a stage. */
export type StageInfo = {
  readonly enabled: boolean;
  readonly id: string;
  readonly required: boolean;
  readonly slot: StageSlot;
};

/** One slot of the pipeline: the domain a stage works in is a property of its slot. */
export type StageSlot = (typeof STAGE_SLOTS)[number];

/** Creates the stage list. Stages run slot by slot; inside a slot, by `order`, then in the order they were added. */
export const createStageList = <Value, Context>() => {
  let stages: readonly Stage<Value, Context>[] = [];

  /** The stages in run order: by slot, then by `order`, then by insertion (the sort is stable). */
  const ordered = () =>
    stages.toSorted(
      (left, right) =>
        STAGE_SLOTS.indexOf(left.slot) - STAGE_SLOTS.indexOf(right.slot) ||
        (left.order ?? 0) - (right.order ?? 0)
    );

  /** Adds a stage; a duplicate id is an error, not a replacement. */
  const add = (stage: Stage<Value, Context>) => {
    if (stages.some((known) => known.id === stage.id)) {
      return new Error(`stage "${stage.id}" is already in the pipeline`);
    }

    stages = [...stages, stage];

    return undefined;
  };

  /** Drops a stage from the list (a feature switched off leaves no stage behind); a required stage or an unknown id is an error. */
  const remove = (id: string) => {
    const found = stages.find((stage) => stage.id === id);

    if (found === undefined) {
      return new Error(`no stage "${id}" in the pipeline`);
    }

    if (found.required === true) {
      return new Error(`stage "${id}" is required and stays`);
    }

    stages = stages.filter((stage) => stage.id !== id);

    return undefined;
  };

  /** Turns a stage on or off; an unknown id or a required stage is an error. */
  const setEnabled = (id: string, enabled: boolean) => {
    const found = stages.find((stage) => stage.id === id);

    if (found === undefined) {
      return new Error(`no stage "${id}" in the pipeline`);
    }

    if (found.required === true && !enabled) {
      return new Error(`stage "${id}" is required and stays on`);
    }

    stages = stages.map((stage) =>
      stage.id === id ? { ...stage, enabled } : stage
    );

    return undefined;
  };

  /** Folds the enabled stages, in order, over `seed`. */
  const compose = (seed: Value, context: Context) =>
    ordered()
      .filter((stage) => stage.enabled)
      .reduce((value, stage) => stage.build(value, context), seed);

  /** The stages in run order, as plain data. */
  const list = (): readonly StageInfo[] =>
    ordered().map(({ enabled, id, required, slot }) => ({
      enabled,
      id,
      required: required === true,
      slot
    }));

  return { add, compose, list, remove, setEnabled };
};

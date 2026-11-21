// The `lighting` seam (ADR 0050 Decision 4): AO, GI, contact shadows and the fog volume are not transformations of the
// scene colour but inputs the scene pass's materials read. A feature on this seam hands the pipeline a context
// contribution, the hooks three.js calls while it builds each material (r187 `NodeMaterial.js:1066` `getAO`,
// `NodeMaterial.js:1034` `getGI`, `AnalyticLightNode.js:233` `getShadow`), and the pipeline merges every contribution
// into `scenePass.contextNode` (`PassNode.js:354`, merged with the renderer's at `PassNode.js:970-984`) in a fixed
// order. With no contribution the pass has no context node, exactly as Classic draws today. Pure data and ordering: it
// imports no three.js, so Bun tests run it without a GPU.
// spec: docs/modern-rendering/frame.md#how-features-plug-in

/** The fixed order contributions merge in: sun and contact shadow, then AO, then GI, then the fog volume. */
export const LIGHTING_SLOTS = ['shadow', 'ao', 'gi', 'volume'] as const;

/**
 * Hooks that chain: each takes the previous value as its first argument (`getAO( input, builder )`,
 * `getGI( input, builder )`), so two contributions compose in slot order. `getShadow` chains too (T-458: the contact
 * shadows and the static sun shadow both act on the sun): see {@link chainShadow}. Any other key has one owner.
 */
const CHAINED: ReadonlySet<string> = new Set(['getAO', 'getGI', 'getShadow']);

/** What a `getShadow` hook reads of the light node three.js hands it (r187 `AnalyticLightNode.js:233`). */
type ShadowInput = {
  readonly colorNode?: unknown;
  readonly light?: unknown;
  readonly shadowColorNode?: unknown;
};

/**
 * Composes two `getShadow` hooks (T-458): the later one sees the earlier one's result as the light's shadowed colour,
 * with the same light and base colour, so each multiplies or bounds the sun's shadow in slot order.
 */
const chainShadow =
  (first: Chained, second: Chained): Chained =>
  /** Runs `first` on the light node, then `second` on its result. */
  (lightNode, ...rest) => {
    const node = lightNode as ShadowInput;

    return second(
      {
        colorNode: node.colorNode,
        light: node.light,
        shadowColorNode: first(lightNode, ...rest)
      },
      ...rest
    );
  };

/** One feature's contribution to the scene pass's context. */
export type LightingContribution = {
  /** The context entries: three.js hooks (`getAO`, `getGI`, `getShadow`) or values a material reads by name. */
  readonly context: Readonly<Record<string, unknown>>;
  readonly id: string;
  readonly slot: LightingSlot;
};

/** One slot of the merge order. */
export type LightingSlot = (typeof LIGHTING_SLOTS)[number];

/** A chainable hook: the previous value in, the next one out. */
type Chained = (input: unknown, ...rest: readonly unknown[]) => unknown;

/** Composes two chained hooks: the earlier one's output is the later one's input. */
const chain =
  (first: Chained, second: Chained): Chained =>
  /** Runs `first`, then `second` on its result, with the same remaining arguments. */
  (input, ...rest) =>
    second(first(input, ...rest), ...rest);

/** Merges the contributions, in order, into one context object; a non-chained key given twice is an error. */
const mergeAll = (contributions: readonly LightingContribution[]) => {
  const merged: Record<string, unknown> = {};
  const owners = new Map<string, string>();

  for (const contribution of contributions) {
    for (const [key, value] of Object.entries(contribution.context)) {
      const previous = merged[key];
      const owner = owners.get(key);

      if (owner === undefined) {
        merged[key] = value;
        owners.set(key, contribution.id);
      } else if (
        CHAINED.has(key) &&
        typeof previous === 'function' &&
        typeof value === 'function'
      ) {
        merged[key] =
          key === 'getShadow'
            ? chainShadow(previous as Chained, value as Chained)
            : chain(previous as Chained, value as Chained);
      } else {
        return new Error(
          `lighting context "${key}" is given by both "${owner}" and "${contribution.id}"`
        );
      }
    }
  }

  return merged;
};

/** Creates the contribution list. Contributions merge slot by slot; inside a slot, in the order they were added. */
// spec: docs/modern-rendering/frame.md#how-features-plug-in
export const createLightingContributions = () => {
  let contributions: readonly LightingContribution[] = [];

  /** The contributions in merge order (the sort is stable). */
  const ordered = () =>
    contributions.toSorted(
      (left, right) =>
        LIGHTING_SLOTS.indexOf(left.slot) - LIGHTING_SLOTS.indexOf(right.slot)
    );

  return {
    /** Adds a contribution; a duplicate id, or a key another contribution already owns, is an error and adds nothing. */
    add: (contribution: LightingContribution) => {
      if (contributions.some((known) => known.id === contribution.id)) {
        return new Error(
          `lighting contribution "${contribution.id}" is already in the pipeline`
        );
      }

      const next = [...contributions, contribution];
      const merged = mergeAll(next);

      if (merged instanceof Error) return merged;

      contributions = next;

      return undefined;
    },
    /** The contributions in merge order, as plain data. */
    list: () => ordered().map(({ id, slot }) => ({ id, slot })),
    /** The merged context, or `undefined` when nothing contributes (the scene pass then keeps no context node). */
    merge: () => {
      if (contributions.length === 0) return undefined;

      const merged = mergeAll(ordered());

      // `add` refused every clash, so the merge of the accepted list cannot fail.
      return merged instanceof Error ? undefined : merged;
    },
    /** Drops a contribution; an unknown id is an error. */
    remove: (id: string) => {
      if (!contributions.some((known) => known.id === id)) {
        return new Error(`no lighting contribution "${id}" in the pipeline`);
      }

      contributions = contributions.filter((known) => known.id !== id);

      return undefined;
    }
  };
};

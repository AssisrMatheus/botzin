// The emissive pass's decisions (T-463, emissives.md "The emissive pass", step 2): one recorded decision per source the
// scan (`emissive-scan.ts`) finds in the original's data, as content (INV-DATA-001, `emissive-decisions.json`): whether it
// emits, which consumers it feeds (bloom, local light, probe GI, fog), where its colour comes from, and at which levels.
// The values a light needs (colour, radius, ramps, pulse time) are the datablock's, copied by the scan and re-checked
// against the scripts by `emissive-decisions.test.ts`; the HDR gain the data cannot give is a lever (`emissive.gain`).
// spec: docs/modern-rendering/emissives.md#emissive-pass-as-built-t-463
import decisionsFile from './emissive-decisions.json' with { type: 'json' };

/** A consumer an emitter may feed (emissives.md "The consumers"). */
export type EmissiveConsumer = 'bloom' | 'fog' | 'gi' | 'local-light';

/** One recorded decision. */
export type EmissiveDecision = Readonly<{
  /** Where the emission's colour comes from (a texture, a datablock colour or ramp), when it emits. */
  colour?: string;
  consumers: readonly EmissiveConsumer[];
  emits: boolean;
  evidence: string;
  /**
   * A glowing surface's texture glow (T-463, `static-emitters.ts` `glowOf`): the mean linear colour of the texels over the
   * luminance `mask` and their `share`, recomputed from the texture by the test.
   */
  glow?: Readonly<{ colour: readonly number[]; mask: number; share: number }>;
  /** What is not yet read from the data, when the decision rests on less than the data. */
  hypothesis?: string;
  /** The levels it emits at, when not every level above `classic` (owner answer 3). */
  levels?: readonly string[];
  /** A datablock light's values (projectile, explosion, item). */
  light?: Readonly<Record<string, number | readonly number[] | string>>;
  note?: string;
}>;

/** Every decision by scan row id. */
export const EMISSIVE_DECISIONS = decisionsFile.rows as unknown as Readonly<
  Record<string, EmissiveDecision>
>;

/** A field item's light as the decisions record it (`item-light:<datablock>`). */
export type ItemLight = Readonly<{
  colour: readonly [number, number, number];
  lightTimeMs: number;
  radius: number;
}>;

/** The item light of `datablock`, or `undefined` when the decisions give it none. */
// spec: docs/modern-rendering/emissives.md#emissive-pass-as-built-t-463
export const itemLightOf = (datablock: string): ItemLight | undefined => {
  const light = EMISSIVE_DECISIONS[`item-light:${datablock}`]?.light;

  if (light === undefined) return undefined;

  const colour = light.colour as readonly number[];

  return {
    colour: [colour[0] ?? 0, colour[1] ?? 0, colour[2] ?? 0],
    lightTimeMs: Number(light.lightTime),
    radius: Number(light.radius)
  };
};

/** Whether the decision of `id` emits at `level` (a decision without `levels` emits at every level above `classic`). */
export const emitsAt = (id: string, level: string) => {
  const decision = EMISSIVE_DECISIONS[id];

  if (decision?.emits !== true || level === 'classic') return false;

  return decision.levels === undefined || decision.levels.includes(level);
};

/**
 * The field items' light when every `item-light:*` decision gives the same one (`BoobyTrap`, `DoubleDamage`,
 * `HealthPack`: `PulsingLight`, red, radius 3, 500 ms, `script:server/item.cs:185-188`, `:253`, `:287`), else
 * `undefined`: an item then needs its own datablock's light, which the frame does not name yet.
 */
// spec: docs/modern-rendering/emissives.md#emissive-pass-as-built-t-463
export const sharedItemLight = (): ItemLight | undefined => {
  const lights = Object.keys(EMISSIVE_DECISIONS)
    .filter((id) => id.startsWith('item-light:'))
    .map((id) => itemLightOf(id.slice('item-light:'.length)));
  const first = lights[0];

  if (first === undefined) return undefined;

  const same = lights.every(
    (light) =>
      light?.radius === first.radius &&
      light.lightTimeMs === first.lightTimeMs &&
      light.colour.every((value, index) => value === first.colour[index])
  );

  return same ? first : undefined;
};

/** The `particle:<datablock>` decisions that feed bloom, by lower-case datablock name (the engine finds names in any case). */
const BLOOM_PARTICLES = new Set(
  Object.entries(EMISSIVE_DECISIONS)
    .filter(
      ([id, decision]) =>
        id.startsWith('particle:') && decision.emits && decision.consumers.includes('bloom')
    )
    .map(([id]) => id.slice('particle:'.length).toLowerCase())
);

/**
 * Whether the particle datablock `name` emits into bloom (owner answers 1 and 4: flame, spark, explosion, fire and the
 * lava's red plumes; smoke, splash and bubble do not). An unknown name does not emit.
 */
// spec: docs/modern-rendering/emissives.md#emissive-pass-as-built-t-463
export const particleFeedsBloom = (name: string) => BLOOM_PARTICLES.has(name.toLowerCase());

/** The recorded glow of a decision (`liquid:Lava:*`, `terrain-material:hotrock`), or `undefined` when it has none. */
// spec: docs/modern-rendering/emissives.md#emissive-pass-as-built-t-463
export const glowOfDecision = (
  id: string
): undefined | { colour: [number, number, number]; share: number } => {
  const glow = EMISSIVE_DECISIONS[id]?.glow;

  if (glow === undefined) return undefined;

  return {
    colour: [glow.colour[0] ?? 0, glow.colour[1] ?? 0, glow.colour[2] ?? 0],
    share: glow.share
  };
};

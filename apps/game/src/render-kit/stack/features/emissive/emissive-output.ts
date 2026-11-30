import type { Material, Node } from 'three/webgpu';

// What the scene pass writes to its MRT `emissive` attachment (T-463, emissives.md "Pitfalls" 1 and 2), the selective
// bloom's input (ADR 0018 Decision 2.2). Built per material when three.js builds its shader:
//
// - a lit material writes its `emissive` property (r187 `NodeMaterial.setupLighting`), as before;
// - a material marked self-lit ({@link markSelfLit}: the original's self-illuminated materials, the lava surface)
//   writes its own colour times its mark and the `emissive.gain` lever: an unlit material has no `emissive` property,
//   so before this it wrote zero and never bloomed (pitfall 2);
// - a material given an emitted colour ({@link markEmittedColour}: the particles whose datablock emits) writes that
//   colour times the gain, since its drawn colour is not linear light (the additive layers feed their encoded colour);
// - the value carries the material's alpha, so a blended material (additive particles, translucent shapes) adds it to
//   the attachment with its own blend, as it adds its colour;
// - where the Modern layer fog fogs the material, the value is multiplied by the fog's transmittance at the fragment, so
//   a distant glow blooms through thick fog no more than it shows (pitfall 1). Under the Classic fog it stays unfogged.
//
// The attachment exists only while Bloom intensity is above 0, so nothing here reaches a Classic frame; a mark is plain
// `userData` that no Classic shader reads.
// spec: docs/modern-rendering/emissives.md#emissive-pass-as-built-t-463
import { defineLevers } from '@botzin/levers/schema';
import {
  diffuseColor,
  emissive,
  float,
  Fn,
  luminance,
  select,
  uniform,
  vec4
} from 'three/tsl';

import {
  isLayerFogNode,
  layerFogTransmittance
} from '../../world-fog-layers-node.ts';
import { EMISSIVE_DECISIONS, emitsAt } from './emissive-decisions.ts';

/** The `userData` key of a self-lit mark. */
export const SELF_LIT = 'botzinSelfLit';

/** The `userData` key of an emitted colour (a node), {@link markEmittedColour}. */
export const EMITTED_COLOUR = 'botzinEmittedColour';

/** The `emissive` lever group: the HDR scale the data cannot give (emissives.md "Parameters"). */
// spec: docs/modern-rendering/emissives.md#parameters
export const emissiveLevers = defineLevers(
  'emissive',
  {
    additiveCore: {
      cite: "Modern only: the linear white added where every channel of the original's additive sum clips (the white-hot core), so it reads white through the output curve's shoulder over a small area (T-517 Part G, additive-composite.ts; replaces T-463's hue-kept knee, which read lavender on dense blue stacks); look value",
      number: [1.5, 0, 8, 0.05]
    },
    additiveGain: {
      cite: "the additive particles' bloom input over the threshold, times this (T-463); look value (T-517: 2, was 0.4 under bloom threshold 0: only a dense core, linear light near 1, now clears bloom's threshold 0.9, so a trail or explosion gets a tight glow and its skirts none)",
      number: [2, 0, 8, 0.05]
    },
    additiveThreshold: {
      cite: "the linear light of the additive particles' sum below which they do not reach bloom (T-463: their bloom input is derived from the sum, no second target); look value (T-517: 0.25, was 0.35; bloom's own soft threshold now does the cut)",
      number: [0.25, 0, 2, 0.05]
    },
    effectGain: {
      cite: 'weapons\' projectiles, trails and explosions (owner 2026-11-20, emissives.md "Weapons\' projectiles and explosions"): the projectile and explosion shapes, the plain projectile ball and the fire and spark particles, over the gain; look value (T-467: 1.2, was 2: the match explosion bloomed to a white puff under the round-1 sun and exposure)',
      number: [1.2, 0, 16, 0.1]
    },
    gain: {
      cite: 'emissives.md "Parameters" emissive.gain: the HDR scale of an LDR self-illuminated texel, the one number the data cannot give; HYPOTHESIS start 1 (a self-lit texel at its own colour), look value',
      number: [1, 0, 16, 0.1]
    },
    knee: {
      cite: "the soft knee of the bloom input (scene and particle emissive summed): x / (1 + luminance(x) / knee), so an overlapping pile of emitters saturates instead of washing the frame white; 0 turns it off; look value (T-517: 8, was 4: at 4 it pulled a single hot core back under bloom's threshold 0.9; the normalised pyramid bounds the rest)",
      number: [8, 0, 32, 0.25]
    },
    lavaGain: {
      cite: 'the lava surface\'s self-lit mark over the gain (emissives.md "Glowing terrain and liquids"); look value, tuned on the lights feature scene',
      number: [4, 0, 16, 0.1]
    },
    plumeGain: {
      cite: "the other emitting particles (the world emitters' plumes, `MagmaSmoke`, `VolcanoSmoke`), over the gain: a dense plume at 1 washed world_4's emitter view toward white (T-463); look value",
      number: [0.3, 0, 4, 0.05]
    },
    smokeGain: {
      cite: 'the smoke, vapour and bubble particles of a weapon effect, over the gain: emissive so they keep their colour in the bloom input, low so a smoke column does not bloom (owner answer 4); look value',
      number: [0, 0, 4, 0.01]
    },
    smokeSceneGain: {
      cite: "Modern only: the drawn colour of a weapon effect's smoke particle, as a share of its datablock colour, so smoke stays darker than the fire it surrounds (T-463, owner 2026-11-20); Classic draws the datablock colour; look value",
      number: [0.45, 0, 1, 0.05]
    },
    trailGain: {
      cite: "a projectile's trail particles (its `particleEmitter`), over the gain: a trail is a dense pile of additive particles the original already saturates to white (T-154), so it glows lower than the fire; look value",
      number: [0.6, 0, 8, 0.05]
    }
  },
  {
    scope: 'presentation',
    source:
      'apps/game/src/render-kit/stack/features/emissive/emissive-output.ts'
  }
);

/** The levers' live record. */
export const emissiveTuning: {
  -readonly [K in keyof typeof emissiveLevers.defaults]: number;
} = { ...emissiveLevers.defaults };

/** The gain uniform the attachment reads, refreshed from the lever once a frame. */
const gain = uniform(emissiveLevers.defaults.gain).onFrameUpdate(
  () => emissiveTuning.gain
);

/** The per-class gains, refreshed from the levers once a frame (T-463). */
const CLASS_GAINS = {
  effect: uniform(emissiveLevers.defaults.effectGain).onFrameUpdate(
    () => emissiveTuning.effectGain
  ),
  fire: uniform(emissiveLevers.defaults.effectGain).onFrameUpdate(
    () => emissiveTuning.effectGain
  ),
  plume: uniform(emissiveLevers.defaults.plumeGain).onFrameUpdate(
    () => emissiveTuning.plumeGain
  ),
  smoke: uniform(emissiveLevers.defaults.smokeGain).onFrameUpdate(
    () => emissiveTuning.smokeGain
  ),
  trail: uniform(emissiveLevers.defaults.trailGain).onFrameUpdate(
    () => emissiveTuning.trailGain
  )
} as const;

/**
 * The gain node of an emission class (T-463): `effect` (weapon effect shapes and the plain projectile ball) and `fire`
 * at `emissive.effectGain`, `smoke` at `emissive.smokeGain`, `plume` at `emissive.plumeGain`.
 */
// spec: docs/modern-rendering/emissives.md#weapons-projectiles-and-explosions-t-463
export const emissionGainOf = (kind: keyof typeof CLASS_GAINS): Node<'float'> =>
  CLASS_GAINS[kind];

/** Whether the Modern effect look is on (bloom built): the additive core lift and the smoke's scene gain apply only then. */
let modernLook = false;

/** Turns the Modern effect look on or off (the pipeline, with bloom; T-463). Classic keeps it off. */
// spec: docs/modern-rendering/emissives.md#weapons-projectiles-and-explosions-t-463
export const setModernEffectLook = (on: boolean) => {
  modernLook = on;
};

/** The additive pass's and the particle layers' tuning uniforms (T-463), refreshed once a frame. */
const EFFECT_TUNING = {
  additiveCore: uniform(0).onFrameUpdate(() =>
    modernLook ? emissiveTuning.additiveCore : 0
  ),
  additiveGain: uniform(emissiveLevers.defaults.additiveGain).onFrameUpdate(
    () => emissiveTuning.additiveGain
  ),
  additiveThreshold: uniform(
    emissiveLevers.defaults.additiveThreshold
  ).onFrameUpdate(() => emissiveTuning.additiveThreshold),
  smokeScene: uniform(1).onFrameUpdate(() =>
    modernLook ? emissiveTuning.smokeSceneGain : 1
  )
} as const;

/** The tuning uniforms as float nodes. */
// spec: docs/modern-rendering/emissives.md#weapons-projectiles-and-explosions-t-463
export const emissionTuningNodes = () =>
  EFFECT_TUNING as unknown as Readonly<
    Record<keyof typeof EFFECT_TUNING, Node<'float'>>
  >;

/** The knee uniform. */
const knee = uniform(emissiveLevers.defaults.knee).onFrameUpdate(
  () => emissiveTuning.knee
);

/**
 * The soft knee of the bloom input (T-463): `x / ( 1 + luminance( x ) / knee )`, so many overlapping emitters approach a
 * ceiling instead of washing the frame white; `knee` 0 passes the input through.
 */
// spec: docs/modern-rendering/emissives.md#weapons-projectiles-and-explosions-t-463
export const softKnee = (input: Node<'vec4'>): Node<'vec4'> => {
  const rgb = input.rgb;
  const scale = select(
    knee.greaterThan(0),
    float(1).div(float(1).add(luminance(rgb).div(knee.max(1e-4)))),
    float(1)
  );

  return vec4(rgb.mul(scale), input.a);
};

/**
 * Marks a material as self-lit with `scale` times the `emissive.gain` lever (or a node, for a lever that moves live).
 * Its shader must be rebuilt for a new mark to take effect (`needsUpdate`).
 */
// spec: docs/modern-rendering/emissives.md#emissive-pass-as-built-t-463
export const markSelfLit = (
  material: Material,
  scale: keyof typeof CLASS_GAINS | Node<'float'> | number
) => {
  (material.userData as Record<string, unknown>)[SELF_LIT] = scale;
  material.needsUpdate = true;
};

/**
 * Gives a material the linear colour it emits into the attachment (times the `emissive.gain` lever), for a material whose
 * drawn colour is not that light: the emitting particle layers, whose additive colour is the encoded value the original
 * blends (`particle-layer.ts` `encodedAdditive`). Read when three.js builds the shader.
 */
// spec: docs/modern-rendering/emissives.md#emissive-pass-as-built-t-463
export const markEmittedColour = (material: Material, colour: Node<'vec3'>) => {
  (material.userData as Record<string, unknown>)[EMITTED_COLOUR] = colour;
  material.needsUpdate = true;
};

/**
 * The shape materials whose bloom output follows their decision's Shadow quality levels.
 */
const LEVEL_LIMITED = new Map(
  Object.entries(EMISSIVE_DECISIONS)
    .filter(
      ([id, decision]) =>
        id.startsWith('shape-material:') && decision.levels !== undefined
    )
    .map(
      ([id]) =>
        [id.slice(id.indexOf('#') + 1), { id, weight: uniform(0) }] as const
    )
);

/** Updates level-limited shape emission at the same settings boundary as the local lights. */
// spec: docs/modern-rendering/emissives.md#outdoor-panel
export const setShapeEmissionLevel = (level: string) => {
  for (const { id, weight } of LEVEL_LIMITED.values()) {
    weight.value = emitsAt(id, level) ? 1 : 0;
  }
};

/** Whether a converted DTS material carries a flag (`extras.dts.dtsFlagNames`, kept in `userData` by the glTF loader). */
const hasDtsFlag = (material: Material, flag: string) => {
  const { dts } = material.userData as { dts?: { dtsFlagNames?: unknown } };

  return Array.isArray(dts?.dtsFlagNames) && dts.dtsFlagNames.includes(flag);
};

/**
 * The self-lit mark of a material: an explicit {@link markSelfLit}, else 1 for a converted shape material the original
 * draws self-illuminated or additive (the 19 `shape-material` rows of the decisions all emit by those flags, but the
 * level-limited ones), else none.
 */
export const selfLitOf = (
  material: Material
): Node<'float'> | number | undefined => {
  const mark = (material.userData as Record<string, unknown>)[SELF_LIT];

  if (typeof mark === 'number') return mark;
  // A class name survives `Material.clone()`, which copies `userData` through JSON (a node would not, T-463).
  if (typeof mark === 'string' && Object.hasOwn(CLASS_GAINS, mark)) {
    return CLASS_GAINS[mark as keyof typeof CLASS_GAINS];
  }
  if (
    typeof mark === 'object' &&
    mark !== null &&
    (mark as { isNode?: boolean }).isNode === true
  ) {
    return mark as Node<'float'>;
  }

  const limited = LEVEL_LIMITED.get(material.name);

  if (limited !== undefined) return limited.weight;

  return hasDtsFlag(material, 'selfIlluminating') ||
    hasDtsFlag(material, 'additive')
    ? 1
    : undefined;
};

/** The node the scene pass's MRT writes as `emissive`, resolved per material at shader build. */
// spec: docs/modern-rendering/emissives.md#emissive-pass-as-built-t-463
export const emissiveOutputNode = (): Node =>
  (
    Fn(
      (builder: {
        readonly fogNode?: unknown;
        readonly material: Material;
      }) => {
        const material = builder.material;
        const colour = (material.userData as Record<string, unknown>)[
          EMITTED_COLOUR
        ] as Node<'vec3'> | undefined;
        const mark = selfLitOf(material);
        const base: Node<'vec3'> =
          colour === undefined
            ? mark === undefined
              ? emissive
              : diffuseColor.rgb.mul(mark).mul(gain)
            : colour.mul(gain);
        const fogged =
          (material as { readonly fog?: boolean }).fog === true &&
          isLayerFogNode(builder.fogNode)
            ? base.mul(layerFogTransmittance)
            : base;

        return vec4(fogged, diffuseColor.a);
      }
    ) as unknown as () => Node
  )();

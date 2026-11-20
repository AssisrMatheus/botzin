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
import { diffuseColor, emissive, Fn, uniform, vec4 } from 'three/tsl';

import {
  isLayerFogNode,
  layerFogTransmittance
} from '../../world-fog-layers-node.ts';
import { EMISSIVE_DECISIONS } from './emissive-decisions.ts';

/** The `userData` key of a self-lit mark. */
export const SELF_LIT = 'botzinSelfLit';

/** The `userData` key of an emitted colour (a node), {@link markEmittedColour}. */
export const EMITTED_COLOUR = 'botzinEmittedColour';

/** The `emissive` lever group: the HDR scale the data cannot give (emissives.md "Parameters"). */
// spec: docs/modern-rendering/emissives.md#parameters
export const emissiveLevers = defineLevers(
  'emissive',
  {
    gain: {
      cite: 'emissives.md "Parameters" emissive.gain: the HDR scale of an LDR self-illuminated texel, the one number the data cannot give; HYPOTHESIS start 1 (a self-lit texel at its own colour), look value',
      number: [1, 0, 16, 0.1]
    },
    lavaGain: {
      cite: 'the lava surface\'s self-lit mark over the gain (emissives.md "Glowing terrain and liquids"); look value, tuned on the lights feature scene',
      number: [4, 0, 16, 0.1]
    }
  },
  {
    scope: 'presentation',
    source: 'apps/game/src/render-kit/stack/features/emissive/emissive-output.ts'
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

/**
 * Marks a material as self-lit with `scale` times the `emissive.gain` lever (or a node, for a lever that moves live).
 * Its shader must be rebuilt for a new mark to take effect (`needsUpdate`).
 */
// spec: docs/modern-rendering/emissives.md#emissive-pass-as-built-t-463
export const markSelfLit = (material: Material, scale: Node<'float'> | number) => {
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
 * The converted shapes' material names whose decision limits them to some levels (owner answer 3: the `advertise`
 * panel); no setting carries those levels yet, so they do not emit (emissives.md "Emissive pass as built").
 */
const LEVEL_LIMITED = new Set(
  Object.entries(EMISSIVE_DECISIONS)
    .filter(([id, decision]) => id.startsWith('shape-material:') && decision.levels !== undefined)
    .map(([id]) => id.slice(id.indexOf('#') + 1))
);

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
export const selfLitOf = (material: Material): Node<'float'> | number | undefined => {
  const mark = (material.userData as Record<string, unknown>)[SELF_LIT];

  if (typeof mark === 'number' || (typeof mark === 'object' && mark !== null)) {
    return mark as Node<'float'> | number;
  }

  if (LEVEL_LIMITED.has(material.name)) return undefined;

  return hasDtsFlag(material, 'selfIlluminating') || hasDtsFlag(material, 'additive') ? 1 : undefined;
};

/** The node the scene pass's MRT writes as `emissive`, resolved per material at shader build. */
// spec: docs/modern-rendering/emissives.md#emissive-pass-as-built-t-463
export const emissiveOutputNode = (): Node =>
  (
    Fn((builder: { readonly fogNode?: unknown; readonly material: Material }) => {
      const material = builder.material;
      const colour = (material.userData as Record<string, unknown>)[EMITTED_COLOUR] as
        | Node<'vec3'>
        | undefined;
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
    }) as unknown as () => Node
  )();

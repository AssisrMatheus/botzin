import type { Material, Node, StorageBufferAttribute } from 'three/webgpu';

// How a particle layer marks its material for the Modern particle path (T-465): `userData.modernParticle`, which three's
// material cache key ignores, so the mark changes nothing in Classic. The mark carries what the path reads: the blend
// (inverse-alpha particles are lit, additive ones feed the bloom input and seed the extra GPU particles), the layer's
// record buffer and stride (`particle-layer.ts`: centre at 0..2 in Torque axes, size at 3, tint at 4..7) and its live
// count. Imports no three.js value, so the effects can depend on it without pulling the feature in.
// spec: docs/modern-rendering/time-of-day-weather.md#particles-and-weather-as-built-t-465
import type { EmissionClass } from '../emissive/emissive-decisions.ts';
import type { PlayerSprayShape } from './player-spray.ts';

/** What the Modern particle path reads of one layer. */
export type ParticleMark = {
  readonly blend: 'additive' | 'inverse-alpha';
  /** The live record count now (the layer's instance count). */
  readonly count: () => number;
  /**
   * The emission class of the layer's particle datablock (`particleEmissionOf`, the one table in
   * `emissive-decisions.ts`), as the layer was built with it: the extra GPU particles attach to `fire` only (T-517).
   */
  readonly emission?: EmissionClass;
  /** The layer's record buffer (Torque axes). */
  readonly records: StorageBufferAttribute;
  /** Authored player-water role and its untextured particle tint, before the Modern silhouette. */
  readonly spray?: {
    readonly lift?: Node<'float'>;
    readonly shape: PlayerSprayShape;
    readonly tint: Node<'vec4'>;
  };
  /** Floats per record. */
  readonly stride: number;
};

/** Marks a particle layer's material; returns it. */
export const markModernParticle = <M extends Material>(
  material: M,
  mark: ParticleMark
): M => {
  material.userData.modernParticle = mark;

  return material;
};

/** The mark of a material, if any. */
export const modernParticleMarkOf = (
  material: Material
): ParticleMark | undefined => {
  const mark = material.userData.modernParticle as ParticleMark | undefined;

  return mark !== undefined && typeof mark.count === 'function'
    ? mark
    : undefined;
};

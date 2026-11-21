// The reflection hook of a liquid surface (T-459; reflections.md "What the water shader gets"): the one seam through
// which a Reflection quality level adds `F( cosTheta ) x reflection( R, roughness )` to a water, acid or lava block. The
// Classic material leaves it unset, so the Classic water is the original pass stack exactly; the Liquids phase keeps the same
// seam for its Modern surface. Types and pure helpers only.
// spec: docs/modern-rendering/reflections.md#what-the-water-shader-gets
import type { Node } from 'three/webgpu';

import { isLavaLiquid } from './water-liquid.ts';

/** What a Reflection quality level hands a liquid surface. */
export type LiquidReflection = {
  /** Schlick's F0 (`water.fresnelF0`, a lever). */
  readonly fresnelF0: Node<'float'>;
  /** The linear radiance arriving along `reflectDir` (world axes) at a roughness, with the level's fallbacks. */
  readonly radiance: (
    reflectDir: Node<'vec3'>,
    roughness: Node<'float'>
  ) => Node<'vec3'>;
  /** The roughness a surface without its own slope variance uses (the Classic water has none: the mirror). */
  readonly roughness: Node<'float'>;
};

/** A liquid surface the reflection feature hands its hook to. */
export type ReflectiveSurface = {
  /** The still surface's height, scene `y`. */
  readonly height: number;
  readonly name: string;
  /**
   * The surface's drawn object: the planar reflection hides it while it renders the mirrored scene, so no surface draws
   * into the reflection it samples (T-459 wave-B fix).
   */
  readonly object?: { visible: boolean };
  /** Whether the liquid reflects: water and acid do; lava (molten, emissive) keeps its own look. */
  readonly reflects: boolean;
  /** Sets the hook (`undefined`: the Classic material, exactly). */
  readonly setReflection: (hook: LiquidReflection | undefined) => void;
};

/**
 * Whether a liquid type reflects under the Modern levels: every type but lava (`WaterBlock::isLava`). A Modern look
 * choice: molten rock is emissive and rough, and a sky mirror on it reads as water.
 */
// spec: docs/modern-rendering/reflections.md#reflections-as-built-t-459
export const liquidReflects = (liquidType: string) => !isLavaLiquid(liquidType);

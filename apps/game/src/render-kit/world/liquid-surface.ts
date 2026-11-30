// The Modern liquid hook of a water, acid or lava block (T-461; water.md section 7, "Material hooks on the Classic water
// material"): the one seam through which a Liquid quality level replaces the block's colour and vertex height. The
// Classic material leaves it unset, so the Classic water is the original pass stack exactly; with the hook cleared the
// material holds the very same node objects as before. The reflection hook (T-459, `liquid-reflection.ts`) composes
// inside it. Types only.
// spec: docs/modern-rendering/water.md#7-material-hooks-on-the-classic-water-material
import type { BufferGeometry, Node } from 'three/webgpu';

import type { LiquidReflection } from './liquid-reflection.ts';

/** What the Classic material hands a Modern hook. */
export type LiquidClassicNodes = {
  readonly coverage: Node<'float'>;
  /** 1 while the eye is above the surface, 0 below. */
  readonly eyeAbove: Node<'float'>;
  /** The fog colour, linear. */
  readonly fogLinear: Node<'vec3'>;
  /** The Classic block haze, 0..1 (0 under the Modern fog, which fogs the output itself). */
  readonly haze: Node<'float'>;
  /**
   * The original's haze pass at a flat scene `(x, z)` (T-517 Part H), never held at 0 by the Modern fog: the composed
   * colour (linear, premultiplied) and coverage with the haze blended in as the original does, and the haze itself.
   */
  readonly ownHaze: (point: Node<'vec2'>) => {
    readonly coverage: Node<'float'>;
    readonly haze: Node<'float'>;
    readonly premultiplied: Node<'vec3'>;
  };
  /** The Classic vertex position (the original's waves and eye warp applied), scene axes. */
  readonly position: Node<'vec3'>;
  /** The Classic composed colour, linear, premultiplied by `coverage`. */
  readonly premultiplied: Node<'vec3'>;
  /** The Classic surface textures alone, linear and unpremultiplied: no specular, environment or haze pass (T-461). */
  readonly surface: Node<'vec3'>;
};

/** What a Liquid quality level gives a block's material. */
export type LiquidHook = {
  /** The colour node (premultiplied rgb, coverage) over the Classic nodes and the reflection hook, if one is set. */
  readonly colour: (
    classic: LiquidClassicNodes,
    reflection: LiquidReflection | undefined
  ) => Node<'vec4'>;
  /** The emissive output (lava's cracks, acid's glow) the MRT `emissive` attachment and bloom read; unset: none. */
  readonly emissive?: (classic: LiquidClassicNodes) => Node<'vec3'>;
  /** Optional finer camera-following grid geometry (T-517 Part F, water.md section 6); unset keeps the Classic mesh. */
  readonly geometry?: BufferGeometry;
  /** The vertex position (scene axes); unset keeps the Classic one. */
  readonly position?: (classic: LiquidClassicNodes) => Node<'vec3'>;
};

/** The Modern model a block takes: water, acid (a water block with an acid surface, metalworld_2) or lava. */
export type LiquidKind = 'acid' | 'lava' | 'water';

/** A block the liquids feature hands its hook to. */
export type LiquidSurface = {
  /**
   * The terrain height under a fluid-space point (Torque units; `undefined` over a hole), for the metric depth texture
   * the Modern levels build once (water.md "The metric depth texture"). Unset: the block is taken as `shoreDepth` deep.
   */
  readonly bedHeight:
    ((x: number, y: number) => number | undefined) | undefined;
  /** Mission `DistortGridScale` (spatial scale of the block's surface waves; optional for test fixtures). */
  readonly distortGridScale?: number;
  /** `FlowAngle` (degrees) and `FlowRate`, live (the inspector moves them). */
  readonly flow: { readonly angle: number; readonly rate: number };
  /** The block's kind. */
  readonly kind: LiquidKind;
  readonly name: string;
  /** The region the depth maps cover, fluid space (`fluidRegion`). */
  readonly region: {
    readonly sizeX: number;
    readonly sizeY: number;
    readonly x0: number;
    readonly y0: number;
  };
  /** Sets the hook (`undefined`: the Classic material, exactly). */
  readonly setLiquid: (hook: LiquidHook | undefined) => void;
  /** `ShoreDepth`, Torque units. */
  readonly shoreDepth: number;
  /** The still surface's height, scene `y` (the sim's water plane: waves never move it). */
  readonly surfaceY: number;
  /** Maximum vertical excursion of the two authored wave trains in metres. */
  readonly waveAmplitude: number;
  /** Whether the block spans the terrain's period, so its depth texture repeats. */
  readonly wrapsPeriod: boolean;
};

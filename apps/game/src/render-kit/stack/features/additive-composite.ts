// The Modern composite of the additive particles' sum onto the linear HDR scene (T-517 Part G, ADR 0051 Amendment 2).
//
// The particles' light is the light the original's framebuffer gives them: the encoded background plus the encoded
// sum, clipped per channel (`min(1, d + S)`, `bin:0x509bad`, ADR 0022), so a dense stack turns white at its core and
// keeps its authored colour at the edge (a blue skirt over the sky reads pale blue, fire reads orange around a white
// core), as the Classic frame shows it. Modern adds that light, not the clipped pixel, to the scene: the scene keeps
// its own linear HDR value (a sky or highlight above 1 survives to the tone curve), and only where every channel of
// the original's sum clips (the white-hot core) does a small neutral lift carry the core into the output curve's
// shoulder so it reads luminous white. A hue-kept knee (T-463) held a dense blue stack's chroma at full strength, which
// read lavender over a wide area (`work/look-pass/validate/fx-world_5.jpg`); it is gone.
//
// The maths is written once over a small operations table so the shader (`additive-pass.ts`, TSL) and the unit test
// (plain numbers) run the same function.
// spec: docs/modern-rendering/emissives.md#weapons-projectiles-and-explosions-t-463

/** The operations the composite needs, over a colour type `V` and a scalar type `S`. */
export type CompositeOps<V, S> = Readonly<{
  /** Per-channel sum. */
  add: (a: V, b: V) => V;
  /** Clamps each channel to `[0, 1]`. */
  clamp01: (a: V) => V;
  /** The sRGB decode (encoded to linear), per channel. */
  decode: (a: V) => V;
  /** The sRGB encode (linear to encoded), per channel. */
  encode: (a: V) => V;
  /** Per-channel minimum with 1. */
  min1: (a: V) => V;
  /** The smallest channel. */
  minChannel: (a: V) => S;
  /** A scalar uniform or constant times a scalar. */
  scale: (a: S, b: S) => S;
  /** Hermite step of a scalar between two constant edges. */
  smoothstep: (low: number, high: number, x: S) => S;
  /** A colour with every channel set to the scalar. */
  splat: (a: S) => V;
  /** Per-channel difference. */
  sub: (a: V, b: V) => V;
}>;

/**
 * How far past 1 the smallest channel of the original's encoded sum climbs before the core lift is whole: the lift
 * fades in over the first half unit of over-exposure, so only the core where every channel clips is lifted, a small
 * area (T-517 look value).
 */
export const CORE_SPAN = 0.5;

/**
 * The Modern additive composite: `scene + (L(min(1, d + S)) - L(d)) + core * lift`, with `d = E(clamp01(scene))`,
 * `S` the encoded particle sum and `core = smoothstep(1, 1 + CORE_SPAN, min channel of d + S)`. The scene term is never
 * clamped: a value above 1 reaches the output curve unchanged where no particle lies, and the particle term is the
 * original's own light over the scene's displayed value.
 */
// spec: docs/modern-rendering/emissives.md#weapons-projectiles-and-explosions-t-463
export const modernAdditiveComposite = <V, S>(
  ops: CompositeOps<V, S>,
  scene: V,
  encodedSum: V,
  coreLift: S
): V => {
  const background = ops.encode(ops.clamp01(scene));
  const total = ops.add(background, encodedSum);
  const light = ops.sub(ops.decode(ops.min1(total)), ops.decode(background));
  const core = ops.smoothstep(1, 1 + CORE_SPAN, ops.minChannel(total));

  return ops.add(ops.add(scene, light), ops.splat(ops.scale(core, coreLift)));
};

/** An RGB triple of plain numbers (the CPU twin's colour). */
export type Rgb = readonly [number, number, number];

/** The sRGB encode of one linear channel. */
const encodeChannel = (value: number) =>
  value <= 0.0031308 ? value * 12.92 : 1.055 * value ** (1 / 2.4) - 0.055;

/** The sRGB decode of one encoded channel. */
const decodeChannel = (value: number) =>
  value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;

/** Applies a channel function to a triple. */
const each = (a: Rgb, f: (value: number) => number): Rgb => [
  f(a[0]),
  f(a[1]),
  f(a[2])
];

/** The composite's operations over plain numbers: the CPU twin the unit tests run. */
export const NUMBER_OPS: CompositeOps<Rgb, number> = {
  /** Per-channel sum. */
  add: (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]],
  /** Clamps each channel to `[0, 1]`. */
  clamp01: (a) => each(a, (value) => Math.min(1, Math.max(0, value))),
  /** The sRGB decode per channel. */
  decode: (a) => each(a, decodeChannel),
  /** The sRGB encode per channel. */
  encode: (a) => each(a, encodeChannel),
  /** Per-channel minimum with 1. */
  min1: (a) => each(a, (value) => Math.min(1, value)),
  /** The smallest channel. */
  minChannel: (a) => Math.min(a[0], a[1], a[2]),
  /** A product of scalars. */
  scale: (a, b) => a * b,
  /** Hermite step between two edges. */
  smoothstep: (low, high, x) => {
    const t = Math.min(1, Math.max(0, (x - low) / (high - low)));

    return t * t * (3 - 2 * t);
  },
  /** A triple of one value. */
  splat: (a) => [a, a, a],
  /** Per-channel difference. */
  sub: (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
};

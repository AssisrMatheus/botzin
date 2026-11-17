// How one `WaterBlock` is drawn, decided from its own fields (T-226). Pure functions over the block's description, no
// three.js; `water.ts` builds the material from them. Shell code (INV-STRUCTURE-005).
//
// Source: `fluid::Render` is `bin:0x607e20` (Ghidra, `work/t-183/botzin.patch.exe`). It tests the block's `m_UseDepthMap`
// byte (`this+0xcc`) and the multitexture capability flags `0x9b0d34` and `0x9b0d73` at `bin:0x6080b4..0x6080d5`: with the
// depth map off, or no multitexture, it takes the single-texture path (`bin:0x6080b4..0x6080d5` branch to `0x608ee7`, body `0x608ee7..0x6092a0`); otherwise the depth-map
// path T-087 and T-205 ported (`bin:0x6080fb..0x608e90`). Both equal stock `fluidRender.cc:139-584` (depth map) and
// `fluidRender.cc:632-780` (single texture), which is what the field-by-field comparison below checks against.
//
// `liquidType` does not change how a block is drawn: stock `WaterBlock::renderObject` (`waterBlock.cc:668-671`) only
// records the type of the liquid the eye is in (`mSubmergedType`), and `GameRenderFilters` (`game.cc:803-840`) picks the
// camera effect from it. The binary's `GameRenderFilters` is `bin:0x4841d0` (T-246): a (0.2, 0.6, 0.6) quad at alpha 0.6 for
// `isWater` (types 0 to 3, `bin:0x628c20`), a (1, 0, 0) quad at alpha 0.6 for `isLava` (types 4 to 6, `bin:0x40e3c7`;
// stock draws the `gLavaFX` texture grid, `underLava.cc:52-80`, which would show nothing here), nothing for quicksand.

/** The block fields the look depends on. */
export type LookInput = {
  readonly envMapIntensity: number;
  readonly liquidType: string;
  readonly surfaceOpacity: number;
  readonly useDepthMap: boolean;
};

/** Which camera filter the eye in this liquid gets (`bin:0x4841d0`; stock `game.cc:803-840`). */
export type SubmergedFilter = 'lava' | 'none' | 'water';

/**
 * The enum names `liquidType` accepts, in value order (`waterBlock.cc:691-700`, `waterBlock.h:41-51`). The first four are
 * water (`WaterBlock::isWater`, `waterBlock.cc:1012`), the next three lava (`isLava`, `:1023`), then quicksand.
 */
export const LIQUID_TYPES = [
  'Water',
  'OceanWater',
  'RiverWater',
  'StagnantWater',
  'Lava',
  'HotLava',
  'CrustyLava',
  'Quicksand'
] as const;

/** `WaterBlock::isWater` over the type's name (the field is an enum, matched without case). */
export const isWaterLiquid = (liquidType: string) =>
  LIQUID_TYPES.slice(0, 4).some(
    (name) => name.toLowerCase() === liquidType.toLowerCase()
  );

/** `WaterBlock::isLava` over the type's name. */
export const isLavaLiquid = (liquidType: string) =>
  LIQUID_TYPES.slice(4, 7).some(
    (name) => name.toLowerCase() === liquidType.toLowerCase()
  );

/** The camera effect of an eye submerged in this liquid (`GameRenderFilters`, `game.cc:803-840`; the binary's is `bin:0x4841d0`, T-246, see the header). */
export const submergedFilter = (liquidType: string): SubmergedFilter => {
  if (isWaterLiquid(liquidType)) return 'water';

  return isLavaLiquid(liquidType) ? 'lava' : 'none';
};

/**
 * The look of one block.
 *
 * - `opacity`: the alpha of the surface passes. The depth-map path forces it to 1 (`bin:0x6080fb..0x608102`, `fld1; fstp [this+0xb8]`;
 *   stock `fluidRender.cc:144`); the single-texture path uses it as `glColor4f(1, 1, 1, opacity)` (`bin:0x609025..0x609039`),
 *   clamped to 0..1 by `fluid::SetInfo` (`bin:0x60a410`: the clamp of `param_7` stored at `this+0xb8`, stock
 *   `fluidSupport.cc:430`).
 * - `depthMapPasses`: the shore, specular and environment passes with their depth maps exist only on the depth-map path.
 * - `environmentPass`: the single-texture path draws the environment map additively (`GL_SRC_ALPHA, GL_ONE`) with alpha
 *   `envMapIntensity` (`bin:0x609190..0x6091aa`, `this+0xbc`), so intensity 0 draws nothing; the depth-map path skips the
 *   pass when the intensity is not above 0 (`bin:0x608baa`, `fcomp [this+0xbc]` against 0, stock `fluidRender.cc:521`).
 */
export const lookOf = (input: LookInput) => ({
  depthMapPasses: input.useDepthMap,
  environmentPass: input.envMapIntensity > 0,
  filter: submergedFilter(input.liquidType),
  opacity: input.useDepthMap
    ? 1
    : Math.min(1, Math.max(0, input.surfaceOpacity))
});

/** The look of a block. */
export type WaterLook = ReturnType<typeof lookOf>;

// --- The single-texture path's surface coordinates --------------------------------------------------------------------

/** `Q1 = 1/48`, the texgen plane (`bin:0x74658c` holds `0x3caaaaab`; stock `fluidRender.cc:26`). */
export const TEXGEN_SCALE = Math.fround(1 / 48);
/** `BASE_DRIFT_RATE` (`bin:0x746580` is the double `0x3f947ae140000000`, the float 0.02; stock `fluidRender.cc:80`). */
export const BASE_DRIFT_RATE = Math.fround(0.02);
/** `BASE_DRIFT_SCALAR` (`bin:0x746560`, `0x3f9eb851e0000000`, the float 0.03). */
export const BASE_DRIFT_SCALAR = Math.fround(0.03);
/** `TWO_PI / BASE_DRIFT_CYCLE_TIME` (`bin:0x746570`, `0x3fe921fb60000000`, the float of pi / 4: an 8-second cycle). */
export const BASE_DRIFT_PHASE_RATE = Math.fround(Math.PI / 4);
/** `TWO_PI` (`bin:0x72db70`, `0x401921fb60000000`), the modulus of the phase. */
export const TWO_PI = Math.fround(2 * Math.PI);
/** `glRotatef(30, 0, 0, 1)` of the second surface layer (`bin:0x7282d8` is `30.0f`). */
export const SECOND_LAYER_DEGREES = 30;

/**
 * The drift of the base texture with the depth map off (`bin:0x607f0a..0x607f4e`, stock `fluidRender.cc:82-91`):
 * `x = seconds * 0.02`, `y = cos(fmod(seconds * pi / 4, 2 pi)) * 0.03`. `FlowRate` and `FlowAngle` are not used here.
 * `out` is written and returned, so a caller can run this every frame without allocating.
 */
export const baseDrift = (
  seconds: number,
  out: [number, number] = [0, 0]
): [number, number] => baseDriftOf({ seconds }, out);

/** {@link baseDrift} at `time.seconds`, read from an object so no double is passed (T-340). */
export const baseDriftOf = (
  time: { readonly seconds: number },
  out: [number, number]
): [number, number] => {
  out[0] = time.seconds * BASE_DRIFT_RATE;
  out[1] =
    Math.cos((time.seconds * BASE_DRIFT_PHASE_RATE) % TWO_PI) *
    BASE_DRIFT_SCALAR;

  return out;
};

/**
 * The drift with the depth map on (`bin:0x607e94..0x607f08`, stock `fluidRender.cc:72-80`):
 * `(FlowRate * seconds)` along `FlowAngle`.
 */
export const flowDrift = (
  flowRate: number,
  flowAngleDegrees: number,
  seconds: number,
  out: [number, number] = [0, 0]
): [number, number] =>
  flowDriftOf({ angle: flowAngleDegrees, rate: flowRate }, { seconds }, out);

/** {@link flowDrift} for a flow `{ rate, angle }` and `time.seconds`, read from objects so no double is passed (T-340). */
export const flowDriftOf = (
  flow: { readonly angle: number; readonly rate: number },
  time: { readonly seconds: number },
  out: [number, number]
): [number, number] => {
  const radians = (flow.angle * Math.PI) / 180;

  out[0] = flow.rate * time.seconds * Math.cos(radians);
  out[1] = flow.rate * time.seconds * Math.sin(radians);

  return out;
};

/**
 * The two surface layers' texture coordinates of a fluid-space point `(x, y)` on the single-texture path. The texture
 * coordinates come from `GL_OBJECT_LINEAR` texgen with planes `(1/48, 0, 0, 0)` and `(0, 1/48, 0, 0)` (`bin:0x608f80..0x608fce`),
 * and the texture matrix is `T(drift)` for layer one and `T(drift) * R(30 degrees) * T(drift * parallax)` for layer two
 * (`bin:0x609001..0x6090b9`, stock `fluidRender.cc:674-687`).
 */
export const singlePassLayers = (
  x: number,
  y: number,
  drift: readonly [number, number],
  parallax: number
) => {
  const s = x * TEXGEN_SCALE;
  const t = y * TEXGEN_SCALE;
  const radians = (SECOND_LAYER_DEGREES * Math.PI) / 180;
  const cos = Math.cos(radians);
  const sin = Math.sin(radians);
  const u = s + drift[0] * parallax;
  const v = t + drift[1] * parallax;

  return {
    first: [s + drift[0], t + drift[1]] as const,
    second: [
      drift[0] + u * cos - v * sin,
      drift[1] + u * sin + v * cos
    ] as const
  };
};

/**
 * The specular mask's coordinates on the depth-map path: the surface coordinates `UV1` through the texture matrix
 * `R(30 degrees) * S(0.2)` (`bin:0x6089bb..0x6089d7` rotates by 30 degrees, `bin:0x7282d8`; `bin:0x6089dd..0x6089f1` scales by `0x721f8c`, `0.2f`, on `UV1`, mask handle `[esi+0x128]`; stock
 * `fluidRender.cc:469-474`). No drift enters it.
 */
export const specularMaskCoordinates = (
  u: number,
  v: number
): readonly [number, number] => {
  const radians = (SECOND_LAYER_DEGREES * Math.PI) / 180;
  const scaled = Math.fround(0.2);
  const a = u * scaled;
  const b = v * scaled;

  return [
    a * Math.cos(radians) - b * Math.sin(radians),
    a * Math.sin(radians) + b * Math.cos(radians)
  ];
};

/**
 * The camera filter of the frame: `WaterBlock::renderObject` stores `mSubmergedType = mLiquidType` for each block the eye is
 * submerged in (`waterBlock.cc:668-671`), so the block drawn last wins, and `GameRenderFilters` reads that one
 * (`game.cc:803-840`). The blocks are visited in the order given (the mission's file order, `HYPOTHESIS`: the original
 * visits them in scene-container order, which only matters where blocks of different liquids overlap, and none do).
 */
export const frameFilter = (
  blocks: readonly {
    readonly filter: SubmergedFilter;
    readonly isEyeSubmerged: () => boolean;
  }[]
): SubmergedFilter => {
  let filter: SubmergedFilter = 'none';

  // eslint-disable-next-line @typescript-eslint/prefer-for-of -- a `for of` makes an iterator per call on the frame path (T-330)
  for (let index = 0; index < blocks.length; index += 1) {
    const block = blocks[index];

    if (block?.isEyeSubmerged() === true) filter = block.filter;
  }

  return filter;
};

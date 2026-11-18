// The light a dynamic shape (a player and the image it mounts) is drawn with (T-107).
//
// Read from the running original (`work/t-107/run/capture.json`, T-107 attempt 1): the draw of `Bot01Shape` and its
// `SingleCannon` installs one light (`bin:0x5cc7f8..0x5cc82b`, the `glLightfv` calls of the light-install routine at
// `bin:0x5cc680`) in the sun's direction whose diffuse is 0.8 and whose ambient is 0.2 of the ground's lightmap colour
// under the object, and `GL_LIGHT_MODEL_AMBIENT` is zero (`bin:0x5ccdc5`, read as (0, 0, 0, 1)). That ground colour is the
// stock `SceneObject::getLightingAmbientColor` (`vendor/tge14/$HWNDPARENT/engine/sim/sceneObject.cc:1888-2160`): the
// lumel of the terrain lightmap under the object's centre, `U8(v5 * 255 / 31)` per channel.

/** The share of the ground colour the shape's light gives as diffuse (read: diffuse = 0.8 X in three launches). */
export const SHAPE_LIGHT_DIFFUSE_SHARE = 0.8;

/** The share of the ground colour the shape's light gives as ambient (read: ambient = diffuse / 4 = 0.2 X). */
export const SHAPE_LIGHT_AMBIENT_SHARE = 0.2;

/**
 * `GL_RGB_SCALE` of texture unit 0's combiner at every shape draw. Read from the running original (T-107 attempt 2,
 * `work/t-107/a2/capture.json`, 16 dumps at `bin:0x63a722`, the `glDrawElements` of the mesh renderer, bot, cannon and two
 * other shapes, frames 0 and 1): unit 0 is `GL_COMBINE` with `GL_COMBINE_RGB` = `GL_MODULATE`, `GL_SOURCE0_RGB` =
 * `GL_TEXTURE`, `GL_SOURCE1_RGB` = `GL_PREVIOUS` (the lit vertex colour), both `GL_SRC_COLOR`, `GL_RGB_SCALE` 2.0,
 * `GL_ALPHA_SCALE` 1.0; the texture is `GL_RGB8`; `GL_COLOR_MATERIAL` is off, the material ambient and diffuse are (1, 1, 1)
 * and the current colour is white. The scale is written by `bin:0x65c570` (glTexEnvf `GL_RGB_SCALE` at `bin:0x65c602`, value
 * `[bin:0x71c7cc]` = 2.0), which `bin:0x633b10` (Synapse's texture-environment setup, run once per shape instance) calls at
 * `bin:0x6347d1` after setting `GL_MODULATE`, with unit 0 active. So a shape pixel is `clamp(2 * texel * lit colour)`, the lit
 * colour itself clamped per vertex.
 */
export const SHAPE_TEXENV_RGB_SCALE = 2;

/** The lumels per side of the terrain lightmap (`TerrainBlock::LightmapSize`). */
export const LIGHTMAP_SIZE = 512;

/** One lumel of the lightmap as the engine reads it: `U8(F32(v5) * (255 / 31))`, as a channel in `[0, 1]`. */
export const lumelChannel = (v5: number) => Math.trunc(v5 * (255 / 31)) / 255;

/** The terrain lightmap as 5-bit channels, three per lumel, row-major in Torque's `y`. */
export type GroundLightmap = {
  /** The terrain block's origin in Torque space (x, y). */
  readonly origin: readonly [number, number];
  /** `TerrainBlock::squareSize`. */
  readonly squareSize: number;
  /** `LIGHTMAP_SIZE * LIGHTMAP_SIZE * 3` values `v5`, red first. */
  readonly v5: Uint8Array;
};

/**
 * The ground colour at a Torque-space point, written into `out` (no allocation): the lumel of the lightmap at
 * `floor((p - origin) / lmapSize)` wrapped to the map, with `lmapSize = squareSize * 256 / 512` (`sceneObject.cc:2108-2121`).
 */
export const groundColorInto = (
  map: GroundLightmap,
  x: number,
  y: number,
  out: { b: number; g: number; r: number }
) => {
  const lumelSize = (map.squareSize * 256) / LIGHTMAP_SIZE;
  const mask = LIGHTMAP_SIZE - 1;
  const px = Math.floor((x - map.origin[0]) / lumelSize) & mask;
  const py = Math.floor((y - map.origin[1]) / lumelSize) & mask;
  const at = (py * LIGHTMAP_SIZE + px) * 3;

  out.r = lumelChannel(map.v5[at] ?? 0);
  out.g = lumelChannel(map.v5[at + 1] ?? 0);
  out.b = lumelChannel(map.v5[at + 2] ?? 0);

  return out;
};

/**
 * {@link groundColorInto} at a scene-space position (`(x, y, z)` of the scene is Torque `(x, z, -y)`), read from the
 * object, so the per-frame lighting callback passes no double to a call (T-360 allocation investigation, P2).
 */
export const groundColorAtSceneInto = (
  map: GroundLightmap,
  position: { readonly x: number; readonly z: number },
  out: { b: number; g: number; r: number }
) => {
  const lumelSize = (map.squareSize * 256) / LIGHTMAP_SIZE;
  const mask = LIGHTMAP_SIZE - 1;
  const px = Math.floor((position.x - map.origin[0]) / lumelSize) & mask;
  const py = Math.floor((-position.z - map.origin[1]) / lumelSize) & mask;
  const at = (py * LIGHTMAP_SIZE + px) * 3;

  out.r = lumelChannel(map.v5[at] ?? 0);
  out.g = lumelChannel(map.v5[at + 1] ?? 0);
  out.b = lumelChannel(map.v5[at + 2] ?? 0);

  return out;
};

const scratchGround = { b: 0, g: 0, r: 0 };

/** The ground colour at a Torque-space point as a tuple (see {@link groundColorInto}). */
export const groundColorAt = (
  map: GroundLightmap,
  x: number,
  y: number
): readonly [number, number, number] => {
  const { b, g, r } = groundColorInto(map, x, y, scratchGround);

  return [r, g, b];
};

/** The fixed-function light of one channel for a surface whose normal makes `cosine` with the sun, before clamping. */
export const shapeLightChannel = (ground: number, cosine: number) =>
  Math.min(
    1,
    Math.max(
      0,
      ground *
        (SHAPE_LIGHT_AMBIENT_SHARE +
          SHAPE_LIGHT_DIFFUSE_SHARE * Math.max(cosine, 0))
    )
  );

/**
 * `cRayLength`: the ray of `getLightingAmbientColor` runs from the object's world-box centre this far straight down
 * (`bin:0x5fef40`: the end point is `centre.z - [bin:0x72b6a0]`, 100.0; stock `sceneObject.cc:1888`).
 */
export const AMBIENT_RAY_DOWN = 100;

/**
 * The colour channel `getLightingAmbientColor` returns when the ray meets no interior or terrain (T-284). Stock returns
 * false there and `installLights` keeps the sun's vector lights (`sceneObject.cc:2146-2189`); Botzin's `bin:0x5fef40` returns
 * 1 in every case: with no hit (`this+0x54` clear) it returns the stored last colour `this+0x80..0x8c`, which the
 * constructor leaves at the value `bin:0x5fd9c0` stores (`[bin:0x71c89c]`, 0.5) and `bin:0x65bbb0` (slot 51, ShapeBase
 * family and `Actor`: the same vtable thunk `bin:0x402b80` at `bin:0x721150`) installs `0.8 X` diffuse, `0.2 X` ambient.
 */
export const NO_GROUND_AMBIENT = 0.5;

/**
 * Whether the downward ray from a world-box centre at height `centreZ` meets a terrain whose surface there is
 * `terrainZ`: the segment runs from `centreZ` to `centreZ - AMBIENT_RAY_DOWN`.
 */
export const terrainInReach = (centreZ: number, terrainZ: number) =>
  terrainZ <= centreZ && terrainZ >= centreZ - AMBIENT_RAY_DOWN;

// The light a mission `TSStatic` is drawn with (T-301).
//
// `TSStatic`'s vtable is `bin:0x72b514` (the constructor `bin:0x4e2060` stores it after the `SceneObject` constructor thunk
// `bin:0x4047aa`; `getClassRep` `bin:0x4e0100` returns the `TSStatic` rep `bin:0x8fcc70`, name at `bin:0x72b688`). Its slot 51
// is the thunk `bin:0x40277f` -> `bin:0x65eb70`, not the `bin:0x65bbb0` the ShapeBase family and `Actor` share, and its slot
// `+0xd4` is the same `getLightingAmbientColor` `bin:0x5fef40`. The fields it reads are the Synapse lighting fields
// `initPersistFields` registers at `bin:0x65e680..0x65e72e`: `receiveSunLight` (`this+0x2a8`), `receiveLMLighting`
// (`this+0x24c`, the byte `bin:0x5fef40` tests at `bin:0x5ffa8f` to give black when clear), `useAdaptiveSelfIllumination`
// (`+0x2a9`), `useCustomAmbientLighting` (`+0x2aa`), `customAmbientSelfIllumination` (`+0x2ab`), `customAmbientLighting`
// (`+0x2ac`, a colour).

/**
 * The share of X a `TSStatic`'s light gives as diffuse (`LightInfo::mColor`, `bin:0x904744`): `bin:0x65ec6b` loads the double
 * `bin:0x723008` = 0.3 and `bin:0x65ec7b..0x65ecb6` multiply the colour channels by it into `bin:0x904744..0x904750`.
 */
export const TS_STATIC_DIFFUSE_SHARE = 0.3;

/**
 * The share of X a `TSStatic`'s light gives as ambient (`LightInfo::mAmbient`, `bin:0x904754`): the double `bin:0x749568`
 * = 0.7 (`bin:0x65ecc2..0x65ed0f`). Note the split is the reverse of an `Actor`'s (0.8 diffuse, 0.2 ambient).
 */
export const TS_STATIC_AMBIENT_SHARE = 0.7;

/**
 * The direction the `TSStatic` light travels, in Torque world axes: `bin:0x65ec2f..0x65ec66` store `[bin:0x749574]` (0.57735)
 * twice and `[bin:0x72c7c4]` (-0.57735) into the light's `mDirection` (`bin:0x904738..0x904740`), a fixed vector, not the
 * mission sun's (deadcolony's `Sun` direction is (0.635, 0.635, -0.44)). The light type stored is 3 (`bin:0x65ec71`).
 */
export const TS_STATIC_LIGHT_DIRECTION: readonly [number, number, number] = [
  Math.fround(0.57735),
  Math.fround(0.57735),
  -Math.fround(0.57735)
];

/**
 * The sum of the colour's channels at or below which `bin:0x65eb70` installs no light (`bin:0x65ec1e`: `fcomp` against the
 * double `bin:0x721900` = 0.01, `bin:0x65ec29` jumps over the install).
 */
export const TS_STATIC_MIN_COLOUR_SUM = 0.01;

/**
 * Whether a `TSStatic` keeps the sun's lights instead of installing its own (`bin:0x65ebe6..0x65ec01`): the ambient ray's last
 * hit was terrain (`this+0x94` = 1; its value before a first hit is uninitialised, `HYPOTHESIS`: 0; stored by `bin:0x5ffa21` in the terrain branch only; the interior branches store 0), the
 * object takes sun light (`this+0x2a8`) and the colour is not the custom one (`useCustomAmbientLighting` set and
 * `customAmbientSelfIllumination` clear, `bin:0x65eb84..0x65eb9d`).
 */
export const tsStaticKeepsSun = (
  terrainHit: boolean,
  receiveSunLight: boolean,
  customAmbient: boolean
) => terrainHit && receiveSunLight && !customAmbient;

/** The fixed-function light of one channel of a `TSStatic` that installs its own light: `X * (0.7 + 0.3 max(N.L, 0))`. */
export const tsStaticLightChannel = (ground: number, cosine: number) =>
  Math.min(
    1,
    Math.max(
      0,
      ground *
        (TS_STATIC_AMBIENT_SHARE +
          TS_STATIC_DIFFUSE_SHARE * Math.max(cosine, 0))
    )
  );

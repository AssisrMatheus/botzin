// The terrain's near-camera detail pass (T-099). The original draws the terrain a second time with `detail1`
// tiled over the ground and blended into what is already in the framebuffer, faded out with distance and haze. The
// blend, fade distance and texture scale are the engine's (`bin:0x6255ac`, stock `terrRender.cc`); the port draws it as a
// factor on the baked terrain colour. Shell code: it shades pixels and decides no game rule (INV-STRUCTURE-005).
import {
  cameraPosition,
  cameraProjectionMatrix,
  float,
  floor,
  positionLocal,
  positionWorld,
  screenSize,
  sRGBTransferOETF,
  texture,
  varying,
  vec2,
  vec4
} from 'three/tsl';
import {
  LinearMipmapNearestFilter,
  type Node,
  RepeatWrapping,
  SRGBColorSpace,
  type Texture
} from 'three/webgpu';

import type { FogModel } from '../render-kit/stack/world-fog.ts';

import { applyPackColorSpace } from './ktx-textures.ts';

/**
 * Texture repeats across the block's 62 grid squares of the detail texture: the texture coordinate is `x * 62 / width`
 * (`bin:0x7473b0` holds the double 62.0; stock `terrRender.cc:1730`). A 256 pixel `detail1` repeats every 4.13 units.
 */
export const DETAIL_TEXTURE_SPAN = 62;

/** Where the fade ends relative to the pixel scale: `squareSize * worldToScreenScale / 64` (`bin:0x745e80` holds 2^-6). */
export const DETAIL_FADE_DIVISOR = 64;

/** The detail texture's repeats per world unit along one axis (`62 / size`). */
export const detailRepeatsPerUnit = (textureSize: number) =>
  DETAIL_TEXTURE_SPAN / textureSize;

/**
 * Pixels per world unit at distance 1 (`dglProjectRadius(1, 1)`, `dglMatrix.cc:121`): the viewport width over the frustum
 * width at distance 1. For a viewport of the given height and vertical FOV this is `height / (2 tan(fov / 2))`.
 */
export const worldToScreenScale = (
  viewportHeightPx: number,
  verticalFovRadians: number
) => viewportHeightPx / (2 * Math.tan(verticalFovRadians / 2));

/**
 * The distance at which the detail has faded to nothing: `squareSize * worldToScreenScale / 64 - (squareSize >> 1)`
 * (`bin:0x625948-0x625989`, `terrRender.cc:1913`). It is 60 for a square size of 8 on a 1024 pixel wide viewport with a
 * horizontal FOV of 90 degrees, and shrinks with the window.
 */
export const detailFadeDistance = (squareSize: number, worldToScreen: number) =>
  (squareSize * worldToScreen) / DETAIL_FADE_DIVISOR -
  Math.floor(squareSize / 2);

/**
 * The per-vertex weight `c`: `(1 - haze) * clamp((fade - distance) / fade, 0, 1)` stored as one byte,
 * `U8(x * 255 + 0.5)` (`terrRender.cc:2025-2035`; `bin:0x6263f4-0x626408`).
 */
export const detailWeight = (distance: number, fade: number, haze: number) => {
  const falloff = Math.min(1, Math.max(0, (fade - distance) / fade));

  return Math.floor((1 - haze) * falloff * 255 + 0.5) / 255;
};

/**
 * Encoded framebuffer blend: interpolate the texel with 0.5 by vertex alpha, then blend with
 * GL_DST_COLOR and GL_SRC_COLOR (`bin:0x65c880`, `bin:0x71c89c`, `bin:0x65c96a`).
 * The framebuffer clamps the final colour, not the interpolated source.
 */
export const detailBlend = (dst: number, texel: number, weight: number) =>
  Math.min(1, Math.max(0, dst * (2 * texel * weight + 1 - weight)));

/** What the detail pass needs from the match: the loaded `detail1` and the terrain's grid spacing. */
export type TerrainDetailInput = {
  readonly fog: FogModel;
  /** The mesh is the original's level-of-detail triangulation (T-112): evaluate the weight per vertex, as it does. */
  readonly perVertex?: boolean;
  readonly squareSize: number;
  readonly texture: Texture;
};

/** The size of a loaded texture's base level. */
const sizeOf = (map: Texture) => {
  const { height, width } = map.image as { height?: unknown; width?: unknown };

  if (typeof width !== 'number' || typeof height !== 'number') {
    throw new TypeError('the detail texture has no size');
  }

  return { height, width };
};

/**
 * The detail pass as a colour factor in the encoded domain, to multiply into the terrain colour after the lightmap.
 * The weight is computed per fragment (over the full-resolution grid) or, with `perVertex`, per vertex of the
 * level-of-detail mesh, from the Euclidean distance to the camera (`terrRender.cc:2026`) and the fade
 * distance of the current projection and viewport. The original computes it per vertex of its level-of-detail
 * triangles and interpolates; per vertex over the port's full-resolution grid darkened the nearest ground too little
 * (`work/t-099/port-2.png`, 1.2x too bright against 0.85-1.09x per fragment), so the port evaluates it per pixel.
 */
export const terrainDetailFactor = ({
  fog,
  perVertex = false,
  squareSize,
  texture: map
}: TerrainDetailInput): Node<'vec3'> => {
  applyPackColorSpace(map, SRGBColorSpace);
  // The reference prefs disable trilinear filtering; the detail handle uses GL_LINEAR_MIPMAP_NEAREST (bin:0x469c85).
  map.minFilter = LinearMipmapNearestFilter;
  map.wrapS = RepeatWrapping;
  map.wrapT = RepeatWrapping;
  map.needsUpdate = true;
  const { height, width } = sizeOf(map);
  const distance = positionWorld.sub(cameraPosition).length();
  // P column 1, y: P[1][1] is 1 / tan(fov / 2), so this is `height / (2 tan(fov / 2))`.
  const scale = cameraProjectionMatrix
    .mul(vec4(0, 1, 0, 0))
    .y.mul(screenSize.y)
    .mul(0.5);
  const fade = scale
    .mul(squareSize / DETAIL_FADE_DIVISOR)
    .sub(Math.floor(squareSize / 2))
    .max(1e-3);
  const falloff = fade.sub(distance).div(fade).clamp(0, 1);
  // The weight is the vertex alpha of the original's level-of-detail triangles (`bin:0x6263f8-0x62646c`, over every vertex
  // of the frame's transformed vertex list): the mesh's vertices are those triangles' (T-112, `lod.rs`), so evaluating
  // it in the vertex stage and letting the rasteriser interpolate it is what GL does.
  const exact = floor(
    float(1)
      .sub(fog.hazeAndFog(distance, positionWorld.y.sub(cameraPosition.y)))
      .mul(falloff)
      .mul(255)
      .add(0.5)
  ).div(255);
  const weight = perVertex ? varying(exact, 'terrainDetailWeight') : exact;
  // Object space is the terrain block's own, so the pattern is anchored to the block like the original's. The stock
  // texgen is s = x * 62 / width, t = y * 62 / height (`terrRender.cc:1730-1735`) with row 0 of the image at t = 0; a
  // KTX2 sampled without a flip has row 0 at v = 0, so no flip is applied (T-102 attempt 2: with the flip the port's
  // pattern was mirrored in v, `work/t-102/phase.py`).
  const coords = vec2(
    positionLocal.x.mul(detailRepeatsPerUnit(width)),
    positionLocal.z.negate().mul(detailRepeatsPerUnit(height))
  );
  const texel = sRGBTransferOETF(texture(map, coords).rgb) as Node<'vec3'>;

  // The encoded framebuffer clamps after multiplying by the base colour, not here.
  // The output target supplies the final clamp for the default no-tone-mapping, no-fog detail view.
  return texel
    .mul(weight)
    .add(float(0.5).mul(float(1).sub(weight)))
    .mul(2);
};

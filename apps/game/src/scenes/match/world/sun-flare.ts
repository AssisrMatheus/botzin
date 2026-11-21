import type { FlareFrame } from '@botzin/movie/movie-wasm';

// The sun's lens flare as a camera-facing quad (T-110), after the stock `fxSunLight::renderObject`
// (`vendor/tge14/$HWNDPARENT/engine/game/fx/fxSunLight.cc:1709`; Botzin's own is `bin:0x5004e0`, the same flow). What the
// flare is each frame (the direction of the sun, its colour, brightness and size) is Rust (`packages/movie`, `flare.rs`);
// this places and draws it:
//
// * the sun sits `visibleDistance * 0.999` from the eye in the rule's direction (`AnimateSun`, `fxSunLight.cc:1403`);
// * the billboard's half-size is `(distance / pixelScale) / 2 * size` world units, `pixelScale` being the drawing width
//   over 640 (`fxSunLight.cc:1828`, `dglMatrix.cc:120`), so a size 1 flare is as wide in pixels as a 640-wide frame's
//   `160 / tan(horizontal fov / 2)`. The width is the real drawing width, as in the original (`bin:0x463ee0` stores
//   `viewport width / 640.0`, `0x7205a0`): the original's 800 wide render (`prefs.cs`) draws the flare 1.28 times the
//   share of the frame a 1024 wide one does (T-289: the cone radius 679 against 533 px measured on `deadcolony`
//   `bda-spawn`; compare a 1024 wide port frame with an original frame only after rendering the port at 800 wide);
// * a blend of `GL_SRC_ALPHA, GL_ONE` (additive) on the encoded bytes (T-217), the texture modulated by the colour, no depth write, the depth test on
//   for the remote sun (`fxSunLight.cc:1771-1795`), and no fog (the stock function sets none);
// * the frame's alpha is left as it is (T-199). The original's back buffer is shown opaque, so its blend's alpha term
//   never reaches the screen; this canvas is composited premultiplied (`WebGPUBackend.js:354`), and three's
//   `AdditiveBlending` adds `1 * 1` to the destination alpha (`WebGPUPipelineUtils.js`, `_getBlending`). Where the sky's
//   fog bans leave the frame's alpha below 1, that sum made the quad's rectangle opaque inside a haze the page still
//   showed through: a lighter box on a low sun;
// * the texture's colour is multiplied by the flare colour and added to the framebuffer's encoded bytes, clamped at 255
//   (T-217): the material reads the frame, adds in the encoded domain and writes the decoded result, as the wall (T-207)
//   and the decals (T-209) do. Rule and fixture: `sun-flare-blend.ts`;
//
// The stock class draws two flares per frame. The remote one (this) always draws, depth tested, so the terrain and
// statics hide it. The local one (sort type 5: depth test off, `bin:0x5004e0`) draws only while the control object is first person or
// `FlareTP` is set (`fxSunLight + 0x291`, read by `TestLOS` `bin:0x5001a0`, stock `fxSunLight.cc:1927`) and the eye has line of sight to the
// sun. Its quad is the remote one's (same sun position, colour, rotation and size, the `LocalFlareBitmap`) with the radius times the fade
// `mLocalFlareScale` (`fxSunLight + 0x26c`, `+= elapsed / FadeTime` while in sight, `bin:0x5004e0`), blended the same way, so it adds the
// flare a second time. The port has no first-person camera: the local flare draws only for a mission with `FlareTP 1` (deadcolony, T-289;
// every other mission sets 0 and the local flare's fade stays 0).
import {
  cameraWorldMatrix,
  cos,
  float,
  mix,
  positionGeometry,
  sin,
  sRGBTransferEOTF,
  sRGBTransferOETF,
  texture,
  uniform,
  uv,
  vec2,
  vec4,
  viewportSharedTexture
} from 'three/tsl';
import {
  BufferAttribute,
  BufferGeometry,
  DoubleSide,
  Mesh,
  MeshBasicNodeMaterial,
  NoBlending,
  NoColorSpace,
  type Node,
  type PerspectiveCamera,
  type Texture,
  Vector3
} from 'three/webgpu';

import { SHADOWLESS } from '../../../render-kit/stack/scene-lighting.ts';
import { flareBlendMode } from './sun-flare-blend.ts';
import { sunFlareParams } from './sun-flare-params.ts';
import {
  SUN_FLARE_DISTANCE_FACTOR,
  SUN_FLARE_REFERENCE_WIDTH
} from './world-effects.ts';

/** The Rust flare as the renderer uses it. */
export type FlareRule = {
  readonly dispose: () => void;
  readonly frame: (
    dt: number,
    lightDirection: readonly [number, number, number],
    lineOfSight: boolean
  ) => FlareFrame;
  /** {@link FlareRule.frame} with `dt` in `cell[0]`, for a rule that has the typed-cell form (T-329). */
  readonly frameFrom?: (
    cell: Float64Array,
    lightDirection: readonly [number, number, number],
    lineOfSight: boolean
  ) => FlareFrame;
  readonly reset: () => void;
};

/** What a frame is drawn with. */
export type FlareView = {
  readonly camera: PerspectiveCamera;
  /** The drawing buffer's width in pixels (the original's viewport width). */
  readonly drawingWidth: number;
  /**
   * Whether the segment from `from` to `to` (Torque axes) is clear of terrain and statics (`TestLOS`, `bin:0x5001a0`); absent
   * where the match has no collision world, which counts as blocked.
   */
  readonly lineOfSight?: (
    from: [number, number, number],
    to: [number, number, number]
  ) => boolean;
};

/** The sun flare's half-size in world units at `distance` (`fxSunLight.cc:1828`, `:1831`). */
export const flareHalfSize = (
  distance: number,
  drawingWidth: number,
  size: number
) => (distance / (drawingWidth / SUN_FLARE_REFERENCE_WIDTH) / 2) * size;

/** {@link flareHalfSize} written to `out[at]`, so a frame passes and returns no boxed number (T-329). The same expression. */
const flareHalfSizeInto = (
  out: Float64Array,
  at: number,
  distance: number,
  drawingWidth: number,
  size: number
) => {
  out[at] = (distance / (drawingWidth / SUN_FLARE_REFERENCE_WIDTH) / 2) * size;
};

/**
 * A `Vector3` whose components live in a `Float64Array`, for the uniforms the flare rewrites every frame. A plain vector keeps
 * each component in an object field, and the browser boxes a double stored there (T-329); a typed array does not. The GPU
 * reads `x`, `y` and `z` as 32-bit floats anyway, so what is uploaded is the same number. Made with `backedVector3`.
 */
type BackedVector3 = Vector3 & { cells: Float64Array };

/** The accessor of one component of {@link BackedVector3}. */
const component = (index: number): PropertyDescriptor => ({
  configurable: true,
  /** Reads the component from the cells. */
  get(this: BackedVector3) {
    return this.cells[index] ?? 0;
  },
  /** Writes the component to the cells, making them on the first write (the vector's constructor sets a component before any field exists). */
  set(this: BackedVector3, value: number) {
    const own = this as { cells?: Float64Array };

    own.cells ??= new Float64Array(3);
    own.cells[index] = value;
  }
});

/** The class behind {@link backedVector3}: `Vector3`'s own methods over accessors that read and write the cells. */
class BackedVector3Class extends Vector3 {}

Object.defineProperties(BackedVector3Class.prototype, {
  x: component(0),
  y: component(1),
  z: component(2)
});

/** A vector over a `Float64Array` of its own, starting at `(x, y, z)`. */
const backedVector3 = (x = 0, y = 0, z = 0) =>
  new BackedVector3Class(x, y, z) as BackedVector3;

/**
 * Builds the flare quad. `lightDirection` is the sun light's direction in Torque axes (the way light travels) and
 * `visibleDistance` the mission's. The returned `update` runs the rule and places the quad; `dispose` frees the GPU
 * resources and the Rust flare. The quad faces the camera (`ModelView` keeps only the translation, `fxSunLight.cc:1762`)
 * and turns by the animation's rotation about the view axis (`glRotatef(angle, 0, 1, 0)`, `:1904`; the sense is a
 * `HYPOTHESIS`, the mission's rotation is 0).
 */
export const createSunFlare = ({
  blendMode = 0,
  flareThirdPerson = false,
  lightDirection,
  map,
  rule,
  visibleDistance
}: {
  /** The mission's `BlendMode` (`fxSunLight + 0x2b0`): 0 `SRC_ALPHA, ONE`, 1 `SRC_ALPHA, ONE_MINUS_SRC_ALPHA`, 2 `ONE, ONE`. */
  readonly blendMode?: number;
  /** The mission's `FlareTP` (`fxSunLight + 0x291`): the local flare also draws in third person. */
  readonly flareThirdPerson?: boolean;
  readonly lightDirection: readonly [number, number, number];
  readonly map: Texture;
  readonly rule: FlareRule;
  readonly visibleDistance: number;
}) => {
  // The texture holds encoded bytes that are multiplied, then blended, as bytes in the original.
  map.colorSpace = NoColorSpace;
  map.flipY = false;

  const geometry = new BufferGeometry();

  // Corners `(+-1, +-1)`; texture `(0, 0)` at the upper left (`fxSunLight.cc:1904-1912`: `(-r, 0, r)` is `(0, 0)`), with
  // the image's top row at `v = 0` (the texture is not flipped).
  geometry.setAttribute(
    'position',
    new BufferAttribute(
      new Float32Array([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0]),
      3
    )
  );
  geometry.setAttribute(
    'uv',
    new BufferAttribute(new Float32Array([0, 1, 1, 1, 1, 0, 0, 0]), 2)
  );
  geometry.setIndex([0, 1, 2, 0, 2, 3]);

  const colourVector = backedVector3(1, 1, 1);
  const centreVector = backedVector3();
  const colour = uniform(colourVector);
  const centre = uniform(centreVector);
  /** The remote half-size, the local one and the angle: one vector, `x`, `y` and `z`, written through its cells. */
  const sizeVector = backedVector3();
  const sizes = uniform(sizeVector);
  const half = sizes.x;
  const localHalf = sizes.y;
  const angle = sizes.z;
  const encodedBlend = uniform(1);
  const sample = texture(map, uv());
  // The camera's right and up axes in the world: its world matrix applied to (1, 0, 0) and (0, 1, 0).
  const right = cameraWorldMatrix.mul(vec4(1, 0, 0, 0)).xyz;
  const up = cameraWorldMatrix.mul(vec4(0, 1, 0, 0)).xyz;
  const corner = positionGeometry.xy;
  const turned = vec2(
    cos(angle).mul(corner.x).sub(sin(angle).mul(corner.y)),
    sin(angle).mul(corner.x).add(cos(angle).mul(corner.y))
  );

  /**
   * One flare quad's material: the remote flare is depth tested, the local one is not (`bin:0x5004e0`: the depth test is
   * disabled for sort type 5). Both add in the encoded domain and read the frame as drawn so far, so the local quad adds
   * over the remote one.
   */
  const makeMaterial = (halfSize: Node<'float'>, depthTest: boolean) => {
    const material = new MeshBasicNodeMaterial();

    material.positionNode = centre
      .add(right.mul(turned.x.mul(halfSize)))
      .add(up.mul(turned.y.mul(halfSize)));
    // The original blends `GL_SRC_ALPHA, GL_ONE` into an 8-bit framebuffer of sRGB-encoded bytes (T-217, `bin:0x5004e0`),
    // so the flare adds `texel * colour` to the encoded bytes and clamps at 255. A fixed-function add in this linear target
    // sums light instead, which leaves a mid-tone sky far darker than the byte sum (iceland's pink sky next to the low sun
    // reaches white in the original). Like the wall (T-207) and the decals (T-209), the material reads the frame drawn so far,
    // adds in the encoded domain and writes the decoded result with blending off. The alpha is the frame's (T-199: the
    // original's back buffer has no alpha, so the flare adds nothing to it).
    const frame = viewportSharedTexture();
    const backdrop = frame.rgb;
    const source = sample.rgb.mul(colour);
    // T-231: the blend function's factors per mode (`bin:0x500660`): mode 0 adds `src * alpha`, mode 1 mixes `dst * (1 - alpha) +
    // src * alpha`, mode 2 adds `src` (`GL_ONE, GL_ONE`), all clamped at 255.
    const mode = flareBlendMode(blendMode);
    const sourceFactor = mode === 2 ? float(1) : sample.a;
    const destinationFactor = mode === 1 ? float(1).sub(sample.a) : float(1);
    const encoded = sRGBTransferEOTF(
      (sRGBTransferOETF(backdrop) as Node<'vec3'>)
        .mul(destinationFactor)
        .add(source.mul(sourceFactor))
        .min(1)
    ) as Node<'vec3'>;
    const linear = backdrop
      .mul(destinationFactor)
      .add((sRGBTransferEOTF(source) as Node<'vec3'>).mul(sourceFactor));
    material.colorNode = vec4(mix(linear, encoded, encodedBlend), frame.a);
    material.transparent = true;
    material.blending = NoBlending;
    material.side = DoubleSide;
    material.depthWrite = false;
    material.depthTest = depthTest;
    // T-165: one flat quad, drawn once whichever way it faces: one draw instead of three's two-pass default, same pixels.
    material.forceSinglePass = true;
    material.fog = false;
    material.toneMapped = false;

    return material;
  };
  const material = makeMaterial(half, true);

  const mesh = new Mesh(geometry, material);

  mesh.name = 'sunFlare';
  // The positions are computed on the GPU from the centre uniform.
  mesh.frustumCulled = false;
  mesh.visible = false;
  // A screen effect over the frame: never in a shadow pass (`SHADOWLESS`, T-450 fix wave).
  mesh.userData = { class: 'fxSunLight', [SHADOWLESS]: true };

  // The local flare (`FlareTP` only): the same quad with its own radius and no depth test, drawn after the remote one
  // (`prepRenderImage` inserts the remote sort type 6 and the local 5, both translucent, in the same position).
  const localMaterial = flareThirdPerson
    ? makeMaterial(localHalf, false)
    : undefined;
  const localMesh =
    localMaterial === undefined ? undefined : new Mesh(geometry, localMaterial);

  if (localMesh !== undefined) {
    localMesh.name = 'sunFlareLocal';
    localMesh.frustumCulled = false;
    localMesh.visible = false;
    localMesh.renderOrder = mesh.renderOrder + 1;
    localMesh.userData = { class: 'fxSunLight', [SHADOWLESS]: true };
  }

  /** The ray's ends in Torque axes, reused every frame. */
  const rayFrom: [number, number, number] = [0, 0, 0];
  const rayTo: [number, number, number] = [0, 0, 0];

  /** The frame last computed, for the debug seam. */
  let last: FlareFrame | undefined;
  /** Whether the next update starts the animation (the first draw, or after a rewind). */
  let started = false;
  /** The time of the last frame: a typed cell, because a `let` captured by the closure boxes each double it is given (T-329). */
  const previous = new Float64Array(1);
  /** The seconds of the frame, passed to the rule as a cell. */
  const dtCell = new Float64Array(1);
  /** The time `update` was given, as a cell for `updateFrom`. */
  const clockCell = new Float64Array(1);

  /**
   * Runs one frame at `seconds` on the flare's own clock (the time since playback began) and places the quad
   * `visibleDistance * 0.999` from the camera toward the sun. A time that went backward restarts the animation, then one
   * frame covers the whole elapsed time.
   */
  const updateFrom = (cell: Float64Array, view: FlareView) => {
    const seconds = cell[0] ?? 0;

    if (!started || seconds < (previous[0] ?? 0)) {
      rule.reset();
      previous[0] = 0;
      started = true;
    }

    // `TestLOS` (`bin:0x5001a0`) casts from the control camera's eye to the sun's position of the frame before (the quad is
    // placed after the rule runs, one frame apart at most); it passes in third person only when `FlareTP` is set.
    let lineOfSight = false;

    if (
      flareThirdPerson &&
      view.lineOfSight !== undefined &&
      last !== undefined
    ) {
      const { position } = view.camera;
      const reach = visibleDistance * SUN_FLARE_DISTANCE_FACTOR;

      // The scene's `(x, y, z)` is Torque's `(x, -z, y)`; the direction is Torque's.
      rayFrom[0] = position.x;
      rayFrom[1] = -position.z;
      rayFrom[2] = position.y;
      rayTo[0] = rayFrom[0] + last.direction[0] * reach;
      rayTo[1] = rayFrom[1] + last.direction[1] * reach;
      rayTo[2] = rayFrom[2] + last.direction[2] * reach;
      lineOfSight = view.lineOfSight(rayFrom, rayTo);
    }

    dtCell[0] = (cell[0] ?? 0) - (previous[0] ?? 0);

    const frame =
      rule.frameFrom === undefined
        ? rule.frame(dtCell[0], lightDirection, lineOfSight)
        : rule.frameFrom(dtCell, lightDirection, lineOfSight);

    previous[0] = cell[0] ?? 0;
    last = frame;

    const distance = visibleDistance * SUN_FLARE_DISTANCE_FACTOR;

    // The centre: the camera's position plus the sun's direction (Torque `(x, y, z)` is the scene's `(x, z, -y)`) times the
    // distance, written to the cells (`Vector3.copy` then `addScaledVector`, which read each component through an accessor).
    const eye = view.camera.position;
    const centreCells = centreVector.cells;

    centreCells[0] = eye.x + frame.direction[0] * distance;
    centreCells[1] = eye.y + frame.direction[2] * distance;
    centreCells[2] = eye.z + -frame.direction[1] * distance;
    const cells = sizeVector.cells;

    flareHalfSizeInto(cells, 0, distance, view.drawingWidth, frame.size);

    const halfSize = cells[0] ?? 0;

    cells[2] = (frame.rotationDegrees * Math.PI) / 180;
    const colourCells = colourVector.cells;

    colourCells[0] = frame.colour[0];
    colourCells[1] = frame.colour[1];
    colourCells[2] = frame.colour[2];
    // A flare of no size draws nothing (`BBRadius > 0`, `fxSunLight.cc:1898`).
    encodedBlend.value = sunFlareParams.encodedBlend ? 1 : 0;
    mesh.visible = halfSize > 0;

    if (localMesh !== undefined) {
      // `BBRadius *= mLocalFlareScale` (`bin:0x5004e0`); a flare of no size draws nothing.
      const local = halfSize * frame.localScale;

      cells[1] = local;
      localMesh.visible = local > 0;
    }
  };

  /**
   * Shows the quad while `on` whatever the animation says, so the first draw with it builds its pipeline in the warm-up
   * and not when the flare first has a size, seconds into the match (T-158). The next `update` decides again.
   */
  const prime = (on: boolean) => {
    mesh.visible = on || (sizeVector.cells[0] ?? 0) > 0;

    if (localMesh !== undefined) {
      localMesh.visible = on || (sizeVector.cells[1] ?? 0) > 0;
    }
  };

  /** What the flare drew last, for the debug seam and tests: the quad's centre and half-size in scene axes. */
  const describe = () => ({
    class: 'fxSunLight',
    colour: last === undefined ? null : [...last.colour],
    direction: last === undefined ? null : [...last.direction],
    halfSize: sizeVector.cells[0] ?? 0,
    localHalfSize: sizeVector.cells[1] ?? 0,
    localScale: last?.localScale ?? 0,
    position: centre.value.toArray(),
    size: last?.size ?? 0,
    visible: mesh.visible
  });

  /** Frees the quad's geometry and material and the Rust flare; the texture belongs to the loader. */
  const dispose = () => {
    geometry.dispose();
    material.dispose();
    localMaterial?.dispose();
    rule.dispose();
  };

  /** {@link updateFrom} with the time as a number. */
  const update = (seconds: number, view: FlareView) => {
    clockCell[0] = seconds;
    updateFrom(clockCell, view);
  };

  return { describe, dispose, localMesh, mesh, prime, update, updateFrom };
};

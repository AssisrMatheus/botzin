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

/** Torque `(x, y, z)` is the scene's `(x, z, -y)`. */
const toScene = (
  [x, y, z]: readonly [number, number, number],
  target: Vector3
) => target.set(x, z, -y);

/** The scratch vector of the frame (no allocation per frame). */
const scratch = new Vector3();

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

  const colour = uniform(new Vector3(1, 1, 1));
  const centre = uniform(new Vector3());
  const half = uniform(0);
  const localHalf = uniform(0);
  const angle = uniform(0);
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
  const makeMaterial = (halfSize: typeof half, depthTest: boolean) => {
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
  mesh.userData = { class: 'fxSunLight' };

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
    localMesh.userData = { class: 'fxSunLight' };
  }

  /** The ray's ends in Torque axes, reused every frame. */
  const rayFrom: [number, number, number] = [0, 0, 0];
  const rayTo: [number, number, number] = [0, 0, 0];

  /** The frame last computed, for the debug seam. */
  let last: FlareFrame | undefined;
  /** Whether the next update starts the animation (the first draw, or after a rewind). */
  let started = false;
  let previous = 0;

  /**
   * Runs one frame at `seconds` on the flare's own clock (the time since playback began) and places the quad
   * `visibleDistance * 0.999` from the camera toward the sun. A time that went backward restarts the animation, then one
   * frame covers the whole elapsed time.
   */
  const update = (seconds: number, view: FlareView) => {
    if (!started || seconds < previous) {
      rule.reset();
      previous = 0;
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

    const frame = rule.frame(seconds - previous, lightDirection, lineOfSight);

    previous = seconds;
    last = frame;

    const distance = visibleDistance * SUN_FLARE_DISTANCE_FACTOR;

    toScene(frame.direction, scratch);
    centre.value.copy(view.camera.position).addScaledVector(scratch, distance);
    half.value = flareHalfSize(distance, view.drawingWidth, frame.size);
    angle.value = (frame.rotationDegrees * Math.PI) / 180;
    colour.value.set(frame.colour[0], frame.colour[1], frame.colour[2]);
    // A flare of no size draws nothing (`BBRadius > 0`, `fxSunLight.cc:1898`).
    encodedBlend.value = sunFlareParams.encodedBlend ? 1 : 0;
    mesh.visible = half.value > 0;

    if (localMesh !== undefined) {
      // `BBRadius *= mLocalFlareScale` (`bin:0x5004e0`); a flare of no size draws nothing.
      localHalf.value = half.value * frame.localScale;
      localMesh.visible = localHalf.value > 0;
    }
  };

  /**
   * Shows the quad while `on` whatever the animation says, so the first draw with it builds its pipeline in the warm-up
   * and not when the flare first has a size, seconds into the match (T-158). The next `update` decides again.
   */
  const prime = (on: boolean) => {
    mesh.visible = on || half.value > 0;

    if (localMesh !== undefined) {
      localMesh.visible = on || localHalf.value > 0;
    }
  };

  /** What the flare drew last, for the debug seam and tests: the quad's centre and half-size in scene axes. */
  const describe = () => ({
    class: 'fxSunLight',
    colour: last === undefined ? null : [...last.colour],
    direction: last === undefined ? null : [...last.direction],
    halfSize: half.value,
    localHalfSize: localHalf.value,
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

  return { describe, dispose, localMesh, mesh, prime, update };
};

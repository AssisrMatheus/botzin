import type { FlareFrame } from '@botzin/movie/movie-wasm';

// The sun's lens flare as a camera-facing quad (T-110), after the stock `fxSunLight::renderObject`
// (`vendor/tge14/$HWNDPARENT/engine/game/fx/fxSunLight.cc:1709`; Botzin's own is `bin:0x5004e0`, the same flow). What the
// flare is each frame (the direction of the sun, its colour, brightness and size) is Rust (`packages/movie`, `flare.rs`);
// this places and draws it:
//
// * the sun sits `visibleDistance * 0.999` from the eye in the rule's direction (`AnimateSun`, `fxSunLight.cc:1403`);
// * the billboard's half-size is `(distance / pixelScale) / 2 * size` world units, `pixelScale` being the drawing width
//   over 640 (`fxSunLight.cc:1828`, `dglMatrix.cc:120`), so a size 1 flare is as wide in pixels as a 640-wide frame's
//   `160 / tan(horizontal fov / 2)`;
// * a blend of `GL_SRC_ALPHA, GL_ONE` (additive), the texture modulated by the colour, no depth write, the depth test on
//   for the remote sun (`fxSunLight.cc:1771-1795`), and no fog (the stock function sets none);
// * the frame's alpha is left as it is (T-199). The original's back buffer is shown opaque, so its blend's alpha term
//   never reaches the screen; this canvas is composited premultiplied (`WebGPUBackend.js:354`), and three's
//   `AdditiveBlending` adds `1 * 1` to the destination alpha (`WebGPUPipelineUtils.js`, `_getBlending`). Where the sky's
//   fog bans leave the frame's alpha below 1, that sum made the quad's rectangle opaque inside a haze the page still
//   showed through: a lighter box on a low sun;
// * the texture's colour is multiplied by the flare colour in the original's encoded values and then drawn as light, since
//   the original blends bytes: the product is `sRGB -> linear` converted at the output (`HYPOTHESIS` for how closely the
//   additive sum in this renderer's linear target matches the original's sum of encoded bytes).
//
// The stock class draws two flares per frame. The remote one (this) always draws, depth tested, so the terrain and
// statics hide it. The local one (no depth test) draws only while the control object is first person or `FlareTP` is set
// and has line of sight (`TestLOS`, `fxSunLight.cc:1927`, `bin:0x5001a0`); the mission sets `FlareTP 0` and the port has no
// first-person camera, so the local flare's fade stays 0 and it is not drawn.
import {
  cameraWorldMatrix,
  cos,
  positionGeometry,
  sin,
  sRGBTransferEOTF,
  texture,
  uniform,
  uv,
  vec2,
  vec4
} from 'three/tsl';
import {
  BufferAttribute,
  BufferGeometry,
  CustomBlending,
  DoubleSide,
  Mesh,
  MeshBasicNodeMaterial,
  NoColorSpace,
  type Node,
  OneFactor,
  type PerspectiveCamera,
  SrcAlphaFactor,
  type Texture,
  Vector3,
  ZeroFactor
} from 'three/webgpu';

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
  lightDirection,
  map,
  rule,
  visibleDistance
}: {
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
  const angle = uniform(0);
  const material = new MeshBasicNodeMaterial();
  const sample = texture(map, uv());
  // The camera's right and up axes in the world: its world matrix applied to (1, 0, 0) and (0, 1, 0).
  const right = cameraWorldMatrix.mul(vec4(1, 0, 0, 0)).xyz;
  const up = cameraWorldMatrix.mul(vec4(0, 1, 0, 0)).xyz;
  const corner = positionGeometry.xy;
  const turned = vec2(
    cos(angle).mul(corner.x).sub(sin(angle).mul(corner.y)),
    sin(angle).mul(corner.x).add(cos(angle).mul(corner.y))
  );

  material.positionNode = centre
    .add(right.mul(turned.x.mul(half)))
    .add(up.mul(turned.y.mul(half)));
  material.colorNode = vec4(
    sRGBTransferEOTF(sample.rgb.mul(colour)) as Node<'vec3'>,
    sample.a
  );
  material.transparent = true;
  // Colour: `GL_SRC_ALPHA, GL_ONE` (`fxSunLight.cc:1785`, blend mode 0). Alpha: the destination's, untouched (T-199).
  material.blending = CustomBlending;
  material.blendSrc = SrcAlphaFactor;
  material.blendDst = OneFactor;
  material.blendSrcAlpha = ZeroFactor;
  material.blendDstAlpha = OneFactor;
  material.depthWrite = false;
  material.depthTest = true;
  material.side = DoubleSide;
  // T-165: one flat quad, drawn once whichever way it faces: one draw instead of three's two-pass default, same pixels.
  material.forceSinglePass = true;
  material.fog = false;
  material.toneMapped = false;

  const mesh = new Mesh(geometry, material);

  mesh.name = 'sunFlare';
  // The positions are computed on the GPU from the centre uniform.
  mesh.frustumCulled = false;
  mesh.visible = false;
  mesh.userData = { class: 'fxSunLight' };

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

    const frame = rule.frame(seconds - previous, lightDirection, false);

    previous = seconds;
    last = frame;

    const distance = visibleDistance * SUN_FLARE_DISTANCE_FACTOR;

    toScene(frame.direction, scratch);
    centre.value.copy(view.camera.position).addScaledVector(scratch, distance);
    half.value = flareHalfSize(distance, view.drawingWidth, frame.size);
    angle.value = (frame.rotationDegrees * Math.PI) / 180;
    colour.value.set(frame.colour[0], frame.colour[1], frame.colour[2]);
    // A flare of no size draws nothing (`BBRadius > 0`, `fxSunLight.cc:1898`).
    mesh.visible = half.value > 0;
  };

  /**
   * Shows the quad while `on` whatever the animation says, so the first draw with it builds its pipeline in the warm-up
   * and not when the flare first has a size, seconds into the match (T-158). The next `update` decides again.
   */
  const prime = (on: boolean) => {
    mesh.visible = on || half.value > 0;
  };

  /** What the flare drew last, for the debug seam and tests: the quad's centre and half-size in scene axes. */
  const describe = () => ({
    class: 'fxSunLight',
    colour: last === undefined ? null : [...last.colour],
    direction: last === undefined ? null : [...last.direction],
    halfSize: half.value,
    localScale: last?.localScale ?? 0,
    position: centre.value.toArray(),
    size: last?.size ?? 0,
    visible: mesh.visible
  });

  /** Frees the quad's geometry and material and the Rust flare; the texture belongs to the loader. */
  const dispose = () => {
    geometry.dispose();
    material.dispose();
    rule.dispose();
  };

  return { describe, dispose, mesh, prime, update };
};

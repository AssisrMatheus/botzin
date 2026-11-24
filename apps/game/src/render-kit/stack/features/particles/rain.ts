// The Modern rain's screen-side parts (T-465, time-of-day-weather.md 4.2): the composite (Low, and Ultra's far layer)
// and the splashes (High, Ultra). The streaks are the map's own `Precipitation` rule at the level's drop count, which
// the scene builds (`RainHost`), so they move by the stock rule (`scenes/match/world/precipitation.ts`).
//
// - **Composite:** three camera-facing sheets at 6, 16 and 40 m, each a procedural field of falling streaks scrolled at
//   `HeavyRain`'s fall speed, drawn after the opaque scene with the depth test on, so the hardware depth test hides a
//   sheet behind the ground or a bot (the "depth-tested layers" of `tatarchuk-2006`). One fragment per pixel per sheet,
//   no buffers.
// - **Splashes:** a fixed pool of instanced quads, each living `HeavyRain.splashMS` (250 ms) and reborn at a hashed
//   screen point, placed on the surface the pre-pass depth gives there (in the 40 m box, facing up; the sky draws
//   none). A screen point's ground footprint grows with distance squared over the grazing cosine, so a slot is kept
//   with probability `( d / 40 )^2 / max( cos, 0.15 )` (capped at 1): the kept rings are spread evenly per square metre
//   of ground, not per pixel, and the near ground is not crowded. No state and no readback: the slot's cycle, screen
//   point and draw are hashes of its index and cycle number, so the same frames give the same splashes.
// Presentation only; nothing is allocated per frame.
// spec: docs/modern-rendering/time-of-day-weather.md#particles-and-weather-as-built-t-465
import {
  abs,
  bool,
  cameraProjectionMatrixInverse,
  cameraWorldMatrix,
  float,
  floor,
  fract,
  getViewPosition,
  hash,
  instanceIndex,
  int,
  ivec2,
  length,
  positionGeometry,
  select,
  smoothstep,
  step,
  uniform,
  uv,
  varying,
  vec2,
  vec3,
  vec4
} from 'three/tsl';
import {
  BufferAttribute,
  DoubleSide,
  InstancedBufferGeometry,
  Mesh,
  MeshBasicNodeMaterial,
  type Node,
  NormalBlending,
  type PerspectiveCamera,
  PlaneGeometry,
  type TextureNode,
  Vector3
} from 'three/webgpu';

import { markModernFog } from '../../world-fog-layers-node.ts';
import { RAIN_BOX } from './particle-params.ts';

/** The composite's sheets: distance in metres, streak columns across the sheet, rows down it, opacity share. */
const SHEETS = [
  { columns: 90, distance: 6, opacity: 1, rows: 3 },
  { columns: 180, distance: 16, opacity: 0.7, rows: 6 },
  { columns: 320, distance: 40, opacity: 0.45, rows: 12 }
] as const;

/** `HeavyRain.splashMS` (`environment.cs:1`), seconds. */
export const SPLASH_SECONDS = 0.25;

/** The shared inputs of the rain's parts. */
export type RainLook = {
  /** The rain's colour now (the lit, flash-lifted grey). */
  readonly colour: Node<'vec3'>;
  /** The opacity share (the `particles.rainOpacity` lever). */
  readonly opacity: Node<'float'>;
  /** The clock in seconds. */
  readonly seconds: Node<'float'>;
};

/** Builds the composite: three sheets that follow the camera; `follow` sizes and places them each frame. */
export const createRainComposite = (
  look: RainLook,
  fallSpeed: number,
  sheets: 'all' | 'far'
) => {
  const geometry = new PlaneGeometry(2, 2);
  const chosen = sheets === 'far' ? SHEETS.slice(2) : SHEETS;
  const meshes = chosen.map((sheet, index) => {
    const material = new MeshBasicNodeMaterial();
    // The sheet is `2 x tan( fov / 2 ) x distance` tall; a streak falls `fallSpeed` metres a second, so the field
    // scrolls `fallSpeed / height` sheets a second; `height` is a uniform the follow writes.
    const height = uniform(1);
    const grid = uv().mul(vec2(sheet.columns, sheet.rows));
    const column = floor(grid.x);
    const seed = column.add(index * 1013);
    const offset = hash(seed);
    const speed = float(0.8).add(hash(seed.add(7)).mul(0.4));
    const along = fract(
      grid.y
        .add(look.seconds.mul(fallSpeed).div(height).mul(sheet.rows).mul(speed))
        .add(offset.mul(17))
    );
    const across = abs(fract(grid.x).mul(2).sub(1)).oneMinus();
    const present = step(hash(seed.add(31)), float(0.6));
    const streak = smoothstep(0.75, 1, along).mul(smoothstep(0.85, 1, across));

    material.colorNode = look.colour;
    material.opacityNode = streak
      .mul(present)
      .mul(look.opacity)
      .mul(sheet.opacity);
    material.transparent = true;
    material.depthWrite = false;
    material.depthTest = true;
    material.side = DoubleSide;
    material.fog = false;
    markModernFog(material, 'fog');

    const mesh = new Mesh(geometry, material);

    mesh.name = `rain:composite:${String(sheet.distance)}`;
    mesh.frustumCulled = false;
    mesh.renderOrder = 998;

    return { height, mesh, sheet };
  });
  const forward = new Vector3();

  return {
    /** Frees what this part created. */
    dispose: () => {
      geometry.dispose();
      for (const { mesh } of meshes) mesh.material.dispose();
    },
    /** Places each sheet before the camera at its distance, covering the view. */
    follow: (camera: PerspectiveCamera) => {
      camera.getWorldDirection(forward);
      const tangent = Math.tan((camera.fov * Math.PI) / 360);

      for (const { height, mesh, sheet } of meshes) {
        const half = tangent * sheet.distance;

        mesh.position
          .copy(camera.position)
          .addScaledVector(forward, sheet.distance);
        mesh.quaternion.copy(camera.quaternion);
        mesh.scale.set(half * camera.aspect * 1.05, half * 1.05, 1);
        height.value = half * 2;
      }
    },
    meshes: meshes.map(({ mesh }) => mesh)
  };
};

/** Builds the splash pool over the pre-pass depth. */
export const createRainSplashes = (
  look: RainLook,
  depth: TextureNode,
  normal: TextureNode | undefined,
  count: number
) => {
  const geometry = new InstancedBufferGeometry();

  geometry.setAttribute(
    'position',
    new BufferAttribute(
      new Float32Array([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0]),
      3
    )
  );
  geometry.setAttribute(
    'uv',
    new BufferAttribute(new Float32Array([0, 0, 1, 0, 1, 1, 0, 1]), 2)
  );
  geometry.setIndex([0, 1, 2, 0, 2, 3]);
  geometry.instanceCount = count;

  const slot = float(instanceIndex);
  const phase = hash(slot.add(0.5)).mul(SPLASH_SECONDS);
  const cycles = look.seconds.add(phase).div(SPLASH_SECONDS);
  const cycle = floor(cycles);
  const age = varying(fract(cycles));
  const key = slot.add(cycle.mul(count)).mul(2);
  const screen = vec2(hash(key), hash(key.add(1)));
  // A load, not a sample: a depth texture in the vertex stage takes no filtering sampler (WGSL `textureLoad`).
  const texel = ivec2(
    vec2(depth.size(int(0)) as unknown as Node<'ivec2'>).mul(screen)
  );
  const sceneDepth = depth.load(texel).r;
  const view = getViewPosition(
    screen,
    sceneDepth,
    cameraProjectionMatrixInverse
  );
  const world = cameraWorldMatrix.mul(vec4(view, 1)).xyz;
  // Rain lands on what faces up: the pre-pass view normal at the same texel, turned to the world, must point up.
  const facesUp =
    normal === undefined
      ? bool(true)
      : cameraWorldMatrix
          .mul(vec4(normal.load(texel).xyz, 0))
          .y.greaterThan(0.6);
  // The sky (depth 1), a wall and anything past the near rain box draw no splash.
  // Even per square metre: keep a slot by its footprint (distance squared over the grazing cosine), relative to the
  // box's edge, so the far ground keeps every slot and the near ground few.
  const distance = view.length();
  const grazing =
    normal === undefined
      ? float(1)
      : cameraWorldMatrix
          .mul(vec4(normal.load(texel).xyz, 0))
          .xyz.dot(
            cameraWorldMatrix.mul(vec4(view.normalize().negate(), 0)).xyz
          )
          .max(0.15);
  const keep = distance
    .div(RAIN_BOX)
    .pow(2)
    .div(grazing)
    .min(1)
    .greaterThan(hash(key.add(2)));
  const alive = sceneDepth
    .lessThan(0.999_999)
    .and(view.z.negate().lessThan(RAIN_BOX))
    .and(facesUp)
    .and(keep);
  const radius = select(alive, float(0.03).add(age.mul(0.1)), float(0));
  const corner = positionGeometry.xy;
  const material = new MeshBasicNodeMaterial();

  // A ring lying on the surface, a hair above it so the depth test keeps it.
  material.positionNode = world
    .add(vec3(0, 0.02, 0))
    .add(vec3(corner.x.mul(radius), 0, corner.y.mul(radius)));

  // A ring at the cycle's radius, fading as it widens.
  const ring = length(uv().mul(2).sub(1));
  const band = smoothstep(0.7, 0.85, ring).mul(smoothstep(1, 0.9, ring));

  material.colorNode = look.colour;
  material.opacityNode = band.mul(age.oneMinus()).mul(look.opacity);
  material.transparent = true;
  material.blending = NormalBlending;
  material.depthWrite = false;
  material.depthTest = true;
  material.side = DoubleSide;
  material.fog = false;
  markModernFog(material, 'fog');

  const mesh = new Mesh(geometry, material);

  mesh.name = 'rain:splashes';
  mesh.frustumCulled = false;
  mesh.renderOrder = 997;

  return {
    /** Frees what this part created. */
    dispose: () => {
      geometry.dispose();
      material.dispose();
    },
    mesh
  };
};

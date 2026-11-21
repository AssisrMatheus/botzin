// Modern dry contact for the mission's snowfall. All positions in the compute pass use Torque axes.
// spec: docs/modern-rendering/time-of-day-weather.md#particles-and-weather-as-built-t-465
import {
  all,
  cos,
  float,
  floor,
  Fn,
  fract,
  hash,
  If,
  instanceIndex,
  ivec2,
  mix,
  positionGeometry,
  select,
  sin,
  smoothstep,
  storage,
  textureLoad,
  uint,
  varying,
  vec2,
  vec3,
  vec4
} from 'three/tsl';
import {
  DataTexture,
  DoubleSide,
  FloatType,
  InstancedBufferGeometry,
  Mesh,
  MeshBasicNodeMaterial,
  type Node,
  RGFormat,
  StorageBufferAttribute
} from 'three/webgpu';

import type { SnowLook } from '../../../render-kit/stack/features/particles/particles.ts';
import type {
  MapEnvironment,
  MapTerrain
} from '../../../render-kit/world/map-environment.ts';

import {
  emptySquareMask,
  fluidRegion
} from '../../../render-kit/world/water-depth.ts';
import {
  FLUID_SPACE_OFFSET,
  TERRAIN_BLOCK_SQUARES
} from '../../../render-kit/world/world-environment.ts';

/** The receiver uses the same placement, fixed-point heights, holes and water regions as the map. */
export type SnowGround = Pick<MapEnvironment, 'waters'> & {
  readonly heights: Uint16Array;
  readonly terrain: MapTerrain;
};

/** One bounded contact record per source flake. Each record draws three soft grains for a third of a second. */
export const createSnowPowder = (
  ground: SnowGround,
  source: InstancedBufferGeometry,
  count: number,
  wind: Node<'vec3'>,
  right: Node<'vec3'>,
  up: Node<'vec3'>,
  look: SnowLook
) => {
  const side = TERRAIN_BLOCK_SQUARES;
  const holes = emptySquareMask(ground.terrain.emptySquares);
  const pixels = new Float32Array(side * side * 2);
  ground.heights.forEach((h, i) => {
    pixels[i * 2] = h / 32;
    pixels[i * 2 + 1] = holes[i] ?? 0;
  });
  const map = new DataTexture(pixels, side, side, RGFormat, FloatType);
  map.needsUpdate = true;
  const regions = ground.waters.map((w) => fluidRegion(w.position, w.scale));
  const origin = vec2(...ground.terrain.position);
  /** Height and hole flag on the exact alternating terrain triangles (water-depth.ts). */
  const surface = Fn(([xy]: [Node<'vec2'>]) => {
    const grid = xy.sub(origin).div(ground.terrain.squareSize);
    const cell = ivec2(floor(grid));
    const f = fract(grid);
    /** One wrapped grid vertex. */
    const at = (x: number, y: number) =>
      textureLoad(
        map,
        ivec2(cell.x.add(x).bitAnd(side - 1), cell.y.add(y).bitAnd(side - 1))
      );
    const a = at(0, 0),
      b = at(1, 0).r,
      c = at(0, 1).r,
      d = at(1, 1).r;
    const twist = a.r.add(d).sub(b).sub(c);
    const weight = select(
      cell.x.bitXor(cell.y).bitAnd(1).equal(0),
      f.x.min(f.y),
      f.x.add(f.y).sub(1).max(0)
    );
    const height = a.r
      .add(b.sub(a.r).mul(f.x))
      .add(c.sub(a.r).mul(f.y))
      .add(twist.mul(weight));
    return vec2(
      height,
      select(
        all(grid.greaterThanEqual(vec2(0))).and(all(grid.lessThan(vec2(side)))),
        a.g,
        float(0)
      )
    );
  });
  const geometry = new InstancedBufferGeometry();
  geometry.setAttribute('position', source.getAttribute('position').clone());
  geometry.setIndex(source.getIndex()?.clone() ?? null);
  geometry.instanceCount = count * 3;
  const buffer = new StorageBufferAttribute(new Float32Array(count * 4), 4);
  geometry.setAttribute('snowLanding', buffer);
  const state = storage(buffer, 'vec4', count);
  const life = look.powderLifetime;
  /** Advances the remaining lifetime, then tests only the continuous, pre-wrap motion segment. */
  const collide = (
    before: Node<'vec3'>,
    after: Node<'vec3'>,
    dt: Node<'float'>,
    continuous: Node<'bool'>
  ) => {
    const event = state.element(instanceIndex);
    event.w.assign(event.w.sub(dt).max(0));
    If(continuous.and(dt.greaterThan(0)).and(dt.lessThan(0.36)), () => {
      const end = surface(after.xy);
      const gap = after.z.sub(end.x);
      If(gap.lessThanEqual(0).and(end.y.equal(0)), () => {
        const start = surface(before.xy);
        const above = before.z.sub(start.x);
        If(above.greaterThan(0).and(start.y.equal(0)), () => {
          const t = above.div(above.sub(gap));
          const xy = mix(before.xy, after.xy, t);
          const hit = surface(xy);
          let dry = hit.y.equal(0);
          for (const w of regions) {
            const local = xy.add(FLUID_SPACE_OFFSET).sub(vec2(w.x0, w.y0));
            dry = dry.and(
              all(local.greaterThanEqual(vec2(0)))
                .and(all(local.lessThanEqual(vec2(w.sizeX, w.sizeY))))
                .and(hit.x.lessThanEqual(w.surfaceZ))
                .not()
            );
          }
          If(dry, () => {
            event.assign(
              vec4(xy, hit.x, life.sub(dt.mul(t.oneMinus())).max(0))
            );
          });
        });
      });
    });
  };
  const material = new MeshBasicNodeMaterial();
  const event = storage(buffer, 'vec4', count)
    .toReadOnly()
    .element(instanceIndex.div(uint(3)));
  const age = float(1).sub(event.w.div(life)).clamp();
  material.positionNode = Fn(() => {
    const point = vec3(0).toVar();
    If(event.w.greaterThan(0), () => {
      const angle = hash(instanceIndex.div(uint(3)))
        .add(float(instanceIndex.mod(uint(3))).div(3))
        .mul(Math.PI * 2);
      const spread = vec2(cos(angle), sin(angle)).mul(
        age.mul(look.powderSpread)
      );
      const xy = event.xy
        .add(spread)
        .add(wind.xy.clamp(-8, 8).mul(age).mul(look.powderWindResponse));
      const z = surface(xy)
        .x.add(0.045)
        .add(sin(age.mul(Math.PI)).mul(look.powderLift));
      const size = age
        .mul(0.07 / 0.085)
        .add(1)
        .mul(look.powderGrainSize);
      const grain = vec3(xy, z)
        .add(right.mul(positionGeometry.x.mul(size)))
        .add(up.mul(positionGeometry.y.mul(size)));
      point.assign(vec3(grain.x, grain.z, grain.y.negate()));
    });
    return point;
  })();
  material.colorNode = vec3(0.87, 0.94, 1);
  material.opacityNode = smoothstep(
    0,
    1,
    positionGeometry.xy.length().oneMinus()
  )
    .mul(varying(age.oneMinus()))
    .mul(look.powderOpacity);
  material.side = DoubleSide;
  material.forceSinglePass = true;
  material.transparent = true;
  material.depthWrite = false;
  const mesh = new Mesh(geometry, material);
  mesh.name = 'snow:powder';
  mesh.renderOrder = 998;
  mesh.frustumCulled = false;
  return {
    collide,
    /** Releases the contact records, copied terrain and grain draw. */
    dispose: () => {
      mesh.removeFromParent();
      geometry.dispose();
      material.dispose();
      map.dispose();
    },
    mesh,
    /** Re-upload the original zero-filled array before the next compute or draw reads the GPU records. */
    reset: () => {
      buffer.needsUpdate = true;
    }
  };
};

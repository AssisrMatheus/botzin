// Paged directional depth for static geometry. Each missing light-space page traces one closest hit per texel
// against the Modern static BVH. A sampler projects any receiver, including raised decks, into that depth field.
// spec: docs/modern-rendering/lighting-shadows.md#virtual-shadow-pages
import * as bvhWebgpu from 'three-mesh-bvh/webgpu';
import {
  float,
  Fn,
  instanceIndex,
  int,
  ivec2,
  mix,
  texture,
  textureStore,
  uint,
  uniform,
  uniformArray,
  vec2,
  vec4
} from 'three/tsl';
import {
  type Camera,
  FloatType,
  NearestFilter,
  type Node,
  RedFormat,
  StorageTexture,
  Vector2,
  Vector3,
  Vector4,
  type WebGPURenderer
} from 'three/webgpu';

import type { StaticBvh } from './static-bvh.ts';

import {
  PAGE_TEXELS,
  POOL_SIDE,
  VirtualShadowPages
} from './virtual-shadow-pages.ts';

/** WGSL ray types and template tag shipped by three-mesh-bvh 0.9.18 but absent from its declarations. */
const { rayIntersectionResultStruct, rayStruct, wgslTagFn } =
  bvhWebgpu as unknown as {
    readonly rayIntersectionResultStruct: unknown;
    readonly rayStruct: unknown;
    readonly wgslTagFn: (
      source: TemplateStringsArray,
      ...nodes: unknown[]
    ) => (...args: unknown[]) => Node<'float'>;
  };

/** One physical atlas and its page table for a static world. The lighting controller owns their lifetime. */
export const createVirtualShadow = (
  bvh: StaticBvh,
  renderer: WebGPURenderer
) => {
  const size = PAGE_TEXELS * POOL_SIDE;
  const atlas = new StorageTexture(size, size);
  atlas.name = 'static sun: virtual depth pages';
  atlas.format = RedFormat;
  atlas.type = FloatType;
  atlas.magFilter = NearestFilter;
  atlas.minFilter = NearestFilter;
  atlas.generateMipmaps = false;

  const cache = new VirtualShadowPages();
  const tags = Array.from(
    { length: POOL_SIDE * POOL_SIDE },
    () => new Vector4()
  );
  const table = uniformArray(tags, 'vec4');
  const sun = uniform(new Vector3());
  const right = uniform(new Vector3());
  const up = uniform(new Vector3());
  const texel = uniform(1);
  const plane = uniform(0);
  const page = uniform(new Vector2());
  const tile = uniform(new Vector2());
  const focus = new Vector3();
  const direction = new Vector3();
  let draws = 0;

  const trace = wgslTagFn`
    fn bz_shadowDepth(origin: vec3f, towardSun: vec3f, front: f32) -> f32 {
      var ray: ${rayStruct};
      ray.origin = origin;
      ray.direction = -towardSun;
      ray.maxDist = 0.0;
      var hit: ${rayIntersectionResultStruct};
      hit.didHit = false;
      hit.dist = 0.0;
      if (${bvh.raycastFirstHit}(ray, &hit)) { return front - hit.dist; }
      return -3.402823e38;
    }
  `;
  const kernel = Fn(() => {
    const local = ivec2(
      int(instanceIndex.mod(uint(PAGE_TEXELS))),
      int(instanceIndex.div(uint(PAGE_TEXELS)))
    );
    const uv = page.mul(PAGE_TEXELS).add(vec2(local)).add(0.5).mul(texel);
    const origin = right.mul(uv.x).add(up.mul(uv.y)).add(sun.mul(plane));
    textureStore(
      atlas,
      ivec2(tile.mul(PAGE_TEXELS)).add(local),
      vec4(trace(origin, sun, plane), 0, 0, 1)
    );
  })()
    .compute(PAGE_TEXELS * PAGE_TEXELS, [64])
    .setName('static sun: fill virtual page');

  /** Records ownership after the GPU dispatch that populates the physical slot. */
  const draw = (x: number, y: number, slot: number) => {
    page.value.set(x, y);
    tile.value.set(slot % POOL_SIDE, Math.floor(slot / POOL_SIDE));
    void renderer.compute(kernel);
    tags[slot]?.set(x, y, 1, 0);
    draws += 1;
  };
  return {
    /** Allocated physical depth storage. */
    describe: () => ({
      draws,
      pageTexels: PAGE_TEXELS,
      slots: tags.length,
      texel: texel.value
    }),
    /** Releases the GPU depth texture and compute pipeline. */
    dispose: () => {
      atlas.dispose();
      kernel.dispose();
    },
    /** One page per frame near the far end of the near-field cascades. A stationary view settles to zero dispatches. */
    frame: (
      camera: Camera,
      light: Vector3,
      distance: number,
      texelSize: number
    ) => {
      direction.copy(light).normalize();
      if (direction.lengthSq() === 0) return;
      if (!sun.value.equals(direction) || texelSize !== texel.value) {
        sun.value.copy(direction);
        right.value
          .set(
            Math.abs(direction.z) < 0.999 ? 0 : 1,
            0,
            Math.abs(direction.z) < 0.999 ? 1 : 0
          )
          .cross(direction)
          .normalize();
        up.value.crossVectors(direction, right.value);
        plane.value = bvh.bounds.center.dot(direction) + bvh.bounds.radius + 1;
        texel.value = texelSize;
        cache.invalidate();
        for (const tag of tags) tag.z = 0;
      }
      camera.getWorldDirection(focus).multiplyScalar(distance);
      focus.x += camera.matrixWorld.elements[12];
      focus.y += camera.matrixWorld.elements[13];
      focus.z += camera.matrixWorld.elements[14];
      const width = PAGE_TEXELS * texelSize;
      cache.request(
        focus.dot(right.value) / width,
        focus.dot(up.value) / width,
        draw
      );
    },
    /** Bilinear PCF across virtual pages. Nonresident taps read the existing horizon shadow until their page arrives. */
    sample: (
      position: Node<'vec3'>,
      normal: Node<'vec3'>,
      bias: Node<'float'>,
      fallback: Node<'float'>
    ) => {
      const at = position.add(normal.mul(texel.add(bias)));
      const grid = vec2(at.dot(right), at.dot(up)).div(texel).sub(0.5);
      const base = grid.floor();
      const receive = at.dot(sun);
      const depth = texture(atlas);
      /** Compares one neighbour, checking ownership across physical page edges. */
      const tap = (x: number, y: number) => {
        const cell = base.add(vec2(x, y));
        const address = cell.div(PAGE_TEXELS).floor();
        const slot = address.div(POOL_SIDE).fract().mul(POOL_SIDE);
        const tag = table.element(
          int(slot.y.mul(POOL_SIDE).add(slot.x))
        ) as unknown as Node<'vec4'>;
        const local = cell.sub(address.mul(PAGE_TEXELS));
        const stored = depth.load(ivec2(slot.mul(PAGE_TEXELS).add(local))).r;
        const valid = tag.z
          .greaterThan(0)
          .and(tag.x.equal(address.x))
          .and(tag.y.equal(address.y));
        return valid.select(
          receive.greaterThanEqual(stored).select(float(1), float(0)),
          fallback
        );
      };
      const f = grid.fract();
      return mix(
        mix(tap(0, 0), tap(1, 0), f.x),
        mix(tap(0, 1), tap(1, 1), f.x),
        f.y
      );
    }
  };
};

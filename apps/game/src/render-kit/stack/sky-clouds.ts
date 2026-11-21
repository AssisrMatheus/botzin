// One cloud layer as a TSL node (T-231), after Botzin's `Cloud::render` (`bin:0x611790`; the rules and their citations are in
// `sky-cloud-rules.ts`). The original draws each layer between the sky box and the fog bans as 16 alpha-blended quads
// into its 8-bit framebuffer. Here the layer is composited inside the sky's own material (`sky.ts` `skyTexel`), for two
// reasons: the blend is on encoded bytes (a fixed-function blend in the linear scene target would be the T-245 error), and
// a fog ban drawn over the layer needs the destination to include it (T-245's note), which a recomputation along the ban
// fragment's ray gives without reading the frame.
//
// Per fragment the view ray is cast against the layer's 16 cells: a slab test against each cell's bounds, then the two
// triangles of a cell that passes (the fan `a, b, c, d` is `(a, b, c)` and `(a, c, d)`). The hit interpolates the vertex alpha and
// the grid coordinate (perspective-correct along a ray); the texture is sampled at the scrolled coordinate with the
// cell's repeat, modulated by the vertex alpha, and mixed over the destination in the encoded domain. Texture reads are
// at level 0 and outside the loop, so no derivative sits in non-uniform control flow.
import {
  cross,
  dot,
  float,
  Fn,
  If,
  Loop,
  mix,
  sRGBTransferEOTF,
  sRGBTransferOETF,
  texture as textureNode,
  uniform,
  uniformArray,
  vec2,
  vec3
} from 'three/tsl';
import { type Node, type Texture, Vector2, Vector4 } from 'three/webgpu';

import {
  CLOUD_CELL_VEC4S,
  CLOUD_CELLS,
  cloudAlphas,
  cloudHeights,
  cloudPoints,
  createCloudScroll,
  packCloudLayer,
  stepCloudScrollTo
} from './sky-cloud-rules.ts';
import { skyLookParams } from './sky-look.ts';

/** What one layer is built from. */
export type CloudLayerOptions = {
  /** `cloudHeightPer[i]`: the centre's height as a fraction of the radius. */
  readonly heightPer: number;
  /** `Cloud::mRadius` (`visibleDistance * 0.95`). */
  readonly radius: number;
  /** The `cloudSpeed` and wind as `setSpeed` takes them: texture units per 32 ms tick. */
  readonly speed: readonly [number, number];
  /** The layer's RGBA texture: repeating, not flipped, sRGB. The caller owns it. */
  readonly texture: Texture;
};

/** The determinant below which a ray counts as parallel to a triangle (the reference in `sky-cloud-rules.ts` uses the same). */
const PARALLEL = 1e-6;

/** Creates a layer: its cell data uniform, scroll uniform and the composite node. */
export const createCloudLayer = ({
  heightPer,
  radius,
  speed,
  texture
}: CloudLayerOptions) => {
  const points = cloudPoints(radius, cloudHeights(heightPer));
  const data = packCloudLayer(points, cloudAlphas(points, radius));
  const vectors: Vector4[] = [];

  for (let index = 0; index < CLOUD_CELLS * CLOUD_CELL_VEC4S; index += 1) {
    vectors.push(
      new Vector4(
        data[index * 4] ?? 0,
        data[index * 4 + 1] ?? 0,
        data[index * 4 + 2] ?? 0,
        data[index * 4 + 3] ?? 0
      )
    );
  }

  const cells = uniformArray<'vec4'>(vectors, 'vec4');
  /** The cell data's vec4 at `index`. */
  const cell = (index: Node<'int'>) => cells.element(index);
  const scroll = createCloudScroll();
  /** The layer's speed times `sky.cloudSpeed`, rewritten in place per draw (no allocation on the frame path). */
  const scaledSpeed: [number, number] = [speed[0], speed[1]];
  const offset = uniform(new Vector2());
  /** 1 while the layer draws (`smCloudsOn` and the layer limit), else 0. */
  const enabled = uniform(1);

  /**
   * The nearest hit of the ray `t * direction` (Torque axes) with the layer: `(alpha, gridX, gridY)`, alpha 0 where none.
   * The cell loop runs only while `gate` holds, so the fog-ban pass can skip fragments it discards.
   */
  const hit = Fn(([direction, gate]: [Node<'vec3'>, Node<'bool'>]) => {
    const best = float(1e30).toVar();
    const alpha = float(0).toVar();
    const grid = vec2(0, 0).toVar();
    // The slab test divides by the direction; a component of 0 would give 0 * infinity.
    const safe = vec3(
      direction.x.add(direction.x.greaterThanEqual(0).select(1e-9, -1e-9)),
      direction.y.add(direction.y.greaterThanEqual(0).select(1e-9, -1e-9)),
      direction.z.add(direction.z.greaterThanEqual(0).select(1e-9, -1e-9))
    );

    /** One triangle `(a, b, c)` of a cell (Moller-Trumbore from the camera at the origin). */
    const triangle = (
      a: Node<'vec4'>,
      b: Node<'vec4'>,
      c: Node<'vec4'>,
      ga: Node<'vec2'>,
      gb: Node<'vec2'>,
      gc: Node<'vec2'>
    ) => {
      const e1 = b.xyz.sub(a.xyz);
      const e2 = c.xyz.sub(a.xyz);
      const p = cross(direction, e2);
      const det = dot(e1, p);
      const inverse = float(1).div(det);
      const toOrigin = a.xyz.negate();
      const u = dot(toOrigin, p).mul(inverse);
      const q = cross(toOrigin, e1);
      const v = dot(direction, q).mul(inverse);
      const t = dot(e2, q).mul(inverse);

      If(
        det
          .abs()
          .greaterThan(PARALLEL)
          .and(u.greaterThanEqual(0))
          .and(v.greaterThanEqual(0))
          .and(u.add(v).lessThanEqual(1))
          .and(t.greaterThan(0))
          .and(t.lessThan(best)),
        () => {
          const w = float(1).sub(u).sub(v);

          best.assign(t);
          alpha.assign(w.mul(a.w).add(u.mul(b.w)).add(v.mul(c.w)));
          grid.assign(ga.mul(w).add(gb.mul(u)).add(gc.mul(v)));
        }
      );
    };

    If(gate, () => {
      Loop(CLOUD_CELLS, ({ i }) => {
        const base = i.mul(CLOUD_CELL_VEC4S);
        const low = cell(base.add(4)).xyz;
        const high = cell(base.add(5)).xyz;
        const t1 = low.div(safe);
        const t2 = high.div(safe);
        const near = t1.min(t2);
        const far = t1.max(t2);
        const enter = near.x.max(near.y).max(near.z);
        const leave = far.x.min(far.y).min(far.z);

        If(
          enter
            .lessThanEqual(leave)
            .and(leave.greaterThan(0))
            .and(enter.lessThan(best)),
          () => {
            const a = cell(base);
            const b = cell(base.add(1));
            const c = cell(base.add(2));
            const d = cell(base.add(3));
            const column = float(i.bitAnd(3));
            const row = float(i.shiftRight(2));
            // Grid coordinates of a, b, c, d: (col, row), (col, row + 1), (col + 1, row + 1), (col + 1, row).
            const ga = vec2(column, row);
            const gb = vec2(column, row.add(1));
            const gc = vec2(column.add(1), row.add(1));
            const gd = vec2(column.add(1), row);

            triangle(a, b, c, ga, gb, gc);
            triangle(a, c, d, ga, gc, gd);
          }
        );
      });
    });

    return vec3(alpha, grid);
  });

  /**
   * The destination (linear light) with this layer drawn over it: the layer's texel at the hit, its alpha the vertex alpha
   * times the texel's, mixed on the encoded bytes (`encodedBlend` 1) or in linear light (0). `keep` is the clip planes'
   * test, `direction` the view ray in Torque axes.
   */
  const composite = (
    destination: Node<'vec3'>,
    direction: Node<'vec3'>,
    keep: Node<'bool'>,
    gate: Node<'bool'>,
    encodedBlend: Node<'float'>
  ) => {
    const found = hit(direction, gate.and(keep));
    const texel = textureNode(
      texture,
      vec2(found.y, found.z).add(offset)
    ).level(float(0));
    const alpha = found.x
      .mul(texel.a)
      .mul(keep.select(float(1), float(0)))
      .mul(enabled);
    const encoded = sRGBTransferEOTF(
      mix(
        sRGBTransferOETF(destination) as Node<'vec3'>,
        sRGBTransferOETF(texel.rgb) as Node<'vec3'>,
        alpha
      )
    ) as Node<'vec3'>;
    const linear = mix(destination, texel.rgb, alpha);

    return mix(linear, encoded, encodedBlend);
  };

  /** One draw of the layer at `time.seconds` (times 1000): scrolls it (`Cloud::updateCoord`), in place. */
  const step = (time: { readonly seconds: number }) => {
    // spec: docs/specs/game/scenes/validation.md#render-levers
    // The `sky.cloudSpeed` lever scales the scroll; its default 1 leaves the original's speed bit for bit (T-452).
    scaledSpeed[0] = speed[0] * skyLookParams.cloudSpeed;
    scaledSpeed[1] = speed[1] * skyLookParams.cloudSpeed;
    stepCloudScrollTo(scroll, scaledSpeed, time);
    // Field stores: `set(x, y)` boxes its doubles when not inlined (T-340).
    offset.value.x = scroll.x;
    offset.value.y = scroll.y;
  };

  return {
    composite,
    /** 1 while the layer draws. */
    enabled,
    step
  };
};

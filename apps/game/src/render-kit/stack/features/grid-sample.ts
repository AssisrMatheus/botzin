import type { Node } from 'three/webgpu';

// The materials' lookup of a per-texel ambient buffer (T-458): bilinear over the four texels around a world position,
// clamped to the grid, with a fallback value off the block. Kept apart from the bakes so a material graph never
// imports the BVH library (ADR 0027: Classic never loads it).
// spec: docs/modern-rendering/global-illumination.md#ambient-as-built-t-458
import { clamp, floor, int, mix, select, uint } from 'three/tsl';

/** A grid lookup's inputs: the grid's placement, as uniforms the material reads. */
export type GridPlacement = {
  /** Torque (x, y) of the block corner. */
  readonly origin: readonly [number, number];
  readonly side: number;
  readonly texel: number;
};

/**
 * Bilinear lookup of a per-texel buffer at a world (scene) position: the four texels around it, clamped to the grid,
 * and `outside` where the position is off the block (the BVH holds one block). `read( index )` returns one element.
 */
// spec: docs/modern-rendering/global-illumination.md#ambient-as-built-t-458
export const gridSample = (
  placement: GridPlacement,
  position: Node<'vec3'>,
  read: (index: Node<'uint'>) => Node,
  outside: Node
): Node => {
  const size = placement.side * placement.texel;
  // Torque x = scene x, Torque y = -scene z, relative to the block corner.
  const tx = position.x.sub(placement.origin[0]);
  const ty = position.z.negate().sub(placement.origin[1]);
  const u = tx.div(placement.texel).sub(0.5);
  const v = ty.div(placement.texel).sub(0.5);
  const fu = floor(u);
  const fv = floor(v);
  const wx = u.sub(fu);
  const wy = v.sub(fv);
  const last = placement.side - 1;
  // Clamped as floats (exact below 2^24), then converted.
  const i0 = int(clamp(fu, 0, last));
  const j0 = int(clamp(fv, 0, last));
  const i1 = int(clamp(fu.add(1), 0, last));
  const j1 = int(clamp(fv.add(1), 0, last));
  const side = int(placement.side);
  /** The element at texel (i, j). */
  // Typed as `vec4`: the TSL `mix` is the same for a `float` buffer (the types have one overload per kind).
  const at = (i: Node<'int'>, j: Node<'int'>) =>
    read(uint(j.mul(side).add(i))) as Node<'vec4'>;
  const top = mix(at(i0, j0), at(i1, j0), wx);
  const bottom = mix(at(i0, j1), at(i1, j1), wx);
  const inside = tx
    .greaterThanEqual(0)
    .and(ty.greaterThanEqual(0))
    .and(tx.lessThanEqual(size))
    .and(ty.lessThanEqual(size));

  return select(inside, mix(top, bottom, wy), outside as Node<'vec4'>);
};

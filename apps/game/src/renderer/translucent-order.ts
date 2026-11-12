// Where a world emitter draws against the water (T-225): the original sorts every translucent object of the frame through
// `SceneState`'s translucent BSP. Botzin's binary keeps the stock structure: `SceneState::insertRenderImage` (`bin:0x5deb40`)
// files a translucent image by its sort type into the plane list (type 4, the `WaterBlock`), the point list (type 3, a
// `ParticleEmitter`) or the begin/end lists, and `insertIntoNode` (`bin:0x5decc0`) is the stock BSP insertion (a leaf is
// split by the plane, the four poly corners are tested against it, `mask == 0xf` goes front). `ParticleEmitter::prepRenderImage`
// (`bin:0x509240`) makes ONE point image per emitter when `isObjectRendered` holds, sort type 3, with the reference point of
// `setImageRefPoint` (`bin:0x407072`). The stock rules the rest follows (`vendor/tge14/$HWNDPARENT/engine/sceneGraph/
// sceneState.cc:` `cmpPlaneImageFunc` `:55`, `buildTranslucentBSP` `:353`, `renderNode` `:393`, `setImageRefPoint` `:978`):
//
// * The water images are sorted by the area of their polygon, largest first, and each becomes a BSP node whose plane is the
//   water surface (`WaterBlock::prepRenderImage`, `waterBlock.cc:497`: plane `(0, 0, 1, -surfaceZ)`).
// * A point image walks the tree by the side of its reference point and waits in a leaf.
// * `renderNode` draws, for a node, the side the eye is NOT on, then the node's own image, then the eye's side.
// * An emitter's reference point is the point of its object box closest to the eye (`Box3F::getClosestPoint`); the box starts
//   as the single point at the origin and grows to hold every emission point (`ParticleEmitter::updateBBox`, `:1302`).
//
// Only horizontal planes exist (a `WaterBlock` is one), so the tree is a binary search tree over the surface heights. The
// result is how many water images the frame draws before an emitter's image; the renderer draws an emitter with none before
// it ahead of the water and one with all of them after it behind.
//
// Confirmed in Botzin's binary (T-251, `work/t-183/botzin.patch.exe`, Ghidra): `renderCurrentImages` `bin:0x5dff30` sorts
// (`0x5ddf50`: the plane list `this+0x24` with `cmpPlaneImageFunc`, `0x5dd510`: `polyArea` `+0x50`, largest first), builds the
// BSP (`buildTranslucentBSP` `0x5defe0`: planes through `insertIntoNode` `0x5decc0`, then each point image descends by
// `plane . poly[0] < 0` back, else front, into a leaf list), draws the opaque images (`this+0x18`), the begin images (`+0x3c`),
// `renderNode` (`0x5dfc60`) and the end images (`+0x48`). `renderNode`: with the eye's `plane . eye < 0.0` (`0x71c578`) the front
// subtree, the node's image (when set), then the back subtree; otherwise the back, the image, the front; a leaf sorts its point
// images by squared eye distance, farthest first. `WaterBlock::prepRenderImage` is `bin:0x6296c0` (`isTranslucent` 1, sort type 4,
// plane `(0, 0, 1, -mSurfaceZ)` from `+0x504`, polygon from the object box times the scale, `polyArea` = half the diagonal
// cross product); `ParticleEmitter::prepRenderImage` `0x509240` is sort type 3 with `setImageRefPoint` `0x5dd900` (the eye to
// object space, the closest point of the box, back to world space, into `poly[0]`). Every step equals the stock source.

/** One water block's translucent image. */
export type WaterPlane = {
  /** The polygon's area (`WaterBlock::prepRenderImage`: half the cross product of the diagonals; here `scale.x * scale.y`). */
  readonly area: number;
  /** The water block's draw object, when the caller orders it: the frame sets its `renderOrder` to `2 * waterRank`. */
  readonly drawable?: { renderOrder: number };
  /** The surface height, `position.z + scale.z`. */
  readonly surfaceZ: number;
};

/** A node of the translucent BSP: a water plane with the images on each side. */
type Node = {
  back: Node | undefined;
  front: Node | undefined;
  readonly plane: WaterPlane;
};

/** Inserts a plane (`insertIntoNode`): a corner at or above the node's plane is in front (`d >= 0`). */
const insert = (root: Node, plane: WaterPlane) => {
  const side = plane.surfaceZ >= root.plane.surfaceZ ? 'front' : 'back';
  const child = root[side];

  if (child === undefined) {
    root[side] = { back: undefined, front: undefined, plane };
  } else {
    insert(child, plane);
  }
};

/** Builds the tree from the water blocks, largest polygon first (`cmpPlaneImageFunc`); ties keep their order. */
export const buildTranslucentTree = (planes: readonly WaterPlane[]) => {
  const sorted = planes
    .map((plane, index) => ({ index, plane }))
    .toSorted((a, b) => b.plane.area - a.plane.area || a.index - b.index);
  const [first, ...rest] = sorted;

  if (first === undefined) return undefined;

  const root: Node = { back: undefined, front: undefined, plane: first.plane };

  for (const { plane } of rest) {
    insert(root, plane);
  }

  return root;
};

/** The tree of a map's water. */
export type TranslucentTree = ReturnType<typeof buildTranslucentTree>;

/** The number of images in a subtree; at module scope so that `watersBefore` makes no closure per call (T-249). */
const count = (node: Node | undefined): number =>
  node === undefined ? 0 : 1 + count(node.back) + count(node.front);

/**
 * How many water images are drawn before the point image at `pointZ` when the eye is at `eyeZ`: the nodes the point is
 * behind or in front of, in `renderNode`'s order. `size` is the number of planes the tree holds.
 */
export const watersBefore = (
  tree: TranslucentTree,
  size: number,
  eyeZ: number,
  pointZ: number
) => {
  let before = 0;
  let node = tree;

  while (node !== undefined) {
    const eyeFront = eyeZ >= node.plane.surfaceZ;
    const pointFront = pointZ >= node.plane.surfaceZ;
    // The side the eye is not on, then the node's image, then the eye's side.
    const first = eyeFront ? node.back : node.front;
    const second = eyeFront ? node.front : node.back;
    const pointIsFirst = eyeFront !== pointFront;

    if (pointIsFirst) {
      node = first;
    } else {
      before += count(first) + 1;
      node = second;
    }
  }

  return Math.min(before, size);
};

/**
 * The place of a water image in `renderNode`'s draw order for an eye at `eyeZ`: how many water images the walk draws before it
 * (0 is first). `plane` is one of the planes the tree was built from; the descent follows `insertIntoNode`, so it finds the
 * node by the side its surface is on, then compares by identity. Allocation-free (T-249).
 */
export const waterRank = (
  tree: TranslucentTree,
  eyeZ: number,
  plane: WaterPlane
) => {
  let rank = 0;
  let node = tree;

  while (node !== undefined && node.plane !== plane) {
    const eyeFront = eyeZ >= node.plane.surfaceZ;
    const planeFront = plane.surfaceZ >= node.plane.surfaceZ;
    const first = eyeFront ? node.back : node.front;
    const second = eyeFront ? node.front : node.back;

    if (eyeFront !== planeFront) {
      node = first;
    } else {
      rank += count(first) + 1;
      node = second;
    }
  }

  return node === undefined ? rank : rank + countBeforeSelf(node, eyeZ);
};

/** The water images a node draws before its own image: the side the eye is not on. */
const countBeforeSelf = (node: Node, eyeZ: number) =>
  count(eyeZ >= node.plane.surfaceZ ? node.back : node.front);

/** The coordinate of a box's closest point to a reference (`Box3F::getClosestPoint`, one axis). */
export const closestOnAxis = (reference: number, min: number, max: number) => {
  if (reference <= min) return min;
  if (reference > max) return max;

  return reference;
};

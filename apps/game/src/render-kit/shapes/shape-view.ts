// A shape view: what a scene writes to place, show and dress one instance of a shape. A view holds no timers, reads no
// state and subscribes to nothing; a driver calls its write methods from the scene's `frame`.

import type { Object3D } from 'three/webgpu';

import type { createShapeDetail } from './shape-detail.ts';

/** The cells one transform takes in a transform column: Torque position `x`, `y`, `z`, then the yaw. */
// spec: docs/specs/game/engine/render-kit.md#columns-not-objects-per-element
export const TRANSFORM_STRIDE = 4;
/** Torque `x` (the scene's `x`). */
export const TRANSFORM_X = 0;
/** Torque `y` (the scene's `-z`). */
export const TRANSFORM_Y = 1;
/** Torque `z`, up (the scene's `y`). */
export const TRANSFORM_Z = 2;
/** The heading about the scene's vertical, radians. */
export const TRANSFORM_YAW = 3;

/** The level a view's detail chooses for itself each frame (`setDetail`). */
export const DETAIL_AUTOMATIC = -1;

/** One instance of a shape, with write methods only. */
// spec: docs/specs/game/engine/render-kit.md#shape-templates-and-views
export type ShapeView = {
  /** The node the scene adds to its graph; every write lands on it or under it. */
  readonly holder: Object3D;
  /**
   * Adds `child` under the node named `node` of the view's model (a weapon on `Mount0`), so three.js composes its world
   * transform. Action path only: it searches the model. Returns `false`, adding nothing, when the model has no such node.
   */
  readonly mount: (child: Object3D, node: string) => boolean;
  /**
   * Pins the detail level (an index into the shape's sizes, largest first), or with `DETAIL_AUTOMATIC` lets the view
   * choose it per frame from the camera again. A view without detail levels ignores it.
   */
  readonly setDetail: (level: number) => void;
  /**
   * Places the holder from the transform at `cells[at]` (`TRANSFORM_*` slots, Torque axes): Torque `(x, y, z)` is the
   * scene's `(x, z, -y)`. Reading a column rather than taking numbers keeps doubles out of the call (T-330: an argument
   * that is not inlined is boxed).
   */
  readonly setTransform: (cells: Float64Array, at: number) => void;
  /** Shows or hides the holder and everything under it. */
  readonly setVisible: (visible: boolean) => void;
};

/**
 * Makes the view of one instance over its `holder`. `model` is the instance's copy of the shape (the node tree `mount`
 * searches); `detail` is its detail-level choice, when the shape has levels. The view allocates nothing after this.
 */
// spec: docs/specs/game/engine/render-kit.md#shape-templates-and-views
export const createShapeView = (
  holder: Object3D,
  model?: Object3D,
  detail?: ReturnType<typeof createShapeDetail>
): ShapeView => ({
  holder,
  /** Adds the child under the named node of the model, if it has one. */
  mount: (child, node) => {
    const parent = model?.getObjectByName(node);

    if (parent === undefined) {
      return false;
    }

    parent.add(child);

    return true;
  },
  /** Pins a detail level, or gives the choice back to the camera. */
  setDetail: (level) => {
    if (detail === undefined) {
      return;
    }

    if (level === DETAIL_AUTOMATIC) {
      detail.lod.autoUpdate = true;

      return;
    }

    detail.lod.autoUpdate = false;
    detail.show(level);
  },
  /** Writes the holder's position and yaw from a column slot. */
  setTransform: (cells, at) => {
    const { position } = holder;

    // Field stores, not `set(a, b, c)`: a call that is not inlined boxes each double argument (T-330).
    position.x = cells[at + TRANSFORM_X] ?? 0;
    position.y = cells[at + TRANSFORM_Z] ?? 0;
    position.z = -(cells[at + TRANSFORM_Y] ?? 0);
    holder.rotation.y = cells[at + TRANSFORM_YAW] ?? 0;
  },
  /** Shows or hides the holder. */
  setVisible: (visible) => {
    holder.visible = visible;
  }
});

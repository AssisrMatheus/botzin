// The rest state of a shape instance's node tree, kept so a pooled instance can be handed out again as a new one (T-552).
// A bot view parked at a death and reused at the next spawn of its definition keeps its meshes, their render objects and
// so their pipelines; what it must not keep is its last life's pose: every node's place, turn, scale and visibility, and
// the shapes mounted on it since (a weapon).
import type { Object3D } from 'three/webgpu';

/** The cells of one node: position (3), quaternion (4) and scale (3). */
const NODE_CELLS = 10;

/** A node tree's rest state; `restore` puts it back. */
export type ShapeRest = {
  /**
   * Puts every node captured back as it was, and takes off each mounted shape (`userData.mountedShape`) added under the
   * tree since, after handing it to `detach` (which frees its render objects).
   */
  restore(detach: (mounted: Object3D) => void): void;
};

/** Captures `root`'s node tree as it is now: call it on a freshly made instance. */
// spec: docs/specs/game/engine/render-kit.md#shape-templates-and-views
export const captureShapeRest = (root: Object3D): ShapeRest => {
  const nodes: Object3D[] = [];

  root.traverse((node) => {
    nodes.push(node);
  });

  const known = new Set(nodes);
  const cells = new Float64Array(nodes.length * NODE_CELLS);
  const shown = new Uint8Array(nodes.length);

  for (let index = 0; index < nodes.length; index += 1) {
    const node = nodes[index];

    if (node === undefined) continue;
    node.position.toArray(cells, index * NODE_CELLS);
    node.quaternion.toArray(cells, index * NODE_CELLS + 3);
    node.scale.toArray(cells, index * NODE_CELLS + 7);
    shown[index] = node.visible ? 1 : 0;
  }

  const mounted: Object3D[] = [];

  return {
    /** Puts the captured rest back and takes off the shapes mounted since (see {@link ShapeRest}). */
    restore(detach) {
      root.traverse((node) => {
        if (!known.has(node) && node.userData.mountedShape === true) {
          mounted.push(node);
        }
      });

      for (const node of mounted) {
        detach(node);
        node.removeFromParent();
      }
      mounted.length = 0;

      for (let index = 0; index < nodes.length; index += 1) {
        const node = nodes[index];

        if (node === undefined) continue;
        node.position.fromArray(cells, index * NODE_CELLS);
        node.quaternion.fromArray(cells, index * NODE_CELLS + 3);
        node.scale.fromArray(cells, index * NODE_CELLS + 7);
        node.visible = shown[index] === 1;
      }
    }
  };
};

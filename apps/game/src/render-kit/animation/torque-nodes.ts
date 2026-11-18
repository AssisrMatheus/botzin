// Dev only (T-028): the model-space matrix of every DTS node of a posed shape, as Torque keeps it in
// `TSShapeInstance::mNodeTransforms` (`ts/tsShapeInstance.h:207`), so the port's pose can be compared with a read of the
// original's node transform array. The converter writes each node's DTS index into glTF `extras.dtsNode`, which three.js
// keeps in `userData`.
import type { Object3D } from 'three/webgpu';

import { Matrix4, Quaternion } from 'three/webgpu';

/**
 * The converter's axis map (`tooling/dts-to-gltf/src/axes.ts` `Z_UP_TO_Y_UP`) as a matrix. It sits once on each root node's
 * transform, so a node's matrix in the model's frame is `map * torque`.
 */
const AXIS_MAP = new Matrix4().makeRotationFromQuaternion(
  new Quaternion(0, Math.SQRT1_2, Math.SQRT1_2, 0)
);

/**
 * Every node of `model` that carries a DTS index, with its matrix in Torque's model space as sixteen row-major numbers
 * (the order `MatrixF` prints). `model` is the scene the converter's glTF loaded, whose own transform is the frame the
 * node matrices are measured in.
 */
export const torqueNodeMatrices = (model: Object3D) => {
  model.updateWorldMatrix(true, true);

  const frame = model.matrixWorld.clone().invert();
  const unmap = AXIS_MAP.clone().invert();
  const nodes: Record<number, number[]> = {};

  /** Visits `node` and its descendants, but not another shape mounted below it (a weapon has nodes with the same indices). */
  const visit = (node: Object3D) => {
    if (node !== model && node.userData.mountedShape === true) {
      return;
    }

    const { dtsNode, dtsObject } = node.userData as {
      dtsNode?: unknown;
      dtsObject?: unknown;
    };

    // A mesh node records the DTS node its object hangs off in `dtsNode` too; only the skeleton's own nodes are matrices.
    if (typeof dtsNode === 'number' && dtsObject === undefined) {
      const matrix = unmap
        .clone()
        .multiply(frame)
        .multiply(node.matrixWorld)
        .toArray();

      // `Matrix4.toArray` is column-major; Torque prints rows.
      nodes[dtsNode] = Array.from({ length: 16 }, (_, at) => {
        const row = Math.floor(at / 4);
        const column = at % 4;

        return matrix[column * 4 + row] ?? 0;
      });
    }

    for (const child of node.children) {
      visit(child);
    }
  };

  visit(model);

  return nodes;
};

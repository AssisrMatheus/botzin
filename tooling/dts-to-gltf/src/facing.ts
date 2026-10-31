import type { Node, Root } from '@gltf-transform/core';

/** Cosine a node's forward axis must reach with +Z; the stock eye nodes are tilted by up to about 25 degrees. */
const MIN_FORWARD_COSINE = 0.9;

/** Offsets shorter than this (metres) carry no direction. */
const MIN_OFFSET = 1e-3;

/** Determinant and orthonormality tolerance for a proper rotation. */
const ROTATION_TOLERANCE = 1e-4;

/** One failed facing check. */
export type FacingFailure = { readonly check: string; readonly detail: string };

/** Result of the facing checks on one converted shape. */
export type FacingReport = {
  /** Number of `cam` nodes (their forward direction is the camera's own, so only counted). */
  readonly camNodes: number;
  /** Number of `eye` nodes whose forward axis and offset were checked. */
  readonly eyeNodes: number;
  readonly failures: readonly FacingFailure[];
};

/** The 3x3 block of a column-major 4x4 matrix as three column vectors. */
const columns = (matrix: readonly number[]) =>
  [0, 4, 8].map((start) => [
    matrix[start] ?? 0,
    matrix[start + 1] ?? 0,
    matrix[start + 2] ?? 0
  ]);

/** Whether the nodes sit in the DTS hierarchy under the glTF scene root, i.e. have no DTS-node parent. */
const isRootNode = (node: Node) => {
  const parent = node.getParentNode();

  return !parent || typeof extraDtsNode(parent) !== 'number';
};

/** Reads `extras.dtsNode` defensively. */
const extraDtsNode = (node: Node) => {
  const extras = node.getExtras();

  return typeof extras === 'object' &&
    'dtsNode' in extras &&
    typeof extras.dtsNode === 'number'
    ? extras.dtsNode
    : undefined;
};

/**
 * Checks the axis conversion of one converted shape against the rule `(x, y, z) -> (-x, z, y)` (Torque +Y forward
 * becomes glTF +Z): every DTS root node's world matrix is a proper rotation (determinant +1, orthonormal, so no
 * mirroring), and every `eye` node's local +Y axis (the engine's view direction, matrix column 1) and its offset from
 * the root node (when it has one) point along +Z with +Y up.
 */
export const checkFacing = (root: Root): FacingReport => {
  const failures: FacingFailure[] = [];
  const dtsNodes = root
    .listNodes()
    .filter((node) => extraDtsNode(node) !== undefined);
  const roots = dtsNodes.filter(isRootNode);
  let eyeNodes = 0;
  let camNodes = 0;

  for (const node of roots) {
    const [x = [], y = [], z = []] = columns(node.getWorldMatrix());
    const lengths = [x, y, z].map((axis) => Math.hypot(...axis));
    const determinant =
      (x[0] ?? 0) * ((y[1] ?? 0) * (z[2] ?? 0) - (y[2] ?? 0) * (z[1] ?? 0)) -
      (y[0] ?? 0) * ((x[1] ?? 0) * (z[2] ?? 0) - (x[2] ?? 0) * (z[1] ?? 0)) +
      (z[0] ?? 0) * ((x[1] ?? 0) * (y[2] ?? 0) - (x[2] ?? 0) * (y[1] ?? 0));

    if (
      Math.abs(determinant - 1) > ROTATION_TOLERANCE ||
      lengths.some((length) => Math.abs(length - 1) > ROTATION_TOLERANCE)
    ) {
      failures.push({
        check: 'proper-rotation',
        detail: `root node ${node.getName()} has determinant ${determinant.toFixed(4)}, axis lengths ${lengths.map((length) => length.toFixed(4)).join(',')}`
      });
    }
  }

  const rootNode = roots[0];
  const rootPosition = rootNode?.getWorldTranslation() ?? [0, 0, 0];

  for (const node of dtsNodes) {
    const name = node.getName().toLowerCase();

    if (name === 'cam') {
      camNodes++;
    }

    if (name !== 'eye') {
      continue;
    }

    eyeNodes++;

    const forward = columns(node.getWorldMatrix())[1] ?? [0, 0, 0];
    const cosine = (forward[2] ?? 0) / (Math.hypot(...forward) || 1);

    if (cosine < MIN_FORWARD_COSINE) {
      failures.push({
        check: 'eye-forward',
        detail: `eye forward axis is (${forward.map((value) => value.toFixed(2)).join(',')}); its +Z cosine ${cosine.toFixed(2)} is below ${String(MIN_FORWARD_COSINE)}`
      });
    }

    const position = node.getWorldTranslation();
    const offset = position.map(
      (value, axis) => value - (rootPosition[axis] ?? 0)
    );
    const horizontal = Math.hypot(offset[0] ?? 0, offset[2] ?? 0);

    // A shape whose eye sits over the root (the missile) has no forward offset to test.
    if (horizontal > MIN_OFFSET && (offset[2] ?? 0) <= 0) {
      failures.push({
        check: 'eye-offset',
        detail: `eye offset from root is (${offset.map((value) => value.toFixed(3)).join(',')}), expected +Z (forward)`
      });
    }

    if ((offset[1] ?? 0) <= 0 && horizontal > MIN_OFFSET) {
      failures.push({
        check: 'eye-up',
        detail: `eye offset from root is (${offset.map((value) => value.toFixed(3)).join(',')}), expected +Y (up)`
      });
    }
  }

  return { camNodes, eyeNodes, failures };
};

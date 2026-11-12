// `fxShapeReplicator` shapes drawn instanced (T-230). The positions come from the simulation module (the placement rule
// of `CreateShapes`, `bin:0x4f9f90`, ported in `packages/sim/src/replicator.rs`): the shell only turns each record into
// an instance matrix and gives every shape and material one draw.
import {
  Group,
  InstancedMesh,
  Matrix4,
  Mesh,
  type Object3D
} from 'three/webgpu';

/**
 * Floats per replica record the simulation hands out (`REPLICA_FLOATS` in `packages/sim/src/replicator.rs`): the
 * replicator's index, the Torque object-to-world matrix as 3 rows of 4 (`mObjToWorld`, rotation and translation), the
 * scale, and a zero.
 */
export const REPLICA_FLOATS = 17;

/** A replicator of the content pack, as far as the draw needs it. */
export type ReplicatorEntry = {
  /** `shapeFile` without `~/data/shapes/`, as the content writes it (`Rocks/Rock1/rock1.dts`). */
  readonly shape: string;
};

/** Indicates that the replica records or the models do not fit the content. */
export class ReplicatedShapesError extends Error {
  readonly name = 'ReplicatedShapesError';
}

/**
 * Writes the three.js matrix of one replica into `target`, allocation-free. Torque is `(x, y, z)` with `z` up and the
 * scene is `(x, z, -y)` (`placeStatic`); a point of the shape goes through the shape's own scale, then `mObjToWorld`, so the
 * holder's matrix is `P * [A | t] * S * P^-1` with `P` the axis change. The converted models face the other way, which
 * the static draw fixes with `model.rotation.y = PI` (`match-statics.ts`), so the same half turn follows here.
 */
export const replicaMatrix = (
  floats: Float32Array,
  index: number,
  target: Matrix4
) => {
  const at = index * REPLICA_FLOATS + 1;
  const [a, b, c, tx, d, e, f, ty, g, h, i, tz, sx, sy, sz] = [
    floats[at] ?? 0,
    floats[at + 1] ?? 0,
    floats[at + 2] ?? 0,
    floats[at + 3] ?? 0,
    floats[at + 4] ?? 0,
    floats[at + 5] ?? 0,
    floats[at + 6] ?? 0,
    floats[at + 7] ?? 0,
    floats[at + 8] ?? 0,
    floats[at + 9] ?? 0,
    floats[at + 10] ?? 0,
    floats[at + 11] ?? 0,
    floats[at + 12] ?? 1,
    floats[at + 13] ?? 1,
    floats[at + 14] ?? 1
  ];
  // Rows of `P * R * S * P^-1` (three.js `set` takes row-major arguments): `P` maps `(x, y, z)` to `(x, z, -y)`, so row 0 is
  // Torque's row 0, row 1 is Torque's row 2 and row 2 is Torque's row 1 negated, and the columns permute the same way.
  // The scale multiplies the columns of `R` (the shape's own axes) before the permutation.
  return target.set(
    a * sx,
    c * sz,
    -b * sy,
    tx,
    g * sx,
    i * sz,
    -h * sy,
    tz,
    -d * sx,
    -f * sz,
    e * sy,
    -ty,
    0,
    0,
    0,
    1
  );
};

/** What a model node is: its DTS detail size when it is a visual mesh, else nothing. */
const visualSize = (node: Object3D) => {
  const { dtsDetailSize, role } = node.userData as Record<string, unknown>;

  return role === 'visual' && typeof dtsDetailSize === 'number'
    ? dtsDetailSize
    : undefined;
};

/** The meshes of a model's largest visual detail level: one per material. */
const largestDetailMeshes = (model: Object3D) => {
  const meshes: { readonly mesh: Mesh; readonly size: number }[] = [];

  model.updateMatrixWorld(true);
  model.traverse((node) => {
    const size = visualSize(node);

    if (node instanceof Mesh && size !== undefined && size > 0) {
      meshes.push({ mesh: node as Mesh, size });
    }
  });
  const largest = Math.max(0, ...meshes.map(({ size }) => size));

  return meshes.filter(({ size }) => size === largest).map(({ mesh }) => mesh);
};

/** The half turn the converted models need (`match-statics.ts`: `model.rotation.y = Math.PI`) as a matrix. */
const HALF_TURN = new Matrix4().makeRotationY(Math.PI);

/**
 * Builds the instanced draw of a map's replicated shapes: for every shape one `InstancedMesh` per material of its largest
 * visual detail level, with an instance for every replica of every replicator that names the shape. `models` holds the
 * converted model of each shape key; geometry and materials are shared with it, so the caller owns them and
 * `dispose` frees only the instance buffers. The detail level is fixed at the largest (`HYPOTHESIS`: the engine chooses a
 * level per object per frame, `tsStatic.cc:127`; an instanced draw cannot, and rocks at the map edge are far smaller).
 * Nothing is allocated after this returns.
 */
export const createReplicatedShapes = (
  replicators: readonly ReplicatorEntry[],
  floats: Float32Array,
  models: ReadonlyMap<string, Object3D>
) => {
  if (floats.length % REPLICA_FLOATS !== 0)
    return new ReplicatedShapesError('replica records are not whole');
  const count = floats.length / REPLICA_FLOATS;
  const perShape = new Map<string, number[]>();

  for (let index = 0; index < count; index += 1) {
    const replicator = replicators[floats[index * REPLICA_FLOATS] ?? -1];

    if (replicator === undefined)
      return new ReplicatedShapesError('replica names an unknown replicator');
    const known = perShape.get(replicator.shape);

    if (known) known.push(index);
    else perShape.set(replicator.shape, [index]);
  }
  const group = new Group();
  const batches: InstancedMesh[] = [];
  const holder = new Matrix4();
  const instance = new Matrix4();

  for (const [shape, indices] of perShape) {
    const model = models.get(shape);

    if (!model) return new ReplicatedShapesError(`no model for ${shape}`);
    for (const mesh of largestDetailMeshes(model)) {
      const batch = new InstancedMesh(
        mesh.geometry,
        mesh.material,
        indices.length
      );

      batch.name = shape;
      for (const [slot, index] of indices.entries()) {
        // The model's own transform of the mesh (it sits under the model root), then the half turn, then the replica.
        instance
          .multiplyMatrices(replicaMatrix(floats, index, holder), HALF_TURN)
          .multiply(mesh.matrixWorld);
        batch.setMatrixAt(slot, instance);
      }
      batch.instanceMatrix.needsUpdate = true;
      group.add(batch);
      batches.push(batch);
    }
  }

  /** Removes the draws and frees their instance buffers; the shared geometry and materials stay with the models. */
  const dispose = () => {
    for (const batch of batches) {
      batch.removeFromParent();
      batch.dispose();
    }
    batches.length = 0;
  };

  return { batches, dispose, group };
};

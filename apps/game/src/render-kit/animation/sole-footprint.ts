// T-534: where a bot's soles are, read once per bot shape from its skinned body, for the ground drop (`ground-drop.ts`).
// The samples are the four corners of each foot's sole rectangle, body-local in Torque axes at yaw 0: a data-driven
// footprint (each shape's own feet, `Bip01 L/R Foot` and their children by each vertex's heaviest bone, the same split as
// `debug/foot-ground.ts`), never a code constant per bot. The rectangle bounds the sole's vertices, so on a planar
// ground its uphill corner is never nearer the ground than the nearest real vertex: the drop keeps the sole at or over its
// clearance. Action path only (once per shape): it allocates.
import type { Bone, Object3D } from 'three/webgpu';

import { Matrix4, SkinnedMesh, Vector3 } from 'three/webgpu';

/** Samples per foot: the sole rectangle's corners. */
const CORNERS = 4;

/** Sole samples of both feet. */
export const SOLE_SAMPLES = CORNERS * 2;

/**
 * Vertices of a foot within this of its lowest are its sole, metres. The converted soles are flat to under 3 mm in the
 * idle pose (`work/t-531/port-findings.md` cause 3); the band keeps the ankle and the toe cap out of the rectangle.
 */
const SOLE_BAND = 0.02;

/** The skeleton bones under (and including) every bone whose name matches `pattern`, as indices. */
const footBones = (mesh: SkinnedMesh, pattern: RegExp) => {
  const { bones } = mesh.skeleton;
  const found = new Set<number>();
  const roots = bones.filter((bone) => pattern.test(bone.name));

  bones.forEach((bone: Bone, index) => {
    for (let node: null | Object3D = bone; node !== null; node = node.parent) {
      if (roots.includes(node as Bone)) {
        found.add(index);

        return;
      }
    }
  });

  return found;
};

/** Whether a node and every parent up to the root are visible (the shown detail level). */
const shown = (node: Object3D) => {
  for (let at: null | Object3D = node; at !== null; at = at.parent) {
    if (!at.visible) return false;
  }

  return true;
};

/**
 * Reads the sole samples of a posed bot: `holder` is its drawn object (its transform is undone), `model` the skinned
 * shape under it. Returns `SOLE_SAMPLES` x y z triples (left foot's four corners, then the right's), or `undefined` when
 * the shape has no skinned feet. Call it with the bot standing in its idle pose: the samples are its rest footprint.
 */
export const readSoleFootprint = (holder: Object3D, model: Object3D) => {
  holder.updateWorldMatrix(true, true);

  let mesh: SkinnedMesh | undefined;
  let most = -1;

  model.traverse((node) => {
    if (!(node instanceof SkinnedMesh) || !shown(node)) return;

    const candidate = node as SkinnedMesh;
    const count = candidate.geometry.attributes.position?.count ?? 0;

    if (count > most) {
      most = count;
      mesh = candidate;
    }
  });

  if (mesh === undefined) return undefined;

  const skinned: SkinnedMesh = mesh;

  skinned.skeleton.update();

  const toHolder = new Matrix4().copy(holder.matrixWorld).invert();
  const left = footBones(skinned, /L[ _]Foot$/i);
  const right = footBones(skinned, /R[ _]Foot$/i);
  const { position, skinIndex, skinWeight } = skinned.geometry.attributes;

  if (
    position === undefined ||
    skinIndex === undefined ||
    skinWeight === undefined
  ) {
    return undefined;
  }

  // Body-local Torque points per foot: x, y, z.
  const feet: [number[], number[]] = [[], []];
  const vertex = new Vector3();

  for (let i = 0; i < position.count; i += 1) {
    let best = -1;
    let weight = -1;

    for (let k = 0; k < 4; k += 1) {
      const w = skinWeight.getComponent(i, k);

      if (w > weight) {
        weight = w;
        best = skinIndex.getComponent(i, k);
      }
    }

    const foot = left.has(best) ? feet[0] : right.has(best) ? feet[1] : null;

    if (foot === null) continue;

    skinned.getVertexPosition(i, vertex);
    vertex.applyMatrix4(skinned.matrixWorld).applyMatrix4(toHolder);
    // Scene (x, y up, z south) to Torque (x, y north, z up).
    foot.push(vertex.x, -vertex.z, vertex.y);
  }

  if (feet[0].length === 0 || feet[1].length === 0) return undefined;

  const out = new Float64Array(SOLE_SAMPLES * 3);

  feet.forEach((points, side) => {
    let low = Number.POSITIVE_INFINITY;

    for (let i = 2; i < points.length; i += 3) {
      low = Math.min(low, points[i] ?? low);
    }

    let minX = Number.POSITIVE_INFINITY;
    let maxX = Number.NEGATIVE_INFINITY;
    let minY = Number.POSITIVE_INFINITY;
    let maxY = Number.NEGATIVE_INFINITY;

    for (let i = 0; i < points.length; i += 3) {
      if ((points[i + 2] ?? low) > low + SOLE_BAND) continue;

      const x = points[i] ?? 0;
      const y = points[i + 1] ?? 0;

      minX = Math.min(minX, x);
      maxX = Math.max(maxX, x);
      minY = Math.min(minY, y);
      maxY = Math.max(maxY, y);
    }

    const corners = [minX, minY, maxX, minY, maxX, maxY, minX, maxY];

    for (let c = 0; c < CORNERS; c += 1) {
      const at = (side * CORNERS + c) * 3;

      out[at] = corners[c * 2] ?? 0;
      out[at + 1] = corners[c * 2 + 1] ?? 0;
      out[at + 2] = low;
    }
  });

  return out;
};

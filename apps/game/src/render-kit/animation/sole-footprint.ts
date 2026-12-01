// T-534, T-535: where a bot's soles are, for the ground drop (`ground-drop.ts`) and the leg solve (`foot-ik.ts`). The
// samples are read once per shape from the skinned body's BIND data (its geometry, skin weights, `bindMatrix` and the
// skeleton's inverse bind matrices), never from a posed frame, so every page load and every idle phase gives the same
// samples (attempt 1 of T-535 read them from whichever idle frame the bot was in: the same left sole was a 0.24 x 0.06 m
// rectangle in one load and a single point in another). Each sample is kept in its foot bone's own frame; each frame the
// caller moves it through that bone's current world matrix, so the drop and the solve read the feet as posed now.
//
// Data-driven: a foot is `<side> Foot` and its children by each vertex's heaviest bone (the rig's naming pattern, the
// same split as `debug/foot-ground.ts`); the sole is the foot's vertices within `SOLE_BAND` of its lowest along the
// body's up in the bind pose, and the samples are that sole's extreme points in `SOLE_CORNERS` directions about its long
// axis. Nothing is typed per bot. Action path only (once per shape): `readSoleRig` allocates; `soleSamplesFromBind` is
// pure.
import type { Bone } from 'three/webgpu';

import { Matrix4, Object3D, SkinnedMesh, Vector3 } from 'three/webgpu';

/** Samples per foot: the sole's extreme points in this many directions (every 45 degrees about the sole's long axis). */
export const SOLE_CORNERS = 8;

/** Sole samples of both feet. */
export const SOLE_SAMPLES = SOLE_CORNERS * 2;

/**
 * Vertices of a foot within this of its lowest along the bind pose's up are its sole, metres. The converted soles are flat
 * to under 3 mm (`work/t-531/port-findings.md` cause 3); the band keeps the ankle and the toe cap out of the sole.
 */
const SOLE_BAND = 0.02;

/** The bind hips-to-feet direction snaps to the nearest bind axis within this, radians (20 degrees). */
const SNAP = (20 * Math.PI) / 180;

/** A shape's sole samples in each foot bone's frame (read once per shape from the bind data). */
export type SoleRig = {
  /** `SOLE_CORNERS` x y z per foot (left then right), in that foot bone's local frame. */
  readonly corners: Float64Array;
  /** The body's up in each foot bone's frame at bind (left then right): the sole's normal. */
  readonly normals: Float64Array;
};

/**
 * The pure part. `positions` are the vertices in bind space (x y z each; the geometry through `bindMatrix`), `owner` each
 * vertex's foot (0 left, 1 right, anything else none), `inverses` each foot bone's inverse bind matrix (16 column-major
 * numbers, left then right, 32 in all) and `up` the body's up in bind space. Returns the rig, or `undefined` when a foot
 * has no vertex. Deterministic: the same data gives the same samples (ties keep the first vertex).
 */
export const soleSamplesFromBind = (
  positions: ArrayLike<number>,
  owner: ArrayLike<number>,
  inverses: ArrayLike<number>,
  up: readonly [number, number, number]
): SoleRig | undefined => {
  const ul = Math.hypot(up[0], up[1], up[2]) || 1;
  const ux = up[0] / ul;
  const uy = up[1] / ul;
  const uz = up[2] / ul;
  const corners = new Float64Array(SOLE_SAMPLES * 3);
  const normals = new Float64Array(6);
  const count = owner.length;

  for (let side = 0; side < 2; side += 1) {
    let low = Number.POSITIVE_INFINITY;

    for (let i = 0; i < count; i += 1) {
      if (owner[i] !== side) continue;

      const h =
        (positions[i * 3] ?? 0) * ux +
        (positions[i * 3 + 1] ?? 0) * uy +
        (positions[i * 3 + 2] ?? 0) * uz;

      if (h < low) low = h;
    }

    if (low === Number.POSITIVE_INFINITY) return undefined;

    // The sole: the foot's vertices within the band of its lowest. Its centre and long axis in the plane across `up`.
    const sole: number[] = [];
    let cx = 0;
    let cy = 0;
    let cz = 0;

    for (let i = 0; i < count; i += 1) {
      if (owner[i] !== side) continue;

      const x = positions[i * 3] ?? 0;
      const y = positions[i * 3 + 1] ?? 0;
      const z = positions[i * 3 + 2] ?? 0;

      if (x * ux + y * uy + z * uz > low + SOLE_BAND) continue;

      sole.push(i);
      cx += x;
      cy += y;
      cz += z;
    }

    cx /= sole.length;
    cy /= sole.length;
    cz /= sole.length;

    // A first axis across `up` (whichever of x or z is less along it), then the second.
    const [ax0, ay0, az0] = Math.abs(ux) < 0.9 ? [1, 0, 0] : [0, 0, 1];
    const d0 = ax0 * ux + ay0 * uy + az0 * uz;
    let e1x = ax0 - d0 * ux;
    let e1y = ay0 - d0 * uy;
    let e1z = az0 - d0 * uz;
    const l1 = Math.hypot(e1x, e1y, e1z) || 1;

    e1x /= l1;
    e1y /= l1;
    e1z /= l1;

    const e2x = uy * e1z - uz * e1y;
    const e2y = uz * e1x - ux * e1z;
    const e2z = ux * e1y - uy * e1x;
    // The sole's long axis: the principal direction of its spread in that plane (2 x 2 covariance).
    let sxx = 0;
    let sxy = 0;
    let syy = 0;

    for (const i of sole) {
      const rx = (positions[i * 3] ?? 0) - cx;
      const ry = (positions[i * 3 + 1] ?? 0) - cy;
      const rz = (positions[i * 3 + 2] ?? 0) - cz;
      const a = rx * e1x + ry * e1y + rz * e1z;
      const b = rx * e2x + ry * e2y + rz * e2z;

      sxx += a * a;
      sxy += a * b;
      syy += b * b;
    }

    const angle = 0.5 * Math.atan2(2 * sxy, sxx - syy);
    const inverse = side * 16;

    for (let k = 0; k < SOLE_CORNERS; k += 1) {
      const theta = angle + (k * 2 * Math.PI) / SOLE_CORNERS;
      const c = Math.cos(theta);
      const s = Math.sin(theta);
      const dx = c * e1x + s * e2x;
      const dy = c * e1y + s * e2y;
      const dz = c * e1z + s * e2z;
      let best = -1;
      let most = Number.NEGATIVE_INFINITY;

      for (const i of sole) {
        const reach =
          (positions[i * 3] ?? 0) * dx +
          (positions[i * 3 + 1] ?? 0) * dy +
          (positions[i * 3 + 2] ?? 0) * dz;

        // 0.1 mm: equal reaches keep the first vertex, so float noise never picks another one.
        if (reach > most + 1e-4) {
          most = reach;
          best = i;
        }
      }

      const x = positions[best * 3] ?? 0;
      const y = positions[best * 3 + 1] ?? 0;
      const z = positions[best * 3 + 2] ?? 0;
      const at = (side * SOLE_CORNERS + k) * 3;

      for (let r = 0; r < 3; r += 1) {
        corners[at + r] =
          (inverses[inverse + r] ?? 0) * x +
          (inverses[inverse + 4 + r] ?? 0) * y +
          (inverses[inverse + 8 + r] ?? 0) * z +
          (inverses[inverse + 12 + r] ?? 0);
      }
    }

    // Up through the inverse bind's rotation: the sole's normal in the foot's frame.
    let nx = 0;
    let ny = 0;
    let nz = 0;

    nx =
      (inverses[inverse] ?? 0) * ux +
      (inverses[inverse + 4] ?? 0) * uy +
      (inverses[inverse + 8] ?? 0) * uz;
    ny =
      (inverses[inverse + 1] ?? 0) * ux +
      (inverses[inverse + 5] ?? 0) * uy +
      (inverses[inverse + 9] ?? 0) * uz;
    nz =
      (inverses[inverse + 2] ?? 0) * ux +
      (inverses[inverse + 6] ?? 0) * uy +
      (inverses[inverse + 10] ?? 0) * uz;

    const nl = Math.hypot(nx, ny, nz) || 1;

    normals[side * 3] = nx / nl;
    normals[side * 3 + 1] = ny / nl;
    normals[side * 3 + 2] = nz / nl;
  }

  return { corners, normals };
};

/** A short, stable hash of a rig's samples (to 0.1 mm), for the harness's `DROP` line: equal loads print equal hashes. */
export const soleRigHash = (rig: SoleRig) => {
  let hash = 0x811c9dc5;

  for (const value of [...rig.corners, ...rig.normals]) {
    const q = Math.round(value * 10_000);

    hash = Math.imul(hash ^ (q & 0xffff), 0x01000193) >>> 0;
    hash = Math.imul(hash ^ ((q >>> 16) & 0xffff), 0x01000193) >>> 0;
  }

  return hash.toString(16).padStart(8, '0');
};

/** The index of the skeleton bone whose name matches `pattern`, and every bone under it. */
const footBones = (mesh: SkinnedMesh, pattern: RegExp) => {
  const { bones } = mesh.skeleton;
  const root = bones.findIndex((bone) => pattern.test(bone.name));
  const found = new Set<number>();

  if (root < 0) return { found, root };

  const top = bones[root];

  bones.forEach((bone: Bone, index) => {
    for (let node: null | Object3D = bone; node !== null; node = node.parent) {
      if (node === top) {
        found.add(index);

        return;
      }
    }
  });

  return { found, root };
};

/** The rig's foot bones by name (a Biped's `Bip01 L Foot`, `Bip01 R Foot`), left then right. */
export const FOOT_BONES = [/L[ _]Foot$/i, /R[ _]Foot$/i] as const;

/**
 * Reads a shape's sole rig from the skinned mesh under `model` with the most vertices (every detail level, shown or not,
 * so the choice never depends on the eye). Returns `undefined` for a shape without a skinned mesh or without both foot
 * bones. Any pose: only bind data is read.
 */
export const readSoleRig = (model: Object3D): SoleRig | undefined => {
  let mesh: SkinnedMesh | undefined;
  let most = -1;

  model.traverse((node) => {
    if (!(node instanceof SkinnedMesh)) return;

    const candidate = node as SkinnedMesh;
    const count = candidate.geometry.attributes.position?.count ?? 0;

    if (count > most) {
      most = count;
      mesh = candidate;
    }
  });

  if (mesh === undefined) return undefined;

  const skinned: SkinnedMesh = mesh;
  const { position, skinIndex, skinWeight } = skinned.geometry.attributes;

  if (
    position === undefined ||
    skinIndex === undefined ||
    skinWeight === undefined
  )
    return undefined;

  const left = footBones(skinned, FOOT_BONES[0]);
  const right = footBones(skinned, FOOT_BONES[1]);
  const leftInverse = skinned.skeleton.boneInverses[left.root];
  const rightInverse = skinned.skeleton.boneInverses[right.root];

  if (leftInverse === undefined || rightInverse === undefined) return undefined;

  const positions = new Float64Array(position.count * 3);
  const owner = new Int8Array(position.count).fill(-1);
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

    owner[i] = left.found.has(best) ? 0 : right.found.has(best) ? 1 : -1;
    vertex.fromBufferAttribute(position, i).applyMatrix4(skinned.bindMatrix);
    positions[i * 3] = vertex.x;
    positions[i * 3 + 1] = vertex.y;
    positions[i * 3 + 2] = vertex.z;
  }

  // The body's up in bind space: from the feet's bind origins to the thighs' (the skeleton's root bone where a rig has no
  // thigh in its skin), snapped to the nearest bind axis within `SNAP`. Bind space is the shape's own space (Torque +z up:
  // the converter keeps mesh data in shape space and puts its axis turn on the root node, `tooling/dts-to-gltf/src/axes.ts`);
  // on the ten bots the vector is 0.0-1.2 degrees from +z, 7.9 on botg2_02 (`work/t-531/after-ik/a2/bind-up.log`).
  const { boneInverses, bones } = skinned.skeleton;
  /** A bone's origin in bind space (the translation of its inverse bind matrix's inverse). */
  const bindOrigin = (index: number, out: Vector3) =>
    out.setFromMatrixPosition(
      new Matrix4().copy(boneInverses[index] ?? new Matrix4()).invert()
    );
  const hips = new Vector3();
  const feet = new Vector3();
  const point = new Vector3();
  const thighs = [/L[ _]Thigh$/i, /R[ _]Thigh$/i].map((pattern) =>
    bones.findIndex((bone) => pattern.test(bone.name))
  );
  const rootBone = bones.findIndex(
    (bone) =>
      !(bone.parent instanceof Object3D && bones.includes(bone.parent as Bone))
  );

  for (const index of thighs[0] !== undefined &&
  thighs[0] >= 0 &&
  thighs[1] !== undefined &&
  thighs[1] >= 0
    ? thighs
    : [rootBone, rootBone]) {
    hips.add(bindOrigin(index, point));
  }
  feet.add(bindOrigin(left.root, point)).add(bindOrigin(right.root, point));

  const up = hips.sub(feet).normalize();
  const axis = [Math.abs(up.x), Math.abs(up.y), Math.abs(up.z)];
  const major = axis.indexOf(Math.max(...axis));

  if ((axis[major] ?? 0) >= Math.cos(SNAP)) {
    const sign = Math.sign(up.getComponent(major));

    up.set(0, 0, 0).setComponent(major, sign);
  }

  const inverses = new Float64Array(32);

  inverses.set(leftInverse.elements, 0);
  inverses.set(rightInverse.elements, 16);

  return soleSamplesFromBind(positions, owner, inverses, [up.x, up.y, up.z]);
};

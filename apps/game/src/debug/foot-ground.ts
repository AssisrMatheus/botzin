// T-532: the foot-to-ground measurement of one drawn bot, for `e2e/foot-ground.ts`. Debug builds only: the match seam
// that calls it is imported behind `DEBUG_BUILD` (INV-LEVERS-002). It reads what is drawn (the skinned body at its
// current pose, the drawn terrain level of detail, the interiors and the statics' visual meshes) and what the simulation
// collides with (its ray over terrain and statics, and its terrain-only ray), and returns both in Torque axes, so the
// harness can say where a gap comes from. It decides no rule and changes nothing it reads.
import type { Object3D } from 'three/webgpu';

import { Raycaster, SkinnedMesh, Vector3 } from 'three/webgpu';

/** What the reading needs from the match. */
export type FootGroundDeps = Readonly<{
  /** The bot's holder in the scene (its drawn object), or undefined. */
  holder: Object3D | undefined;
  /** Drawn interiors. */
  interiors: Object3D;
  /** The simulation's ray over terrain and statics: fraction of `from -> to`, `-1` for none. */
  rayT: (from: TorquePoint, to: TorquePoint) => number;
  /**
   * T-535: the ground drop's sole samples in each foot bone's frame (`SOLE_CORNERS` x y z per foot, left then right,
   * `sole-footprint.ts`), or undefined; each is read where the drawn pose puts it, with the drawn ground under it.
   */
  soleSamples?: Float64Array;
  /** Drawn statics (only their visual nodes are hit). */
  statics: Object3D;
  /** The drawn terrain mesh, if the map has one. */
  terrain: Object3D | undefined;
  /** The simulation's terrain-only ray: fraction of `from -> to`, `-1` for none. */
  terrainT: (from: TorquePoint, to: TorquePoint) => number;
}>;

/** The lowest drawn vertex of one foot, and the ground under it. */
export type FootReading = {
  /** The simulation's ground under the vertex (terrain and statics, `botzin_sim_cast_ray`), `null` for none. */
  collisionGround: null | number;
  /** The simulation's terrain alone under the vertex (`botzin_sim_cast_terrain_ray`), `null` for none. */
  collisionTerrain: null | number;
  /** The drawn ground under the vertex (highest visible terrain, interior or static surface), `null` for none. */
  drawnGround: null | number;
  /** What the drawn ray hit: `terrain`, `interior`, `static` or `none`. */
  drawnSurface: string;
  /** The lowest skinned vertex of the foot, world (Torque) position. */
  lowest: TorquePoint;
  /**
   * The foot vertex nearest the simulation's ground straight under it (least `z - ground`; on a slope the uphill edge
   * of the sole, not the lowest vertex): the vertex, the grounds under it and both clearances. `null` with no ground.
   */
  nearest: null | {
    collisionClearance: number;
    collisionGround: number;
    drawnClearance: null | number;
    drawnGround: null | number;
    point: TorquePoint;
  };
  /** Vertices counted as this foot. */
  vertices: number;
};

/** A Torque-axes point: x east, y north, z up. */
export type TorquePoint = [number, number, number];

/** Scene (y up, z south) to Torque. */
const torque = (v: Vector3): TorquePoint => [v.x, -v.z, v.y];

/** How far above a point the downward rays start, and how far below they end, metres. */
const RAY_UP = 4;
const RAY_DOWN = 30;

/** Bone indices of the bone named like `pattern` and every bone under it. */
const footBones = (mesh: SkinnedMesh, pattern: RegExp) => {
  const { bones } = mesh.skeleton;
  const root = bones.find((bone) => pattern.test(bone.name));
  const set = new Set<number>();

  if (root === undefined) return set;

  root.traverse((node) => {
    const index = bones.indexOf(node as (typeof bones)[number]);

    if (index >= 0) set.add(index);
  });

  return set;
};

/** Whether a node and all its ancestors are visible. */
const shown = (node: Object3D) => {
  for (let at: null | Object3D = node; at !== null; at = at.parent) {
    if (!at.visible) return false;
  }

  return true;
};

/** The visible meshes under `root`, filtered. */
const visibleMeshes = (
  root: Object3D | undefined,
  keep: (node: Object3D) => boolean = () => true
) => {
  const out: Object3D[] = [];

  root?.traverseVisible((node) => {
    if ((node as { isMesh?: boolean }).isMesh === true && keep(node))
      out.push(node);
  });

  return out;
};

/**
 * Reads, for each foot (`Bip01 L Foot` and `Bip01 R Foot` with their children, by each vertex's heaviest bone), the
 * lowest skinned vertex of the visible detail level, and the drawn and collision ground under it.
 */
export const readFootGround = (deps: FootGroundDeps) => {
  const { holder } = deps;

  if (holder === undefined) return { error: 'no drawn bot' };

  holder.updateWorldMatrix(true, true);

  const skinned: SkinnedMesh[] = [];

  holder.traverse((node) => {
    if (node instanceof SkinnedMesh && shown(node))
      skinned.push(node as SkinnedMesh);
  });

  if (skinned.length === 0) return { error: 'no visible skinned mesh' };

  const feet = {
    left: {
      lowest: new Vector3(0, Infinity, 0),
      points: [] as number[],
      vertices: 0
    },
    right: {
      lowest: new Vector3(0, Infinity, 0),
      points: [] as number[],
      vertices: 0
    }
  };
  const body = new Vector3(0, Infinity, 0);
  const vertex = new Vector3();

  for (const mesh of skinned) {
    mesh.skeleton.update();

    const left = footBones(mesh, /L[ _]Foot$/i);
    const right = footBones(mesh, /R[ _]Foot$/i);
    const { position, skinIndex, skinWeight } = mesh.geometry.attributes;

    if (position === undefined) continue;

    for (let i = 0; i < position.count; i += 1) {
      mesh.getVertexPosition(i, vertex);
      vertex.applyMatrix4(mesh.matrixWorld);

      if (vertex.y < body.y) body.copy(vertex);

      if (skinIndex === undefined || skinWeight === undefined) continue;

      let best = -1;
      let weight = -1;

      for (let k = 0; k < 4; k += 1) {
        const w = skinWeight.getComponent(i, k);

        if (w > weight) {
          weight = w;
          best = skinIndex.getComponent(i, k);
        }
      }

      const foot = left.has(best)
        ? feet.left
        : right.has(best)
          ? feet.right
          : undefined;

      if (foot === undefined) continue;

      foot.vertices += 1;
      foot.points.push(vertex.x, vertex.y, vertex.z);

      if (vertex.y < foot.lowest.y) foot.lowest.copy(vertex);
    }
  }

  // The drawn terrain is a level-of-detail mesh refilled per frame: its bounds are refreshed before the ray.
  const terrainMeshes = visibleMeshes(deps.terrain);

  for (const mesh of terrainMeshes) {
    const { geometry } = mesh as unknown as {
      geometry: {
        computeBoundingBox: () => void;
        computeBoundingSphere: () => void;
      };
    };

    geometry.computeBoundingBox();
    geometry.computeBoundingSphere();
  }

  const interiorMeshes = visibleMeshes(deps.interiors);
  const staticMeshes = visibleMeshes(
    deps.statics,
    (node) => node.userData.role !== 'collision'
  );
  const targets = [...terrainMeshes, ...interiorMeshes, ...staticMeshes];
  /** What kind of drawn surface a hit object is. */
  const kind = (object: Object3D) =>
    terrainMeshes.includes(object)
      ? 'terrain'
      : interiorMeshes.includes(object)
        ? 'interior'
        : 'static';
  const raycaster = new Raycaster();
  /** The drawn ground under a scene point: the highest visible surface between 4 m over and 30 m under it. */
  const drawn = (at: Vector3) => {
    raycaster.set(
      new Vector3(at.x, at.y + RAY_UP, at.z),
      new Vector3(0, -1, 0)
    );
    raycaster.far = RAY_UP + RAY_DOWN;

    const hit = raycaster.intersectObjects(targets, false)[0];

    return hit === undefined
      ? { surface: 'none', z: null }
      : { surface: kind(hit.object), z: hit.point.y };
  };
  /** A simulation ray's ground under a Torque point. */
  const collide = (
    cast: (from: TorquePoint, to: TorquePoint) => number,
    [x, y, z]: TorquePoint
  ) => {
    const t = cast([x, y, z + RAY_UP], [x, y, z - RAY_DOWN]);

    return t < 0 ? null : z + RAY_UP - t * (RAY_UP + RAY_DOWN);
  };
  /** One foot's reading. */
  const read = (foot: (typeof feet)['left']): FootReading | null => {
    if (foot.vertices === 0) return null;

    const lowest = torque(foot.lowest);
    const ground = drawn(foot.lowest);
    let nearest: FootReading['nearest'] = null;
    const at = new Vector3();

    for (let i = 0; i < foot.points.length; i += 3) {
      at.set(
        foot.points[i] ?? 0,
        foot.points[i + 1] ?? 0,
        foot.points[i + 2] ?? 0
      );

      const point = torque(at);
      const below = collide(deps.rayT, point);

      if (below === null) continue;

      const clearance = point[2] - below;

      if (nearest === null || clearance < nearest.collisionClearance) {
        nearest = {
          collisionClearance: clearance,
          collisionGround: below,
          drawnClearance: null,
          drawnGround: null,
          point
        };
      }
    }

    if (nearest !== null) {
      const [x, y, z] = nearest.point;
      const under = drawn(new Vector3(x, z, -y));

      nearest.drawnGround = under.z;
      nearest.drawnClearance = under.z === null ? null : z - under.z;
    }

    return {
      collisionGround: collide(deps.rayT, lowest),
      collisionTerrain: collide(deps.terrainT, lowest),
      drawnGround: ground.z,
      drawnSurface: ground.surface,
      lowest,
      nearest,
      vertices: foot.vertices
    };
  };
  /** T-535: each sole sample where the drawn pose puts it (Torque), the drawn ground under it and its clearance. */
  const soles = (pattern: RegExp, side: number) => {
    const samples = deps.soleSamples;
    const bone = skinned[0]?.skeleton.bones.find((node) =>
      pattern.test(node.name)
    );

    if (samples === undefined || bone === undefined) return null;

    const count = samples.length / 6;
    const out: {
      clearance: null | number;
      drawnGround: null | number;
      point: TorquePoint;
    }[] = [];

    for (let c = 0; c < count; c += 1) {
      const at = (side * count + c) * 3;
      const point = new Vector3(
        samples[at] ?? 0,
        samples[at + 1] ?? 0,
        samples[at + 2] ?? 0
      ).applyMatrix4(bone.matrixWorld);
      const under = drawn(point);

      out.push({
        clearance: under.z === null ? null : point.y - under.z,
        drawnGround: under.z,
        point: torque(point)
      });
    }

    return out;
  };
  const origin = holder.getWorldPosition(new Vector3());
  const originTorque = torque(origin);
  const originGround = drawn(origin);

  return {
    bodyLowest: torque(body),
    /** The drawn object's origin (the interpolated, rendered bot position) and the grounds under it. */
    drawnOrigin: originTorque,
    left: read(feet.left),
    originCollisionGround: collide(deps.rayT, originTorque),
    originCollisionTerrain: collide(deps.terrainT, originTorque),
    originDrawnGround: originGround.z,
    originDrawnSurface: originGround.surface,
    right: read(feet.right),
    skinnedMeshes: skinned.map((mesh) => mesh.name),
    soles: {
      left: soles(/L[ _]Foot$/i, 0),
      right: soles(/R[ _]Foot$/i, 1)
    }
  };
};

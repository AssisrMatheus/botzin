import { buildTerrainGeometry } from '@botzin/terrain-view/terrain-mesh';
// The bake-only copy of the static world (ADR 0027 Decision 2, T-458): the terrain at full resolution from its heights
// (the drawn terrain is a level-of-detail mesh the camera rewrites, so its buffers are never read), and every opaque
// triangle under the static roots (statics, interiors) in world space, merged into one geometry the static BVH is
// built over. A drawn geometry is only read, never reordered or kept: no drawn index buffer changes (the BVH is built
// with `indirect: true` on this copy as well). Cut-outs (alpha-tested or transparent materials) are left out by
// default (`bake.cutouts`, ADR 0027 Decision 4). Runs at load, never per frame.
// spec: docs/modern-rendering/global-illumination.md#0-the-static-bvh
import {
  BufferAttribute,
  BufferGeometry,
  InstancedMesh,
  type Material,
  Matrix4,
  type Mesh,
  type Object3D,
  Vector3
} from 'three';

import type { TerrainBlock } from './ambient-grid.ts';

/** Whether a material is a cut-out or see-through: such triangles stay out of the BVH by default. */
export const isCutout = (material: Material) =>
  material.transparent || material.alphaTest > 0 || !material.depthWrite;

/** Merges world-space triangle geometries into one `position` + `index` geometry (32-bit indices). */
export const mergeTriangles = (geometries: readonly BufferGeometry[]) => {
  let vertices = 0;
  let indices = 0;

  for (const geometry of geometries) {
    const count = geometry.getAttribute('position').count;

    vertices += count;
    indices += geometry.index?.count ?? count;
  }

  const positions = new Float32Array(vertices * 3);
  const index = new Uint32Array(indices);
  let vertexBase = 0;
  let indexBase = 0;

  for (const geometry of geometries) {
    const position = geometry.getAttribute('position');

    for (let vertex = 0; vertex < position.count; vertex += 1) {
      positions[(vertexBase + vertex) * 3] = position.getX(vertex);
      positions[(vertexBase + vertex) * 3 + 1] = position.getY(vertex);
      positions[(vertexBase + vertex) * 3 + 2] = position.getZ(vertex);
    }

    if (geometry.index === null) {
      for (let at = 0; at < position.count; at += 1)
        index[indexBase + at] = vertexBase + at;
      indexBase += position.count;
    } else {
      for (let at = 0; at < geometry.index.count; at += 1) {
        index[indexBase + at] = vertexBase + geometry.index.getX(at);
      }
      indexBase += geometry.index.count;
    }

    vertexBase += position.count;
  }

  const merged = new BufferGeometry();

  merged.setAttribute('position', new BufferAttribute(positions, 3));
  merged.setIndex(new BufferAttribute(index, 1));

  return merged;
};

/** The terrain block at full resolution, in world (scene) space. */
// spec: docs/modern-rendering/global-illumination.md#0-the-static-bvh
export const terrainBakeGeometry = (block: TerrainBlock) => {
  const { indices, positions } = buildTerrainGeometry(
    block.heights,
    block.squareSize
  );

  // The mesh sits at scene (origin x, 0, -origin y) (`terrain-factory.ts`).
  for (let at = 0; at < positions.length; at += 3) {
    positions[at] = (positions[at] ?? 0) + block.origin[0];
    positions[at + 2] = (positions[at + 2] ?? 0) - block.origin[1];
  }

  const geometry = new BufferGeometry();

  geometry.setAttribute('position', new BufferAttribute(positions, 3));
  geometry.setIndex(new BufferAttribute(indices, 1));

  return geometry;
};

const scratch = new Vector3();
const instance = new Matrix4();
const world = new Matrix4();

/** One mesh's opaque triangles (or every triangle with `cutouts: 'solid'`) through `matrix`, as world-space geometry. */
const meshTriangles = (
  mesh: Mesh,
  matrix: Matrix4,
  cutouts: 'exclude' | 'solid'
): BufferGeometry | undefined => {
  const source = mesh.geometry;
  const position = source.getAttribute('position') as
    BufferAttribute | undefined;

  if (position === undefined) return undefined;

  const materials = Array.isArray(mesh.material)
    ? mesh.material
    : [mesh.material];
  /** Whether a group's material enters the BVH. */
  const keep = (materialIndex: number) => {
    const material = materials[materialIndex];

    return (
      material !== undefined && (cutouts === 'solid' || !isCutout(material))
    );
  };
  // three.js draws a geometry's groups only with an array of materials; with one material the whole range is drawn
  // (r187 `StandardDrawingPipeline.js:246`: `groups` are read only when `Array.isArray( material )`), so they are ignored.
  const groups =
    Array.isArray(mesh.material) && source.groups.length > 0
      ? source.groups
      : [
          {
            count: source.index?.count ?? position.count,
            materialIndex: 0,
            start: 0
          }
        ];
  const triangles: number[] = [];

  for (const group of groups) {
    if (!keep(group.materialIndex ?? 0)) continue;
    const end = Math.min(
      group.start + group.count,
      source.index?.count ?? position.count
    );

    for (let at = group.start; at < end; at += 1) {
      triangles.push(source.index === null ? at : source.index.getX(at));
    }
  }

  if (triangles.length === 0) return undefined;

  const positions = new Float32Array(position.count * 3);

  for (let vertex = 0; vertex < position.count; vertex += 1) {
    scratch.fromBufferAttribute(position, vertex).applyMatrix4(matrix);
    positions[vertex * 3] = scratch.x;
    positions[vertex * 3 + 1] = scratch.y;
    positions[vertex * 3 + 2] = scratch.z;
  }

  const geometry = new BufferGeometry();

  geometry.setAttribute('position', new BufferAttribute(positions, 3));
  geometry.setIndex(new BufferAttribute(Uint32Array.from(triangles), 1));

  return geometry;
};

/** What went into the bake geometry, by source (`describe()` of the static BVH). */
export type BakeContents = {
  instances: number;
  meshes: number;
  skipped: string[];
  terrain: boolean;
  triangles: number;
};

/**
 * Collects the static world into one world-space geometry: the terrain block (when given) and every mesh under
 * `roots`, instanced meshes once per instance. A skinned mesh, points or lines are refused into `skipped` (they move
 * or have no surface). The roots' world matrices must be current.
 */
// spec: docs/modern-rendering/global-illumination.md#0-the-static-bvh
export const collectBakeGeometry = ({
  cutouts = 'exclude',
  roots,
  terrain
}: {
  readonly cutouts?: 'exclude' | 'solid';
  readonly roots: readonly Object3D[];
  readonly terrain?: TerrainBlock;
}) => {
  const parts: BufferGeometry[] = [];
  const contents: BakeContents = {
    instances: 0,
    meshes: 0,
    skipped: [],
    terrain: terrain !== undefined,
    triangles: 0
  };

  if (terrain !== undefined) parts.push(terrainBakeGeometry(terrain));

  for (const root of roots) {
    root.updateWorldMatrix(true, true);
    root.traverse((node) => {
      if ('isSkinnedMesh' in node || 'isPoints' in node || 'isLine' in node) {
        contents.skipped.push(node.name || node.type);

        return;
      }

      if (!('isMesh' in node)) return;

      const mesh = node as Mesh;

      if (mesh instanceof InstancedMesh) {
        for (let at = 0; at < mesh.count; at += 1) {
          mesh.getMatrixAt(at, instance);
          world.multiplyMatrices(mesh.matrixWorld, instance);
          const part = meshTriangles(mesh, world, cutouts);

          if (part !== undefined) parts.push(part);
          contents.instances += 1;
        }

        return;
      }

      const part = meshTriangles(mesh, mesh.matrixWorld, cutouts);

      if (part !== undefined) {
        parts.push(part);
        contents.meshes += 1;
      }
    });
  }

  const merged = mergeTriangles(parts);

  for (const part of parts) part.dispose();
  contents.triangles = (merged.index?.count ?? 0) / 3;

  return { contents, geometry: merged };
};

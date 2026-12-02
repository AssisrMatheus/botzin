import { buildTerrainGeometry } from '@botzin/terrain-view/terrain-mesh';
// The bake-only copy of the static world (ADR 0027 Decision 2, T-458): the terrain at full resolution from its heights
// (the drawn terrain is a level-of-detail mesh the camera rewrites, so its buffers are never read), and every opaque
// triangle under the static roots (statics, interiors) in world space, merged into one geometry the static BVH is
// built over. A drawn geometry is only read, never reordered or kept: no drawn index buffer changes (the BVH is built
// with `indirect: true` on this copy as well). Cut-outs (alpha-tested or transparent materials) are left out by
// default (`bake.cutouts`, ADR 0027 Decision 4). Runs at load, never per frame. For probe GI (T-464) the copy also
// carries a linear mean `albedo` and an `emissive` per vertex (global-illumination.md "0. The static BVH", Attributes):
// the probe rays read them at a hit (`shading`); without it the copy is `position` only, as before.
// spec: docs/modern-rendering/global-illumination.md#0-the-static-bvh
import {
  BufferAttribute,
  BufferGeometry,
  Color,
  InstancedMesh,
  type Material,
  Matrix4,
  type Mesh,
  type Object3D,
  Vector3
} from 'three';

import type { TerrainBlock } from './ambient-grid.ts';

import { detailSizeOf } from '../../shapes/shape-detail.ts';

/** Whether a material is a cut-out or see-through: such triangles stay out of the BVH by default. */
export const isCutout = (material: Material) =>
  material.transparent || material.alphaTest > 0 || !material.depthWrite;

/** The per-vertex shading attributes a probe ray reads at a hit (T-464); each `vec4`, `w` unused. */
const SHADING_ATTRIBUTES = ['albedo', 'emissive'] as const;

/**
 * Merges world-space triangle geometries into one `position` + `index` geometry (32-bit indices). When every part has
 * the `albedo` and `emissive` attributes (a shading bake copy), the merged geometry has them too.
 */
export const mergeTriangles = (geometries: readonly BufferGeometry[]) => {
  let vertices = 0;
  let indices = 0;
  const shaded =
    geometries.length > 0 &&
    geometries.every((geometry) =>
      SHADING_ATTRIBUTES.every((name) => geometry.hasAttribute(name))
    );

  for (const geometry of geometries) {
    const count = geometry.getAttribute('position').count;

    vertices += count;
    indices += geometry.index?.count ?? count;
  }

  const positions = new Float32Array(vertices * 3);
  const index = new Uint32Array(indices);
  const shading = shaded
    ? SHADING_ATTRIBUTES.map(() => new Float32Array(vertices * 4))
    : [];
  let vertexBase = 0;
  let indexBase = 0;

  for (const geometry of geometries) {
    const position = geometry.getAttribute('position');

    for (const [slot, name] of SHADING_ATTRIBUTES.entries()) {
      const source = geometry.getAttribute(name);
      const target = shading[slot];

      if (target !== undefined) target.set(source.array, vertexBase * 4);
    }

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
  for (const [slot, name] of SHADING_ATTRIBUTES.entries()) {
    const array = shading[slot];

    if (array !== undefined)
      merged.setAttribute(name, new BufferAttribute(array, 4));
  }
  merged.setIndex(new BufferAttribute(index, 1));

  return merged;
};

/** The values a shading bake copy needs that no material carries. */
export type BakeShading = {
  /** Linear albedo of the terrain (one grey: the ambient's `groundAlbedo` until the terrain's mean is measured). */
  readonly groundAlbedo: number;
  /** Mean albedo assumed for a texture (`gi.texturedAlbedo`). */
  readonly texturedAlbedo: number;
};

const colour = new Color();

/**
 * A material's linear mean albedo into `out[0..2]`: `userData.giAlbedo` ([r, g, b], a content-pipeline mean) when set,
 * else its colour (linear in three.js) times `texturedAlbedo` when it has a colour map. A material without a colour
 * is mid grey.
 */
// spec: docs/modern-rendering/global-illumination.md#probe-gi-as-built-t-464
export const materialAlbedoInto = (
  out: Float32Array,
  material: Material,
  texturedAlbedo: number
) => {
  const given = (material.userData as { giAlbedo?: readonly number[] })
    .giAlbedo;

  if (given !== undefined && given.length >= 3) {
    out[0] = given[0] ?? 0;
    out[1] = given[1] ?? 0;
    out[2] = given[2] ?? 0;

    return;
  }

  const shaded = material as Material & { color?: Color; map?: unknown };

  colour.setRGB(0.5, 0.5, 0.5);
  if (shaded.color instanceof Color) colour.copy(shaded.color);

  const scale =
    shaded.map === null || shaded.map === undefined ? 1 : texturedAlbedo;

  out[0] = colour.r * scale;
  out[1] = colour.g * scale;
  out[2] = colour.b * scale;
};

/**
 * A material's emitted radiance into `out[0..2]`: `userData.giEmissive` ([r, g, b]) when set (the hook the local-lights phase fills),
 * else `emissive x emissiveIntensity` of a standard material, else zero.
 */
// spec: docs/modern-rendering/global-illumination.md#probe-gi-as-built-t-464
export const materialEmissiveInto = (out: Float32Array, material: Material) => {
  const given = (material.userData as { giEmissive?: readonly number[] })
    .giEmissive;

  if (given !== undefined && given.length >= 3) {
    out[0] = given[0] ?? 0;
    out[1] = given[1] ?? 0;
    out[2] = given[2] ?? 0;

    return;
  }

  const lit = material as Material & {
    emissive?: Color;
    emissiveIntensity?: number;
  };
  const intensity = lit.emissiveIntensity ?? 1;

  if (lit.emissive instanceof Color) {
    out[0] = lit.emissive.r * intensity;
    out[1] = lit.emissive.g * intensity;
    out[2] = lit.emissive.b * intensity;

    return;
  }

  out[0] = 0;
  out[1] = 0;
  out[2] = 0;
};

/** Adds constant `albedo` and zero `emissive` attributes to a geometry (the terrain's). */
const shadeUniform = (geometry: BufferGeometry, albedo: number) => {
  const count = geometry.getAttribute('position').count;
  const albedos = new Float32Array(count * 4);

  for (let vertex = 0; vertex < count; vertex += 1) {
    albedos[vertex * 4] = albedo;
    albedos[vertex * 4 + 1] = albedo;
    albedos[vertex * 4 + 2] = albedo;
    albedos[vertex * 4 + 3] = 1;
  }

  geometry.setAttribute('albedo', new BufferAttribute(albedos, 4));
  geometry.setAttribute(
    'emissive',
    new BufferAttribute(new Float32Array(count * 4), 4)
  );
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
  cutouts: 'exclude' | 'solid',
  shading?: BakeShading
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
  const albedos =
    shading === undefined ? undefined : new Float32Array(position.count * 4);
  const emissives =
    shading === undefined ? undefined : new Float32Array(position.count * 4);
  const albedo = new Float32Array(3);
  const emissive = new Float32Array(3);

  for (const group of groups) {
    if (!keep(group.materialIndex ?? 0)) continue;
    const end = Math.min(
      group.start + group.count,
      source.index?.count ?? position.count
    );
    const material = materials[group.materialIndex ?? 0];

    if (shading !== undefined && material !== undefined) {
      materialAlbedoInto(albedo, material, shading.texturedAlbedo);
      materialEmissiveInto(emissive, material);
    }

    for (let at = group.start; at < end; at += 1) {
      const vertex = source.index === null ? at : source.index.getX(at);

      triangles.push(vertex);
      if (albedos !== undefined && emissives !== undefined) {
        albedos.set(albedo, vertex * 4);
        albedos[vertex * 4 + 3] = 1;
        emissives.set(emissive, vertex * 4);
      }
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
  if (albedos !== undefined && emissives !== undefined) {
    geometry.setAttribute('albedo', new BufferAttribute(albedos, 4));
    geometry.setAttribute('emissive', new BufferAttribute(emissives, 4));
  }
  geometry.setIndex(new BufferAttribute(Uint32Array.from(triangles), 1));

  return geometry;
};

/** What went into the bake geometry, by source (`describe()` of the static BVH). */
export type BakeContents = {
  instances: number;
  meshes: number;
  /** Whether the copy carries `albedo` and `emissive` (a probe GI level asked, T-464). */
  shaded: boolean;
  skipped: string[];
  terrain: boolean;
  triangles: number;
};

/**
 * Whether a node enters the bake (T-464 wave-B fix): what the frame can draw, once. A hidden node stays out with its
 * subtree (an effect at rest, the mission-area wall), except a shape's detail levels, which the camera shows one at a
 * time: of the levels under one parent only the most detailed enters, whichever is shown now, so the bake neither
 * depends on where the camera was nor holds every level of a shape overlapping (the coarse hulls of world_1's skull,
 * drawn never near the camera, occluded and darkened the probes around the drawn skull).
 */
// spec: docs/modern-rendering/global-illumination.md#0-the-static-bvh
export const bakesNode = (node: Object3D) => {
  // The original primitives carry the individual albedo and emissive values used by probe rays.
  if (node.userData.staticSlotVariant === 'classic') return true;
  if (node.userData.staticSlotVariant === 'merged') return false;
  const size = detailSizeOf(node);

  if (size === undefined) return node.visible;

  const siblings = node.parent?.children ?? [node];
  let largest = size;

  for (const sibling of siblings) {
    const other = detailSizeOf(sibling);

    if (other !== undefined && other > largest) largest = other;
  }

  return size === largest;
};

/** Visits `root` and its descendants depth first, leaving out each node {@link bakesNode} refuses with its subtree. */
const walkBaked = (root: Object3D, visit: (node: Object3D) => void) => {
  if (!bakesNode(root)) return;
  visit(root);
  for (const child of root.children) walkBaked(child, visit);
};

/**
 * Collects the static world into one world-space geometry: the terrain block (when given) and every mesh under
 * `roots` the frame can draw ({@link bakesNode}: no hidden node, one detail level per shape), instanced meshes once per
 * instance. A skinned mesh, points or lines are refused into `skipped` (they move
 * or have no surface). The roots' world matrices must be current.
 */
// spec: docs/modern-rendering/global-illumination.md#0-the-static-bvh
export const collectBakeGeometry = ({
  cutouts = 'exclude',
  roots,
  shading,
  terrain
}: {
  readonly cutouts?: 'exclude' | 'solid';
  readonly roots: readonly Object3D[];
  /** Adds `albedo` and `emissive` per vertex for the probe rays (T-464). */
  readonly shading?: BakeShading;
  readonly terrain?: TerrainBlock;
}) => {
  const parts: BufferGeometry[] = [];
  const contents: BakeContents = {
    instances: 0,
    meshes: 0,
    shaded: shading !== undefined,
    skipped: [],
    terrain: terrain !== undefined,
    triangles: 0
  };

  if (terrain !== undefined) {
    const ground = terrainBakeGeometry(terrain);

    if (shading !== undefined) shadeUniform(ground, shading.groundAlbedo);
    parts.push(ground);
  }

  for (const root of roots) {
    root.updateWorldMatrix(true, true);
    walkBaked(root, (node) => {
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
          const part = meshTriangles(mesh, world, cutouts, shading);

          if (part !== undefined) parts.push(part);
          contents.instances += 1;
        }

        return;
      }

      const part = meshTriangles(mesh, mesh.matrixWorld, cutouts, shading);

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

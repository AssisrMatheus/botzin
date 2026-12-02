// spec: docs/specs/game/engine/render-kit.md#materials
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import {
  attribute,
  dFdx,
  dFdy,
  Fn,
  select,
  texture,
  uniform,
  uniformArray,
  uv,
  varying,
  vec3,
  vec4
} from 'three/tsl';
import {
  type BufferGeometry,
  Color,
  Group,
  Matrix4,
  Mesh,
  MeshStandardMaterial,
  type Node,
  type Object3D,
  Uint8BufferAttribute,
  Vector4
} from 'three/webgpu';

import type { SceneLighting } from '../stack/scene-lighting.ts';

import {
  createShapeNodeMaterial,
  hasDtsFlag,
  objectVisibilityOf
} from '../shapes/node-materials.ts';
import { selfLitOf } from '../stack/features/emissive/emissive-output.ts';
import { isBotMaterial } from '../stack/features/reflective-materials.ts';
import { classOfMaterial } from '../stack/material-reflection.ts';

/** A small fixed sampler budget leaves room for the lighting and postprocessing inputs. */
const MAX_SLOTS = 4;
/** GLTFLoader places the transform on the detail group, leaving its primitive meshes at identity. */
const IDENTITY = new Matrix4();
const BLACK = new Color(0);

/** Additional texture inputs require material-specific shading and keep their original draw. */
const OTHER_MAPS = [
  'alphaMap',
  'aoMap',
  'bumpMap',
  'displacementMap',
  'emissiveMap',
  'envMap',
  'lightMap',
  'metalnessMap',
  'normalMap',
  'roughnessMap'
] as const;

/** Fixed material state travels once per draw, so all its source primitives must agree. */
const DRAW_STATE = [
  'alphaHash',
  'alphaToCoverage',
  'blending',
  'colorWrite',
  'depthFunc',
  'flatShading',
  'fog',
  'metalness',
  'roughness',
  'side',
  'toneMapped',
  'vertexColors',
  'wireframe'
] as const;

/** One primitive from the converted DTS detail, with a base map and opaque draw state. */
type Primitive = Mesh<BufferGeometry, MeshStandardMaterial>;

/** Only ordinary converted triangles can share the static draw's transform, blending and shading. */
const opaquePrimitive = (object: Object3D): object is Primitive => {
  if (
    !(object instanceof Mesh) ||
    object.type !== 'Mesh' ||
    !object.visible ||
    object.children.length > 0
  )
    return false;
  object.updateMatrix();
  const mesh = object as Mesh;
  const material = mesh.material;

  return (
    material instanceof MeshStandardMaterial &&
    material.type === 'MeshStandardMaterial' &&
    OTHER_MAPS.every((key) => material[key] === null) &&
    material.opacity === 1 &&
    !material.transparent &&
    material.alphaTest === 0 &&
    material.emissive.equals(BLACK) &&
    !material.stencilWrite &&
    !material.polygonOffset &&
    material.visible &&
    material.depthWrite &&
    material.depthTest &&
    selfLitOf(material) === undefined &&
    !hasDtsFlag(material, 'iflMaterial') &&
    objectVisibilityOf(mesh) === undefined &&
    !hasDtsFlag(material, 'additive') &&
    !hasDtsFlag(material, 'subtractive') &&
    !hasDtsFlag(material, 'translucent') &&
    mesh.matrix.equals(IDENTITY) &&
    mesh.geometry.hasAttribute('position') &&
    mesh.geometry.groups.length === 0 &&
    mesh.geometry.drawRange.start === 0 &&
    mesh.geometry.drawRange.count === Infinity &&
    Object.keys(mesh.geometry.morphAttributes).length === 0
  );
};

/** The converted draw state and vertex layout must survive a single draw unchanged. */
const compatible = (first: Primitive, next: Primitive) => {
  const a = first.material;
  const b = next.material;
  const left = first.geometry;
  const right = next.geometry;
  const attributes = Object.keys(left.attributes);
  return (
    DRAW_STATE.every((key) => a[key] === b[key]) &&
    first.frustumCulled === next.frustumCulled &&
    classOfMaterial(a) === classOfMaterial(b) &&
    isBotMaterial(a.name) === isBotMaterial(b.name) &&
    first.layers.mask === next.layers.mask &&
    first.renderOrder === next.renderOrder &&
    first.castShadow === next.castShadow &&
    first.receiveShadow === next.receiveShadow &&
    (left.index === null) === (right.index === null) &&
    attributes.length === Object.keys(right.attributes).length &&
    attributes.every((name) => {
      const source = left.getAttribute(name);
      const other = right.getAttribute(name);
      return (
        right.hasAttribute(name) &&
        source.array.constructor === other.array.constructor &&
        source.itemSize === other.itemSize &&
        source.normalized === other.normalized
      );
    })
  );
};

/** The vertex slot addresses a tint row; flat fragment selection preserves each source's own sampler and UV transform. */
const slotMaterial = (
  meshes: readonly Primitive[],
  first: Primitive,
  lighting: SceneLighting
) => {
  const material = createShapeNodeMaterial(
    first.material.clone(),
    lighting,
    'static'
  );
  const vertexSlot = attribute('staticSlot', 'float').toInt();
  const slot = varying(vertexSlot).setInterpolation('flat');
  const tints = uniformArray(
    meshes.map(
      ({ material: { color } }) => new Vector4(color.r, color.g, color.b, 1)
    ),
    'vec4'
  );
  const tint = varying(tints.element(vertexSlot) as unknown as Node<'vec4'>);
  const surfaces = meshes.map(({ material: { map } }) => {
    if (map === null) return undefined;
    if (map.matrixAutoUpdate) map.updateMatrix();
    const coords = varying(
      uniform(map.matrix).mul(vec3(uv(map.channel), 1)).xy
    );
    return { coords, map };
  });
  material.colorNode = Fn(() => {
    let base: Node<'vec4'> = vec4(1);
    for (const [index, surface] of surfaces.entries()) {
      // Derivatives execute before branching on the triangle's slot. Only the chosen map is sampled.
      const sample =
        surface === undefined
          ? vec4(1)
          : texture(surface.map, surface.coords).grad(
              dFdx(surface.coords).toConst(),
              dFdy(surface.coords).toConst()
            );
      base = index === 0 ? sample : select(slot.equal(index), sample, base);
    }
    return base.mul(tint);
  })();
  return material;
};

/**
 * Batch a converted multi-primitive visual node within one DTS detail. Source primitives stay in the template as
 * Classic's draw and keep ownership of every texture. Clones share the merged geometry, material and slot table.
 */
export const prepareStaticMaterialSlots = (
  root: Object3D,
  lighting: SceneLighting
) => {
  const visuals: Object3D[] = [];
  root.traverse((node) => {
    if (
      node.userData.role === 'visual' &&
      objectVisibilityOf(node) === undefined &&
      node.children.length >= 2 &&
      node.children.length <= MAX_SLOTS
    )
      visuals.push(node);
  });
  for (const visual of visuals) {
    const children = [...visual.children];
    if (!children.every(opaquePrimitive)) continue;
    const first = children[0];
    if (!first || !children.every((child) => compatible(first, child)))
      continue;

    const parts = children.map(({ geometry }, slot) => {
      const part = geometry.clone();
      part.setAttribute(
        'staticSlot',
        new Uint8BufferAttribute(
          new Uint8Array(part.getAttribute('position').count).fill(slot),
          1
        )
      );
      return part;
    });
    // r187 returns null for incompatible attribute layouts; its declarations omit the failure result.
    const geometry = mergeGeometries(parts) as BufferGeometry | null;
    for (const part of parts) part.dispose();
    if (geometry === null) continue;

    const classic = new Group();
    classic.userData.staticSlotVariant = 'classic';
    classic.add(...children);
    const merged = new Mesh(geometry, slotMaterial(children, first, lighting));
    merged.frustumCulled = first.frustumCulled;
    merged.layers.mask = first.layers.mask;
    merged.renderOrder = first.renderOrder;
    merged.castShadow = first.castShadow;
    merged.receiveShadow = first.receiveShadow;
    merged.name = visual.name + '-slots';
    merged.userData.staticSlotVariant = 'merged';
    merged.visible = false;
    visual.add(classic, merged);
  }
};

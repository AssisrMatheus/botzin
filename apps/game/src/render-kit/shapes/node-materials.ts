import { materialColor } from 'three/tsl';
import {
  type Material,
  Mesh,
  MeshBasicMaterial,
  MeshBasicNodeMaterial,
  MeshStandardMaterial,
  MeshStandardNodeMaterial,
  type Node,
  type NodeBuilder,
  NodeMaterial,
  type Object3D
} from 'three/webgpu';

import type { SceneLighting } from '../stack/scene-lighting.ts';

import {
  materialReflectionKey,
  trackReflectiveMaterial,
  withMaterialReflection
} from '../stack/material-reflection.ts';
import { RealtimeLambertModel } from '../stack/realtime-lambert.ts';
import { trackDetailFadeMaterial } from './detail-fade.ts';

/** `dynamic`: a player and the image it mounts (ground-lit, T-107); `static`: mission statics and scene objects (T-093). */
export type ShapeKind = 'dynamic' | 'static';

/** The fixed-function lighting model runs after the glTF colour and alpha have been assembled. */
class ShapeMaterial extends MeshBasicNodeMaterial {
  /** Which of the original's two shape lightings this material follows. */
  readonly kind: ShapeKind;
  /** The shared scene sun and ambient terms. */
  readonly lighting: SceneLighting;

  /** Binds the lighting model to the scene's single sun. */
  constructor(lighting: SceneLighting, kind: ShapeKind) {
    super();
    this.lighting = lighting;
    this.kind = kind;
    lighting.trackModelMaterial(this);
  }

  /** The baked model keeps today's key; the real-time shader is a separate program (T-453). */
  override customProgramCacheKey() {
    const key = super.customProgramCacheKey();

    // T-459: a built Reflection quality level adds its key (empty in Classic, so the Classic key is unchanged).
    return `${this.lighting.model() === 'realtime' ? `${key}:realtime` : key}${materialReflectionKey(this)}`;
  }

  /**
   * Computes the outgoing colour; three.js still applies alpha, clipping and fog around it. The baked model is the
   * original's fixed-function shading; the real-time one is three.js's lighting over the scene's sun and ambient.
   */
  // spec: docs/modern-rendering/frame.md#the-frame-backbone-as-built
  override setupLighting(builder: NodeBuilder) {
    const lit =
      this.lighting.model() === 'realtime'
        ? super.setupLighting(builder)
        : this.kind === 'dynamic'
          ? this.lighting.dynamicShapeColor()
          : this.lighting.shapeColor();

    // T-459: the reflective materials' term (none in Classic: the lit node itself comes back).
    return withMaterialReflection(this, lit as Node<'vec3'>);
  }

  /** The real-time model's Lambert; the basic model otherwise (never reached: the baked lighting returns first). */
  override setupLightingModel() {
    return this.lighting.model() === 'realtime'
      ? new RealtimeLambertModel()
      : super.setupLightingModel();
  }
}

/** Copies glTF properties into the matching node material while keeping the source textures shared. */
export const createShapeNodeMaterial = (
  material: MeshBasicMaterial | MeshStandardMaterial,
  lighting: SceneLighting | undefined,
  kind: ShapeKind
) => {
  const node =
    material instanceof MeshBasicMaterial
      ? new MeshBasicNodeMaterial()
      : lighting === undefined
        ? new MeshStandardNodeMaterial()
        : new ShapeMaterial(lighting, kind);
  Object.assign(node, material);
  node.colorNode = materialColor;
  if (node instanceof ShapeMaterial) trackReflectiveMaterial(node);
  // Modern's detail fade masks every shape material while it is on (`detail-fade.ts`).
  trackDetailFadeMaterial(node);

  return node;
};

/** Converts glTF standard materials once per shared material, preserving their properties and texture references. */
export const convertNodeMaterials = (
  root: Object3D,
  lighting?: SceneLighting,
  kind: ShapeKind = 'static'
) => {
  const converted = new Map<
    MeshStandardMaterial,
    MeshBasicNodeMaterial | MeshStandardNodeMaterial
  >();
  /** Uses the same property transfer as three.js's WebGPU NodeLibrary. */
  const convert = (material: MeshStandardMaterial) => {
    let node = converted.get(material);
    if (node === undefined) {
      node = createShapeNodeMaterial(material, lighting, kind);
      converted.set(material, node);
    }
    return node;
  };
  root.traverse((object) => {
    if (object instanceof Mesh) {
      // A three.js Mesh owns only Material instances, including any material array.
      const mesh = object as Mesh;
      const material = mesh.material;
      mesh.material = Array.isArray(material)
        ? material.map((item) =>
            item instanceof MeshStandardMaterial ? convert(item) : item
          )
        : material instanceof MeshStandardMaterial
          ? convert(material)
          : material;
    }
  });

  return [...converted.values()];
};

/**
 * Gives one fading actor its own opacity while its model and textures remain shared.
 * TeleportGun and DecoyProducer call startFade on individual players.
 */
export const createActorFade = () => {
  const meshes = new Map<Mesh, Material | Material[]>();
  const copies = new Map<Material, Material>();
  let alpha = 1;
  /** Preserve the shape lighting registration on each temporary material. */
  const copy = (material: Material) => {
    let local = copies.get(material);
    if (local === undefined) {
      local =
        material instanceof ShapeMaterial
          ? new ShapeMaterial(material.lighting, material.kind).copy(material)
          : material.clone();
      local.transparent = true;
      local.opacity = alpha * material.opacity;
      if (local instanceof ShapeMaterial) trackReflectiveMaterial(local);
      if (local instanceof NodeMaterial) trackDetailFadeMaterial(local);
      copies.set(material, local);
    }
    return local;
  };
  /** Picks up weapon meshes that finish loading during the fade. */
  const visit = (object: Object3D) => {
    if (!(object instanceof Mesh)) return;
    const mesh = object as Mesh;
    if (meshes.has(mesh)) return;
    meshes.set(mesh, mesh.material);
    mesh.material = Array.isArray(mesh.material)
      ? mesh.material.map(copy)
      : copy(mesh.material);
  };
  /** Apply the snapshot opacity relative to the original material opacity. */
  const updateOpacity = (local: Material, source: Material) => {
    local.opacity = alpha * source.opacity;
  };
  return {
    /** Restore the shared materials before releasing the actor or ending the fade. */
    dispose() {
      for (const [mesh, material] of meshes) mesh.material = material;
      for (const local of copies.values()) local.dispose();
      meshes.clear();
      copies.clear();
    },
    /** Apply the current fade to the actor and its currently mounted image. */
    update(root: Object3D, opacity: number) {
      alpha = opacity;
      root.traverse(visit);
      copies.forEach(updateOpacity);
    }
  };
};

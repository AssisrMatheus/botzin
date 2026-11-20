import { materialColor } from 'three/tsl';
import {
  Mesh,
  MeshBasicNodeMaterial,
  MeshStandardMaterial,
  MeshStandardNodeMaterial,
  type NodeBuilder,
  type Object3D
} from 'three/webgpu';

import type { SceneLighting } from '../stack/scene-lighting.ts';

import { RealtimeLambertModel } from '../stack/realtime-lambert.ts';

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

    return this.lighting.model() === 'realtime' ? `${key}:realtime` : key;
  }

  /**
   * Computes the outgoing colour; three.js still applies alpha, clipping and fog around it. The baked model is the
   * original's fixed-function shading; the real-time one is three.js's lighting over the scene's sun and ambient.
   */
  // spec: docs/modern-rendering/frame.md#the-frame-backbone-as-built
  override setupLighting(builder: NodeBuilder) {
    if (this.lighting.model() === 'realtime') {
      return super.setupLighting(builder);
    }

    return this.kind === 'dynamic'
      ? this.lighting.dynamicShapeColor()
      : this.lighting.shapeColor();
  }

  /** The real-time model's Lambert; the basic model otherwise (never reached: the baked lighting returns first). */
  override setupLightingModel() {
    return this.lighting.model() === 'realtime'
      ? new RealtimeLambertModel()
      : super.setupLightingModel();
  }
}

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
      node =
        lighting === undefined
          ? Object.assign(new MeshStandardNodeMaterial(), material)
          : Object.assign(new ShapeMaterial(lighting, kind), material);
      node.colorNode = materialColor;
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

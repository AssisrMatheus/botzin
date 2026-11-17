import { materialColor } from 'three/tsl';
import {
  Mesh,
  MeshBasicNodeMaterial,
  MeshStandardMaterial,
  MeshStandardNodeMaterial,
  type Object3D
} from 'three/webgpu';

import type { SceneLighting } from '../render-kit/stack/scene-lighting.ts';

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
  }

  /** Computes the outgoing colour; three.js still applies alpha, clipping and fog around it. */
  override setupLighting() {
    return this.kind === 'dynamic'
      ? this.lighting.dynamicShapeColor()
      : this.lighting.shapeColor();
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

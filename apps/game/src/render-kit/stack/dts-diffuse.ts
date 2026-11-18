// The per-vertex diffuse mask of a DTS mesh (T-301).
//
// The original draws a mesh's stored normal array (`glNormalPointer` at `bin:0x63a63d`, fed by `getNormals` `bin:0x638a60`: the float array unless the mesh flag `0x10000000` is set; `GL_NORMALIZE` off in every draw-state read, `0xba1`, `work/t-301/original4`
// to `original8`), so a vertex whose stored normal is zero has `N.L` = 0 under the fixed-function lighting: it takes the
// ambient light only. `chunkobars.dts` stores 160 zero normals of 160 (the scaffold bars of deadcolony); eleven other shapes
// have a few. `dts-to-gltf` repairs those normals for glTF validity and writes this mask beside them as the `_DTS_DIFFUSE`
// vertex attribute (0 where the stored normal was zero, 1 elsewhere; only meshes with a zero normal carry it). GLTFLoader
// lower-cases an application attribute's name.
import { attribute } from 'three/tsl';
import { Node, type NodeBuilder } from 'three/webgpu';

/** The `NodeBuilder` methods this node uses; r186's type declarations omit them. */
type GeometryBuilder = NodeBuilder & {
  generateConst: (type: string, value: number) => string;
  hasGeometryAttribute: (name: string) => boolean;
};

/** The geometry attribute the mask arrives as (`_DTS_DIFFUSE`, lower-cased by GLTFLoader). */
export const DTS_DIFFUSE_ATTRIBUTE = '_dts_diffuse';

/** The mask of the geometry being drawn: its attribute, or 1 for a mesh without zero normals. */
class DtsDiffuseNode extends Node {
  /** The node type name three.js registers nodes under. */
  // eslint-disable-next-line @typescript-eslint/class-literal-property-style -- `Node.type` is an accessor in r186; a field cannot override it
  static get type() {
    return 'DtsDiffuseNode';
  }

  /** A float node. */
  constructor() {
    super('float');
  }

  /** Reads the attribute where the geometry has it. */
  override generate(builder: NodeBuilder) {
    const geometry = builder as GeometryBuilder;

    if (geometry.hasGeometryAttribute(DTS_DIFFUSE_ATTRIBUTE)) {
      return attribute(DTS_DIFFUSE_ATTRIBUTE, 'float').build(
        builder,
        'float'
      ) as string;
    }

    return geometry.generateConst('float', 1);
  }
}

/** A node for the diffuse mask of whatever mesh is drawn with the material. */
export const dtsDiffuse = () =>
  new DtsDiffuseNode() as unknown as Node<'float'>;

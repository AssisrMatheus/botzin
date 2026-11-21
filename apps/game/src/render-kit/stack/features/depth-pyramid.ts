// The min/max depth pyramid (frame.md, pass order step 4 and "Buffers"; T-453): the pre-pass depth reduced level by
// level into one storage texture with a full mip chain, each texel holding the nearest (R) and farthest (G) depth of the
// texels it covers. The pyramid reflection march (`screen-hiz`, `screen+planar`) steps over it; later AO may too. It is
// built by TSL compute, one dispatch per level, named `depth-pyramid.<level>` for the Inspector, in the node's
// `updateBefore`, after the pre-pass has drawn this frame. Like the pre-pass it runs only while a node in the graph reads
// it (`passTexture` ties a reader to this node's update, as r187 `GTAONode.js` does; `TempNode` is deprecated in r187, so it extends `Node`), and exists only while a resolved
// setting consumes it.
//
// Format: RG 32-bit float, not the RG half-float frame.md first planned. WebGPU has no `rg16float` storage format (the
// core storage formats list `rg32float` and `rgba16float`), and half precision would flatten a perspective depth near
// the far plane, where a long artillery view needs the march most. Same bytes per texel as `rgba16float`.
//
// The reduction reads a 3x3 block of the finer level for each texel (clamped at the edge), so an odd-sized level folds
// its last row and column into the coarser one: the bounds are conservative (never narrower than the true min and max),
// which is what a hierarchical march needs.
// spec: docs/modern-rendering/frame.md#the-frame-backbone-as-built
import {
  float,
  Fn,
  If,
  instanceIndex,
  int,
  ivec2,
  max,
  min,
  passTexture,
  texture,
  textureStore,
  uint,
  vec4
} from 'three/tsl';
import {
  type ComputeNode,
  FloatType,
  LinearFilter,
  Node,
  type NodeFrame,
  NodeUpdateType,
  type PassNode,
  RGFormat,
  StorageTexture,
  StorageTextureNode,
  type Texture,
  type TextureNode
} from 'three/webgpu';

import type { FeatureInstance, GraphicsFeature } from './feature.ts';

import { builtPyramidLevels } from './pyramid-size.ts';

/** How many mip levels a `width` x `height` pyramid has: down to 1x1, as three.js allocates them. */
export const pyramidLevels = (width: number, height: number) =>
  Math.floor(Math.log2(Math.max(1, width, height))) + 1;

/** The size of one mip level (WebGPU: `max(1, size >> level)`). */
export const levelSize = (size: number, level: number) =>
  Math.max(1, Math.floor(size / 2 ** level));

/** What the pyramid is built over: the pre-pass of this frame. */
export type DepthPyramidContext = { readonly prePass: PassNode };

/** The pyramid as a node: its output is the pyramid texture, and reading it runs the reduction first. */
class DepthPyramidNode extends Node {
  /** The node type name three.js registers nodes under. */
  // eslint-disable-next-line @typescript-eslint/class-literal-property-style -- `Node.type` is an accessor in r187; a field cannot override it
  static get type() {
    return 'DepthPyramidNode';
  }

  /** The pyramid; resized with the pre-pass. */
  readonly pyramid: StorageTexture;

  /**
   * The texture node readers keep in their graph (it runs the reduction). Read texels with `textureLoad( node.value,
   * coord, level )`: r187 `PassTextureNode.clone` drops the coordinate of `node.load( coord ).level( l )` (T-459).
   */
  readonly textureNode: TextureNode;

  private height = 0;
  private kernels: ComputeNode[] = [];
  private readonly prePass: PassNode;
  private width = 0;

  /** Builds over the pre-pass, whose depth it reduces. */
  constructor(prePass: PassNode) {
    super('vec4');
    this.prePass = prePass;
    this.updateBeforeType = NodeUpdateType.FRAME;
    this.pyramid = new StorageTexture(1, 1);
    this.pyramid.name = 'depth-pyramid';
    this.pyramid.format = RGFormat;
    this.pyramid.type = FloatType;
    this.pyramid.generateMipmaps = true;
    this.pyramid.mipmapsAutoUpdate = false;
    this.pyramid.minFilter = LinearFilter;
    this.pyramid.magFilter = LinearFilter;
    this.textureNode = passTexture(this as unknown as PassNode, this.pyramid);
  }

  /** The levels and the size now (for `describe()`). */
  describe() {
    return {
      format: 'rg32float',
      height: this.height,
      levels: this.kernels.length,
      width: this.width
    };
  }

  /** Frees the kernels and the texture. */
  override dispose() {
    for (const kernel of this.kernels) kernel.dispose();
    this.kernels = [];
    this.pyramid.dispose();
    super.dispose();
  }

  /** The output is the pyramid texture node. */
  override setup() {
    return this.textureNode;
  }

  /** Draws the pre-pass if it has not drawn this frame, rebuilds the kernels on a resize, then runs them in order. */
  override updateBefore(frame: NodeFrame) {
    const renderer = frame.renderer;

    if (renderer === null) return undefined;

    frame.updateBeforeNode(this.prePass);

    const { height, width } = this.prePass.renderTarget;

    if (width !== this.width || height !== this.height) {
      this.resize(width, height);
    }

    // Indexed: a `for...of` here left an iterator per frame (T-466 allocation profile).
    // eslint-disable-next-line @typescript-eslint/prefer-for-of -- an indexed loop makes no iterator on the frame path (T-466)
    for (let index = 0; index < this.kernels.length; index += 1) {
      const kernel = this.kernels[index];

      if (kernel !== undefined) void renderer.compute(kernel);
    }

    return undefined;
  }

  /** One level's kernel: level 0 copies the depth into (min, max); each next level reduces a 3x3 block of the last. */
  private kernel(depth: Texture, level: number, width: number, height: number) {
    const outWidth = levelSize(width, level);
    const outHeight = levelSize(height, level);
    const count = outWidth * outHeight;
    const target = new MipStorageTextureNode(this.pyramid, 'writeOnly', level);
    const source =
      level === 0
        ? undefined
        : new MipStorageTextureNode(this.pyramid, 'readOnly', level - 1);
    const sourceWidth = levelSize(width, Math.max(0, level - 1));
    const sourceHeight = levelSize(height, Math.max(0, level - 1));

    return Fn(() => {
      If(instanceIndex.lessThan(uint(count)), () => {
        const x = int(instanceIndex.mod(uint(outWidth)));
        const y = int(instanceIndex.div(uint(outWidth)));

        if (source === undefined) {
          const value = texture(depth).load(
            ivec2(x, y)
          ) as unknown as Node<'float'>;

          textureStore(target, ivec2(x, y), vec4(value, value, 0, 0));

          return;
        }

        let nearest: Node<'float'> = float(1);
        let farthest: Node<'float'> = float(0);

        for (let dy = 0; dy < 3; dy += 1) {
          for (let dx = 0; dx < 3; dx += 1) {
            // `min` of two i32 (WGSL); the casts only quiet the float-typed declarations.
            const at = ivec2(
              min(
                x.mul(2).add(dx) as unknown as Node<'float'>,
                int(sourceWidth - 1) as unknown as Node<'float'>
              ) as unknown as Node<'int'>,
              min(
                y.mul(2).add(dy) as unknown as Node<'float'>,
                int(sourceHeight - 1) as unknown as Node<'float'>
              ) as unknown as Node<'int'>
            );
            const texel = source.load(at);

            nearest = min(nearest, texel.x);
            farthest = max(farthest, texel.y);
          }
        }

        textureStore(target, ivec2(x, y), vec4(nearest, farthest, 0, 0));
      });
    })()
      .compute(count)
      .setName(`depth-pyramid.${String(level)}`);
  }

  /**
   * Allocates the pyramid at the pre-pass size (three allocates the full mip chain) and builds one kernel per built level
   * (`builtPyramidLevels`; a resize, never per frame).
   */
  private resize(width: number, height: number) {
    for (const kernel of this.kernels) kernel.dispose();
    this.width = width;
    this.height = height;
    this.pyramid.setSize(width, height, 1);

    const depth = this.prePass.getTexture('depth');
    const levels = builtPyramidLevels(width, height);
    const kernels: ComputeNode[] = [];

    for (let level = 0; level < levels; level += 1) {
      kernels.push(this.kernel(depth, level, width, height));
    }

    this.kernels = kernels;
  }
}

/**
 * A storage texture bound at one mip level, with its own binding: three.js shares one binding per texture, and a
 * reduction reads one level while it writes the next (r187 `VXGIVolume.js` `MipStorageTexture3DNode`, the same fix in 3D).
 */
class MipStorageTextureNode extends StorageTextureNode {
  /** Binds `value` at `level` with `access`. */
  constructor(
    value: StorageTexture,
    access: 'readOnly' | 'writeOnly',
    level: number
  ) {
    super(value, null, null);
    if (access === 'readOnly') this.toReadOnly();
    else this.toWriteOnly();
    this.setMipLevel(level);
  }

  /** One binding per texture, access and level. */
  override getUniformHash() {
    return `${this.value.uuid}:${this.access}:${String(this.mipLevel)}`;
  }
}

/** The depth pyramid feature. */
// spec: docs/modern-rendering/frame.md#the-frame-backbone-as-built
export const depthPyramidFeature = {
  apply: 'rebuild',
  /** Creates the node; nothing is allocated or dispatched until a reader puts it in the graph. */
  create: ({ prePass }: DepthPyramidContext) => {
    const node = new DepthPyramidNode(prePass);
    let disposed = false;
    const feature = {
      /** The format, the size and the levels (0 until the first frame that read it). */
      describe: () => node.describe(),
      /** Frees the kernels and the texture. */
      dispose: () => {
        if (!disposed) node.dispose();
        disposed = true;
      },
      /** The frame input: the pyramid texture node. */
      input: node.textureNode,
      /** The pyramid texture until it is disposed. */
      ownedResources: () => (disposed ? 0 : 1),
      /** Nothing to update: it follows the pre-pass's size. */
      update: () => undefined
    };

    return feature satisfies FeatureInstance<undefined>;
  },
  id: 'depth-pyramid',
  seam: 'scene-pass'
} satisfies GraphicsFeature<
  DepthPyramidContext,
  undefined,
  FeatureInstance<undefined>
>;

// Debug views of the frame's shared buffers (T-453): the pre-pass normal or linear depth, one level of the depth pyramid,
// or the scene pass's velocity, drawn over the whole frame in the `display` slot. They exist for the `frame.view` lever
// (development and debug builds, INV-LEVERS-001) so a phase can see what its inputs hold and the Inspector times the
// passes that feed them; a view's reader is also what puts an otherwise unread buffer into the graph. No view is on in a
// shipped frame: the stage is added only while a view is chosen.
// spec: docs/modern-rendering/frame.md#the-frame-backbone-as-built
import type { Node, TextureNode } from 'three/webgpu';

import {
  int,
  ivec2,
  screenUV,
  textureLoad,
  textureSize,
  vec2,
  vec3,
  vec4
} from 'three/tsl';

/** The views the `frame.view` lever offers; `off` draws the frame. */
export const FRAME_VIEWS = [
  'off',
  'normal',
  'depth',
  'pyramid',
  'velocity',
  // T-463: the MRT emissive attachment and the local light buffer, divided by `stretch`.
  'emissive',
  'localLights',
  // T-463: the additive particle pass's MRT emissive attachment (bloom's second input), divided by `stretch`.
  'particleEmissive'
] as const;

/** One view. */
export type FrameView = (typeof FRAME_VIEWS)[number];

/** Whether a string names a view. */
export const isFrameView = (value: unknown): value is FrameView =>
  FRAME_VIEWS.includes(value as FrameView);

/** What a view reads (each optional: only the built inputs are there). */
export type FrameViewInputs = {
  /** The scene pass's MRT `emissive` attachment (T-463). */
  readonly emissive?: TextureNode;
  /** The pre-pass's linear depth, 0 at the near plane and 1 at the far one (`PassNode.getLinearDepthNode`). */
  readonly linearDepth?: Node<'float'>;
  /** The local light buffer (T-463). */
  readonly localLights?: TextureNode;
  /** The additive particle pass's MRT `emissive` attachment (T-463). */
  readonly particleEmissive?: TextureNode;
  readonly prePassNormal?: TextureNode;
  readonly pyramid?: TextureNode;
  readonly velocity?: TextureNode;
};

/** Which input a view needs. */
export const VIEW_INPUT: Readonly<
  Record<Exclude<FrameView, 'off'>, keyof FrameViewInputs>
> = {
  depth: 'linearDepth',
  emissive: 'emissive',
  localLights: 'localLights',
  normal: 'prePassNormal',
  particleEmissive: 'particleEmissive',
  pyramid: 'pyramid',
  velocity: 'velocity'
};

/**
 * The colour node of a view, or `undefined` when its input is not built. `level` picks the pyramid level; the pyramid
 * shows 1 - depth, stretched by `stretch`, nearest in red and farthest in green.
 */
export const frameViewNode = (
  view: Exclude<FrameView, 'off'>,
  inputs: FrameViewInputs,
  { level, stretch }: { readonly level: number; readonly stretch: number }
): Node<'vec4'> | undefined => {
  const input = inputs[VIEW_INPUT[view]];

  if (input === undefined) return undefined;

  switch (view) {
    case 'depth': {
      const depth = input as Node<'float'>;

      return vec4(vec3(depth.oneMinus()), 1);
    }
    case 'emissive':
    case 'localLights':
    case 'particleEmissive': {
      // Linear HDR divided by `stretch`: a readback scales the byte back by it (the lights frame check, T-463).
      const value = (input as TextureNode).sample(screenUV).rgb;

      return vec4(value.div(stretch).clamp(0, 1), 1);
    }
    case 'normal': {
      const normal = (input as TextureNode).sample(screenUV).xyz;

      return vec4(normal.mul(0.5).add(0.5), 1);
    }
    case 'pyramid': {
      const pyramid = input as TextureNode;
      const size = vec2(
        textureSize(pyramid, int(level)) as unknown as Node<'ivec2'>
      );
      // A plain load of the pyramid's texture: r187 `PassTextureNode.clone` (`PassNode.js`) rebuilds the node from its
      // pass and texture only, so `.load( coord ).level( l )` on the pass texture node drops the coordinate and reads
      // the wrong texel (T-459). The size read above keeps the pass node, and its update, in the graph.
      const texel = textureLoad(
        pyramid.value,
        ivec2(screenUV.mul(size)),
        int(level)
      ) as unknown as Node<'vec4'>;
      const near = texel.x.oneMinus().mul(stretch).clamp(0, 1);
      const far = texel.y.oneMinus().mul(stretch).clamp(0, 1);

      return vec4(near, far, 0, 1);
    }
    case 'velocity': {
      const velocity = (input as TextureNode).sample(screenUV).xy;

      return vec4(velocity.mul(stretch).add(0.5), 0.5, 1);
    }
  }
};

// Reads the data `thread-pose.ts` composes from a loaded shape (T-155): the skeleton's default pose and, per sequence, its
// `blend`, `cyclic` and `priority` flags (the converter's `extras.dts`, which three.js keeps in the clip's `userData`) and its
// rotation and translation keys per node. The flags are the shape's, not constants of the port.
import type { AnimationClip, Object3D } from 'three/webgpu';

import type { RigData, SequenceData, TrackSet } from './thread-pose.ts';

/** The DTS facts the converter writes on each animation (`tooling/dts-to-gltf/src/animation.ts`). */
type SequenceExtras = {
  readonly blend?: boolean;
  readonly cyclic?: boolean;
  readonly duration?: number;
  readonly priority?: number;
};

/** Whether `node` is a skeleton node: it has a DTS node index and is not a mesh object that hangs off one. */
const isSkeletonNode = (node: Object3D) => {
  const { dtsNode, dtsObject } = node.userData as {
    dtsNode?: unknown;
    dtsObject?: unknown;
  };

  return typeof dtsNode === 'number' && dtsObject === undefined;
};

/** The skeleton's nodes by DTS node index (the converter's `extras.dtsNode`). */
export const skeletonNodes = (model: Object3D) => {
  const nodes: Object3D[] = [];

  model.traverse((node) => {
    if (isSkeletonNode(node)) {
      nodes[(node.userData as { dtsNode: number }).dtsNode] = node;
    }
  });

  return nodes;
};

/** Builds the channel set of one property of a clip: the nodes that have a track, ascending. */
const trackSet = (
  clip: AnimationClip,
  property: 'position' | 'quaternion',
  indexOf: ReadonlyMap<string, number>
): TrackSet => {
  const found: { index: number; times: Float32Array; values: Float32Array }[] =
    [];

  for (const track of clip.tracks) {
    const dot = track.name.lastIndexOf('.');

    if (track.name.slice(dot + 1) !== property) {
      continue;
    }

    const index = indexOf.get(track.name.slice(0, dot));

    if (index !== undefined) {
      found.push({
        index,
        times: Float32Array.from(track.times),
        values: Float32Array.from(track.values)
      });
    }
  }

  found.sort((a, b) => a.index - b.index);

  return {
    nodes: Int32Array.from(found.map(({ index }) => index)),
    times: found.map(({ times }) => times),
    values: found.map(({ values }) => values)
  };
};

/**
 * Extracts the rig of `model` (the loaded scene, in its default pose) and its sequences from `clips`, in the order given.
 * A track of a node that is not a skeleton node (a mesh object's visibility channel) is not part of the pose.
 */
export const extractRig = (
  model: Object3D,
  clips: readonly AnimationClip[]
): RigData => {
  const nodes = skeletonNodes(model);
  const nodeCount = nodes.length;
  const indexOf = new Map<string, number>();
  const restRotation = new Float32Array(nodeCount * 4);
  const restTranslation = new Float32Array(nodeCount * 3);

  nodes.forEach((node, index) => {
    indexOf.set(node.name, index);
    node.quaternion.toArray(restRotation, index * 4);
    node.position.toArray(restTranslation, index * 3);
  });

  const sequences: SequenceData[] = clips.map((clip) => {
    const dts = (clip.userData as { dts?: SequenceExtras }).dts ?? {};

    return {
      blend: dts.blend === true,
      cyclic: dts.cyclic === true,
      duration: clip.duration,
      name: clip.name,
      priority: dts.priority ?? 0,
      rotations: trackSet(clip, 'quaternion', indexOf),
      translations: trackSet(clip, 'position', indexOf)
    };
  });

  return { nodeCount, restRotation, restTranslation, sequences };
};

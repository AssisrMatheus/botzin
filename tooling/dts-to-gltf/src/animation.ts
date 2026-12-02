import { type Buffer, type Document, type Node } from '@gltf-transform/core';

import {
  multiplyQuaternions as multiply,
  toYUp,
  Z_UP_TO_Y_UP
} from './axes.ts';
import { SEQUENCE_FLAGS, type SequenceRecord } from './sequence-record.ts';
import { decodeQuat16 } from './shape.ts';

/** One sequence plus the arrays its record indexes, from the DTS itself or from a DSQ file. */
export type SequenceSource = {
  readonly alignedScales: Float32Array;
  /** Whether this sequence was declared by the shape's `TSShapeConstructor` (`tsShapeConstruct.cc:78-99`). */
  readonly constructorSequence?: boolean;
  readonly groundRotations: Int16Array;
  readonly groundTranslations: Float32Array;
  readonly name: string;
  readonly nodeIndexOf: (sourceNode: number) => number;
  readonly nodeRotations: Int16Array;
  readonly nodeTranslations: Float32Array;
  readonly objectVisibility: readonly number[];
  readonly record: SequenceRecord;
  readonly triggerWords: Int32Array;
  readonly uniformScales: Float32Array;
};

/** Sequences from one origin: `dts` for the shape's own, or a DSQ file name. */
type SequenceGroup = {
  readonly origin: string;
  readonly sequences: readonly SequenceSource[];
};

/**
 * Keyframe times for a sequence. Stock `TSThread::selectKeyframes` spaces a one-shot sequence's `n` keys over
 * `[0, duration]` inclusive and a cyclic one's over `[0, duration)`, with the loop closing on key 0. Cyclic
 * sequences get that closing key here so the glTF animation lasts exactly `duration`.
 */
const keyTimes = (record: SequenceRecord) => {
  const count = Math.max(record.numKeyframes, 1);
  const cyclic = (record.flags & SEQUENCE_FLAGS.cyclic) !== 0;
  const times: number[] = [];

  for (let key = 0; key < count; key++) {
    times.push(
      cyclic
        ? (key / count) * record.duration
        : count === 1
          ? 0
          : (key / (count - 1)) * record.duration
    );
  }

  const closing = cyclic || (count === 1 && record.duration > 0);

  if (closing) {
    times.push(record.duration);
  }

  return { closing, count, times };
};

/** Builds one glTF animation per sequence: rotation, translation and scale channels on the matched nodes. */
export const buildAnimations = (
  document: Document,
  buffer: Buffer,
  nodes: readonly Node[],
  isRoot: readonly boolean[],
  groups: readonly SequenceGroup[],
  objects: {
    readonly nodes: readonly (readonly Node[])[];
    readonly visibility: readonly number[];
  }
) => {
  const animations: { duration: number; name: string; origin: string }[] = [];
  let skippedChannels = 0;

  for (const group of groups) {
    for (const source of group.sequences) {
      const { record } = source;
      const { closing, count, times } = keyTimes(record);
      const blend = (record.flags & SEQUENCE_FLAGS.blend) !== 0;
      const animation = document.createAnimation(source.name);
      const timeAccessor = document
        .createAccessor()
        .setType('SCALAR')
        .setArray(Float32Array.from(times))
        .setBuffer(buffer);
      let channels = 0;

      /** Adds one channel; the keyframe values already include the closing key when `closing` is set. */
      const addChannel = (
        node: Node,
        path: 'rotation' | 'scale' | 'translation',
        values: number[],
        width: number,
        interpolation: 'LINEAR' | 'STEP' = 'LINEAR'
      ) => {
        const output = closing
          ? [...values, ...values.slice(0, width)]
          : values;
        const sampler = document
          .createAnimationSampler()
          .setInput(timeAccessor)
          .setOutput(
            document
              .createAccessor()
              .setType(width === 4 ? 'VEC4' : 'VEC3')
              .setArray(Float32Array.from(output))
              .setBuffer(buffer)
          )
          .setInterpolation(interpolation);

        animation.addSampler(sampler);
        animation.addChannel(
          document
            .createAnimationChannel()
            .setTargetNode(node)
            .setTargetPath(path)
            .setSampler(sampler)
        );
        channels++;
      };

      /**
       * Stock `animateNodes` walks a sequence's matter set in ascending node order and takes the j-th set's data;
       * a DSQ's node numbers are remapped to the shape's first, so rank is taken after the remap.
       */
      const ranked = (matters: readonly number[]) =>
        matters
          .map((index) => source.nodeIndexOf(index))
          .toSorted((a, b) => a - b);

      ranked(record.rotationMatters).forEach((nodeIndex, rank) => {
        const node = nodes[nodeIndex];

        if (!node) {
          return;
        }

        const values: number[] = [];

        // A root node's rotation is `Z_UP_TO_Y_UP * q` when the sequence sets it. A blend sequence holds a delta that
        // stock post-multiplies onto the node (`TSShapeInstance::handleBlendSequence`, `ts/tsAnimate.cc:558`
        // `mNodeTransforms[nodeIndex].mul(mat)`), and `Z * (base * delta) = (Z * base) * delta`: the delta needs no
        // map. Mapped, an identity delta would turn the whole bot half a turn about (0, 1, 1) (T-028).
        const mapped = isRoot[nodeIndex] && !blend;

        for (let key = 0; key < count; key++) {
          const index = record.baseRotation + rank * count + key;
          const quaternion = decodeQuat16(source.nodeRotations, index);

          values.push(
            ...(mapped ? multiply(Z_UP_TO_Y_UP, quaternion) : quaternion)
          );
        }

        addChannel(node, 'rotation', values, 4);
      });

      ranked(record.translationMatters).forEach((nodeIndex, rank) => {
        const node = nodes[nodeIndex];

        if (!node) {
          return;
        }

        const values: number[] = [];

        for (let key = 0; key < count; key++) {
          const index = (record.baseTranslation + rank * count + key) * 3;
          const x = source.nodeTranslations[index] ?? 0;
          const y = source.nodeTranslations[index + 1] ?? 0;
          const z = source.nodeTranslations[index + 2] ?? 0;

          values.push(...(isRoot[nodeIndex] ? toYUp(x, y, z) : [x, y, z]));
        }

        addChannel(node, 'translation', values, 3);
      });

      const uniform = (record.flags & SEQUENCE_FLAGS.uniform) !== 0;
      const aligned = (record.flags & SEQUENCE_FLAGS.aligned) !== 0;

      ranked(record.scaleMatters).forEach((nodeIndex, rank) => {
        const node = nodes[nodeIndex];

        if (!node) {
          return;
        }

        if (!uniform && !aligned) {
          // Arbitrary scale is rot * scale * inverse(rot), which glTF TRS cannot express; no file needs it.
          skippedChannels++;

          return;
        }

        const values: number[] = [];

        for (let key = 0; key < count; key++) {
          const index = record.baseScale + rank * count + key;

          if (uniform) {
            const scale = source.uniformScales[index] ?? 1;

            values.push(scale, scale, scale);
          } else {
            values.push(
              source.alignedScales[index * 3] ?? 1,
              source.alignedScales[index * 3 + 1] ?? 1,
              source.alignedScales[index * 3 + 2] ?? 1
            );
          }
        }

        addChannel(node, 'scale', values, 3);
      });

      /**
       * Object visibility has no glTF equivalent, so a visible object keeps scale 1 and a hidden one (vis 0) gets
       * scale 0, stepped between keys. Fractional fades are kept exactly in `extras.dts.visibility`.
       */
      const visibility: { object: number; values: number[] }[] = [];
      const objectRanks = [
        ...new Set([
          ...record.frameMatters,
          ...record.matFrameMatters,
          ...record.visMatters
        ])
      ].toSorted((x, y) => x - y);

      for (const objectIndex of record.visMatters.toSorted((x, y) => x - y)) {
        const rank = objectRanks.indexOf(objectIndex);
        const values: number[] = [];

        for (let key = 0; key < count; key++) {
          values.push(
            source.objectVisibility[
              record.baseObjectState + rank * count + key
            ] ?? 1
          );
        }

        visibility.push({ object: objectIndex, values });

        for (const node of objects.nodes[objectIndex] ?? []) {
          addChannel(
            node,
            'scale',
            values.flatMap((vis) => (vis > 0 ? [1, 1, 1] : [0, 0, 0])),
            3,
            'STEP'
          );
        }
      }

      const triggers = Array.from(
        { length: record.numTriggers },
        (_, offset) => {
          const at = (record.firstTrigger + offset) * 2;
          const raw = new Float32Array(
            source.triggerWords.buffer,
            source.triggerWords.byteOffset,
            source.triggerWords.length
          );

          return { pos: raw[at + 1] ?? 0, state: source.triggerWords[at] ?? 0 };
        }
      );

      const groundFirst = record.firstGroundFrame;
      const ground = Array.from(
        { length: record.numGroundFrames },
        (_, offset) => ({
          rotation: [
            ...decodeQuat16(source.groundRotations, groundFirst + offset)
          ],
          translation: [
            source.groundTranslations[(groundFirst + offset) * 3] ?? 0,
            source.groundTranslations[(groundFirst + offset) * 3 + 1] ?? 0,
            source.groundTranslations[(groundFirst + offset) * 3 + 2] ?? 0
          ]
        })
      );

      animation.setExtras({
        dts: {
          blend,
          carrier: channels === 0,
          cyclic: (record.flags & SEQUENCE_FLAGS.cyclic) !== 0,
          ...(source.constructorSequence ? { declared: true } : {}),
          duration: record.duration,
          ground,
          iflNodes: record.iflMatters,
          makePath: (record.flags & SEQUENCE_FLAGS.makePath) !== 0,
          numKeyframes: record.numKeyframes,
          origin: group.origin,
          priority: record.priority,
          ...(record.iflMatters.length === 0
            ? {}
            : { toolBegin: record.toolBegin }),
          triggers,
          visibility
        }
      });

      const carrier = nodes[0];

      if (channels === 0 && carrier) {
        // A sequence that only animates things glTF has no track for (texture frames, say) would otherwise vanish
        // and with it its duration, so a constant translation on the first node carries the timing.
        addChannel(
          carrier,
          'translation',
          Array.from({ length: count }, () => carrier.getTranslation()).flat(),
          3
        );
      }

      if (channels === 0) {
        animation.dispose();
      }

      animations.push({
        duration: record.duration,
        name: source.name,
        origin: group.origin
      });
    }
  }

  return { animations, skippedChannels };
};

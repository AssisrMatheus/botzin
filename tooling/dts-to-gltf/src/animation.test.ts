import { Document } from '@gltf-transform/core';
import { describe, expect, test } from 'bun:test';

import { buildAnimations, type SequenceSource } from './animation.ts';
import { SEQUENCE_FLAGS, type SequenceRecord } from './sequence-record.ts';

/** One root node `Pelvis` and one child `Spine`, as a DTS shape's first two nodes (the root has no parent). */
const rig = () => {
  const document = new Document();
  const buffer = document.createBuffer();
  const pelvis = document.createNode('Pelvis');
  const spine = document.createNode('Spine');

  pelvis.addChild(spine);

  return { buffer, document, nodes: [pelvis, spine] as const };
};

/** A two-key sequence that rotates nodes 0 and 1 and holds the identity rotation in every key. */
const identitySequence = (flags: number): SequenceSource => {
  const record: SequenceRecord = {
    baseDecalState: 0,
    baseObjectState: 0,
    baseRotation: 0,
    baseScale: 0,
    baseTranslation: 0,
    decalMatters: [],
    duration: 1,
    firstGroundFrame: 0,
    firstTrigger: 0,
    flags,
    frameMatters: [],
    iflMatters: [],
    matFrameMatters: [],
    numGroundFrames: 0,
    numKeyframes: 2,
    numTriggers: 0,
    priority: 0,
    rotationMatters: [0, 1],
    scaleMatters: [],
    toolBegin: 0,
    translationMatters: [],
    visMatters: []
  };

  return {
    alignedScales: new Float32Array(),
    groundRotations: new Int16Array(),
    groundTranslations: new Float32Array(),
    name: 'look',
    /** The sequence's node numbers are the shape's own. */
    nodeIndexOf: (index) => index,
    nodeRotations: Int16Array.from({ length: 4 * 4 }, (_, at) =>
      at % 4 === 3 ? 0x7fff : 0
    ),
    nodeTranslations: new Float32Array(),
    objectVisibility: [],
    record,
    triggerWords: new Int32Array(),
    uniformScales: new Float32Array()
  };
};

/** The rotation keys the converter wrote for one node of the first animation. */
const rotationKeys = (flags: number, node: number) => {
  const { buffer, document, nodes } = rig();

  buildAnimations(
    document,
    buffer,
    nodes,
    [true, false],
    [{ origin: 'dts', sequences: [identitySequence(flags)] }],
    { nodes: [], visibility: [] }
  );

  const target = nodes[node];
  const channel = document
    .getRoot()
    .listAnimations()[0]
    ?.listChannels()
    .find((candidate) => candidate.getTargetNode() === target);

  return Array.from(channel?.getSampler()?.getOutput()?.getArray() ?? []);
};

describe('root-node rotation keys and the axis map (T-028)', () => {
  test('a sequence that sets the rotation maps the root node by Z_UP_TO_Y_UP', () => {
    const keys = rotationKeys(0, 0).map((value) => Math.abs(value));

    expect(keys[0]).toBeCloseTo(0, 6);
    expect(keys[1]).toBeCloseTo(Math.SQRT1_2, 6);
    expect(keys[2]).toBeCloseTo(Math.SQRT1_2, 6);
    expect(keys[3]).toBeCloseTo(0, 6);
  });

  test('a blend sequence keeps its root-node delta unmapped: an identity delta stays the identity', () => {
    const keys = rotationKeys(SEQUENCE_FLAGS.blend, 0);

    expect(keys.slice(0, 3).map((value) => Math.abs(value))).toEqual([0, 0, 0]);
    expect(keys[3]).toBeCloseTo(1, 4);
  });

  test('a non-root node is never mapped, blend or not', () => {
    expect(rotationKeys(0, 1).slice(0, 3)).toEqual([-0, -0, -0]);
    expect(rotationKeys(SEQUENCE_FLAGS.blend, 1).slice(0, 3)).toEqual([
      -0, -0, -0
    ]);
  });
});

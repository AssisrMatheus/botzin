import { Document, NodeIO } from '@gltf-transform/core';
import { EXTTextureWebP, KHRMaterialsUnlit } from '@gltf-transform/extensions';
import { describe, expect, test } from 'bun:test';
import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';

import { toYUp, Z_UP_TO_Y_UP } from './axes.ts';
import { checkFacing } from './facing.ts';

/** Builds a root node carrying `rotation` and an `eye` child at the Torque offset (0, 0.35, 0.83), forward and up. */
const shapeWith = (rotation: readonly [number, number, number, number]) => {
  const document = new Document();
  const root = document
    .createNode('root')
    .setExtras({ dtsNode: 0 })
    .setRotation([...rotation]);
  const eye = document
    .createNode('Eye')
    .setExtras({ dtsNode: 1 })
    .setTranslation([0, 0.35, 0.83]);

  root.addChild(eye);
  document.createScene().addChild(root);

  return document.getRoot();
};

describe('axis conversion', () => {
  test('toYUp is the rotation Z_UP_TO_Y_UP: +Y forward becomes +Z, +Z up becomes +Y, +X right becomes -X', () => {
    expect(toYUp(0, 1, 0)).toEqual([-0, 0, 1]);
    expect(toYUp(0, 0, 1)).toEqual([-0, 1, 0]);
    expect(toYUp(1, 0, 0)).toEqual([-1, 0, 0]);

    // 180 degrees about (0, 1, 1) / sqrt(2): determinant +1, so a rotation and not a mirror.
    expect(Z_UP_TO_Y_UP).toEqual([0, Math.SQRT1_2, Math.SQRT1_2, 0]);
  });

  test('a shape with the eye in front of its root passes, the old -90 degree turn about X fails', () => {
    // The eye node is the child of the root, so only the root carries the conversion.
    const good = checkFacing(shapeWith(Z_UP_TO_Y_UP));

    expect(good.failures).toEqual([]);
    expect(good.eyeNodes).toBe(1);

    const old = checkFacing(shapeWith([-Math.SQRT1_2, 0, 0, Math.SQRT1_2]));

    expect(old.failures.map((failure) => failure.check)).toContain(
      'eye-offset'
    );
  });

  test('a mirrored root (determinant -1) fails', () => {
    const document = new Document();
    const root = document
      .createNode('root')
      .setExtras({ dtsNode: 0 })
      .setScale([-1, 1, 1]);

    document.createScene().addChild(root);

    expect(
      checkFacing(document.getRoot()).failures.map((failure) => failure.check)
    ).toContain('proper-rotation');
  });
});

const converted = resolve(
  import.meta.dirname,
  '../../../work/converted/data/shapes/player/bot01/player.glb'
);

// work/ is git-ignored original data (spec: docs/specs/release/versions.md#static-release-staging); `verify` checks every converted shape, this one is a spot check.
describe.skipIf(!existsSync(converted))('converted bot01', () => {
  test('Bot01Shape faces +Z: the eye is in front of the pelvis and looks along +Z', async () => {
    const io = new NodeIO().registerExtensions([
      EXTTextureWebP,
      KHRMaterialsUnlit
    ]);
    const root = (await io.read(join(converted))).getRoot();
    const report = checkFacing(root);
    const eye = root.listNodes().find((node) => node.getName() === 'Eye');

    expect(report.failures).toEqual([]);
    expect(eye).toBeDefined();
    expect(eye?.getWorldTranslation()[2]).toBeGreaterThan(0.3);
  });
});

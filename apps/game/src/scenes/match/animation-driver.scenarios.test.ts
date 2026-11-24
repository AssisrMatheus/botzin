// The animator's behaviour in a match, scenario by scenario (T-369): a transition, a real-time or cyclic root, the image
// clip's time scale, restarts and weapon switches, the old thread one tick on, and the dev pose. Each test names the
// rule it pins.
// spec: docs/specs/game/engine/animation.md#mechanics
// spec: docs/specs/game/engine/animation.md#frame-rate-motion
import { expect, test } from 'bun:test';
import {
  AnimationClip,
  Group,
  Object3D,
  Quaternion,
  QuaternionKeyframeTrack,
  Vector3,
  VectorKeyframeTrack
} from 'three/webgpu';

import type {
  BotInstance,
  WeaponModel
} from '../../render-kit/shapes/shape-template.ts';

import { extractRig } from '../../render-kit/animation/rig-data.ts';
import { MOUNT_NODE } from '../../render-kit/shapes/shape-template.ts';
import { createShapeView } from '../../render-kit/shapes/shape-view.ts';
import { createBotAnimator } from './animation-driver.ts';
import { armPosition } from './data/image-animation-table.ts';

/** A clip of the `bone` node keyed at 0 and 1 (its position, or its quaternion when `rotation`), with `dts` flags. */
const clip = (
  name: string,
  values: number[],
  dts: Record<string, unknown> = {},
  rotation = false
) => {
  const track = rotation
    ? new QuaternionKeyframeTrack('bone.quaternion', [0, 1], values)
    : new VectorKeyframeTrack('bone.position', [0, 1], values);
  const result = new AnimationClip(name, 1, [track]);
  result.userData = { dts };
  return result;
};

/** A weapon model whose `Activate` clip moves one node; that node, and the model the animator mounts. */
const weaponOf = () => {
  const node = new Object3D();
  node.name = 'weaponNode';
  const model = new Group();
  model.add(node);
  const weaponClip = new AnimationClip('Activate', 1, [
    new VectorKeyframeTrack('weaponNode.position', [0, 1], [0, 0, 0, 8, 0, 0])
  ]);
  const weapon = {
    /** Mounts a new root over the shared model. */
    create: () => {
      const root = new Group();
      return {
        /** Returns `Activate` for every sequence name. */
        clip: () => weaponClip,
        model,
        root,
        view: createShapeView(root, model)
      };
    },
    /** Reports no meshes. */
    meshCount: () => 0
  } as unknown as WeaponModel;
  return { node, weapon };
};

/** A bot of one bone with a `Mount0` node and rotation clips about x and y; its animator over `content`, and the bone. */
const fixture = (content: unknown = {}) => {
  const model = new Group();
  const holder = new Group();
  const bone = new Object3D();
  bone.name = 'bone';
  bone.userData.dtsNode = 0;
  const mount = new Object3D();
  mount.name = MOUNT_NODE;
  const mount1 = new Object3D();
  mount1.name = 'Mount1';
  model.add(bone, mount, mount1);
  const x = new Quaternion()
    .setFromAxisAngle(new Vector3(1, 0, 0), Math.PI / 2)
    .toArray();
  const y = new Quaternion()
    .setFromAxisAngle(new Vector3(0, 1, 0), Math.PI / 2)
    .toArray();
  const clips = [
    clip('root', [0, 0, 0, 4, 0, 0]),
    clip('shotrifleroot', [10, 0, 0, 14, 0, 0], { cyclic: true }),
    clip('shotriflelook', [...x, ...x], { blend: true }, true),
    clip('look', [...y, ...y], { blend: true }, true),
    clip('run', [20, 0, 0, 24, 0, 0], { cyclic: true }),
    clip('fall', [40, 0, 0, 40, 0, 0]),
    clip('jump', [30, 0, 0, 30, 0, 0])
  ];
  const rig = extractRig(model, clips);
  const bot = {
    bones: [bone],
    holder,
    model,
    mount,
    rig,
    /** Finds a synthetic sequence by name. */
    sequenceIndex: (name: string) =>
      clips.findIndex((item) => item.name === name.toLowerCase()),
    view: createShapeView(holder, model)
  } as unknown as BotInstance;
  return { animator: createBotAnimator(bot, content), bone };
};

const entity = {
  bodyBlend: 1,
  bodyPosition: 0,
  bodySequence: null as null | number,
  bodyTimeScale: 0,
  imageState: 'activate' as const,
  mountedWeapon: 'SingleCannon' as string
};

/** The rotation a bone's local matrix holds. */
const rotationOf = (bone: Object3D) =>
  new Quaternion().setFromRotationMatrix(bone.matrix);

test('a restart of the same sequence starts a transition', () => {
  const { animator } = fixture();
  animator.sync({ ...entity, bodySequence: 0 }, 0);
  animator.sync({ ...entity, bodyBlend: 0, bodySequence: 2 }, 0);
  animator.sync({ ...entity, bodyBlend: 1, bodySequence: 2 }, 0);
  expect(animator.active().fading).toBe(false);
  animator.sync({ ...entity, bodyBlend: 0, bodySequence: 2 }, 0);
  expect(animator.active().fading).toBe(true);
});

test('a root the sim does not drive plays in real time', () => {
  const { animator, bone } = fixture();
  animator.sync(entity, 0);
  animator.update(0.25);
  animator.sync(entity, 0);
  expect(bone.matrix.elements[12]).toBeCloseTo(11);
});

test('a cyclic real-time root wraps', () => {
  const { animator, bone } = fixture();
  animator.sync(entity, 0);
  animator.update(0.75);
  animator.update(0.75);
  animator.sync(entity, 0);
  expect(bone.matrix.elements[12]).toBeCloseTo(12);
});

test('the image clip plays at the state timeout scale', () => {
  const { node, weapon } = weaponOf();
  const { animator } = fixture({
    weapons: { SingleCannon: { image: { activateMs: 500 } } }
  });
  animator.sync(entity, 0, weapon);
  animator.update(0.25);
  expect(node.position.x).toBeCloseTo(4);
});

test('re-entering a state restarts its clip', () => {
  const { node, weapon } = weaponOf();
  const { animator } = fixture();
  animator.sync(entity, 0, weapon);
  animator.update(2);
  expect(node.position.x).toBeCloseTo(8);
  animator.sync({ ...entity, imageState: 'ready' }, 0, weapon);
  animator.sync(entity, 0, weapon);
  animator.update(0.25);
  expect(node.position.x).toBeCloseTo(2);
});

test('a weapon switch plays the new weapon, and the first again after switching back', () => {
  const a = weaponOf();
  const b = weaponOf();
  const { animator } = fixture();
  animator.sync(entity, 0, a.weapon);
  animator.update(0.25);
  animator.sync({ ...entity, mountedWeapon: 'NovaGun' }, 0, b.weapon);
  animator.update(0.5);
  expect(b.node.position.x).toBeCloseTo(4);
  animator.sync(entity, 0, a.weapon);
  animator.update(0.75);
  expect(a.node.position.x).toBeCloseTo(6);
});

test('a weapon shape that arrives late starts the entered clip', () => {
  const { node, weapon } = weaponOf();
  const { animator } = fixture();
  animator.sync(entity, 0);
  animator.sync(entity, 0, weapon);
  animator.update(0.25);
  expect(node.position.x).toBeCloseTo(2);
});

test('a model arriving in Ready immediately shows its deployed barrel', () => {
  const { node, weapon } = weaponOf();
  const { animator } = fixture();
  animator.sync(entity, 0);
  animator.sync({ ...entity, imageState: 'ready' }, 0);
  animator.sync({ ...entity, imageState: 'ready' }, 0, weapon);
  expect(node.position.x).toBeCloseTo(8);
});

test('a weapon whose root and arm the shape lacks keeps the threads as they were', () => {
  const { animator, bone } = fixture();
  animator.sync(entity, 0);
  animator.sync({ ...entity, mountedWeapon: 'TeleportGun' }, 0);
  expect(animator.active().rootClip).toBe('shotrifleroot');
  expect(bone.matrix.elements[12]).toBeCloseTo(10);
  const expected = new Quaternion()
    .setFromAxisAngle(new Vector3(1, 0, 0), Math.PI / 2)
    .multiply(
      new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), Math.PI / 2)
    );
  expect(Math.abs(rotationOf(bone).dot(expected))).toBeCloseTo(1);
});

test('the old cyclic thread wraps one tick on when the sim switches', () => {
  const { animator, bone } = fixture();
  animator.sync(
    { ...entity, bodyPosition: 0.99, bodySequence: 2, bodyTimeScale: 1 },
    0
  );
  animator.sync(
    { ...entity, bodyBlend: 0, bodySequence: 6, bodyTimeScale: 1 },
    0
  );
  expect(bone.matrix.elements[12]).toBeCloseTo(20 + 4 * (0.99 + 0.032 - 1), 3);
});

test('the old transition advances at its own sequence duration (0.15 s into jump)', () => {
  const { animator, bone } = fixture();
  animator.sync({ ...entity, bodySequence: 0 }, 0);
  animator.sync(
    { ...entity, bodyBlend: 0, bodySequence: 8, bodyTimeScale: 1 },
    0
  );
  animator.sync(
    { ...entity, bodyBlend: 0, bodySequence: 6, bodyTimeScale: 1 },
    0
  );
  expect(bone.matrix.elements[12]).toBeCloseTo((0.032 / 0.15) * 30, 3);
});

test('a pinned bot holds its image position through update', () => {
  const { node, weapon } = weaponOf();
  const { animator } = fixture();
  animator.sync(entity, 0, weapon);
  animator.pin({
    imagePosition: 0.75,
    rootPosition: 0,
    rootSequence: 'shotrifleroot'
  });
  animator.update(0.5);
  expect(node.position.x).toBeCloseTo(6);
});

test('a pinned pitch replaces the entity pitch', () => {
  const { animator } = fixture();
  animator.sync(entity, 0);
  animator.pin({
    imagePosition: 0,
    pitch: -1,
    rootPosition: 0,
    rootSequence: 'shotrifleroot'
  });
  animator.sync(entity, 0);
  expect(armPosition(-1)).not.toBeCloseTo(armPosition(0));
  expect(animator.active().armPosition).toBeCloseTo(armPosition(-1));
});

test('pin moves the root to the pinned sequence at once', () => {
  const { animator, bone } = fixture();
  animator.sync(entity, 0);
  animator.pin({ imagePosition: 0, rootPosition: 0.75, rootSequence: 'run' });
  expect(bone.matrix.elements[12]).toBeCloseTo(23);
});

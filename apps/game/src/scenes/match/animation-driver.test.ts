import { describe, expect, test } from 'bun:test';
import {
  AnimationClip,
  Group,
  InterpolateSmooth,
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

/** Makes a constant blend or an animated root for one synthetic bone. */
const clip = (
  name: string,
  values: number[],
  blend = false,
  rotation = false
) => {
  const track = rotation
    ? new QuaternionKeyframeTrack('bone.quaternion', [0, 1], values)
    : new VectorKeyframeTrack('bone.position', [0, 1], values);
  const result = new AnimationClip(name, 1, [track]);
  result.userData = { dts: { blend } };
  return result;
};

/** A weapon clip of `duration` seconds that moves `weaponNode` from the origin to 8 along `axis`. */
const weaponClipOf = (
  name: string,
  duration: number,
  axis: 0 | 1 | 2,
  smooth = false
) => {
  const end = [0, 0, 0];
  end[axis] = 8;

  return new AnimationClip(name, duration, [
    new VectorKeyframeTrack(
      'weaponNode.position',
      [0, duration],
      [0, 0, 0, ...end],
      smooth ? InterpolateSmooth : undefined
    )
  ]);
};

/** What {@link fixture} may change. */
type FixtureOptions = {
  /** Image clips by sequence name; a name not listed plays the 1 s `Activate` clip along x. */
  readonly clips?: Readonly<Record<string, AnimationClip>>;
  /** Makes the `Activate` clip smooth-keyed, which the clip player refuses. */
  readonly smooth?: boolean;
  /** The animator's warning callback. */
  readonly warn?: (title: string, ...data: unknown[]) => void;
};

/** Builds an animator with independently observable body and weapon nodes. */
const fixture = ({
  clips: named = {},
  smooth = false,
  warn
}: FixtureOptions = {}) => {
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
    clip('shotrifleroot', [10, 0, 0, 14, 0, 0]),
    clip('shotriflelook', [...x, ...x], true, true),
    clip('look', [...y, ...y], true, true),
    clip('run', [20, 0, 0, 24, 0, 0])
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
  const weaponNode = new Object3D();
  weaponNode.name = 'weaponNode';
  const weaponModel = new Group();
  weaponModel.add(weaponNode);
  const activate = weaponClipOf('Activate', 1, 0, smooth);
  /** Every weapon root the animator mounted, in order. */
  const roots: Group[] = [];
  const weapon = {
    /** Creates the mounted synthetic weapon and records its root. */
    create: () => {
      const root = new Group();
      roots.push(root);
      return {
        /** Returns the image clip of a sequence name. */
        clip: (name: string) => named[name] ?? activate,
        model: weaponModel,
        root,
        view: createShapeView(root, weaponModel)
      };
    },
    /** Reports no meshes. */
    meshCount: () => 0
  } as unknown as WeaponModel;
  return {
    animator: createBotAnimator(bot, {}, warn),
    bone,
    roots,
    weapon,
    weaponNode
  };
};

const entity = {
  bodyBlend: 1,
  bodyPosition: 0,
  bodySequence: null,
  bodyTimeScale: 0,
  imageState: 'activate' as const,
  mountedWeapon: 'SingleCannon'
};

describe('animation mechanics on synthetic shapes', () => {
  // spec: docs/specs/game/engine/animation.md#mechanics
  test('plays the mounted image clip with real time and at the pinned position', () => {
    const { animator, weapon, weaponNode } = fixture();
    animator.sync(entity, 0, weapon);
    animator.update(0.25);
    expect(weaponNode.position.x).toBeCloseTo(2);
    animator.pin({
      imagePosition: 0.75,
      rootPosition: 0,
      rootSequence: 'shotrifleroot'
    });
    expect(weaponNode.position.x).toBeCloseTo(6);
  });

  // spec: docs/specs/game/engine/animation.md#mechanics
  test('pins a root position and clears a running transition', () => {
    const { animator, bone } = fixture();
    animator.sync({ ...entity, bodySequence: 0 }, 0);
    animator.sync({ ...entity, bodyBlend: 0, bodySequence: 2 }, 0);
    expect(animator.active().fading).toBe(true);
    animator.pin({ imagePosition: 0, rootPosition: 0.75, rootSequence: 'run' });
    expect(animator.active().fading).toBe(false);
    expect(animator.active().rootPosition).toBe(0.75);
    expect(bone.matrix.elements[12]).toBeCloseTo(23);
  });

  // spec: docs/specs/game/engine/animation.md#mechanics
  test('sets an unscripted root at zero and applies arm before look', () => {
    const { animator, bone } = fixture();
    animator.sync(entity, 0);
    expect(bone.matrix.elements[12]).toBeCloseTo(10);
    const expected = new Quaternion()
      .setFromAxisAngle(new Vector3(1, 0, 0), Math.PI / 2)
      .multiply(
        new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), Math.PI / 2)
      );
    const actual = new Quaternion().setFromRotationMatrix(bone.matrix);
    expect(Math.abs(actual.dot(expected))).toBeCloseTo(1);
  });

  // spec: docs/specs/game/engine/animation.md#mechanics
  test('warns once when the same clip is refused on repeated entries', () => {
    const warnings: string[] = [];
    const { animator, weapon } = fixture({
      smooth: true,
      /** Records each warning's title. */
      warn: (title) => warnings.push(title)
    });
    animator.sync(entity, 0, weapon);
    animator.sync({ ...entity, imageState: 'ready' }, 0, weapon);
    animator.sync(entity, 0, weapon);
    expect(warnings).toEqual(['image clip not playable by the clip player']);
  });

  // The sim reports no body sequence (the null action) while the port's pose is mid-transition: the root the weapon
  // selects is set at once, with no transition (`setBodySequence`, a cut).
  // spec: docs/specs/game/engine/animation.md#mechanics
  // spec: docs/specs/game/engine/animation.md#frame-rate-motion
  test('a null sim sequence mid-transition cuts to the weapon root', () => {
    const { animator, bone } = fixture();
    animator.sync({ ...entity, bodySequence: 0 }, 0);
    animator.sync({ ...entity, bodyBlend: 0, bodySequence: 2 }, 0);
    expect(animator.active().fading).toBe(true);
    animator.sync({ ...entity, bodySequence: null }, 0);
    expect(animator.active().fading).toBe(false);
    expect(bone.matrix.elements[12]).toBeCloseTo(10);
  });

  // The weapon shape follows the entity's mounted weapon and its `mountPoint` (`Mount0` vs `Mount1`): a switch unmounts
  // the old shape and mounts the new one on its own mount node.
  // spec: docs/specs/game/engine/animation.md#drivers-decide-what-plays
  test('a weapon switch takes the old weapon off the bot and mounts the new one on its mountPoint node', () => {
    const { animator, roots, weapon } = fixture();
    animator.sync(entity, 0, weapon);
    expect(roots).toHaveLength(1);
    expect(roots[0]?.parent?.name).toBe('Mount0');
    animator.sync({ ...entity, mountedWeapon: 'DualCannon' }, 0, weapon);
    expect(roots).toHaveLength(2);
    expect(roots[0]?.parent ?? null).toBeNull();
    expect(roots[1]?.parent?.name).toBe('Mount1');
    animator.sync({ ...entity, mountedWeapon: 'NovaGun' }, 0, weapon);
    expect(roots).toHaveLength(3);
    expect(roots[1]?.parent ?? null).toBeNull();
    expect(roots[2]?.parent?.name).toBe('Mount1');
  });
});

// The dev pose (`dev-pose.ts`) pins the root, image and look threads through `pin` to reproduce a captured frame of the
// original; these pin the rules it relies on.
describe('the dev pose', () => {
  // The arm thread follows the pitch only while the root action plays (`Player+0x8a8 == 0`, `bin:0x4a41d8`); a pinned
  // root that is not the weapon's root pose is another action, so the `look` thread follows instead.
  // spec: docs/research/bot-weapon-rendering.md#the-look-thread-attempt-2
  test('a pinned root other than the weapon root lets the look thread follow the pitch, and the weapon root the arm', () => {
    const { animator } = fixture();
    animator.sync(entity, 0);
    animator.pin({ imagePosition: 0, rootPosition: 0, rootSequence: 'run' });
    animator.sync(entity, -1);
    expect(armPosition(-1)).not.toBeCloseTo(0.5);
    expect(animator.active().armPosition).toBe(0.5);
    expect(animator.active().lookPosition).toBeCloseTo(armPosition(-1));

    animator.pin({
      imagePosition: 0,
      rootPosition: 0,
      rootSequence: 'shotrifleroot'
    });
    animator.sync(entity, -1);
    expect(animator.active().armPosition).toBeCloseTo(armPosition(-1));
    expect(animator.active().lookPosition).toBe(0.5);
  });

  // `Moving` plays `Deactivate` (`script:base/server/weapons/singlecannon.cs:291`, `stateSequence["7"]`).
  // spec: docs/research/bot-weapon-rendering.md#t-106-the-weapon-in-moving
  test('a pinned Moving state plays Deactivate', () => {
    const { animator, weapon, weaponNode } = fixture({
      clips: { Deactivate: weaponClipOf('Deactivate', 1, 1) }
    });
    animator.sync(entity, 0, weapon);
    expect(animator.active().imageClip).toBe('Activate');
    animator.pin({
      imagePosition: 1,
      imageState: 'moving',
      rootPosition: 0,
      rootSequence: 'shotrifleroot'
    });
    animator.sync(entity, 0, weapon);
    expect(animator.active().imageSequence).toBe('Deactivate');
    expect(animator.active().imageClip).toBe('Deactivate');
    expect(weaponNode.position.x).toBeCloseTo(0);
    expect(weaponNode.position.y).toBeCloseTo(8);
  });

  // A pinned image sequence replaces the one the state selects, and starting it is an entry: the clip starts even though
  // the image state did not change.
  // spec: docs/specs/game/engine/animation.md#mechanics
  test('a pinned image sequence starts its clip without a state change', () => {
    const { animator, weapon, weaponNode } = fixture({
      clips: { Fire: weaponClipOf('Fire', 2, 2) }
    });
    animator.sync(entity, 0, weapon);
    expect(animator.active().imageClip).toBe('Activate');
    animator.pin({
      imagePosition: 0.5,
      imageSequence: 'Fire',
      rootPosition: 0,
      rootSequence: 'shotrifleroot'
    });
    animator.sync(entity, 0, weapon);
    expect(animator.active().imageClip).toBe('Fire');
    expect(weaponNode.position.x).toBeCloseTo(0);
    expect(weaponNode.position.z).toBeCloseTo(4);
  });

  // The pinned image position is a fraction of the clip (`PinnedThreads.imagePosition`, 0 to 1), so a 2 s clip pinned at
  // 0.75 is held at 1.5 s.
  // spec: docs/specs/game/engine/animation.md#mechanics
  test('a pinned image position is a fraction of the clip length', () => {
    const { animator, weapon, weaponNode } = fixture({
      clips: { Fire: weaponClipOf('Fire', 2, 2) }
    });
    animator.sync(entity, 0, weapon);
    animator.pin({
      imagePosition: 0.75,
      imageSequence: 'Fire',
      rootPosition: 0,
      rootSequence: 'shotrifleroot'
    });
    animator.sync(entity, 0, weapon);
    expect(weaponNode.position.z).toBeCloseTo(6);
    expect(animator.active().imagePosition).toBeCloseTo(0.75);
  });
});

// Which image sequence plays is the driver's choice from the snapshot alone (T-383 rules 1 to 3).
describe('the image sequence choice', () => {
  // spec: docs/specs/game/engine/animation.md#drivers-decide-what-plays
  test('a state that holds does not restart its sequence', () => {
    const { animator, weapon } = fixture();

    animator.sync(entity, 0, weapon);
    animator.update(0.5);
    animator.sync(entity, 0, weapon);
    animator.sync(entity, 0, weapon);
    expect(animator.active().imagePosition).toBeCloseTo(0.5);
  });

  // spec: docs/specs/game/engine/animation.md#drivers-decide-what-plays
  test('a change of image state starts its sequence on the tick it changes', () => {
    const { animator, weapon } = fixture();

    animator.sync(entity, 0, weapon);
    animator.update(0.5);
    animator.sync({ ...entity, imageState: 'fire' }, 0, weapon);
    expect(animator.active().imageSequence).toBe('Fire');
    expect(animator.active().imagePosition).toBeCloseTo(0);
  });

  // spec: docs/specs/game/engine/animation.md#drivers-decide-what-plays
  test('a weapon the table does not know plays no image sequence', () => {
    const { animator, weapon } = fixture();

    animator.sync({ ...entity, mountedWeapon: 'NoSuchWeapon' }, 0, weapon);
    expect(animator.active().imageSequence).toBeNull();
    expect(animator.active().imageClip).toBeNull();
  });

  // spec: docs/specs/game/engine/animation.md#drivers-decide-what-plays
  test('equal snapshots give equal choices', () => {
    const a = fixture();
    const b = fixture();
    const steps = [entity, { ...entity, imageState: 'fire' as const }, entity];

    for (const step of steps) {
      a.animator.sync(step, 0.3, a.weapon, 0.5);
      b.animator.sync(step, 0.3, b.weapon, 0.5);
      a.animator.update(0.1);
      b.animator.update(0.1);
      expect(a.animator.active()).toEqual(b.animator.active());
    }
  });
});

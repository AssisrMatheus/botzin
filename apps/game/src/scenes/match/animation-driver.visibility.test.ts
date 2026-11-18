import { describe, expect, test } from 'bun:test';
import { AnimationMixer, Group, Object3D } from 'three/webgpu';

import type {
  BotInstance,
  WeaponModel
} from '../../render-kit/shapes/shape-template.ts';

import { MOUNT_NODE } from '../../render-kit/shapes/shape-template.ts';
import { createShapeView } from '../../render-kit/shapes/shape-view.ts';
import { createBotAnimator } from './animation-driver.ts';

/** A clip lookup that finds nothing: the rig has no sequences. */
const noClip = () => undefined;

/** Makes the mounted weapon of the rig: a bare shape and the group a bot mounts. */
const makeWeapon = () => {
  const weaponModel = new Group();
  const root = new Group();

  return {
    clip: noClip,
    mixer: new AnimationMixer(weaponModel),
    model: weaponModel,
    root,
    view: createShapeView(root, weaponModel)
  };
};

/** Counts no meshes: the rig's weapon shape is empty. */
const noMeshes = () => 0;

/** A bot with a `Mount0` node and no clips, and a weapon shape with none: enough to mount and show or hide a weapon. */
const rig = () => {
  const model = new Group();
  const mount = new Object3D();
  const holder = new Group();

  mount.name = MOUNT_NODE;
  model.add(mount);

  const bot = {
    bones: [],
    clip: noClip,
    holder,
    mixer: new AnimationMixer(model),
    model,
    mount,
    rig: undefined,
    /** No sequences in this rig. */
    sequenceIndex: () => -1,
    view: createShapeView(holder, model)
  } as unknown as BotInstance;
  const weapon = {
    create: makeWeapon,
    meshCount: noMeshes
  } as unknown as WeaponModel;

  return { animator: createBotAnimator(bot, {}), mount, weapon };
};

/** A snapshot entity with `SingleCannon` mounted in an image state. */
const entityIn = (imageState: 'activate' | 'moving' | 'ready') => ({
  bodyBlend: 1,
  bodyPosition: 0,
  bodySequence: null,
  bodyTimeScale: 0,
  imageState,
  mountedWeapon: 'SingleCannon'
});

describe('the mounted weapon is drawn per image state (T-106)', () => {
  test('hidden in Moving, shown again when the image returns to Activate and Ready', () => {
    const { animator, mount, weapon } = rig();

    animator.sync(entityIn('ready'), 0, weapon);
    expect(mount.children[0]?.visible).toBe(true);

    animator.sync(entityIn('moving'), 0, weapon);
    expect(mount.children[0]?.visible).toBe(false);
    // Still mounted, only not drawn: the image thread keeps running on it.
    expect(mount.children).toHaveLength(1);

    animator.sync(entityIn('activate'), 0, weapon);
    expect(mount.children[0]?.visible).toBe(true);
    animator.sync(entityIn('ready'), 0, weapon);
    expect(mount.children[0]?.visible).toBe(true);
  });

  test('the dev pose that pins Moving hides it too', () => {
    const { animator, mount, weapon } = rig();

    animator.pin({
      imagePosition: 1,
      imageState: 'moving',
      rootPosition: 0,
      rootSequence: 'root'
    });
    animator.sync(entityIn('ready'), 0, weapon);
    expect(mount.children[0]?.visible).toBe(false);
  });
});

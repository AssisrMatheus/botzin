// Plays one bot's animation threads from its snapshot entity (T-065): the body's `shot<itemType>root` and
// `shot<itemType>look` for the mounted weapon, the `look` thread beside it (T-028), and the weapon's own image thread
// for the image state. Which sequence each one plays is `image-animation.ts`; this file only drives three.js mixers
// (INV-STRUCTURE-005).
import type { ImageStateName } from '@botzin/snapshot/types';
import type { AnimationAction } from 'three/webgpu';

import { LoopOnce } from 'three/webgpu';

import type { PoseImageState } from './dev-pose.ts';
import type { ImageThread } from './image-animation.ts';
import type { BotInstance, WeaponModel } from './match-model.ts';
import type { BlendThread } from './thread-pose.ts';

import {
  bodySequenceName,
  bodyThreadPosition,
  bodyTransitionProgress,
  isRootSequence,
  TICK_SECONDS
} from './body-animation.ts';
import {
  bodySequences,
  imageTimeoutMs,
  imageTimeScale,
  lookPositions,
  stepImageThread,
  weaponVisible
} from './image-animation.ts';
import { createComposer } from './thread-pose.ts';
import { torqueNodeMatrices } from './torque-nodes.ts';

/** What the animator reads of one snapshot entity. */
export type AnimatedEntity = {
  /** Schema v5: the body action thread (`body-animation.ts`). */
  readonly bodyBlend: number;
  readonly bodyPosition: number;
  readonly bodySequence: null | number;
  readonly bodyTimeScale: number;
  readonly imageState: ImageStateName | null;
  readonly mountedWeapon: null | string;
};

/** Where a dev pose (`dev-pose.ts`, T-028) holds the root and image threads. */
export type PinnedThreads = {
  /** The image thread's position, 0 to 1 of its clip. */
  readonly imagePosition: number;
  /** The image thread's time scale as the pose reports it, instead of the state's (a capture may have frozen the thread). */
  readonly imageScale?: number;
  /** The image sequence, instead of the one the image state selects. */
  readonly imageSequence?: string;
  /** The image state, instead of the entity's (for a state the simulation does not enter). */
  readonly imageState?: PoseImageState;
  /** The look pitch, instead of the entity's. */
  readonly pitch?: number;
  /** The root thread's position, 0 to 1 of its clip. */
  readonly rootPosition: number;
  /** The root sequence, instead of the one the mounted weapon selects. */
  readonly rootSequence: string;
};

/** What the weapon plays in the `Moving` state (`script:base/server/weapons/singlecannon.cs:291`, `stateSequence["7"]`). */
const MOVING_SEQUENCE = 'Deactivate';

/** The sequence of the datablock's `lookAction`, which the `look` thread plays (`bin:0x4a3af0`, `player.cs:2`). */
const LOOK_SEQUENCE = 'look';

/**
 * The blend threads in the order the engine applies them. Both are created `look` first, then the arm thread
 * (`Player::onNewDataBlock`, `bin:0x4a3af0`: the thread stored at `+0x8c4` before the one at `+0x8c0`), and the thread list is
 * then sorted by `compareThreads` (`ts/tsAnimate.cc:12-22`), which puts the non-blend action thread first and leaves
 * the order of two equal blend threads to the C runtime's `qsort` (`docs/research/bot-animation.md` "Thread composition").
 */
const BLEND_ORDER = ['arm', 'look'] as const;

/** Creates the animator of one bot over its composer, and the content it reads state timeouts from. */
export const createBotAnimator = (bot: BotInstance, content: unknown) => {
  const composer = bot.rig === undefined ? undefined : createComposer(bot.rig);
  const { bones } = bot;
  /** The arm thread (`Player+0x8c0`): never advances, the look pitch scrubs it. */
  const arm: BlendThread = { position: 0.5, sequence: -1 };
  /** The `look` thread (`Player+0x8c4`), the same. */
  const look: BlendThread = { position: 0.5, sequence: -1 };

  composer?.setBlends(BLEND_ORDER.map((name) => (name === 'arm' ? arm : look)));

  let rootName: string | undefined;
  let armName: string | undefined;
  /** The sim's body thread as of the last sync, to see a sequence change or a transition restarting. */
  let lastBody:
    | undefined
    | {
        blend: number;
        cyclic: boolean;
        duration: number;
        /** The index in the rig. */
        index: number;
        position: number;
        /** The sim's sequence index. */
        sim: number;
        timeScale: number;
      };
  /** The sim's body sequence index of the last sync, to see when the action changed. */
  let bodyIndex: null | number = null;
  let armPos = 0.5;
  let lookPos = 0.5;
  /** Whether the action thread plays the root action, which decides which look thread follows the pitch. */
  let onRootAction = true;
  /** Whether the body thread follows the snapshot (the sim decides its timing) or plays in real time. */
  let scrubbedBody = false;
  let thread: ImageThread | undefined;
  let weaponKey: null | string = null;
  let weapon: ReturnType<WeaponModel['create']> | undefined;
  let imageAction: AnimationAction | undefined;
  let imageClip: string | undefined;
  let imageTimeScaleValue = 1;
  /** An entered sequence waiting for the weapon shape to arrive (it loads after the bot appears). */
  let pendingEntry = false;
  /** Threads a dev pose holds still (dev only); `undefined` plays them in real time. */
  let pinned: PinnedThreads | undefined;

  /**
   * Sets the body's root, arm and `look` threads by name; a sequence the shape lacks leaves the thread as it was
   * (`setRootThread` fails). A root thread that follows the sim is moved by `syncBodyThread`, with a transition; any other
   * is put on its sequence at once (`TSShapeInstance::setSequence`).
   */
  const setBody = (
    rootWanted: string,
    armWanted: string,
    followsSim: boolean
  ) => {
    if (composer === undefined) {
      return;
    }

    if (rootWanted !== rootName) {
      const index = bot.sequenceIndex(rootWanted);

      if (index >= 0) {
        rootName = rootWanted;

        if (!followsSim) {
          composer.setBody(index, 0);
          lastBody = undefined;
        }
      }
    }

    if (armWanted !== armName) {
      const index = bot.sequenceIndex(armWanted);

      if (index >= 0) {
        arm.sequence = index;
        armName = armWanted;
      }
    }

    if (look.sequence < 0) {
      look.sequence = bot.sequenceIndex(LOOK_SEQUENCE);
    }
  };

  /**
   * Puts the action thread where the sim's is: its sequence, its position and its transition, each moved on by the frame's
   * `alpha` of a tick, as the entity's position is (`bodyThreadPosition`, `bodyTransitionProgress`). A sequence change
   * starts a transition from the pose the bot showed when the sim switched: the previous snapshot's thread one tick on
   * (the animation advances before the selector in `Player::processTick`, `bin:0x4b054a`, `bin:0x4b0790`).
   */
  const syncBodyThread = (
    entity: AnimatedEntity,
    scrubbed: boolean,
    alpha: number
  ) => {
    scrubbedBody = scrubbed && entity.bodySequence !== null;

    const sim = entity.bodySequence;
    const index =
      composer === undefined ? -1 : bot.sequenceIndex(rootName ?? '');
    const sequence = bot.rig?.sequences[index];

    if (
      composer === undefined ||
      !scrubbedBody ||
      sim === null ||
      sequence === undefined
    ) {
      lastBody = undefined;

      return;
    }

    const previous = lastBody;
    // A different sequence, or the same one restarted (the transition's progress went back to the start).
    const changed =
      previous !== undefined &&
      (previous.index !== index || entity.bodyBlend < previous.blend);

    if (previous === undefined || (changed && entity.bodyBlend >= 1)) {
      composer.setBody(index, entity.bodyPosition);
    } else if (changed) {
      // The old thread as it stood when the sim switched, then the transition from that pose.
      composer.setBodyState(
        bodyThreadPosition(
          previous.cyclic,
          previous.position,
          previous.timeScale,
          previous.duration,
          1
        ),
        bodyTransitionProgress(
          previous.sim,
          previous.blend,
          previous.timeScale,
          1
        ),
        previous.blend < 1
      );
      composer.transitionBody(index, entity.bodyPosition);
    }

    lastBody = {
      blend: entity.bodyBlend,
      cyclic: sequence.cyclic,
      duration: sequence.duration,
      index,
      position: entity.bodyPosition,
      sim,
      timeScale: entity.bodyTimeScale
    };
    composer.setBodyState(
      bodyThreadPosition(
        sequence.cyclic,
        entity.bodyPosition,
        entity.bodyTimeScale,
        sequence.duration,
        alpha
      ),
      bodyTransitionProgress(
        sim,
        entity.bodyBlend,
        entity.bodyTimeScale,
        alpha
      ),
      entity.bodyBlend < 1
    );
  };

  /** Starts the image thread's sequence on the weapon shape, scaled to the state's timeout (`shapeImage.cc:1591`). */
  const startImage = (
    mounted: ReturnType<WeaponModel['create']>,
    sequence: string,
    state: ImageStateName
  ) => {
    const clip = mounted.clip(sequence);

    if (clip === undefined) {
      return;
    }

    imageAction?.stop();
    imageTimeScaleValue = imageTimeScale(
      clip.duration,
      imageTimeoutMs(content, weaponKey, state)
    );
    imageAction = mounted.mixer.clipAction(clip);
    imageAction.setLoop(LoopOnce, 1);
    imageAction.clampWhenFinished = true;
    imageAction.reset().play();
    imageAction.timeScale = imageTimeScaleValue;
    imageClip = clip.name;
  };

  /** Mounts or unmounts the weapon shape on `Mount0` so it follows the entity's mounted weapon. */
  const syncWeapon = (mounted: null | string, model?: WeaponModel) => {
    if (mounted !== weaponKey && weapon !== undefined) {
      weapon.root.removeFromParent();
      weapon = undefined;
      imageAction = undefined;
      imageClip = undefined;
    }

    weaponKey = mounted;

    if (
      weapon === undefined &&
      model !== undefined &&
      bot.mount !== undefined
    ) {
      weapon = model.create();
      bot.mount.add(weapon.root);
      pendingEntry = thread?.sequence !== undefined;
    }
  };

  /** Brings every thread to the entity's weapon, image state and look pitch. */
  const sync = (
    entity: AnimatedEntity,
    pitch: number,
    model?: WeaponModel,
    alpha = 0
  ) => {
    const body = bodySequences(entity.mountedWeapon);
    const named =
      pinned === undefined ? bodySequenceName(entity.bodySequence) : undefined;
    const root = pinned?.rootSequence ?? named ?? body.root;
    onRootAction =
      pinned === undefined
        ? isRootSequence(entity.bodySequence)
        : root === body.root;
    setBody(root, body.arm, named !== undefined);
    bodyIndex = entity.bodySequence;
    syncBodyThread(entity, named !== undefined, alpha);
    syncWeapon(entity.mountedWeapon, model);

    const moving = pinned?.imageState === 'moving';

    if (weapon !== undefined) {
      weapon.root.visible = weaponVisible(
        moving ? 'moving' : (pinned?.imageState ?? entity.imageState)
      );
    }

    const pinnedState =
      pinned?.imageState === undefined || pinned.imageState === 'moving'
        ? undefined
        : pinned.imageState;
    const step = stepImageThread(
      thread,
      entity.mountedWeapon,
      pinnedState ?? entity.imageState
    );
    const forced =
      pinned?.imageSequence ?? (moving ? MOVING_SEQUENCE : undefined);

    thread =
      forced === undefined || forced === step.thread.sequence
        ? step.thread
        : {
            ...step.thread,
            sequence: forced,
            sequenceState: step.thread.state
          };
    pendingEntry ||= step.entered || thread !== step.thread;

    if (
      pendingEntry &&
      weapon !== undefined &&
      thread.sequence !== undefined &&
      thread.sequenceState !== null
    ) {
      startImage(weapon, thread.sequence, thread.sequenceState);
      pendingEntry = false;
    }

    const positions = lookPositions(pinned?.pitch ?? pitch, onRootAction);

    armPos = positions.arm;
    lookPos = positions.look;

    arm.position = armPos;
    look.position = lookPos;
    holdPinned();
    pose();
  };

  /** Composes the threads' pose and writes it onto the bones (the engine's `animateNodes`, then the node transforms). */
  const pose = () => {
    if (composer === undefined) {
      return;
    }

    composer.compose();

    for (let node = 0; node < bones.length; node++) {
      const bone = bones[node];

      if (bone !== undefined) {
        bone.quaternion.fromArray(composer.rotation, node * 4);
        bone.position.fromArray(composer.translation, node * 3);
      }
    }
  };

  /** Puts the pinned threads at their positions and poses the meshes there (dev pose only). */
  const holdPinned = () => {
    if (pinned === undefined) {
      return;
    }

    composer?.setBodyState(pinned.rootPosition, 1, false);

    if (imageAction !== undefined) {
      imageAction.time = pinned.imagePosition * imageAction.getClip().duration;
    }

    pose();
    weapon?.mixer.update(0);
  };

  /** Holds the root and image threads at fixed positions, or plays them again with `undefined`. */
  const pin = (threads: PinnedThreads | undefined) => {
    pinned = threads;

    if (threads !== undefined && armName !== undefined) {
      setBody(threads.rootSequence, armName, false);
    }

    holdPinned();
  };

  /** Advances the playing threads by real time; a pinned bot stays where it is held. */
  const update = (seconds: number) => {
    if (pinned !== undefined) {
      return;
    }

    const sequence =
      composer === undefined
        ? undefined
        : bot.rig?.sequences[bot.sequenceIndex(rootName ?? '')];

    // A root thread the sim does not drive plays in real time.
    if (composer !== undefined && !scrubbedBody && sequence !== undefined) {
      composer.setBodyState(
        bodyThreadPosition(
          sequence.cyclic,
          composer.body.position,
          1,
          sequence.duration,
          seconds / TICK_SECONDS
        ),
        1,
        false
      );
    }

    weapon?.mixer.update(seconds);
  };

  /** The clips the threads are on, for the log and the test seam. */
  const active = () => ({
    armClip: armName ?? null,
    armPosition: armPos,
    bodySequence: bodyIndex,
    fading: composer?.body.inTransition ?? false,
    imageClip: imageClip ?? null,
    imagePosition:
      imageAction === undefined
        ? null
        : Math.min(1, imageAction.time / imageAction.getClip().duration),
    imageScale: pinned?.imageScale ?? imageTimeScaleValue,
    imageSequence: thread?.sequence ?? null,
    imageState:
      pinned?.imageState === 'moving' ? 'moving' : (thread?.state ?? null),
    lookClip: bot.rig?.sequences[look.sequence]?.name ?? null,
    lookPosition: lookPos,
    rootClip: rootName ?? null,
    rootPosition: composer?.body.position ?? null,
    rootScale: composer === undefined ? null : scrubbedBody ? 0 : 1,
    weapon: weaponKey,
    weaponLoaded: weapon !== undefined
  });

  /** Every node's model-space matrix in Torque's axes, for the body and the mounted weapon (dev pose only). */
  const nodes = () => ({
    bot: torqueNodeMatrices(bot.model),
    weapon: weapon === undefined ? null : torqueNodeMatrices(weapon.model)
  });

  return { active, nodes, pin, sync, update };
};

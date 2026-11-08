// Plays one bot's animation threads from its snapshot entity (T-065): the body's `shot<itemType>root` and
// `shot<itemType>look` for the mounted weapon, the `look` thread beside it (T-028), and the weapon's own image thread
// for the image state. Which sequence each one plays is `image-animation.ts`; this file only drives three.js mixers
// (INV-STRUCTURE-005).
import type { ImageStateName } from '@botzin/snapshot/types';
import type { AnimationAction } from 'three/webgpu';

import { AdditiveAnimationBlendMode, LoopOnce } from 'three/webgpu';

import type { PoseImageState } from './dev-pose.ts';
import type { ImageThread } from './image-animation.ts';
import type { BotInstance, WeaponModel } from './match-model.ts';

import {
  bodySequenceName,
  bodyThreadPosition,
  isRootSequence,
  startsFade
} from './body-animation.ts';
import {
  bodySequences,
  imageTimeoutMs,
  imageTimeScale,
  lookPositions,
  stepImageThread,
  weaponVisible
} from './image-animation.ts';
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

/** Creates the animator of one bot over its mixer, and the content it reads state timeouts from. */
export const createBotAnimator = (bot: BotInstance, content: unknown) => {
  let rootName: string | undefined;
  let armName: string | undefined;
  let rootAction: AnimationAction | undefined;
  let armAction: AnimationAction | undefined;
  let lookAction: AnimationAction | undefined;
  /** The sequence a transition is leaving, held where the thread left it while it fades out (`bodyBlend` below 1). */
  let fadeAction: AnimationAction | undefined;
  /** The sim's body sequence index of the last sync, to see when the action changed. */
  let bodyIndex: null | number = null;
  let armPos = 0.5;
  let lookPos = 0.5;
  /** Whether the action thread plays the root action, which decides which look thread follows the pitch. */
  let onRootAction = true;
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

  /** Sets the body's root, arm and `look` threads; a sequence the shape lacks leaves the thread as it was (`setRootThread` fails). */
  const setBody = (rootWanted: string, armWanted: string, fade = false) => {
    const root = rootWanted === rootName ? undefined : bot.clip(rootWanted);
    const arm = armWanted === armName ? undefined : bot.clip(armWanted);

    if (root !== undefined) {
      fadeAction?.stop();
      fadeAction = undefined;

      if (fade && rootAction !== undefined) {
        // The old sequence is held where it was left and blended out (`TSThread::transitionToSequence`).
        fadeAction = rootAction;
        fadeAction.timeScale = 0;
      } else {
        rootAction?.stop();
      }

      rootAction = bot.mixer.clipAction(root).reset().play();
      rootName = rootWanted;
    }

    if (arm !== undefined) {
      armAction?.stop();
      // The arm thread never advances: it is scrubbed by the look pitch. Blend sequences hold deltas that stock
      // post-multiplies onto the other threads (`docs/research/asset-formats.md`), which is three.js' additive mode.
      armAction = bot.mixer.clipAction(arm);
      armAction.blendMode = AdditiveAnimationBlendMode;
      armAction.reset().play();
      armAction.timeScale = 0;
      armName = armWanted;
    }

    const look = lookAction === undefined ? bot.clip(LOOK_SEQUENCE) : undefined;

    if (look !== undefined) {
      // A second thread on the same blend sequence the arm thread may also play (`setNormalAnim`): its own clip copy, so
      // the mixer keeps two actions (`bin:0x4a3af0` adds both threads).
      lookAction = bot.mixer.clipAction(look.clone());
      lookAction.blendMode = AdditiveAnimationBlendMode;
      lookAction.reset().play();
      lookAction.timeScale = 0;
    }
  };

  /**
   * Puts the root thread where the sim's action thread is: scrubbed to its position (the sim decides the timing, as for the
   * arm thread), with the previous sequence blended out while a transition runs. A bot with no body action plays in real time.
   */
  const syncBodyThread = (
    entity: AnimatedEntity,
    scrubbed: boolean,
    alpha: number
  ) => {
    if (rootAction === undefined) {
      return;
    }

    if (!scrubbed || entity.bodySequence === null) {
      rootAction.timeScale = scrubbed ? 0 : 1;
      rootAction.weight = 1;

      return;
    }

    const duration = rootAction.getClip().duration;

    rootAction.timeScale = 0;
    rootAction.time =
      bodyThreadPosition(
        entity.bodySequence,
        entity.bodyPosition,
        entity.bodyTimeScale,
        duration,
        alpha
      ) * duration;

    if (fadeAction !== undefined && entity.bodyBlend < 1) {
      rootAction.weight = entity.bodyBlend;
      fadeAction.weight = 1 - entity.bodyBlend;
    } else {
      fadeAction?.stop();
      fadeAction = undefined;
      rootAction.weight = 1;
    }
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
    const fade =
      pinned === undefined &&
      startsFade(bodyIndex, entity.bodySequence, entity.bodyBlend);

    onRootAction =
      pinned === undefined
        ? isRootSequence(entity.bodySequence)
        : root === body.root;
    setBody(root, body.arm, fade);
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

    if (armAction !== undefined) {
      armAction.time = armPos * armAction.getClip().duration;
    }

    if (lookAction !== undefined) {
      lookAction.time = lookPos * lookAction.getClip().duration;
    }

    holdPinned();

    if (pinned === undefined) {
      bot.mixer.update(0);
    }
  };

  /** Puts the pinned threads at their positions and poses the meshes there (dev pose only). */
  const holdPinned = () => {
    if (pinned === undefined) {
      return;
    }

    if (rootAction !== undefined) {
      rootAction.time = pinned.rootPosition * rootAction.getClip().duration;
    }

    if (imageAction !== undefined) {
      imageAction.time = pinned.imagePosition * imageAction.getClip().duration;
    }

    bot.mixer.update(0);
    weapon?.mixer.update(0);
  };

  /** Holds the root and image threads at fixed positions, or plays them again with `undefined`. */
  const pin = (threads: PinnedThreads | undefined) => {
    pinned = threads;

    if (threads !== undefined && armName !== undefined) {
      setBody(threads.rootSequence, armName);
    }

    holdPinned();
  };

  /** Advances the playing threads by real time; a pinned bot stays where it is held. */
  const update = (seconds: number) => {
    if (pinned !== undefined) {
      return;
    }

    bot.mixer.update(seconds);
    weapon?.mixer.update(seconds);
  };

  /** A thread's position, 0 to 1 of its clip. */
  const fraction = (action: AnimationAction | undefined) => {
    const duration = action?.getClip().duration ?? 0;

    return action === undefined || duration === 0
      ? null
      : (action.time % duration) / duration;
  };

  /** The clips the threads are on, for the log and the test seam. */
  const active = () => ({
    armClip: armName ?? null,
    armPosition: armPos,
    bodySequence: bodyIndex,
    fading: fadeAction !== undefined,
    imageClip: imageClip ?? null,
    imagePosition:
      imageAction === undefined
        ? null
        : Math.min(1, imageAction.time / imageAction.getClip().duration),
    imageScale: pinned?.imageScale ?? imageTimeScaleValue,
    imageSequence: thread?.sequence ?? null,
    imageState:
      pinned?.imageState === 'moving' ? 'moving' : (thread?.state ?? null),
    lookClip: lookAction?.getClip().name ?? null,
    lookPosition: lookPos,
    rootClip: rootName ?? null,
    rootPosition: fraction(rootAction),
    rootScale: rootAction?.timeScale ?? null,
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

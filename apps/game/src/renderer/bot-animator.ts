// Plays one bot's animation threads from its snapshot entity (T-065): the body's `shot<itemType>root` and
// `shot<itemType>look` for the mounted weapon, the `look` thread beside it (T-028), and the weapon's own image thread
// for the image state. Which sequence each one plays is `image-animation.ts`; this file drives the kit's pose state and
// clip player (`render-kit/animation/`), with no three.js mixer (T-369; INV-STRUCTURE-005).
import type { ImageStateName } from '@botzin/snapshot/types';
import type { AnimationClip, Object3D } from 'three/webgpu';

import { createLogger } from '@botzin/log/logger';

import type { ClipPlayer } from '../render-kit/animation/clip-sampler.ts';
import type { BlendThread } from '../render-kit/animation/thread-pose.ts';
import type {
  BotInstance,
  WeaponModel
} from '../render-kit/shapes/shape-template.ts';
import type { PoseImageState } from './dev-pose.ts';
import type { ImageThread } from './image-animation.ts';

import {
  bodySequenceName,
  bodyThreadPositionFrom,
  bodyTransitionProgressFrom,
  isRootSequence,
  THREAD_ALPHA,
  THREAD_BLEND,
  THREAD_DURATION,
  THREAD_POSITION,
  THREAD_TIME_SCALE,
  TICK_SECONDS
} from '../render-kit/animation/body-animation.ts';
import { createClipPlayer } from '../render-kit/animation/clip-sampler.ts';
import {
  BODY_POSITION,
  BODY_PROGRESS,
  createPoseState,
  samplePose,
  setBlendThreads,
  setBodySequence,
  setBodyStateCells,
  transitionBodySequence
} from '../render-kit/animation/thread-pose.ts';
import { torqueNodeMatrices } from '../render-kit/animation/torque-nodes.ts';
import { MOUNT_NODE } from '../render-kit/shapes/shape-template.ts';
import {
  bodySequences,
  imageTimeoutMs,
  imageTimeScale,
  newImageThread,
  placeLookThreadsFrom,
  stepImageThreadInto,
  weaponVisible
} from './image-animation.ts';

/** Slots of the animator's `lastCells`. */
/** The cells of `syncFromCells`'s input: the look pitch and the frame's fraction of a tick (T-330: no double is passed to the call). */
export const SYNC_PITCH = 0;
export const SYNC_ALPHA = 1;
const LAST_BLEND = 0;
const LAST_DURATION = 1;
const LAST_POSITION = 2;
const LAST_TIME_SCALE = 3;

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

/**
 * Takes over a bone's local transform: from now on {@link poseBoneMatrix} writes its `matrix` and the bone's
 * `matrixAutoUpdate` is off, so the world matrix is built from that matrix. `position.x/y/z` read the matrix's translation
 * (the shadow follows the pelvis, `match-engine.ts` `shadowNodeOffset`), and `quaternion` and `rotation` are no longer kept:
 * their setters run the bone's change callbacks (an Euler solve), and a three.js vector or quaternion stores each component
 * in a field, which the browser boxes per store when the field has gone generic (T-329: the 1.9 KB per frame of `pose`).
 */
const adoptBone = (bone: Object3D) => {
  const te = bone.matrix.elements;

  bone.matrixAutoUpdate = false;
  for (const [axis, at] of [
    ['x', 12],
    ['y', 13],
    ['z', 14]
  ] as const) {
    Object.defineProperty(bone.position, axis, {
      configurable: true,
      enumerable: true,
      /** Reads the translation from the matrix. */
      get: () => te[at],
      /** Writes the translation to the matrix. */
      set: (value: number) => {
        te[at] = value;
      }
    });
  }
};

/**
 * Writes a bone's local matrix from a rotation (four floats `x, y, z, w` at `rotationAt`) and a translation (three floats at
 * `translationAt`): the arithmetic of `Matrix4.compose` (`three/src/math/Matrix4.js`), through the matrix's elements only.
 */
const poseBoneMatrix = (
  bone: Object3D,
  rotation: Float32Array,
  rotationAt: number,
  translation: Float32Array,
  translationAt: number
) => {
  const x = rotation[rotationAt] ?? 0;
  const y = rotation[rotationAt + 1] ?? 0;
  const z = rotation[rotationAt + 2] ?? 0;
  const w = rotation[rotationAt + 3] ?? 1;
  const { scale } = bone;
  const te = bone.matrix.elements;
  const x2 = x + x;
  const y2 = y + y;
  const z2 = z + z;
  const xx = x * x2;
  const xy = x * y2;
  const xz = x * z2;
  const yy = y * y2;
  const yz = y * z2;
  const zz = z * z2;
  const wx = w * x2;
  const wy = w * y2;
  const wz = w * z2;

  te[0] = (1 - (yy + zz)) * scale.x;
  te[1] = (xy + wz) * scale.x;
  te[2] = (xz - wy) * scale.x;
  te[3] = 0;
  te[4] = (xy - wz) * scale.y;
  te[5] = (1 - (xx + zz)) * scale.y;
  te[6] = (yz + wx) * scale.y;
  te[7] = 0;
  te[8] = (xz + wy) * scale.z;
  te[9] = (yz - wx) * scale.z;
  te[10] = (1 - (xx + yy)) * scale.z;
  te[11] = 0;
  te[12] = translation[translationAt] ?? 0;
  te[13] = translation[translationAt + 1] ?? 0;
  te[14] = translation[translationAt + 2] ?? 0;
  te[15] = 1;
  bone.matrixWorldNeedsUpdate = true;
};

const log = createLogger().scope('animation');

/** Creates the animator of one bot over its pose state, and the content it reads state timeouts from. */
export const createBotAnimator = (
  bot: BotInstance,
  content: unknown,
  warn = log.warn
) => {
  // The bot's pose state over its shape's shared data (animation.md, "Per-instance pose state").
  const bodyPose = bot.rig === undefined ? undefined : createPoseState(bot.rig);
  /** A zero position for `setBodySequence`, in a cell (a double passed to a call is boxed, T-329). */
  const zeroCell = new Float64Array(1);
  /** The pinned root position and a full transition progress for the dev pose. */
  const pinCells = new Float64Array(2);
  const { bones } = bot;
  /** The arm thread (`Player+0x8c0`): never advances, the look pitch scrubs it. */
  const arm: BlendThread = { cell: Float64Array.of(0.5), sequence: -1 };
  /** The `look` thread (`Player+0x8c4`), the same. */
  const look: BlendThread = { cell: Float64Array.of(0.5), sequence: -1 };

  if (bodyPose !== undefined) {
    setBlendThreads(
      bodyPose,
      BLEND_ORDER.map((name) => (name === 'arm' ? arm : look))
    );
  }

  let rootName: string | undefined;
  /** The rig index of {@link rootName}, kept so no frame looks the name up (`sequenceIndex` lowercases it): -1 before one is set. */
  let rootIndex = -1;
  let armName: string | undefined;
  /**
   * The sim's body thread as of the last sync, to see a sequence change or a transition restarting. One record rewritten
   * in place (a frame makes none), valid while `hasLastBody`.
   */
  const lastBody = {
    cyclic: false,
    /** The index in the rig. */
    index: 0,
    /** The sim's sequence index. */
    sim: 0
  };
  /**
   * The last body record's doubles (`LAST_*`): a double stored into a plain object's field allocates 12 B in optimised code
   * once the field is tagged, a store into a typed array does not (T-329, `docs/research/hud-allocation.md`).
   */
  const lastCells = new Float64Array(4);
  let hasLastBody = false;
  /** The body thread's position and transition progress of the frame, computed into a typed pair (`BODY_*` slots). */
  const bodyCells = new Float64Array(2);
  /** The inputs of the body thread's position and transition (`THREAD_*` slots of `bodyThreadPositionFrom`). */
  const threadCells = new Float64Array(5);
  /** The look pitch of the frame, for `placeLookThreadsFrom`. */
  const lookPitch = new Float64Array(1);
  /** The entity's body position of the frame, for `setBodyAt` and `transitionBodyAt`. */
  const entityPosition = new Float64Array(1);
  /** Whether the bones' transforms are taken over (`adoptBone`), done at the first pose. */
  let adopted = false;
  /** The sim's body sequence index of the last sync, to see when the action changed. */
  let bodyIndex: null | number = null;
  /** Whether the action thread plays the root action, which decides which look thread follows the pitch. */
  let onRootAction = true;
  /** Whether the body thread follows the snapshot (the sim decides its timing) or plays in real time. */
  let scrubbedBody = false;
  let thread: ImageThread | undefined;
  /** The two records the image thread alternates between on a state entry (`stepImageThreadInto` reads one, writes the other). */
  const threadRecords = [newImageThread(), newImageThread()] as const;
  let weaponKey: null | string = null;
  let weapon: ReturnType<WeaponModel['create']> | undefined;
  /** Image clips the clip player refused, warned about once each. */
  const refusedClips = new Set<AnimationClip>();
  /** The clip player of the mounted weapon's shape, made with its first image clip. */
  let weaponPlayer: ClipPlayer | undefined;
  /** The player's index of each image clip met (-1: the player cannot play it). */
  const playerClips = new Map<AnimationClip, number>();
  /** The player's index of the image clip playing, -1 when none is. */
  let imageIndex = -1;
  /** The image clip's time in seconds, in a typed cell: it moves every frame. */
  const imageTime = new Float64Array(1);
  /** The playing image clip's length in seconds (`ClipPlayer.duration`), kept when it starts so a frame does not ask for it. */
  const imageLength = new Float64Array(1);
  let imageClip: string | undefined;
  /**
   * The image clip's playback speed (`imageTimeScale`), in a typed cell: a double written to a closure variable is boxed on
   * every write, and a state entry writes it (T-329).
   */
  const imageScaleCell = Float64Array.of(1);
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
    if (bodyPose === undefined) {
      return;
    }

    if (rootWanted !== rootName) {
      const index = bot.sequenceIndex(rootWanted);

      if (index >= 0) {
        rootName = rootWanted;
        rootIndex = index;

        if (!followsSim) {
          setBodySequence(bodyPose, index, zeroCell, 0);
          hasLastBody = false;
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
    inputs: Float64Array
  ) => {
    scrubbedBody = scrubbed && entity.bodySequence !== null;

    const sim = entity.bodySequence;
    const index = bodyPose === undefined ? -1 : rootIndex;
    const sequence = bot.rig?.sequences[index];

    if (
      bodyPose === undefined ||
      !scrubbedBody ||
      sim === null ||
      sequence === undefined
    ) {
      hasLastBody = false;

      return;
    }

    const previous = lastBody;

    // The entity's position in a cell, for the calls that take it (a pooled record's field is an unboxed double, T-329).
    entityPosition[0] = entity.bodyPosition;
    // A different sequence, or the same one restarted (the transition's progress went back to the start).
    const changed =
      hasLastBody &&
      (previous.index !== index ||
        entity.bodyBlend < (lastCells[LAST_BLEND] ?? 0));

    if (!hasLastBody || (changed && entity.bodyBlend >= 1)) {
      setBodySequence(bodyPose, index, entityPosition, 0);
    } else if (changed) {
      // The old thread as it stood when the sim switched, then the transition from that pose.
      threadCells[THREAD_POSITION] = lastCells[LAST_POSITION] ?? 0;
      threadCells[THREAD_TIME_SCALE] = lastCells[LAST_TIME_SCALE] ?? 0;
      threadCells[THREAD_DURATION] = lastCells[LAST_DURATION] ?? 0;
      threadCells[THREAD_ALPHA] = 1;
      threadCells[THREAD_BLEND] = lastCells[LAST_BLEND] ?? 0;
      bodyThreadPositionFrom(
        bodyCells,
        BODY_POSITION,
        previous.cyclic,
        threadCells
      );
      bodyTransitionProgressFrom(
        bodyCells,
        BODY_PROGRESS,
        previous.sim,
        threadCells
      );
      setBodyStateCells(bodyPose, bodyCells, (lastCells[LAST_BLEND] ?? 0) < 1);
      transitionBodySequence(bodyPose, index, entityPosition, 0);
    }

    lastCells[LAST_BLEND] = entity.bodyBlend;
    lastBody.cyclic = sequence.cyclic;
    lastCells[LAST_DURATION] = sequence.duration;
    lastBody.index = index;
    lastCells[LAST_POSITION] = entity.bodyPosition;
    lastBody.sim = sim;
    lastCells[LAST_TIME_SCALE] = entity.bodyTimeScale;
    hasLastBody = true;
    // The entity's numbers go through `threadCells`: the records are pooled and rewritten in place, so their fields hold
    // unboxed doubles, and passing one to a call that is not inlined boxes it (T-329).
    threadCells[THREAD_POSITION] = entity.bodyPosition;
    threadCells[THREAD_TIME_SCALE] = entity.bodyTimeScale;
    threadCells[THREAD_DURATION] = sequence.duration;
    threadCells[THREAD_ALPHA] = inputs[SYNC_ALPHA] ?? 0;
    threadCells[THREAD_BLEND] = entity.bodyBlend;
    bodyThreadPositionFrom(
      bodyCells,
      BODY_POSITION,
      sequence.cyclic,
      threadCells
    );
    bodyTransitionProgressFrom(bodyCells, BODY_PROGRESS, sim, threadCells);
    setBodyStateCells(bodyPose, bodyCells, entity.bodyBlend < 1);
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

    imageScaleCell[0] = imageTimeScale(
      clip.duration,
      imageTimeoutMs(content, weaponKey, state)
    );
    imageClip = clip.name;

    // The clip plays through the clip player: the mixer's per-track evaluation allocated 240 B per frame while a state's
    // clip was held (T-329).
    weaponPlayer ??= createClipPlayer(mounted.model);

    let index = playerClips.get(clip);

    if (index === undefined) {
      index = weaponPlayer.add(clip);
      playerClips.set(clip, index);
    }

    imageIndex = index;

    if (index >= 0) {
      imageTime[0] = 0;
      weaponPlayer.durationInto(index, imageLength, 0);

      return;
    }

    // Every image clip of the converted shapes plays through the clip player (T-369: step keys included); a clip it
    // cannot play leaves the image thread at rest rather than bring back the mixer, and says so once.
    if (!refusedClips.has(clip)) {
      refusedClips.add(clip);
      warn('image clip not playable by the clip player', { clip: clip.name });
    }
  };

  /** Mounts or unmounts the weapon shape on `Mount0` so it follows the entity's mounted weapon. */
  const syncWeapon = (mounted: null | string, model?: WeaponModel) => {
    if (mounted !== weaponKey && weapon !== undefined) {
      weapon.root.removeFromParent();
      weapon = undefined;
      imageClip = undefined;
      imageIndex = -1;
      weaponPlayer = undefined;
      playerClips.clear();
    }

    weaponKey = mounted;

    if (
      weapon === undefined &&
      model !== undefined &&
      bot.mount !== undefined
    ) {
      weapon = model.create();
      bot.view.mount(weapon.root, MOUNT_NODE);
      pendingEntry = thread?.sequence !== undefined;
    }
  };

  /** Brings every thread to the entity's weapon, image state and look pitch. */
  const syncFromCells = (
    entity: AnimatedEntity,
    inputs: Float64Array,
    model?: WeaponModel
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
    syncBodyThread(entity, named !== undefined, inputs);
    syncWeapon(entity.mountedWeapon, model);

    const moving = pinned?.imageState === 'moving';

    if (weapon !== undefined) {
      weapon.view.setVisible(
        weaponVisible(
          moving ? 'moving' : (pinned?.imageState ?? entity.imageState)
        )
      );
    }

    const pinnedState =
      pinned?.imageState === undefined || pinned.imageState === 'moving'
        ? undefined
        : pinned.imageState;
    const imageState = pinnedState ?? entity.imageState;
    // The thread changes only on entering a state or another weapon, into whichever of the two records is not the current
    // one (`stepImageThreadInto`), so neither a frame nor a state entry makes an object (T-329).
    let stepped: ImageThread;
    let entered = false;

    if (
      thread?.weapon !== entity.mountedWeapon ||
      thread.state !== imageState
    ) {
      const target =
        thread === threadRecords[0] ? threadRecords[1] : threadRecords[0];

      entered = stepImageThreadInto(
        thread,
        entity.mountedWeapon,
        imageState,
        target
      );
      stepped = target;
    } else {
      stepped = thread;
    }

    const forced =
      pinned?.imageSequence ?? (moving ? MOVING_SEQUENCE : undefined);

    thread =
      forced === undefined || forced === stepped.sequence
        ? stepped
        : {
            ...stepped,
            sequence: forced,
            sequenceState: stepped.state
          };
    pendingEntry ||= entered || thread !== stepped;

    if (
      pendingEntry &&
      weapon !== undefined &&
      thread.sequence !== undefined &&
      thread.sequenceState !== null
    ) {
      startImage(weapon, thread.sequence, thread.sequenceState);
      pendingEntry = false;
    }

    lookPitch[0] = inputs[SYNC_PITCH] ?? 0;
    if (pinned?.pitch !== undefined) {
      lookPitch[0] = pinned.pitch;
    }
    placeLookThreadsFrom(lookPitch, onRootAction, arm, look);
    holdPinned();
    pose();
  };

  /** Composes the threads' pose and writes it onto the bones (the engine's `animateNodes`, then the node transforms). */
  const pose = () => {
    if (bodyPose === undefined) {
      return;
    }

    samplePose(bodyPose);

    for (let node = 0; node < bones.length; node++) {
      const bone = bones[node];

      if (bone !== undefined) {
        if (!adopted) {
          adoptBone(bone);
        }

        poseBoneMatrix(
          bone,
          bodyPose.rotation,
          node * 4,
          bodyPose.translation,
          node * 3
        );
      }
    }

    adopted = true;
  };

  /** Puts the pinned threads at their positions and poses the meshes there (dev pose only). */
  const holdPinned = () => {
    if (pinned === undefined) {
      return;
    }

    if (bodyPose !== undefined) {
      pinCells[BODY_POSITION] = pinned.rootPosition;
      pinCells[BODY_PROGRESS] = 1;
      setBodyStateCells(bodyPose, pinCells, false);
    }

    if (imageIndex >= 0 && weaponPlayer !== undefined) {
      imageTime[0] = pinned.imagePosition * weaponPlayer.duration(imageIndex);
      weaponPlayer.apply(imageIndex, imageTime, false);
    }

    pose();
  };

  /** Holds the root and image threads at fixed positions, or plays them again with `undefined`. */
  const pin = (threads: PinnedThreads | undefined) => {
    pinned = threads;

    if (threads !== undefined && armName !== undefined) {
      setBody(threads.rootSequence, armName, false);
    }

    holdPinned();
  };

  /** The cells `sync` fills for {@link syncFromCells}. */
  const syncInputs = new Float64Array(2);
  /** {@link syncFromCells} with the look pitch and the tick fraction as numbers (tests and the dev pose). */
  const sync = (
    entity: AnimatedEntity,
    pitch: number,
    model?: WeaponModel,
    alpha = 0
  ) => {
    syncInputs[SYNC_PITCH] = pitch;
    syncInputs[SYNC_ALPHA] = alpha;
    syncFromCells(entity, syncInputs, model);
  };

  /** Advances the playing threads by real time; a pinned bot stays where it is held. */
  const update = (seconds: number) => {
    if (pinned !== undefined) {
      return;
    }

    const sequence =
      bodyPose === undefined ? undefined : bot.rig?.sequences[rootIndex];

    // A root thread the sim does not drive plays in real time. Its numbers go through `threadCells`: a double read from a
    // field and passed to a call that is not inlined is boxed at the call, one copied into a typed array is not (T-329).
    if (bodyPose !== undefined && !scrubbedBody && sequence !== undefined) {
      threadCells[THREAD_POSITION] = bodyPose.body.position;
      threadCells[THREAD_TIME_SCALE] = 1;
      threadCells[THREAD_DURATION] = sequence.duration;
      threadCells[THREAD_ALPHA] = seconds / TICK_SECONDS;
      bodyThreadPositionFrom(
        bodyCells,
        BODY_POSITION,
        sequence.cyclic,
        threadCells
      );
      bodyCells[BODY_PROGRESS] = 1;
      setBodyStateCells(bodyPose, bodyCells, false);
    }

    if (imageIndex >= 0 && weaponPlayer !== undefined) {
      // `AnimationAction._updateTime` for a clip that plays once and holds its end. The clip's length was kept in a cell
      // when it started (`startImage`): `duration` returns a double, boxed when the call is not inlined (T-329).
      const length = imageLength[0] ?? 0;
      const next = (imageTime[0] ?? 0) + seconds * (imageScaleCell[0] ?? 1);

      imageTime[0] = next > length ? length : next;
      weaponPlayer.apply(imageIndex, imageTime, false);
    }
  };

  /** The clips the threads are on, for the log and the test seam. */
  const active = () => ({
    armClip: armName ?? null,
    armPosition: arm.cell[0] ?? 0,
    bodySequence: bodyIndex,
    fading: bodyPose?.body.inTransition ?? false,
    imageClip: imageClip ?? null,
    imagePosition:
      imageIndex >= 0 && weaponPlayer !== undefined
        ? Math.min(1, (imageTime[0] ?? 0) / weaponPlayer.duration(imageIndex))
        : null,
    imageScale: pinned?.imageScale ?? imageScaleCell[0] ?? 1,
    imageSequence: thread?.sequence ?? null,
    imageState:
      pinned?.imageState === 'moving' ? 'moving' : (thread?.state ?? null),
    lookClip: bot.rig?.sequences[look.sequence]?.name ?? null,
    lookPosition: look.cell[0] ?? 0,
    rootClip: rootName ?? null,
    rootPosition: bodyPose?.body.position ?? null,
    rootScale: bodyPose === undefined ? null : scrubbedBody ? 0 : 1,
    weapon: weaponKey,
    weaponLoaded: weapon !== undefined
  });

  /** Every node's model-space matrix in Torque's axes, for the body and the mounted weapon (dev pose only). */
  const nodes = () => ({
    bot: torqueNodeMatrices(bot.model),
    weapon: weapon === undefined ? null : torqueNodeMatrices(weapon.model)
  });

  return { active, nodes, pin, sync, syncFromCells, update };
};
